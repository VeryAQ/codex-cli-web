import { describe, expect, test } from "vitest";

import { projectTurnsToChatItems } from "../src/chat/threadTurnsProjector";
import { deriveTodoPlanStateFromChatItems } from "../../web/src/features/todo-plan-from-chat";
import { mergeHistoryChatItems } from "../../web/src/features/history-chat-merge";

describe("projectTurnsToChatItems - 历史 plan 恢复", () => {
  test("无 text 的结构化 plan item 可转换为可解析 TODO 文本", () => {
    const turns = [
      {
        id: "turn-plan-1",
        items: [
          {
            type: "plan",
            id: "plan-item-1",
            explanation: "先分解任务，再逐步实现",
            plan: [
              { status: "pending", step: "梳理约束" },
              { status: "inProgress", step: "实现核心逻辑" },
              { status: "completed", step: "补充验证" },
            ],
          },
        ],
      },
    ];

    const chatItems = projectTurnsToChatItems(turns, { createdAtMs: 1_000, turnsStart: 0 });
    expect(chatItems).toHaveLength(1);
    expect((chatItems as any)[0]?.id).toBe("v2:plan-turn-plan-1:plan-item-1");
    expect((chatItems as any)[0]?.text).toContain("- (pending) 梳理约束");
    expect((chatItems as any)[0]?.text).toContain("- (in_progress) 实现核心逻辑");
    expect((chatItems as any)[0]?.text).toContain("- (completed) 补充验证");

    const todoState = deriveTodoPlanStateFromChatItems(chatItems as any);
    expect(todoState).not.toBeNull();
    expect(todoState?.turnId).toBe("turn-plan-1");
    expect(todoState?.plan).toEqual([
      { status: "pending", step: "梳理约束" },
      { status: "in_progress", step: "实现核心逻辑" },
      { status: "completed", step: "补充验证" },
    ]);
  });

  test("结构化 plan 可从布尔状态字段推导步骤状态", () => {
    const turns = [
      {
        id: "turn-plan-2",
        items: [
          {
            type: "plan",
            id: "plan-item-2",
            items: [
              { text: "处理中步骤", inProgress: true },
              { text: "已完成步骤", completed: true },
              { text: "默认待办步骤" },
            ],
          },
        ],
      },
    ];

    const chatItems = projectTurnsToChatItems(turns, { createdAtMs: 2_000, turnsStart: 0 });
    const todoState = deriveTodoPlanStateFromChatItems(chatItems as any);
    expect(todoState?.plan).toEqual([
      { status: "in_progress", step: "处理中步骤" },
      { status: "completed", step: "已完成步骤" },
      { status: "pending", step: "默认待办步骤" },
    ]);
  });
});

describe("projectTurnsToChatItems - reasoning summary 去重友好投影", () => {
  test("reasoning summary 会按 summaryIndex 展开并使用 v2:rs-... id", () => {
    const turns = [
      {
        id: "turn-1",
        items: [
          {
            type: "reasoning",
            id: "rs-1",
            summary: ["第一条", "第二条"],
          },
        ],
      },
    ];

    const chatItems = projectTurnsToChatItems(turns, { createdAtMs: 1_000, turnsStart: 0 }) as any[];
    expect(chatItems).toHaveLength(2);
    expect(chatItems[0]?.id).toBe("v2:rs-turn-1:rs-1:0");
    expect(chatItems[0]?.role).toBe("reasoning");
    expect(chatItems[0]?.text).toBe("第一条");
    expect(chatItems[1]?.id).toBe("v2:rs-turn-1:rs-1:1");
    expect(chatItems[1]?.role).toBe("reasoning");
    expect(chatItems[1]?.text).toBe("第二条");
  });
});

describe("projectTurnsToChatItems - turns 快照与 SQLite 历史去重", () => {
  test("turn/item id 为 number 时，回填合并不应产生重复消息", () => {
    const turns = [
      {
        id: 1,
        items: [
          {
            type: "userMessage",
            id: 2,
            text: "你好",
          },
        ],
      },
    ];

    const localItems = projectTurnsToChatItems(turns, { createdAtMs: 1_000, turnsStart: 0 });
    const historyItems = [
      {
        id: "v2:um-1:2",
        role: "user",
        text: "你好",
        ts: 1_000,
        streaming: false,
      },
    ];

    const merged = mergeHistoryChatItems({
      localItems: localItems as any,
      historyItems: historyItems as any,
    });

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("v2:um-1:2");
    expect(merged[0]?.text).toBe("你好");
  });
});
