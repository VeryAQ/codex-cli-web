import type { IncomingMessage } from "http";
import path from "path";
import WebSocket, { WebSocketServer } from "ws";
import type { ServerRequest } from "../codex/jsonrpc";
import type { CodexAppServer } from "../codex/codexAppServer";
import { getCodexApprovalPolicy, getCodexSandboxMode, getWebOpenThreadTurnsLimit } from "../env";
import { SESSION_COOKIE_NAME, parseCookieHeader, verifySessionCookieValueWithRole } from "../auth/session";
import { isAdminRole } from "../auth/roles";
import type { UserStore } from "../auth/userStore";
import type { UserRole } from "../auth/userTypes";
import { ThreadContextUsageReader } from "../status/threadContextUsage";
import { assertCwdAllowedForUser } from "../workspace/accessControl";
import { logCwdSwitch } from "../workspace/cwdSwitchLogger";
import {
  buildWorkspaceRoutingSnapshot,
  isThreadCwdVisibleToUser,
  normalizeWorkspacePaths,
  resolveThreadListWorkspaceFilter,
  resolveWorkspaceRootForCwd,
  shouldIncludeThreadForList,
  type WorkspaceRoutingSnapshot,
} from "../workspace/threadListVisibility";
import { sanitizeThreadForClient } from "../workspace/threadSanitize";
import { coerceCwdForCodex, stripWindowsVerbatimPathPrefix } from "../workspace/windowsVerbatimPath";
import { coerceApprovalPolicyForUser, coerceSandboxModeForUser } from "../security/executionPolicy";
import type { HistoryIngestService } from "../history/types";
import { ChatProjector } from "../chat/codexEventProjector";
import { extractFileChangesFromAny } from "../chat/fileChangeExtractor";
import { projectThreadToChatItems, projectTurnsToChatItems } from "../chat/threadTurnsProjector";
import type { FileChange } from "../chat/types";
import type { WsClientMessage, WsServerMessage } from "./types";

type PendingUserInput = {
  method: string;
  params: unknown;
  threadId: string | null;
  // 线程 cwd 的绝对路径；用于按工作区权限广播/校验（为空时回退到 targetUsername）。
  threadCwd: string | null;
  // 线程所属的“最具体工作区根目录”；用于避免父工作区收到子工作区的广播。
  workspaceRoot: string | null;
  // 当无法确定 threadCwd 时，仅将请求发送给该用户（例如 thread owner）。
  targetUsername: string | null;
  // fileChange approval 的文件变更列表（由后端解析，下发给前端直接渲染 diff）。
  fileChanges: FileChange[] | null;
  // 记录已下发该 pending 的连接，避免重复推送。
  sentTo: WeakSet<WebSocket>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timeout: NodeJS.Timeout;
};

type StatusSnapshot = { codex?: unknown; codexTask?: unknown; ws?: unknown };
type WsHubOpts = {
  getActiveTurnIds?: (threadId: string) => string[];
  pendingTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  // 用户仓库：用于 WS 层做用户级工作区权限校验。
  userStore?: UserStore;
  // 可选历史写入服务：用于将 Codex 通知双写到 SQLite。
  historyIngest?: HistoryIngestService | null;
};

type WsUserInfo = {
  username: string;
  role: UserRole;
  workspaces: string[];
};

function sanitizeStatusSnapshotForWs(snapshot: StatusSnapshot): StatusSnapshot {
  // `codexTask.lastEventAtMs` updates on every Codex notification, even when the meaningful execution state
  // (active turn counts, active threads) hasn't changed. If we include it, WS status JSON always changes and
  // the hub will broadcast `status` far more often than the UI needs.
  const codexTask = (snapshot as any)?.codexTask;
  if (!codexTask || typeof codexTask !== "object") return snapshot;
  if (!Object.prototype.hasOwnProperty.call(codexTask, "lastEventAtMs")) return snapshot;
  return {
    ...snapshot,
    codexTask: {
      ...(codexTask as any),
      lastEventAtMs: null,
    },
  };
}

async function resolveCwdForNewThread(requestedCwd: unknown, user: Pick<WsUserInfo, "role" | "workspaces">): Promise<string> {
  // 统一复用 accessControl：保证 HTTP 与 WS 的工作区权限一致。
  const raw = typeof requestedCwd === "string" ? requestedCwd : "";
  return assertCwdAllowedForUser({ cwd: raw, user });
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const msg = String(err.message || "").trim();
    if (msg) return msg;
    const name = String(err.name || "").trim();
    if (name) return name;
    return "Request failed";
  }
  if (typeof err === "string") {
    const msg = err.trim();
    return msg || "Request failed";
  }
  const maybeMessage = typeof (err as any)?.message === "string" ? String((err as any).message).trim() : "";
  if (maybeMessage) return maybeMessage;
  try {
    return JSON.stringify(err);
  } catch {
    return "Request failed";
  }
}

function getErrorDetails(err: unknown): string {
  if (err instanceof Error) return String(err.stack || err.message || err.name || "Request failed");
  return String(err);
}

function describeClientAction(msg: WsClientMessage): string {
  // Keep this short; it appears in the UI error banner.
  return typeof (msg as any)?.type === "string" ? String((msg as any).type) : "request";
}

