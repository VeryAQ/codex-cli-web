/**
 * 支持从 id 中提取 turnId 的 v2 item 前缀集合。
 * 注意：`uia` 审计消息不属于 turn 绑定消息，不能参与该解析。
 */
const TURN_SCOPED_V2_ITEM_PREFIX_SET = new Set<string>(["um", "am", "plan", "rs", "cmd", "fc"]);

/**
 * 从 `v2:turn-diff:<turnId>` 样式消息提取 turnId。
 */
function extractTurnIdFromTurnDiffMessageId(messageId: string): string | null {
  const prefix = "v2:turn-diff:";
  if (!messageId.startsWith(prefix)) return null;
  const turnId = messageId.slice(prefix.length).trim();
  return turnId || null;
}

/**
 * 从标准 v2 消息 id 提取 turnId。
 */
function extractTurnIdFromScopedV2MessageId(messageId: string): string | null {
  const matched = /^v2:([^-:]+)-([^:]+):/.exec(messageId);
  const itemPrefix = String(matched?.[1] ?? "").trim();
  if (!TURN_SCOPED_V2_ITEM_PREFIX_SET.has(itemPrefix)) return null;
  const turnId = String(matched?.[2] ?? "").trim();
  return turnId || null;
}

/**
 * 从旧版 `<turnId>:<itemId>` 样式消息提取 turnId。
 */
function extractTurnIdFromLegacyMessageId(messageId: string): string | null {
  if (messageId.startsWith("v2:")) return null;
  const separatorIndex = messageId.indexOf(":");
  if (separatorIndex <= 0) return null;
  const turnId = messageId.slice(0, separatorIndex).trim();
  return turnId || null;
}

/**
 * 从聊天消息 id 中提取 turnId（支持 v2 + legacy）。
 */
export function extractTurnIdFromChatItemId(id: string): string | null {
  const normalizedMessageId = String(id ?? "").trim();
  if (!normalizedMessageId) return null;
  return (
    extractTurnIdFromTurnDiffMessageId(normalizedMessageId) ??
    extractTurnIdFromScopedV2MessageId(normalizedMessageId) ??
    extractTurnIdFromLegacyMessageId(normalizedMessageId)
  );
}
