import type { UpsertMessageInput } from "../sqlite/sqliteHistoryStore";
import { extractFileChangesFromAny } from "../../chat/fileChangeExtractor";
import { redactAttachmentPathsForDisplay } from "../../chat/attachmentPathRedaction";
import {
  buildAgentMessageId,
  buildCommandExecutionMessageId,
  buildFileChangeMessageId,
  buildPlanMessageId,
  buildReasoningSummaryMessageId,
  buildUserMessageId,
  buildUserInputAuditMessageId,
  extractItemId,
  extractTurnId,
} from "./extractIds";

/**
 * 可投影的 Codex 事件结构。
 */
export type ProjectableCodexEvent = {
  method: string;
  params: unknown;
};

/**
 * 投影输入参数。
 */
export type ProjectCodexEventInput = {
  threadId: string;
  event: ProjectableCodexEvent;
  nowMs: number;
};

/**
 * 投影输出：可选消息更新（已移除 chunk/raw 存储）。
 */
export type ProjectCodexEventOutput = {
  message?: UpsertMessageInput;
  messages?: UpsertMessageInput[];
};

/**
 * 提取并归一化 `item/completed` 的 item.type，兼容 snake_case / 大小写差异。
 */
function resolveCompletedItemType(params: any): string {
  const rawItemType = String(params?.item?.type ?? params?.itemType ?? params?.item_type ?? "");
  return rawItemType.trim().toLowerCase();
}

/**
 * 聚合 commandExecution 的可展示文本，优先输出 aggregatedOutput。
 */
function buildCommandExecutionFinalText(params: any): string {
  const aggregatedOutput = String(params?.item?.aggregatedOutput ?? "");
  if (aggregatedOutput) return aggregatedOutput;
  const fallbackText = String(params?.item?.text ?? "");
  if (fallbackText) return fallbackText;
  return String(params?.item?.command ?? "");
}

/**
 * 从 userMessage item 中提取可展示文本，并对附件路径做脱敏。
 */
function buildUserMessageFinalText(item: unknown): string {
  const it = item as any;

  const directText = typeof it?.text === "string" ? it.text : "";
  if (directText.trim()) return redactAttachmentPathsForDisplay(directText.trim());

  const directMessage = typeof it?.message === "string" ? it.message : "";
  if (directMessage.trim()) return redactAttachmentPathsForDisplay(directMessage.trim());

  const parts = Array.isArray(it?.content)
    ? (it.content as unknown[])
    : Array.isArray(it?.contentItems)
      ? (it.contentItems as unknown[])
      : [];

  const rawText = parts
    .map((part) => {
      const record = part as any;
      if (typeof record === "string") return record;
      if (typeof record?.text === "string") return record.text;
      if (typeof record?.value === "string") return record.value;
      return "";
    })
    .filter(Boolean)
    .join("")
    .trim();

  if (!rawText) return "";
  return redactAttachmentPathsForDisplay(rawText);
}

/**
 * 生成 fileChange 的最终展示文本，默认使用稳定标题。
 */
function buildFileChangeFinalText(params: any): string {
  const title = String(params?.item?.title ?? "").trim();
  if (title) return title;
  const text = String(params?.item?.text ?? "").trim();
  if (text) return text;
  return "文件变更";
}

/**
 * 归一化 summaryIndex，兼容非数字与负值输入。
 */
function normalizeSummaryIndex(rawSummaryIndex: unknown): number {
  const parsedSummaryIndex = Number(rawSummaryIndex);
  if (!Number.isFinite(parsedSummaryIndex)) return 0;
  return Math.max(0, Math.floor(parsedSummaryIndex));
}

/**
 * 将 reasoning completed 的 summary 数组展开为多条 done 消息。
 */
