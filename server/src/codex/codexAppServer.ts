import { AppServerProcess } from "./appServerProcess";
import type { CodexHistoryPersistence } from "./cliArgs";
import type { JsonRpcId, ServerRequest } from "./jsonrpc";
import { JsonRpcClient } from "./jsonrpc";

type ThreadSummary = {
  id: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  modelProvider: string;
};

export type CodexAppServerNotification = { method: string; params: unknown };

export type CodexAppServerStatus = {
  pid: number | null;
  running: boolean;
  ready: boolean;
  readyState: "starting" | "ready" | "error";
  readyError?: string;
  lastExit?: { code: number | null; signal: NodeJS.Signals | null };
};

export class CodexAppServer {
  private readonly proc: AppServerProcess;
  private readonly rpc: JsonRpcClient;
  private readonly ready: Promise<void>;
  private readyState: CodexAppServerStatus["readyState"] = "starting";
  private readyError: string | null = null;
  private lastExit: CodexAppServerStatus["lastExit"] | null = null;
  /**
   * `thread/read` 方法支持情况缓存：
   * - unknown：未探测
   * - supported：支持 `thread/read`
   * - unsupported：不支持 `thread/read`（Windows/旧版本）
   */
  private threadReadSupport: "unknown" | "supported" | "unsupported" = "unknown";

  constructor(opts: {
    codexBin: string;
    cwd: string;
    historyPersistence?: CodexHistoryPersistence | null;
    disableResponseStorage?: boolean | null;
    appServerArgs?: string[];
  }) {
    this.proc = new AppServerProcess({
      codexBin: opts.codexBin,
      args: opts.appServerArgs,
      cwd: opts.cwd,
      historyPersistence: opts.historyPersistence,
      disableResponseStorage: opts.disableResponseStorage,
    });
    this.rpc = new JsonRpcClient({ send: (m) => this.proc.send(m) }, { idPrefix: "web-" });

    this.proc.on("message", (msg) => void this.rpc.handleMessage(msg));
    this.proc.on("stderr", (line) => {
      // eslint-disable-next-line no-console
      console.warn(String(line).trimEnd());
    });
    this.proc.on("exit", (code, signal) => {
      this.lastExit = { code, signal };
      // eslint-disable-next-line no-console
      console.error(`codex app-server exited (code=${code}, signal=${signal})`);
    });

    this.ready = this.initialize()
      .then(() => {
        this.readyState = "ready";
      })
      .catch((err) => {
        this.readyState = "error";
        this.readyError = String(err);
        // eslint-disable-next-line no-console
        console.error(`Failed to initialize codex app-server: ${String(err)}`);
        throw err;
      });
  }

  onNotification(handler: (n: CodexAppServerNotification) => void): () => void {
    return this.rpc.onNotification((method, params) => handler({ method, params }));
  }

  onServerRequest(handler: (req: ServerRequest) => Promise<unknown> | unknown): void {
    this.rpc.onServerRequest(handler);
  }

  async listThreads(limit = 30): Promise<ThreadSummary[]> {
    await this.ready;
    const res = (await this.rpc.request("thread/list", { limit })) as any;
    const data = Array.isArray(res?.data) ? res.data : [];
    return data.map((t: any) => ({
      id: String(t.id),
      preview: String(t.preview ?? ""),
      createdAt: Number(t.createdAt ?? 0),
      updatedAt: Number(t.updatedAt ?? 0),
      cwd: String(t.cwd ?? ""),
      modelProvider: String(t.modelProvider ?? ""),
    }));
  }

  async startThread(params: {
    cwd: string;
    approvalPolicy: "untrusted" | "on-failure" | "on-request" | "never";
    sandbox: "read-only" | "workspace-write" | "danger-full-access";
    model?: string;
  }): Promise<any> {
    await this.ready;
    const res = await this.rpc.request("thread/start", {
      cwd: params.cwd,
      approvalPolicy: params.approvalPolicy,
      sandbox: params.sandbox,
      experimentalRawEvents: false,
      persistExtendedHistory: true,
      model: params.model,
    });
    const r = res as any;
    const thread = r?.thread ?? r;
    if (r?.thread && thread && typeof thread === "object") {
      return {
        ...(thread as any),
        model: r.model,
        approvalPolicy: r.approvalPolicy,
        sandbox: r.sandbox,
      };
    }
    return thread;
  }

  async resumeThread(threadId: string): Promise<any> {
    await this.ready;
    const res = await this.rpc.request("thread/resume", { threadId, persistExtendedHistory: true });
    return (res as any).thread ?? res;
  }

  async readThread(threadId: string, includeTurns: boolean): Promise<any> {
    await this.ready;
    if (this.threadReadSupport === "unsupported") {
      return this.readThreadFallback(threadId, includeTurns);
    }

    try {
      const res = await this.rpc.request("thread/read", { threadId, includeTurns });
      this.threadReadSupport = "supported";
      return (res as any).thread ?? res;
    } catch (err) {
      if (this.isJsonRpcMethodNotFoundError(err)) {
        this.threadReadSupport = "unsupported";
        return this.readThreadFallback(threadId, includeTurns);
      }
      throw err;
    }
  }

