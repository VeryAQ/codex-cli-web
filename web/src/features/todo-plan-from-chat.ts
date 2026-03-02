import type { ChatItem, TodoPlanState, TodoPlanStep, TodoPlanStepStatus } from "../types/app";

type TodoCandidateSource = "v2_plan_item" | "proposed_plan_block" | "assistant_checklist";
type TodoCandidateText = {
  text: string;
  source: TodoCandidateSource;
  allowLooseBullet: boolean;
};

/**
 * 将文本化状态值归一化为前端 TODO 状态枚举。
 */
function normalizeTodoStepStatus(rawStatus: string): TodoPlanStepStatus | null {
  const normalizedStatus = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalizedStatus) return null;
  if (normalizedStatus === "pending") return "pending";
  if (normalizedStatus === "completed" || normalizedStatus === "done") return "completed";
  if (normalizedStatus === "in_progress" || normalizedStatus === "inprogress" || normalizedStatus === "doing") return "in_progress";
  return null;
}

/**
 * 判断聊天项是否是 v2 plan item。
 */
function isV2PlanChatItem(chatItem: ChatItem): boolean {
  return chatItem.id.startsWith("v2:plan-");
}

/**
 * 从 `<proposed_plan>...</proposed_plan>` 中提取正文；无匹配时返回 `null`。
 */
function extractProposedPlanBlockText(rawText: string): string | null {
  const matchedBlock = /<proposed_plan>([\s\S]*?)<\/proposed_plan>/i.exec(rawText);
  const planBodyText = (matchedBlock?.[1] ?? "").trim();
  return planBodyText || null;
}

function hasTodoListStructure(rawText: string): boolean {
  return /(?:^|\n)\s*(?:[-*+]\s+|\d+[.)]\s+)/m.test(rawText) || /\[[ xX>~!]\]/.test(rawText);
}

function hasExplicitTodoLine(rawText: string): boolean {
  return /(?:^|\n)\s*(?:[-*+]|(?:\d+[.)]))\s+(?:\[[ xX>~!]\]|\((?:pending|completed|done|in[\s_-]*progress|inprogress|doing)\)|(?:pending|completed|done|in[\s_-]*progress|inprogress|doing)\s*[:：-])/im.test(
    rawText,
  );
}

function hasTodoHeadingLine(rawText: string): boolean {
  // 仅把“独立标题行”当成 TODO 语义，避免误匹配句子中的“TODO 列表”字样。
  return /(?:^|\n)\s*(?:#{1,6}\s*)?(?:todo(?:\s*(?:list|checklist|列表|清单))?|待办(?:\s*(?:列表|清单))?|任务清单|checklist)\s*[:：]?\s*(?:\n|$)/i.test(
    rawText,
  );
}

/**
 * 判断 assistant 文本是否可作为 TODO 回填来源，并返回解析策略。
 */
function parseAssistantChecklistCandidate(rawText: string): { allowLooseBullet: boolean } | null {
  const normalizedText = rawText.trim();
  if (!normalizedText) return null;

  const hasList = hasTodoListStructure(normalizedText);
  if (!hasList) return null;

  // 路径 A：存在显式状态行（checkbox/pending/completed），禁止 loose bullet，降低误判。
  const hasExplicitLine = hasExplicitTodoLine(normalizedText);
  if (hasExplicitLine) return { allowLooseBullet: false };

  // 路径 B：存在独立 TODO 标题行，允许普通 bullet 作为 pending 步骤。
  const hasHeading = hasTodoHeadingLine(normalizedText);
  if (hasHeading) return { allowLooseBullet: true };

  return null;
}

/**
 * 将 Markdown checkbox 标记映射到 TODO 状态。
 */
function checkboxMarkToStatus(mark: string): TodoPlanStepStatus {
  const normalizedMark = mark.trim().toLowerCase();
  if (normalizedMark === "x") return "completed";
  if (normalizedMark === ">" || normalizedMark === "~" || normalizedMark === "!") return "in_progress";
  return "pending";
}

/**
 * 解析单行计划文本，提取一步 TODO；无法识别时返回 `null`。
 */
