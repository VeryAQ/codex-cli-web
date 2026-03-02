import type { ChatItem, DiffData } from "../types/app";
import { isDiffChatItem } from "./chat-item-utils";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

/**
 * 文件变更查看弹窗中的单条 diff 消息类型。
 */
export type FileChangesViewItem = ChatItem & { diff: DiffData };

type ThreadFileChangesApiResponse = {
  ok?: boolean;
  items?: unknown;
  error?: unknown;
  details?: unknown;
};

/**
 * 按线程按需拉取“文件变更查看”所需的 diff 列表。
 * 说明：
 * - 可用于弹窗打开时拉取；
 * - 也可用于“进入线程时预拉”，以便徽标数字准确。
 */
export async function fetchFileChangesViewItems(threadId: string, signal?: AbortSignal): Promise<FileChangesViewItem[]> {
  const normalizedThreadId = String(threadId ?? "").trim();
  if (!normalizedThreadId) return [];

  // 请求 URL 候选：优先走 `/api/thread/*` 别名（更常被反代转发），失败时回退 `/api/history/*`。
  const candidates = [
    `/api/thread/${encodeURIComponent(normalizedThreadId)}/file-changes`,
    `/api/history/threads/${encodeURIComponent(normalizedThreadId)}/file-changes`,
  ];

  // lastNotFound：记录最后一次 404，便于在两条路径都不可用时给出更清晰的错误。
  let lastNotFound: Error | null = null;

  for (const url of candidates) {
    const response = await fetchSameOriginWithAuth(url, { cache: "no-store", signal });
    if (response.status === 404) {
      lastNotFound = new Error("not_found");
      continue;
    }

    const body = (await response.json().catch(() => ({}))) as ThreadFileChangesApiResponse;
    if (!response.ok || body?.ok !== true || !Array.isArray(body?.items)) {
      throw new Error(String(body?.details ?? body?.error ?? `HTTP ${response.status}`));
    }

    const items = body.items as ChatItem[];
    // 仅返回“摘要模式”的 diff 列表（path/kind）；正文 patch/output 在用户展开时按需加载。
    return items.filter(isDiffChatItem);
  }

  throw lastNotFound ?? new Error("not_found");
}
