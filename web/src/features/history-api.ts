import { fetchSameOriginWithAuth } from "./fetch-with-auth";
import { resolveChatItemDedupKey } from "./chat-item-dedup";
import { resolveNextBeforeTs } from "./history-pagination-utils";
import type { ChatItem, DiffData, FileChange, SystemToolCallSummary, TextMetrics, UiMarkdownAst } from "../types/app";

type HistoryApiMessageItem = {
  id: string;
  role: string;
  text: string;
  ts: number;
  streaming: boolean;
  render?: string;
  diff?: unknown;
  plainText?: unknown;
  metrics?: unknown;
  markdownAst?: unknown;
  systemToolCallSummary?: unknown;
};

type HistoryApiResponse = {
  ok?: boolean;
  items?: unknown;
  error?: unknown;
  details?: unknown;
};

type FetchHistoryMessagesOptions = {
  limit?: number;
  beforeTs?: number | null;
  /**
   * 用于在切换线程/卸载组件时取消 in-flight 历史请求，避免无意义拉取。
   */
  signal?: AbortSignal;
};

// HISTORY_API_PAGE_LIMIT_DEFAULT：与服务端 historyRoutes 的默认 limit 保持一致（当前为 2）。
const HISTORY_API_PAGE_LIMIT_DEFAULT = 2;
const HISTORY_API_PAGE_LIMIT_MAX = 500;
const HISTORY_API_MAX_ITEMS_DEFAULT = 5000;
/**
 * 历史聚合的硬上限保护值：按需可设为无限（MAX_SAFE_INTEGER），避免线程很长时被截断。
 */
const HISTORY_API_MAX_ITEMS_HARD_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * 归一化分页大小；兼容 `pageSize` 与旧字段 `pageLimit`。
 */
function normalizeHistoryPageSize(rawPageSize: unknown, rawPageLimit: unknown): number {
  const parsedPageSize = Number(rawPageSize);
  if (Number.isFinite(parsedPageSize) && parsedPageSize > 0) {
    return Math.min(HISTORY_API_PAGE_LIMIT_MAX, Math.max(1, Math.floor(parsedPageSize)));
  }

  const parsedPageLimit = Number(rawPageLimit);
  if (Number.isFinite(parsedPageLimit) && parsedPageLimit > 0) {
    return Math.min(HISTORY_API_PAGE_LIMIT_MAX, Math.max(1, Math.floor(parsedPageLimit)));
  }

  return HISTORY_API_PAGE_LIMIT_MAX;
}

/**
 * 归一化历史聚合的最大条数保护阈值。
 */
function normalizeHistoryMaxItems(rawMaxItems: unknown): number {
  const parsedMaxItems = Number(rawMaxItems);
  if (!Number.isFinite(parsedMaxItems) || parsedMaxItems <= 0) return HISTORY_API_MAX_ITEMS_DEFAULT;
  return Math.min(HISTORY_API_MAX_ITEMS_HARD_LIMIT, Math.max(1, Math.floor(parsedMaxItems)));
}

/**
 * 将后端角色值收敛到前端允许的联合类型。
 */
function normalizeChatRole(rawRole: unknown): ChatItem["role"] {
  const role = String(rawRole ?? "").trim();
  if (role === "user" || role === "assistant" || role === "system" || role === "reasoning") return role;
  return "assistant";
}

/**
 * 归一化历史接口中的单条文件变更记录；无效输入返回 null。
 */
function normalizeHistoryFileChange(rawChange: unknown): FileChange | null {
  const change = (rawChange ?? {}) as Record<string, unknown>;
  const path = String(change.path ?? "").trim();
  if (!path) return null;

  const kind = String(change.kind ?? "change").trim() || "change";
  const diff =
    typeof change.diff === "string"
      ? change.diff
      : typeof change.patch === "string"
        ? change.patch
        : typeof change.unifiedDiff === "string"
          ? change.unifiedDiff
          : "";
  return { path, kind, diff };
}

/**
 * 归一化历史接口中的 diff 渲染数据；无可展示内容时返回 null。
 */