export class WsHub {
  private readonly clients = new Set<WebSocket>();
  private readonly readyClients = new Set<WebSocket>();
  private readonly threadOwners = new Map<string, WebSocket>();
  private readonly threadOwnerUsername = new Map<string, { username: string; ts: number }>();
  private readonly threadOwnerUsernameMax = 1000;
  // 线程关联的 cwd 缓存：用于在 submit/interrupt 等操作中做权限校验。
  private readonly threadCwdById = new Map<string, string>();
  private readonly pending = new Map<string | number, PendingUserInput>();
  private readonly seenSubmitIdsByThread = new Map<string, Map<string, number>>();
  private readonly submitDedupTtlMs = 10 * 60_000;
  private readonly submitDedupMaxPerThread = 500;
  private readonly wsUser = new Map<WebSocket, WsUserInfo>();
  private readonly wsByUser = new Map<string, Set<WebSocket>>();
  private readonly openThreadResultsByUser = new Map<string, Map<string, { ts: number; thread: unknown }>>();
  private readonly openThreadDedupTtlMs = 10 * 60_000;
  private readonly openThreadDedupMaxPerUser = 200;
  private readonly threadTurnsByUser = new Map<string, Map<string, { ts: number; turns: unknown[] }>>();
  private readonly threadTurnsCacheTtlMs = 30 * 60_000;
  private readonly threadTurnsCacheMaxPerUser = 200;
  // 从 Codex session `.jsonl` 读取 token_count，用于补齐线程“初始上下文使用率”（CLI 可见，Web 默认拿不到）。
  private readonly threadContextUsageReader = new ThreadContextUsageReader();
  // 后端聊天投影器：把 Codex 通知转换为 UI 友好的 chat_ops，降低前端解析压力。
  private readonly chatProjector = new ChatProjector();
  // 线程创建时间（ms）缓存：用于 turns slice 生成稳定的 ChatItem 时间戳。
  private readonly threadCreatedAtMsById = new Map<string, number>();
  // 首次 `open_thread` 时下发给客户端的 turns 数量上限。
  // 默认限制为 200，避免打开超长线程时一次性返回全部 turns 导致前端解析/渲染卡顿；可通过 env 调整。
  private readonly initialThreadTurnLimit = getWebOpenThreadTurnsLimit();
  private readonly loadThreadTurnsDefaultLimit = 50;
  private readonly loadThreadTurnsMaxLimit = 200;
  private readonly seenInterruptIdsByThread = new Map<string, Map<string, number>>();
  private readonly interruptDedupTtlMs = 2 * 60_000;
  private readonly interruptDedupMaxPerThread = 500;
  private statusTimer: NodeJS.Timeout | null = null;
  private lastStatusJson: string | null = null;
  private readonly getActiveTurnIds: (threadId: string) => string[];
  private readonly pendingTimeoutMs: number;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly userStore: UserStore | null;
  private readonly historyIngest: HistoryIngestService | null;
  private workspaceRoutingSnapshot: WorkspaceRoutingSnapshot | null = null;
  private workspaceRoutingSnapshotPromise: Promise<WorkspaceRoutingSnapshot> | null = null;
  private readonly workspaceRoutingSnapshotTtlMs = 30_000;

  constructor(
    private readonly wss: WebSocketServer,
    private readonly codex: CodexAppServer,
    private readonly sessionSecret: string,
    private readonly getStatusSnapshot: () => StatusSnapshot,
    opts: WsHubOpts = {},
  ) {
    this.userStore = opts.userStore ?? null;
    this.historyIngest = opts.historyIngest ?? null;
    this.getActiveTurnIds = opts.getActiveTurnIds ?? (() => []);
    this.pendingTimeoutMs = Number.isFinite(opts.pendingTimeoutMs) ? Math.max(0, Math.floor(opts.pendingTimeoutMs!)) : 3 * 60_000;

    this.codex.onNotification(({ method, params }) => {
      const threadId = extractThreadId(params);
      if (threadId && this.historyIngest) {
        void this.historyIngest.recordCodexEvent({ threadId, method, params }).catch(() => {
          // 历史落库失败不应阻断实时事件广播链路。
        });
      }
      if (!threadId) return;

      const nowMs = Date.now();
      const payload = { method, params };
      const projection = this.chatProjector.projectNotification({ threadId, payload, nowMs });
      const messages: WsServerMessage[] = [];
      if (projection.ops.length) {
        messages.push({ type: "chat_ops", threadId, ops: projection.ops });
      }
      if (projection.todoUpdate) {
        messages.push({ type: "todo_plan_update", update: projection.todoUpdate });
      }
      if (typeof projection.usagePercent === "number") {
        messages.push({ type: "thread_context_usage", threadId, usagePercent: projection.usagePercent });
      }
      if (!messages.length) return;

      this.broadcastMessagesToAuthorizedUsers(threadId, messages);
    });

    this.codex.onServerRequest(async (req) => this.handleCodexServerRequest(req));

    this.wss.on("connection", (ws, req) => this.onConnection(ws, req));

    this.startStatusPump(500);
    this.startHeartbeat(Number.isFinite(opts.heartbeatIntervalMs) ? Math.max(100, Math.floor(opts.heartbeatIntervalMs!)) : 30_000);
  }

