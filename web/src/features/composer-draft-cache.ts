export const COMPOSER_DRAFT_BY_THREAD_STORAGE_KEY = "composerDraftByThread";
export const COMPOSER_DRAFT_NO_THREAD_KEY = "__no_thread__";

export function composerDraftKeyForThreadId(threadId: string | null): string {
  const normalizedThreadId = String(threadId ?? "").trim();
  return normalizedThreadId || COMPOSER_DRAFT_NO_THREAD_KEY;
}

export function readComposerDraftByThread(): Record<string, string> {
  const raw = localStorage.getItem(COMPOSER_DRAFT_BY_THREAD_STORAGE_KEY);
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const out: Record<string, string> = {};
    for (const [rawKey, rawValue] of Object.entries(parsed as Record<string, unknown>)) {
      const key = String(rawKey ?? "").trim();
      const value = typeof rawValue === "string" ? rawValue : "";
      if (!key) continue;
      if (!value) continue;
      out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}
