/**
 * 历史模块统一出口：集中导出公共类型与运行时构造器。
 */
import { createHistoryIngestService } from "./ingest/historyIngestService";
import { createHistoryQueryService } from "./query/historyQueryService";
import { createSqliteHistoryStore } from "./sqlite/sqliteHistoryStore";
import { createHistoryWorkerPool } from "./worker/historyWorkerPool";
import type { HistoryQueryService } from "./query/historyQueryService";
import type { HistoryIngestService, WebHistoryMode } from "./types";

export type {
  CodexEventPayload,
  HistoryIngestService,
  RecordCodexEventInput,
  WebHistoryMode,
} from "./types";

/**
 * 历史运行时实例。
 */
export type WebHistoryRuntime = {
  ingest: HistoryIngestService;
  query: HistoryQueryService;
  close: () => Promise<void>;
};

/**
 * 创建历史运行时参数。
 */
export type CreateWebHistoryRuntimeOptions = {
  mode: WebHistoryMode;
  dbPath: string;
  /**
   * historyWorkerCount：
   * - 0：禁用 worker（回退主线程直连 SQLite）；
   * - >=1：启用 worker pool。
   */
  workerCount: number;
};

/**
 * 根据配置模式创建历史运行时：
 * - off: 不创建任何历史资源；
 * - shadow/primary: 初始化 SQLite store 与 ingest 服务。
 */
export function createWebHistoryRuntime(options: CreateWebHistoryRuntimeOptions): WebHistoryRuntime | null {
  if (options.mode === "off") return null;

  const normalizedWorkerCount = Number.isFinite(options.workerCount) ? Math.max(0, Math.floor(options.workerCount)) : 0;
  if (normalizedWorkerCount > 0) {
    try {
      const pool = createHistoryWorkerPool({ dbPath: options.dbPath, workerCount: normalizedWorkerCount });
      return {
        ingest: pool.ingest,
        query: pool.query,
        async close(): Promise<void> {
          await pool.close();
        },
      };
    } catch (err) {
      // worker 启动失败时回退主线程直连，保证服务可用性。
      // eslint-disable-next-line no-console
      console.warn(`history worker pool init failed; fallback to main-thread sqlite. err=${String(err)}`);
    }
  }

  // SQLite store 负责底层读写，ingest 负责事件编排与投影。
  const store = createSqliteHistoryStore({ dbPath: options.dbPath });
  const ingest = createHistoryIngestService({ store });
  const query = createHistoryQueryService({ store });

  return {
    ingest,
    query,
    async close(): Promise<void> {
      await ingest.flushAndClose();
    },
  };
}
