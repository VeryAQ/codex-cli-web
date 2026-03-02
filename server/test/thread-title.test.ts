import { describe, expect, test } from "vitest";
import { buildDerivedThreadTitles, resolveThreadDisplayTitle } from "../../web/src/features/thread-title";
import type { ChatItem, ThreadSummary } from "../../web/src/types/app";

/**
 * 构造最小线程摘要，避免测试重复样板字段。
 */
function makeThreadSummary(input: { id: string; preview: string }): ThreadSummary {
  return {
    id: input.id,
    preview: input.preview,
    createdAt: 1,
    updatedAt: 1,
    cwd: "",
    modelProvider: "",
  };
}

/**
 * 构造最小用户消息，聚焦标题推导行为。
 */
function makeUserChatItem(input: { id: string; text: string }): ChatItem {
  return {
    id: input.id,
    ts: 1,
    role: "user",
    text: input.text,
  };
}

describe("thread-title", () => {
  test("首条 user 消息可用于侧栏标题（即使 preview 仍是 threadId）", () => {
    const threadId = "thread-1";
    const titlesByThreadId = buildDerivedThreadTitles({
      threads: [makeThreadSummary({ id: threadId, preview: threadId })],
      chatByThread: {
        [threadId]: [makeUserChatItem({ id: "m-1", text: "你好\n更多内容" })],
      },
      threadNameOverrides: {},
    });

    expect(titlesByThreadId[threadId]).toBe("你好");
  });

  test("本地重命名优先级高于首条 user 消息", () => {
    const title = resolveThreadDisplayTitle({
      threadId: "thread-2",
      preview: "thread-2",
      chatItems: [makeUserChatItem({ id: "m-2", text: "自动标题" })],
      threadNameOverrides: { "thread-2": "手动命名" },
    });

    expect(title).toBe("手动命名");
  });

  test("无 override 且无 user 消息时回退 preview，再回退 threadId", () => {
    const titleFromPreview = resolveThreadDisplayTitle({
      threadId: "thread-3",
      preview: "server preview",
      chatItems: [],
      threadNameOverrides: {},
    });
    const titleFromThreadId = resolveThreadDisplayTitle({
      threadId: "thread-4",
      preview: "",
      chatItems: [],
      threadNameOverrides: {},
    });

    expect(titleFromPreview).toBe("server preview");
    expect(titleFromThreadId).toBe("thread-4");
  });
});
