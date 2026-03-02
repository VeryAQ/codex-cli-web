import type { Response, Router } from "express";
import express from "express";
import type { UserSettingsStore } from "./userSettingsStore";
import type { UserSettings } from "./userSettingsTypes";
import { normalizeUserSettings } from "./userSettingsTypes";
import { stripWindowsVerbatimPathPrefix } from "../workspace/windowsVerbatimPath";

/**
 * 从请求中读取已鉴权用户名；缺失时返回 401。
 */
function resolveAuthenticatedUsername(req: any, res: Response): string | null {
  const username = String(req?.user?.username ?? "").trim();
  if (!username) {
    res.status(401).json({ ok: false, error: "unauthorized" });
    return null;
  }
  return username;
}

/**
 * 对外返回给前端的用户配置：剥离 Windows `\\?\` 前缀，避免 UI 展示异常。
 */
function sanitizeUserSettingsForClient(settings: UserSettings): UserSettings {
  // 原始 defaultWorkspace（允许为空）。
  const rawDefaultWorkspace = settings.defaultWorkspace;
  if (!rawDefaultWorkspace) return settings;

  // 剥离 verbatim 前缀后的 defaultWorkspace。
  const sanitizedDefaultWorkspace = stripWindowsVerbatimPathPrefix(rawDefaultWorkspace);
  if (sanitizedDefaultWorkspace === rawDefaultWorkspace) return settings;

  return { ...settings, defaultWorkspace: sanitizedDefaultWorkspace };
}

/**
 * 创建用户配置同步 API 路由。
 */
export function createUserSettingsRoutes(opts: { userSettingsStore: UserSettingsStore }): Router {
  const router = express.Router();

  router.get("/", async (req, res) => {
    const username = resolveAuthenticatedUsername(req, res);
    if (!username) return;

    try {
      const settings = await opts.userSettingsStore.getUserSettings(username);
      const sanitizedSettings = sanitizeUserSettingsForClient(settings);
      res.json({ ok: true, settings: sanitizedSettings });
    } catch (error) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(error) });
    }
  });

  router.put("/", async (req, res) => {
    const username = resolveAuthenticatedUsername(req, res);
    if (!username) return;

    try {
      const body = (req.body ?? {}) as any;
      // 兼容两种 payload：`{ settings: ... }` 或直接顶层 settings 对象。
      const rawSettings = Object.prototype.hasOwnProperty.call(body, "settings") ? body.settings : body;
      const normalizedSettings = normalizeUserSettings(rawSettings);
      // 入库前先剥离 Windows `\\?\` 前缀，避免把 verbatim 形式写进用户配置。
      const sanitizedSettings = sanitizeUserSettingsForClient(normalizedSettings);
      const settings = await opts.userSettingsStore.replaceUserSettings(username, sanitizedSettings);
      const sanitizedOutput = sanitizeUserSettingsForClient(settings);
      res.json({ ok: true, settings: sanitizedOutput });
    } catch (error) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(error) });
    }
  });

  return router;
}
