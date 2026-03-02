import fs from "node:fs/promises";
import path from "node:path";
import type { UserRole } from "../userTypes";
import type { AuthDb } from "./authDb";

/**
 * 旧版 users.json 的单用户记录。
 */
type LegacyUserEntry = {
  username: string;
  role: UserRole;
  passwordHash: string;
  workspaces: string[];
};

/**
 * 旧版 user-workspaces.json 的单用户记录。
 */
type LegacyWorkspaceEntry = {
  username: string;
  workspaceDirs: string[];
};

/**
 * 旧 JSON 导入执行参数。
 */
export type LegacyImportOptions = {
  authDb: AuthDb;
  usersFilePath: string;
  userWorkspacesFilePath: string;
};

/**
 * 旧 JSON 导入结果摘要。
 */
export type LegacyImportResult = {
  imported: boolean;
  importedUsers: number;
  importedAssignedWorkspaces: number;
  importedWorkspaceDirs: number;
};

/**
 * 规范化用户名输入。
 */
function normalizeUsername(username: unknown): string {
  return String(username ?? "").trim();
}

/**
 * 规范化角色值。
 */
function normalizeRole(role: unknown): UserRole {
  return role === "admin" ? "admin" : "member";
}

/**
 * 去重并保序地规范化“分配工作区”。
 */
function normalizeAssignedWorkspaces(workspaces: unknown): string[] {
  const input = Array.isArray(workspaces) ? workspaces : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const workspacePath of input) {
    const trimmedWorkspacePath = String(workspacePath ?? "").trim();
    if (!trimmedWorkspacePath) continue;
    if (seen.has(trimmedWorkspacePath)) continue;
    seen.add(trimmedWorkspacePath);
    normalized.push(trimmedWorkspacePath);
  }
  return normalized;
}

/**
 * 去重并保序地规范化“用户保存工作目录”。
 */
function normalizeWorkspaceDirs(workspaceDirs: unknown): string[] {
  const input = Array.isArray(workspaceDirs) ? workspaceDirs : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const workspaceDir of input) {
    const resolvedWorkspaceDir = path.resolve(String(workspaceDir ?? "").trim());
    if (!resolvedWorkspaceDir) continue;
    if (seen.has(resolvedWorkspaceDir)) continue;
    seen.add(resolvedWorkspaceDir);
    normalized.push(resolvedWorkspaceDir);
  }
  return normalized;
}

/**
 * 安全读取 JSON 文件；文件不存在时返回 null。
 */
async function readJsonFileIfExists(filePath: string): Promise<unknown | null> {
  const normalizedFilePath = String(filePath ?? "").trim();
  if (!normalizedFilePath) return null;

  try {
    const rawJson = await fs.readFile(normalizedFilePath, "utf8");
    return JSON.parse(rawJson);
  } catch (error: any) {
    if (error?.code === "ENOENT") return null;
    return null;
  }
}

/**
 * 读取并解析旧版 users.json。
 */
async function readLegacyUsers(filePath: string): Promise<LegacyUserEntry[]> {
  const raw = await readJsonFileIfExists(filePath);
  const users = Array.isArray((raw as any)?.users) ? ((raw as any).users as unknown[]) : [];

  const seen = new Set<string>();
  const normalizedUsers: LegacyUserEntry[] = [];
  for (const user of users) {
    const username = normalizeUsername((user as any)?.username);
    if (!username || seen.has(username)) continue;

    const passwordHash = String((user as any)?.passwordHash ?? "").trim();
    if (!passwordHash) continue;

    seen.add(username);
    normalizedUsers.push({
      username,
      role: normalizeRole((user as any)?.role),
      passwordHash,
      workspaces: normalizeAssignedWorkspaces((user as any)?.workspaces),
    });
  }
  return normalizedUsers;
}

/**
 * 读取并解析旧版 user-workspaces.json。
 */
