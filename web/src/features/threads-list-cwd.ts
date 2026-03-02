type ResolveThreadsListCwdInput = {
  isAdmin: boolean;
  activeWorkspace: string | null;
};

/**
 * 统一决定会话列表请求使用的 cwd：
 * - 优先使用显式选中的 workspace；
 * - 未选中时返回 null（不按 cwd 过滤），避免暴露或依赖服务端启动目录。
 */
export function resolveThreadsListCwd(input: ResolveThreadsListCwdInput): string | null {
  const activeWorkspace = typeof input.activeWorkspace === "string" ? input.activeWorkspace.trim() : "";
  if (activeWorkspace) return activeWorkspace;
  // 返回 null 表示不按 cwd 过滤：服务端会根据权限返回可见会话列表。
  return null;
}
