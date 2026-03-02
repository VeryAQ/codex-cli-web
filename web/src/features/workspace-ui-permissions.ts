import type { UserRole } from "../types/app";

export type CanOpenWorkspaceModalInput = {
  // 当前登录用户的角色；未登录/未回填时为 null。
  role: UserRole | null;
  // `/api/auth/me.workspaces`：服务端返回的“允许根目录列表”（权限边界）。
  allowedWorkspaceRoots: string[];
};

function normalizePathForEquality(raw: string): string {
  // UI 层路径规范化：仅用于“等值判断/展示控制”，不作为安全边界。
  const trimmed = String(raw ?? "").trim();
  const normalizedSep = trimmed.replace(/\\/g, "/").replace(/\/+/g, "/");
  const withoutTrailing = normalizedSep === "/" ? "/" : normalizedSep.replace(/\/+$/, "");
  return withoutTrailing || "/";
}

export function canOpenWorkspaceModal(input: CanOpenWorkspaceModalInput): boolean {
  // admin：总是允许打开（admin 的权限边界由服务端控制，前端仅做展示）。
  if (input.role === "admin") return true;

  // member：允许打开弹窗，不在前端做“是否分配根目录”的硬限制。
  // 最终权限判断由后端接口校验并返回明确错误。
  if (input.role === "member") return true;

  // 未登录/未知角色：不允许打开。
  return false;
}

export type CanRemoveWorkspaceEntryInput = {
  // 当前列表项 cwd（来自 workspaces 列表）。
  cwd: string;
  // 用户保存的工作目录列表（`/api/workspaces/user-created`）。
  userWorkspaceDirs: string[];
  // 服务端分配的权限根目录（`/api/auth/me.workspaces`）。
  allowedWorkspaceRoots: string[];
};

export function canRemoveWorkspaceEntry(input: CanRemoveWorkspaceEntryInput): boolean {
  // 仅允许删除“用户保存的工作目录”；并且不允许删除“权限根目录本身”（删除无意义且易造成误解）。
  const cwd = normalizePathForEquality(input.cwd);
  const allowedRoots = (input.allowedWorkspaceRoots ?? []).map(normalizePathForEquality);
  const userDirs = (input.userWorkspaceDirs ?? []).map(normalizePathForEquality);

  const isUserSavedDir = userDirs.includes(cwd);
  if (!isUserSavedDir) return false;

  const isAuthRoot = allowedRoots.includes(cwd);
  if (isAuthRoot) return false;

  return true;
}