async function readLegacyWorkspaceEntries(filePath: string): Promise<LegacyWorkspaceEntry[]> {
  const raw = await readJsonFileIfExists(filePath);
  const users = Array.isArray((raw as any)?.users) ? ((raw as any).users as unknown[]) : [];

  const seen = new Set<string>();
  const normalizedEntries: LegacyWorkspaceEntry[] = [];
  for (const user of users) {
    const username = normalizeUsername((user as any)?.username);
    if (!username || seen.has(username)) continue;

    seen.add(username);
    normalizedEntries.push({
      username,
      workspaceDirs: normalizeWorkspaceDirs((user as any)?.workspaceDirs),
    });
  }
  return normalizedEntries;
}

/**
 * 当 DB 为空时导入旧 JSON 配置数据。
 */
export async function maybeImportLegacyJsonSettings(options: LegacyImportOptions): Promise<LegacyImportResult> {
  const db = options.authDb.db;
  const userCountRow = db.prepare(`SELECT COUNT(*) AS count FROM auth_users`).get() as { count?: number } | undefined;
  const userCount = Number(userCountRow?.count ?? 0);
  if (userCount > 0) {
    return {
      imported: false,
      importedUsers: 0,
      importedAssignedWorkspaces: 0,
      importedWorkspaceDirs: 0,
    };
  }

  const legacyUsers = await readLegacyUsers(options.usersFilePath);
  const legacyWorkspaceEntries = await readLegacyWorkspaceEntries(options.userWorkspacesFilePath);
  if (legacyUsers.length === 0 && legacyWorkspaceEntries.length === 0) {
    return {
      imported: false,
      importedUsers: 0,
      importedAssignedWorkspaces: 0,
      importedWorkspaceDirs: 0,
    };
  }

  const insertUserStatement = db.prepare(`
    INSERT OR REPLACE INTO auth_users (
      username, role, password_hash, created_at_ms, updated_at_ms
    ) VALUES (
      @username, @role, @passwordHash, @createdAtMs, @updatedAtMs
    )
  `);

  const insertAssignedWorkspaceStatement = db.prepare(`
    INSERT OR REPLACE INTO auth_user_assigned_workspaces (
      username, workspace_path, ord
    ) VALUES (
      @username, @workspacePath, @ord
    )
  `);

  const insertWorkspaceDirStatement = db.prepare(`
    INSERT OR REPLACE INTO auth_user_workspace_dirs (
      username, workspace_dir, ord
    ) VALUES (
      @username, @workspaceDir, @ord
    )
  `);

  const nowMs = Date.now();
  let importedUsers = 0;
  let importedAssignedWorkspaces = 0;
  let importedWorkspaceDirs = 0;

  options.authDb.runInTransaction(() => {
    for (const legacyUser of legacyUsers) {
      insertUserStatement.run({
        username: legacyUser.username,
        role: normalizeRole(legacyUser.role),
        passwordHash: legacyUser.passwordHash,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      importedUsers += 1;

      for (let index = 0; index < legacyUser.workspaces.length; index += 1) {
        const workspacePath = legacyUser.workspaces[index];
        insertAssignedWorkspaceStatement.run({
          username: legacyUser.username,
          workspacePath,
          ord: index,
        });
        importedAssignedWorkspaces += 1;
      }
    }

    for (const legacyWorkspaceEntry of legacyWorkspaceEntries) {
      for (let index = 0; index < legacyWorkspaceEntry.workspaceDirs.length; index += 1) {
        const workspaceDir = legacyWorkspaceEntry.workspaceDirs[index];
        insertWorkspaceDirStatement.run({
          username: legacyWorkspaceEntry.username,
          workspaceDir,
          ord: index,
        });
        importedWorkspaceDirs += 1;
      }
    }
  });

  return {
    imported: importedUsers > 0 || importedAssignedWorkspaces > 0 || importedWorkspaceDirs > 0,
    importedUsers,
    importedAssignedWorkspaces,
    importedWorkspaceDirs,
  };
}

