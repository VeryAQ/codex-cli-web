import { isLocalUserMessageId } from "./local-message-status";
import { resolveChatItemDedupKey } from "./chat-item-dedup";
import type { ChatItem, ChatOp, TextMetrics } from "../types/app";

/**
 * 统计纯文本行数，避免高频 split 带来的额外分配。
 */
function countLines(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) lines += 1;
  }
  return lines;
}

/**
 * 统计 delta 中的换行数量，用于增量更新 TextMetrics。
 */
function countNewlines(text: string): number {
  if (!text) return 0;
  let newlines = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) newlines += 1;
  }
  return newlines;
}

/**
 * 从完整文本构造 TextMetrics。
 */
function metricsFromText(text: string): TextMetrics {
  return { chars: text.length, lines: countLines(text) };
}

/**
 * 计算用户消息候选的升级优先级，值越大优先级越高。
 */
function resolveUserMessageUpgradePriority(chatItem: ChatItem): number {
  if (isLocalUserMessageId(chatItem.id) && chatItem.deliveryStatus === "pending") return 3;
  if (isLocalUserMessageId(chatItem.id)) return 2;
  // Back-compat: earlier versions used both `u-` and `u:` for legacy user messages.
  if (chatItem.id.startsWith("u-") || chatItem.id.startsWith("u:")) return 1;
  return 0;
}

/**
 * 将“本地乐观 user 消息”升级为“服务端稳定 id”。
 * 说明：服务端返回 userMessage started 时，会携带稳定 id；这里用 `text` 匹配进行升级。
 */
function upgradeOptimisticUserMessage(
  prev: ChatItem[],
  input: { id: string; message: string; ts: number },
): ChatItem[] | null {
  let bestIndex = -1;
  let bestPriority = 0;

  for (let i = prev.length - 1; i >= 0; i -= 1) {
    const chatItem = prev[i]!;
    if (chatItem.role !== "user") continue;
    if (chatItem.text !== input.message) continue;

    const candidatePriority = resolveUserMessageUpgradePriority(chatItem);
    if (candidatePriority <= 0) continue;
    if (candidatePriority <= bestPriority) continue;

    bestIndex = i;
    bestPriority = candidatePriority;
    // 已拿到最高优先级候选（local + pending）时可提前结束扫描。
    if (bestPriority === 3) break;
  }

  if (bestIndex === -1) return null;

  const target = prev[bestIndex]!;
  const copy = prev.slice();
  copy[bestIndex] = {
    ...target,
    id: input.id,
    ts: input.ts,
    // 升级完成后统一标记 sent，避免 pending 状态残留。
    deliveryStatus: "sent",
  };
  return copy;
}

/**
 * 构建消息去重索引：key = resolveChatItemDedupKey(id)，value = 最后一次出现的索引。
 */
function buildChatIndex(items: ChatItem[]): Map<string, number> {
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < items.length; i += 1) {
    const key = resolveChatItemDedupKey(items[i]!.id);
    if (!key) continue;
    indexByKey.set(key, i);
  }
  return indexByKey;
}

/**
 * 将 chat ops 应用到聊天列表中（前端仅做轻量合并，不再解析 Codex 原始事件）。
 */