  dispose(): void {
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.statusTimer = null;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    // 防御性处理：任何畸形 header 都不应导致握手阶段抛错（DoS 风险）。
    let session: { username: string; role: UserRole } | null = null;
    try {
      const cookies = parseCookieHeader(req.headers.cookie);
      const raw = cookies[SESSION_COOKIE_NAME];
      session = raw ? verifySessionCookieValueWithRole(raw, this.sessionSecret) : null;
    } catch {
      session = null;
    }
    if (!session) {
      ws.close(1008, "unauthorized");
      return;
    }

    this.clients.add(ws);
    setIsAlive(ws, true);
    ws.on("pong", () => setIsAlive(ws, true));
    void (async () => {
      const user = await this.resolveWsUserInfo(session);
      this.wsUser.set(ws, user);
      this.addUserClient(user.username, ws);
      await this.sendReady(ws);
      this.readyClients.add(ws);
      this.sendStatus(ws);
      setTimeout(() => void this.flushPendingForWs(ws), 0);
    })();

    ws.on("message", async (data) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(data.toString("utf8"));
      } catch {
        return;
      }

      try {
        await this.handleAuthedMessage(ws, msg);
      } catch (err) {
        const action = describeClientAction(msg);
        const base = getErrorMessage(err);
        const message = base === "Request failed" ? `${action} failed` : `${action} failed: ${base}`;
        // 透传 clientMessageId，便于前端把失败原因绑定到具体 optimistic 消息。
        const clientMessageId = typeof (msg as any)?.clientMessageId === "string" ? String((msg as any).clientMessageId) : "";
        // 透传 requestId，便于前端将 list_threads 错误与最新请求做精确关联。
        const requestId = typeof (msg as any)?.requestId === "string" ? String((msg as any).requestId) : "";
        this.safeSend(ws, {
          type: "error",
          message,
          details: getErrorDetails(err),
          clientMessageId: clientMessageId || undefined,
          requestId: requestId || undefined,
        });
      }
    });

    ws.on("close", () => {
      const username = this.wsUser.get(ws)?.username ?? "";
      this.clients.delete(ws);
      this.readyClients.delete(ws);
      this.wsUser.delete(ws);
      this.removeUserClient(username, ws);

      for (const [threadId, owner] of this.threadOwners.entries()) {
        if (owner === ws) this.threadOwners.delete(threadId);
      }
    });
  }

  private async resolveWsUserInfo(session: { username: string; role: UserRole }): Promise<WsUserInfo> {
    const username = String(session.username ?? "").trim();
    const role: UserRole = session.role;

    // 未配置 userStore 时保持兼容：不做用户级工作区限制（仍受全局 CODEX_ALLOWED_CWD_ROOTS 限制）。
    if (!this.userStore) {
      return { username, role, workspaces: [] };
    }

    const stored = await this.userStore.getUserByUsername(username);
    return stored
      ? { username: stored.username, role: stored.role, workspaces: normalizeWorkspacePaths(stored.workspaces) }
      : { username, role, workspaces: [] };
  }

  private getWsUserInfo(ws: WebSocket): WsUserInfo {
    const user = this.wsUser.get(ws);
    if (!user) throw new Error("unauthorized");
    return user;
  }

  private async assertThreadAllowedForUser(ws: WebSocket, threadId: string): Promise<void> {
    const user = this.getWsUserInfo(ws);
    if (isAdminRole(user.role)) return;

    const cachedCwd = this.threadCwdById.get(threadId);
    const cwd = cachedCwd || String((await this.codex.readThread(threadId, false) as any)?.cwd ?? "");
    if (!cwd) throw new Error("cwd not allowed");

    const canonical = await assertCwdAllowedForUser({ cwd, user });
    this.threadCwdById.set(threadId, canonical);
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      for (const ws of this.clients) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        if (!getIsAlive(ws)) {
          ws.terminate();
          continue;
        }
        setIsAlive(ws, false);
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }
    }, intervalMs);
  }

  private async handleAuthedMessage(ws: WebSocket, msg: WsClientMessage): Promise<void> {
    if (msg.type === "get_status") {
      this.sendStatus(ws);
      return;
    }

    if (msg.type === "list_threads") {
      // 会话列表必须按“当前用户权限 + 可选 cwd 过滤”返回，避免前端本地过滤造成越权可见。
      const requestedListThreadsRequestId = typeof msg.requestId === "string" ? msg.requestId.trim() : "";
      const { threads, workspaceFilterCwd } = await this.listThreadsForClient(ws, msg.cwd);
      this.safeSend(ws, {
        type: "threads",
        threads,
        requestId: requestedListThreadsRequestId || undefined,
        cwd: workspaceFilterCwd,
      });
      return;
    }

    if (msg.type === "open_thread") {
      const user = this.getWsUserInfo(ws);
      const username = user.username;
      const clientMessageId = typeof (msg as any).clientMessageId === "string" ? String((msg as any).clientMessageId) : "";

      if (username && clientMessageId) {
        const cached = this.getCachedOpenThreadResult(username, clientMessageId);
        if (cached) {
          const cachedThreadId = String((cached.thread as any)?.id ?? "");
          if (cachedThreadId) this.setThreadOwner(cachedThreadId, ws, username);
          const threadForClient = { ...(cached.thread as any) };
          await this.attachThreadContextUsagePercent(threadForClient);
          const chatItems = projectThreadToChatItems(threadForClient);
          if (cachedThreadId) {
            const createdAtMs = Number.isFinite((threadForClient as any)?.createdAt)
              ? Number((threadForClient as any).createdAt) * 1000
              : Date.now();
            this.threadCreatedAtMsById.set(cachedThreadId, createdAtMs);
          }
          this.safeSend(ws, { type: "thread_opened", thread: threadForClient, chatItems });
          this.safeSend(ws, { type: "ack", ackType: "open_thread", clientMessageId, threadId: cachedThreadId || undefined });
          return;
        }
      }

      const thread = await (async () => {
        if (msg.threadId && msg.threadId.trim()) {
          const resumed = await this.codex.resumeThread(msg.threadId);
          const read = await this.codex.readThread(String((resumed as any).id ?? msg.threadId), true);
          const resolvedThreadId = String((read as any)?.id ?? (resumed as any).id ?? msg.threadId);
          const cwd = String((read as any)?.cwd ?? "");
          if (resolvedThreadId && cwd) {
            const canonical = await assertCwdAllowedForUser({ cwd, user });
            this.threadCwdById.set(resolvedThreadId, canonical);
            logCwdSwitch({
              event: "ws_open_thread_resume",
              username,
              role: user.role,
              threadId: resolvedThreadId,
              threadCwd: cwd,
              canonicalCwd: canonical,
              workspacesCount: user.workspaces.length,
            });
          }
          return read;
        }
        // 统一在服务端按角色收敛执行策略：
        // - member 不允许通过 WS 提升到 `never`/`danger-full-access`；
        // - admin 保持原有可配置能力。
        const approvalPolicy = coerceApprovalPolicyForUser({
          userRole: user.role,
          requested: msg.approvalPolicy,
          fallback: getCodexApprovalPolicy(),
        });
        const sandbox = coerceSandboxModeForUser({
          userRole: user.role,
          requested: msg.sandbox,
          fallback: getCodexSandboxMode(),
        });
        const requestedCwd = typeof msg.cwd === "string" ? msg.cwd : "";
        const cwd = await resolveCwdForNewThread(requestedCwd, user);
        const codexCwd = coerceCwdForCodex(cwd);
        logCwdSwitch({
          event: "ws_open_thread_new",
          username,
          role: user.role,
          requestedCwd,
          canonicalCwd: cwd,
          codexCwd,
          workspacesCount: user.workspaces.length,
        });
        return this.codex.startThread({
          cwd: codexCwd,
          approvalPolicy,
          sandbox,
          model: typeof msg.model === "string" ? msg.model : undefined,
        });
      })();

      const threadId = String((thread as any).id ?? msg.threadId ?? "");
      if (threadId) this.setThreadOwner(threadId, ws, username);
      const threadCwd = String((thread as any)?.cwd ?? "");
      if (threadId && threadCwd) this.threadCwdById.set(threadId, stripWindowsVerbatimPathPrefix(threadCwd));
      const { threadForClient, turns } = this.trimThreadTurnsForClient(thread, this.initialThreadTurnLimit);
      if (username && threadId && turns.length) this.cacheThreadTurns(username, threadId, turns);
      await this.attachThreadContextUsagePercent(threadForClient);
      const chatItems = projectThreadToChatItems(threadForClient);
      if (threadId) {
        const createdAtMs = Number.isFinite((threadForClient as any)?.createdAt)
          ? Number((threadForClient as any).createdAt) * 1000
          : Date.now();
        this.threadCreatedAtMsById.set(threadId, createdAtMs);
      }
      this.safeSend(ws, { type: "thread_opened", thread: threadForClient, chatItems });
      if (username && clientMessageId) this.cacheOpenThreadResult(username, clientMessageId, threadForClient);
      if (clientMessageId) this.safeSend(ws, { type: "ack", ackType: "open_thread", clientMessageId, threadId: threadId || undefined });
      return;
    }

    if (msg.type === "load_thread_turns") {
      const username = this.getWsUserInfo(ws).username;
      const threadId = String(msg.threadId ?? "").trim();
      if (!threadId) return;
      await this.assertThreadAllowedForUser(ws, threadId);

      const clientMessageId = typeof (msg as any).clientMessageId === "string" ? String((msg as any).clientMessageId) : "";

      const before = Number(msg.before);
      const requestedLimit = typeof msg.limit === "number" && Number.isFinite(msg.limit) ? Math.floor(msg.limit) : this.loadThreadTurnsDefaultLimit;
      const limit = Math.max(1, Math.min(this.loadThreadTurnsMaxLimit, requestedLimit));

      const turns = await this.getOrFetchThreadTurns(username, threadId);
      const total = turns.length;
      const safeBefore = Number.isFinite(before) ? Math.max(0, Math.min(total, Math.floor(before))) : total;
      const start = Math.max(0, safeBefore - limit);
      const slice = turns.slice(start, safeBefore);

      const createdAtMs = this.threadCreatedAtMsById.get(threadId) ?? Date.now();
      const chatItems = projectTurnsToChatItems(slice, { createdAtMs, turnsStart: start });

      this.safeSend(ws, { type: "thread_turns", threadId, turns: slice, turnsStart: start, turnsTotal: total, chatItems });
      if (clientMessageId) this.safeSend(ws, { type: "ack", ackType: "load_thread_turns", clientMessageId, threadId });
      return;
    }

    if (msg.type === "submit") {
      const threadId = String(msg.threadId ?? "").trim();
      if (!threadId) return;
      await this.assertThreadAllowedForUser(ws, threadId);
      const user = this.getWsUserInfo(ws);

      const clientMessageId = typeof (msg as any).clientMessageId === "string" ? String((msg as any).clientMessageId) : "";
      if (clientMessageId) {
        const isDup = this.rememberSubmitId(threadId, clientMessageId);
        if (isDup) {
          this.safeSend(ws, { type: "ack", ackType: "submit", threadId, clientMessageId });
          return;
        }
      }

      const requestedApprovalPolicy = msg.approvalPolicy;
      const requestedSandbox = msg.sandbox;

      // turn 级别的权限也要按角色收敛，避免 member 通过消息覆写更高权限。
      const approvalPolicy =
        typeof requestedApprovalPolicy === "string" && requestedApprovalPolicy.trim()
          ? coerceApprovalPolicyForUser({
              userRole: user.role,
              requested: requestedApprovalPolicy,
              fallback: getCodexApprovalPolicy(),
            })
          : undefined;
      const sandbox =
        typeof requestedSandbox === "string" && requestedSandbox.trim()
          ? coerceSandboxModeForUser({
              userRole: user.role,
              requested: requestedSandbox,
              fallback: getCodexSandboxMode(),
            })
          : undefined;

      const turnOpts = {
        model: typeof msg.model === "string" ? msg.model : undefined,
        effort: typeof msg.effort === "string" ? msg.effort : typeof msg.reasoningEffort === "string" ? msg.reasoningEffort : undefined,
        approvalPolicy,
        sandbox,
        collaborationMode: msg.collaborationMode && typeof msg.collaborationMode === "object" ? msg.collaborationMode : undefined,
      } as const;

      try {
        await this.codex.startTurn(threadId, msg.text, turnOpts);
      } catch (firstErr) {
        // When backend state is stale after reconnect/restart, try to recover the thread once before failing.
        const recoverable = this.isThreadNotFoundError(firstErr);
        if (!recoverable) {
          if (clientMessageId) this.forgetSubmitId(threadId, clientMessageId);
          throw firstErr;
        }

        try {
          await this.recoverThreadForSubmit(ws, threadId);
          await this.codex.startTurn(threadId, msg.text, turnOpts);
        } catch (retryErr) {
          if (clientMessageId) this.forgetSubmitId(threadId, clientMessageId);
          throw retryErr;
        }
      }

      if (clientMessageId) this.safeSend(ws, { type: "ack", ackType: "submit", threadId, clientMessageId });
      return;
    }

    if (msg.type === "interrupt") {
      const threadId = String(msg.threadId ?? "").trim();
      if (!threadId) return;
      await this.assertThreadAllowedForUser(ws, threadId);
      const clientMessageId = typeof (msg as any).clientMessageId === "string" ? String((msg as any).clientMessageId) : "";
      if (clientMessageId) {
        const isDup = this.rememberInterruptId(threadId, clientMessageId);
        if (isDup) {
          this.safeSend(ws, { type: "ack", ackType: "interrupt", clientMessageId, threadId });
          return;
        }
      }
      const turnIds = await this.resolveInterruptTurnIds(ws, threadId);
      if (!turnIds.length) {
        if (clientMessageId) this.safeSend(ws, { type: "ack", ackType: "interrupt", clientMessageId, threadId });
        return;
      }
      await Promise.allSettled(turnIds.map((turnId) => this.codex.interruptTurn(threadId, turnId)));
      if (clientMessageId) this.safeSend(ws, { type: "ack", ackType: "interrupt", clientMessageId, threadId });
      return;
    }

    if (msg.type === "respond_user_input") {
      const pending = this.pending.get(msg.requestId);
      const clientMessageId = typeof (msg as any).clientMessageId === "string" ? String((msg as any).clientMessageId) : "";
      if (!pending) {
        if (clientMessageId) {
          this.safeSend(ws, { type: "ack", ackType: "respond_user_input", clientMessageId, requestId: msg.requestId });
        }
        return;
      }
      const user = this.getWsUserInfo(ws);
      if (!this.isUserAuthorizedForPending(user, pending)) {
        if (clientMessageId) {
          this.safeSend(ws, { type: "ack", ackType: "respond_user_input", clientMessageId, requestId: msg.requestId });
        }
        return;
      }
      clearTimeout(pending.timeout);
      this.pending.delete(msg.requestId);
      const mappedResponse = mapUserResponseToCodexResult(pending.method, msg.response);
      pending.resolve(mappedResponse);
      if (pending.threadId && this.historyIngest) {
        void this.historyIngest
          .recordCodexEvent({
            threadId: pending.threadId,
            method: "web/user_input_resolved",
            params: {
              threadId: pending.threadId,
              requestId: msg.requestId,
              method: pending.method,
              response: msg.response,
              mappedResponse,
              requestParams: pending.params,
            },
          })
          .catch(() => {
            // 历史落库失败不应影响用户输入响应链路。
          });
      }
      this.broadcastUserInputResolved(msg.requestId, pending, {
        response: msg.response,
        mappedResponse,
        requestParams: pending.params,
      });
      if (clientMessageId) {
        this.safeSend(ws, { type: "ack", ackType: "respond_user_input", clientMessageId, requestId: msg.requestId });
      }
      return;
    }
  }

  // 根据当前用户权限与可选 cwd 过滤条件，返回可见会话列表。
  private async listThreadsForClient(
    ws: WebSocket,
    requestedCwd: unknown,
  ): Promise<{
    threads: unknown[];
    workspaceFilterCwd: string | null;
  }> {
    // 每个连接都绑定了认证用户，列表过滤必须以该用户为基准。
    const user = this.getWsUserInfo(ws);
    const routingSnapshot = await this.getWorkspaceRoutingSnapshot().catch(() => null);
    const workspaceFilterCwd = await resolveThreadListWorkspaceFilter(requestedCwd, user);
    const threads = await this.codex.listThreads();
    const visibleThreads = threads.filter((thread) =>
      shouldIncludeThreadForList({
        thread,
        user,
        workspaceFilterCwd,
        routingSnapshot,
      }),
    );
    const sanitizedThreads = visibleThreads.map((thread) => sanitizeThreadForClient(thread));
    return {
      threads: sanitizedThreads,
      workspaceFilterCwd,
    };
  }

  private async getWorkspaceRoutingSnapshot(): Promise<WorkspaceRoutingSnapshot | null> {
    if (!this.userStore) return null;

    const now = Date.now();
    const cached = this.workspaceRoutingSnapshot;
    if (cached && now - cached.updatedAtMs <= this.workspaceRoutingSnapshotTtlMs) {
      return cached;
    }

    const inflight = this.workspaceRoutingSnapshotPromise;
    if (inflight) return inflight;

    const refreshP = this.userStore
      .listUsers()
      .then((users) => buildWorkspaceRoutingSnapshot(users))
      .then((snapshot) => {
        this.workspaceRoutingSnapshot = snapshot;
        return snapshot;
      })
      .finally(() => {
        this.workspaceRoutingSnapshotPromise = null;
      });

    this.workspaceRoutingSnapshotPromise = refreshP;
    return refreshP;
  }

  // 判断某个 cwd 是否在当前用户可见范围内（admin 全可见，member 仅分配根目录范围）。
  private isCwdVisibleToUser(
    cwd: string,
    user: Pick<WsUserInfo, "role" | "workspaces">,
    routingSnapshot: WorkspaceRoutingSnapshot | null,
  ): boolean {
    return isThreadCwdVisibleToUser({
      cwd,
      user,
      routingSnapshot,
    });
  }

  // 获取 thread cwd，并缓存到 threadCwdById；用于 WS 事件与审批路由等场景。
  private async getOrFetchThreadCwd(threadId: string): Promise<string | null> {
    const cached = this.threadCwdById.get(threadId);
    if (cached) {
      const sanitizedCachedCwd = stripWindowsVerbatimPathPrefix(String(cached));
      if (sanitizedCachedCwd !== cached) this.threadCwdById.set(threadId, sanitizedCachedCwd);
      return sanitizedCachedCwd;
    }

    const thread = await this.codex.readThread(threadId, false);
    const rawCwd = String((thread as any)?.cwd ?? "").trim();
    const cwd = stripWindowsVerbatimPathPrefix(rawCwd);
    if (!cwd) return null;

    this.threadCwdById.set(threadId, cwd);
    return cwd;
  }

  /**
   * 将消息广播给“对该 thread cwd 有权限”的在线用户，避免跨工作区泄露。
   * 说明：同一通知可能对应多条下发消息（chat_ops + todo + usage），因此这里支持批量发送。
   */
  private broadcastMessagesToAuthorizedUsers(threadId: string | null, messages: WsServerMessage[]): void {
    void (async () => {
      const normalizedThreadId = typeof threadId === "string" ? threadId.trim() : "";
      if (!normalizedThreadId) return;
      if (!messages.length) return;

      const threadCwd = await this.getOrFetchThreadCwd(normalizedThreadId).catch(() => null);
      if (!threadCwd) return;

      const resolvedThreadCwd = path.resolve(threadCwd);
      const routingSnapshot = await this.getWorkspaceRoutingSnapshot().catch(() => null);
      const workspaceRoot = routingSnapshot ? resolveWorkspaceRootForCwd(routingSnapshot, resolvedThreadCwd) : null;
      for (const ws of this.readyClients) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        const user = this.wsUser.get(ws);
        if (!user) continue;
        if (workspaceRoot) {
          if (!isAdminRole(user.role) && !user.workspaces.includes(workspaceRoot)) continue;
        } else {
          if (!this.isCwdVisibleToUser(resolvedThreadCwd, user, routingSnapshot)) continue;
        }
        for (const message of messages) {
          this.safeSend(ws, message);
        }
      }
    })().catch(() => {
      // best-effort only
    });
  }

  private async sendReady(ws: WebSocket): Promise<void> {
    try {
      // ready 阶段也使用与 list_threads 一致的过滤，避免首次连接时暴露越权会话。
      const { threads } = await this.listThreadsForClient(ws, null);
      this.safeSend(ws, { type: "ready", serverVersion: "0.0.0", threads });
    } catch (err) {
      this.safeSend(ws, { type: "error", message: "Failed to list threads", details: String(err) });
    }
  }

  private rememberSubmitId(threadId: string, clientMessageId: string): boolean {
    const now = Date.now();
    let map = this.seenSubmitIdsByThread.get(threadId);
    if (!map) {
      map = new Map();
      this.seenSubmitIdsByThread.set(threadId, map);
    }

    // Drop expired ids (best-effort; also keeps the map small).
    for (const [id, ts] of map.entries()) {
      if (now - ts > this.submitDedupTtlMs) map.delete(id);
    }

    const isDup = map.has(clientMessageId);
    map.set(clientMessageId, now);

    // Cap per-thread memory. Keep the newest ids.
    if (map.size > this.submitDedupMaxPerThread) {
      const entries = Array.from(map.entries()).sort((a, b) => a[1] - b[1]);
      const toDrop = entries.length - this.submitDedupMaxPerThread;
      for (let i = 0; i < toDrop; i += 1) map.delete(entries[i]![0]);
    }

    return isDup;
  }

  private forgetSubmitId(threadId: string, clientMessageId: string): void {
    const map = this.seenSubmitIdsByThread.get(threadId);
    if (!map) return;
    map.delete(clientMessageId);
    if (!map.size) this.seenSubmitIdsByThread.delete(threadId);
  }

  private getCachedOpenThreadResult(username: string, clientMessageId: string): { ts: number; thread: unknown } | null {
    const now = Date.now();
    const map = this.openThreadResultsByUser.get(username);
    if (!map) return null;
    for (const [id, v] of map.entries()) {
      if (now - v.ts > this.openThreadDedupTtlMs) map.delete(id);
    }
    return map.get(clientMessageId) ?? null;
  }

  private cacheOpenThreadResult(username: string, clientMessageId: string, thread: unknown): void {
    const now = Date.now();
    let map = this.openThreadResultsByUser.get(username);
    if (!map) {
      map = new Map();
      this.openThreadResultsByUser.set(username, map);
    }
    map.set(clientMessageId, { ts: now, thread });

    if (map.size > this.openThreadDedupMaxPerUser) {
      const entries = Array.from(map.entries()).sort((a, b) => a[1].ts - b[1].ts);
      const toDrop = entries.length - this.openThreadDedupMaxPerUser;
      for (let i = 0; i < toDrop; i += 1) map.delete(entries[i]![0]);
    }
  }

  private trimThreadTurnsForClient(thread: unknown, limit: number): { threadForClient: unknown; turns: unknown[] } {
    const t = thread as any;
    const allTurns = Array.isArray(t?.turns) ? (t.turns as unknown[]) : [];
    const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
    const start = Math.max(0, allTurns.length - safeLimit);
    const sliced = safeLimit > 0 ? allTurns.slice(start) : [];
    const rawThreadForClient = {
      ...t,
      turns: sliced,
      turnsStart: start,
      turnsTotal: allTurns.length,
    };
    const threadForClient = sanitizeThreadForClient(rawThreadForClient);
    return { threadForClient, turns: allTurns };
  }

  /**
   * 从线程 session 文件中读取最新 token_count，并写入 `contextUsagePercent` 字段。
   * 说明：前端会从 thread_opened payload 中读取该值，以解决“刚进来没有上下文使用率”的问题。
   */
  private async attachThreadContextUsagePercent(thread: unknown): Promise<void> {
    const t = thread as any;
    const sessionPath = String(t?.path ?? "").trim();
    if (!sessionPath) return;
    const usagePercent = await this.threadContextUsageReader.readUsagePercent(sessionPath);
    if (usagePercent === null) return;
    t.contextUsagePercent = usagePercent;
  }

  private cacheThreadTurns(username: string, threadId: string, turns: unknown[]): void {
    if (!username || !threadId) return;
    const now = Date.now();
    let map = this.threadTurnsByUser.get(username);
    if (!map) {
      map = new Map();
      this.threadTurnsByUser.set(username, map);
    }

    // Drop expired entries best-effort.
    for (const [id, v] of map.entries()) {
      if (now - v.ts > this.threadTurnsCacheTtlMs) map.delete(id);
    }

    map.set(threadId, { ts: now, turns });

    if (map.size > this.threadTurnsCacheMaxPerUser) {
      const entries = Array.from(map.entries()).sort((a, b) => a[1].ts - b[1].ts);
      const toDrop = entries.length - this.threadTurnsCacheMaxPerUser;
      for (let i = 0; i < toDrop; i += 1) map.delete(entries[i]![0]);
    }
  }

  private getCachedThreadTurns(username: string, threadId: string): unknown[] | null {
    const map = this.threadTurnsByUser.get(username);
    if (!map) return null;
    const v = map.get(threadId);
    if (!v) return null;
    if (Date.now() - v.ts > this.threadTurnsCacheTtlMs) {
      map.delete(threadId);
      return null;
    }
    return v.turns;
  }

  private async getOrFetchThreadTurns(username: string, threadId: string): Promise<unknown[]> {
    const cached = this.getCachedThreadTurns(username, threadId);
    if (cached) return cached;

    const thread = await this.codex.readThread(threadId, true);
    const t = thread as any;
    const turns = Array.isArray(t?.turns) ? (t.turns as unknown[]) : [];
    if (username && turns.length) this.cacheThreadTurns(username, threadId, turns);
    return turns;
  }

  /**
   * 解析本次 interrupt 应该尝试中断的 turnId 列表。
   * 优先使用任务跟踪器提供的 active turnId；若为空，则回退为线程中最新的 turnId（尽力而为）。
   */
  private async resolveInterruptTurnIds(ws: WebSocket, threadId: string): Promise<string[]> {
    const activeTurnIds = this.getActiveTurnIds(threadId).filter((turnId) => Boolean(String(turnId || "").trim()));
    if (activeTurnIds.length) return activeTurnIds;

    const fallbackTurnId = await this.getLatestThreadTurnId(ws, threadId);
    return fallbackTurnId ? [fallbackTurnId] : [];
  }

  /**
   * 从线程 turns 中提取“最新一个可用的 turnId”，用于 active turnId 缺失时的保底中断。
   * 注意：这是 best-effort，任何读取/解析异常都应返回 null，避免影响 ack 流程。
   */
  private async getLatestThreadTurnId(ws: WebSocket, threadId: string): Promise<string | null> {
    const username = this.getWsUserInfo(ws).username;

    try {
      const turns = await this.getOrFetchThreadTurns(username, threadId);
      for (let index = turns.length - 1; index >= 0; index -= 1) {
        const turnId = extractThreadTurnId(turns[index]);
        if (turnId) return turnId;
      }
      return null;
    } catch {
      return null;
    }
  }

  private isThreadNotFoundError(err: unknown): boolean {
    // Only auto-recover when the error clearly indicates thread lookup failure.
    const normalizedMessage = getErrorMessage(err).toLowerCase();
    return normalizedMessage.includes("thread") && normalizedMessage.includes("not found");
  }

  private async recoverThreadForSubmit(ws: WebSocket, threadId: string): Promise<void> {
    // Re-hydrate thread state and send thread_opened so frontend state aligns with backend state.
    const resumed = await this.codex.resumeThread(threadId);
    const recoveredThreadId = String((resumed as any)?.id ?? threadId);
    const thread = await this.codex.readThread(recoveredThreadId, true);

    const username = this.getWsUserInfo(ws).username;
    const effectiveThreadId = String((thread as any)?.id ?? recoveredThreadId);
    if (effectiveThreadId) this.setThreadOwner(effectiveThreadId, ws, username);
    const threadCwd = String((thread as any)?.cwd ?? "");
    if (effectiveThreadId && threadCwd) this.threadCwdById.set(effectiveThreadId, stripWindowsVerbatimPathPrefix(threadCwd));

    const { threadForClient, turns } = this.trimThreadTurnsForClient(thread, this.initialThreadTurnLimit);
    if (username && effectiveThreadId && turns.length) this.cacheThreadTurns(username, effectiveThreadId, turns);
    await this.attachThreadContextUsagePercent(threadForClient);
    const chatItems = projectThreadToChatItems(threadForClient);
    if (effectiveThreadId) {
      const createdAtMs = Number.isFinite((threadForClient as any)?.createdAt)
        ? Number((threadForClient as any).createdAt) * 1000
        : Date.now();
      this.threadCreatedAtMsById.set(effectiveThreadId, createdAtMs);
    }
    this.safeSend(ws, { type: "thread_opened", thread: threadForClient, chatItems });
  }

  private rememberInterruptId(threadId: string, clientMessageId: string): boolean {
    const now = Date.now();
    let map = this.seenInterruptIdsByThread.get(threadId);
    if (!map) {
      map = new Map();
      this.seenInterruptIdsByThread.set(threadId, map);
    }
    for (const [id, ts] of map.entries()) {
      if (now - ts > this.interruptDedupTtlMs) map.delete(id);
    }
    const isDup = map.has(clientMessageId);
    map.set(clientMessageId, now);
    if (map.size > this.interruptDedupMaxPerThread) {
      const entries = Array.from(map.entries()).sort((a, b) => a[1] - b[1]);
      const toDrop = entries.length - this.interruptDedupMaxPerThread;
      for (let i = 0; i < toDrop; i += 1) map.delete(entries[i]![0]);
    }
    return isDup;
  }

  private startStatusPump(intervalMs: number): void {
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.statusTimer = setInterval(() => {
      if (!this.readyClients.size) return;
      this.broadcastStatus();
    }, intervalMs);
  }

  private sendStatus(ws: WebSocket): void {
    const snapshot = sanitizeStatusSnapshotForWs(this.getStatusSnapshot());
    this.safeSend(ws, { type: "status", snapshot });
  }

  private broadcastStatus(): void {
    const snapshot = sanitizeStatusSnapshotForWs(this.getStatusSnapshot());
    const msg: WsServerMessage = { type: "status", snapshot };
    const encoded = JSON.stringify(msg);
    if (encoded === this.lastStatusJson) return;
    this.lastStatusJson = encoded;

    for (const ws of this.readyClients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      ws.send(encoded);
    }
  }

  private broadcast(message: WsServerMessage): void {
    const encoded = JSON.stringify(message);
    for (const ws of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      ws.send(encoded);
    }
  }

  private safeSend(ws: WebSocket, message: WsServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(message));
  }

  private async handleCodexServerRequest(req: ServerRequest): Promise<unknown> {
    if (req.method === "item/tool/call") {
      const params = req.params as any;
      const tool = String(params?.tool ?? "unknown");
      return {
        success: false,
        contentItems: [{ type: "inputText", text: `Dynamic tool calls are not supported yet: ${tool}` }],
      };
    }

    const rawThreadId = extractThreadId(req.params);
    const normalizedThreadId = typeof rawThreadId === "string" ? rawThreadId.trim() : "";
    const threadId = normalizedThreadId ? normalizedThreadId : null;
    const threadCwdRaw = threadId ? await this.getOrFetchThreadCwd(threadId).catch(() => null) : null;
    const threadCwd = threadCwdRaw ? path.resolve(threadCwdRaw) : null;
    // user_input_required / resolved 必须按“最具体工作区”路由，避免父工作区收到子工作区的审批/交互请求。
    const routingSnapshot = threadCwd ? await this.getWorkspaceRoutingSnapshot().catch(() => null) : null;
    const workspaceRoot = threadCwd && routingSnapshot ? resolveWorkspaceRootForCwd(routingSnapshot, threadCwd) : null;
    const targetUsername = !threadCwd && threadId ? this.resolvePendingTargetUsername(threadId) : null;
    // 为 fileChange approval 预解析变更列表，避免前端在主线程解析 raw params。
    const fileChanges = req.method === "item/fileChange/requestApproval" ? extractFileChangesFromAny(req.params) : [];
    const normalizedFileChanges = fileChanges.length ? fileChanges : null;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(req.id);
        resolve(autoDeclineResult(req.method));
      }, this.pendingTimeoutMs);

      const pending: PendingUserInput = {
        method: req.method,
        params: req.params,
        threadId,
        threadCwd,
        workspaceRoot,
        targetUsername,
        fileChanges: normalizedFileChanges,
        sentTo: new WeakSet(),
        resolve,
        reject,
        timeout,
      };
      this.pending.set(req.id, pending);
      this.dispatchPendingToReadyClients(req.id, pending);
      if (threadId && this.historyIngest) {
        void this.historyIngest
          .recordCodexEvent({
            threadId,
            method: "web/user_input_required",
            params: {
              threadId,
              requestId: req.id,
              method: req.method,
              params: req.params,
            },
          })
          .catch(() => {
            // 历史落库失败不应影响用户输入请求下发。
          });
      }
    });
  }

  private resolvePendingTargetUsername(threadId: string): string | null {
    const ownerWs = this.threadOwners.get(threadId) ?? null;
    if (ownerWs && ownerWs.readyState === WebSocket.OPEN) {
      const username = String(this.wsUser.get(ownerWs)?.username ?? "").trim();
      if (username) return username;
    }

    const cached = String(this.threadOwnerUsername.get(threadId)?.username ?? "").trim();
    return cached || null;
  }

  private setThreadOwner(threadId: string, ws: WebSocket, username: string): void {
    this.threadOwners.set(threadId, ws);
    if (username) {
      this.threadOwnerUsername.set(threadId, { username, ts: Date.now() });
      this.pruneThreadOwnerUsernames();
    }
  }

  private pruneThreadOwnerUsernames(): void {
    if (this.threadOwnerUsername.size <= this.threadOwnerUsernameMax) return;
    const entries = Array.from(this.threadOwnerUsername.entries()).sort((a, b) => a[1].ts - b[1].ts);
    const toDrop = entries.length - this.threadOwnerUsernameMax;
    for (let i = 0; i < toDrop; i += 1) this.threadOwnerUsername.delete(entries[i]![0]);
  }

  private addUserClient(username: string, ws: WebSocket): void {
    if (!username) return;
    const set = this.wsByUser.get(username) ?? new Set<WebSocket>();
    set.add(ws);
    this.wsByUser.set(username, set);
  }

  private removeUserClient(username: string, ws: WebSocket): void {
    if (!username) return;
    const set = this.wsByUser.get(username);
    if (!set) return;
    set.delete(ws);
    if (!set.size) this.wsByUser.delete(username);
  }

  private isUserAuthorizedForPending(user: WsUserInfo, pending: PendingUserInput): boolean {
    if (isAdminRole(user.role)) return true;
    if (pending.workspaceRoot) return user.workspaces.includes(pending.workspaceRoot);
    if (pending.threadCwd) return this.isCwdVisibleToUser(pending.threadCwd, user, null);
    if (pending.targetUsername) return user.username === pending.targetUsername;
    return false;
  }

  private flushPendingForWs(ws: WebSocket): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const user = this.wsUser.get(ws);
    if (!user) return;

    for (const [requestId, pending] of this.pending.entries()) {
      if (pending.sentTo.has(ws)) continue;
      if (!this.isUserAuthorizedForPending(user, pending)) continue;
      pending.sentTo.add(ws);
      this.safeSend(ws, {
        type: "user_input_required",
        requestId,
        threadId: pending.threadId,
        method: pending.method,
        params: pending.params,
        fileChanges: pending.fileChanges ?? undefined,
      });
    }
  }

  private dispatchPendingToReadyClients(requestId: string | number, pending: PendingUserInput): void {
    if (pending.threadCwd) {
      for (const ws of this.readyClients) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        if (pending.sentTo.has(ws)) continue;
        const user = this.wsUser.get(ws);
        if (!user) continue;
        if (pending.workspaceRoot) {
          if (!isAdminRole(user.role) && !user.workspaces.includes(pending.workspaceRoot)) continue;
        } else {
          if (!this.isCwdVisibleToUser(pending.threadCwd, user, null)) continue;
        }
        pending.sentTo.add(ws);
        this.safeSend(ws, {
          type: "user_input_required",
          requestId,
          threadId: pending.threadId,
          method: pending.method,
          params: pending.params,
          fileChanges: pending.fileChanges ?? undefined,
        });
      }
      return;
    }

    if (pending.targetUsername) {
      const set = this.wsByUser.get(pending.targetUsername);
      if (!set) return;
      for (const ws of set) {
        if (!this.readyClients.has(ws)) continue;
        if (ws.readyState !== WebSocket.OPEN) continue;
        if (pending.sentTo.has(ws)) continue;
        pending.sentTo.add(ws);
        this.safeSend(ws, {
          type: "user_input_required",
          requestId,
          threadId: pending.threadId,
          method: pending.method,
          params: pending.params,
          fileChanges: pending.fileChanges ?? undefined,
        });
      }
    }
  }

  private broadcastUserInputResolved(
    requestId: string | number,
    pending: PendingUserInput,
    resolved?: { response: unknown; mappedResponse: unknown; requestParams: unknown },
  ): void {
    const msg: WsServerMessage = {
      type: "user_input_resolved",
      requestId,
      threadId: pending.threadId,
      method: pending.method,
      response: resolved?.response,
      mappedResponse: resolved?.mappedResponse,
      requestParams: resolved?.requestParams,
    };

    if (pending.threadCwd) {
      for (const ws of this.readyClients) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        const user = this.wsUser.get(ws);
        if (!user) continue;
        if (pending.workspaceRoot) {
          if (!isAdminRole(user.role) && !user.workspaces.includes(pending.workspaceRoot)) continue;
        } else {
          if (!this.isCwdVisibleToUser(pending.threadCwd, user, null)) continue;
        }
        this.safeSend(ws, msg);
      }
      return;
    }

    if (pending.targetUsername) {
      const set = this.wsByUser.get(pending.targetUsername);
      if (!set) return;
      for (const ws of set) {
        if (!this.readyClients.has(ws)) continue;
        if (ws.readyState !== WebSocket.OPEN) continue;
        this.safeSend(ws, msg);
      }
    }
  }
}

