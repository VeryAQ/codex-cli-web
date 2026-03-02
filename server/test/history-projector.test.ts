import { describe, expect, test } from "vitest";
import { projectCodexEvent } from "../src/history/projector/projectCodexEvent";

describe("history projector", () => {
  test("userMessage started projects done user message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/started",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          item: {
            id: "um-1",
            type: "userMessage",
            content: [{ text: "hello" }, { text: " world" }],
          },
        },
      },
      nowMs: 900,
    });

    expect(output.message).toMatchObject({
      threadId: "t1",
      messageId: "v2:um-turn-1:um-1",
      role: "user",
      messageType: "user_message",
      status: "done",
      finalText: "hello world",
    });
  });

  test("agentMessage delta projects into chunk with stable messageId", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/agentMessage/delta",
        params: { turnId: "turn-1", itemId: "item-1", delta: "hel" },
      },
      nowMs: 1000,
    });
    expect(output.message?.messageId).toBe("v2:am-turn-1:item-1");
    expect(output.message?.status).toBe("streaming");
  });

  test("commandExecution outputDelta projects into system terminal chunk", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/commandExecution/outputDelta",
        params: { turnId: "turn-1", itemId: "cmd-1", delta: "stdout line\\n" },
      },
      nowMs: 1100,
    });

    expect(output.message?.messageId).toBe("v2:cmd-turn-1:cmd-1");
    expect(output.message?.role).toBe("system");
    expect(output.message?.messageType).toBe("command_execution");
    expect(output.message?.status).toBe("streaming");
  });

  test("commandExecution completed projects done system message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: {
            id: "cmd-1",
            type: "commandExecution",
            aggregatedOutput: "all output",
          },
        },
      },
      nowMs: 1200,
    });

    expect(output.message?.messageId).toBe("v2:cmd-turn-1:cmd-1");
    expect(output.message?.role).toBe("system");
    expect(output.message?.messageType).toBe("command_execution");
    expect(output.message?.status).toBe("done");
    expect(output.message?.finalText).toContain("all output");
  });

  test("fileChange outputDelta projects into system diff chunk", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/fileChange/outputDelta",
        params: { turnId: "turn-1", itemId: "fc-1", delta: "@@ -1 +1 @@" },
      },
      nowMs: 1300,
    });

    expect(output.message?.messageId).toBe("v2:fc-turn-1:fc-1");
    expect(output.message?.role).toBe("system");
    expect(output.message?.messageType).toBe("file_change");
    expect(output.message?.status).toBe("streaming");
    expect(output.message?.diffOutputDelta).toBe("@@ -1 +1 @@");
  });

  test("fileChange completed projects done system message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: {
            id: "fc-1",
            type: "fileChange",
          },
        },
      },
      nowMs: 1400,
    });

    expect(output.message?.messageId).toBe("v2:fc-turn-1:fc-1");
    expect(output.message?.role).toBe("system");
    expect(output.message?.messageType).toBe("file_change");
    expect(output.message?.status).toBe("done");
    expect(output.message?.finalText).toContain("文件变更");
  });

  test("reasoning summaryTextDelta projects into reasoning chunk", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/reasoning/summaryTextDelta",
        params: {
          turnId: "turn-1",
          itemId: "rs-1",
          summaryIndex: 0,
          delta: "先分析问题",
        },
      },
      nowMs: 1500,
    });

    expect(output.message?.messageId).toBe("v2:rs-turn-1:rs-1:0");
    expect(output.message?.role).toBe("reasoning");
    expect(output.message?.messageType).toBe("reasoning_summary");
    expect(output.message?.status).toBe("streaming");
  });

  test("reasoning completed projects multi done summary messages", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: {
            id: "rs-1",
            type: "reasoning",
            summary: ["先分析", "再给结论"],
          },
        },
      },
      nowMs: 1600,
    });

    expect(output.messages).toHaveLength(2);
    expect(output.messages?.[0]).toMatchObject({
      messageId: "v2:rs-turn-1:rs-1:0",
      role: "reasoning",
      messageType: "reasoning_summary",
      status: "done",
      finalText: "先分析",
    });
    expect(output.messages?.[1]).toMatchObject({
      messageId: "v2:rs-turn-1:rs-1:1",
      role: "reasoning",
      messageType: "reasoning_summary",
      status: "done",
      finalText: "再给结论",
    });
  });

  test("plan delta projects into assistant plan chunk", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/plan/delta",
        params: { turnId: "turn-1", itemId: "plan-1", delta: "- (pending) 收集需求" },
      },
      nowMs: 1700,
    });

    expect(output.message?.messageId).toBe("v2:plan-turn-1:plan-1");
    expect(output.message?.role).toBe("assistant");
    expect(output.message?.messageType).toBe("plan");
    expect(output.message?.status).toBe("streaming");
  });

  test("plan completed projects done plan text", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "item/completed",
        params: {
          turnId: "turn-1",
          item: {
            id: "plan-1",
            type: "plan",
            plan: [
              { status: "pending", step: "收集需求" },
              { status: "completed", step: "完成实现" },
            ],
          },
        },
      },
      nowMs: 1800,
    });

    expect(output.message?.messageId).toBe("v2:plan-turn-1:plan-1");
    expect(output.message?.role).toBe("assistant");
    expect(output.message?.messageType).toBe("plan");
    expect(output.message?.status).toBe("done");
    expect(output.message?.finalText).toContain("收集需求");
    expect(output.message?.finalText).toContain("(completed) 完成实现");
  });

  test("turn plan updated projects todo-friendly plan message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "turn/plan/updated",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          explanation: "按步骤推进",
          plan: [
            { status: "pending", step: "收集需求" },
            { status: "inProgress", step: "实现代码" },
          ],
        },
      },
      nowMs: 1900,
    });

    expect(output.message?.messageId).toBe("v2:plan-turn-1:todo");
    expect(output.message?.messageType).toBe("plan");
    expect(output.message?.status).toBe("done");
    expect(output.message?.finalText).toContain("按步骤推进");
    expect(output.message?.finalText).toContain("(in_progress) 实现代码");
  });

  test("web user_input_required projects approval audit message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "web/user_input_required",
        params: {
          requestId: 11,
          method: "item/commandExecution/requestApproval",
          params: {
            item: {
              command: "npm test",
            },
          },
        },
      },
      nowMs: 2000,
    });

    expect(output.message?.role).toBe("system");
    expect(output.message?.status).toBe("done");
    expect(output.message?.messageType).toBe("approval_request");
    expect(output.message?.finalText).toContain("审核请求");
    expect(output.message?.finalText).toContain("审核类型:");
    expect(output.message?.finalText).toContain("npm test");
  });

  test("web user_input_required projects choice question audit message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "web/user_input_required",
        params: {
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
        },
      },
      nowMs: 2100,
    });

    expect(output.message?.role).toBe("system");
    expect(output.message?.status).toBe("done");
    expect(output.message?.messageType).toBe("user_input_request");
    expect(output.message?.finalText).toContain("选择题请求");
    expect(output.message?.finalText).toContain("请选择发布环境");
    expect(output.message?.finalText).toContain("生产");
  });

  test("web user_input_resolved projects decision audit message", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "web/user_input_resolved",
        params: {
          requestId: 13,
          method: "item/commandExecution/requestApproval",
          mappedResponse: { decision: "acceptForSession" },
          requestParams: {
            reason: "确认是否允许执行测试命令",
            command: "npm test",
            cwd: "/root/code/codex-cli-web",
          },
        },
      },
      nowMs: 2200,
    });

    expect(output.message?.role).toBe("system");
    expect(output.message?.status).toBe("done");
    expect(output.message?.messageType).toBe("approval_response");
    expect(output.message?.finalText).toContain("审核结果");
    expect(output.message?.finalText).toContain("审核类型:");
    expect(output.message?.finalText).toContain("reason: 确认是否允许执行测试命令");
    expect(output.message?.finalText).toContain("command: npm test");
    expect(output.message?.finalText).toContain("cwd: /root/code/codex-cli-web");
    expect(output.message?.finalText).toContain("审核结论: acceptForSession");
    expect(output.message?.finalText).toContain("选项:");
    expect(output.message?.finalText).toContain("acceptForSession✓");
    expect(output.message?.finalText).toContain("decline");
  });

  test("web user_input_resolved projects itemId fallback when command missing", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "web/user_input_resolved",
        params: {
          requestId: 15,
          method: "item/commandExecution/requestApproval",
          mappedResponse: { decision: "decline" },
          requestParams: {
            itemId: "call_missing_command",
          },
        },
      },
      nowMs: 2210,
    });

    expect(output.message?.messageType).toBe("approval_response");
    expect(output.message?.finalText).toContain("itemId: call_missing_command");
    expect(output.message?.finalText).toContain("审核结论: decline");
  });

  test("web user_input_resolved projects choice options with selected checkmark", () => {
    const output = projectCodexEvent({
      threadId: "t1",
      event: {
        method: "web/user_input_resolved",
        params: {
          requestId: 14,
          method: "item/tool/requestUserInput",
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
        },
      },
      nowMs: 2300,
    });

    expect(output.message?.messageType).toBe("user_input_response");
    expect(output.message?.finalText).toContain("选项:");
    expect(output.message?.finalText).toContain("生产✓");
    expect(output.message?.finalText).toContain("预发");
  });
});