function buildReasoningCompletedMessages(
  threadId: string,
  turnId: string | null,
  itemId: string | null,
  params: any,
  nowMs: number,
): UpsertMessageInput[] {
  const summaryItems = Array.isArray(params?.item?.summary) ? (params.item.summary as unknown[]) : [];
  const messages: UpsertMessageInput[] = [];

  for (let summaryIndex = 0; summaryIndex < summaryItems.length; summaryIndex += 1) {
    const finalText = String(summaryItems[summaryIndex] ?? "").trim();
    if (!finalText) continue;
    const messageId = buildReasoningSummaryMessageId(turnId, itemId, summaryIndex);
    if (!messageId) continue;
    messages.push({
      threadId,
      messageId,
      role: "reasoning",
      messageType: "reasoning_summary",
      status: "done",
      finalText,
      finishedAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }

  return messages;
}

type PlanStepStatus = "pending" | "in_progress" | "completed";

/**
 * 归一化计划步骤状态，兼容 camelCase / snake_case / done。
 */
function normalizePlanStepStatus(rawStatus: unknown): PlanStepStatus | null {
  if (typeof rawStatus !== "string") return null;
  const normalizedStatus = rawStatus
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!normalizedStatus) return null;
  if (normalizedStatus === "pending") return "pending";
  if (normalizedStatus === "completed" || normalizedStatus === "done") return "completed";
  if (normalizedStatus === "in_progress" || normalizedStatus === "inprogress" || normalizedStatus === "doing") return "in_progress";
  return null;
}

/**
 * 从未知结构中提取计划步骤文本。
 */
function extractPlanStepText(rawStep: unknown): string {
  if (typeof rawStep === "string") return rawStep.trim();
  if (!rawStep || typeof rawStep !== "object") return "";
  const stepRecord = rawStep as Record<string, unknown>;
  const candidates = [
    stepRecord.step,
    stepRecord.text,
    stepRecord.title,
    stepRecord.description,
    stepRecord.name,
    stepRecord.task,
    stepRecord.label,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const normalizedStepText = candidate.trim();
    if (normalizedStepText) return normalizedStepText;
  }
  return "";
}

type NormalizedPlanStep = {
  status: PlanStepStatus;
  step: string;
};

/**
 * 从 `plan/steps/items` 字段中提取标准化步骤数组。
 */
function extractNormalizedPlanSteps(rawContainer: unknown): NormalizedPlanStep[] {
  if (!rawContainer || typeof rawContainer !== "object") return [];
  const container = rawContainer as Record<string, unknown>;
  const sources = [container.plan, container.steps, container.items];
  const normalizedSteps: NormalizedPlanStep[] = [];

  for (const rawSource of sources) {
    if (!Array.isArray(rawSource)) continue;
    for (const rawStep of rawSource) {
      const stepText = extractPlanStepText(rawStep);
      if (!stepText) continue;
      const stepRecord = rawStep && typeof rawStep === "object" ? (rawStep as Record<string, unknown>) : {};
      const statusFromStatus = normalizePlanStepStatus(stepRecord.status);
      const statusFromState = normalizePlanStepStatus(stepRecord.state);
      const completedFlag = typeof stepRecord.completed === "boolean" ? stepRecord.completed : null;
      const inProgressFlag = typeof stepRecord.inProgress === "boolean" ? stepRecord.inProgress : null;
      const inProgressSnakeFlag = typeof stepRecord.in_progress === "boolean" ? stepRecord.in_progress : null;
      const resolvedStatus =
        statusFromStatus ??
        statusFromState ??
        (inProgressFlag || inProgressSnakeFlag ? "in_progress" : null) ??
        (completedFlag === null ? null : completedFlag ? "completed" : "pending") ??
        "pending";
      normalizedSteps.push({
        status: resolvedStatus,
        step: stepText,
      });
    }
    if (normalizedSteps.length) return normalizedSteps;
  }

  return normalizedSteps;
}

/**
 * 把结构化计划组装为可展示且可解析的 TODO 文本。
 */
function buildPlanText(rawPlan: unknown): string {
  if (!rawPlan || typeof rawPlan !== "object") return "";
  const planRecord = rawPlan as Record<string, unknown>;
  const explanationFromField = typeof planRecord.explanation === "string" ? planRecord.explanation.trim() : "";
  const summaryFromArray = Array.isArray(planRecord.summary)
    ? planRecord.summary
        .map((value) => String(value ?? "").trim())
        .filter(Boolean)
        .join("\n")
    : "";
  const explanation = explanationFromField || summaryFromArray;
  const normalizedSteps = extractNormalizedPlanSteps(planRecord);
  if (!normalizedSteps.length) return explanation;

  const stepLines = normalizedSteps.map((step) => `- (${step.status}) ${step.step}`);
  if (!explanation) return stepLines.join("\n");
  return `${explanation}\n${stepLines.join("\n")}`.trim();
}

/**
 * 生成 plan completed 的最终文本，优先使用已有 text。
 */
function buildPlanCompletedFinalText(params: any): string {
  const directText = String(params?.item?.text ?? "").trim();
  if (directText) return directText;
  return buildPlanText(params?.item ?? {});
}

/**
 * 生成 turn/plan/updated 的最终文本。
 */
function buildTurnPlanUpdatedFinalText(params: any): string {
  return buildPlanText(params ?? {});
}

/**
 * 安全序列化对象，避免异常中断历史投影。
 */
function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value ?? "");
  }
}