function parseTodoStepFromLine(rawLine: string, allowLooseBullet: boolean): TodoPlanStep | null {
  const line = rawLine.trim();
  if (!line) return null;

  // 形态 1：`- [ ] step` / `1. [x] step`
  const checkboxMatch = /^(?:[-*+]|(?:\d+[.)]))\s+\[(.)\]\s+(.+)$/.exec(line);
  if (checkboxMatch) {
    const mark = checkboxMatch[1] ?? "";
    const stepText = (checkboxMatch[2] ?? "").trim();
    if (!stepText) return null;
    return { status: checkboxMarkToStatus(mark), step: stepText };
  }

  // 形态 2：`- (in_progress) step` / `1. (completed) step`
  const explicitStatusMatch = /^(?:[-*+]|(?:\d+[.)]))\s+\(([^)]+)\)\s+(.+)$/i.exec(line);
  if (explicitStatusMatch) {
    const status = normalizeTodoStepStatus(explicitStatusMatch[1] ?? "");
    const stepText = (explicitStatusMatch[2] ?? "").trim();
    if (!status || !stepText) return null;
    return { status, step: stepText };
  }

  // 形态 3：`- pending: step` / `1. completed - step`
  const prefixStatusMatch = /^(?:[-*+]|(?:\d+[.)]))\s+([a-zA-Z_\-\s]+)\s*[:：-]\s+(.+)$/.exec(line);
  if (prefixStatusMatch) {
    const status = normalizeTodoStepStatus(prefixStatusMatch[1] ?? "");
    const stepText = (prefixStatusMatch[2] ?? "").trim();
    if (status && stepText) return { status, step: stepText };
  }

  // 形态 4：普通编号/无序列表，默认视为 pending。
  if (!allowLooseBullet) return null;
  const bulletMatch = /^(?:[-*+]|(?:\d+[.)]))\s+(.+)$/.exec(line);
  if (bulletMatch) {
    const stepText = (bulletMatch[1] ?? "").trim();
    if (!stepText) return null;
    return { status: "pending", step: stepText };
  }

  return null;
}

/**
 * 从常见 v2 item id（`v2:*-{turnId}:{itemId}`）中提取 turnId。
 */
function extractTurnIdFromMessageId(messageId: string): string | null {
  const match = /^v2:[^-]+-([^:]+):/.exec(messageId.trim());
  const turnId = match?.[1]?.trim() ?? "";
  return turnId || null;
}

/**
 * 从聊天项里提取“可用于解析 TODO”的候选文本；无法识别时返回 `null`。
 */
function extractTodoCandidateText(chatItem: ChatItem): TodoCandidateText | null {
  const rawText = chatItem.text.trim();
  if (!rawText) return null;

  if (isV2PlanChatItem(chatItem)) return { text: rawText, source: "v2_plan_item", allowLooseBullet: true };

  if (chatItem.role !== "assistant") return null;

  const proposedPlanText = extractProposedPlanBlockText(rawText);
  if (proposedPlanText) return { text: proposedPlanText, source: "proposed_plan_block", allowLooseBullet: true };

  const assistantChecklistCandidate = parseAssistantChecklistCandidate(rawText);
  if (assistantChecklistCandidate) {
    return {
      text: rawText,
      source: "assistant_checklist",
      allowLooseBullet: assistantChecklistCandidate.allowLooseBullet,
    };
  }

  return null;
}

/**
 * 从聊天项中回填 TODO 状态：当实时 `turn/plan/updated` 不可用时兜底。
 */
export function deriveTodoPlanStateFromChatItems(chatItems: ChatItem[]): TodoPlanState | null {
  // 倒序查找，优先取最新一条“可识别为 TODO”的消息。
  for (let index = chatItems.length - 1; index >= 0; index -= 1) {
    const chatItem = chatItems[index];
    if (!chatItem) continue;
    const candidate = extractTodoCandidateText(chatItem);
    if (!candidate) continue;

    // 将计划文本逐行解析为 TODO 步骤。
    const rawLines = candidate.text.split(/\r?\n/);
    const parsedSteps: TodoPlanStep[] = [];
    const explanationLines: string[] = [];
    for (const rawLine of rawLines) {
      const trimmedLine = rawLine.trim();
      if (!trimmedLine) continue;
      const parsedStep = parseTodoStepFromLine(trimmedLine, candidate.allowLooseBullet);
      if (parsedStep) {
        parsedSteps.push(parsedStep);
        continue;
      }
      // 仅在步骤开始前保留说明文字，避免将正文噪音误当 explanation。
      if (!parsedSteps.length) explanationLines.push(trimmedLine);
    }

    const explanationText = explanationLines.join("\n").trim();
    const explanation = explanationText || null;
    if (!parsedSteps.length && !explanation) continue;

    return {
      turnId: extractTurnIdFromMessageId(chatItem.id),
      explanation,
      plan: parsedSteps,
      updatedAtMs: chatItem.ts,
    };
  }

  return null;
}