function normalizeHistoryDiffData(rawDiff: unknown): DiffData | null {
  if (!rawDiff || typeof rawDiff !== "object") return null;
  const diff = rawDiff as Record<string, unknown>;

  const rawChanges = Array.isArray(diff.changes) ? diff.changes : [];
  const normalizedChanges: FileChange[] = [];
  for (const rawChange of rawChanges) {
    const normalizedChange = normalizeHistoryFileChange(rawChange);
    if (!normalizedChange) continue;
    normalizedChanges.push(normalizedChange);
  }

  const output = typeof diff.output === "string" ? diff.output : undefined;
  const hasOutput = Boolean(output?.trim());
  if (!normalizedChanges.length && !hasOutput) return null;

  const title = String(diff.title ?? "").trim() || "文件变更";
  return {
    title,
    changes: normalizedChanges,
    output: hasOutput ? output : undefined,
  };
}

/**
 * 归一化后端下发的 TextMetrics；非法值返回 undefined。
 */
function normalizeHistoryTextMetrics(rawMetrics: unknown): TextMetrics | undefined {
  if (!rawMetrics || typeof rawMetrics !== "object") return undefined;
  const metrics = rawMetrics as Record<string, unknown>;
  const lines = Number(metrics.lines);
  const chars = Number(metrics.chars);
  if (!Number.isFinite(lines) || !Number.isFinite(chars)) return undefined;
  return { lines: Math.max(0, Math.floor(lines)), chars: Math.max(0, Math.floor(chars)) };
}

/**
 * 归一化后端下发的 Markdown AST；非法值返回 undefined。
 */
function normalizeHistoryMarkdownAst(rawAst: unknown): UiMarkdownAst | undefined {
  if (!rawAst || typeof rawAst !== "object") return undefined;
  const ast = rawAst as Record<string, unknown>;
  const type = String(ast.type ?? "");
  if (type !== "root" && type !== "element" && type !== "text") return undefined;
  return rawAst as UiMarkdownAst;
}

/**
 * 归一化后端下发的 system 工具调用摘要；非法值返回 undefined。
 */
function normalizeHistorySystemToolCallSummary(rawSummary: unknown): SystemToolCallSummary | undefined {
  if (!rawSummary || typeof rawSummary !== "object") return undefined;
  const summary = rawSummary as Record<string, unknown>;
  if (!Array.isArray(summary.stages) || !Array.isArray(summary.statusLines)) return undefined;
  return rawSummary as SystemToolCallSummary;
}

/**
 * 将 API item 转换为 ChatItem。
 */
function toChatItem(rawItem: unknown): ChatItem | null {
  const item = (rawItem ?? {}) as Partial<HistoryApiMessageItem>;
  const id = String(item.id ?? "").trim();
  if (!id) return null;

  const ts = Number(item.ts);
  const normalizedTs = Number.isFinite(ts) ? Math.max(0, Math.floor(ts)) : Date.now();

  const isApprovalAudit = id.startsWith("v2:uia-");
  // UIA 的 required 记录会与“待响应 pending 卡片”产生视觉重复；保留 resolved（带勾选）即可。
  if (isApprovalAudit && id.startsWith("v2:uia-required-")) return null;

  const normalizedDiffData = normalizeHistoryDiffData(item.diff);
  const normalizedRender = String(item.render ?? "").trim().toLowerCase();
  const isFileChangeMessage = id.startsWith("v2:fc-");
  const shouldRenderDiff = Boolean(normalizedDiffData) && (normalizedRender === "diff" || isFileChangeMessage);
  const shouldRenderTerminal = normalizedRender === "terminal";
  const shouldRenderApproval = normalizedRender === "approval" || isApprovalAudit;

  const normalizedMetrics = normalizeHistoryTextMetrics(item.metrics);
  const normalizedMarkdownAst = normalizeHistoryMarkdownAst(item.markdownAst);
  const normalizedSystemToolCallSummary = normalizeHistorySystemToolCallSummary(item.systemToolCallSummary);
  const normalizedPlainText = typeof item.plainText === "string" ? item.plainText : undefined;

  const chatItem: ChatItem = {
    id,
    role: normalizeChatRole(item.role),
    text: String(item.text ?? ""),
    ts: normalizedTs,
    streaming: Boolean(item.streaming),
  };

  if (normalizedPlainText !== undefined) chatItem.plainText = normalizedPlainText;
  if (normalizedMetrics) chatItem.metrics = normalizedMetrics;
  if (normalizedMarkdownAst) chatItem.markdownAst = normalizedMarkdownAst;
  if (normalizedSystemToolCallSummary) chatItem.systemToolCallSummary = normalizedSystemToolCallSummary;

  if (shouldRenderDiff) {
    chatItem.render = "diff";
    chatItem.diff = normalizedDiffData ?? undefined;
    return chatItem;
  }

  if (shouldRenderTerminal) {
    chatItem.render = "terminal";
    return chatItem;
  }

  if (shouldRenderApproval) {
    chatItem.render = "approval";
    return chatItem;
  }

  return chatItem;
}

