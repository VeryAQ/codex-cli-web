import { buildPendingRequestRowKey, isChoiceUserInputMethod } from "./pending-user-input";

/**
 * required 提示的分类：
 * - choice：选择题（requestUserInput）等待用户处理
 * - approval：审批类请求（命令/文件/legacy 等）等待用户处理
 */
export type ApprovalRequiredNoticeKind = "choice" | "approval";

/**
 * 审批/选择题待处理提示数据：用于渲染 banner，并支持点击跳到 pending 卡片。
 */
export type ApprovalRequiredNotice = {
  type: "required";
  kind: ApprovalRequiredNoticeKind;
  threadId: string;
  pendingKey: string;
  requestId: string | number;
  createdAtMs: number;
};

/**
 * 会话执行完成提示数据：用于提醒用户线程任务已结束，可直接切回该线程查看结果。
 */
export type SessionCompletedNotice = {
  type: "session_completed";
  threadId: string;
  createdAtMs: number;
};

/**
 * 应用内统一通知类型：required（待处理）与 session_completed（会话完成）。
 */
export type AppNotice = ApprovalRequiredNotice | SessionCompletedNotice;

type BuildApprovalRequiredNoticeInput = {
  threadId: string | null | undefined;
  pendingThreadId?: string | null | undefined;
  requestId: string | number;
  method: string;
  createdAtMs: number;
};

/**
 * 统一规范化 threadId：trim 后空值视为无效。
 */
function normalizeThreadId(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

/**
 * 根据 `user_input_required` 构造可展示/可跳转的 notice。
 */
export function buildApprovalRequiredNotice(input: BuildApprovalRequiredNoticeInput): ApprovalRequiredNotice | null {
  const normalizedThreadId = normalizeThreadId(input.threadId);
  if (!normalizedThreadId) return null;
  const normalizedPendingThreadId = normalizeThreadId(input.pendingThreadId);
  const pendingKey = buildPendingRequestRowKey({
    threadId: normalizedPendingThreadId || null,
    requestId: input.requestId,
    method: input.method,
  });
  if (!pendingKey) return null;

  return {
    type: "required",
    kind: isChoiceUserInputMethod(input.method) ? "choice" : "approval",
    threadId: normalizedThreadId,
    pendingKey,
    requestId: input.requestId,
    createdAtMs: input.createdAtMs,
  };
}

type BuildSessionCompletedNoticeInput = {
  threadId: string | null | undefined;
  createdAtMs: number;
};

/**
 * 根据线程完成信号构造“会话完成”通知。
 */
export function buildSessionCompletedNotice(input: BuildSessionCompletedNoticeInput): SessionCompletedNotice | null {
  const normalizedThreadId = normalizeThreadId(input.threadId);
  if (!normalizedThreadId) return null;
  return {
    type: "session_completed",
    threadId: normalizedThreadId,
    createdAtMs: input.createdAtMs,
  };
}
