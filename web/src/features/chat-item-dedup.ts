/**
 * UIA 消息 id 结构：
 * - `v2:uia-required-<threadPart>:<requestIdPart>`
 * - `v2:uia-resolved-<threadPart>:<requestIdPart>`
 */
const USER_INPUT_AUDIT_MESSAGE_ID_PATTERN = /^v2:uia-(required|resolved)-[^:]+:(.+)$/;

/**
 * v2 消息 id 结构（与 legacy `<turnId>:<itemId>` 可一一对应的子集）：
 * - `v2:am-<turnId>:<itemId>`
 * - `v2:cmd-<turnId>:<itemId>`
 * - `v2:fc-<turnId>:<itemId>`
 * - `v2:plan-<turnId>:<itemId>`
 * - `v2:um-<turnId>:<itemId>`
 *
 * 说明：thread_opened / thread_turns 仍可能返回 legacy id；SQLite 历史与 streaming 事件使用 v2 id。
 * 这里将两者都归一到 `<turnId>:<itemId>` 形态，避免 UI 产生重复记录。
 */
const SCOPED_V2_MESSAGE_ID_PATTERN = /^v2:(am|cmd|fc|plan|um)-([^:]+):(.+)$/;

/**
 * 提取 UIA 消息的“跨 thread 统一去重键”。
 * 说明：同一 request 在实时链路中可能先以 `unknown-thread` 入列，历史回放后再带真实 threadId；
 * 这里忽略 threadPart，仅按 phase + requestId 去重。
 */
function extractUserInputAuditDedupKey(messageId: string): string | null {
  const matched = USER_INPUT_AUDIT_MESSAGE_ID_PATTERN.exec(messageId);
  if (!matched) return null;
  const phase = String(matched[1] ?? "").trim();
  const requestIdPart = String(matched[2] ?? "").trim();
  if (!phase || !requestIdPart) return null;
  return `v2:uia-${phase}:${requestIdPart}`;
}

/**
 * 提取 v2 消息的“与 legacy 兼容”的去重键（`<turnId>:<itemId>`）。
 */
function extractScopedV2DedupKey(messageId: string): string | null {
  const matched = SCOPED_V2_MESSAGE_ID_PATTERN.exec(messageId);
  if (!matched) return null;
  const turnId = String(matched[2] ?? "").trim();
  const itemPart = String(matched[3] ?? "").trim();
  if (!turnId || !itemPart) return null;
  return `${turnId}:${itemPart}`;
}

/**
 * 生成聊天消息去重键。
 */
export function resolveChatItemDedupKey(messageId: string): string {
  const normalizedMessageId = String(messageId ?? "").trim();
  if (!normalizedMessageId) return "";
  return (
    extractUserInputAuditDedupKey(normalizedMessageId) ??
    extractScopedV2DedupKey(normalizedMessageId) ??
    normalizedMessageId
  );
}
