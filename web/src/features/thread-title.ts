import { titleFromFirstUserMessage } from "./thread-utils";
import type { ChatItem, ThreadSummary } from "../types/app";

type ResolveThreadDisplayTitleInput = {
  threadId: string;
  preview: string;
  chatItems: ChatItem[];
  threadNameOverrides: Record<string, string>;
};

type BuildDerivedThreadTitlesInput = {
  threads: ThreadSummary[];
  chatByThread: Record<string, ChatItem[]>;
  threadNameOverrides: Record<string, string>;
};

/**
 * 规范化候选标题：统一 trim，空字符串按无效处理。
 */
function normalizeTitleCandidate(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

/**
 * 统一解析线程展示标题，确保主区与侧栏使用同一优先级规则。
 * 优先级：本地重命名 > 首条 user 消息 > 后端 preview > threadId。
 */
export function resolveThreadDisplayTitle(input: ResolveThreadDisplayTitleInput): string {
  // 本地重命名是用户显式操作，优先级最高。
  const overriddenTitle = normalizeTitleCandidate(input.threadNameOverrides[input.threadId]);
  if (overriddenTitle) return overriddenTitle;

  // 首条 user 消息可在首次打开时提供更稳定且即时的标题。
  const firstUserMessageTitle = titleFromFirstUserMessage(input.chatItems);
  const normalizedUserMessageTitle = normalizeTitleCandidate(firstUserMessageTitle);
  if (normalizedUserMessageTitle) return normalizedUserMessageTitle;

  // 兜底使用服务端 preview，最后再回退到 threadId。
  const normalizedPreviewTitle = normalizeTitleCandidate(input.preview);
  if (normalizedPreviewTitle) return normalizedPreviewTitle;
  return input.threadId;
}

/**
 * 为侧栏构建 threadId -> 展示标题映射，避免每个卡片重复计算。
 */
export function buildDerivedThreadTitles(input: BuildDerivedThreadTitlesInput): Record<string, string> {
  // 统一缓存每个线程的展示标题，供侧栏直接读取。
  const titlesByThreadId: Record<string, string> = {};
  for (const thread of input.threads) {
    // 每个线程的聊天记录可能尚未加载，统一回退为空数组。
    const chatItems = input.chatByThread[thread.id] ?? [];
    titlesByThreadId[thread.id] = resolveThreadDisplayTitle({
      threadId: thread.id,
      preview: thread.preview,
      chatItems,
      threadNameOverrides: input.threadNameOverrides,
    });
  }
  return titlesByThreadId;
}
