/**
 * 从候选字段中选择第一个非空 id 字符串。
 */
function pickFirstNonEmptyId(candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    const normalizedId = String(candidate).trim();
    if (normalizedId) return normalizedId;
  }
  return null;
}

/**
 * 从事件参数中提取 turnId，兼容 camelCase/snake_case 与嵌套结构。
 */
export function extractTurnId(params: unknown): string | null {
  const payload = params as any;
  return pickFirstNonEmptyId([
    payload?.turnId,
    payload?.turn_id,
    payload?.turn?.id,
    payload?.item?.turnId,
    payload?.item?.turn_id,
    payload?.item?.turn?.id,
  ]);
}

/**
 * 从事件参数中提取 itemId，兼容多种字段路径。
 */
export function extractItemId(params: unknown): string | null {
  const payload = params as any;
  return pickFirstNonEmptyId([
    payload?.itemId,
    payload?.item_id,
    payload?.item?.id,
    payload?.id,
  ]);
}

/**
 * 构造 assistant message 的稳定消息 id。
 */
export function buildAgentMessageId(turnId: string | null, itemId: string | null): string | null {
  if (!turnId || !itemId) return null;
  return `v2:am-${turnId}:${itemId}`;
}

/**
 * 构造 commandExecution message 的稳定消息 id。
 */
export function buildCommandExecutionMessageId(
  turnId: string | null,
  itemId: string | null,
): string | null {
  if (!turnId || !itemId) return null;
  return `v2:cmd-${turnId}:${itemId}`;
}

/**
 * 构造 fileChange message 的稳定消息 id。
 */
export function buildFileChangeMessageId(turnId: string | null, itemId: string | null): string | null {
  if (!turnId || !itemId) return null;
  return `v2:fc-${turnId}:${itemId}`;
}

/**
 * 构造 user message 的稳定消息 id。
 */
export function buildUserMessageId(turnId: string | null, itemId: string | null): string | null {
  if (!turnId || !itemId) return null;
  return `v2:um-${turnId}:${itemId}`;
}

/**
 * 构造 plan message 的稳定消息 id。
 */
export function buildPlanMessageId(turnId: string | null, itemId: string | null): string | null {
  if (!turnId || !itemId) return null;
  return `v2:plan-${turnId}:${itemId}`;
}

/**
 * 构造 reasoning summary message 的稳定消息 id。
 */
export function buildReasoningSummaryMessageId(
  turnId: string | null,
  itemId: string | null,
  summaryIndex: number,
): string | null {
  if (!turnId || !itemId) return null;
  const normalizedSummaryIndex = Number.isFinite(summaryIndex)
    ? Math.max(0, Math.floor(summaryIndex))
    : 0;
  return `v2:rs-${turnId}:${itemId}:${normalizedSummaryIndex}`;
}

/**
 * 构造 user input 审核轨迹消息 id（required / resolved）。
 */
export function buildUserInputAuditMessageId(
  threadId: string,
  requestId: unknown,
  phase: "required" | "resolved",
): string {
  const normalizedThreadId = String(threadId ?? "").trim() || "unknown-thread";
  const normalizedRequestId = String(requestId ?? "").trim() || "unknown-request";
  const safeRequestId = normalizedRequestId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `v2:uia-${phase}-${normalizedThreadId}:${safeRequestId}`;
}
