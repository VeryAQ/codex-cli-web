import type { ChatItem, DiffData } from "../types/app";

export function isDiffChatItem(item: ChatItem): item is ChatItem & { diff: DiffData } {
  return item.render === "diff" && Boolean(item.diff && Array.isArray(item.diff.changes) && item.diff.changes.length);
}

export function hasProposedPlanBlock(text: string): boolean {
  const s = String(text ?? "");
  return s.includes("<proposed_plan>") && s.includes("</proposed_plan>");
}

export function findLastNonSystemMessage(items: ChatItem[]): ChatItem | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const m = items[i]!;
    if (m.role === "system") continue;
    if (typeof m.text !== "string") continue;
    if (!m.text.trim()) continue;
    return m;
  }
  return null;
}

