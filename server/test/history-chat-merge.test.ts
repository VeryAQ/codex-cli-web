import { describe, expect, test } from "vitest";
import { mergeHistoryChatItems } from "../../web/src/features/history-chat-merge";
import type { ChatItem } from "../../web/src/types/app";

function buildChatItem(input: {
  id: string;
  text: string;
  ts: number;
  render?: ChatItem["render"];
}): ChatItem {
  return {
    id: input.id,
    role: "system",
    text: input.text,
    ts: input.ts,
    streaming: false,
    render: input.render,
  };
}

describe("history chat merge", () => {
  test("deduplicates choice resolved audit records across unknown-thread and concrete thread ids", () => {
    const localItems: ChatItem[] = [
      buildChatItem({
        id: "v2:uia-resolved-unknown-thread:21",
        text: "选择题结果\n- 提交信息: ...",
        ts: 200,
        render: "approval",
      }),
    ];
    const historyItems: ChatItem[] = [
      buildChatItem({
        id: "v2:uia-resolved-t1:21",
        text: "选择题结果\n- 提交信息: ...\n  选项: A✓ / B",
        ts: 201,
        render: "approval",
      }),
    ];

    const merged = mergeHistoryChatItems({
      localItems,
      historyItems,
    });

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("v2:uia-resolved-t1:21");
    expect(merged[0]?.text).toContain("选项:");
  });

  test("deduplicates approval resolved audit records across unknown-thread and concrete thread ids", () => {
    const localItems: ChatItem[] = [
      buildChatItem({
        id: "v2:uia-resolved-unknown-thread:22",
        text: "审核结果\n- decision: accept",
        ts: 300,
        render: "approval",
      }),
    ];
    const historyItems: ChatItem[] = [
      buildChatItem({
        id: "v2:uia-resolved-t1:22",
        text: "审核结果\n- decision: acceptForSession\n  选项: accept / acceptForSession✓ / decline",
        ts: 301,
        render: "approval",
      }),
    ];

    const merged = mergeHistoryChatItems({
      localItems,
      historyItems,
    });

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("v2:uia-resolved-t1:22");
    expect(merged[0]?.text).toContain("acceptForSession");
  });
});
