import type { ChatItem, MessageDeliveryStatus } from "../types/app";
import { redactAttachmentPathsForDisplay } from "./attachment-path-redaction";

export const LOCAL_USER_MESSAGE_ID_PREFIX = "local-user:";

export function isLocalUserMessageId(messageId: string): boolean {
  return messageId.startsWith(LOCAL_USER_MESSAGE_ID_PREFIX);
}

export function buildOptimisticUserMessage(input: {
  threadId: string;
  text: string;
  clientMessageId: string;
  ts: number;
}): ChatItem {
  // Compose a deterministic local id so parser can later upgrade it to server id.
  const localId = `${LOCAL_USER_MESSAGE_ID_PREFIX}${input.threadId}:${input.clientMessageId}`;
  // 仅脱敏展示文本，不改变真正发给后端的原始消息内容。
  const displayText = redactAttachmentPathsForDisplay(input.text);
  return {
    id: localId,
    ts: input.ts,
    role: "user",
    text: displayText,
    clientMessageId: input.clientMessageId,
    deliveryStatus: "pending",
  };
}

export function appendOptimisticUserMessageToThread(input: {
  prev: Record<string, ChatItem[]>;
  threadId: string;
  message: ChatItem;
}): Record<string, ChatItem[]> {
  const existing = input.prev[input.threadId] ?? [];
  // Avoid duplicate insertion when the same submit action is retried locally.
  if (existing.some((chatItem) => chatItem.clientMessageId === input.message.clientMessageId)) return input.prev;
  return {
    ...input.prev,
    [input.threadId]: [...existing, input.message],
  };
}

export function patchUserMessageDeliveryStatusByClientMessageId(input: {
  prev: Record<string, ChatItem[]>;
  clientMessageId: string;
  nextStatus: MessageDeliveryStatus;
  failureReason?: string | null;
}): Record<string, ChatItem[]> {
  let nextByThread: Record<string, ChatItem[]> | null = null;
  // 仅 failed 状态保留失败原因，sent/pending 时清空该字段。
  const normalizedFailureReason = input.nextStatus === "failed" ? String(input.failureReason ?? "").trim() : "";
  const nextDeliveryError = normalizedFailureReason ? normalizedFailureReason : undefined;

  for (const [threadId, items] of Object.entries(input.prev)) {
    let changedInThread = false;
    const patched = items.map((chatItem) => {
      if (chatItem.clientMessageId !== input.clientMessageId) return chatItem;
      if (chatItem.deliveryStatus === input.nextStatus && chatItem.deliveryError === nextDeliveryError) return chatItem;
      changedInThread = true;
      return {
        ...chatItem,
        deliveryStatus: input.nextStatus,
        deliveryError: input.nextStatus === "failed" ? nextDeliveryError : undefined,
      };
    });

    if (!changedInThread) continue;
    if (!nextByThread) nextByThread = { ...input.prev };
    nextByThread[threadId] = patched;
  }

  return nextByThread ?? input.prev;
}
