import { Dispatch, MutableRefObject, SetStateAction, startTransition, useCallback, useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { extractThreadIdFromParams } from "../features/app-settings";
import { applyChatOpsToChatItems } from "../features/chat-ops-apply";
import { capList, newClientMessageId } from "../features/common-utils";
import { resolveChatItemDedupKey } from "../features/chat-item-dedup";
import { fetchThreadHistoryMessages } from "../features/history-api";
import { mergeHistoryChatItems } from "../features/history-chat-merge";
import { dropLegacyReasoningSummariesWhenV2Present } from "../features/chat-items-normalize";
import { resolveNextBeforeTs, sliceByUaBoundaryLimit } from "../features/history-pagination-utils";
import { deriveTodoPlanStateFromChatItems } from "../features/todo-plan-from-chat";
import { upsertThread } from "../features/thread-utils";
import { shouldAppendRequiredAuditMessage } from "../features/pending-user-input";
import { submitThreadTurnRequest } from "../features/thread-submit-api";
import {
  buildApprovalRequiredNotice,
  buildSessionCompletedNotice,
  type ApprovalRequiredNotice,
  type SessionCompletedNotice,
} from "../features/approval-resolved-notice";
import { translate } from "../i18n/translate";
import {
  buildUserInputRequiredChatItem,
  buildUserInputResolvedChatItem,
} from "../features/user-input-audit-chat";
import { isOpenThreadErrorMessage, isOpenThreadMissingErrorMessage, normalizeWsErrorMessage } from "../features/ws-errors";
import type {
  ChatOp,
  ChatItem,
  CollaborationModeMask,
  ConnectionStatus,
  PendingRequest,
  Thread,
  ThreadSummary,
  ThreadHistoryPagingMeta,
  ThreadTurnsMeta,
  TodoPlanUpdate,
  WebModelDefaults,
  WsServerMessage,
  WsStatus,
} from "../types/app";

/**
 * 聊天区本地缓存上限：统一用于实时流与历史回放，避免路径间裁剪行为不一致。
 */
const CHAT_ITEMS_CAP = Number.MAX_SAFE_INTEGER;
/**
 * 线程打开后的 SQLite 补拉分页大小（只补拉一页，避免自动全量拉取）。
 *
 * 说明：
 * - limit 的语义为“按 user/assistant 边界计数”，夹心 system/reasoning 会随页返回；
 * - 该值越大，补拉越重；越小，完成态覆盖面越窄。
 */
const HISTORY_PAGE_LIMIT_OPEN_DEFAULT = 2;
const HISTORY_PAGE_LIMIT_LOAD_OLDER_DEFAULT = 10;
const HISTORY_PAGE_LIMIT_MAX = 500;

/**
 * 归一化历史分页大小（按 user/assistant 边界计数）。
 * - `rawLimit` 非法/缺失时回退 `fallback`；
 * - 将结果限制在 [1, HISTORY_PAGE_LIMIT_MAX]。
 */
function normalizeHistoryPageLimit(rawLimit: unknown, fallback: number): number {
  const parsedLimit = Number(rawLimit);
  if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) return fallback;
  return Math.min(HISTORY_PAGE_LIMIT_MAX, Math.max(1, Math.floor(parsedLimit)));
}

/**
 * 解析“加载更早消息”的分页大小：每次至少加载 10 条（按 UA 边界计数）。
 * - `/api/config` 配置更大时使用配置值；
 * - 配置缺失/非法/过小时回退到 10。
 */
function resolveLoadOlderHistoryPageLimit(rawLimit: unknown): number {
  const normalized = normalizeHistoryPageLimit(rawLimit, HISTORY_PAGE_LIMIT_LOAD_OLDER_DEFAULT);
  return Math.max(HISTORY_PAGE_LIMIT_LOAD_OLDER_DEFAULT, normalized);
}

/**
 * thread turns 的默认分页大小：打开线程与“加载更早”保持一致。
 */
const THREAD_TURNS_PAGE_SIZE_DEFAULT = 2;

/**
 * 从 thread_opened payload 中推导 turns 分页大小。
 *
 * 规则：
 * - 若 `turnsTotal > turns.length`，表示服务端做了截断，当前页大小即 `turns.length`；
 * - 否则认为没有分页（返回 null）。
 */
function resolveTurnsPageSizeFromOpenedThread(thread: unknown): number | null {
  const t = thread as any;
  const turns = Array.isArray(t?.turns) ? (t.turns as unknown[]) : [];
  const turnsLength = turns.length;
  if (turnsLength <= 0) return null;

  const turnsTotal = Number.isFinite(t?.turnsTotal) ? Math.max(0, Math.floor(Number(t.turnsTotal))) : turnsLength;
  if (turnsTotal > turnsLength) return turnsLength;
  return null;
}

type WsOutboxItem = {
  message: Record<string, unknown>;
  enqueuedAtMs: number;
  expiresAtMs: number | null;
};

function isSamePendingRequest(input: {
  existing: PendingRequest | undefined;
  requestId: string | number;
  method: string;
  threadId: string | null;
}): boolean {
  const { existing, requestId, method, threadId } = input;
  if (!existing) return false;
  return existing.requestId === requestId && existing.method === method && existing.threadId === threadId;
}

/**
 * 以消息 id 作为主键写入线程聊天列表；若已存在则覆盖同 id 项。
 */
function upsertChatItemById(input: {
  prevChatByThread: Record<string, ChatItem[]>;
  threadId: string;
  chatItem: ChatItem;
}): Record<string, ChatItem[]> {
  const currentThreadItems = input.prevChatByThread[input.threadId] ?? [];
  const chatItemDedupKey = resolveChatItemDedupKey(input.chatItem.id);
  const existingIndex = currentThreadItems.findIndex(
    (existingChatItem) => resolveChatItemDedupKey(existingChatItem.id) === chatItemDedupKey,
  );
  if (existingIndex === -1) {
    return {
      ...input.prevChatByThread,
      [input.threadId]: capList([...currentThreadItems, input.chatItem], CHAT_ITEMS_CAP),
    };
  }

  const nextThreadItems = currentThreadItems.slice();
  nextThreadItems[existingIndex] = {
    ...nextThreadItems[existingIndex],
    ...input.chatItem,
  };
  return {
    ...input.prevChatByThread,
    [input.threadId]: capList(nextThreadItems, CHAT_ITEMS_CAP),
  };
}

