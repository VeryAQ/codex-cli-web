export type ChatFollowRole = "user" | "assistant" | "system" | "reasoning";

export function shouldCountAsUnread(role: ChatFollowRole): boolean {
  // Only count conversational turns as unread.
  return role === "user" || role === "assistant";
}

export function formatUnreadCount(n: number): string {
  if (n <= 0) return "";
  if (n >= 100) return "99+";
  return String(n);
}

type MessageCommitInput = {
  previousLastMessageId: string | null;
  nextLastMessageId: string | null;
  nextLastMessageRole: ChatFollowRole | null;
};

type ReceiveCompleteInput = MessageCommitInput & {
  nextLastMessageStreaming: boolean;
};

type StreamingFollowInput = {
  hasStreamingMessage: boolean;
  streamingTailKey: string;
};

type FoldFollowInput = {
  nextFoldState: "expanded" | "collapsed";
};

type LifecycleCompleteInput = {
  lastCompletedMessageId: string | null;
};

function isNewLastMessage(input: { previousLastMessageId: string | null; nextLastMessageId: string | null }): boolean {
  if (!input.nextLastMessageId) return false;
  return input.previousLastMessageId !== input.nextLastMessageId;
}

/**
 * 用户发送完成后（最后一条变为新的 user 消息）是否需要贴底。
 */
export function shouldStickToBottomOnSentMessageCommitted(input: MessageCommitInput): boolean {
  if (!isNewLastMessage(input)) return false;
  return input.nextLastMessageRole === "user";
}

/**
 * 接收到完成态消息后（最后一条变更为非 user 且非 streaming）是否需要贴底。
 */
export function shouldStickToBottomOnReceivedMessageCompleted(input: ReceiveCompleteInput): boolean {
  if (!isNewLastMessage(input)) return false;
  if (!input.nextLastMessageRole) return false;
  if (input.nextLastMessageRole === "user") return false;
  return !input.nextLastMessageStreaming;
}

/**
 * 流式增量期间（包含有效 streaming tail key）是否需要持续贴地。
 */
export function shouldStickToBottomOnStreamingUpdate(input: StreamingFollowInput): boolean {
  if (!input.hasStreamingMessage) return false;
  return Boolean(input.streamingTailKey.trim());
}

/**
 * 折叠动作后（收起）是否需要贴地。
 */
export function shouldStickToBottomOnFold(input: FoldFollowInput): boolean {
  return input.nextFoldState === "collapsed";
}

/**
 * 生命周期完成事件触发时是否需要贴地。
 */
export function shouldStickToBottomOnLifecycleCompleted(input: LifecycleCompleteInput): boolean {
  return Boolean(input.lastCompletedMessageId);
}