export function applyChatOpsToChatItems(prev: ChatItem[], ops: ChatOp[]): ChatItem[] {
  if (!ops.length) return prev;

  let out = prev;
  let indexByKey = buildChatIndex(out);
  // 标记 out 是否为“可就地修改”的副本：确保永远不修改入参 prev。
  let isOwned = false;

  for (const op of ops) {
    if (op.op === "upsert") {
      const incomingItem = op.item;
      if (!incomingItem?.id) continue;

      // userMessage 优先尝试升级乐观消息（避免出现两条相同 user 消息）。
      if (incomingItem.role === "user" && incomingItem.text) {
        const upgraded = upgradeOptimisticUserMessage(out, { id: incomingItem.id, message: incomingItem.text, ts: incomingItem.ts });
        if (upgraded) {
          out = upgraded;
          indexByKey = buildChatIndex(out);
          isOwned = true;
          continue;
        }
      }

      const dedupKey = resolveChatItemDedupKey(incomingItem.id);
      const existingIndex = dedupKey ? indexByKey.get(dedupKey) : undefined;
      if (existingIndex === undefined) {
        if (!isOwned) {
          out = out.slice();
          isOwned = true;
        }
        indexByKey.set(dedupKey || incomingItem.id, out.length);
        out.push(incomingItem);
        continue;
      }

      const existing = out[existingIndex];
      if (!existing) continue;
      const merged: ChatItem = {
        ...existing,
        ...incomingItem,
        // 为避免 streaming 阶段 React key 抖动，这里默认保留既有 id（user 升级已在上方单独处理）。
        id: existing.id,
        ts: op.preserveTs ? existing.ts : incomingItem.ts,
      };
      // metrics：优先信任后端下发；缺失时用当前文本兜底一次，避免 UI 重复扫描大字符串。
      if (!merged.metrics) {
        merged.metrics = metricsFromText(merged.plainText ?? merged.text);
      }

      if (!isOwned) {
        out = out.slice();
        isOwned = true;
      }
      out[existingIndex] = merged;
      continue;
    }

    if (op.op === "text_delta") {
      const dedupKey = resolveChatItemDedupKey(op.id);
      const idx = dedupKey ? indexByKey.get(dedupKey) : undefined;
      if (idx === undefined) {
        if (!isOwned) {
          out = out.slice();
          isOwned = true;
        }
        indexByKey.set(dedupKey || op.id, out.length);
        out.push({
          id: op.id,
          ts: op.ts,
          role: op.role,
          text: op.delta,
          streaming: true,
          render: op.render,
          metrics: metricsFromText(op.delta),
        });
        continue;
      }

      const existing = out[idx];
      if (!existing) continue;
      const existingMetrics = existing.metrics ?? metricsFromText(existing.plainText ?? existing.text);
      const deltaNewlines = countNewlines(op.delta);
      const nextMetrics: TextMetrics =
        existing.text.length === 0
          ? metricsFromText(op.delta)
          : {
              chars: existingMetrics.chars + op.delta.length,
              lines: existingMetrics.lines + deltaNewlines,
            };
      const next: ChatItem = {
        ...existing,
        text: existing.text + op.delta,
        streaming: true,
        render: existing.render ?? op.render,
        metrics: nextMetrics,
      };
      if (!isOwned) {
        out = out.slice();
        isOwned = true;
      }
      out[idx] = next;
      continue;
    }

    if (op.op === "diff_output_delta") {
      const dedupKey = resolveChatItemDedupKey(op.id);
      const idx = dedupKey ? indexByKey.get(dedupKey) : undefined;
      // 与旧解析器保持一致：找不到目标 diff 卡片时忽略 delta。
      if (idx === undefined) continue;

      const existing = out[idx];
      if (!existing) continue;
      const nextDiff = existing.diff
        ? { ...existing.diff, output: `${existing.diff.output ?? ""}${op.delta}` }
        : { title: existing.text || "文件变更", changes: [], output: op.delta };
      const next: ChatItem = {
        ...existing,
        diff: nextDiff,
        streaming: true,
        render: existing.render ?? "diff",
      };
      if (!isOwned) {
        out = out.slice();
        isOwned = true;
      }
      out[idx] = next;
      continue;
    }

    if (op.op === "finalize") {
      const dedupKey = resolveChatItemDedupKey(op.id);
      const idx = dedupKey ? indexByKey.get(dedupKey) : undefined;
      if (idx === undefined) continue;

      const existing = out[idx];
      if (!existing) continue;
      const patchText = typeof op.patch?.text === "string" && op.patch.text ? op.patch.text : existing.text;
      const next: ChatItem = {
        ...existing,
        text: patchText,
        streaming: false,
        render: existing.render ?? op.patch?.render,
        diff: op.patch?.diff ?? existing.diff,
        plainText: op.patch?.plainText ?? existing.plainText,
        markdownAst: op.patch?.markdownAst ?? existing.markdownAst,
        systemToolCallSummary: op.patch?.systemToolCallSummary ?? existing.systemToolCallSummary,
        metrics: op.patch?.metrics ?? existing.metrics ?? metricsFromText((op.patch?.plainText ?? existing.plainText) ?? patchText),
      };
      if (!isOwned) {
        out = out.slice();
        isOwned = true;
      }
      out[idx] = next;
      continue;
    }

    if (op.op === "mark_all_streaming_done") {
      if (!out.some((item) => item.streaming)) continue;
      if (!isOwned) {
        out = out.slice();
        isOwned = true;
      }
      out = out.map((item) => (item.streaming ? { ...item, streaming: false } : item));
      indexByKey = buildChatIndex(out);
      continue;
    }

    if (op.op === "mark_streaming_done_by_prefix") {
      const prefix = String(op.prefix ?? "");
      if (!prefix) continue;
      let changed = false;
      const next = out.map((item) => {
        if (!item.streaming) return item;
        if (!item.id.startsWith(prefix)) return item;
        changed = true;
        return { ...item, streaming: false };
      });
      if (!changed) continue;
      out = next;
      indexByKey = buildChatIndex(out);
      isOwned = true;
      continue;
    }
  }

  return out;
}
