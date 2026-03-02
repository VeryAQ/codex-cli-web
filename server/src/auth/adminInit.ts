import crypto from "node:crypto";
import { verifyPassword } from "./password";
import type { StoredUser } from "./userTypes";
import type { UserStore } from "./userStore";

const DEFAULT_ADMIN_PASSWORD = "pass";
const DEFAULT_ADMIN_WORKSPACES = ["/"];

export type AdminInitState = {
  // admin 账号是否存在。
  adminExists: boolean;
  // admin 是否仍使用默认口令（`pass`）。
  isDefaultPassword: boolean;
  // 是否建议/需要执行初始化设置（当前策略：默认口令视为“需要设置”）。
  requiresSetup: boolean;
};

async function isDefaultAdminPasswordHash(passwordHash: string): Promise<boolean> {
  // 通过密码校验来判断是否为默认口令（避免依赖 hash 格式细节）。
  return verifyPassword(DEFAULT_ADMIN_PASSWORD, passwordHash);
}

function normalizeSetupUsername(raw: unknown): { ok: true; username: string } | { ok: false; details: string } {
  // 管理员用户名：作为登录账号与 userStore 主键使用。
  const username = String(raw ?? "").trim();
  if (!username) return { ok: false, details: "username is required" };
  if (username.length > 64) return { ok: false, details: "username is too long" };
  if (/\s/.test(username)) return { ok: false, details: "username must not contain whitespace" };
  return { ok: true, username };
}

/**
 * 读取 admin 初始化状态：
 * - admin 不存在：requiresSetup=true；
 * - admin 存在但仍为默认口令：requiresSetup=true；
 * - admin 已设置过非默认口令：requiresSetup=false。
 */
export async function readAdminInitState(store: Pick<UserStore, "listUsers">): Promise<AdminInitState> {
  // 通过“所有 admin 用户”判断是否仍存在默认口令（支持自定义管理员账号）。
  const users = await store.listUsers();
  const adminUsers = users.filter((u) => u.role === "admin");
  if (!adminUsers.length) {
    return { adminExists: false, isDefaultPassword: false, requiresSetup: true };
  }

  // 只要存在任一 admin 使用默认口令，就建议执行初始化设置。
  for (const user of adminUsers) {
    const passwordHash = String(user.passwordHash ?? "");
    if (!passwordHash) continue;
    if (await isDefaultAdminPasswordHash(passwordHash)) {
      return { adminExists: true, isDefaultPassword: true, requiresSetup: true };
    }
  }
  return { adminExists: true, isDefaultPassword: false, requiresSetup: false };
}

export type SetupAdminPasswordResult =
  | { ok: true; status: "created" | "updated"; user: StoredUser }
  | { ok: false; status: "already_configured" }
  | { ok: false; status: "invalid_username"; details: string }
  | { ok: false; status: "invalid_password"; details: string };

function normalizeSetupPassword(raw: unknown): { ok: true; password: string } | { ok: false; details: string } {
  // 新密码：用于设置 admin 的最终口令。
  const password = String(raw ?? "");
  if (!password.trim()) return { ok: false, details: "password is required" };
  if (password === DEFAULT_ADMIN_PASSWORD) return { ok: false, details: "password is too weak" };
  if (password.length < 8) return { ok: false, details: "password is too short" };
  return { ok: true, password };
}

function createRandomDisabledPassword(): string {
  // 生成随机强口令，用于“禁用仍为默认口令的 admin 账号”，避免遗留默认口令被利用。
  return crypto.randomBytes(24).toString("base64url");
}

async function rotateDefaultAdminPasswords(input: {
  store: Pick<UserStore, "listUsers" | "setUserPassword">;
  skipUsername: string;
}): Promise<void> {
  // 兜底清理：初始化成功后，把所有仍使用默认口令的 admin 账号改成随机强口令。
  const users = await input.store.listUsers();
  const adminUsers = users.filter((u) => u.role === "admin");
  for (const user of adminUsers) {
    const username = String(user.username ?? "").trim();
    if (!username) continue;
    if (username === input.skipUsername) continue;
    const passwordHash = String(user.passwordHash ?? "");
    if (!passwordHash) continue;
    const isDefaultPassword = await isDefaultAdminPasswordHash(passwordHash);
    if (!isDefaultPassword) continue;
    await input.store.setUserPassword(username, createRandomDisabledPassword());
  }
}

/**
 * 初始化/更新 admin 密码：
 * - admin 不存在：创建 admin，并默认授权 `/`；
 * - admin 存在且仍为默认口令：仅更新密码；
 * - admin 已配置过：返回 already_configured。
 */
export async function setupAdminPassword(input: {
  store: Pick<UserStore, "getUserByUsername" | "createUser" | "setUserPassword" | "assignWorkspaces" | "listUsers">;
  username: unknown;
  password: unknown;
}): Promise<SetupAdminPasswordResult> {
  const normalizedUsername = normalizeSetupUsername(input.username);
  if (!normalizedUsername.ok) return { ok: false, status: "invalid_username", details: normalizedUsername.details };

  const normalized = normalizeSetupPassword(input.password);
  if (!normalized.ok) return { ok: false, status: "invalid_password", details: normalized.details };

  // 当前系统初始化状态：若已不存在默认口令 admin，则拒绝 setup（避免“任意人再跑一次初始化”）。
  const state = await readAdminInitState(input.store);
  if (!state.requiresSetup) return { ok: false, status: "already_configured" };

  // 目标 admin 用户：由初始化请求指定 username。
  const targetUsername = normalizedUsername.username;
  const existingTarget = await input.store.getUserByUsername(targetUsername);
  if (!existingTarget) {
    const created = await input.store.createUser({ username: targetUsername, password: normalized.password, role: "admin" });
    await input.store.assignWorkspaces(targetUsername, DEFAULT_ADMIN_WORKSPACES);
    await rotateDefaultAdminPasswords({ store: input.store, skipUsername: targetUsername });
    return { ok: true, status: "created", user: created };
  }

  // 若目标用户已存在但不是 admin，则拒绝（避免隐式提权）。
  if (existingTarget.role !== "admin") {
    return { ok: false, status: "invalid_username", details: "username already exists" };
  }

  // 允许在“仍处于默认口令状态”时更新目标 admin 密码（兼容目标 username=admin 的场景）。
  const updated = await input.store.setUserPassword(targetUsername, normalized.password);
  // 兜底：若历史数据缺少 workspaces，补一个默认根目录授权。
  if (!Array.isArray(updated.workspaces) || updated.workspaces.length === 0) {
    const afterAssign = await input.store.assignWorkspaces(targetUsername, DEFAULT_ADMIN_WORKSPACES);
    await rotateDefaultAdminPasswords({ store: input.store, skipUsername: targetUsername });
    return { ok: true, status: "updated", user: afterAssign };
  }

  await rotateDefaultAdminPasswords({ store: input.store, skipUsername: targetUsername });
  return { ok: true, status: "updated", user: updated };
}
