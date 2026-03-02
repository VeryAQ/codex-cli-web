import { parentPort, workerData } from "node:worker_threads";
import { createHistoryIngestService } from "../ingest/historyIngestService";
import { createHistoryQueryService } from "../query/historyQueryService";
import { createSqliteHistoryStore } from "../sqlite/sqliteHistoryStore";
import type { HistoryWorkerData, HistoryWorkerRequest, HistoryWorkerResponse } from "./historyWorkerTypes";

/**
 * history worker 线程入口：
 * - 独占 SQLite 连接（better-sqlite3 同步 API）；
 * - 在 worker 内执行 projector/查询，避免阻塞主线程事件循环。
 */

/**
 * 发送成功响应。
 */
function postOk(requestId: number, result: unknown): void {
  const port = parentPort;
  if (!port) return;
  const message: HistoryWorkerResponse = { requestId, ok: true, result };
  port.postMessage(message);
}

/**
 * 发送失败响应。
 */
function postError(requestId: number, err: unknown): void {
  const port = parentPort;
  if (!port) return;
  const error = String((err as any)?.message ?? err ?? "unknown_error");
  const message: HistoryWorkerResponse = { requestId, ok: false, error };
  port.postMessage(message);
}

/**
 * worker 入口初始化与消息处理。
 */
function main(): void {
  if (!parentPort) throw new Error("history worker requires parentPort");

  const data = (workerData ?? {}) as Partial<HistoryWorkerData>;
  const dbPath = String(data.dbPath ?? "").trim();
  if (!dbPath) throw new Error("history worker dbPath is required");

  // store/ingest/query：全部运行在 worker，避免主线程阻塞。
  const store = createSqliteHistoryStore({ dbPath });
  const ingest = createHistoryIngestService({ store });
  const query = createHistoryQueryService({ store });

  parentPort.on("message", (raw: unknown) => {
    const msg = (raw ?? {}) as Partial<HistoryWorkerRequest>;
    const requestId = Number(msg.requestId);
    const type = String((msg as any).type ?? "");
    if (!Number.isFinite(requestId) || requestId <= 0 || !type) return;

    void (async () => {
      try {
        if (type === "record_event") {
          await ingest.recordCodexEvent((msg as any).input);
          postOk(requestId, null);
          return;
        }

        if (type === "list_messages") {
          const items = await Promise.resolve(query.listMessages((msg as any).input));
          postOk(requestId, items);
          return;
        }

        if (type === "list_thread_file_changes") {
          const listThreadFileChanges = query.listThreadFileChanges;
          if (typeof listThreadFileChanges !== "function") {
            postOk(requestId, []);
            return;
          }
          const input = ((msg as any).input ?? {}) as { threadId?: unknown };
          const items = await Promise.resolve(listThreadFileChanges(String(input.threadId ?? "")));
          postOk(requestId, items);
          return;
        }

        if (type === "get_message_diff") {
          const getMessageDiff = query.getMessageDiff;
          if (typeof getMessageDiff !== "function") {
            postOk(requestId, null);
            return;
          }
          const diff = await Promise.resolve(getMessageDiff((msg as any).input));
          postOk(requestId, diff);
          return;
        }

        if (type === "close") {
          await ingest.flushAndClose();
          postOk(requestId, null);
          return;
        }
      } catch (err) {
        postError(requestId, err);
      }
    })();
  });
}

main();
