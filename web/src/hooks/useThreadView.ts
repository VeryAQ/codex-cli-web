import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { findLastNonSystemMessage, hasProposedPlanBlock, isDiffChatItem } from "../features/chat-item-utils";
import { buildPendingRequestRowKey } from "../features/pending-user-input";
import { resolveThreadDisplayTitle } from "../features/thread-title";
import type { ChatItem, CollaborationMode, PendingRequest, ThreadSummary } from "../types/app";

export function useThreadView(input: {
  currentThreadId: string | null;
  chatByThread: Record<string, ChatItem[]>;
  pendingByThread: Record<string, PendingRequest>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  dismissedProposedPlanByThread: Record<string, string>;
  threadNameOverrides: Record<string, string>;
  threads: ThreadSummary[];
  setShowChanges: Dispatch<SetStateAction<boolean>>;
}): {
  currentChat: ChatItem[];
  currentPending: PendingRequest | null;
  currentPendingRequestKey: string;
  currentThreadInPlan: boolean;
  currentProposedPlanMessageId: string | null;
  currentThreadTitle: string | null;
  currentDiffItems: Array<ChatItem & { diff: NonNullable<ChatItem["diff"]> }>;
} {
  const currentChat = useMemo(() => {
    const threadKey = input.currentThreadId ?? "__global__";
    return input.chatByThread[threadKey] ?? [];
  }, [input.currentThreadId, input.chatByThread]);

  const currentPending = useMemo(() => {
    const globalPending = input.pendingByThread["__global__"] ?? null;
    if (!input.currentThreadId) return globalPending;
    return input.pendingByThread[input.currentThreadId] ?? globalPending;
  }, [input.currentThreadId, input.pendingByThread]);

  const currentPendingRequestKey = useMemo(() => {
    if (!currentPending) return "";
    return buildPendingRequestRowKey({
      threadId: currentPending.threadId,
      requestId: currentPending.requestId,
      method: currentPending.method,
    });
  }, [currentPending]);

  const currentThreadInPlan = Boolean(
    input.currentThreadId && input.threadCollaborationOverrides[input.currentThreadId]?.mode === "plan",
  );
  const currentProposedPlanMessageId = useMemo(() => {
    if (!input.currentThreadId || !currentThreadInPlan) return null;
    if (currentPending) return null;

    // Prefer app-server v2 plan items (Codex strips `<proposed_plan>` blocks from agent messages in Plan mode).
    for (let i = currentChat.length - 1; i >= 0; i -= 1) {
      const m = currentChat[i]!;
      if (m.role !== "assistant") continue;
      if (m.streaming) continue;
      if (!m.id.startsWith("v2:plan-")) continue;
      if (input.dismissedProposedPlanByThread[input.currentThreadId] === m.id) return null;
      return m.id;
    }

    // Back-compat: older builds surfaced the `<proposed_plan>` block inside the assistant message.
    const last = findLastNonSystemMessage(currentChat);
    if (!last || last.role !== "assistant" || last.streaming) return null;
    if (!hasProposedPlanBlock(last.text)) return null;
    if (input.dismissedProposedPlanByThread[input.currentThreadId] === last.id) return null;
    return last.id;
  }, [currentChat, currentPending, currentThreadInPlan, input.currentThreadId, input.dismissedProposedPlanByThread]);

  const currentThreadTitle = useMemo(() => {
    if (!input.currentThreadId) return null;
    // 主区标题与侧栏标题统一走同一规则，避免显示不一致。
    const activeThreadSummary = input.threads.find((thread) => thread.id === input.currentThreadId);
    return resolveThreadDisplayTitle({
      threadId: input.currentThreadId,
      preview: activeThreadSummary?.preview ?? "",
      chatItems: currentChat,
      threadNameOverrides: input.threadNameOverrides,
    });
  }, [currentChat, input.currentThreadId, input.threadNameOverrides, input.threads]);

  const currentDiffItems = useMemo(() => currentChat.filter(isDiffChatItem), [currentChat]);

  useEffect(() => {
    input.setShowChanges(false);
  }, [input.currentThreadId, input.setShowChanges]);

  useEffect(() => {
    if (currentPending) input.setShowChanges(false);
  }, [currentPending, input.setShowChanges]);

  useEffect(() => {
    if (!input.currentThreadId) {
      document.title = "codex-cli-web";
      return;
    }
    document.title = currentThreadTitle || `Thread: ${input.currentThreadId}`;
  }, [currentThreadTitle, input.currentThreadId]);

  return {
    currentChat,
    currentPending,
    currentPendingRequestKey,
    currentThreadInPlan,
    currentProposedPlanMessageId,
    currentThreadTitle,
    currentDiffItems,
  };
}
