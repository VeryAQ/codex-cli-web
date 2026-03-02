import type { UserRole } from "./userTypes";

// 统一定义“admin”身份判断，避免在各处散落魔法字符串。
export function isAdminUsername(username: unknown): boolean {
  return String(username ?? "").trim() === "admin";
}

// 统一定义“admin”角色判断：未来如果新增更多角色，也便于集中维护。
export function isAdminRole(role: unknown): role is UserRole {
  return String(role ?? "").trim() === "admin";
}