function getIsAlive(ws: WebSocket): boolean {
  return Boolean((ws as any).isAlive);
}

function setIsAlive(ws: WebSocket, value: boolean): void {
  (ws as any).isAlive = value;
}

function extractThreadId(params: unknown): string | null {
  const p = params as any;
  if (p && typeof p.threadId === "string") return p.threadId;
  if (p && typeof p.conversationId === "string") return p.conversationId;
  // Be liberal in what we accept: official app-server payloads sometimes use snake_case.
  if (p && typeof p.thread_id === "string") return p.thread_id;
  if (p && typeof p.conversation_id === "string") return p.conversation_id;
  if (p && typeof p.thread?.id === "string") return p.thread.id;
  if (p && typeof p.conversation?.id === "string") return p.conversation.id;
  return null;
}

/**
 * 从 thread turns 列表的元素中提取 turnId。
 * 这里接受多个字段名，避免不同 codex/app-server 版本字段差异导致回退中断失效。
 */
function extractThreadTurnId(turn: unknown): string | null {
  const t = turn as any;
  const raw = t?.id ?? t?.turnId ?? t?.turn_id ?? t?.turn?.id ?? null;
  if (raw === null || raw === undefined) return null;
  const normalizedTurnId = String(raw).trim();
  return normalizedTurnId || null;
}