/**
 * 统一选项标签文本，避免装饰后缀影响匹配。
 */
function normalizeUserInputOptionLabel(value: unknown): string {
  let normalizedLabel = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  normalizedLabel = normalizedLabel.replace(/\s*\((?:recommended|推荐)\)\s*$/i, "").trim();
  normalizedLabel = normalizedLabel.replace(/\s*（(?:recommended|推荐)）\s*$/i, "").trim();
  return normalizedLabel;
}

type ApprovalRequestContext = {
  reason: string;
  command: string;
  cwd: string;
  itemId: string;
};

/**
 * 审核记录里的“审核类型”字段标签。
 */
const APPROVAL_AUDIT_METHOD_LABEL = "审核类型";

/**
 * 审核记录里的“审核结论”字段标签。
 */
const APPROVAL_AUDIT_DECISION_LABEL = "审核结论";

/**
 * 从候选值中提取首个非空字符串。
 */
function pickFirstNonEmptyString(candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const normalizedValue = candidate.trim();
    if (normalizedValue) return normalizedValue;
  }
  return "";
}

/**
 * 从审核请求参数中提取命令文本（若存在）。
 */
function extractApprovalCommand(rawParams: unknown): string {
  const params = (rawParams ?? {}) as any;
  return pickFirstNonEmptyString([params?.item?.command, params?.command, params?.proposed?.command, params?.request?.command]);
}

/**
 * 从审核请求参数中提取审批理由文本。
 */
function extractApprovalReason(rawParams: unknown): string {
  const params = (rawParams ?? {}) as any;
  return pickFirstNonEmptyString([params?.reason, params?.prompt, params?.message, params?.request?.reason, params?.item?.reason]);
}

/**
 * 从审核请求参数中提取工作目录文本。
 */
function extractApprovalCwd(rawParams: unknown): string {
  const params = (rawParams ?? {}) as any;
  return pickFirstNonEmptyString([params?.cwd, params?.workingDirectory, params?.request?.cwd]);
}

/**
 * 从审核请求参数中提取被审核 itemId。
 */
function extractApprovalItemId(rawParams: unknown): string {
  const params = (rawParams ?? {}) as any;
  return pickFirstNonEmptyString([params?.itemId, params?.item_id, params?.item?.id]);
}

/**
 * 从审核请求参数中提取可读上下文。
 */
function extractApprovalRequestContext(rawParams: unknown): ApprovalRequestContext {
  return {
    reason: extractApprovalReason(rawParams),
    command: extractApprovalCommand(rawParams),
    cwd: extractApprovalCwd(rawParams),
    itemId: extractApprovalItemId(rawParams),
  };
}

/**
 * 组装审核上下文展示行，帮助定位“审核的具体对象”。
 */
function buildApprovalContextLines(rawParams: unknown): string[] {
  const approvalContext = extractApprovalRequestContext(rawParams);
  const contextLines: string[] = [];
  if (approvalContext.reason) contextLines.push(`- reason: ${approvalContext.reason}`);
  if (approvalContext.command) contextLines.push(`- command: ${approvalContext.command}`);
  if (approvalContext.cwd) contextLines.push(`- cwd: ${approvalContext.cwd}`);
  if (!approvalContext.command && approvalContext.itemId) contextLines.push(`- itemId: ${approvalContext.itemId}`);
  return contextLines;
}

/**
 * 构造 `web/user_input_required` 的消息类型与可读文本。
 */
function buildUserInputRequiredProjection(params: any): { messageType: string; finalText: string } {
  const method = String(params?.method ?? "").trim();
  const rawMethodParams = params?.params ?? {};

  if (method === "item/tool/requestUserInput") {
    const questions = Array.isArray((rawMethodParams as any)?.questions)
      ? ((rawMethodParams as any).questions as any[])
      : [];
    const lines: string[] = ["选择题请求"];
    if (questions.length) {
      for (const question of questions) {
        const questionId = String(question?.id ?? "").trim();
        const questionHeader = String(question?.header ?? "").trim();
        const questionText = String(question?.question ?? "").trim();
        const optionLabels = Array.isArray(question?.options)
          ? question.options
              .map((option: any) => String(option?.label ?? "").trim())
              .filter(Boolean)
          : [];
        const title = questionHeader || questionId || "未命名问题";
        lines.push(`- ${title}${questionText ? `: ${questionText}` : ""}`);
        if (optionLabels.length) lines.push(`  选项: ${optionLabels.join(" / ")}`);
      }
    } else {
      lines.push(`- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method}`);
      lines.push(`- payload: ${safeJsonStringify(rawMethodParams)}`);
    }
    return {
      messageType: "user_input_request",
      finalText: lines.join("\n"),
    };
  }

  const lines: string[] = ["审核请求", `- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method || "unknown"}`];
  lines.push(...buildApprovalContextLines(rawMethodParams));
  return {
    messageType: "approval_request",
    finalText: lines.join("\n"),
  };
}

