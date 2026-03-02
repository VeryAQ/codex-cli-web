import path from "node:path";
import { createAuthDb, type AuthDb } from "../auth/sqlite/authDb";
import { createSqliteUserSettingsStore } from "./sqliteUserSettingsStore";
import type { UserSettings } from "./userSettingsTypes";

/**
 * 用户配置仓库接口（支持跨端同步）。
 */
export type UserSettingsStore = {
  // 获取指定用户配置；无记录时返回默认配置。
  getUserSettings(username: string): Promise<UserSettings>;
  // 覆盖写入指定用户配置，并返回最终落库值。
  replaceUserSettings(username: string, settings: UserSettings): Promise<UserSettings>;
};

type CreateUserSettingsStoreOptions = {
  // 兼容参数：历史调用使用 filePath，这里会将其视为 SQLite 路径。
  filePath?: string;
  // 新参数：显式指定 SQLite 路径。
  dbPath?: string;
  // 可复用外部 authDb，便于与其他 store 共用一个连接。
  authDb?: AuthDb;
};

/**
 * 解析用户配置仓库 SQLite 路径。
 */
function resolveUserSettingsStoreDbPath(opts: CreateUserSettingsStoreOptions): string {
  const rawDbPath = String(opts.dbPath ?? opts.filePath ?? "").trim();
  if (!rawDbPath) throw new Error("user settings store dbPath is required");
  return path.resolve(rawDbPath);
}

/**
 * 创建用户配置仓库（当前默认使用 SQLite）。
 */
export async function createUserSettingsStore(opts: CreateUserSettingsStoreOptions): Promise<UserSettingsStore> {
  const authDb = opts.authDb ?? createAuthDb({ dbPath: resolveUserSettingsStoreDbPath(opts) });
  return createSqliteUserSettingsStore({ authDb });
}

