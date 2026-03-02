import { describe, expect, test } from "vitest";
import { deriveTodoPlanStateFromChatItems } from "../../web/src/features/todo-plan-from-chat";
import type { ChatItem } from "../../web/src/types/app";

/**
 * 构造最小聊天项，避免测试里重复样板字段。
 */
function makeAssistantChatItem(input: { id: string; text: string; ts?: number }): ChatItem {
  return {
    id: input.id,
    ts: input.ts ?? 1,
    role: "assistant",
    text: input.text,
  };
}

describe("deriveTodoPlanStateFromChatItems", () => {
  test("能从 v2:plan item 解析 TODO 步骤", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:plan-turnA:item1",
        text: "- [ ] 第一步\n- [x] 第二步",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).not.toBeNull();
    expect(result?.turnId).toBe("turnA");
    expect(result?.plan).toEqual([
      { status: "pending", step: "第一步" },
      { status: "completed", step: "第二步" },
    ]);
  });

  test("能从 assistant 的 proposed_plan block 回填 TODO", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:am-turnB:item9",
        text: "这里是说明\n<proposed_plan>\n1. [ ] 收集信息\n2. [x] 完成验证\n</proposed_plan>",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).not.toBeNull();
    expect(result?.turnId).toBe("turnB");
    expect(result?.plan).toEqual([
      { status: "pending", step: "收集信息" },
      { status: "completed", step: "完成验证" },
    ]);
  });

  test("assistant checklist 含计划关键词时可作为兜底来源", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:am-turnC:item3",
        text: "TODO:\n- pending: 先复现问题\n- completed: 再修复问题",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).not.toBeNull();
    expect(result?.turnId).toBe("turnC");
    expect(result?.plan).toEqual([
      { status: "pending", step: "先复现问题" },
      { status: "completed", step: "再修复问题" },
    ]);
  });

  test("assistant 文本含 TODO 独立标题行 + 普通列表时可回填为 pending 步骤", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:am-turnE:item2",
        text: "TODO 列表:\n- 先检查配置\n- 再运行构建",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).not.toBeNull();
    expect(result?.turnId).toBe("turnE");
    expect(result?.plan).toEqual([
      { status: "pending", step: "先检查配置" },
      { status: "pending", step: "再运行构建" },
    ]);
  });

  test("普通列表但无计划语义关键词时不误判为 TODO", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:am-turnD:item5",
        text: "- 这是普通列表\n- 这是补充说明",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).toBeNull();
  });

  test("句子中包含 TODO 字样但无独立标题行时不误判为 TODO", () => {
    const chatItems: ChatItem[] = [
      makeAssistantChatItem({
        id: "v2:am-turnF:item7",
        text: "变更说明：`TODO 列表` 现在会显示在按钮行上方。\n- web/src/components/composer/Composer.tsx:205\n- 已执行 `npm -w web run build`",
      }),
    ];

    const result = deriveTodoPlanStateFromChatItems(chatItems);
    expect(result).toBeNull();
  });
});
