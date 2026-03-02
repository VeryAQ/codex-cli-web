import type { Express, Request } from "express";
import express from "express";
import Busboy from "busboy";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  getCodexAllowedCwdRoots,
  getCodexApprovalPolicy,
  getCodexCwd,
  getCodexSandboxMode,
  getWebHistoryDbPath,
  getWebHistoryPageLimit,
  getWebMaxUploadBytes,
  getWebUploadBaseDir,
} from "./env";
import { requireAuth } from "./auth/httpAuth";
import { isAdminRole } from "./auth/roles";
import { bootstrapAdmin } from "./auth/bootstrapAdmin";
import { verifyPassword } from "./auth/password";
import { readAdminInitState, setupAdminPassword } from "./auth/adminInit";
import type { UserStore } from "./auth/userStore";
import type { StoredUser, UserRole } from "./auth/userTypes";
import { createUserAdminRoutes } from "./admin/userAdminRoutes";
import { createMcpAdminRoutes } from "./admin/mcpAdminRoutes";
import type { CodexAppServer } from "./codex/codexAppServer";
import { CwdSuggestError, suggestCwds } from "./tools/cwdSuggest";
import { resolveAllowedRootsForUser } from "./workspace/accessControl";
import { assertThreadAllowedForUser } from "./workspace/threadAccess";
import { logCwdSwitch } from "./workspace/cwdSwitchLogger";
import { stripWindowsVerbatimPathPrefix } from "./workspace/windowsVerbatimPath";
import { coerceApprovalPolicyForUser, coerceSandboxModeForUser } from "./security/executionPolicy";
import {
  buildWorkspaceRoutingSnapshot,
  resolveThreadListWorkspaceFilter,
  shouldIncludeThreadForList,
} from "./workspace/threadListVisibility";
import { sanitizeThreadForClient } from "./workspace/threadSanitize";
import { createUserWorkspaceRoutes } from "./workspace/userWorkspaceRoutes";
import type { UserWorkspaceStore } from "./workspace/userWorkspaceStore";
import { createUserSettingsRoutes } from "./settings/userSettingsRoutes";
import type { UserSettingsStore } from "./settings/userSettingsStore";
import { normalizeUserSettings } from "./settings/userSettingsTypes";
import { createHistoryRoutes } from "./history/http/historyRoutes";
import type { HistoryQueryService } from "./history/query/historyQueryService";
import { createHistoryQueryService } from "./history/query/historyQueryService";
import { createSqliteHistoryStore } from "./history/sqlite/sqliteHistoryStore";
import { createThreadListServerCache } from "./threadList/threadListServerCache";
import {
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  buildSessionClearCookieHeader,
  buildSessionSetCookieHeader,
  createSessionCookieValue,
  parseCookieHeader,
  verifySessionCookieValueWithRole,
} from "./auth/session";
import type { CodexMcpCli } from "./codex/codexMcpCli";

type StatusSnapshot = {
  codex?: unknown;
  codexTask?: unknown;
  ws?: unknown;
};
type CodexThreadListItem = Awaited<ReturnType<CodexAppServer["listThreads"]>>[number];

function createInMemoryUserStore(): UserStore {
  // 测试默认使用内存仓库，避免读写真实文件系统导致串扰。
  const usersByUsername = new Map<string, StoredUser>();

  const normalizeUsername = (username: string) => String(username ?? "").trim();
  const normalizeRole = (role: UserRole): UserRole => (role === "admin" ? "admin" : "member");

  return {
    async createUser(input) {
      const username = normalizeUsername(input.username);
      if (!username) throw new Error("username is required");
      if (usersByUsername.has(username)) throw new Error("username already exists");

      const password = String(input.password ?? "");
      if (!password) throw new Error("password is required");

      // 这里复用 password.ts 的哈希逻辑，确保测试环境与生产一致。
      const { hashPassword } = await import("./auth/password");
      const passwordHash = await hashPassword(password);

      const user: StoredUser = { username, role: normalizeRole(input.role), passwordHash, workspaces: [] };
      usersByUsername.set(username, user);
      return user;
    },
    async getUserByUsername(username) {
      const normalized = normalizeUsername(username);
      return usersByUsername.get(normalized) ?? null;
    },
    async setUserPassword(username, password) {
      // 规范化用户名：作为 Map key 使用。
      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) throw new Error("username is required");

      // 新密码明文：仅用于计算 hash，不做持久化。
      const nextPassword = String(password ?? "");
      if (!nextPassword) throw new Error("password is required");

      // 定位目标用户；不存在则报错。
      const user = usersByUsername.get(normalizedUsername);
      if (!user) throw new Error("user not found");

      // 这里复用 password.ts 的哈希逻辑，确保测试环境与生产一致。
      const { hashPassword } = await import("./auth/password");
      // 计算新的 passwordHash 并回写。
      const nextPasswordHash = await hashPassword(nextPassword);

      user.passwordHash = nextPasswordHash;
      usersByUsername.set(normalizedUsername, user);
      return user;
    },
    async assignWorkspaces(username, workspaces) {
      const normalized = normalizeUsername(username);
      const user = usersByUsername.get(normalized);
      if (!user) throw new Error("user not found");

      const seen = new Set<string>();
      user.workspaces = (workspaces ?? []).map(String).map((w) => w.trim()).filter(Boolean).filter((w) => {
        if (seen.has(w)) return false;
        seen.add(w);
        return true;
      });
      return user;
    },
    async listUsers() {
      return [...usersByUsername.values()];
    },
  };
}

