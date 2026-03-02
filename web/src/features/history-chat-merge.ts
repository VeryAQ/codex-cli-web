import type { ChatItem } from "../types/app";
import { resolveChatItemDedupKey } from "./chat-item-dedup";

/**
 * 历史合并输入参数。
 */
export type MergeHistoryChatItemsInput = {
  localItems: ChatItem[];
  historyItems: ChatItem[];
};

/**
 * 合并本地实时消息与数据库历史消息：
 * - 先保留本地项；
 * - 再用 history 同 id 覆盖（通常会把 streaming 替换为 done）；
 * - 最后按时间升序输出。
 */
export function mergeHistoryChatItems(input: MergeHistoryChatItemsInput): ChatItem[] {
  const chatItemById = new Map<string, ChatItem>();

  for (const localItem of input.localItems) {
    const dedupKey = resolveChatItemDedupKey(localItem.id);
    if (!dedupKey) continue;
    chatItemById.set(dedupKey, localItem);
  }

  for (const historyItem of input.historyItems) {
    const dedupKey = resolveChatItemDedupKey(historyItem.id);
    if (!dedupKey) continue;
    const existingItem = chatItemById.get(dedupKey);
    chatItemById.set(dedupKey, existingItem ? { ...existingItem, ...historyItem } : historyItem);
  }

  return Array.from(chatItemById.values()).sort((leftItem, rightItem) => leftItem.ts - rightItem.ts);
}