/**
 * 判断错误消息是否表示鉴权已失效。
 */
function isUnauthorizedErrorMessage(message: unknown): boolean {
  const normalizedMessage = String(message ?? "").trim().toLowerCase();
  return normalizedMessage.includes("unauthorized") || normalizedMessage.includes(translate("app.error.authExpired").toLowerCase());
}

/**
 * 将 socket.io 负载解析为现有 ws 协议消息。
 */
function parseWsServerMessage(rawMessage: unknown): WsServerMessage | null {
  if (!rawMessage) return null;

  if (typeof rawMessage === "string") {
    try {
      const parsedMessage = JSON.parse(rawMessage);
      if (!parsedMessage || typeof parsedMessage !== "object") return null;
      if (typeof (parsedMessage as any).type !== "string") return null;
      return parsedMessage as WsServerMessage;
    } catch {
      return null;
    }
  }

  if (typeof rawMessage !== "object") return null;
  if (typeof (rawMessage as any).type !== "string") return null;
  return rawMessage as WsServerMessage;
}

/**
 * 从 thread_opened payload 中解析 turns 分页元信息。
 * 说明：该计算非常轻量，保留在前端用于控制“加载更早消息”按钮状态。
 */
function metaFromOpenedThread(thread: unknown, prev?: ThreadTurnsMeta): ThreadTurnsMeta {
  const t = thread as any;
  const turns = Array.isArray(t?.turns) ? (t.turns as unknown[]) : [];
  const createdAtMs = Number.isFinite(t?.createdAt) ? Number(t.createdAt) * 1000 : (prev?.createdAtMs ?? Date.now());
  const turnsTotal = Number.isFinite(t?.turnsTotal) ? Math.max(0, Math.floor(Number(t.turnsTotal))) : turns.length;
  const turnsStart = Number.isFinite(t?.turnsStart)
    ? Math.max(0, Math.floor(Number(t.turnsStart)))
    : Math.max(0, turnsTotal - turns.length);

  return { createdAtMs, turnsStart, turnsTotal, loadingOlder: false };
}

type UseWsBridgeInput = {
  auth: "checking" | "authed" | "unauthed";
  currentThreadId: string | null;
  chatByThread: Record<string, ChatItem[]>;
  threadTurnsMetaByThread: Record<string, ThreadTurnsMeta>;
  threadHistoryMetaByThread: Record<string, ThreadHistoryPagingMeta>;
  /**
   * historyPageLimit：“加载更早消息”的分页默认大小（按 user/assistant 边界计数）。
   * 说明：该值来自后端 `/api/config`；但前端会保证手动翻页每次至少加载 10 条（首屏仍固定为 2）。
   */
  historyPageLimit: number | null;
  webModelDefaults: WebModelDefaults;
  wsRef: MutableRefObject<Socket | null>;
  reconnectAttemptRef: MutableRefObject<number>;
  wsOutboxRef: MutableRefObject<Map<string, WsOutboxItem>>;
  setAuth: Dispatch<SetStateAction<"checking" | "authed" | "unauthed">>;
  setUser: Dispatch<SetStateAction<string | null>>;
  setStatus: Dispatch<SetStateAction<ConnectionStatus>>;
  setThreads: Dispatch<SetStateAction<ThreadSummary[]>>;
  setWsStatusSnapshot: Dispatch<SetStateAction<WsStatus["snapshot"] | null>>;
  setCurrentThreadId: Dispatch<SetStateAction<string | null>>;
  setThreadTurnsMetaByThread: Dispatch<SetStateAction<Record<string, ThreadTurnsMeta>>>;
  setThreadHistoryMetaByThread: Dispatch<SetStateAction<Record<string, ThreadHistoryPagingMeta>>>;
  setChatByThread: Dispatch<SetStateAction<Record<string, ChatItem[]>>>;
  setPendingByThread: Dispatch<SetStateAction<Record<string, PendingRequest>>>;
  setError: Dispatch<SetStateAction<string | null>>;
  onSubmitAck?: (clientMessageId: string) => void;
  onSubmitError?: (clientMessageId: string, reason: string) => void;
  onThreadContextUsage?: (input: { threadId: string; usagePercent: number }) => void;
  onThreadTodoPlanUpdate?: (input: TodoPlanUpdate) => void;
  onUserInputRequiredNotice?: (notice: ApprovalRequiredNotice) => void;
  onSessionCompletedNotice?: (notice: SessionCompletedNotice) => void;
  onThreadOpened?: (input: { threadId: string; cwd: string | null }) => void;
  onThreadOpenFailed?: () => void;
  shouldIncludeOpenedThreadInList?: (input: { threadId: string; cwd: string | null }) => boolean;
};

type UseWsBridgeResult = {
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => string;
  send: (message: unknown) => void;
  openThread: (threadId?: string, opts?: { cwd?: string }) => void;
  loadEarlierHistoryMessages: (threadId: string) => void;
};

