import { describe, expect, test } from "vitest";
import { mergeHistoryChatItems } from "../../web/src/features/history-chat-merge";

describe("mergeHistoryChatItems", () => {
  test("mergeHistoryChatItems keeps local streaming item and appends persisted done item", () => {
    const mergedItems = mergeHistoryChatItems({
      localItems: [
        {
          id: "v2:am-turn1:item1",
          role: "assistant",
          text: "hel",
          ts: 1,
          streaming: true,
        },
      ],
      historyItems: [
        {
          id: "v2:am-turn1:item1",
          role: "assistant",
          text: "hello",
          ts: 2,
          streaming: false,
        },
      ],
    });

    expect(mergedItems[0]?.text).toBe("hello");
    expect(mergedItems[0]?.streaming).toBe(false);
  });
});

