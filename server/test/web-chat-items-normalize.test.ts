import { describe, expect, test } from "vitest";

import type { ChatItem } from "../../web/src/types/app";
import { dropLegacyReasoningSummariesWhenV2Present } from "../../web/src/features/chat-items-normalize";

function buildChatItem(input: { id: string; role: ChatItem["role"]; text: string; ts: number }): ChatItem {
  return {
    id: input.id,
    role: input.role,
    text: input.text,
    ts: input.ts,
    streaming: false,
  };
}

describe("dropLegacyReasoningSummariesWhenV2Present", () => {
  test("drops legacy reasoning summary when v2 reasoning summaries exist", () => {
    const items: ChatItem[] = [
      buildChatItem({
        id: "turn-1:rs-1",
        role: "reasoning",
        text: "第一条\n第二条",
        ts: 1,
      }),
      buildChatItem({
        id: "v2:rs-turn-1:rs-1:0",
        role: "reasoning",
        text: "第一条",
        ts: 2,
      }),
      buildChatItem({
        id: "v2:rs-turn-1:rs-1:1",
        role: "reasoning",
        text: "第二条",
        ts: 3,
      }),
    ];

    const normalized = dropLegacyReasoningSummariesWhenV2Present(items);

    expect(normalized).toHaveLength(2);
    expect(normalized.some((item) => item.id === "turn-1:rs-1")).toBe(false);
    expect(normalized.map((item) => item.id)).toEqual([
      "v2:rs-turn-1:rs-1:0",
      "v2:rs-turn-1:rs-1:1",
    ]);
  });
});

