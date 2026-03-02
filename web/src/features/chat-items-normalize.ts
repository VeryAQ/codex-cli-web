import type { ChatItem } from "../types/app";

/**
 * v2 reasoning summary 消息 id 前缀（稳定结构：`v2:rs-<turnId>:<itemId>:<summaryIndex>`）。
 */
const V2_REASONING_SUMMARY_ID_PREFIX = "v2:rs-";

/**
 * 从 v2 reasoning summary 消息 id 中提取 `<turnId>:<itemId>` 键。
 */
function extractTurnScopedKeyFromV2ReasoningSummaryId(messageId: string): string | null {
  if (!messageId.startsWith(V2_REASONING_SUMMARY_ID_PREFIX)) return null;

  const rest = messageId.slice(V2_REASONING_SUMMARY_ID_PREFIX.length);
  const firstColonIndex = rest.indexOf(":");
  if (firstColonIndex <= 0) return null;
  const turnId = rest.slice(0, firstColonIndex).trim();
  if (!turnId) return null;

  const afterTurnId = rest.slice(firstColonIndex + 1);
  const secondColonIndex = afterTurnId.indexOf(":");
  if (secondColonIndex <= 0) return null;
  const itemId = afterTurnId.slice(0, secondColonIndex).trim();
  if (!itemId) return null;

  return `${turnId}:${itemId}`;
}

/**
 * 从 legacy `<turnId>:<itemId>` 样式消息 id 中提取 `<turnId>:<itemId>` 键。
 */
function extractTurnScopedKeyFromLegacyMessageId(messageId: string): string | null {
  if (messageId.startsWith("v2:")) return null;
  const separatorIndex = messageId.indexOf(":");
  if (separatorIndex <= 0) return null;
  const turnId = messageId.slice(0, separatorIndex).trim();
  const itemId = messageId.slice(separatorIndex + 1).trim();
  if (!turnId || !itemId) return null;
  return `${turnId}:${itemId}`;
}

/**
 * 若同一 `(turnId,itemId)` 同时存在：
 * - turns 投影产生的 legacy reasoning 消息（`<turnId>:<itemId>`，通常包含多行 summary）；
 * - SQLite 历史 / 实时 chat_ops 产生的 v2 reasoning summary（`v2:rs-...:<summaryIndex>`）；
 *
 * 则丢弃 legacy reasoning，避免 UI 出现“思考摘要重复卡片”。
 */
export function dropLegacyReasoningSummariesWhenV2Present(items: ChatItem[]): ChatItem[] {
  const v2ReasoningKeySet = new Set<string>();
  for (const item of items) {
    if (item.role !== "reasoning") continue;
    const key = extractTurnScopedKeyFromV2ReasoningSummaryId(item.id);
    if (!key) continue;
    v2ReasoningKeySet.add(key);
  }

  if (!v2ReasoningKeySet.size) return items;

  let changed = false;
  const filtered = items.filter((item) => {
    if (item.role !== "reasoning") return true;
    const legacyKey = extractTurnScopedKeyFromLegacyMessageId(item.id);
    if (!legacyKey) return true;
    if (!v2ReasoningKeySet.has(legacyKey)) return true;
    changed = true;
    return false;
  });

  return changed ? filtered : items;
}

