import { fetchSameOriginWithAuth } from "./fetch-with-auth";

export type CwdSuggestResponse =
  | { ok: true; suggestions: string[] }
  | { ok: false; error: string };

// 将服务端返回的错误码映射成更友好的中文提示，避免把后端细节直接暴露在 UI 上。
export function getCwdSuggestErrorMessage(error: string): string {
  if (error === "unauthorized") return "需要登录后才能查询路径。";
  if (error === "path_not_allowed") return "该路径不在允许范围内。";
  if (error === "invalid_query") return "路径不合法。";
  if (error === "request_failed") return "请求失败，请稍后重试。";
  return "请求失败，请稍后重试。";
}

// 调用 `/api/cwd/suggest` 获取“服务器目录前缀匹配(右模糊)”建议。
export async function fetchCwdSuggestions(opts: {
  query: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<{ suggestions: string[]; error: string | null }> {
  const q = opts.query.trim();
  if (!q) return { suggestions: [], error: null };

  const url = new URL("/api/cwd/suggest", window.location.origin);
  url.searchParams.set("q", q);
  if (typeof opts.limit === "number" && Number.isFinite(opts.limit)) url.searchParams.set("limit", String(Math.floor(opts.limit)));

  try {
    const res = await fetchSameOriginWithAuth(url.toString(), { signal: opts.signal });
    const data = (await res.json().catch(() => null)) as unknown;
    const parsed = data && typeof data === "object" ? (data as any) : null;

    if (!res.ok) {
      const error = typeof parsed?.error === "string" ? String(parsed.error) : "request_failed";
      return { suggestions: [], error };
    }

    if (!parsed || parsed.ok !== true) {
      const error = typeof parsed?.error === "string" ? String(parsed.error) : "request_failed";
      return { suggestions: [], error };
    }

    const suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions.map((v: unknown) => String(v)).filter(Boolean) : [];
    return { suggestions, error: null };
  } catch (err) {
    if ((err as any)?.name === "AbortError") return { suggestions: [], error: null };
    return { suggestions: [], error: "request_failed" };
  }
}
