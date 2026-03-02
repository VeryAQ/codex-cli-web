import { emitAuthExpired } from "./auth-expired";

/**
 * 无浏览器环境（如 Node 测试）时，URL 解析使用的兜底基址。
 */
const URL_PARSE_BASE_FALLBACK = "http://localhost/";

/**
 * 尽力从 fetch 的 input 提取 URL 字符串（用于打点/过滤）。
 */
function describeRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  const requestUrl = (input as any)?.url;
  return typeof requestUrl === "string" ? requestUrl : "";
}

/**
 * 兼容浏览器与测试环境的 URL 解析基址。
 */
function getUrlParseBase(): string {
  if (typeof window !== "undefined" && typeof window.location?.href === "string" && window.location.href.trim()) {
    return window.location.href;
  }
  return URL_PARSE_BASE_FALLBACK;
}

/**
 * 判断该 URL 是否属于“鉴权相关接口”（这些接口的 401 可能是预期行为，例如首次打开页面未登录）。
 */
function isAuthApiUrl(rawUrl: string): boolean {
  const normalizedRawUrl = String(rawUrl ?? "").trim();
  if (!normalizedRawUrl) return false;
  try {
    const url = new URL(normalizedRawUrl, getUrlParseBase());
    return url.pathname.startsWith("/api/auth/");
  } catch {
    // 兼容畸形 URL：退化为前缀判断（仍然只对相对路径可靠）。
    return normalizedRawUrl.startsWith("/api/auth/");
  }
}

/**
 * 判断 HTTP 状态码是否表示“会话已失效，需要重新登录”。
 */
export function isAuthExpiredStatus(status: number): boolean {
  return status === 401 || status === 304;
}

/**
 * 判断当前响应是否应触发“登录失效”事件。
 */
export function shouldEmitAuthExpired(input: { status: number; rawUrl: string }): boolean {
  if (!isAuthExpiredStatus(input.status)) return false;
  return !isAuthApiUrl(input.rawUrl);
}

/**
 * 同源请求封装：
 * - 统一注入 `credentials: "same-origin"`；
 * - 对需要鉴权的接口，在遇到登录失效状态码（401/304）时触发“登录失效”事件，让 App 切回登录页。
 */
export async function fetchSameOriginWithAuth(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, { credentials: "same-origin", ...(init ?? {}) });

  const url = describeRequestUrl(input);
  if (shouldEmitAuthExpired({ status: response.status, rawUrl: url })) {
    emitAuthExpired({ url });
  }

  return response;
}