function createInMemoryUserWorkspaceStore(): UserWorkspaceStore {
  // 用户工作目录内存仓库：测试默认值，避免依赖真实文件系统。
  const workspaceDirsByUsername = new Map<string, string[]>();
  const normalizeUsername = (username: string) => String(username ?? "").trim();

  return {
    async listUserWorkspaceDirs(username) {
      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) return [];

      const workspaceDirs = workspaceDirsByUsername.get(normalizedUsername) ?? [];
      return [...workspaceDirs];
    },
    async replaceUserWorkspaceDirs(username, workspaceDirs) {
      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) throw new Error("username is required");

      // 内存仓库仅做去重和绝对路径化，与文件仓库行为保持一致。
      const seen = new Set<string>();
      const normalizedWorkspaceDirs = (workspaceDirs ?? [])
        .map((workspaceDir) => path.resolve(String(workspaceDir ?? "").trim()))
        .filter(Boolean)
        .filter((workspaceDir) => {
          if (seen.has(workspaceDir)) return false;
          seen.add(workspaceDir);
          return true;
        });
      workspaceDirsByUsername.set(normalizedUsername, normalizedWorkspaceDirs);
      return [...normalizedWorkspaceDirs];
    },
  };
}

function createInMemoryUserSettingsStore(): UserSettingsStore {
  // 用户配置内存仓库：测试默认值，避免依赖真实数据库。
  const settingsByUsername = new Map<string, ReturnType<typeof normalizeUserSettings>>();
  const normalizeUsername = (username: string) => String(username ?? "").trim();

  return {
    async getUserSettings(username) {
      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) return normalizeUserSettings(null);
      return normalizeUserSettings(settingsByUsername.get(normalizedUsername) ?? null);
    },
    async replaceUserSettings(username, settings) {
      const normalizedUsername = normalizeUsername(username);
      if (!normalizedUsername) throw new Error("username is required");
      const normalizedSettings = normalizeUserSettings(settings);
      settingsByUsername.set(normalizedUsername, normalizedSettings);
      return normalizeUserSettings(normalizedSettings);
    },
  };
}

