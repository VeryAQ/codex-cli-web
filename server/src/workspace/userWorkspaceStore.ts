import path from "node:path";
import { createAuthDb, type AuthDb } from "../auth/sqlite/authDb";
import { createSqliteUserWorkspaceStore } from "./sqliteUserWorkspaceStore";

export type UserWorkspaceStore = {
  // 读取指定用户保存的工作目录列表；不存在时返回空数组。
  listUserWorkspaceDirs(username: string): Promise<string[]>;
  // 覆盖指定用户保存的工作目录列表，并返回写入后的结果。
  replaceUserWorkspaceDirs(username: string, workspaceDirs: string[]): Promise<string[]>;
};

type CreateUserWorkspaceStoreOptions = {
  // 兼容参数：历史调用使用 filePath，这里会将其视为 SQLite 路径。
  filePath?: string;
  // 新参数：显式指定 SQLite 路径。
  dbPath?: string;
  // 可复用外部 authDb，便于与其他 store 共用一个连接。
  authDb?: AuthDb;
};

/**
 * 解析用户工作目录仓库 SQLite 路径。
 */
function resolveUserWorkspaceStoreDbPath(opts: CreateUserWorkspaceStoreOptions): string {
  const rawDbPath = String(opts.dbPath ?? opts.filePath ?? "").trim();
  if (!rawDbPath) throw new Error("user workspace store dbPath is required");
  return path.resolve(rawDbPath);
}

export async function createUserWorkspaceStore(opts: CreateUserWorkspaceStoreOptions): Promise<UserWorkspaceStore> {
  const authDb = opts.authDb ?? createAuthDb({ dbPath: resolveUserWorkspaceStoreDbPath(opts) });
  return createSqliteUserWorkspaceStore({ authDb });
}