/**
 * 从响应载荷中提取选择题答案列表文本。
 */
function extractChoiceAnswerLines(rawResponse: unknown): string[] {
  const response = (rawResponse ?? {}) as any;
  const answers = response?.answers as Record<string, unknown>;
  if (!answers || typeof answers !== "object") return [];

  const lines: string[] = [];
  for (const [questionId, answerValue] of Object.entries(answers)) {
    const normalizedQuestionId = String(questionId ?? "").trim() || "unknown";
    const rawAnswers = Array.isArray((answerValue as any)?.answers)
      ? ((answerValue as any).answers as unknown[])
      : Array.isArray(answerValue)
        ? (answerValue as unknown[])
        : [answerValue];
    const normalizedAnswers = rawAnswers
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    if (!normalizedAnswers.length) continue;
    const markedAnswers = normalizedAnswers.map((answerText) => {
      if (/[✓✔]$/u.test(answerText)) return answerText;
      return `${answerText}✓`;
    });
    lines.push(`- ${normalizedQuestionId}`);
    lines.push(`  选项: ${markedAnswers.join(" / ")}`);
  }
  return lines;
}

/**
 * 从响应中提取 questionId -> answers 映射。
 */
function extractChoiceAnswerMap(rawResponse: unknown): Record<string, string[]> {
  const response = (rawResponse ?? {}) as any;
  const answers = response?.answers as Record<string, unknown>;
  if (!answers || typeof answers !== "object") return {};

  const answerMap: Record<string, string[]> = {};
  for (const [questionId, answerValue] of Object.entries(answers)) {
    const normalizedQuestionId = String(questionId ?? "").trim();
    if (!normalizedQuestionId) continue;
    const rawAnswers = Array.isArray((answerValue as any)?.answers)
      ? ((answerValue as any).answers as unknown[])
      : Array.isArray(answerValue)
        ? (answerValue as unknown[])
        : [answerValue];
    const normalizedAnswers = rawAnswers
      .map((value) => normalizeUserInputOptionLabel(value))
      .filter(Boolean);
    if (!normalizedAnswers.length) continue;
    answerMap[normalizedQuestionId] = normalizedAnswers;
  }
  return answerMap;
}

/**
 * 按问题选项输出带勾选标记的结果行。
 */
function extractChoiceAnswerLinesWithOptions(rawResponse: unknown, requestParams: unknown): string[] {
  const params = (requestParams ?? {}) as any;
  const questions = Array.isArray(params?.questions) ? (params.questions as any[]) : [];
  if (!questions.length) return extractChoiceAnswerLines(rawResponse);

  const answerMap = extractChoiceAnswerMap(rawResponse);
  const lines: string[] = [];

  for (const question of questions) {
    const questionId = String(question?.id ?? "").trim();
    if (!questionId) continue;
    const questionHeader = String(question?.header ?? "").trim();
    const questionText = String(question?.question ?? "").trim();
    const title = questionHeader || questionId;

    const selectedAnswers = new Set((answerMap[questionId] ?? []).map((answer) => normalizeUserInputOptionLabel(answer)));
    const optionLabels = Array.isArray(question?.options)
      ? question.options
          .map((option: any) => String(option?.label ?? "").trim())
          .filter(Boolean)
      : [];

    lines.push(`- ${title}${questionText ? `: ${questionText}` : ""}`);

    if (optionLabels.length) {
      // 选项标签在 map 阶段显式标注为 string，避免隐式 any。
      const markedOptions = optionLabels.map((optionLabel: string) => {
        const normalizedOptionLabel = normalizeUserInputOptionLabel(optionLabel);
        if (selectedAnswers.has(normalizedOptionLabel)) return `${optionLabel}✓`;
        return optionLabel;
      });
      lines.push(`  选项: ${markedOptions.join(" / ")}`);
      continue;
    }

    if (selectedAnswers.size) {
      lines.push(`  选项: ${Array.from(selectedAnswers).join(" / ")}✓`);
      continue;
    }
  }

  if (!lines.length) return extractChoiceAnswerLines(rawResponse);
  return lines;
}

