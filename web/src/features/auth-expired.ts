/**
 * 统一的“登录失效/未授权”事件：
 * - 由 HTTP API 层在遇到 401 时触发（避免每个调用点都手动 setAuth）。
 * - 由 App 监听并切回登录页（并清理本地会话状态）。
 */

/**
 * 浏览器全局事件名：用于在模块间传递“需要重新登录”的信号。
 */
export const CODEX_AUTH_EXPIRED_EVENT = "codex:auth-expired";

/**
 * 事件 detail：尽量保持最小字段集合，避免把后端细节直接暴露到 UI。
 */
export type AuthExpiredEventDetail = {
  /**
   * 触发 401 的请求 URL（可为空）。
   */
  url?: string;
  /**
   * 可选的调试信息（UI 可忽略）。
   */
  reason?: string;
};

/**
 * 触发“需要重新登录”事件。
 */
export function emitAuthExpired(detail: AuthExpiredEventDetail = {}): void {
  window.dispatchEvent(new CustomEvent<AuthExpiredEventDetail>(CODEX_AUTH_EXPIRED_EVENT, { detail }));
}

/**
 * 监听“需要重新登录”事件，返回取消监听的 dispose 函数。
 */
export function onAuthExpired(handler: (detail: AuthExpiredEventDetail) => void): () => void {
  const listener = (event: Event) => {
    const custom = event as CustomEvent<AuthExpiredEventDetail>;
    handler(custom.detail ?? {});
  };
  window.addEventListener(CODEX_AUTH_EXPIRED_EVENT, listener);
  return () => window.removeEventListener(CODEX_AUTH_EXPIRED_EVENT, listener);
}

