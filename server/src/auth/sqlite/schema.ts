/**
 * 仅依赖 `exec` 的 SQLite schema 初始化接口。
 */
type SqliteExecDb = {
  exec: (sql: string) => unknown;
};

/**
 * 初始化认证与工作区设置相关表结构。
 */
export function applyAuthSchema(db: SqliteExecDb): void {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;

    CREATE TABLE IF NOT EXISTS auth_users (
      username TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_user_assigned_workspaces (
      username TEXT NOT NULL,
      workspace_path TEXT NOT NULL,
      ord INTEGER NOT NULL,
      PRIMARY KEY(username, workspace_path)
    );

    CREATE INDEX IF NOT EXISTS idx_auth_assigned_workspaces_username_ord
      ON auth_user_assigned_workspaces(username, ord);

    CREATE TABLE IF NOT EXISTS auth_user_workspace_dirs (
      username TEXT NOT NULL,
      workspace_dir TEXT NOT NULL,
      ord INTEGER NOT NULL,
      PRIMARY KEY(username, workspace_dir)
    );

    CREATE INDEX IF NOT EXISTS idx_auth_workspace_dirs_username_ord
      ON auth_user_workspace_dirs(username, ord);

    CREATE TABLE IF NOT EXISTS auth_user_settings (
      username TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
  `);
}
