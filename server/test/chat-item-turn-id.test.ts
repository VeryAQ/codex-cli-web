import { describe, expect, test } from "vitest";
import { extractTurnIdFromChatItemId } from "../../web/src/features/chat-item-turn-id";

describe("chat item turn id", () => {
  test("extracts turn id from scoped v2 item ids", () => {
    expect(extractTurnIdFromChatItemId("v2:am-turn-1:item-1")).toBe("turn-1");
    expect(extractTurnIdFromChatItemId("v2:cmd-turn-2:cmd-1")).toBe("turn-2");
    expect(extractTurnIdFromChatItemId("v2:fc-turn-3:fc-1")).toBe("turn-3");
  });

  test("does not treat user-input audit ids as turn scoped", () => {
    expect(extractTurnIdFromChatItemId("v2:uia-required-t1:11")).toBe(null);
    expect(extractTurnIdFromChatItemId("v2:uia-resolved-t1:11")).toBe(null);
  });

  test("extracts turn id from turn diff id", () => {
    expect(extractTurnIdFromChatItemId("v2:turn-diff:turn-9")).toBe("turn-9");
  });

  test("supports legacy turn item id fallback", () => {
    expect(extractTurnIdFromChatItemId("turn-legacy:item-1")).toBe("turn-legacy");
  });
});
