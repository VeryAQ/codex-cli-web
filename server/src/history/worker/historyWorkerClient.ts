import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { ChatItem, DiffData } from "../../chat/types";
import type { GetHistoryMessageDiffInput, ListHistoryMessagesInput, ListThreadFileChangesInput } from "../query/historyQueryService";
import type { RecordCodexEventInput } from "../types";
import type { HistoryWorkerData, HistoryWorkerRequest, HistoryWorkerResponse } from "./historyWorkerTypes";

/**
 * 单个 history worker 的客户端封装：
 * - 负责 requestId 分配；
 * - 负责 Promise 挂起与回包匹配；
 * - 负责在 worker 退出时 fail-fast。
 */

/**
 * 解析 worker 脚本路径：
 * - 生产环境：`dist/.../historyWorker.js`
 * - 开发环境：`src/.../historyWorker.ts`（依赖 tsx/vitest 的 loader 能力）
 */
function resolveHistoryWorkerScriptPath(): string {
  const jsPath = path.join(__dirname, "historyWorker.js");
  if (fs.existsSync(jsPath)) return jsPath;

  const tsPath = path.join(__dirname, "historyWorker.ts");
  if (!fs.existsSync(tsPath)) throw new Error("history worker script not found");

  // tsx 模式：当主进程由 tsx/vitest loader 驱动时，worker 线程通常可继承同样的 execArgv/loader。
  const execArgvJoined = process.execArgv.join(" ");
  const canRunTypeScript = execArgvJoined.includes("tsx") || execArgvJoined.includes("ts-node");
  if (canRunTypeScript) return tsPath;

  throw new Error("history worker requires compiled JS (run build) or a TS loader (tsx)");
}

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
  timeout: NodeJS.Timeout | null;
};

/**
 * 可分发的 Omit：
 * - 避免 `keyof (A | B)` 取交集导致联合类型成员字段丢失；
 * - 用于在 `HistoryWorkerRequest` 联合类型上安全移除 `requestId`。
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * worker 请求消息（不含 requestId）。
 */
type HistoryWorkerRequestWithoutId = DistributiveOmit<HistoryWorkerRequest, "requestId">;

export type HistoryWorkerClient = {
  recordEvent: (input: RecordCodexEventInput) => Promise<void>;
  listMessages: (input: ListHistoryMessagesInput) => Promise<ChatItem[]>;
  listThreadFileChanges: (threadId: string) => Promise<ChatItem[]>;
  getMessageDiff: (input: GetHistoryMessageDiffInput) => Promise<DiffData | null>;
  close: () => Promise<void>;
};

export type CreateHistoryWorkerClientOptions = {
  dbPath: string;
  /**
   * name：仅用于日志/调试定位 worker 实例（不影响逻辑）。
   */
  name: string;
};

/**
 * 创建 history worker client。
 */
export function createHistoryWorkerClient(options: CreateHistoryWorkerClientOptions): HistoryWorkerClient {
  const scriptPath = resolveHistoryWorkerScriptPath();
  const workerData: HistoryWorkerData = { dbPath: options.dbPath };
  const worker = new Worker(scriptPath, { workerData });

  // nextRequestId：单 worker 内自增请求 id（从 1 开始，便于调试）。
  let nextRequestId = 1;
  // pendingById：挂起请求表，用于匹配 worker 回包。
  const pendingById = new Map<number, PendingRequest>();
  // isClosed：标记 client 是否已关闭，防止重复发送请求。
  let isClosed = false;
  // closeReason：记录关闭原因，便于在后续请求中返回更可读的错误信息。
  let closeReason: Error | null = null;

  const rejectAllPending = (reason: unknown) => {
    for (const [requestId, pending] of pendingById.entries()) {
      pendingById.delete(requestId);
      if (pending.timeout) clearTimeout(pending.timeout);
      pending.reject(reason);
    }
  };

  worker.on("message", (raw: unknown) => {
    const msg = (raw ?? {}) as Partial<HistoryWorkerResponse>;
    const requestId = Number(msg.requestId);
    if (!Number.isFinite(requestId)) return;

    const pending = pendingById.get(requestId);
    if (!pending) return;
    pendingById.delete(requestId);
    if (pending.timeout) clearTimeout(pending.timeout);

    if (msg.ok === true) {
      pending.resolve((msg as any).result);
      return;
    }

    pending.reject(new Error(String((msg as any).error ?? "worker_error")));
  });

  worker.on("error", (err) => {
    // worker 线程抛出未捕获异常时会触发 error 事件；记录日志便于线上排障。
    // eslint-disable-next-line no-console
    console.error(`history worker error (${options.name})`, err);
    closeReason = err instanceof Error ? err : new Error(String(err));
    rejectAllPending(err);
  });

  worker.on("exit", (code) => {
    isClosed = true;
    closeReason = new Error(`history worker exited (${options.name}, code=${code})`);
    // eslint-disable-next-line no-console
    console.warn(String(closeReason.message));
    rejectAllPending(closeReason);
  });

  /**
   * 发送请求并返回 Promise。
   */
  const request = <T>(message: HistoryWorkerRequestWithoutId): Promise<T> => {
    if (isClosed) return Promise.reject(closeReason ?? new Error("history worker is closed"));

    const requestId = nextRequestId;
    nextRequestId += 1;

    return new Promise<T>((resolve, reject) => {
      // timeoutMs：防御性超时，避免 worker 无回包导致 pending 泄漏。
      const timeoutMs = 60_000;
      const timeout = setTimeout(() => {
        pendingById.delete(requestId);
        reject(new Error("history worker request timeout"));
      }, timeoutMs);

      pendingById.set(requestId, { resolve: resolve as any, reject, timeout });
      worker.postMessage({ requestId, ...(message as any) });
    });
  };

  return {
    async recordEvent(input: RecordCodexEventInput): Promise<void> {
      await request<null>({ type: "record_event", input });
    },

    async listMessages(input: ListHistoryMessagesInput): Promise<ChatItem[]> {
      return request<ChatItem[]>({ type: "list_messages", input });
    },

    async listThreadFileChanges(threadId: string): Promise<ChatItem[]> {
      const normalizedThreadId = String(threadId ?? "").trim();
      return request<ChatItem[]>({ type: "list_thread_file_changes", input: { threadId: normalizedThreadId } as ListThreadFileChangesInput });
    },

    async getMessageDiff(input: GetHistoryMessageDiffInput): Promise<DiffData | null> {
      return request<DiffData | null>({ type: "get_message_diff", input });
    },

    async close(): Promise<void> {
      if (isClosed) return;
      try {
        await request<null>({ type: "close" });
      } catch {
        // close best-effort：worker 可能已 crash/退出，不应阻塞关闭流程。
      }
      isClosed = true;
      closeReason = new Error("history worker closed");
      rejectAllPending(closeReason);
      await worker.terminate().catch(() => 0);
    },
  };
}