  /**
   * 当 `thread/read` 不可用时的降级读取：
   * - includeTurns=true：通过 resume 获取线程对象（best-effort 包含 turns）
   * - includeTurns=false：通过 listThreads 查到最小信息（主要用于 cwd 权限校验/广播过滤）
   */
  private async readThreadFallback(threadId: string, includeTurns: boolean): Promise<any> {
    if (includeTurns) {
      return this.resumeThread(threadId);
    }

    const candidates = await this.listThreads(2000).catch(() => []);
    const found = candidates.find((t) => String((t as any)?.id ?? "") === threadId) ?? null;
    if (found) return found;

    // listThreads 未命中时最后回退到 resume（可能更重，但能尽力拿到 cwd）。
    // If not found in list, fallback to resume as a last resort.
    return this.resumeThread(threadId);
  }

  /**
   * 判断 JSON-RPC “method not found” 错误。
   */
  private isJsonRpcMethodNotFoundError(err: unknown): boolean {
    const e = err as any;
    const code = typeof e?.code === "number" ? e.code : null;
    if (code === -32601) return true;
    const message = String(e?.message ?? "").toLowerCase();
    return message.includes("method not found") || message.includes("unknown method");
  }

  async startTurn(
    threadId: string,
    text: string,
    opts?: {
      model?: string;
      effort?: string;
      approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
      sandbox?: "read-only" | "workspace-write" | "danger-full-access";
      collaborationMode?: unknown;
    },
  ): Promise<any> {
    await this.ready;
    return this.rpc.request("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
      model: opts?.model,
      effort: opts?.effort,
      approvalPolicy: opts?.approvalPolicy,
      sandboxPolicy: sandboxModeToSandboxPolicy(opts?.sandbox),
      collaborationMode: opts?.collaborationMode,
    });
  }

  async interruptTurn(threadId: string, turnId: string): Promise<any> {
    await this.ready;
    return this.rpc.request("turn/interrupt", { threadId, turnId });
  }

  respond(id: JsonRpcId, result: unknown): void {
    this.rpc.respond(id, result);
  }

  getStatus(): CodexAppServerStatus {
    const child = this.proc.child;
    const pid = typeof child.pid === "number" ? child.pid : null;
    const running = pid !== null && child.exitCode === null && !child.killed;
    return {
      pid,
      running,
      ready: this.readyState === "ready",
      readyState: this.readyState,
      readyError: this.readyError ?? undefined,
      lastExit: this.lastExit ?? undefined,
    };
  }

  dispose(): void {
    this.proc.dispose();
  }

  async listModels(): Promise<any> {
    await this.ready;
    return this.rpc.request("model/list", {});
  }

  async listExperimentalFeatures(): Promise<any> {
    await this.ready;
    return this.rpc.request("experimentalFeature/list", {});
  }

  async listCollaborationModes(): Promise<any> {
    await this.ready;
    return this.rpc.request("collaborationMode/list", {});
  }

  async setConfigValue(params: { keyPath: string; value: unknown; mergeStrategy: "replace" }): Promise<any> {
    await this.ready;
    return this.rpc.request("config/value/write", params);
  }

  async listSkills(): Promise<any> {
    await this.ready;
    return this.rpc.request("skills/list", {});
  }

  async setSkillEnabled(params: { path: string; enabled: boolean }): Promise<any> {
    await this.ready;
    return this.rpc.request("skills/config/write", params);
  }

  async setThreadName(params: { threadId: string; name: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/name/set", params);
  }

  async startReview(params: { threadId: string; target: unknown }): Promise<any> {
    await this.ready;
    return this.rpc.request("review/start", params);
  }

  async startCompact(params: { threadId: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/compact/start", params);
  }

  async forkThread(params: { threadId: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/fork", { ...params, persistExtendedHistory: true });
  }

  async archiveThread(params: { threadId: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/archive", params);
  }

  async unarchiveThread(params: { threadId: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/unarchive", params);
  }

  async rollbackThread(params: { threadId: string; numTurns: number }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/rollback", params);
  }

  async cleanBackgroundTerminals(params: { threadId: string }): Promise<any> {
    await this.ready;
    return this.rpc.request("thread/backgroundTerminals/clean", params);
  }

  private async initialize(): Promise<void> {
    const params = {
      clientInfo: { name: "codex-cli-web", title: "codex-cli-web", version: "0.0.0" },
      // Required for persistExtendedHistory (Codex app-server will reject
      // persistFullHistory/persistExtendedHistory requests without this).
      capabilities: { experimentalApi: true },
    };
    await this.rpc.request("initialize", params);
    this.rpc.notify("initialized");
  }
}

function sandboxModeToSandboxPolicy(mode: string | undefined): unknown {
  if (mode === "read-only") return { type: "readOnly" };
  if (mode === "workspace-write") return { type: "workspaceWrite" };
  if (mode === "danger-full-access") return { type: "dangerFullAccess" };
  return null;
}