export function createApp(opts: {
  sessionSecret: string;
  startedAtMs?: number;
  getStatusSnapshot?: () => StatusSnapshot;
  codex?: CodexAppServer;
  // MCP CLI：生产环境由 index.ts 注入；测试默认不启用。
  codexMcp?: CodexMcpCli | null;
  // 用户仓库：生产环境由 index.ts 注入；测试可注入临时仓库。
  userStore?: UserStore;
  // 用户工作目录仓库：保存用户主动创建/切换的具体 cwd 列表。
  userWorkspaceStore?: UserWorkspaceStore;
  // 用户配置仓库：保存跨端同步的 UI/线程偏好设置。
  userSettingsStore?: UserSettingsStore;
  // 历史查询服务：启用后暴露 `/api/history/*` 路由。
  historyQuery?: HistoryQueryService | null;
}): Express {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // 基础安全头：减少常见浏览器侧攻击面（不影响 API/前端功能）。
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });

  const userStore = opts.userStore ?? createInMemoryUserStore();
  const userWorkspaceStore = opts.userWorkspaceStore ?? createInMemoryUserWorkspaceStore();
  const userSettingsStore = opts.userSettingsStore ?? createInMemoryUserSettingsStore();
  const adminBootstrap = bootstrapAdmin(userStore);
  const threadListServerCache = createThreadListServerCache<CodexThreadListItem>();
  const listThreadsWithServerCache = async (): Promise<CodexThreadListItem[]> => {
    const cachedThreads = threadListServerCache.get();
    if (cachedThreads) return cachedThreads;
    const latestThreads = await opts.codex!.listThreads();
    threadListServerCache.set(latestThreads);
    return latestThreads;
  };
  const clearThreadListServerCache = (): void => {
    threadListServerCache.clear();
  };

  // 登录限流：按 IP + username 做简单窗口限制，降低暴力破解风险（每 app 实例独立）。
  const loginRateWindowMs = 30_000;
  const loginRateMaxAttempts = 20;
  const loginAttemptsByKey = new Map<string, { count: number; resetAtMs: number }>();
  const getLoginRateKey = (req: Request, username: string): string => {
    const xfwd = typeof req.headers["x-forwarded-for"] === "string" ? req.headers["x-forwarded-for"] : "";
    const ip = xfwd.split(",")[0]?.trim() || String((req.socket as any)?.remoteAddress ?? "unknown");
    return `${ip}::${username}`;
  };
  const checkAndBumpLoginAttempt = (key: string): boolean => {
    const nowMs = Date.now();
    // best-effort 清理过期 entry，避免长时间运行导致内存增长。
    if (loginAttemptsByKey.size > 10_000) {
      for (const [k, v] of loginAttemptsByKey.entries()) {
        if (nowMs >= v.resetAtMs) loginAttemptsByKey.delete(k);
      }
    }
    const existing = loginAttemptsByKey.get(key);
    if (!existing || nowMs >= existing.resetAtMs) {
      loginAttemptsByKey.set(key, { count: 1, resetAtMs: nowMs + loginRateWindowMs });
      return false;
    }
    existing.count += 1;
    return existing.count > loginRateMaxAttempts;
  };

  const startedAtMs = opts.startedAtMs ?? Date.now();
  const webDist = path.resolve(__dirname, "..", "..", "web", "dist");

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/status", (_req, res) => {
    const nowMs = Date.now();
    const snapshot = opts.getStatusSnapshot?.() ?? {};
    const webUiVersion = getWebUiVersion(webDist);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      nowMs,
      server: { pid: process.pid, startedAtMs, uptimeMs: Math.max(0, nowMs - startedAtMs) },
      webUi: { version: webUiVersion },
      ...snapshot,
    });
  });

  app.get("/api/auth/bootstrap-admin/status", (req, res) => {
    void (async () => {
      // 等待 bootstrap 完成，避免 setup/status 与 bootstrap 并发导致用户仓库写入冲突。
      await adminBootstrap;

      // 读取 admin 初始化状态：用于前端决定是否展示“首次设置密码”入口。
      const state = await readAdminInitState(userStore);
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, ...state });
    })().catch((err) => {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    });
  });

  app.post("/api/auth/bootstrap-admin/setup", (req, res) => {
    void (async () => {
      // 等待 bootstrap 完成，避免 setup/status 与 bootstrap 并发导致用户仓库写入冲突。
      await adminBootstrap;

      // setup 请求体：只关心新密码字段（前端可做二次确认校验）。
      const body = (req.body ?? {}) as any;
      const username = body.username;
      const password = body.password;

      const result = await setupAdminPassword({ store: userStore, username, password });
      if (!result.ok) {
        if (result.status === "already_configured") {
          res.status(409).json({ ok: false, error: "already_configured" });
          return;
        }
        if (result.status === "invalid_username") {
          res.status(400).json({ ok: false, error: "invalid_request", details: result.details });
          return;
        }
        res.status(400).json({ ok: false, error: "invalid_request", details: result.details });
        return;
      }

      // 初始化成功后直接建立会话 cookie，避免用户再手动登录一次。
      const secure = isSecureRequest(req);
      const sessionUsername = String(result.user.username ?? "").trim() || "admin";
      const cookieValue = createSessionCookieValue({ username: sessionUsername, role: "admin" }, opts.sessionSecret);
      res.setHeader("Set-Cookie", buildSessionSetCookieHeader(cookieValue, { maxAgeSeconds: DEFAULT_SESSION_TTL_SECONDS, secure }));
      res.json({ ok: true, status: result.status });
    })().catch((err) => {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    });
  });

  app.post("/api/auth/login", (req, res) => {
    void (async () => {
      await adminBootstrap;

      const body = (req.body ?? {}) as any;
      const username = String(body.username ?? "").trim();
      const password = String(body.password ?? "");
      if (!username || !password) {
        res.status(401).json({ ok: false, error: "invalid_credentials" });
        return;
      }

      const rateLimitKey = getLoginRateKey(req, username);
      const limited = checkAndBumpLoginAttempt(rateLimitKey);
      if (limited) {
        res.status(429).json({ ok: false, error: "rate_limited" });
        return;
      }

      const user = await userStore.getUserByUsername(username);
      if (!user) {
        res.status(401).json({ ok: false, error: "invalid_credentials" });
        return;
      }

      const ok = await verifyPassword(password, user.passwordHash);
      if (!ok) {
        res.status(401).json({ ok: false, error: "invalid_credentials" });
        return;
      }

      // 成功登录后清理该 key，避免正常用户被之前失败尝试影响。
      loginAttemptsByKey.delete(rateLimitKey);

      const secure = isSecureRequest(req);
      const cookieValue = createSessionCookieValue({ username: user.username, role: user.role }, opts.sessionSecret);
      res.setHeader("Set-Cookie", buildSessionSetCookieHeader(cookieValue, { maxAgeSeconds: DEFAULT_SESSION_TTL_SECONDS, secure }));
      res.json({ ok: true });
    })().catch((err) => {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    });
  });

  app.post("/api/auth/logout", (req, res) => {
    const secure = isSecureRequest(req);
    res.setHeader("Set-Cookie", buildSessionClearCookieHeader({ secure }));
    res.json({ ok: true });
  });

  app.get("/api/auth/me", (req, res) => {
    void (async () => {
      const cookies = parseCookieHeader(req.headers.cookie);
      const raw = cookies[SESSION_COOKIE_NAME];
      const session = raw ? verifySessionCookieValueWithRole(raw, opts.sessionSecret) : null;
      if (!session) {
        res.status(401).json({ ok: false, error: "unauthorized" });
        return;
      }

      const stored = await userStore.getUserByUsername(session.username);
      const role: UserRole = stored?.role ?? session.role ?? (session.username === "admin" ? "admin" : "member");
      const storedWorkspaces = stored?.workspaces ?? [];
      // 原始分配目录：仅用于前端提示“已分配但未生效”，不参与本接口鉴权判定。
      const assignedWorkspaces = storedWorkspaces;
      // 返回给前端的工作区列表必须是“当前用户实际可用”的工作区：
      // - member：由管理员分配 workspaces；
      // - admin：默认授权根目录为 `/`（右模糊/前缀匹配可覆盖所有路径）；若用户数据中显式配置了 workspaces，则以其为准。
      const access = resolveAllowedRootsForUser({ role, workspaces: storedWorkspaces });
      const workspaces = access.allowAnyRoot ? (storedWorkspaces.length ? storedWorkspaces : ["/"]) : access.roots;

      // 兼容旧版前端：保留 `user` 字段为 string。
      // 对外返回给前端的路径列表：剥离 Windows `\\?\` 前缀，避免 UI 展示异常。
      const sanitizedWorkspaces = workspaces.map((workspacePath) => stripWindowsVerbatimPathPrefix(String(workspacePath ?? "")));
      const sanitizedAssignedWorkspaces = assignedWorkspaces.map((workspacePath) => stripWindowsVerbatimPathPrefix(String(workspacePath ?? "")));
      res.json({
        ok: true,
        user: session.username,
        username: session.username,
        role,
        workspaces: sanitizedWorkspaces,
        assignedWorkspaces: sanitizedAssignedWorkspaces,
      });
    })().catch((err) => {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    });
  });

  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    if (req.path === "/status") return next();
    if (req.path.startsWith("/auth/")) return next();
    return requireAuth(opts.sessionSecret, userStore)(req, res, next);
  });

  app.use("/api/admin", createUserAdminRoutes({ userStore }));
  app.use("/api/admin/mcp", createMcpAdminRoutes({ codexMcp: opts.codexMcp ?? null }));
  app.use("/api/workspaces", createUserWorkspaceRoutes({ userWorkspaceStore }));
  app.use("/api/user-settings", createUserSettingsRoutes({ userSettingsStore }));

  const uploadHandler = async (req: Request, res: any) => {
    const username = String((req as any).user?.username ?? "").trim();
    if (!username) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    try {
      const result = await receiveAttachmentUpload(req, { username, maxBytes: getWebMaxUploadBytes() });
      res.json({ ok: true, ...result });
    } catch (err) {
      const e = err as any;
      const status = typeof e?.status === "number" && Number.isFinite(e.status) ? Math.floor(e.status) : 400;
      res.status(status).json({ ok: false, error: "upload_failed", details: String(e?.message ?? err) });
    }
  };

  app.post("/api/uploads/attachment", uploadHandler);
  // Back-compat for older UIs.
  app.post("/api/uploads/image", uploadHandler);

  app.get("/api/uploads/:filename", async (req, res) => {
    const username = String((req as any).user?.username ?? "").trim();
    if (!username) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    const raw = String(req.params.filename ?? "");
    const filename = sanitizeUploadedFilename(raw);
    if (!filename) {
      res.status(404).end();
      return;
    }

    const { dir } = getUserUploadsDir(username);
    const fullPath = path.join(dir, filename);

    try {
      const st = await fs.promises.stat(fullPath);
      if (!st.isFile()) {
        res.status(404).end();
        return;
      }
    } catch {
      res.status(404).end();
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${filename.replace(/\"/g, "")}"`);
    res.sendFile(fullPath);
  });

  app.get("/api/config", async (_req, res) => {
    const approvalPolicy = getCodexApprovalPolicy();
    const sandboxMode = getCodexSandboxMode();
    const historyPageLimit = getWebHistoryPageLimit();

    let model: string | null = null;
    let reasoningEffort: string | null = null;

    if (opts.codex) {
      try {
        const [collabRes, modelRes] = await Promise.allSettled([opts.codex.listCollaborationModes(), opts.codex.listModels()]);

        const collabData = collabRes.status === "fulfilled" ? collabRes.value : null;
        const collabItems = Array.isArray((collabData as any)?.data) ? ((collabData as any).data as any[]) : [];
        const lowerIncludes = (s: unknown, needle: string) => String(s ?? "").toLowerCase().includes(needle);
        const defaultCollab =
          collabItems.find((m) => m && typeof m === "object" && (m as any).mode === "default") ??
          collabItems.find((m) => m && typeof m === "object" && lowerIncludes((m as any).name, "default")) ??
          null;
        const collabModel = String((defaultCollab as any)?.model ?? "").trim();
        const collabEffortRaw = (defaultCollab as any)?.reasoning_effort;
        const collabEffort = typeof collabEffortRaw === "string" ? collabEffortRaw.trim() : collabEffortRaw ?? null;
        if (collabModel) model = collabModel;
        if (typeof collabEffort === "string" && collabEffort.trim()) reasoningEffort = collabEffort.trim();

        const modelData = modelRes.status === "fulfilled" ? modelRes.value : null;
        const modelItems = Array.isArray((modelData as any)?.data) ? ((modelData as any).data as any[]) : [];
        const defaultModel =
          modelItems.find((m) => m && typeof m === "object" && Boolean((m as any).isDefault)) ??
          modelItems.find((m) => m && typeof m === "object" && String((m as any).id ?? "").toLowerCase().includes("default")) ??
          null;
        if (!model) {
          const fallbackModel = String((defaultModel as any)?.model ?? (defaultModel as any)?.id ?? "").trim();
          if (fallbackModel) model = fallbackModel;
        }
        if (!reasoningEffort) {
          const d = String((defaultModel as any)?.defaultReasoningEffort ?? "").trim();
          if (d) reasoningEffort = d;
        }
      } catch {
        // Best-effort only: still return env-derived defaults below.
      }
    }

    // Security: avoid leaking server directory structure (e.g. CODEX_CWD) to clients.
    res.json({ approvalPolicy, sandboxMode, model, reasoningEffort, historyPageLimit });
  });

  app.get("/api/cwd/suggest", async (req, res) => {
    const q = typeof (req.query as any)?.q === "string" ? String((req.query as any).q) : "";
    const limit = typeof (req.query as any)?.limit === "string" ? Number((req.query as any).limit) : undefined;
    const access = resolveAllowedRootsForUser((req as any).user);
    if (!access.allowAnyRoot && !access.roots.length) {
      res.status(403).json({ ok: false, error: "path_not_allowed" });
      return;
    }
    try {
      const suggestions = await suggestCwds({
        query: q,
        limit,
        allowAnyRoot: access.allowAnyRoot,
        allowedRoots: access.allowAnyRoot ? undefined : access.roots,
      });
      res.json({ ok: true, suggestions });
    } catch (err) {
      if (err instanceof CwdSuggestError) {
        const status = err.code === "path_not_allowed" ? 403 : 400;
        res.status(status).json({ ok: false, error: err.code });
        return;
      }
      res.status(500).json({ ok: false, error: "request_failed" });
    }
  });

  app.get("/api/model/list", async (_req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    try {
      const result = await opts.codex.listModels();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.get("/api/experimental/list", async (_req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    try {
      const result = await opts.codex.listExperimentalFeatures();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.get("/api/collaboration/list", async (_req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    try {
      const result = await opts.codex.listCollaborationModes();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/experimental/set", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    if (!isAdminRole((req as any).user?.role)) {
      res.status(403).json({ ok: false, error: "forbidden" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const name = String(body.name ?? "").trim();
    const enabled = Boolean(body.enabled);
    if (!name) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }

    try {
      const result = await opts.codex.setConfigValue({ keyPath: `features.${name}`, value: enabled, mergeStrategy: "replace" });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.get("/api/skills/list", async (_req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    try {
      const result = await opts.codex.listSkills();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/skills/set", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    if (!isAdminRole((req as any).user?.role)) {
      res.status(403).json({ ok: false, error: "forbidden" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const skillPath = String(body.path ?? "").trim();
    const enabled = Boolean(body.enabled);
    if (!skillPath) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }

    try {
      const result = await opts.codex.setSkillEnabled({ path: skillPath, enabled });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.get("/api/thread/list", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }

    const user = (req as any).user as Pick<StoredUser, "role" | "workspaces"> | undefined;
    if (!user) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    const requestedCwd = typeof (req.query as any)?.cwd === "string" ? String((req.query as any).cwd) : "";
    let workspaceFilterCwd: string | null = null;
    try {
      workspaceFilterCwd = await resolveThreadListWorkspaceFilter(requestedCwd, user);
    } catch {
      logCwdSwitch({
        event: "http_thread_list_filter_rejected",
        username: String((req as any).user?.username ?? "").trim(),
        role: user.role,
        requestedCwd,
        workspacesCount: user.workspaces.length,
      });
      // 统一返回 path_not_allowed，避免暴露目录是否存在等细节。
      res.status(403).json({ ok: false, error: "path_not_allowed" });
      return;
    }

    try {
      if (requestedCwd.trim()) {
        logCwdSwitch({
          event: "http_thread_list_filter",
          username: String((req as any).user?.username ?? "").trim(),
          role: user.role,
          requestedCwd,
          workspaceFilterCwd,
          workspacesCount: user.workspaces.length,
        });
      }
      const routingSnapshot = await userStore
        .listUsers()
        .then((users) => buildWorkspaceRoutingSnapshot(users))
        .catch(() => null);
      const threads = await listThreadsWithServerCache();
      const visibleThreads = threads.filter((thread) =>
        shouldIncludeThreadForList({
          thread,
          user,
          workspaceFilterCwd,
          routingSnapshot,
        }),
      );
      // 对外返回给前端的线程列表：剥离 Windows `\\?\` 前缀，避免 UI 展示与路径比较异常。
      const sanitizedThreads = visibleThreads.map((thread) => sanitizeThreadForClient(thread) as CodexThreadListItem);
      res.setHeader("Cache-Control", "no-store");
      res.json({ ok: true, threads: sanitizedThreads, cwd: workspaceFilterCwd });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  // 线程写接口统一鉴权：member 必须在其分配 workspaces 内操作 thread.cwd。
  // 说明：历史/线程接口会高频触发该校验；为避免每次都走 codex.readThread + fs.stat/realpath，
  // 这里做一个短 TTL 的 per-user/per-thread 缓存（缓存命中后直接放行）。
  const THREAD_ACCESS_CACHE_TTL_MS = 30_000;
  const THREAD_ACCESS_CACHE_MAX_PER_USER = 500;
  type ThreadAccessCacheEntry = {
    ts: number;
    workspacesKey: string;
  };
  const threadAccessCacheByUsername = new Map<string, Map<string, ThreadAccessCacheEntry>>();

  const resolveUserWorkspacesKey = (user: any): string => {
    const rawWorkspaces = Array.isArray(user?.workspaces) ? (user.workspaces as unknown[]) : [];
    // workspacesKey：用于在“用户被重新分配工作区”时自动失效缓存（同一 username 下的权限可能变更）。
    return rawWorkspaces.map((w) => String(w ?? "").trim()).filter(Boolean).sort().join("|");
  };

  const requireThreadAccess = async (req: Request, res: any, threadId: string): Promise<boolean> => {
    const user = (req as any).user;
    if (!user) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return false;
    }

    try {
      const username = String(user.username ?? "").trim();
      const nowMs = Date.now();

      // 非 admin：优先走缓存，减少对 codex/app-server 与文件系统的重复访问。
      if (username && !isAdminRole(user.role)) {
        const workspacesKey = resolveUserWorkspacesKey(user);
        const cacheForUser = threadAccessCacheByUsername.get(username);
        const cached = cacheForUser?.get(threadId);
        if (
          cached &&
          cached.workspacesKey === workspacesKey &&
          Number.isFinite(cached.ts) &&
          nowMs - cached.ts < THREAD_ACCESS_CACHE_TTL_MS
        ) {
          return true;
        }
      }

      await assertThreadAllowedForUser({ threadId, user, codex: opts.codex! });

      if (username && !isAdminRole(user.role)) {
        const workspacesKey = resolveUserWorkspacesKey(user);
        const cacheForUser = threadAccessCacheByUsername.get(username) ?? new Map<string, ThreadAccessCacheEntry>();
        threadAccessCacheByUsername.set(username, cacheForUser);
        // best-effort 限制缓存大小，避免长时间运行导致内存增长。
        if (cacheForUser.size > THREAD_ACCESS_CACHE_MAX_PER_USER) cacheForUser.clear();
        cacheForUser.set(threadId, { ts: nowMs, workspacesKey });
      }
      return true;
    } catch {
      // 不区分 thread 不存在 / 越权等细节，避免信息泄露。
      res.status(403).json({ ok: false, error: "forbidden" });
      return false;
    }
  };

  // fallbackHistoryQuery：当 `opts.historyQuery` 未注入/不支持 file-changes 时，按需直连 SQLite 读取 file_change_entries 索引表。
  // 说明：用于解决“历史已落库，但部署未启用 /api/history 或注入的 HistoryQueryService 版本较旧”的兼容问题。
  let fallbackHistoryQuery: HistoryQueryService | null = null;
  // fallbackHistoryQueryInitError：记录初始化失败原因，避免每次请求都重复尝试打开 DB。
  let fallbackHistoryQueryInitError: string | null = null;

  // 获取 fallbackHistoryQuery：按需创建，避免每次请求都打开 SQLite DB。
  const resolveFallbackHistoryQuery = (): HistoryQueryService | null => {
    if (fallbackHistoryQuery) return fallbackHistoryQuery;
    if (fallbackHistoryQueryInitError) return null;

    try {
      // historyDbPath：SQLite 历史库路径（与 index.ts 创建 history runtime 的 dbPath 一致）。
      const historyDbPath = getWebHistoryDbPath();
      // historyStore：SQLite history store（包含 file_change_entries 索引表）。
      const historyStore = createSqliteHistoryStore({ dbPath: historyDbPath });
      // historyQuery：复用 query service 的聚合逻辑，避免在路由里重复拼装 items。
      const historyQuery = createHistoryQueryService({ store: historyStore });
      fallbackHistoryQuery = historyQuery;
      return fallbackHistoryQuery;
    } catch (err) {
      fallbackHistoryQueryInitError = String((err as any)?.message ?? err ?? "init failed");
      return null;
    }
  };

  /**
   * 判断是否应当对某些 history 查询错误进行 fallback：
   * - worker 进程崩溃/退出；
   * - worker client 已关闭；
   * - worker 请求超时（避免卡死导致历史不可用）。
   */
  const shouldFallbackHistoryQueryError = (error: unknown): boolean => {
    const message = String((error as any)?.message ?? error ?? "");
    if (!message) return false;
    if (message.includes("history worker is closed")) return true;
    if (message.includes("history worker closed")) return true;
    if (message.includes("history worker exited")) return true;
    if (message.includes("history worker request timeout")) return true;
    return false;
  };

  // 历史读取接口：复用线程访问权限校验，避免绕过现有工作区隔离规则。
  if (opts.historyQuery) {
    const injectedHistoryQuery = opts.historyQuery;
    // resilientHistoryQuery：当注入的 query（通常为 worker pool）不可用时，按需回退主线程直连 SQLite。
    const resilientHistoryQuery: HistoryQueryService = {
      async listMessages(input) {
        try {
          return await injectedHistoryQuery.listMessages(input);
        } catch (err) {
          if (!shouldFallbackHistoryQueryError(err)) throw err;
          const fallback = resolveFallbackHistoryQuery();
          if (!fallback) throw err;
          return fallback.listMessages(input);
        }
      },
      async getMessageDiff(input) {
        try {
          // injectedHistoryQuery.getMessageDiff：worker query 可能实现也可能未实现。
          const fn = injectedHistoryQuery.getMessageDiff;
          if (typeof fn === "function") return await fn(input);
          const fallback = resolveFallbackHistoryQuery();
          if (!fallback || typeof fallback.getMessageDiff !== "function") return null;
          return fallback.getMessageDiff(input);
        } catch (err) {
          if (!shouldFallbackHistoryQueryError(err)) throw err;
          const fallback = resolveFallbackHistoryQuery();
          if (!fallback || typeof fallback.getMessageDiff !== "function") throw err;
          return fallback.getMessageDiff(input);
        }
      },
      // listThreadFileChanges：优先注入（若有）；否则回退到 sqlite query（若可用）。
      async listThreadFileChanges(threadId) {
        const injectedFn = injectedHistoryQuery.listThreadFileChanges;
        if (typeof injectedFn === "function") return injectedFn(threadId);
        const fallback = resolveFallbackHistoryQuery();
        if (!fallback || typeof fallback.listThreadFileChanges !== "function") return [];
        return fallback.listThreadFileChanges(threadId);
      },
    };

    app.use(
      "/api/history",
      createHistoryRoutes({
        historyQuery: resilientHistoryQuery,
        requireThreadAccess,
      }),
    );

    // 兼容别名：部分旧前端/反代环境使用 `/history/*`（无 `/api` 前缀）。
    app.use(
      "/history",
      // 兼容别名同样需要鉴权中间件，否则 `req.user` 为空会导致 401。
      // 注意：这里不需要放行 health/status/auth 等路径（与 `/api/history` 不同），因为该别名仅用于历史查询接口。
      (req, res, next) => requireAuth(opts.sessionSecret, userStore)(req, res, next),
      createHistoryRoutes({
        historyQuery: resilientHistoryQuery,
        requireThreadAccess,
      }),
    );
  }

  // file-changes 别名接口：部分部署环境可能未转发 `/api/history/*`，这里提供 `/api/thread/*` 前缀下的等价入口。
  app.get("/api/thread/:threadId/file-changes", async (req, res) => {
    const threadId = String(req.params.threadId ?? "").trim();
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }

    // historyQuery：优先注入的 query；否则回退直连 SQLite 的 fallback query。
    const injected = opts.historyQuery ?? null;
    const historyQuery =
      injected && typeof injected.listThreadFileChanges === "function" ? injected : resolveFallbackHistoryQuery();
    if (!historyQuery || typeof historyQuery.listThreadFileChanges !== "function") {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }

    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const items = await Promise.resolve(historyQuery.listThreadFileChanges(threadId));
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  /**
   * 发送一条用户输入（submit turn），通过 HTTP 触发 codex 执行。
   * 注意：该接口只负责“触发执行 + 立即返回”，后续流式输出仍由 WS 通道推送到前端。
   */
  app.post("/api/thread/submit", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }

    const user = (req as any).user as Pick<StoredUser, "username" | "role" | "workspaces"> | undefined;
    if (!user) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    const text = typeof body.text === "string" ? body.text : "";
    const clientMessageId = String(body.clientMessageId ?? "").trim();
    if (!threadId || !text.trim()) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }

    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;

      const requestedApprovalPolicy = body.approvalPolicy;
      const requestedSandbox = body.sandbox;

      // turn 级别的执行策略必须按角色收敛，避免 member 通过 API 提升权限。
      const approvalPolicy =
        typeof requestedApprovalPolicy === "string" && requestedApprovalPolicy.trim()
          ? coerceApprovalPolicyForUser({
              userRole: user.role,
              requested: requestedApprovalPolicy,
              fallback: getCodexApprovalPolicy(),
            })
          : undefined;
      const sandbox =
        typeof requestedSandbox === "string" && requestedSandbox.trim()
          ? coerceSandboxModeForUser({
              userRole: user.role,
              requested: requestedSandbox,
              fallback: getCodexSandboxMode(),
            })
          : undefined;

      const effort =
        typeof body.effort === "string"
          ? body.effort
          : typeof body.reasoningEffort === "string"
            ? body.reasoningEffort
            : undefined;

      const turnOpts = {
        model: typeof body.model === "string" ? body.model : undefined,
        effort,
        approvalPolicy,
        sandbox,
        collaborationMode: body.collaborationMode && typeof body.collaborationMode === "object" ? body.collaborationMode : undefined,
      } as const;

      await opts.codex.startTurn(threadId, text, turnOpts);
      res.json({ ok: true, threadId, clientMessageId: clientMessageId || undefined });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String((err as any)?.message ?? err) });
    }
  });

  app.post("/api/thread/name/set", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    const name = String(body.name ?? "").trim();
    if (!threadId || !name) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.setThreadName({ threadId, name });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/review/start", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    const target = body.target ?? { type: "uncommittedChanges" };
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.startReview({ threadId, target });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/thread/compact/start", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.startCompact({ threadId });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/thread/fork", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.forkThread({ threadId });
      const thread = (result as any)?.thread ?? result;
      const forkedId = String((thread as any)?.id ?? "");
      const sanitizedThread = sanitizeThreadForClient(thread);
      clearThreadListServerCache();
      res.json({ ok: true, threadId: forkedId || undefined, thread: sanitizedThread });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/thread/archive", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.archiveThread({ threadId });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/thread/unarchive", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    if (!threadId) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.unarchiveThread({ threadId });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  app.post("/api/thread/rollback", async (req, res) => {
    if (!opts.codex) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    const body = (req.body ?? {}) as any;
    const threadId = String(body.threadId ?? "").trim();
    const numTurns = Number(body.numTurns ?? 0);
    if (!threadId || !Number.isFinite(numTurns) || numTurns < 1) {
      res.status(400).json({ ok: false, error: "invalid_request" });
      return;
    }
    try {
      if (!(await requireThreadAccess(req, res, threadId))) return;
      const result = await opts.codex.rollbackThread({ threadId, numTurns: Math.floor(numTurns) });
      clearThreadListServerCache();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    }
  });

  // API 路由兜底：未命中的 `/api/*` 统一返回 JSON 404，避免落到 HTML SPA fallback。
  app.use("/api", (_req, res) => {
    res.status(404).json({ ok: false, error: "not_found" });
  });

  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { index: false }));
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  return app;
}

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = String(req.headers["x-forwarded-proto"] ?? "");
  return xfProto.toLowerCase() === "https";
}