function mapUserResponseToCodexResult(method: string, response: unknown): unknown {
  const r = response as any;

  if (method === "item/commandExecution/requestApproval") {
    const d = r?.decision;
    if (d === "accept" || d === "acceptForSession" || d === "decline" || d === "cancel") return { decision: d };

    // Schema uses an object decision for execpolicy amendments:
    // { decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: string[] } } }
    if (d && typeof d === "object" && !Array.isArray(d)) {
      const inner = (d as any).acceptWithExecpolicyAmendment;
      const amendment = inner?.execpolicy_amendment;
      if (inner && Array.isArray(amendment)) {
        return {
          decision: {
            acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment.map(String) },
          },
        };
      }
    }

    // Be tolerant of older UI payloads.
    if (d === "acceptWithExecpolicyAmendment") {
      const amendment = Array.isArray(r?.execpolicy_amendment)
        ? r.execpolicy_amendment
        : Array.isArray(r?.execPolicyAmendment)
          ? r.execPolicyAmendment
          : null;
      if (amendment) {
        return {
          decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment.map(String) } },
        };
      }
    }

    return { decision: "decline" };
  }

  if (method === "item/fileChange/requestApproval") {
    const decision = r?.decision;
    if (decision === "accept" || decision === "acceptForSession" || decision === "decline" || decision === "cancel") {
      return { decision };
    }
    return { decision: "decline" };
  }

  if (method === "item/tool/requestUserInput") {
    const answers = (r?.answers ?? {}) as Record<string, unknown>;
    const mapped: Record<string, { answers: string[] }> = {};
    for (const [k, v] of Object.entries(answers)) {
      const arr = Array.isArray(v) ? v.map(String) : [String(v)];
      mapped[k] = { answers: arr };
    }
    return { answers: mapped };
  }

  if (method === "applyPatchApproval" || method === "execCommandApproval") {
    const d = r?.decision;
    if (d === "approved" || d === "approved_for_session" || d === "denied" || d === "abort") return { decision: d };

    if (d && typeof d === "object" && !Array.isArray(d)) {
      const inner = (d as any).approved_execpolicy_amendment;
      const amendment = inner?.proposed_execpolicy_amendment;
      if (inner && Array.isArray(amendment)) {
        return { decision: { approved_execpolicy_amendment: { proposed_execpolicy_amendment: amendment.map(String) } } };
      }
    }

    // Tolerate older UIs that send a string and the amendment separately.
    if (d === "approved_execpolicy_amendment") {
      const amendment = Array.isArray(r?.proposed_execpolicy_amendment)
        ? r.proposed_execpolicy_amendment
        : Array.isArray(r?.proposedExecpolicyAmendment)
          ? r.proposedExecpolicyAmendment
          : null;
      if (amendment) {
        return { decision: { approved_execpolicy_amendment: { proposed_execpolicy_amendment: amendment.map(String) } } };
      }
    }

    return { decision: "denied" };
  }

  return {};
}

function autoDeclineResult(method: string): unknown {
  if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
    return { decision: "decline" };
  }
  if (method === "item/tool/requestUserInput") {
    return { answers: {} };
  }
  if (method === "applyPatchApproval" || method === "execCommandApproval") {
    return { decision: "denied" };
  }
  return {};
}
