import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatItem } from "../types/app";

type UseMessageLifecycleInput = {
  items: ChatItem[];
  onItemCompleted?: (item: ChatItem) => void;
};

export type MessageLifecycleSnapshot = {
  completedMessageIds: ReadonlySet<string>;
  lastCompletedMessageId: string | null;
  isMessageCompleted: (messageId: string) => boolean;
};

function areSetContentsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

/**
 * 统一管理消息生命周期：仅在 streaming -> 非 streaming 时视为“完成”。
 */
export function useMessageLifecycle(input: UseMessageLifecycleInput): MessageLifecycleSnapshot {
  const previousStreamingByIdRef = useRef<Map<string, boolean>>(new Map());
  const completedMessageIdsRef = useRef<Set<string>>(new Set());
  const [completedVersion, setCompletedVersion] = useState(0);
  const [lastCompletedMessageId, setLastCompletedMessageId] = useState<string | null>(null);

  useEffect(() => {
    const nextStreamingById = new Map<string, boolean>();
    const previousStreamingById = previousStreamingByIdRef.current;
    const nextCompletedMessageIds = new Set(completedMessageIdsRef.current);
    const completedMessages: ChatItem[] = [];

    for (const item of input.items) {
      const isStreaming = Boolean(item.streaming);
      const previousStreaming = previousStreamingById.get(item.id);
      nextStreamingById.set(item.id, isStreaming);

      // 仅在“运行中 -> 完成”时触发生命周期完成。
      if (previousStreaming === true && !isStreaming) {
        nextCompletedMessageIds.add(item.id);
        completedMessages.push(item);
      }
    }

    // 只保留当前仍在列表中的消息，防止线程切换后残留历史 id。
    const visibleMessageIds = new Set(input.items.map((item) => item.id));
    for (const completedMessageId of Array.from(nextCompletedMessageIds)) {
      if (!visibleMessageIds.has(completedMessageId)) nextCompletedMessageIds.delete(completedMessageId);
    }

    const completionChanged = !areSetContentsEqual(nextCompletedMessageIds, completedMessageIdsRef.current);
    const completedThisTick = completedMessages.length > 0;

    previousStreamingByIdRef.current = nextStreamingById;
    if (!completionChanged && !completedThisTick) return;

    completedMessageIdsRef.current = nextCompletedMessageIds;
    if (completedMessages.length) {
      for (const completedMessage of completedMessages) {
        input.onItemCompleted?.(completedMessage);
      }
      const latestCompletedMessage = completedMessages[completedMessages.length - 1] ?? null;
      setLastCompletedMessageId(latestCompletedMessage ? latestCompletedMessage.id : null);
    } else {
      setLastCompletedMessageId((previousMessageId) => (previousMessageId && nextCompletedMessageIds.has(previousMessageId) ? previousMessageId : null));
    }
    setCompletedVersion((version) => version + 1);
  }, [input.items, input.onItemCompleted]);

  const completedMessageIds = useMemo<ReadonlySet<string>>(() => {
    return new Set(completedMessageIdsRef.current);
  }, [completedVersion]);

  const isMessageCompleted = (messageId: string): boolean => {
    return completedMessageIds.has(messageId);
  };

  return {
    completedMessageIds,
    lastCompletedMessageId,
    isMessageCompleted,
  };
}
