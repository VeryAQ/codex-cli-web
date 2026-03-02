export type AuthState = "checking" | "authed" | "unauthed";

export const LOGIN_PATH = "/login";
export const SESSION_PATH = "/session";

/**
 * 根据鉴权状态与当前 pathname 计算是否需要改写地址栏路径。
 */
export function resolveNextAuthPath(input: { auth: AuthState; pathname: string }): string | null {
  // checking 阶段不改路径，避免初始化期间产生错误跳转。
  if (input.auth === "checking") return null;

  // pathname 为空时按根路径处理，保证逻辑稳定。
  const normalizedPathname = String(input.pathname ?? "").trim() || "/";

  if (input.auth === "unauthed") {
    return normalizedPathname === LOGIN_PATH ? null : LOGIN_PATH;
  }

  return normalizedPathname === SESSION_PATH ? null : SESSION_PATH;
}
