import { translate } from "../i18n/translate";

/**
 * 选择题请求方法常量，集中管理避免字符串散落。
 */
const REQUEST_USER_INPUT_METHOD = "item/tool/requestUserInput";
const COMMAND_APPROVAL_METHOD = "item/commandExecution/requestApproval";
const FILE_CHANGE_APPROVAL_METHOD = "item/fileChange/requestApproval";
const LEGACY_PATCH_APPROVAL_METHOD = "applyPatchApproval";
const LEGACY_COMMAND_APPROVAL_METHOD = "execCommandApproval";

/**
 * 需要与 pending 卡片去重的 required 审计方法集合。
 */
const SUPPRESSED_REQUIRED_AUDIT_METHOD_SET = new Set<string>([
  REQUEST_USER_INPUT_METHOD,
  COMMAND_APPROVAL_METHOD,
  FILE_CHANGE_APPROVAL_METHOD,
  LEGACY_PATCH_APPROVAL_METHOD,
  LEGACY_COMMAND_APPROVAL_METHOD,
]);

/**
 * 归一化 pending 方法名，统一做空白处理。
 */
function normalizePendingMethod(method: unknown): string {
  return String(method ?? "").trim();
}

type BuildPendingRequestRowKeyInput = {
  threadId: string | null | undefined;
  requestId: string | number;
  method: unknown;
};

/**
 * 统一构造 pending 卡片行 key，确保 ws 通知、App 状态、Chat 行渲染三处一致。
 */
export function buildPendingRequestRowKey(input: BuildPendingRequestRowKeyInput): string {
  const normalizedMethod = normalizePendingMethod(input.method);
  const normalizedThreadId = String(input.threadId ?? "").trim() || "__global__";
  if (normalizedMethod === REQUEST_USER_INPUT_METHOD) return `user_input:${normalizedThreadId}`;
  return `${String(input.requestId)}:${normalizedMethod}`;
}

/**
 * 判断是否为“选择题请求”方法。
 */
export function isChoiceUserInputMethod(method: unknown): boolean {
  return normalizePendingMethod(method) === REQUEST_USER_INPUT_METHOD;
}

/**
 * 判断是否应在聊天流里追加 required 审计消息。
 * 说明：选择题请求已有可交互 pending 卡片，避免与“选择题请求记录”重复展示。
 */
export function shouldAppendRequiredAuditMessage(method: unknown): boolean {
  return !SUPPRESSED_REQUIRED_AUDIT_METHOD_SET.has(normalizePendingMethod(method));
}

/**
 * 返回 pending 卡片中展示的方法标签。
 */
export function getPendingMethodLabel(method: unknown): string {
  if (isChoiceUserInputMethod(method)) return translate("pending.method.choice");
  return normalizePendingMethod(method) || translate("common.unknown");
}
