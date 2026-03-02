import { describe, expect, test } from "vitest";
import type { ChatItem } from "../../web/src/types/app";
import { resolveNextBeforeTs, sliceByUaBoundaryLimit } from "../../web/src/features/history-pagination-utils";

/**
 * 构造最小可用 ChatItem，用于分页工具方法单测。
 */
function buildChatItem(input: { id: string; role: ChatItem["role"]; ts: number }): ChatItem {
  return {
    id: input.id,
    role: input.role,
    ts: input.ts,
    text: input.id,
    streaming: false,
  };
}

describe("web history pagination utils", () => {
  test("sliceByUaBoundaryLimit: limit 仅按 user/assistant 边界计数", () => {
    const items: ChatItem[] = [
      buildChatItem({ id: "m1", role: "user", ts: 100 }),
      buildChatItem({ id: "m2", role: "system", ts: 150 }),
      buildChatItem({ id: "m3", role: "assistant", ts: 200 }),
      buildChatItem({ id: "m4", role: "system", ts: 250 }),
      buildChatItem({ id: "m5", role: "assistant", ts: 300 }),
    ];

    const sliced = sliceByUaBoundaryLimit(items, 2);
    expect(sliced.map((item) => item.id)).toEqual(["m3", "m4", "m5"]);
  });

  test("sliceByUaBoundaryLimit: 线程开头的非边界并入第一页(方案 A)", () => {
    const items: ChatItem[] = [
      buildChatItem({ id: "p1", role: "system", ts: 10 }),
      buildChatItem({ id: "u1", role: "user", ts: 20 }),
      buildChatItem({ id: "a1", role: "assistant", ts: 30 }),
    ];

    const page1 = sliceByUaBoundaryLimit(items, 1);
    expect(page1.map((item) => item.id)).toEqual(["a1"]);

    const page2 = sliceByUaBoundaryLimit(items, 2);
    expect(page2.map((item) => item.id)).toEqual(["p1", "u1", "a1"]);
  });

  test("resolveNextBeforeTs: 不依赖顺序且返回最旧 ts + 1", () => {
    const pageItems: ChatItem[] = [
      buildChatItem({ id: "m4", role: "assistant", ts: 400 }),
      buildChatItem({ id: "m3", role: "assistant", ts: 300 }),
    ];

    expect(resolveNextBeforeTs(pageItems, null)).toBe(301);
  });

  test("resolveNextBeforeTs: 无法推进游标时返回 null", () => {
    const pageItems: ChatItem[] = [buildChatItem({ id: "m3", role: "assistant", ts: 300 })];
    expect(resolveNextBeforeTs(pageItems, 301)).toBeNull();
  });
});

