import { isWorkspaceWithinRoot } from "./workspaces";

type ResolveWorkspaceSelectionInput = {
  allowedWorkspaceRoots: string[];
  effectiveWorkspaces: string[];
  currentWorkspace: string | null;
};

/**
 * 统一规范化工作区路径输入，确保比较逻辑稳定。
 */
export function normalizeWorkspaceCwd(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 判断工作区切换是否发生实质变化，用于决定是否重置当前线程视图。
 */
export function shouldResetThreadOnWorkspaceChange(previousCwd: string | null, nextCwd: string | null): boolean {
  return normalizeWorkspaceCwd(previousCwd) !== normalizeWorkspaceCwd(nextCwd);
}

export function resolveWorkspaceSelection(input: ResolveWorkspaceSelectionInput): string | null {
  // 当前已选目录仍在允许范围内时保持不变，避免无意义切换。
  const normalizedCurrentWorkspace = normalizeWorkspaceCwd(input.currentWorkspace);
  if (normalizedCurrentWorkspace) {
    const currentWorkspaceAllowed = input.allowedWorkspaceRoots.some((root) => isWorkspaceWithinRoot(root, normalizedCurrentWorkspace));
    if (currentWorkspaceAllowed) return normalizedCurrentWorkspace;
  }

  // 未选中或已选目录不可用时，自动回退到首个可用工作区。
  const firstWorkspace = input.effectiveWorkspaces[0];
  return typeof firstWorkspace === "string" ? firstWorkspace : null;
}
