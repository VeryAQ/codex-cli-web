import type { ChatItem } from "../types/app";

type UserInputAuditPhase = "required" | "resolved";

/**
 * 归一化 requestId，保证消息 id 可稳定复用。
 */
function normalizeRequestIdPart(requestId: unknown): string {
  const normalizedRequestId = String(requestId ?? "").trim() || "unknown-request";
  return normalizedRequestId.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/**
 * 归一化 threadId，缺省时回退到全局占位值。
 */
function normalizeThreadIdPart(threadId: string | null | undefined): string {
  const normalizedThreadId = String(threadId ?? "").trim();
  return normalizedThreadId || "unknown-thread";
}

/**
 * 生成审核/选择题记录的稳定消息 id。
 */
export function buildUserInputAuditMessageId(
  threadId: string | null | undefined,
  requestId: unknown,
  phase: UserInputAuditPhase,
): string {
  const threadIdPart = normalizeThreadIdPart(threadId);
  const requestIdPart = normalizeRequestIdPart(requestId);
  return `v2:uia-${phase}-${threadIdPart}:${requestIdPart}`;
}

/**
 * 安全序列化对象，避免消息格式化阶段抛错。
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
 * 从审核请求参数中提取命令文本。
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
 * 构造 `user_input_required` 的文本内容。
 */
function buildRequiredText(method: string, params: unknown): string {
  if (method === "item/tool/requestUserInput") {
    const questions = Array.isArray((params as any)?.questions) ? ((params as any).questions as any[]) : [];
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
      lines.push(`- payload: ${safeJsonStringify(params)}`);
    }
    return lines.join("\n");
  }

  const lines = ["审核请求", `- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method || "unknown"}`];
  lines.push(...buildApprovalContextLines(params));
  return lines.join("\n");
}

/**
 * 归一化选择题答案为文本行。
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
 * 从审核响应中提取决策文本。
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
 * 构造 `user_input_resolved` 的文本内容。
 */
function buildResolvedText(method: string, response: unknown, mappedResponse: unknown, requestParams: unknown): string {
  const preferredResponse = mappedResponse ?? response;

  if (method === "item/tool/requestUserInput") {
    const lines: string[] = ["选择题结果"];
    const answerLines = extractChoiceAnswerLinesWithOptions(preferredResponse, requestParams);
    if (answerLines.length) {
      lines.push(...answerLines);
    } else {
      lines.push(`- ${APPROVAL_AUDIT_METHOD_LABEL}: ${method}`);
      lines.push(`- payload: ${safeJsonStringify(preferredResponse)}`);
    }
    return lines.join("\n");
  }

  const decision = extractApprovalDecision(preferredResponse);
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
    lines.push(`- payload: ${safeJsonStringify(preferredResponse)}`);
  }
  return lines.join("\n");
}

/**
 * 生成 `user_input_required` 对应的聊天记录。
 */
export function buildUserInputRequiredChatItem(input: {
  threadId: string | null;
  requestId: string | number;
  method: string;
  params: unknown;
  ts: number;
}): ChatItem {
  return {
    id: buildUserInputAuditMessageId(input.threadId, input.requestId, "required"),
    ts: input.ts,
    role: "system",
    text: buildRequiredText(String(input.method ?? ""), input.params),
    render: "approval",
    streaming: false,
  };
}

/**
 * 生成 `user_input_resolved` 对应的聊天记录。
 */
export function buildUserInputResolvedChatItem(input: {
  threadId: string | null;
  requestId: string | number;
  method: string;
  response: unknown;
  mappedResponse: unknown;
  requestParams?: unknown;
  ts: number;
}): ChatItem {
  return {
    id: buildUserInputAuditMessageId(input.threadId, input.requestId, "resolved"),
    ts: input.ts,
    role: "system",
    text: buildResolvedText(
      String(input.method ?? ""),
      input.response,
      input.mappedResponse,
      input.requestParams ?? null,
    ),
    render: "approval",
    streaming: false,
  };
}
