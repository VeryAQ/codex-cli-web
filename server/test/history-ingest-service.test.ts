import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createHistoryIngestService } from "../src/history/ingest/historyIngestService";
import { createSqliteHistoryStore } from "../src/history/sqlite/sqliteHistoryStore";

/**
 * 临时目录集合：用于测试结束后统一清理。
 */
const tempDirs: string[] = [];

/**
 * 创建临时 SQLite 文件路径。
 */
async function tempDbPath(): Promise<string> {
  const tempDirPath = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-ingest-"));
  tempDirs.push(tempDirPath);
  return path.join(tempDirPath, "history.db");
}

afterEach(async () => {
  for (const tempDirPath of tempDirs.splice(0, tempDirs.length)) {
    await fs.rm(tempDirPath, { recursive: true, force: true });
  }
});

describe("history ingest service", () => {
  test("recordCodexEvent upserts streaming message for deltas", async () => {
    const store = createSqliteHistoryStore({ dbPath: await tempDbPath() });
    try {
      const service = createHistoryIngestService({ store });
      await service.recordCodexEvent({
        threadId: "t1",
        method: "item/agentMessage/delta",
        params: { turnId: "t1", itemId: "i1", delta: "a" },
      });
      await service.recordCodexEvent({
        threadId: "t1",
        method: "item/agentMessage/delta",
        params: { turnId: "t1", itemId: "i1", delta: "b" },
      });
      const messages = store.listMessagesByThread("t1").filter((message) => message.messageId === "v2:am-t1:i1");
      expect(messages).toHaveLength(1);
      expect(messages[0]?.status).toBe("streaming");
    } finally {
      store.close();
    }
  });

  test("recordCodexEvent persists reasoning summaries from completed event", async () => {
    const store = createSqliteHistoryStore({ dbPath: await tempDbPath() });
    try {
      const service = createHistoryIngestService({ store });
      await service.recordCodexEvent({
        threadId: "t1",
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: {
            id: "rs-1",
            type: "reasoning",
            summary: ["先分析", "再结论"],
          },
        },
      });

      const reasoningMessages = store
        .listMessagesByThread("t1")
        .filter((message) => message.role === "reasoning")
        .sort((left, right) => left.messageId.localeCompare(right.messageId));

      expect(reasoningMessages).toHaveLength(2);
      expect(reasoningMessages[0]).toMatchObject({
        messageId: "v2:rs-turn-1:rs-1:0",
        status: "done",
        finalText: "先分析",
      });
      expect(reasoningMessages[1]).toMatchObject({
        messageId: "v2:rs-turn-1:rs-1:1",
        status: "done",
        finalText: "再结论",
      });
    } finally {
      store.close();
    }
  });

  test("recordCodexEvent persists turn plan updated message for todo recovery", async () => {
    const store = createSqliteHistoryStore({ dbPath: await tempDbPath() });
    try {
      const service = createHistoryIngestService({ store });
      await service.recordCodexEvent({
        threadId: "t1",
        method: "turn/plan/updated",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          explanation: "按步骤推进",
          plan: [
            { status: "pending", step: "收集需求" },
            { status: "completed", step: "完成实现" },
          ],
        },
      });

      const planMessage = store.listMessagesByThread("t1").find((message) => message.messageId === "v2:plan-turn-1:todo");
      expect(planMessage).toBeTruthy();
      expect(planMessage?.status).toBe("done");
      expect(planMessage?.finalText).toContain("(pending) 收集需求");
      expect(planMessage?.finalText).toContain("(completed) 完成实现");
    } finally {
      store.close();
    }
  });
});
