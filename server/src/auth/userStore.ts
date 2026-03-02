import path from "node:path";
import { createAuthDb, type AuthDb } from "./sqlite/authDb";
import { createSqliteUserStore } from "./sqlite/sqliteUserStore";
import type { CreateUserInput, StoredUser } from "./userTypes";

export type UserStore = {
  // 创建用户并持久化到 SQLite；用户名重复会抛错。
  createUser(input: CreateUserInput): Promise<StoredUser>;
  // 根据用户名读取用户（包含 passwordHash，供登录校验使用）。
  getUserByUsername(username: string): Promise<StoredUser | null>;
  // 重置指定用户密码（用于首次初始化与管理员维护场景）。
  setUserPassword(username: string, password: string): Promise<StoredUser>;
  // 覆盖分配工作区列表（由上层做路径标准化/鉴权）。
  assignWorkspaces(username: string, workspaces: string[]): Promise<StoredUser>;
  // 列出所有用户（包含 passwordHash，仅供服务端内部使用）。
  listUsers(): Promise<StoredUser[]>;
};

type CreateUserStoreOptions = {
  // 兼容参数：历史调用使用 filePath，这里会将其视为 SQLite 路径。
  filePath?: string;
  // 新参数：显式指定 SQLite 路径。
  dbPath?: string;
  // 可复用外部 authDb，便于与其他 store 共用一个连接。
  authDb?: AuthDb;
};

/**
 * 解析 user store 的 SQLite 路径。
 */
function resolveUserStoreDbPath(opts: CreateUserStoreOptions): string {
  const rawDbPath = String(opts.dbPath ?? opts.filePath ?? "").trim();
  if (!rawDbPath) throw new Error("user store dbPath is required");
  return path.resolve(rawDbPath);
}

/**
 * 创建用户仓库（当前默认使用 SQLite）。
 */
export async function createUserStore(opts: CreateUserStoreOptions): Promise<UserStore> {
  const authDb = opts.authDb ?? createAuthDb({ dbPath: resolveUserStoreDbPath(opts) });
  return createSqliteUserStore({ authDb });
}