function sanitizeUploadedFilename(input: string): string | null {
  const name = input.trim();
  if (!name) return null;
  if (name.includes("/") || name.includes("\\") || name.includes("\0")) return null;
  // Only allow our generated names.
  if (!/^(?:img|att)-\d{13}-[a-f0-9]{16}(?:\.[a-z0-9]{1,10})?$/i.test(name)) return null;
  return name;
}

function isPathWithinRoot(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  if (!rel) return true;
  if (rel.startsWith("..")) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

function getUserUploadsDir(username: string): { dir: string; withinCodexCwd: boolean } {
  // 用户名只保留安全字符，避免目录穿越和非法文件名。
  // Keep only safe chars in username to avoid traversal/invalid paths.
  const safeUser = username.replace(/[^a-zA-Z0-9._-]/g, "_") || "user";
  // 计算 Codex 工作目录和上传根目录，用于回传“是否在 Codex CWD 内”标记。
  // Resolve Codex cwd and upload base dir to compute `withinCodexCwd`.
  const codexCwd = path.resolve(getCodexCwd());
  const uploadBaseDir = path.resolve(getWebUploadBaseDir());
  const withinCodexCwd = isPathWithinRoot(codexCwd, uploadBaseDir);
  // 每个用户隔离子目录，避免命名冲突。
  // Per-user subdirectory isolation to avoid collisions.
  const dir = path.join(uploadBaseDir, safeUser);
  return { dir, withinCodexCwd };
}

function safeExtFromFilename(filename: string): string {
  const ext = path.extname(filename || "").toLowerCase();
  if (!ext) return "";
  if (ext.length > 12) return "";
  if (!/^\.[a-z0-9]+$/.test(ext)) return "";
  return ext;
}

function getWebUiVersion(webDist: string): string | null {
  const indexPath = path.join(webDist, "index.html");
  try {
    const stat = fs.statSync(indexPath);
    if (!stat.isFile()) return null;
    return `${Math.floor(stat.mtimeMs)}-${stat.size}`;
  } catch {
    return null;
  }
}

async function receiveAttachmentUpload(req: Request, opts: { username: string; maxBytes: number }): Promise<{
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  localPath: string;
  apiUrl: string;
  withinCodexCwd: boolean;
}> {
  type SavedUpload = { filename: string; originalName: string; mime: string; size: number; localPath: string; apiUrl: string };

  const contentType = String(req.headers["content-type"] ?? "");
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw Object.assign(new Error("expected multipart/form-data"), { status: 415 });
  }

  const { dir, withinCodexCwd } = getUserUploadsDir(opts.username);
  await fs.promises.mkdir(dir, { recursive: true });

  const bb = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: Math.max(1, Math.floor(opts.maxBytes)) },
  });

  let done = false;
  let fileFound = false;
  let uploadError: any = null;
  let localPathToCleanup: string | null = null;
  let saved: SavedUpload | null = null;
  let writeStream: fs.WriteStream | null = null;
  let writePromise: Promise<void> | null = null;
  let writeReject: ((err: unknown) => void) | null = null;

  const finishWrite = async () => {
    if (!writePromise) return;
    await writePromise;
  };

  const abortWrite = async (err: unknown) => {
    if (done) return;
    done = true;
    uploadError = err;
    if (writeReject) writeReject(err);
    try {
      writeStream?.destroy();
    } catch {
      // ignore
    }
  };

  bb.on(
    "file",
    (
      _fieldname: string,
      file: NodeJS.ReadableStream & { truncated?: boolean },
      info: { filename?: string; mimeType?: string; mimetype?: string },
    ) => {
      fileFound = true;

      const originalName = String((info as any)?.filename ?? "attachment").trim() || "attachment";
      const mime = String((info as any)?.mimeType ?? (info as any)?.mimetype ?? "application/octet-stream").trim().toLowerCase();
      const ext = safeExtFromFilename(originalName);
      const filename = `att-${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
      const localPath = path.join(dir, filename);
      const apiUrl = `/api/uploads/${encodeURIComponent(filename)}`;
      localPathToCleanup = localPath;

      let size = 0;
      writeStream = fs.createWriteStream(localPath, { flags: "wx" });
      writePromise = new Promise<void>((resolve, reject) => {
        writeReject = reject;
        writeStream!.on("error", reject);
        writeStream!.on("finish", resolve);
      });
      // Avoid Node's PromiseRejectionHandledWarning when we intentionally reject early (e.g. size limit).
      writePromise.catch(() => {});

      file.on("data", (chunk: Buffer) => {
        size += Buffer.byteLength(chunk);
      });

      file.on("limit", () => {
        file.unpipe(writeStream!);
        file.resume();
        void abortWrite(Object.assign(new Error("file too large"), { status: 413 }));
      });

      file.on("error", (err: Error) => {
        void abortWrite(err);
      });

      file.on("end", () => {
        if ((file as any).truncated) {
          void abortWrite(Object.assign(new Error("file too large"), { status: 413 }));
          return;
        }
        saved = { filename, originalName, mime, size, localPath, apiUrl };
      });

      file.pipe(writeStream);
    },
  );

  try {
    const result = await new Promise<SavedUpload | null>((resolve, reject) => {
      bb.on("error", reject);
      bb.on("finish", () => resolve(saved));
      req.pipe(bb);
    });

    await finishWrite();

    if (uploadError) throw uploadError;

    if (!fileFound || !result) {
      throw Object.assign(new Error("no file uploaded"), { status: 400 });
    }

    if (result.size <= 0) {
      throw Object.assign(new Error("empty upload"), { status: 400 });
    }

    localPathToCleanup = null;
    return { ...result, withinCodexCwd };
  } catch (err) {
    if (localPathToCleanup) {
      try {
        await fs.promises.unlink(localPathToCleanup);
      } catch {
        // ignore
      }
    }
    throw err;
  }
}
