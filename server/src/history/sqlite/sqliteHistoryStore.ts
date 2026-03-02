import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { applyHistorySchema } from "./schema";

/**
 * 创建 SQLite 历史存储时的输入参数。
 */
export type SqliteHistoryStoreOptions = {
  dbPath: string;
};

/**
 * 结构化消息写入参数；允许部分字段更新。
 *
 * 说明：
 * - 本次重构移除了 raw_events/message_chunks；
 * - file_change 的 diff 结构化字段直接存入 messages 表（diff_*）。
 */
export type UpsertMessageInput = {
  threadId: string;
  messageId: string;
  role?: string;
  messageType?: string;
  status?: string;
  finalText?: string;
  /**
   * diffTitle：file_change 的展示标题（可空）。
   */
  diffTitle?: string;
  /**
   * diffChangesJson：file_change 的 changes JSON 数组字符串（可空）。
   */
  diffChangesJson?: string;
  /**
   * diffOutputDelta：file_change 的工具输出增量（会在 DB 内做追加）。
   */
  diffOutputDelta?: string;
  startedAtMs?: number;
  finishedAtMs?: number | null;
  createdAtMs?: number;
  updatedAtMs?: number;
};

/**
 * 结构化消息查询结果。
 */
export type MessageRecord = {
  threadId: string;
  messageId: string;
  role: string;
  messageType: string;
  status: string;
  finalText: string;
  diffTitle: string;
  diffChangesJson: string;
  diffOutput: string;
  startedAtMs: number;
  finishedAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
};

/**
 * file_change_entries 的行结构（用于文件变更列表的“索引查询”）。
 */
export type FileChangeEntryRecord = {
  threadId: string;
  messageId: string;
  tsMs: number;
  path: string;
  kind: string;
};

/**
 * 按“user/assistant 边界计数”的分页查询输入参数。
 */
export type ListMessagesByThreadUaBoundaryPageInput = {
  threadId: string;
  limit: number;
  beforeTs: number | null;
};

type MessageRow = {
  thread_id: string;
  message_id: string;
  role: string;
  message_type: string;
  status: string;
  final_text: string;
  diff_title: string;
  diff_changes_json: string;
  diff_output: string;
  started_at_ms: number;
  finished_at_ms: number | null;
  created_at_ms: number;
  updated_at_ms: number;
};

/**
 * SQLite 历史存储接口。
 */
export type SqliteHistoryStore = {
  upsertMessage: (input: UpsertMessageInput) => void;
  listMessagesByThread: (threadId: string) => MessageRecord[];
  /**
   * 列出线程内 file_change 的索引条目（按消息时间倒序）。
   */
  listFileChangeEntriesByThread: (threadId: string) => FileChangeEntryRecord[];
  /**
   * 按 (threadId, messageId) 主键查询单条消息。
   *
   * 说明：
   * - 用于历史 diff 详情等“按 id 点查”场景；
   * - 避免通过 listMessagesByThread 全量扫描长线程导致的延迟。
   */
  getMessageByThreadAndMessageId: (threadId: string, messageId: string) => MessageRecord | null;
  listMessagesByThreadUaBoundaryPage: (input: ListMessagesByThreadUaBoundaryPageInput) => MessageRecord[];
  incrementalVacuum: () => void;
  withTransaction: <T>(callback: () => T) => T;
  close: () => void;
};

/**
 * 统一归一化毫秒时间戳，避免出现负数和小数。
 */
function normalizeMs(rawMs: number | undefined, fallbackMs: number): number {
  const parsedMs = Number(rawMs);
  if (!Number.isFinite(parsedMs)) return fallbackMs;
  return Math.max(0, Math.floor(parsedMs));
}

  /**
   * 与 HistoryQueryService.resolveMessageTimestamp 对齐的 SQLite 时间戳表达式。
   *
   * 重要：该表达式必须与 schema.ts 里创建索引的 CASE 表达式保持一致。
   */
  const MESSAGE_TS_MS_SQL = `
  CASE
    WHEN finished_at_ms IS NOT NULL AND finished_at_ms > 0 THEN finished_at_ms
    WHEN started_at_ms > 0 THEN started_at_ms
    WHEN created_at_ms > 0 THEN created_at_ms
    WHEN updated_at_ms > 0 THEN updated_at_ms
    ELSE 0
  END
`;

