import { fetchSameOriginWithAuth } from "./fetch-with-auth";
import type { DiffData, FileChange } from "../types/app";

type ChatDiffDetailApiResponse = {
  ok?: boolean;
  diff?: unknown;
  error?: unknown;
  details?: unknown;
};

/**
 * 归一化单条文件变更记录；输入非法时返回 null。
 */
function normalizeDiffFileChange(rawChange: unknown): FileChange | null {
  const changeRecord = (rawChange ?? {}) as Record<string, unknown>;
  const normalizedPath = String(changeRecord.path ?? "").trim();
  if (!normalizedPath) return null;

  const normalizedKind = String(changeRecord.kind ?? "change").trim() || "change";
  const normalizedDiff =
    typeof changeRecord.diff === "string"
      ? changeRecord.diff
      : typeof changeRecord.patch === "string"
        ? changeRecord.patch
        : typeof changeRecord.unifiedDiff === "string"
          ? changeRecord.unifiedDiff
          : "";
  return {
    path: normalizedPath,
    kind: normalizedKind,
    diff: normalizedDiff,
  };
}

/**
 * 归一化 diff 详情响应；无有效内容时返回 null。
 */
function normalizeDiffData(rawDiff: unknown): DiffData | null {
  if (!rawDiff || typeof rawDiff !== "object") return null;
  const diffRecord = rawDiff as Record<string, unknown>;

  const rawChanges = Array.isArray(diffRecord.changes) ? diffRecord.changes : [];
  const normalizedChanges: FileChange[] = [];
  for (const rawChange of rawChanges) {
    const normalizedChange = normalizeDiffFileChange(rawChange);
    if (!normalizedChange) continue;
    normalizedChanges.push(normalizedChange);
  }

  const normalizedOutput = typeof diffRecord.output === "string" ? diffRecord.output : undefined;
  const hasOutput = Boolean(normalizedOutput?.trim());
  if (!normalizedChanges.length && !hasOutput) return null;

  const normalizedTitle = String(diffRecord.title ?? "").trim() || "文件变更";
  return {
    title: normalizedTitle,
    changes: normalizedChanges,
    output: hasOutput ? normalizedOutput : undefined,
  };
}

/**
 * 拉取聊天消息对应的完整 diff 详情（按需加载）。
 */
export async function fetchChatMessageDiffDetail(input: { threadId: string; messageId: string }): Promise<DiffData> {
  const normalizedThreadId = String(input.threadId ?? "").trim();
  const normalizedMessageId = String(input.messageId ?? "").trim();
  if (!normalizedThreadId || !normalizedMessageId) {
    throw new Error("invalid_request");
  }

  const response = await fetchSameOriginWithAuth(
    `/api/history/threads/${encodeURIComponent(normalizedThreadId)}/messages/${encodeURIComponent(normalizedMessageId)}/diff`,
    { cache: "no-store" },
  );
  const responseBody = (await response.json().catch(() => ({}))) as ChatDiffDetailApiResponse;
  if (!response.ok || responseBody?.ok !== true) {
    throw new Error(String(responseBody?.details ?? responseBody?.error ?? `HTTP ${response.status}`));
  }

  const normalizedDiff = normalizeDiffData(responseBody.diff);
  if (!normalizedDiff) {
    throw new Error("diff_not_found");
  }

  return normalizedDiff;
}