/**
 * 拉取指定线程的数据库历史消息。
 */
export async function fetchThreadHistoryMessages(
  threadId: string,
  opts?: FetchHistoryMessagesOptions,
): Promise<ChatItem[]> {
  const normalizedThreadId = String(threadId ?? "").trim();
  if (!normalizedThreadId) return [];

  const limit = Number.isFinite(opts?.limit)
    ? Math.min(HISTORY_API_PAGE_LIMIT_MAX, Math.max(1, Math.floor(Number(opts?.limit))))
    : HISTORY_API_PAGE_LIMIT_DEFAULT;
  const beforeTs = Number.isFinite(opts?.beforeTs) ? Math.max(0, Math.floor(Number(opts?.beforeTs))) : null;
  const query = beforeTs === null ? `limit=${limit}` : `limit=${limit}&beforeTs=${beforeTs}`;
  const response = await fetchSameOriginWithAuth(`/api/history/threads/${encodeURIComponent(normalizedThreadId)}/messages?${query}`, {
    cache: "no-store",
    signal: opts?.signal,
  });
  const body = (await response.json().catch(() => ({}))) as HistoryApiResponse;
  if (!response.ok || body?.ok !== true || !Array.isArray(body?.items)) {
    throw new Error(String(body?.details ?? body?.error ?? `HTTP ${response.status}`));
  }

  const chatItems: ChatItem[] = [];
  for (const rawItem of body.items) {
    const chatItem = toChatItem(rawItem);
    if (!chatItem) continue;
    chatItems.push(chatItem);
  }
  return chatItems;
}

/**
 * 分页拉取指定线程历史消息，按时间升序返回聚合结果。
 */
export async function fetchAllThreadHistoryMessages(
  threadId: string,
  opts?: { pageSize?: number; pageLimit?: number; maxItems?: number; signal?: AbortSignal },
): Promise<ChatItem[]> {
  const normalizedThreadId = String(threadId ?? "").trim();
  if (!normalizedThreadId) return [];

  const normalizedPageSize = normalizeHistoryPageSize(opts?.pageSize, opts?.pageLimit);
  const normalizedMaxItems = normalizeHistoryMaxItems(opts?.maxItems);
  // 透传 AbortSignal：用于切换线程/卸载时中断分页拉取。
  const abortSignal = opts?.signal;

  const chatItemByDedupKey = new Map<string, ChatItem>();
  let beforeTs: number | null = null;

  while (chatItemByDedupKey.size < normalizedMaxItems) {
    const remaining = normalizedMaxItems - chatItemByDedupKey.size;
    const currentLimit = Math.min(normalizedPageSize, remaining);
    const pageItems = await fetchThreadHistoryMessages(normalizedThreadId, { limit: currentLimit, beforeTs, signal: abortSignal });
    if (!pageItems.length) break;

    for (const pageItem of pageItems) {
      const dedupKey = resolveChatItemDedupKey(pageItem.id);
      if (!dedupKey) continue;
      if (chatItemByDedupKey.has(dedupKey)) continue;
      chatItemByDedupKey.set(dedupKey, pageItem);
    }

    if (pageItems.length < currentLimit) break;

    const nextBeforeTs = resolveNextBeforeTs(pageItems, beforeTs);
    if (nextBeforeTs === null) break;
    beforeTs = nextBeforeTs;
  }

  if (!chatItemByDedupKey.size) return [];
  return Array.from(chatItemByDedupKey.values()).sort((leftItem, rightItem) => leftItem.ts - rightItem.ts);
}
