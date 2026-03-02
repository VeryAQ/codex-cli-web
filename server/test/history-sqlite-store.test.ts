import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, test } from "vitest";
import { createSqliteHistoryStore } from "../src/history/sqlite/sqliteHistoryStore";

/**
 * 为每个测试创建独立临时目录，避免 SQLite 文件互相污染。
 */
const tempDirs: string[] = [];

/**
 * 生成临时 SQLite 文件路径。
 */
async function tempDbPath(): Promise<string> {
  // 使用系统临时目录，保证并发测试时不会冲突。
  const tempDirPath = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-sqlite-"));
  tempDirs.push(tempDirPath);
  return path.join(tempDirPath, "history.db");
}

afterEach(async () => {
  for (const tempDirPath of tempDirs.splice(0, tempDirs.length)) {
    await fs.rm(tempDirPath, { recursive: true, force: true });
  }
});

describe("sqlite history store", () => {
  test("history schema creates ts/message expression indexes", async () => {
    // dbPath：为本用例创建独立 SQLite 文件路径。
    const dbPath = await tempDbPath();
    const store = createSqliteHistoryStore({ dbPath });
    store.close();

    // db：只读打开同一个 SQLite 文件，用于 PRAGMA 查询索引列表。
    const db = new Database(dbPath, { readonly: true });
    try {
      const rows = db.prepare("PRAGMA index_list('messages');").all() as Array<{ name: string }>;
      const indexNames = new Set(rows.map((row) => String(row.name ?? "").trim()).filter(Boolean));

      expect(indexNames.has("idx_messages_thread_created")).toBe(true);
      expect(indexNames.has("idx_messages_thread_ts_message")).toBe(true);
      expect(indexNames.has("idx_messages_thread_ts_message_boundary")).toBe(true);
    } finally {
      db.close();
    }
  });

  test("upsertMessage rebuilds file_change_entries for updated message", async () => {
    // dbPath：为本用例创建独立 SQLite 文件路径。
    const dbPath = await tempDbPath();

    // threadId/messageId：同一 messageId 连续 upsert，用于验证“重建”语义。
    const threadId = "t1";
    const messageId = "v2:fc-turn-1:fc-idx-rebuild";

    const store = createSqliteHistoryStore({ dbPath });
    try {
      const changesV1 = [
        { path: "a.txt", kind: "create", diff: "a" },
        { path: "b.txt", kind: "delete", diff: "b" },
      ];
      store.upsertMessage({
        threadId,
        messageId,
        role: "system",
        messageType: "file_change",
        status: "done",
        diffTitle: "v1",
        diffChangesJson: JSON.stringify(changesV1),
        updatedAtMs: 1,
        finishedAtMs: 1,
      });

      const changesV2 = [{ path: "c.txt", kind: "change", diff: "c" }];
      store.upsertMessage({
        threadId,
        messageId,
        role: "system",
        messageType: "file_change",
        status: "done",
        diffTitle: "v2",
        diffChangesJson: JSON.stringify(changesV2),
        updatedAtMs: 2,
        finishedAtMs: 2,
      });
    } finally {
      store.close();
    }

    // db：只读打开同一个 SQLite 文件，直接验证索引条目是否被“重建”。
    const db = new Database(dbPath, { readonly: true });
    try {
      const rows = db
        .prepare(
          `
          SELECT thread_id, message_id, path, kind
          FROM file_change_entries
          WHERE thread_id = ? AND message_id = ?
          ORDER BY path ASC
        `,
        )
        .all(threadId, messageId) as Array<{ thread_id: string; message_id: string; path: string; kind: string }>;

      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({ thread_id: threadId, message_id: messageId, path: "c.txt", kind: "change" });
    } finally {
      db.close();
    }
  });

  test("listMessagesByThreadUaBoundaryPage slices by user/assistant boundaries", async () => {
    // dbPath：为本用例创建独立 SQLite 文件路径。
    const dbPath = await tempDbPath();
    const store = createSqliteHistoryStore({ dbPath });
    try {
      // threadId：统一使用 t1，便于断言输出顺序。
      const threadId = "t1";

      store.upsertMessage({ threadId, messageId: "p1", role: "system", status: "done", finalText: "p1", createdAtMs: 10 });
      store.upsertMessage({ threadId, messageId: "u1", role: "user", status: "done", finalText: "u1", createdAtMs: 20 });
      store.upsertMessage({ threadId, messageId: "s1", role: "system", status: "done", finalText: "s1", createdAtMs: 25 });
      store.upsertMessage({ threadId, messageId: "a1", role: "assistant", status: "done", finalText: "a1", createdAtMs: 30 });
      store.upsertMessage({ threadId, messageId: "s2", role: "system", status: "done", finalText: "s2", createdAtMs: 35 });
      store.upsertMessage({ threadId, messageId: "u2", role: "user", status: "done", finalText: "u2", createdAtMs: 40 });
      store.upsertMessage({ threadId, messageId: "s3", role: "system", status: "done", finalText: "s3", createdAtMs: 45 });
      store.upsertMessage({ threadId, messageId: "a2", role: "assistant", status: "done", finalText: "a2", createdAtMs: 50 });

      const page1 = store.listMessagesByThreadUaBoundaryPage({ threadId, limit: 2, beforeTs: null });
      expect(page1.map((message) => message.messageId)).toEqual(["u2", "s3", "a2"]);

      const page2 = store.listMessagesByThreadUaBoundaryPage({ threadId, limit: 4, beforeTs: null });
      // 当窗口起点落在第一条边界（u1）时，需要把其之前的前导非边界（p1）一并返回（方案 A）。
      expect(page2.map((message) => message.messageId)).toEqual(["p1", "u1", "s1", "a1", "s2", "u2", "s3", "a2"]);
    } finally {
      store.close();
    }
  });

  test("upsertMessage appends file_change diff output deltas", async () => {
    const store = createSqliteHistoryStore({ dbPath: await tempDbPath() });
    try {
      store.upsertMessage({
        threadId: "t1",
        messageId: "v2:fc-turn-1:fc-1",
        role: "system",
        messageType: "file_change",
        status: "streaming",
        diffOutputDelta: "a\\n",
        updatedAtMs: 1,
      });
      store.upsertMessage({
        threadId: "t1",
        messageId: "v2:fc-turn-1:fc-1",
        role: "system",
        messageType: "file_change",
        status: "streaming",
        diffOutputDelta: "b\\n",
        updatedAtMs: 2,
      });
      const messages = store.listMessagesByThread("t1").filter((message) => message.messageId === "v2:fc-turn-1:fc-1");
      expect(messages).toHaveLength(1);
      expect(messages[0]?.diffOutput).toBe("a\\nb\\n");
    } finally {
      store.close();
    }
  });
});