/**
 * 从响应载荷中提取审核决策字符串。
 */
function extractApprovalDecision(rawResponse: unknown): string {
  const response = (rawResponse ?? {}) as any;
  const decision = response?.decision;
  if (typeof decision === "string") return decision.trim();
  if (decision && typeof decision === "object" && !Array.isArray(decision)) {
    if ((decision as any).acceptWithExecpolicyAmendment) return "acceptWithExecpolicyAmendment";
    if ((decision as any).approved_execpolicy_amendment) return "approved_execpolicy_amendment";
    return safeJsonStringify(decision);
  }
  return "";
}

/**
 * 根据审批方法返回可选决策列表。
 */
function approvalDecisionOptionsByMethod(method: string): string[] {
  if (method === "item/commandExecution/requestApproval") {
    return ["accept", "acceptForSession", "acceptWithExecpolicyAmendment", "decline", "cancel"];
  }
  if (method === "item/fileChange/requestApproval") {
    return ["accept", "acceptForSession", "decline", "cancel"];
  }
  if (method === "applyPatchApproval" || method === "execCommandApproval") {
    return ["approved", "approved_for_session", "approved_execpolicy_amendment", "denied", "abort"];
  }
  return [];
}

/**
 * 构造 `web/user_input_resolved` 的消息类型与可读文本。
 */
function buildUserInputResolvedProjection(params: any): { messageType: string; finalText: string } {
  const method = String(params?.method ?? "").trim();
  const mappedResponse = params?.mappedResponse ?? params?.response ?? {};
  const requestParams = params?.requestParams ?? {};

  if (method === "item/tool/requestUserInput") {
    const lines: string[] = ["选择题结果"];
    const answerLines = extractChoiceAnswerLinesWithOptions(mappedResponse, requestParams);
    if (answerLines.length) {
      lines.push(...answerLines);
    } else {
      lines.push(`- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method}`);
      lines.push(`- payload: ${safeJsonStringify(mappedResponse)}`);
    }
    return {
      messageType: "user_input_response",
      finalText: lines.join("\n"),
    };
  }

  const decision = extractApprovalDecision(mappedResponse);
  const lines = ["审核结果", `- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method || "unknown"}`];
  lines.push(...buildApprovalContextLines(requestParams));
  if (decision) {
    lines.push(`- ${APPROVAL_AUDIT_DECISION_LABEL}: ${decision}`);
    const optionLabels = approvalDecisionOptionsByMethod(method);
    if (decision && optionLabels.length && !optionLabels.includes(decision)) optionLabels.push(decision);
    if (optionLabels.length) {
      const markedOptions = optionLabels.map((optionLabel) => (optionLabel === decision ? `${optionLabel}✓` : optionLabel));
      lines.push(`  选项: ${markedOptions.join(" / ")}`);
    }
  } else {
    lines.push(`- payload: ${safeJsonStringify(mappedResponse)}`);
  }
  return {
    messageType: "approval_response",
    finalText: lines.join("\n"),
  };
}

/**
 * 将 Codex 事件投影为结构化消息与增量片段。
 */
