import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { requireAdmin } from "../auth/requireAdmin";
import type { UserStore } from "../auth/userStore";
import type { PublicUser, StoredUser, UserRole } from "../auth/userTypes";
import { ensureDirectoryExists } from "../workspace/fsSafeMkdir";
import { stripWindowsVerbatimPathPrefix } from "../workspace/windowsVerbatimPath";

type CreateUserAdminRoutesOptions = {
  // 用户仓库：由 app.ts 注入，路由层只负责鉴权与输入校验。
  userStore: UserStore;
};

function toPublicUser(user: StoredUser): PublicUser {
  const { passwordHash: _passwordHash, ...rest } = user;
  // 对外返回给前端的工作区列表：剥离 Windows `\\?\` 前缀，避免 UI 展示异常。
  const sanitizedWorkspaces = (rest.workspaces ?? []).map((workspacePath) => stripWindowsVerbatimPathPrefix(String(workspacePath ?? "")));
  return { ...rest, workspaces: sanitizedWorkspaces };
}

function normalizeUsername(username: unknown): string {
  return String(username ?? "").trim();
}

function normalizeRole(role: unknown): UserRole {
  return String(role ?? "").trim() === "admin" ? "admin" : "member";
}

function normalizeWorkspaceList(workspaces: unknown): string[] {
  const input = Array.isArray(workspaces) ? workspaces : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of input) {
    const trimmed = String(w ?? "").trim();
    if (!trimmed) continue;
    // 入库前剥离 Windows `\\?\` 前缀，避免持久化 verbatim 形式。
    const sanitizedWorkspacePath = stripWindowsVerbatimPathPrefix(trimmed);
    const resolved = path.resolve(sanitizedWorkspacePath);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

async function ensureWorkspaceDirectoriesExist(workspaces: string[]): Promise<void> {
  for (const workspacePath of workspaces) {
    // 分配路径不存在时自动创建，保证“分配即可用”。
    // 兼容 Windows：盘符根目录（如 `C:\`）已存在时，不应执行 mkdir，否则可能触发 EPERM。
    try {
      await ensureDirectoryExists(fs, workspacePath);
    } catch (error: any) {
      const message = String(error?.message ?? "");
      if (message.startsWith("cwd is not a directory:")) {
        throw new Error(`workspace is not a directory: ${workspacePath}`);
      }
      throw error;
    }
  }
}

export function createUserAdminRoutes(opts: CreateUserAdminRoutesOptions): express.Router {
  const router = express.Router();
  router.use(requireAdmin);

  router.get("/users", async (_req, res) => {
    const users = await opts.userStore.listUsers();
    res.json({ ok: true, users: users.map(toPublicUser) });
  });

  router.post("/users", async (req, res) => {
    const body = (req.body ?? {}) as any;
    const username = normalizeUsername(body.username);
    const password = String(body.password ?? "");
    const role = normalizeRole(body.role);

    if (!username || !password) {
      res.status(400).json({ ok: false, error: "invalid_input" });
      return;
    }

    try {
      const created = await opts.userStore.createUser({ username, password, role });
      res.json({ ok: true, user: toPublicUser(created) });
    } catch (err) {
      res.status(400).json({ ok: false, error: "create_failed", details: String(err) });
    }
  });

  router.put("/users/:username/workspaces", async (req, res) => {
    const username = normalizeUsername((req.params as any)?.username);
    const body = (req.body ?? {}) as any;
    const workspaces = normalizeWorkspaceList(body.workspaces);
    if (!username) {
      res.status(400).json({ ok: false, error: "invalid_input" });
      return;
    }

    try {
      await ensureWorkspaceDirectoriesExist(workspaces);
      const updated = await opts.userStore.assignWorkspaces(username, workspaces);
      res.json({ ok: true, user: toPublicUser(updated) });
    } catch (err) {
      res.status(400).json({ ok: false, error: "assign_failed", details: String(err) });
    }
  });

  return router;
}