/**
 * 将消息 SQL 行映射为领域对象。
 */
function mapMessageRow(row: MessageRow): MessageRecord {
  return {
    threadId: row.thread_id,
    messageId: row.message_id,
    role: row.role,
    messageType: row.message_type,
    status: row.status,
    finalText: row.final_text,
    diffTitle: row.diff_title,
    diffChangesJson: row.diff_changes_json,
    diffOutput: row.diff_output,
    startedAtMs: row.started_at_ms,
    finishedAtMs: row.finished_at_ms,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

type SqliteColumnInfoRow = {
  name: string;
};

type BoundaryCursorRow = {
  ts_ms: number;
  message_id: string;
};

type FileChangeEntryRow = {
  thread_id: string;
  message_id: string;
  ts_ms: number;
  path: string;
  kind: string;
};

/**
 * 为旧 messages 表补齐本次重构新增字段，避免升级后直接报错。
 */
function ensureMessageTableColumns(db: Database.Database): void {
  const rows = db.prepare("PRAGMA table_info(messages);").all() as SqliteColumnInfoRow[];
  const existingColumns = new Set(rows.map((row) => String(row.name ?? "").trim()).filter(Boolean));
  const maybeAddColumn = (name: string, typeSql: string) => {
    if (existingColumns.has(name)) return;
    try {
      db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${typeSql};`);
    } catch {
      // 迁移阶段仅 best-effort：避免异常阻断启动。
    }
  };

  maybeAddColumn("diff_title", "TEXT NOT NULL DEFAULT ''");
  maybeAddColumn("diff_changes_json", "TEXT NOT NULL DEFAULT ''");
  maybeAddColumn("diff_output", "TEXT NOT NULL DEFAULT ''");
}

/**
 * 创建 SQLite 历史存储实例。
 */
export function createSqliteHistoryStore(options: SqliteHistoryStoreOptions): SqliteHistoryStore {
  // 确保 DB 目录存在，避免首次启动时打开文件失败。
  const dbDirPath = path.dirname(path.resolve(options.dbPath));
  fs.mkdirSync(dbDirPath, { recursive: true });

  // 共享连接并复用 prepared statements，降低频繁写入开销。
  const db = new Database(options.dbPath);
  applyHistorySchema(db);
  ensureMessageTableColumns(db);

  const upsertMessageStatement = db.prepare(`
    INSERT INTO messages (
      thread_id,
      message_id,
      role,
      message_type,
      status,
      final_text,
      diff_title,
      diff_changes_json,
      diff_output,
      started_at_ms,
      finished_at_ms,
      created_at_ms,
      updated_at_ms
    ) VALUES (
      @threadId,
      @messageId,
      @role,
      @messageType,
      @status,
      @finalText,
      @diffTitle,
      @diffChangesJson,
      @diffOutputDelta,
      @startedAtMs,
      @finishedAtMs,
      @createdAtMs,
      @updatedAtMs
    )
    ON CONFLICT(thread_id, message_id) DO UPDATE SET
      role = excluded.role,
      message_type = excluded.message_type,
      status = excluded.status,
      final_text = CASE
        WHEN excluded.final_text <> '' THEN excluded.final_text
        ELSE messages.final_text
      END,
      diff_title = CASE
        WHEN excluded.diff_title <> '' THEN excluded.diff_title
        ELSE messages.diff_title
      END,
      diff_changes_json = CASE
        WHEN excluded.diff_changes_json <> '' THEN excluded.diff_changes_json
        ELSE messages.diff_changes_json
      END,
      diff_output = CASE
        WHEN excluded.diff_output <> '' THEN messages.diff_output || excluded.diff_output
        ELSE messages.diff_output
      END,
      started_at_ms = CASE
        WHEN excluded.started_at_ms > 0 THEN excluded.started_at_ms
        ELSE messages.started_at_ms
      END,
      finished_at_ms = COALESCE(excluded.finished_at_ms, messages.finished_at_ms),
      updated_at_ms = excluded.updated_at_ms
  `);

  const listMessagesByThreadStatement = db.prepare(`
    SELECT
      thread_id,
      message_id,
      role,
      message_type,
      status,
      final_text,
      diff_title,
      diff_changes_json,
      diff_output,
      started_at_ms,
      finished_at_ms,
      created_at_ms,
      updated_at_ms
    FROM messages
    WHERE thread_id = ?
    ORDER BY (${MESSAGE_TS_MS_SQL}) ASC, message_id ASC
  `);

  // getMessageByThreadAndMessageIdStatement：按主键直查单条消息，避免长线程详情查询扫描。
  const getMessageByThreadAndMessageIdStatement = db.prepare(`
    SELECT
      thread_id,
      message_id,
      role,
      message_type,
      status,
      final_text,
      diff_title,
      diff_changes_json,
      diff_output,
      started_at_ms,
      finished_at_ms,
      created_at_ms,
      updated_at_ms
    FROM messages
    WHERE thread_id = ?
      AND message_id = ?
    LIMIT 1
  `);

  const findUaBoundaryStartCursorStatement = db.prepare(`
    WITH boundary_desc AS (
      SELECT
        (${MESSAGE_TS_MS_SQL}) AS ts_ms,
        message_id
      FROM messages
      WHERE thread_id = @threadId
        AND role IN ('user', 'assistant')
        AND (@beforeTs IS NULL OR (${MESSAGE_TS_MS_SQL}) < @beforeTs)
      ORDER BY ts_ms DESC, message_id DESC
      LIMIT @limit
    )
    SELECT ts_ms, message_id
    FROM boundary_desc
    ORDER BY ts_ms ASC, message_id ASC
    LIMIT 1
  `);

  const findFirstUaBoundaryCursorStatement = db.prepare(`
    SELECT
      (${MESSAGE_TS_MS_SQL}) AS ts_ms,
      message_id
    FROM messages
    WHERE thread_id = @threadId
      AND role IN ('user', 'assistant')
      AND (@beforeTs IS NULL OR (${MESSAGE_TS_MS_SQL}) < @beforeTs)
    ORDER BY ts_ms ASC, message_id ASC
    LIMIT 1
  `);

  const listMessagesByThreadWindowStatement = db.prepare(`
    SELECT
      thread_id,
      message_id,
      role,
      message_type,
      status,
      final_text,
      diff_title,
      diff_changes_json,
      '' AS diff_output,
      started_at_ms,
      finished_at_ms,
      created_at_ms,
      updated_at_ms
    FROM messages
    WHERE thread_id = @threadId
      AND (@beforeTs IS NULL OR (${MESSAGE_TS_MS_SQL}) < @beforeTs)
      AND (
        @includePrefix = 1
        OR (${MESSAGE_TS_MS_SQL}) > @startTs
        OR ((${MESSAGE_TS_MS_SQL}) = @startTs AND message_id >= @startMessageId)
      )
    ORDER BY (${MESSAGE_TS_MS_SQL}) ASC, message_id ASC
  `);

  // listFileChangeEntriesByThreadStatement：按线程列出 file_change 索引条目，供 Query 层聚合使用。
  const listFileChangeEntriesByThreadStatement = db.prepare(`
    SELECT
      thread_id,
      message_id,
      ts_ms,
      path,
      kind
    FROM file_change_entries
    WHERE thread_id = ?
    ORDER BY ts_ms DESC, message_id DESC, path ASC
  `);

  // deleteFileChangeEntriesForMessageStatement：重建前先清理旧条目，避免残留。
  const deleteFileChangeEntriesForMessageStatement = db.prepare(`
    DELETE FROM file_change_entries
    WHERE thread_id = @threadId AND message_id = @messageId
  `);

  type FileChangeIndexSourceRow = { message_type: string; diff_changes_json: string; ts_ms: number };

  // getFileChangeIndexSourceStatement：从 messages 读取 file_change 的最新 diff_changes_json 与 ts_ms（与 SQL 表达式一致）。
  const getFileChangeIndexSourceStatement = db.prepare(`
    SELECT
      message_type,
      diff_changes_json,
      (${MESSAGE_TS_MS_SQL}) AS ts_ms
    FROM messages
    WHERE thread_id = ? AND message_id = ?
    LIMIT 1
  `);

  // upsertFileChangeEntryStatement：插入单条索引条目；主键为 (thread_id, message_id, path)。
  const upsertFileChangeEntryStatement = db.prepare(`
    INSERT INTO file_change_entries (
      thread_id,
      message_id,
      ts_ms,
      path,
      kind
    ) VALUES (
      @threadId,
      @messageId,
      @tsMs,
      @path,
      @kind
    )
    ON CONFLICT(thread_id, message_id, path) DO UPDATE SET
      ts_ms = excluded.ts_ms,
      kind = excluded.kind
  `);

  // 事务包装器：让上层服务可以在一个原子事务中完成多表写入。
  const runInTransaction = db.transaction((callback: () => unknown) => callback());

  /**
   * 安全解析 file_change 的 changes JSON，仅抽取 path/kind（忽略 diff）。
   */
  const parseFileChangeIndexChanges = (rawJson: string): Array<{ path: string; kind: string }> => {
    const normalizedJson = String(rawJson ?? "").trim();
    if (!normalizedJson) return [];
    try {
      const parsed = JSON.parse(normalizedJson) as unknown;
      if (!Array.isArray(parsed)) return [];
      const out: Array<{ path: string; kind: string }> = [];
      for (const rawChange of parsed) {
        const change = (rawChange ?? {}) as Record<string, unknown>;
        const changePath = String(change.path ?? "").trim();
        if (!changePath) continue;
        const changeKind = String(change.kind ?? "change").trim() || "change";
        out.push({ path: changePath, kind: changeKind });
      }
      return out;
    } catch {
      return [];
    }
  };

  /**
   * 重建某条消息对应的 file_change_entries 索引条目。
   *
   * 说明：
   * - 先清理旧条目，再按 messages 中的最新 diff_changes_json 重新插入；
   * - 依赖 SQL 的 ts_ms 表达式，保证与消息排序语义一致。
   */
  const rebuildFileChangeEntriesForMessage = (input: Pick<UpsertMessageInput, "threadId" | "messageId">): void => {
    deleteFileChangeEntriesForMessageStatement.run({ threadId: input.threadId, messageId: input.messageId });

    const sourceRow = getFileChangeIndexSourceStatement.get(input.threadId, input.messageId) as
      | FileChangeIndexSourceRow
      | undefined;
    if (!sourceRow) return;
    if (String(sourceRow.message_type ?? "") !== "file_change") return;

    const tsMs = Math.max(0, Math.floor(Number(sourceRow.ts_ms)));
    const changes = parseFileChangeIndexChanges(String(sourceRow.diff_changes_json ?? ""));
    for (const change of changes) {
      upsertFileChangeEntryStatement.run({
        threadId: input.threadId,
        messageId: input.messageId,
        tsMs,
        path: change.path,
        kind: change.kind,
      });
    }
  };

  return {
    /**
     * 插入或更新结构化消息。
     */
    upsertMessage(input: UpsertMessageInput): void {
      // 统一更新时间，便于后续按时间窗口清理与查询。
      const nowMs = Date.now();
      const updatedAtMs = normalizeMs(input.updatedAtMs, nowMs);
      const startedAtMs = normalizeMs(input.startedAtMs, 0);
      const createdAtMs = normalizeMs(input.createdAtMs, startedAtMs || updatedAtMs);
      const finishedAtMs =
        input.finishedAtMs === null || input.finishedAtMs === undefined
          ? null
          : normalizeMs(input.finishedAtMs, updatedAtMs);

      // shouldRebuildFileChangeIndex：仅在本次 upsert 可能影响 file_change 索引时触发重建。
      const shouldRebuildFileChangeIndex = input.messageType === "file_change" || typeof input.diffChangesJson === "string";

      runInTransaction(() => {
        upsertMessageStatement.run({
          threadId: input.threadId,
          messageId: input.messageId,
          role: String(input.role ?? "assistant"),
          messageType: String(input.messageType ?? "assistant_text"),
          status: String(input.status ?? "streaming"),
          finalText: String(input.finalText ?? ""),
          diffTitle: String(input.diffTitle ?? ""),
          diffChangesJson: String(input.diffChangesJson ?? ""),
          diffOutputDelta: String(input.diffOutputDelta ?? ""),
          startedAtMs,
          finishedAtMs,
          createdAtMs,
          updatedAtMs,
        });

        if (shouldRebuildFileChangeIndex) {
          rebuildFileChangeEntriesForMessage({ threadId: input.threadId, messageId: input.messageId });
        }
      });
    },

    /**
     * 列出线程内结构化消息，按消息时间戳升序返回。
     */
    listMessagesByThread(threadId: string): MessageRecord[] {
      const rows = listMessagesByThreadStatement.all(threadId) as MessageRow[];
      return rows.map(mapMessageRow);
    },

    /**
     * 列出线程内 file_change 索引条目，按消息时间戳倒序返回（最新在前）。
     */
    listFileChangeEntriesByThread(threadId: string): FileChangeEntryRecord[] {
      const normalizedThreadId = String(threadId ?? "").trim();
      if (!normalizedThreadId) return [];

      const rows = listFileChangeEntriesByThreadStatement.all(normalizedThreadId) as FileChangeEntryRow[];
      return rows.map((row) => ({
        threadId: row.thread_id,
        messageId: row.message_id,
        tsMs: row.ts_ms,
        path: row.path,
        kind: row.kind,
      }));
    },

    /**
     * 按主键获取线程内单条结构化消息。
     */
    getMessageByThreadAndMessageId(threadId: string, messageId: string): MessageRecord | null {
      // normalizedThreadId/normalizedMessageId：避免空字符串误用造成意外扫描。
      const normalizedThreadId = String(threadId ?? "").trim();
      const normalizedMessageId = String(messageId ?? "").trim();
      if (!normalizedThreadId || !normalizedMessageId) return null;

      const row = getMessageByThreadAndMessageIdStatement.get(normalizedThreadId, normalizedMessageId) as
        | MessageRow
        | undefined;
      if (!row) return null;

      return mapMessageRow(row);
    },

    /**
     * 按 user/assistant 边界数量分页获取“消息窗口”，窗口内包含夹心的非边界消息。
     */
    listMessagesByThreadUaBoundaryPage(input: ListMessagesByThreadUaBoundaryPageInput): MessageRecord[] {
      // normalizedThreadId：避免空字符串导致的全表扫描与误用。
      const normalizedThreadId = String(input.threadId ?? "").trim();
      if (!normalizedThreadId) return [];

      // normalizedLimit：收敛为非负整数，避免出现 NaN/小数导致的意外行为。
      const normalizedLimit = Math.max(0, Math.floor(Number(input.limit)));
      if (normalizedLimit <= 0) return [];

      // beforeTs：用于“向前翻页”的上界（语义与 HistoryQueryService 的 `item.ts < beforeTs` 保持一致）。
      const beforeTs = input.beforeTs === null ? null : Math.max(0, Math.floor(Number(input.beforeTs)));

      const startCursor = findUaBoundaryStartCursorStatement.get({
        threadId: normalizedThreadId,
        limit: normalizedLimit,
        beforeTs,
      }) as BoundaryCursorRow | undefined;

      // 没有边界：退化为返回该线程 beforeTs 之前的全部消息（自然包含前导非边界）。
      if (!startCursor) {
        const rows = listMessagesByThreadWindowStatement.all({
          threadId: normalizedThreadId,
          includePrefix: 1,
          startTs: 0,
          startMessageId: "",
          beforeTs,
        }) as MessageRow[];
        return rows.map(mapMessageRow);
      }

      const firstCursor = findFirstUaBoundaryCursorStatement.get({
        threadId: normalizedThreadId,
        beforeTs,
      }) as BoundaryCursorRow | undefined;

      // includePrefix：窗口起点落在第一条边界时，需要把其之前的前导非边界消息一并返回（方案 A）。
      const includePrefix = Boolean(
        firstCursor &&
          Number(firstCursor.ts_ms) === Number(startCursor.ts_ms) &&
          String(firstCursor.message_id) === String(startCursor.message_id),
      );

      const rows = listMessagesByThreadWindowStatement.all({
        threadId: normalizedThreadId,
        includePrefix: includePrefix ? 1 : 0,
        startTs: startCursor.ts_ms,
        startMessageId: startCursor.message_id,
        beforeTs,
      }) as MessageRow[];
      return rows.map(mapMessageRow);
    },

    /**
     * 执行增量 vacuum，控制 SQLite 文件增长。
     */
    incrementalVacuum(): void {
      db.exec("PRAGMA incremental_vacuum;");
      db.exec("PRAGMA optimize;");
    },

    /**
     * 在单连接事务中执行回调，保证多写入原子性。
     */
    withTransaction<T>(callback: () => T): T {
      return runInTransaction(callback) as T;
    },

    /**
     * 关闭 DB 连接，释放文件句柄。
     */
    close(): void {
      db.close();
    },
  };
}
