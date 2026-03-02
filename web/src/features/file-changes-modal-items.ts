import type { ChatItem, DiffData, FileChange } from "../types/app";
import { resolveChatItemDedupKey } from "./chat-item-dedup";

/**
 * 文件变更弹窗中“可渲染的 diff 消息”类型（保证带 diff 字段）。
 */
export type FileChangesChatItem = ChatItem & { diff: DiffData };

/**
 * 判断消息 id 是否为 v2 样式（通常可用于 `/api/history/.../diff` 点查）。
 */
function isV2MessageId(messageId: string): boolean {
  return String(messageId ?? "").trim().startsWith("v2:");
}

/**
 * 在两个“同一条消息”的不同 id 表达里选一个更适合后续点查的 id。
 *
 * 规则：
 * - 只要存在 v2 id，优先使用 v2 id；
 * - 否则保持原样（多为 legacy `<turnId>:<itemId>`）。
 */
function preferMessageId(leftId: string, rightId: string): string {
  const normalizedLeftId = String(leftId ?? "").trim();
  const normalizedRightId = String(rightId ?? "").trim();
  if (isV2MessageId(normalizedLeftId)) return normalizedLeftId;
  if (isV2MessageId(normalizedRightId)) return normalizedRightId;
  return normalizedLeftId || normalizedRightId;
}

/**
 * 合并两份文件变更列表，避免在“实时流较短”时导致文件列表回退变少。
 *
 * 合并规则：
 * - key = `${path}\n${kind}`；
 * - 优先保留 diff 正文更“丰富”的条目（非空/更长）。
 */
function mergeFileChanges(leftChanges: FileChange[], rightChanges: FileChange[]): FileChange[] {
  // merged：按出现顺序构建的合并列表（优先保留 left 的顺序）。
  const merged: FileChange[] = [];
  // indexByKey：记录 key 在 merged 中的位置，便于替换/跳过。
  const indexByKey = new Map<string, number>();

  /**
   * 将 change 写入合并列表（必要时替换）。
   */
  const upsert = (change: FileChange) => {
    const normalizedPath = String(change.path ?? "").trim();
    if (!normalizedPath) return;
    const normalizedKind = String(change.kind ?? "").trim();
    const key = `${normalizedPath}\n${normalizedKind}`;

    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(change);
      return;
    }

    const prev = merged[existingIndex]!;
    const prevDiff = String(prev.diff ?? "");
    const nextDiff = String(change.diff ?? "");
    // 有正文 vs 无正文：优先保留有正文。
    if (!prevDiff.trim() && nextDiff.trim()) {
      merged[existingIndex] = change;
      return;
    }
    // 两者都有正文：优先保留更长的（通常信息更完整）。
    if (prevDiff.trim() && nextDiff.trim() && nextDiff.length > prevDiff.length) {
      merged[existingIndex] = change;
    }
  };

  for (const change of leftChanges) upsert(change);
  for (const change of rightChanges) upsert(change);
  return merged;
}

/**
 * 合并两份 diff 数据（同一条消息的不同来源快照）。
 */
function mergeDiffData(leftDiff: DiffData, rightDiff: DiffData): DiffData {
  // mergedChanges：以“文件列表不变少”为目标做 union 合并。
  const mergedChanges = mergeFileChanges(leftDiff.changes ?? [], rightDiff.changes ?? []);
  const leftOutput = typeof leftDiff.output === "string" ? leftDiff.output : "";
  const rightOutput = typeof rightDiff.output === "string" ? rightDiff.output : "";
  // mergedOutput：优先保留非空输出；若两者都非空，保留更长的。
  const mergedOutput =
    !leftOutput.trim() && rightOutput.trim()
      ? rightOutput
      : leftOutput.trim() && rightOutput.trim() && rightOutput.length > leftOutput.length
        ? rightOutput
        : leftOutput;

  return {
    title: String(rightDiff.title ?? "").trim() || String(leftDiff.title ?? "").trim(),
    changes: mergedChanges,
    output: mergedOutput.trim() ? mergedOutput : undefined,
  };
}

/**
 * 合并“API 首次拉取的基线列表”与“WS 流实时追加的列表”。
 *
 * 目标：
 * - API 负责提供历史窗口（更早的变更）；
 * - WS 流负责提供弹窗打开期间的最新变更；
 * - 通过 dedupKey 去重，避免历史回放与实时流重复显示；
 * - 返回结果按时间倒序（最新在前）。
 */
export function mergeFileChangesModalItems(input: {
  apiItems: FileChangesChatItem[] | null;
  streamingItems: FileChangesChatItem[];
}): FileChangesChatItem[] {
  // byDedupKey：弹窗渲染的最终去重集合。
  const byDedupKey = new Map<string, FileChangesChatItem>();

  /**
   * 写入/更新去重集合。
   */
  const upsert = (item: FileChangesChatItem) => {
    const key = resolveChatItemDedupKey(item.id);
    if (!key) return;
    const prev = byDedupKey.get(key);
    if (!prev) {
      byDedupKey.set(key, item);
      return;
    }

    // mergedId：优先使用 v2 id，确保后续能点查 `/diff` 详情。
    const mergedId = preferMessageId(prev.id, item.id);
    // mergedTs：取更大的时间戳，确保排序稳定偏向“最新快照”。
    const mergedTs = Math.max(prev.ts, item.ts);
    // mergedStreaming：只要任意来源是完成态，就视为完成态（避免长时间显示“进行中”）。
    const mergedStreaming = Boolean(prev.streaming) && Boolean(item.streaming);
    // mergedDiff：合并文件列表，避免实时流短列表覆盖 API 全列表导致“变少”。
    const mergedDiff = mergeDiffData(prev.diff, item.diff);

    byDedupKey.set(key, {
      ...prev,
      ...item,
      id: mergedId,
      ts: mergedTs,
      streaming: mergedStreaming,
      render: "diff",
      diff: mergedDiff,
    });
  };

  if (input.apiItems) {
    for (const item of input.apiItems) upsert(item);
  }
  for (const item of input.streamingItems) upsert(item);

  return Array.from(byDedupKey.values()).sort((leftItem, rightItem) => rightItem.ts - leftItem.ts);
}