export function useWsBridge(input: UseWsBridgeInput): UseWsBridgeResult {
  /**
   * 标记当前断线是否由“鉴权失效”触发，用于避免自动重连回环。
   */
  const unauthorizedDisconnectRef = useRef(false);
  const hasConnectedOnceRef = useRef(false);
  // 记录 open_thread 请求对应的目标线程，用于错误回包时做精确恢复处理。
  const pendingOpenThreadByClientMessageIdRef = useRef<Record<string, string | null>>({});
  // 记录线程活跃 turn 计数：用于检测 >0 -> 0 的“会话完成”边沿。
  const lastActiveTurnCountByThreadRef = useRef<Record<string, number>>({});
  /**
   * 记录每个线程最近一次上报的上下文使用率，避免 event flood 造成无意义 setState。
  */
  const lastContextUsagePercentByThreadRef = useRef<Record<string, number>>({});

  const currentThreadIdRef = useRef<string | null>(input.currentThreadId);
  /**
   * 期望打开的 threadId：用于在用户快速切换线程时，忽略过期 `thread_opened` 回包覆盖最新选择。
   * - 发送 open_thread 时写入；
   * - 收到 thread_opened 且命中期望值时同步更新。
   */
  const desiredThreadIdRef = useRef<string | null>(input.currentThreadId);
  const chatByThreadRef = useRef<Record<string, ChatItem[]>>(input.chatByThread);
  const threadTurnsMetaByThreadRef = useRef<Record<string, ThreadTurnsMeta>>(input.threadTurnsMetaByThread);
  const threadHistoryMetaByThreadRef = useRef<Record<string, ThreadHistoryPagingMeta>>(input.threadHistoryMetaByThread);
  /**
   * “加载更早消息”分页大小（按 UA 边界计数）。
   *
   * 需求：首屏固定显示 2 条，但用户手动点击“加载更早”时希望每次加载更多（例如 10 条）。
   * 因此这里用单独的 ref 来承载“手动翻页”页大小：
   * - `/api/config` 未回填时回退为 10；
   * - 配置回填后自动更新为配置值。
   */
  const historyLoadOlderPageLimitRef = useRef<number>(
    resolveLoadOlderHistoryPageLimit(input.historyPageLimit),
  );
  /**
   * 记录每个线程的 turns 分页大小（用于“加载更早”每次翻固定页）。
   * 说明：默认值为 THREAD_TURNS_PAGE_SIZE_DEFAULT；若服务端 open_thread 做了截断，则用其下发页大小覆盖。
   */
  const turnsPageSizeByThreadRef = useRef<Record<string, number>>({});
  /**
   * 线程历史回填（SQLite 历史补拉）AbortController 表：
   * - key 为 threadId；
   * - 用于在切换线程/卸载时取消 in-flight `/api/history/...` 拉取，避免继续分页占用带宽。
   */
  const historyBackfillAbortControllerByThreadRef = useRef<Record<string, AbortController>>({});
  /**
   * “加载更早消息”（HTTP history 翻页）AbortController 表：
   * - key 为 threadId；
   * - 用于在切换线程/卸载时取消 in-flight 请求，避免旧请求回写覆盖新状态。
   */
  const historyLoadOlderAbortControllerByThreadRef = useRef<Record<string, AbortController>>({});

  /**
   * 取消所有非 keepThreadId 的历史请求（回填/翻页），并同步清理 controller 引用。
   * 说明：该方法只负责取消网络请求；各请求的状态由其 promise 回调负责落地。
   */
  const abortThreadHistoryBackfills = useCallback((opts?: { keepThreadId?: string | null }) => {
    const keepThreadId = typeof opts?.keepThreadId === "string" ? opts.keepThreadId.trim() : "";
    const controllerMaps = [historyBackfillAbortControllerByThreadRef.current, historyLoadOlderAbortControllerByThreadRef.current];
    for (const controllers of controllerMaps) {
      for (const threadId of Object.keys(controllers)) {
        if (keepThreadId && threadId === keepThreadId) continue;
        controllers[threadId]?.abort();
        delete controllers[threadId];
      }
    }
  }, []);

  useEffect(() => {
    currentThreadIdRef.current = input.currentThreadId;
  }, [input.currentThreadId]);

  useEffect(() => {
    desiredThreadIdRef.current = input.currentThreadId;
  }, [input.currentThreadId]);

  useEffect(() => {
    // 当线程切换（包括侧栏 cache-first 直接 setCurrentThreadId）时，取消上一线程的 in-flight 历史回填。
    abortThreadHistoryBackfills({ keepThreadId: input.currentThreadId });
  }, [abortThreadHistoryBackfills, input.currentThreadId]);

  useEffect(() => {
    chatByThreadRef.current = input.chatByThread;
  }, [input.chatByThread]);

  useEffect(() => {
    threadTurnsMetaByThreadRef.current = input.threadTurnsMetaByThread;
  }, [input.threadTurnsMetaByThread]);

  useEffect(() => {
    threadHistoryMetaByThreadRef.current = input.threadHistoryMetaByThread;
  }, [input.threadHistoryMetaByThread]);

  useEffect(() => {
    historyLoadOlderPageLimitRef.current = resolveLoadOlderHistoryPageLimit(input.historyPageLimit);
  }, [input.historyPageLimit]);

  // chat_ops 非常高频，这里按帧批量 flush，避免主线程抖动。
  const pendingOpsByThreadRef = useRef<Record<string, ChatOp[]>>({});
  const flushOpsRafRef = useRef<number | null>(null);

  const flushQueuedThreadOps = useCallback(() => {
    const queuedOpsByThread = pendingOpsByThreadRef.current;
    pendingOpsByThreadRef.current = {};
    const affectedThreadIds = Object.keys(queuedOpsByThread);
    if (!affectedThreadIds.length) return;

    // Streaming 更新属于低优先级 UI，避免抢占输入/切换等高优先级交互。
    startTransition(() => {
      input.setChatByThread((prevChatByThread) => {
        let nextChatByThread: typeof prevChatByThread | null = null;
        for (const threadId of affectedThreadIds) {
          const ops = queuedOpsByThread[threadId] ?? [];
          if (!ops.length) continue;
          const existingChatItems = prevChatByThread[threadId] ?? [];
          let nextChatItems = applyChatOpsToChatItems(existingChatItems, ops);
          nextChatItems = capList(nextChatItems, CHAT_ITEMS_CAP);
          if (nextChatItems === existingChatItems) continue;
          if (!nextChatByThread) nextChatByThread = { ...prevChatByThread };
          nextChatByThread[threadId] = nextChatItems;
        }
        return nextChatByThread ?? prevChatByThread;
      });
    });
  }, [input]);

  const scheduleFlushThreadOps = useCallback(() => {
    if (flushOpsRafRef.current !== null) return;
    flushOpsRafRef.current = window.requestAnimationFrame(() => {
      flushOpsRafRef.current = null;
      flushQueuedThreadOps();
    });
  }, [flushQueuedThreadOps]);

  useEffect(() => {
    return () => {
      if (flushOpsRafRef.current !== null) window.cancelAnimationFrame(flushOpsRafRef.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      // 组件卸载时取消全部 in-flight 历史回填，避免请求悬挂与潜在内存泄露。
      abortThreadHistoryBackfills();
    };
  }, [abortThreadHistoryBackfills]);

  const flushWsOutbox = useCallback(
    (socketInput?: Socket | null) => {
      const socket = socketInput ?? input.wsRef.current;
      if (!socket || !socket.connected) return;

      const nowMs = Date.now();
      for (const [clientMessageId, outboxItem] of input.wsOutboxRef.current.entries()) {
        if (outboxItem.expiresAtMs !== null && outboxItem.expiresAtMs <= nowMs) {
          input.wsOutboxRef.current.delete(clientMessageId);
          continue;
        }

        socket.emit("message", {
          ...outboxItem.message,
          clientMessageId,
        });
      }
    },
    [input.wsOutboxRef, input.wsRef],
  );

  const queueWsMessage = useCallback(
    (message: Record<string, unknown>, opts?: { ttlMs?: number }): string => {
      const clientMessageId = newClientMessageId();

      /**
       * submit 改走 HTTP：避免依赖 WS 上行；成功即视为 ack，失败走 onSubmitError。
       * 注意：流式输出/状态仍由 WS 下发，因此前端仍需保持 socket 连接。
       */
      if (typeof (message as any)?.type === "string" && (message as any).type === "submit") {
        const threadId = typeof (message as any)?.threadId === "string" ? (message as any).threadId : "";
        const text = typeof (message as any)?.text === "string" ? (message as any).text : "";
        void submitThreadTurnRequest({
          threadId,
          text,
          clientMessageId,
          model: (message as any)?.model,
          effort: (message as any)?.effort,
          approvalPolicy: (message as any)?.approvalPolicy,
          sandbox: (message as any)?.sandbox,
          collaborationMode: (message as any)?.collaborationMode,
        })
          .then(() => input.onSubmitAck?.(clientMessageId))
          .catch((err) => {
            const reason = String((err as any)?.message ?? err ?? "").trim() || translate("app.error.sendFailed");
            input.onSubmitError?.(clientMessageId, reason);
          });
        return clientMessageId;
      }

      const ttlMs = typeof opts?.ttlMs === "number" && Number.isFinite(opts.ttlMs) ? Math.max(0, opts.ttlMs) : null;
      const expiresAtMs = ttlMs === null ? null : Date.now() + ttlMs;
      input.wsOutboxRef.current.set(clientMessageId, { message, enqueuedAtMs: Date.now(), expiresAtMs });
      flushWsOutbox();
      return clientMessageId;
    },
    [flushWsOutbox, input.onSubmitAck, input.onSubmitError, input.wsOutboxRef],
  );

  /**
   * 记录 open_thread 请求的目标线程，便于后续按 clientMessageId 精确匹配失败对象。
   */
  const trackOpenThreadRequest = useCallback((clientMessageId: string, targetThreadId: string | null): void => {
    if (!clientMessageId) return;
    pendingOpenThreadByClientMessageIdRef.current[clientMessageId] = targetThreadId;
  }, []);

  /**
   * 清理并返回 open_thread 请求跟踪记录。
   */
  const consumeTrackedOpenThreadRequest = useCallback((clientMessageId: string): string | null => {
    if (!clientMessageId) return null;
    const targetThreadId = pendingOpenThreadByClientMessageIdRef.current[clientMessageId] ?? null;
    delete pendingOpenThreadByClientMessageIdRef.current[clientMessageId];
    return targetThreadId;
  }, []);

  useEffect(() => {
    if (input.auth !== "authed") return;

    let closedByUs = false;
    unauthorizedDisconnectRef.current = false;
    input.setStatus(input.reconnectAttemptRef.current > 0 ? "reconnecting" : "connecting");

    /**
     * 使用 Socket.IO 内建重连（指数退避 + 抖动）替代手写 setTimeout 重连。
     */
    const socket = io({
      path: "/socket.io",
      withCredentials: true,
      // Prefer polling-first so the UI still connects in environments where websocket upgrade is blocked.
      transports: ["polling", "websocket"],
      timeout: 10_000,
      reconnection: true,
      reconnectionAttempts: Number.POSITIVE_INFINITY,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      randomizationFactor: 0.5,
    });

    input.wsRef.current = socket;

    /**
     * 上报线程上下文使用率（由后端解析并下发 `thread_context_usage` / `thread_opened.contextUsagePercent`）。
     */
    const reportThreadContextUsagePercent = (threadId: string | null | undefined, usagePercent: unknown): void => {
      const normalizedThreadId = typeof threadId === "string" ? threadId.trim() : "";
      if (!normalizedThreadId) return;

      const parsedUsagePercent = Number(usagePercent);
      if (!Number.isFinite(parsedUsagePercent)) return;
      const normalizedUsagePercent = Math.max(0, Math.min(100, parsedUsagePercent));

      const lastUsagePercent = lastContextUsagePercentByThreadRef.current[normalizedThreadId];
      if (lastUsagePercent === normalizedUsagePercent) return;
      lastContextUsagePercentByThreadRef.current[normalizedThreadId] = normalizedUsagePercent;
      input.onThreadContextUsage?.({ threadId: normalizedThreadId, usagePercent: normalizedUsagePercent });
    };

    /**
     * 依据 codexTask.activeByThread 检测会话完成边沿（>0 -> 0）并上报通知。
     */
    const reportSessionCompletedFromStatus = (snapshot: WsStatus["snapshot"]): void => {
      const previousActiveTurnCountByThread = lastActiveTurnCountByThreadRef.current;
      const nextActiveByThreadRaw = snapshot?.codexTask?.activeByThread ?? {};
      const nextActiveTurnCountByThread: Record<string, number> = {};
      const candidateThreadIdSet = new Set<string>([
        ...Object.keys(previousActiveTurnCountByThread),
        ...Object.keys(nextActiveByThreadRaw),
      ]);

      for (const rawThreadId of candidateThreadIdSet) {
        const normalizedThreadId = String(rawThreadId ?? "").trim();
        if (!normalizedThreadId) continue;
        const previousCount = previousActiveTurnCountByThread[normalizedThreadId] ?? 0;
        const rawNextCount = Number((nextActiveByThreadRaw as Record<string, unknown>)[normalizedThreadId] ?? 0);
        const nextCount = Number.isFinite(rawNextCount) ? Math.max(0, Math.floor(rawNextCount)) : 0;
        if (nextCount > 0) nextActiveTurnCountByThread[normalizedThreadId] = nextCount;

        if (previousCount > 0 && nextCount === 0) {
          const completedNotice = buildSessionCompletedNotice({
            threadId: normalizedThreadId,
            createdAtMs: Date.now(),
          });
          if (completedNotice) input.onSessionCompletedNotice?.(completedNotice);
        }
      }

      lastActiveTurnCountByThreadRef.current = nextActiveTurnCountByThread;
    };

    const handleSocketMessage = (rawMessage: unknown) => {
      const message = parseWsServerMessage(rawMessage);
      if (!message) return;

      if (message.type === "ack") {
        if (typeof message.clientMessageId === "string") {
          input.wsOutboxRef.current.delete(message.clientMessageId);
          if (message.ackType === "open_thread") consumeTrackedOpenThreadRequest(message.clientMessageId);
          if (message.ackType === "submit") input.onSubmitAck?.(message.clientMessageId);
        }
        return;
      }

      if (message.type === "ready") {
        input.setStatus("connected");
        input.setWsStatusSnapshot(null);
        const currentThreadId = currentThreadIdRef.current;
        // 仅在首次连接时自动恢复线程，避免重连后把 UI 体验变成“像整页刷新”。
        if (!hasConnectedOnceRef.current && currentThreadId) {
          const existingChatItems = chatByThreadRef.current[currentThreadId];
          if (!existingChatItems || existingChatItems.length === 0) {
            desiredThreadIdRef.current = currentThreadId;
            const openThreadMessageId = queueWsMessage({ type: "open_thread", threadId: currentThreadId });
            trackOpenThreadRequest(openThreadMessageId, currentThreadId);
          }
        }
        hasConnectedOnceRef.current = true;
        socket.emit("message", { type: "get_status" });
        flushWsOutbox(socket);
        return;
      }

      if (message.type === "status") {
        input.setWsStatusSnapshot(message.snapshot);
        reportSessionCompletedFromStatus(message.snapshot);
        return;
      }

      if (message.type === "thread_opened") {
        const nextThreadId = String((message.thread as any).id);
        const desiredThreadId = typeof desiredThreadIdRef.current === "string" ? desiredThreadIdRef.current.trim() : "";
        if (desiredThreadId && desiredThreadId !== nextThreadId) return;
        desiredThreadIdRef.current = nextThreadId;
        const openedThreadCwd = typeof (message.thread as any).cwd === "string" ? String((message.thread as any).cwd).trim() : "";
        const shouldIncludeOpenedThreadInList =
          input.shouldIncludeOpenedThreadInList?.({
            threadId: nextThreadId,
            cwd: openedThreadCwd || null,
          }) ?? true;
        const previousThreadId = currentThreadIdRef.current;
        // 立即同步 ref，避免切换线程窗口期丢弃新线程的 streaming events。
        currentThreadIdRef.current = nextThreadId;
        // 收到 thread_opened 即视为“会话切换已完成”，立即取消非当前线程的历史回填，避免继续分页拉取。
        abortThreadHistoryBackfills({ keepThreadId: nextThreadId });
        input.setCurrentThreadId((prevThreadId) => (prevThreadId === nextThreadId ? prevThreadId : nextThreadId));
        if (previousThreadId !== nextThreadId) localStorage.setItem("threadId", nextThreadId);
        input.setThreads((prevThreads) => {
          if (shouldIncludeOpenedThreadInList) return upsertThread(prevThreads, message.thread);
          const targetIndex = prevThreads.findIndex((threadSummary) => threadSummary.id === nextThreadId);
          if (targetIndex < 0) return prevThreads;
          return prevThreads.filter((threadSummary) => threadSummary.id !== nextThreadId);
        });
        input.setThreadTurnsMetaByThread((prevThreadTurnsMetaByThread) => ({
          ...prevThreadTurnsMetaByThread,
          [nextThreadId]: metaFromOpenedThread(message.thread, prevThreadTurnsMetaByThread[nextThreadId]),
        }));

        // turnsPageSize：记录服务端 open_thread 的页大小，用于后续“加载更早”保持一致的分页步进。
        const turnsPageSize =
          resolveTurnsPageSizeFromOpenedThread(message.thread) ??
          turnsPageSizeByThreadRef.current[nextThreadId] ??
          THREAD_TURNS_PAGE_SIZE_DEFAULT;
        turnsPageSizeByThreadRef.current[nextThreadId] = turnsPageSize;

        const historyChatItems = Array.isArray(message.chatItems) ? message.chatItems : [];
        // 打开历史线程时，先用完整历史尝试恢复 TODO 快照，避免受前端 chat cap 影响。
        const historyTodoPlanState = deriveTodoPlanStateFromChatItems(historyChatItems);
        if (historyTodoPlanState?.plan.length) {
          input.onThreadTodoPlanUpdate?.({
            threadId: nextThreadId,
            turnId: historyTodoPlanState.turnId,
            explanation: historyTodoPlanState.explanation,
            plan: historyTodoPlanState.plan,
          });
        }

        input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => ({
          ...prevThreadHistoryMetaByThread,
          [nextThreadId]: {
            beforeTs: null,
            hasMore: true,
            loadingOlder: false,
          },
        }));

        // 打开线程时默认只展示“最新一页”（按 UA 边界 limit 计数），避免一次性渲染超长历史。
        // 需求：首屏固定使用较小页大小，后续手动“加载更早”再用更大的步进加载。
        const historyPageLimit = HISTORY_PAGE_LIMIT_OPEN_DEFAULT;
        const pagedChatItems = sliceByUaBoundaryLimit(historyChatItems, historyPageLimit);
        input.setChatByThread((prevChatByThread) => ({
          ...prevChatByThread,
          [nextThreadId]: capList(pagedChatItems, CHAT_ITEMS_CAP),
        }));

        // 线程打开后补拉 SQLite 最新一页历史：
        // - 覆盖可能缺失的 completed 文本与状态；
        // - 计算下一页 beforeTs（用于“加载更早消息”）。
        const previousAbortController = historyBackfillAbortControllerByThreadRef.current[nextThreadId];
        // 同线程在极端情况下（例如 reload/重复 open）仍可能存在旧 controller，先 abort 再替换，避免双跑。
        if (previousAbortController) previousAbortController.abort();
        const abortController = new AbortController();
        historyBackfillAbortControllerByThreadRef.current[nextThreadId] = abortController;

        void fetchThreadHistoryMessages(nextThreadId, {
          limit: historyPageLimit,
          beforeTs: null,
          signal: abortController.signal,
        })
          .then((historyItems) => {
            if (!historyItems.length) {
              input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => ({
                ...prevThreadHistoryMetaByThread,
                [nextThreadId]: {
                  beforeTs: null,
                  hasMore: false,
                  loadingOlder: false,
                },
              }));
              return;
            }

            input.setChatByThread((prevChatByThread) => {
              const localItems = prevChatByThread[nextThreadId] ?? [];
              const mergedChatItems = mergeHistoryChatItems({
                localItems,
                historyItems,
              });
              const normalizedChatItems = dropLegacyReasoningSummariesWhenV2Present(mergedChatItems);
              const pagedNormalizedChatItems = sliceByUaBoundaryLimit(normalizedChatItems, historyPageLimit);
              const nextBeforeTs = resolveNextBeforeTs(pagedNormalizedChatItems, null);

              input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => ({
                ...prevThreadHistoryMetaByThread,
                [nextThreadId]: {
                  beforeTs: nextBeforeTs,
                  hasMore: nextBeforeTs !== null,
                  loadingOlder: false,
                },
              }));

              return { ...prevChatByThread, [nextThreadId]: capList(pagedNormalizedChatItems, CHAT_ITEMS_CAP) };
            });
          })
          .catch(() => {
            // 回填失败不应阻断 WS 快照展示；保持 beforeTs=null 以禁用“加载更早”按钮。
          })
          .finally(() => {
            // 仅当 controller 未被新回填覆盖时才清理引用，避免误删新 controller。
            const latestAbortController = historyBackfillAbortControllerByThreadRef.current[nextThreadId];
            if (latestAbortController === abortController) {
              delete historyBackfillAbortControllerByThreadRef.current[nextThreadId];
            }
          });

        // 打开线程后立即同步“初始上下文使用率”，避免等待增量事件。
        reportThreadContextUsagePercent(nextThreadId, (message.thread as any)?.contextUsagePercent);
        // 打开线程成功后，通知上层结束“会话切换中”遮蔽态。
        input.onThreadOpened?.({
          threadId: nextThreadId,
          cwd: openedThreadCwd || null,
        });
        return;
      }

      if (message.type === "thread_turns") {
        const threadId = String(message.threadId ?? "");
        const previousMeta = threadTurnsMetaByThreadRef.current[threadId];
        const createdAtMs = previousMeta?.createdAtMs ?? Date.now();

        input.setChatByThread((prevChatByThread) => {
          const existingChatItems = prevChatByThread[threadId] ?? [];
          const olderChatItems = Array.isArray(message.chatItems) ? message.chatItems : [];
          if (!olderChatItems.length) return prevChatByThread;
          const existingKeys = new Set(existingChatItems.map((chatItem) => resolveChatItemDedupKey(chatItem.id)));
          const mergedChatItems = [
            ...olderChatItems.filter((chatItem) => !existingKeys.has(resolveChatItemDedupKey(chatItem.id))),
            ...existingChatItems,
          ];
          return { ...prevChatByThread, [threadId]: capList(mergedChatItems, CHAT_ITEMS_CAP) };
        });

        input.setThreadTurnsMetaByThread((prevThreadTurnsMetaByThread) => ({
          ...prevThreadTurnsMetaByThread,
          [threadId]: {
            createdAtMs,
            turnsStart: message.turnsStart,
            turnsTotal: message.turnsTotal,
            loadingOlder: false,
          },
        }));
        return;
      }

      if (message.type === "todo_plan_update") {
        input.onThreadTodoPlanUpdate?.(message.update);
        return;
      }

      if (message.type === "thread_context_usage") {
        reportThreadContextUsagePercent(message.threadId, message.usagePercent);
        return;
      }

      if (message.type === "chat_ops") {
        // 默认仅对当前线程实时应用 streaming ops，避免后台线程占用主线程导致切换/输入卡顿。
        const currentThreadId = currentThreadIdRef.current;
        if (!currentThreadId || message.threadId !== currentThreadId) return;

        const ops = Array.isArray(message.ops) ? message.ops : [];
        if (!ops.length) return;
        const threadOpBucket = pendingOpsByThreadRef.current[message.threadId] ?? (pendingOpsByThreadRef.current[message.threadId] = []);
        threadOpBucket.push(...ops);
        scheduleFlushThreadOps();
        return;
      }

      if (message.type === "user_input_required") {
        const rawThreadId =
          typeof message.threadId === "string" || message.threadId === null ? message.threadId : extractThreadIdFromParams(message.params);
        const normalizedThreadId = typeof rawThreadId === "string" ? rawThreadId.trim() : null;
        const pendingKey = normalizedThreadId ? normalizedThreadId : "__global__";
        input.setPendingByThread((prevPendingByThread) => {
          const existingPending = prevPendingByThread[pendingKey];
          // 同一 request 重复推送时保持草稿稳定，不重复覆盖。
          if (
            isSamePendingRequest({
              existing: existingPending,
              requestId: message.requestId,
              method: message.method,
              threadId: normalizedThreadId,
            })
          ) {
            return prevPendingByThread;
          }
          return {
            ...prevPendingByThread,
            [pendingKey]: {
              requestId: message.requestId,
              threadId: normalizedThreadId,
              method: message.method,
              params: message.params,
              fileChanges: Array.isArray(message.fileChanges) ? message.fileChanges : undefined,
            },
          };
        });

        const auditThreadId = normalizedThreadId || currentThreadIdRef.current || "";
        if (auditThreadId && shouldAppendRequiredAuditMessage(message.method)) {
          const requiredChatItem = buildUserInputRequiredChatItem({
            threadId: normalizedThreadId,
            requestId: message.requestId,
            method: message.method,
            params: message.params,
            ts: Date.now(),
          });
          input.setChatByThread((prevChatByThread) =>
            upsertChatItemById({
              prevChatByThread,
              threadId: auditThreadId,
              chatItem: requiredChatItem,
            }),
          );
        }
        // required 顶部提示：在“需要审批/需要选择”阶段立即提醒，并提供跳转入口。
        const requiredNotice = buildApprovalRequiredNotice({
          threadId: auditThreadId || null,
          pendingThreadId: normalizedThreadId,
          requestId: message.requestId,
          method: message.method,
          createdAtMs: Date.now(),
        });
        if (requiredNotice) input.onUserInputRequiredNotice?.(requiredNotice);
        return;
      }

      if (message.type === "user_input_resolved") {
        input.setPendingByThread((prevPendingByThread) => {
          let changed = false;
          const next: Record<string, PendingRequest> = { ...prevPendingByThread };
          for (const [key, pending] of Object.entries(prevPendingByThread)) {
            if (pending.requestId !== message.requestId) continue;
            delete next[key];
            changed = true;
          }
          return changed ? next : prevPendingByThread;
        });

        const normalizedThreadId = typeof message.threadId === "string" ? message.threadId.trim() : "";
        const auditThreadId = normalizedThreadId || currentThreadIdRef.current || "";
        if (auditThreadId) {
          // resolved 审计消息：用于在聊天流里展示“结果”。
          const resolvedChatItem = buildUserInputResolvedChatItem({
            threadId: normalizedThreadId || null,
            requestId: message.requestId,
            method: typeof message.method === "string" ? message.method : "",
            response: message.response,
            mappedResponse: message.mappedResponse,
            requestParams: message.requestParams,
            ts: Date.now(),
          });
          input.setChatByThread((prevChatByThread) =>
            upsertChatItemById({
              prevChatByThread,
              threadId: auditThreadId,
              chatItem: resolvedChatItem,
            }),
          );
        }
        return;
      }

      if (message.type === "error") {
        // 统一先做一层错误文案归一化，再用于全局提示和消息级失败原因。
        const normalizedErrorMessage = normalizeWsErrorMessage(message.message);
        const openThreadFailed = isOpenThreadErrorMessage(message.message);
        if (openThreadFailed) input.onThreadOpenFailed?.();

        if (isUnauthorizedErrorMessage(message.message)) {
          unauthorizedDisconnectRef.current = true;
          input.setAuth("unauthed");
          input.setUser(null);
          input.setStatus("disconnected");
          input.setError(translate("app.error.authExpired"));
          if (socket.connected) socket.disconnect();
          return;
        }

        let failedOpenThreadTarget: string | null = null;
        if (typeof message.clientMessageId === "string" && message.clientMessageId.trim()) {
          const clientMessageId = message.clientMessageId.trim();
          // 错误回包等价于“负 ack”，需要立即出队，避免重连后重复重发同一失败请求。
          input.wsOutboxRef.current.delete(clientMessageId);
          failedOpenThreadTarget = consumeTrackedOpenThreadRequest(clientMessageId);
          input.onSubmitError?.(clientMessageId, normalizedErrorMessage);
        }

        // 当前选中线程如果已被后端清理，清空本地 threadId，避免每次连接都尝试打开同一失效线程。
        if (openThreadFailed && isOpenThreadMissingErrorMessage(message.message)) {
          const currentThreadId = currentThreadIdRef.current;
          if (failedOpenThreadTarget && currentThreadId && failedOpenThreadTarget === currentThreadId) {
            currentThreadIdRef.current = null;
            localStorage.removeItem("threadId");
            input.setCurrentThreadId((previousThreadId) =>
              previousThreadId === failedOpenThreadTarget ? null : previousThreadId,
            );
          }
        }
        input.setError(normalizedErrorMessage);
      }
    };

    const handleConnect = () => {
      input.reconnectAttemptRef.current = 0;
      // 重连后清空边沿检测基线，避免把重连造成的状态差异误判为“会话完成”。
      lastActiveTurnCountByThreadRef.current = {};
      flushWsOutbox(socket);
    };

    const handleDisconnect = (reason: string) => {
      if (input.wsRef.current === socket) input.wsRef.current = null;
      if (closedByUs) return;

      if (unauthorizedDisconnectRef.current) {
        unauthorizedDisconnectRef.current = false;
        input.setStatus("disconnected");
        return;
      }

      const normalizedReason = String(reason || "").toLowerCase();
      input.setStatus("reconnecting");

      // 服务端主动断开（io server disconnect）默认不会自动重连，这里手动触发重连。
      if (normalizedReason === "io server disconnect") {
        input.reconnectAttemptRef.current += 1;
        socket.connect();
      }
    };

    const handleConnectError = (err: Error) => {
      const errorMessage = String(err?.message || "").toLowerCase();
      if (isUnauthorizedErrorMessage(errorMessage)) {
        unauthorizedDisconnectRef.current = true;
        input.setAuth("unauthed");
        input.setUser(null);
        input.setStatus("disconnected");
        input.setError(translate("app.error.authExpired"));
        return;
      }
      input.setStatus("reconnecting");
    };

    const handleReconnectAttempt = (attempt: number) => {
      input.reconnectAttemptRef.current = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : input.reconnectAttemptRef.current + 1;
      input.setStatus("reconnecting");
    };

    const handleReconnect = () => {
      input.reconnectAttemptRef.current = 0;
    };

    const handleReconnectFailed = () => {
      input.setStatus("disconnected");
    };

    socket.on("connect", handleConnect);
    socket.on("message", handleSocketMessage);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);
    socket.io.on("reconnect_attempt", handleReconnectAttempt);
    socket.io.on("reconnect", handleReconnect);
    socket.io.on("reconnect_failed", handleReconnectFailed);

    return () => {
      closedByUs = true;
      socket.off("connect", handleConnect);
      socket.off("message", handleSocketMessage);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleConnectError);
      socket.io.off("reconnect_attempt", handleReconnectAttempt);
      socket.io.off("reconnect", handleReconnect);
      socket.io.off("reconnect_failed", handleReconnectFailed);
      socket.disconnect();
      if (input.wsRef.current === socket) input.wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.auth]);

  const send = useCallback(
    (message: unknown) => {
      const socket = input.wsRef.current;
      if (!socket || !socket.connected) return;
      socket.emit("message", message);
    },
    [input.wsRef],
  );

  const openThread = useCallback(
    (threadId?: string, opts?: { cwd?: string }) => {
      if (threadId && threadId.trim()) {
        const normalizedThreadId = threadId.trim();
        desiredThreadIdRef.current = normalizedThreadId;
        const openThreadMessageId = queueWsMessage({ type: "open_thread", threadId: normalizedThreadId });
        trackOpenThreadRequest(openThreadMessageId, normalizedThreadId);
        return;
      }
      desiredThreadIdRef.current = null;
      // 新建线程时优先沿用 codex-cli 侧默认值，避免前端硬编码覆盖。
      const openThreadMessage: Record<string, unknown> = { type: "open_thread" };
      if (typeof opts?.cwd === "string" && opts.cwd.trim()) openThreadMessage.cwd = opts.cwd.trim();
      if (input.webModelDefaults.model) openThreadMessage.model = input.webModelDefaults.model;
      const openThreadMessageId = queueWsMessage(openThreadMessage);
      trackOpenThreadRequest(openThreadMessageId, null);
    },
    [input.webModelDefaults.model, queueWsMessage, trackOpenThreadRequest],
  );

  const loadEarlierHistoryMessages = useCallback(
    (threadId: string) => {
      const normalizedThreadId = String(threadId ?? "").trim();
      if (!normalizedThreadId) return;

      const threadMeta = threadHistoryMetaByThreadRef.current[normalizedThreadId];
      if (!threadMeta || threadMeta.loadingOlder || !threadMeta.hasMore || threadMeta.beforeTs === null) return;

      // beforeTs：本次请求的“更早消息”上界游标（exclusive）。
      const beforeTs = threadMeta.beforeTs;
      const historyPageLimit = historyLoadOlderPageLimitRef.current;

      input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => {
        const current = prevThreadHistoryMetaByThread[normalizedThreadId];
        if (!current || current.loadingOlder) return prevThreadHistoryMetaByThread;
        return {
          ...prevThreadHistoryMetaByThread,
          [normalizedThreadId]: { ...current, loadingOlder: true },
        };
      });

      const previousAbortController = historyLoadOlderAbortControllerByThreadRef.current[normalizedThreadId];
      // 同一线程重复点击“加载更早”时，先 abort 上一次请求，避免乱序回写。
      if (previousAbortController) previousAbortController.abort();
      const abortController = new AbortController();
      historyLoadOlderAbortControllerByThreadRef.current[normalizedThreadId] = abortController;

      void fetchThreadHistoryMessages(normalizedThreadId, {
        limit: historyPageLimit,
        beforeTs,
        signal: abortController.signal,
      })
        .then((historyItems) => {
          if (!historyItems.length) {
            input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => {
              const current = prevThreadHistoryMetaByThread[normalizedThreadId];
              if (!current) return prevThreadHistoryMetaByThread;
              return {
                ...prevThreadHistoryMetaByThread,
                [normalizedThreadId]: { ...current, hasMore: false, loadingOlder: false },
              };
            });
            return;
          }

          input.setChatByThread((prevChatByThread) => {
            const localItems = prevChatByThread[normalizedThreadId] ?? [];
            const mergedChatItems = mergeHistoryChatItems({
              localItems,
              historyItems,
            });
            const normalizedChatItems = dropLegacyReasoningSummariesWhenV2Present(mergedChatItems);
            return { ...prevChatByThread, [normalizedThreadId]: capList(normalizedChatItems, CHAT_ITEMS_CAP) };
          });

          const nextBeforeTs = resolveNextBeforeTs(historyItems, beforeTs);
          input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => {
            const current = prevThreadHistoryMetaByThread[normalizedThreadId];
            if (!current) return prevThreadHistoryMetaByThread;
            return {
              ...prevThreadHistoryMetaByThread,
              [normalizedThreadId]: {
                ...current,
                beforeTs: nextBeforeTs,
                hasMore: nextBeforeTs !== null,
                loadingOlder: false,
              },
            };
          });
        })
        .catch(() => {
          input.setThreadHistoryMetaByThread((prevThreadHistoryMetaByThread) => {
            const current = prevThreadHistoryMetaByThread[normalizedThreadId];
            if (!current) return prevThreadHistoryMetaByThread;
            return {
              ...prevThreadHistoryMetaByThread,
              [normalizedThreadId]: { ...current, loadingOlder: false },
            };
          });
        })
        .finally(() => {
          const latestAbortController = historyLoadOlderAbortControllerByThreadRef.current[normalizedThreadId];
          if (latestAbortController === abortController) {
            delete historyLoadOlderAbortControllerByThreadRef.current[normalizedThreadId];
          }
        });
    },
    [input.setChatByThread, input.setThreadHistoryMetaByThread],
  );

  return {
    queueWsMessage,
    send,
    openThread,
    loadEarlierHistoryMessages,
  };
}
