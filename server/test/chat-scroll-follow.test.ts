import { describe, expect, test } from "vitest";

import {
  formatUnreadCount,
  shouldCountAsUnread,
  shouldStickToBottomOnFold,
  shouldStickToBottomOnLifecycleCompleted,
  shouldStickToBottomOnReceivedMessageCompleted,
  shouldStickToBottomOnSentMessageCommitted,
  shouldStickToBottomOnStreamingUpdate,
} from "../../web/src/features/chat-scroll-follow";

describe("shouldCountAsUnread", () => {
  test("用户消息和助手消息应计入未读", () => {
    expect(shouldCountAsUnread("user")).toBe(true);
    expect(shouldCountAsUnread("assistant")).toBe(true);
  });

  test("system 和 reasoning 不计入未读", () => {
    expect(shouldCountAsUnread("system")).toBe(false);
    expect(shouldCountAsUnread("reasoning")).toBe(false);
  });
});

describe("formatUnreadCount", () => {
  test("未读为 0 时返回空字符串", () => {
    expect(formatUnreadCount(0)).toBe("");
  });

  test("未读在 1 到 99 之间时返回原数字", () => {
    expect(formatUnreadCount(1)).toBe("1");
    expect(formatUnreadCount(42)).toBe("42");
    expect(formatUnreadCount(99)).toBe("99");
  });

  test("未读大于等于 100 时返回 99+", () => {
    expect(formatUnreadCount(100)).toBe("99+");
    expect(formatUnreadCount(1200)).toBe("99+");
  });
});

describe("shouldStickToBottomOnSentMessageCommitted", () => {
  test("最后一条变为新的用户消息时应贴底", () => {
    expect(
      shouldStickToBottomOnSentMessageCommitted({
        previousLastMessageId: "a-1",
        nextLastMessageId: "u-2",
        nextLastMessageRole: "user",
      }),
    ).toBe(true);
  });

  test("最后一条未变化时不触发贴底", () => {
    expect(
      shouldStickToBottomOnSentMessageCommitted({
        previousLastMessageId: "u-2",
        nextLastMessageId: "u-2",
        nextLastMessageRole: "user",
      }),
    ).toBe(false);
  });
});

describe("shouldStickToBottomOnStreamingUpdate", () => {
  test("存在流式尾部 key 时应贴地", () => {
    expect(
      shouldStickToBottomOnStreamingUpdate({
        hasStreamingMessage: true,
        streamingTailKey: "a-1:120:1",
      }),
    ).toBe(true);
  });

  test("无流式消息时不贴地", () => {
    expect(
      shouldStickToBottomOnStreamingUpdate({
        hasStreamingMessage: false,
        streamingTailKey: "",
      }),
    ).toBe(false);
  });
});

describe("shouldStickToBottomOnFold", () => {
  test("收起时应贴地", () => {
    expect(shouldStickToBottomOnFold({ nextFoldState: "collapsed" })).toBe(true);
  });

  test("展开时不强制贴地", () => {
    expect(shouldStickToBottomOnFold({ nextFoldState: "expanded" })).toBe(false);
  });
});

describe("shouldStickToBottomOnReceivedMessageCompleted", () => {
  test("新增非用户且非流式消息时应贴底", () => {
    expect(
      shouldStickToBottomOnReceivedMessageCompleted({
        previousLastMessageId: "u-2",
        nextLastMessageId: "a-3",
        nextLastMessageRole: "assistant",
        nextLastMessageStreaming: false,
      }),
    ).toBe(true);
  });

  test("新增但仍在流式中时不算完成", () => {
    expect(
      shouldStickToBottomOnReceivedMessageCompleted({
        previousLastMessageId: "u-2",
        nextLastMessageId: "a-3",
        nextLastMessageRole: "assistant",
        nextLastMessageStreaming: true,
      }),
    ).toBe(false);
  });
});

describe("shouldStickToBottomOnLifecycleCompleted", () => {
  test("有生命周期完成 id 时应贴地", () => {
    expect(shouldStickToBottomOnLifecycleCompleted({ lastCompletedMessageId: "a-3" })).toBe(true);
  });

  test("无生命周期完成 id 时不贴地", () => {
    expect(shouldStickToBottomOnLifecycleCompleted({ lastCompletedMessageId: null })).toBe(false);
  });
});
