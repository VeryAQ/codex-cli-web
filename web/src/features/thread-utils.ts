import type { ChatItem, Thread, ThreadSummary } from "../types/app";
import { redactAttachmentPathsForDisplay } from "./attachment-path-redaction";

const DEFAULT_THREAD_TITLE_MAX_CHARS = 120;

/**
 * Normalize a thread summary for UI usage.
 */
function normalizeThreadSummary(thread: ThreadSummary): ThreadSummary {
  return {
    ...thread,
    preview: redactAttachmentPathsForDisplay(String(thread.preview ?? "")),
  };
}

export function normalizeThreadSummaries(threads: ThreadSummary[]): ThreadSummary[] {
  return threads.map((thread) => normalizeThreadSummary(thread));
}

export function upsertThread(prev: ThreadSummary[], thread: Thread): ThreadSummary[] {
  const next: ThreadSummary = {
    id: String(thread.id),
    preview: redactAttachmentPathsForDisplay(String(thread.preview ?? "")),
    createdAt: Number(thread.createdAt ?? 0),
    updatedAt: Number(thread.updatedAt ?? 0),
    cwd: String(thread.cwd ?? ""),
    modelProvider: String(thread.modelProvider ?? ""),
  };

  const idx = prev.findIndex((t) => t.id === next.id);
  if (idx === -1) return [next, ...prev];

  const copy = prev.slice();
  copy[idx] = next;
  return copy;
}

export function titleFromFirstUserMessage(items: ChatItem[]): string | null {
  for (const item of items) {
    if (item.role !== "user") continue;
    return titleFromText(item.text);
  }
  return null;
}

function titleFromText(text: string): string | null {
  if (!text) return null;
  const firstLine = text.split(/\r?\n/)[0]?.trim() || "";
  if (!firstLine) return null;

  // For a thread title, treat "first sentence" as: first line, cut at sentence-ending punctuation if present.
  const normalized = firstLine.replace(/\s+/g, " ").trim();
  const m = /[。！？.!?]/.exec(normalized);
  const sentence = m ? normalized.slice(0, m.index + 1) : normalized;
  return truncateTitle(sentence, DEFAULT_THREAD_TITLE_MAX_CHARS);
}

function truncateTitle(text: string, maxChars: number): string {
  const t = text.trim();
  if (t.length <= maxChars) return t;
  return `${t.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}
