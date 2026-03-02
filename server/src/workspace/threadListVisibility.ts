import path from "node:path";
import type { StoredUser } from "../auth/userTypes";
import type { UserAccessInfo } from "./accessControl";
import { assertCwdAllowedForUser, isPathWithinRoot, resolveAllowedRootsForUser } from "./accessControl";
import { isExactPathEqual } from "./pathCompare";
import { stripWindowsVerbatimPathPrefix } from "./windowsVerbatimPath";

export type ThreadListVisibilityUser = Pick<UserAccessInfo, "role" | "workspaces">;

export type WorkspaceRoutingSnapshot = {
  updatedAtMs: number;
  rootsDesc: string[];
};

// WS/HTTP 统一使用绝对路径 + 去重后的 workspace 列表，避免路径比较歧义。
export function normalizeWorkspacePaths(workspaces: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const workspace of workspaces ?? []) {
    const trimmedWorkspace = String(workspace ?? "").trim();
    if (!trimmedWorkspace) continue;
    const sanitizedWorkspace = stripWindowsVerbatimPathPrefix(trimmedWorkspace);
    const resolvedWorkspace = path.resolve(sanitizedWorkspace);
    if (seen.has(resolvedWorkspace)) continue;
    seen.add(resolvedWorkspace);
    out.push(resolvedWorkspace);
  }
  return out;
}

// 基于所有 member 用户 workspaces 生成“最具体根目录优先”的路由快照。
export function buildWorkspaceRoutingSnapshot(users: Array<Pick<StoredUser, "role" | "workspaces">>): WorkspaceRoutingSnapshot {
  const roots = new Set<string>();
  for (const user of users) {
    if (user.role !== "member") continue;
    for (const workspace of user.workspaces ?? []) {
      const trimmedWorkspace = String(workspace ?? "").trim();
      if (!trimmedWorkspace) continue;
      const sanitizedWorkspace = stripWindowsVerbatimPathPrefix(trimmedWorkspace);
      roots.add(path.resolve(sanitizedWorkspace));
    }
  }
  const rootsDesc = Array.from(roots.values()).sort((leftRoot, rightRoot) => rightRoot.length - leftRoot.length);
  return { updatedAtMs: Date.now(), rootsDesc };
}

// 为某个 cwd 匹配最具体 workspace root（最长前缀优先）。
export function resolveWorkspaceRootForCwd(snapshot: WorkspaceRoutingSnapshot, cwd: string): string | null {
  const trimmedCwd = String(cwd ?? "").trim();
  if (!trimmedCwd) return null;
  const sanitizedCwd = stripWindowsVerbatimPathPrefix(trimmedCwd);
  const resolvedCwd = path.resolve(sanitizedCwd);
  for (const root of snapshot.rootsDesc) {
    if (isPathWithinRoot(root, resolvedCwd)) return root;
  }
  return null;
}

// 解析 list 请求中的 cwd 过滤参数；空值表示不过滤。
export async function resolveThreadListWorkspaceFilter(
  requestedCwd: unknown,
  user: ThreadListVisibilityUser,
): Promise<string | null> {
  const rawRequestedCwd = typeof requestedCwd === "string" ? requestedCwd.trim() : "";
  if (!rawRequestedCwd) return null;
  return assertCwdAllowedForUser({ cwd: rawRequestedCwd, user });
}

// 规整 thread.cwd，避免空白/相对路径造成过滤误判。
export function normalizeThreadCwd(rawThreadCwd: unknown): string {
  const threadCwd = typeof rawThreadCwd === "string" ? rawThreadCwd.trim() : "";
  if (!threadCwd) return "";
  const sanitizedCwd = stripWindowsVerbatimPathPrefix(threadCwd);
  return path.resolve(sanitizedCwd);
}

// 判断线程 cwd 是否对指定用户可见（admin 全可见，member 按分配工作区可见）。
export function isThreadCwdVisibleToUser(input: {
  cwd: string;
  user: ThreadListVisibilityUser;
  routingSnapshot: WorkspaceRoutingSnapshot | null;
}): boolean {
  const allowedRoots = resolveAllowedRootsForUser(input.user);
  if (allowedRoots.allowAnyRoot) return true;
  if (!allowedRoots.roots.length) return false;

  if (input.routingSnapshot) {
    const workspaceRoot = resolveWorkspaceRootForCwd(input.routingSnapshot, input.cwd);
    if (workspaceRoot) return input.user.workspaces.includes(workspaceRoot);
  }

  return allowedRoots.roots.some((root) => isPathWithinRoot(root, input.cwd));
}

// 统一判定某线程是否应进入会话列表（权限 + 可选 workspace 精确过滤）。
export function shouldIncludeThreadForList(input: {
  thread: { cwd?: unknown };
  user: ThreadListVisibilityUser;
  workspaceFilterCwd: string | null;
  routingSnapshot: WorkspaceRoutingSnapshot | null;
}): boolean {
  const normalizedThreadCwd = normalizeThreadCwd(input.thread.cwd);
  if (!normalizedThreadCwd) return false;

  const visible = isThreadCwdVisibleToUser({
    cwd: normalizedThreadCwd,
    user: input.user,
    routingSnapshot: input.routingSnapshot,
  });
  if (!visible) return false;

  if (!input.workspaceFilterCwd) return true;
  // 工作区语义按“线程 cwd == 选中 workspace cwd”处理，避免前缀误包含。
  return isExactPathEqual(normalizedThreadCwd, input.workspaceFilterCwd);
}
