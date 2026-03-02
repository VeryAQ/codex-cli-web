import { describe, expect, test, vi } from "vitest";
import { createHistoryQueryService } from "../src/history/query/historyQueryService";
import type { MessageRecord } from "../src/history/sqlite/sqliteHistoryStore";

/**
 * 构造基础 message 记录，减少重复字段。
 */
function buildMessageRecord(partial: Partial<MessageRecord>): MessageRecord {
  return {
    threadId: "t1",
    messageId: "v2:fc-turn-1:fc-1",
    role: "system",
    messageType: "file_change",
    status: "done",
    finalText: "文件变更",
    diffTitle: "文件变更",
    diffChangesJson: "",
    diffOutput: "",
    startedAtMs: 1_000,
    finishedAtMs: 2_000,
    createdAtMs: 1_000,
    updatedAtMs: 2_000,
    ...partial,
  };
}

describe("history query service", () => {
  test("listThreadFileChanges: 仅返回摘要 diff 且按时间倒序聚合", () => {
    const store = {
      listMessagesByThread: vi.fn(() => []),
      listFileChangeEntriesByThread: vi.fn(() => [
        // m2：较新消息（ts=2_000），包含 2 个 path。
        { threadId: "t1", messageId: "m2", tsMs: 2_000, path: "b.ts", kind: "update" },
        { threadId: "t1", messageId: "m2", tsMs: 2_000, path: "a.ts", kind: "create" },
        // m1：较旧消息（ts=1_000），包含 1 个 path。
        { threadId: "t1", messageId: "m1", tsMs: 1_000, path: "c.ts", kind: "delete" },
      ]),
    } as any;

    const service = createHistoryQueryService({ store });

    const items = service.listThreadFileChanges?.("t1") as any[];
    expect(items).toHaveLength(2);

    // 按消息 ts 倒序：m2 在前，m1 在后。
    expect(items.map((item) => item.id)).toEqual(["m2", "m1"]);
    expect(items.every((item) => item.render === "diff")).toBe(true);
    expect(items[0]?.diff?.changes?.map((change: any) => change.diff)).toEqual(["", ""]);
  });

  test("file_change 历史消息列表仅返回摘要 diff（不包含 patch 文本）", () => {
    const messageRecords: MessageRecord[] = [
      buildMessageRecord({
        messageId: "v2:fc-turn-1:fc-1",
        diffChangesJson: JSON.stringify([
          {
            path: "web/src/App.tsx",
            kind: "update",
            diff: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
          },
        ]),
        diffOutput: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
      }),
    ];

    const service = createHistoryQueryService({
      store: {
        listMessagesByThread: (_threadId: string) => messageRecords,
      } as any,
    });

    const items = service.listMessages({ threadId: "t1", limit: 10, beforeTs: null });
    expect(items).toHaveLength(1);

    const diffItem = items[0] as any;
    expect(diffItem.render).toBe("diff");
    expect(Array.isArray(diffItem.diff?.changes)).toBe(true);
    expect(diffItem.diff?.changes?.[0]).toMatchObject({
      path: "web/src/App.tsx",
      kind: "update",
      diff: "",
    });
    expect(String(diffItem.diff?.output ?? "")).toBe("");
  });

  test("file_change 详情查询应返回完整 diff 内容", () => {
    const messageRecords: MessageRecord[] = [
      buildMessageRecord({
        messageId: "v2:fc-turn-1:fc-1",
        diffChangesJson: JSON.stringify([
          {
            path: "web/src/App.tsx",
            kind: "update",
            diff: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
          },
        ]),
        diffOutput: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
      }),
    ];

    const service = createHistoryQueryService({
      store: {
        listMessagesByThread: (_threadId: string) => messageRecords,
      } as any,
    });

    const detail = service.getMessageDiff?.({ threadId: "t1", messageId: "v2:fc-turn-1:fc-1" }) as any;
    expect(detail).toMatchObject({
      title: "文件变更",
    });
    expect(detail?.changes?.[0]).toMatchObject({
      path: "web/src/App.tsx",
      kind: "update",
    });
    expect(String(detail?.changes?.[0]?.diff ?? "")).toContain("@@ -1,1 +1,1 @@");
    expect(String(detail?.output ?? "")).toContain("@@ -1,1 +1,1 @@");
  });

  test("file_change 详情查询优先使用 store 主键直查（避免全线程扫描）", () => {
    const targetRecord = buildMessageRecord({
      messageId: "v2:fc-turn-1:fc-1",
      diffChangesJson: JSON.stringify([
        {
          path: "web/src/App.tsx",
          kind: "update",
          diff: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
        },
      ]),
      diffOutput: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
    });

    const store = {
      listMessagesByThread: vi.fn(() => [targetRecord]),
      getMessageByThreadAndMessageId: vi.fn((_threadId: string, _messageId: string) => targetRecord),
    } as any;
    const service = createHistoryQueryService({ store });

    const detail = service.getMessageDiff?.({ threadId: "t1", messageId: "v2:fc-turn-1:fc-1" }) as any;
    expect(detail?.title).toBe("文件变更");
    expect(String(detail?.output ?? "")).toContain("@@ -1,1 +1,1 @@");

    expect(store.getMessageByThreadAndMessageId).toHaveBeenCalledWith("t1", "v2:fc-turn-1:fc-1");
    expect(store.listMessagesByThread).not.toHaveBeenCalled();
  });

  test("listMessages: limit 仅按 user/assistant 边界计数", () => {
    // records：按时间升序的消息记录，包含 user/assistant 边界与夹心 system。
    const records: MessageRecord[] = [
      buildMessageRecord({
        messageId: "m1",
        role: "user",
        finalText: "u1",
        createdAtMs: 100,
        startedAtMs: 100,
        finishedAtMs: 100,
        updatedAtMs: 100,
      }),
      buildMessageRecord({
        messageId: "m2",
        role: "system",
        finalText: "s1",
        createdAtMs: 150,
        startedAtMs: 150,
        finishedAtMs: 150,
        updatedAtMs: 150,
      }),
      buildMessageRecord({
        messageId: "m3",
        role: "assistant",
        finalText: "a1",
        createdAtMs: 200,
        startedAtMs: 200,
        finishedAtMs: 200,
        updatedAtMs: 200,
      }),
      buildMessageRecord({
        messageId: "m4",
        role: "system",
        finalText: "s2",
        createdAtMs: 250,
        startedAtMs: 250,
        finishedAtMs: 250,
        updatedAtMs: 250,
      }),
      buildMessageRecord({
        messageId: "m5",
        role: "assistant",
        finalText: "a2",
        createdAtMs: 300,
        startedAtMs: 300,
        finishedAtMs: 300,
        updatedAtMs: 300,
      }),
    ];

    const service = createHistoryQueryService({
      store: { listMessagesByThread: () => records } as any,
    });

    const items = service.listMessages({ threadId: "t1", limit: 2, beforeTs: null });
    // 只数最后两个边界：m3(assistant) 与 m5(assistant)，返回应从 m3 开始（包含夹心 m4）。
    // 接口输出为“最新在前”，因此窗口顺序应为 m5 -> m4 -> m3。
    expect(items.map((item) => item.id)).toEqual(["m5", "m4", "m3"]);
  });

  test("listMessages: 线程开头的非边界并入第一页", () => {
    // records：线程开头出现的 system 前缀消息（不算边界，但在第一页可能需要返回）。
    const records: MessageRecord[] = [
      buildMessageRecord({
        messageId: "p1",
        role: "system",
        finalText: "prefix",
        createdAtMs: 10,
        startedAtMs: 10,
        finishedAtMs: 10,
        updatedAtMs: 10,
      }),
      buildMessageRecord({
        messageId: "u1",
        role: "user",
        finalText: "u1",
        createdAtMs: 20,
        startedAtMs: 20,
        finishedAtMs: 20,
        updatedAtMs: 20,
      }),
      buildMessageRecord({
        messageId: "a1",
        role: "assistant",
        finalText: "a1",
        createdAtMs: 30,
        startedAtMs: 30,
        finishedAtMs: 30,
        updatedAtMs: 30,
      }),
    ];

    const service = createHistoryQueryService({
      store: { listMessagesByThread: () => records } as any,
    });

    const items = service.listMessages({ threadId: "t1", limit: 1, beforeTs: null });
    // 最新边界是 a1，窗口起点也是 a1（不是第一条边界），所以不含 prefix。
    expect(items.map((item) => item.id)).toEqual(["a1"]);

    // 当取到第一条边界（u1）所在窗口时，应包含 prefix。
    const items2 = service.listMessages({ threadId: "t1", limit: 2, beforeTs: null });
    // 接口输出为“最新在前”，因此窗口顺序应为 a1 -> u1 -> p1。
    expect(items2.map((item) => item.id)).toEqual(["a1", "u1", "p1"]);
  });

  test("listMessages prefers store.listMessagesByThreadUaBoundaryPage when available", () => {
    // store：同时提供全量 list 与分页 list，用于验证查询服务优先走下推。
    const store = {
      listMessagesByThread: vi.fn(() => []),
      listMessagesByThreadUaBoundaryPage: vi.fn(() => []),
    } as any;
    const service = createHistoryQueryService({ store });

    service.listMessages({ threadId: "t1", limit: 2, beforeTs: null });

    expect(store.listMessagesByThreadUaBoundaryPage).toHaveBeenCalled();
    expect(store.listMessagesByThread).not.toHaveBeenCalled();
  });
});
