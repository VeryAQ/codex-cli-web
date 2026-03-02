import { projectCodexEvent } from "../projector/projectCodexEvent";
import type { SqliteHistoryStore } from "../sqlite/sqliteHistoryStore";
import type { CodexEventPayload, HistoryIngestService, RecordCodexEventInput } from "../types";

/**
 * 创建历史写入服务时的依赖参数。
 */
export type CreateHistoryIngestServiceOptions = {
  store: SqliteHistoryStore;
  nowMs?: () => number;
};

/**
 * 构造历史写入编排服务：
 * - 为每条事件分配 thread 内递增 seq；
 * - 使用事务保证 raw/message/chunk 的原子写入。
 */
export function createHistoryIngestService(options: CreateHistoryIngestServiceOptions): HistoryIngestService {
  const nowMsProvider = options.nowMs ?? (() => Date.now());

  return {
    /**
     * 记录一条 Codex 事件并投影到结构化历史表。
     */
    async recordCodexEvent(input: RecordCodexEventInput): Promise<void> {
      const nowMs = nowMsProvider();
      const payload: CodexEventPayload = { method: input.method, params: input.params };

      options.store.withTransaction(() => {
        const projected = projectCodexEvent({
          threadId: input.threadId,
          event: payload,
          nowMs,
        });
        if (projected.message) options.store.upsertMessage(projected.message);
        if (projected.messages?.length) {
          for (const message of projected.messages) {
            options.store.upsertMessage(message);
          }
        }
      });
    },

    /**
     * 刷新并关闭写入资源。
     */
    async flushAndClose(): Promise<void> {
      options.store.close();
    },
  };
}
