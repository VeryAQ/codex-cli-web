import type { AuthDb } from "../auth/sqlite/authDb";
import type { UserSettingsStore } from "./userSettingsStore";
import { normalizeUserSettings } from "./userSettingsTypes";

/**
 * 用户配置表查询行结构。
 */
type UserSettingsRow = {
  settings_json: string;
};

/**
 * SQLite 用户配置仓库创建参数。
 */
export type CreateSqliteUserSettingsStoreOptions = {
  authDb: AuthDb;
};

/**
 * 规范化用户名输入。
 */
function normalizeUsername(username: string): string {
  return String(username ?? "").trim();
}

/**
 * 基于 SQLite 创建用户配置仓库。
 */
export function createSqliteUserSettingsStore(options: CreateSqliteUserSettingsStoreOptions): UserSettingsStore {
  const db = options.authDb.db;

  const getSettingsByUsernameStatement = db.prepare(`
    SELECT settings_json
    FROM auth_user_settings
    WHERE username = ?
    LIMIT 1
  `);

  const upsertSettingsStatement = db.prepare(`
    INSERT INTO auth_user_settings (
      username, settings_json, updated_at_ms
    ) VALUES (
      @username, @settingsJson, @updatedAtMs
    )
    ON CONFLICT(username) DO UPDATE SET
      settings_json = excluded.settings_json,
      updated_at_ms = excluded.updated_at_ms
  `);

  return {
    async getUserSettings(usernameRaw: string) {
      const username = normalizeUsername(usernameRaw);
      if (!username) return normalizeUserSettings(null);

      const row = getSettingsByUsernameStatement.get(username) as UserSettingsRow | undefined;
      if (!row) return normalizeUserSettings(null);

      try {
        const parsed = JSON.parse(String(row.settings_json ?? "{}"));
        return normalizeUserSettings(parsed);
      } catch {
        return normalizeUserSettings(null);
      }
    },

    async replaceUserSettings(usernameRaw, settingsRaw) {
      const username = normalizeUsername(usernameRaw);
      if (!username) throw new Error("username is required");

      const normalizedSettings = normalizeUserSettings(settingsRaw);
      upsertSettingsStatement.run({
        username,
        settingsJson: JSON.stringify(normalizedSettings),
        updatedAtMs: Date.now(),
      });
      return normalizedSettings;
    },
  };
}

