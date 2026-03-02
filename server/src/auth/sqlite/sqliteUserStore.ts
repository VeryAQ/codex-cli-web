import { hashPassword } from "../password";
import type { UserStore } from "../userStore";
import type { CreateUserInput, StoredUser, UserRole } from "../userTypes";
import type { AuthDb } from "./authDb";

/**
 * 用户表查询结果。
 */
type UserRow = {
  username: string;
  role: string;
  password_hash: string;
};

/**
 * 用户分配工作区表查询结果。
 */
type AssignedWorkspaceRow = {
  username: string;
  workspace_path: string;
};

/**
 * SQLite 用户仓库创建参数。
 */
export type CreateSqliteUserStoreOptions = {
  authDb: AuthDb;
};

/**
 * 规范化用户名输入。
 */
function normalizeUsername(username: string): string {
  return String(username ?? "").trim();
}

/**
 * 规范化角色值。
 */
function normalizeRole(role: UserRole): UserRole {
  return role === "admin" ? "admin" : "member";
}

/**
 * 去重并保序地规范化分配工作区列表。
 */
function normalizeAssignedWorkspaces(workspaces: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const workspacePath of workspaces ?? []) {
    const trimmedWorkspacePath = String(workspacePath ?? "").trim();
    if (!trimmedWorkspacePath) continue;
    if (seen.has(trimmedWorkspacePath)) continue;
    seen.add(trimmedWorkspacePath);
    normalized.push(trimmedWorkspacePath);
  }
  return normalized;
}

/**
 * 将数据库行映射为服务端用户结构。
 */
function toStoredUser(userRow: UserRow, workspaces: string[]): StoredUser {
  return {
    username: userRow.username,
    role: normalizeRole(userRow.role as UserRole),
    passwordHash: userRow.password_hash,
    workspaces,
  };
}

/**
 * 基于 SQLite 创建用户仓库。
 */
export function createSqliteUserStore(options: CreateSqliteUserStoreOptions): UserStore {
  const db = options.authDb.db;
  const runInTransaction = options.authDb.runInTransaction;

  const insertUserStatement = db.prepare(`
    INSERT INTO auth_users (
      username, role, password_hash, created_at_ms, updated_at_ms
    ) VALUES (
      @username, @role, @passwordHash, @createdAtMs, @updatedAtMs
    )
  `);

  const getUserByUsernameStatement = db.prepare(`
    SELECT username, role, password_hash
    FROM auth_users
    WHERE username = ?
    LIMIT 1
  `);

  const listUsersStatement = db.prepare(`
    SELECT username, role, password_hash
    FROM auth_users
    ORDER BY username ASC
  `);

  const updatePasswordStatement = db.prepare(`
    UPDATE auth_users
    SET password_hash = @passwordHash, updated_at_ms = @updatedAtMs
    WHERE username = @username
  `);

  const deleteAssignedWorkspacesStatement = db.prepare(`
    DELETE FROM auth_user_assigned_workspaces
    WHERE username = ?
  `);

  const insertAssignedWorkspaceStatement = db.prepare(`
    INSERT OR REPLACE INTO auth_user_assigned_workspaces (
      username, workspace_path, ord
    ) VALUES (
      @username, @workspacePath, @ord
    )
  `);

  const listAssignedWorkspacesByUsernameStatement = db.prepare(`
    SELECT username, workspace_path
    FROM auth_user_assigned_workspaces
    WHERE username = ?
    ORDER BY ord ASC
  `);

  const listAllAssignedWorkspacesStatement = db.prepare(`
    SELECT username, workspace_path
    FROM auth_user_assigned_workspaces
    ORDER BY username ASC, ord ASC
  `);

  const getStoredUserSync = (username: string): StoredUser | null => {
    const userRow = getUserByUsernameStatement.get(username) as UserRow | undefined;
    if (!userRow) return null;
    const workspaceRows = listAssignedWorkspacesByUsernameStatement.all(username) as AssignedWorkspaceRow[];
    const workspaces = workspaceRows.map((workspaceRow) => workspaceRow.workspace_path);
    return toStoredUser(userRow, workspaces);
  };

  return {
    async createUser(input: CreateUserInput): Promise<StoredUser> {
      const username = normalizeUsername(input.username);
      if (!username) throw new Error("username is required");

      const password = String(input.password ?? "");
      if (!password) throw new Error("password is required");

      const existingUser = getUserByUsernameStatement.get(username) as UserRow | undefined;
      if (existingUser) throw new Error("username already exists");

      const nowMs = Date.now();
      const passwordHash = await hashPassword(password);
      insertUserStatement.run({
        username,
        role: normalizeRole(input.role),
        passwordHash,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });

      return {
        username,
        role: normalizeRole(input.role),
        passwordHash,
        workspaces: [],
      };
    },

    async getUserByUsername(usernameRaw: string): Promise<StoredUser | null> {
      const username = normalizeUsername(usernameRaw);
      if (!username) return null;
      return getStoredUserSync(username);
    },

    async setUserPassword(usernameRaw: string, passwordRaw: string): Promise<StoredUser> {
      const username = normalizeUsername(usernameRaw);
      if (!username) throw new Error("username is required");

      const password = String(passwordRaw ?? "");
      if (!password) throw new Error("password is required");

      const passwordHash = await hashPassword(password);
      const result = updatePasswordStatement.run({
        username,
        passwordHash,
        updatedAtMs: Date.now(),
      });
      if (Number(result.changes ?? 0) <= 0) throw new Error("user not found");

      const updatedUser = getStoredUserSync(username);
      if (!updatedUser) throw new Error("user not found");
      return updatedUser;
    },

    async assignWorkspaces(usernameRaw: string, workspaces: string[]): Promise<StoredUser> {
      const username = normalizeUsername(usernameRaw);
      if (!username) throw new Error("username is required");

      const existingUser = getUserByUsernameStatement.get(username) as UserRow | undefined;
      if (!existingUser) throw new Error("user not found");

      const normalizedWorkspaces = normalizeAssignedWorkspaces(workspaces);
      runInTransaction(() => {
        deleteAssignedWorkspacesStatement.run(username);
        for (let index = 0; index < normalizedWorkspaces.length; index += 1) {
          const workspacePath = normalizedWorkspaces[index];
          insertAssignedWorkspaceStatement.run({
            username,
            workspacePath,
            ord: index,
          });
        }
      });

      const updatedUser = getStoredUserSync(username);
      if (!updatedUser) throw new Error("user not found");
      return updatedUser;
    },

    async listUsers(): Promise<StoredUser[]> {
      const userRows = listUsersStatement.all() as UserRow[];
      const workspaceRows = listAllAssignedWorkspacesStatement.all() as AssignedWorkspaceRow[];

      const workspacesByUsername = new Map<string, string[]>();
      for (const workspaceRow of workspaceRows) {
        const currentWorkspaces = workspacesByUsername.get(workspaceRow.username) ?? [];
        currentWorkspaces.push(workspaceRow.workspace_path);
        workspacesByUsername.set(workspaceRow.username, currentWorkspaces);
      }

      return userRows.map((userRow) => toStoredUser(userRow, workspacesByUsername.get(userRow.username) ?? []));
    },
  };
}

