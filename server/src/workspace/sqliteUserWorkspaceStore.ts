import path from "node:path";
import type { AuthDb } from "../auth/sqlite/authDb";
import type { UserWorkspaceStore } from "./userWorkspaceStore";

/**
 * 用户工作目录查询行结构。
 */
type WorkspaceDirRow = {
  workspace_dir: string;
};

/**
 * SQLite 用户工作目录仓库创建参数。
 */
export type CreateSqliteUserWorkspaceStoreOptions = {
  authDb: AuthDb;
};

/**
 * 规范化用户名输入。
 */
function normalizeUsername(username: string): string {
  return String(username ?? "").trim();
}

/**
 * 去重并保序地规范化用户工作目录。
 */
function normalizeWorkspaceDirs(workspaceDirs: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const workspaceDir of workspaceDirs ?? []) {
    const resolvedWorkspaceDir = path.resolve(String(workspaceDir ?? "").trim());
    if (!resolvedWorkspaceDir) continue;
    if (seen.has(resolvedWorkspaceDir)) continue;
    seen.add(resolvedWorkspaceDir);
    normalized.push(resolvedWorkspaceDir);
  }
  return normalized;
}

/**
 * 基于 SQLite 创建用户工作目录仓库。
 */
export function createSqliteUserWorkspaceStore(options: CreateSqliteUserWorkspaceStoreOptions): UserWorkspaceStore {
  const db = options.authDb.db;
  const runInTransaction = options.authDb.runInTransaction;

  const listWorkspaceDirsByUsernameStatement = db.prepare(`
    SELECT workspace_dir
    FROM auth_user_workspace_dirs
    WHERE username = ?
    ORDER BY ord ASC
  `);

  const deleteWorkspaceDirsByUsernameStatement = db.prepare(`
    DELETE FROM auth_user_workspace_dirs
    WHERE username = ?
  `);

  const insertWorkspaceDirStatement = db.prepare(`
    INSERT OR REPLACE INTO auth_user_workspace_dirs (
      username, workspace_dir, ord
    ) VALUES (
      @username, @workspaceDir, @ord
    )
  `);

  return {
    async listUserWorkspaceDirs(usernameRaw: string): Promise<string[]> {
      const username = normalizeUsername(usernameRaw);
      if (!username) return [];
      const rows = listWorkspaceDirsByUsernameStatement.all(username) as WorkspaceDirRow[];
      return rows.map((row) => row.workspace_dir);
    },

    async replaceUserWorkspaceDirs(usernameRaw: string, workspaceDirs: string[]): Promise<string[]> {
      const username = normalizeUsername(usernameRaw);
      if (!username) throw new Error("username is required");

      const normalizedWorkspaceDirs = normalizeWorkspaceDirs(workspaceDirs);
      runInTransaction(() => {
        deleteWorkspaceDirsByUsernameStatement.run(username);
        for (let index = 0; index < normalizedWorkspaceDirs.length; index += 1) {
          const workspaceDir = normalizedWorkspaceDirs[index];
          insertWorkspaceDirStatement.run({
            username,
            workspaceDir,
            ord: index,
          });
        }
      });

      return normalizedWorkspaceDirs;
    },
  };
}

