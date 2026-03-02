import { describe, expect, test } from "vitest";

import { ChatProjector } from "../src/chat/codexEventProjector";
import { applyChatOpsToChatItems } from "../../web/src/features/chat-ops-apply";

describe("ChatProjector -> chat_ops", () => {
  test("拼接多个 agentMessage delta", () => {
    const projector = new ChatProjector();
    let chatItems: any[] = [];
    const deltas = ["a", "b", "c"];
    const timestamps = [1, 2, 3];

    for (let i = 0; i < deltas.length; i += 1) {
      const projection = projector.projectNotification({
        threadId: "t1",
        payload: {
          method: "item/agentMessage/delta",
          params: {
            turnId: "t1",
            itemId: "i1",
            delta: deltas[i],
          },
        },
        nowMs: timestamps[i]!,
      });
      chatItems = applyChatOpsToChatItems(chatItems, projection.ops as any);
    }

    expect(chatItems).toHaveLength(1);
    expect(chatItems[0]?.id).toBe("v2:am-t1:i1");
    expect(chatItems[0]?.text).toBe("abc");
    expect(chatItems[0]?.streaming).toBe(true);
  });

  test("不会修改入参 prev（保持不可变）", () => {
    const projector = new ChatProjector();
    const prev = [{ id: "v2:am-t1:i1", ts: 1, role: "assistant" as const, text: "hello", streaming: true }];
    const prevSnapshot = JSON.parse(JSON.stringify(prev));

    const projection = projector.projectNotification({
      threadId: "t1",
      payload: {
        method: "item/agentMessage/delta",
        params: {
          turnId: "t1",
          itemId: "i1",
          delta: "!",
        },
      },
      nowMs: 2,
    });

    const out = applyChatOpsToChatItems(prev as any, projection.ops as any);
    expect(prev).toEqual(prevSnapshot);
    expect(out).not.toBe(prev);
    expect(out[0]?.text).toBe("hello!");
  });

  test("新 id 会 append 到末尾", () => {
    const projector = new ChatProjector();
    const prev = [{ id: "v2:am-t1:i1", ts: 1, role: "assistant" as const, text: "hello", streaming: true }];

    const projection = projector.projectNotification({
      threadId: "t1",
      payload: {
        method: "item/agentMessage/delta",
        params: {
          turnId: "t1",
          itemId: "i2",
          delta: "x",
        },
      },
      nowMs: 2,
    });

    const out = applyChatOpsToChatItems(prev as any, projection.ops as any);
    expect(out).toHaveLength(2);
    expect(out[1]?.id).toBe("v2:am-t1:i2");
    expect(out[1]?.text).toBe("x");
  });

  test("commandExecution outputDelta 会标记 terminal render", () => {
    const projector = new ChatProjector();
    const projection = projector.projectNotification({
      threadId: "t1",
      payload: {
        method: "item/commandExecution/outputDelta",
        params: { turnId: "t2", itemId: "c1", delta: "out" },
      },
      nowMs: 1,
    });

    const out = applyChatOpsToChatItems([], projection.ops as any);
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe("v2:cmd-t2:c1");
    expect(out[0]?.render).toBe("terminal");
    expect(out[0]?.text).toBe("out");
  });

  test("fileChange started 下发摘要 diff（不包含具体 patch 文本）", () => {
    const projector = new ChatProjector();
    const projection = projector.projectNotification({
      threadId: "t1",
      payload: {
        method: "item/started",
        params: {
          turnId: "turn-1",
          item: {
            id: "fc-1",
            type: "fileChange",
            changes: [
              {
                path: "web/src/App.tsx",
                kind: "update",
                diff: "@@ -1,1 +1,1 @@\n-old\n+new\n",
              },
            ],
          },
        },
      },
      nowMs: 1_000,
    });

    const out = applyChatOpsToChatItems([], projection.ops as any);
    expect(out).toHaveLength(1);
    expect(out[0]?.render).toBe("diff");
    expect(out[0]?.diff?.changes?.[0]).toMatchObject({
      path: "web/src/App.tsx",
      kind: "update",
      diff: "",
    });
  });

  test("fileChange outputDelta 不再通过 chat_ops 下发", () => {
    const projector = new ChatProjector();
    const projection = projector.projectNotification({
      threadId: "t1",
      payload: {
        method: "item/fileChange/outputDelta",
        params: {
          turnId: "turn-1",
          itemId: "fc-1",
          delta: "@@ -1,1 +1,1 @@",
        },
      },
      nowMs: 1_000,
    });

    expect(projection.ops).toEqual([]);
  });
});