export function projectCodexEvent(input: ProjectCodexEventInput): ProjectCodexEventOutput {
  // 统一做 method 归一化，降低上游字段类型波动带来的分支误判。
  const method = String(input.event?.method ?? "").trim();
  const params = (input.event?.params ?? {}) as any;

  if (method === "item/started") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const item = params?.item ?? null;
    const itemType = typeof item?.type === "string" ? String(item.type).trim() : "";
    const normalizedItemType = itemType.toLowerCase().replace(/[_\s-]+/g, "");

    if (normalizedItemType === "usermessage") {
      const messageId = buildUserMessageId(turnId, itemId);
      const finalText = buildUserMessageFinalText(item);
      if (!messageId || !finalText) return {};

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "user",
          messageType: "user_message",
          status: "done",
          finalText,
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }
  }

  if (method === "item/agentMessage/delta") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const messageId = buildAgentMessageId(turnId, itemId);
    const deltaText = String(params?.delta ?? "");
    if (!messageId || !deltaText) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "assistant",
        messageType: "assistant_text",
        status: "streaming",
        startedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "item/plan/delta") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const messageId = buildPlanMessageId(turnId, itemId);
    const deltaText = String(params?.delta ?? "");
    if (!messageId || !deltaText) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "assistant",
        messageType: "plan",
        status: "streaming",
        startedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "item/commandExecution/outputDelta") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const messageId = buildCommandExecutionMessageId(turnId, itemId);
    const deltaText = String(params?.delta ?? "");
    if (!messageId || !deltaText) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "system",
        messageType: "command_execution",
        status: "streaming",
        startedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "item/fileChange/outputDelta") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const messageId = buildFileChangeMessageId(turnId, itemId);
    const deltaText = String(params?.delta ?? "");
    if (!messageId || !deltaText) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "system",
        messageType: "file_change",
        status: "streaming",
        diffOutputDelta: deltaText,
        startedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "item/reasoning/summaryTextDelta") {
    const turnId = extractTurnId(params);
    const itemId = extractItemId(params);
    const summaryIndex = normalizeSummaryIndex(params?.summaryIndex);
    const messageId = buildReasoningSummaryMessageId(turnId, itemId, summaryIndex);
    const deltaText = String(params?.delta ?? "");
    if (!messageId || !deltaText) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "reasoning",
        messageType: "reasoning_summary",
        status: "streaming",
        startedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "web/user_input_required") {
    const projection = buildUserInputRequiredProjection(params);
    const messageId = buildUserInputAuditMessageId(input.threadId, params?.requestId, "required");
    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "system",
        messageType: projection.messageType,
        status: "done",
        finalText: projection.finalText,
        finishedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "web/user_input_resolved") {
    const projection = buildUserInputResolvedProjection(params);
    const messageId = buildUserInputAuditMessageId(input.threadId, params?.requestId, "resolved");
    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "system",
        messageType: projection.messageType,
        status: "done",
        finalText: projection.finalText,
        finishedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  if (method === "item/completed") {
    const itemType = resolveCompletedItemType(params);
    if (itemType === "usermessage") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messageId = buildUserMessageId(turnId, itemId);
      if (!messageId) return {};

      const item = params?.item ?? null;
      const finalText = buildUserMessageFinalText(item);
      if (!finalText) return {};

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "user",
          messageType: "user_message",
          status: "done",
          finalText,
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }

    if (itemType === "agentmessage") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messageId = buildAgentMessageId(turnId, itemId);
      if (!messageId) return {};

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "assistant",
          messageType: "assistant_text",
          status: "done",
          finalText: String(params?.item?.text ?? ""),
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }

    if (itemType === "commandexecution") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messageId = buildCommandExecutionMessageId(turnId, itemId);
      if (!messageId) return {};

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "system",
          messageType: "command_execution",
          status: "done",
          finalText: buildCommandExecutionFinalText(params),
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }

    if (itemType === "plan") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messageId = buildPlanMessageId(turnId, itemId);
      if (!messageId) return {};

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "assistant",
          messageType: "plan",
          status: "done",
          finalText: buildPlanCompletedFinalText(params),
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }

    if (itemType === "filechange") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messageId = buildFileChangeMessageId(turnId, itemId);
      if (!messageId) return {};
      const item = params?.item ?? params;
      const changes = extractFileChangesFromAny(item);
      const diffChangesJson = changes.length ? JSON.stringify(changes) : "";
      const diffTitle = buildFileChangeFinalText(params);

      return {
        message: {
          threadId: input.threadId,
          messageId,
          role: "system",
          messageType: "file_change",
          status: "done",
          finalText: diffTitle,
          diffTitle,
          diffChangesJson,
          finishedAtMs: input.nowMs,
          updatedAtMs: input.nowMs,
        },
      };
    }

    if (itemType === "reasoning") {
      const turnId = extractTurnId(params);
      const itemId = extractItemId(params);
      const messages = buildReasoningCompletedMessages(input.threadId, turnId, itemId, params, input.nowMs);
      if (!messages.length) return {};
      return { messages };
    }
  }

  if (method === "turn/plan/updated") {
    const turnId = extractTurnId(params);
    const messageId = buildPlanMessageId(turnId, "todo");
    if (!messageId) return {};

    return {
      message: {
        threadId: input.threadId,
        messageId,
        role: "assistant",
        messageType: "plan",
        status: "done",
        finalText: buildTurnPlanUpdatedFinalText(params),
        finishedAtMs: input.nowMs,
        updatedAtMs: input.nowMs,
      },
    };
  }

  return {};
}
