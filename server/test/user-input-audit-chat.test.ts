import { describe, expect, test } from "vitest";
import {
  buildUserInputRequiredChatItem,
  buildUserInputResolvedChatItem,
} from "../../web/src/features/user-input-audit-chat";

describe("user input audit chat", () => {
  test("buildUserInputRequiredChatItem builds approval record", () => {
    const chatItem = buildUserInputRequiredChatItem({
      threadId: "t1",
      requestId: 11,
      method: "item/commandExecution/requestApproval",
      params: {
        item: {
          command: "npm test",
        },
      },
      ts: 1000,
    });

    expect(chatItem.id).toBe("v2:uia-required-t1:11");
    expect(chatItem.role).toBe("system");
    expect(chatItem.render).toBe("approval");
    expect(chatItem.text).toContain("审核请求");
    expect(chatItem.text).toContain("审核类型:");
    expect(chatItem.text).toContain("npm test");
  });

  test("buildUserInputResolvedChatItem builds approval choice with selected checkmark", () => {
    const chatItem = buildUserInputResolvedChatItem({
      threadId: "t1",
      requestId: 21,
      method: "item/commandExecution/requestApproval",
      response: {
        decision: "acceptForSession",
      },
      mappedResponse: {
        decision: "acceptForSession",
      },
      requestParams: {
        reason: "确认是否允许执行测试命令",
        command: "npm test",
        cwd: "/root/code/codex-cli-web",
      },
      ts: 1003,
    });

    expect(chatItem.id).toBe("v2:uia-resolved-t1:21");
    expect(chatItem.render).toBe("approval");
    expect(chatItem.text).toContain("审核结果");
    expect(chatItem.text).toContain("审核类型:");
    expect(chatItem.text).toContain("reason: 确认是否允许执行测试命令");
    expect(chatItem.text).toContain("command: npm test");
    expect(chatItem.text).toContain("cwd: /root/code/codex-cli-web");
    expect(chatItem.text).toContain("审核结论: acceptForSession");
    expect(chatItem.text).toContain("选项:");
    expect(chatItem.text).toContain("acceptForSession✓");
    expect(chatItem.text).toContain("decline");
  });

  test("buildUserInputResolvedChatItem falls back to itemId when command is missing", () => {
    const chatItem = buildUserInputResolvedChatItem({
      threadId: "t1",
      requestId: 22,
      method: "item/commandExecution/requestApproval",
      response: {
        decision: "decline",
      },
      mappedResponse: {
        decision: "decline",
      },
      requestParams: {
        itemId: "call_missing_command",
      },
      ts: 1005,
    });

    expect(chatItem.text).toContain("itemId: call_missing_command");
    expect(chatItem.text).toContain("审核结论: decline");
  });

  test("buildUserInputRequiredChatItem builds choice question record", () => {
    const chatItem = buildUserInputRequiredChatItem({
      threadId: "t1",
      requestId: 12,
      method: "item/tool/requestUserInput",
      params: {
        questions: [
          {
            id: "deploy_target",
            header: "发布环境",
            question: "请选择发布环境",
            options: [{ label: "生产" }, { label: "预发" }],
          },
        ],
      },
      ts: 1001,
    });

    expect(chatItem.id).toBe("v2:uia-required-t1:12");
    expect(chatItem.render).toBe("approval");
    expect(chatItem.text).toContain("选择题请求");
    expect(chatItem.text).toContain("请选择发布环境");
    expect(chatItem.text).toContain("生产");
  });

  test("buildUserInputResolvedChatItem builds choice answer record", () => {
    const chatItem = buildUserInputResolvedChatItem({
      threadId: "t1",
      requestId: 13,
      method: "item/tool/requestUserInput",
      response: {
        answers: {
          deploy_target: {
            answers: ["生产"],
          },
        },
      },
      mappedResponse: {
        answers: {
          deploy_target: {
            answers: ["生产"],
          },
        },
      },
      requestParams: {
        questions: [
          {
            id: "deploy_target",
            header: "发布环境",
            question: "请选择发布环境",
            options: [{ label: "生产" }, { label: "预发" }],
          },
        ],
      },
      ts: 1002,
    });

    expect(chatItem.id).toBe("v2:uia-resolved-t1:13");
    expect(chatItem.render).toBe("approval");
    expect(chatItem.text).toContain("选择题结果");
    expect(chatItem.text).toContain("发布环境");
    expect(chatItem.text).toContain("生产");
    expect(chatItem.text).toContain("选项:");
    expect(chatItem.text).toContain("生产✓");
  });

  test("buildUserInputResolvedChatItem falls back to checked answers without requestParams", () => {
    const chatItem = buildUserInputResolvedChatItem({
      threadId: "t1",
      requestId: 14,
      method: "item/tool/requestUserInput",
      response: {
        answers: {
          commit_strategy: {
            answers: ["单次提交(推荐)"],
          },
          commit_style: {
            answers: ["Conventional 中文(推荐)"],
          },
        },
      },
      mappedResponse: {
        answers: {
          commit_strategy: {
            answers: ["单次提交(推荐)"],
          },
          commit_style: {
            answers: ["Conventional 中文(推荐)"],
          },
        },
      },
      ts: 1004,
    });

    expect(chatItem.text).toContain("commit_strategy");
    expect(chatItem.text).toContain("单次提交(推荐)✓");
    expect(chatItem.text).toContain("commit_style");
    expect(chatItem.text).toContain("Conventional 中文(推荐)✓");
  });
});
