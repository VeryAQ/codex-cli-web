import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { getCodexCwd } from "../env";
import { assertCwdAllowedForUser, isPathWithinRoot, resolveAllowedRootsForUser } from "./accessControl";
import { logCwdSwitch } from "./cwdSwitchLogger";
import { ensureDirectoryExists } from "./fsSafeMkdir";
import { stripWindowsVerbatimPathPrefix } from "./windowsVerbatimPath";
import type { UserWorkspaceStore } from "./userWorkspaceStore";

type CreateUserWorkspaceRoutesOptions = {
  // 用户工作目录仓库：仅存储用户主动保存的具体目录列表。
  userWorkspaceStore: UserWorkspaceStore;
};

function normalizeWorkspaceDirInputs(rawWorkspaceDirs: unknown): string[] {
  const input = Array.isArray(rawWorkspaceDirs) ? rawWorkspaceDirs : [];
  return input.map((dir) => String(dir ?? "").trim()).filter(Boolean);
}

function mapWorkspaceValidationError(error: unknown): { status: number; code: string; details: string } {
  const details = String((error as any)?.message ?? error ?? "invalid workspace dir");
  if (details.includes("cwd not allowed")) {
    return { status: 403, code: "path_not_allowed", details };
  }
  if (details.includes("cwd not found") || details.includes("cwd is not a directory") || details.includes("invalid cwd")) {
    return { status: 400, code: "invalid_workspace_dir", details };
  }
  return { status: 400, code: "invalid_input", details };
}

async function resolveRealpathOrFallback(candidatePath: string): Promise<string> {
  const rawCandidatePath = String(candidatePath ?? "");
  return fs
    .realpath(rawCandidatePath)
    .then((realpathValue) => stripWindowsVerbatimPathPrefix(realpathValue))
    .catch(() => stripWindowsVerbatimPathPrefix(path.resolve(rawCandidatePath)));
}

function resolveRequestedWorkspaceDir(workspaceDir: string): string {
  // 与 accessControl 的 cwd 解析口径保持一致：相对路径基于 CODEX_CWD。
  const baseCwd = path.resolve(getCodexCwd());
  const rawWorkspaceDir = stripWindowsVerbatimPathPrefix(String(workspaceDir ?? "").trim());
  if (rawWorkspaceDir.includes("\0")) throw new Error("invalid cwd");
  if (!rawWorkspaceDir) throw new Error("invalid cwd");
  return path.isAbsolute(rawWorkspaceDir) ? path.resolve(rawWorkspaceDir) : path.resolve(baseCwd, rawWorkspaceDir);
}

async function resolveTargetRealpathByExistingAncestor(targetPath: string): Promise<string> {
  // 为了避免“通过 symlink 越权创建目录”，基于最近存在父目录的 realpath 计算目标真实路径。
  let existingAncestorPath = path.resolve(targetPath);
  while (true) {
    try {
      await fs.stat(existingAncestorPath);
      break;
    } catch {
      const parentPath = path.dirname(existingAncestorPath);
      if (parentPath === existingAncestorPath) break;
      existingAncestorPath = parentPath;
    }
  }

  const existingAncestorRealpath = await resolveRealpathOrFallback(existingAncestorPath);
  const relativeToAncestor = path.relative(existingAncestorPath, path.resolve(targetPath));
  return relativeToAncestor ? path.resolve(existingAncestorRealpath, relativeToAncestor) : existingAncestorRealpath;
}

async function assertWorkspaceCreateTargetAllowed(workspaceDir: string, user: any): Promise<string> {
  const resolvedWorkspaceDir = resolveRequestedWorkspaceDir(workspaceDir);
  const access = resolveAllowedRootsForUser(user);
  if (access.allowAnyRoot) return resolvedWorkspaceDir;
  if (!access.roots.length) throw new Error(`cwd not allowed: ${resolvedWorkspaceDir}`);

  const candidateRealpathBeforeCreate = await resolveTargetRealpathByExistingAncestor(resolvedWorkspaceDir);
  const allowedRootRealpaths = await Promise.all(access.roots.map((rootPath) => resolveRealpathOrFallback(rootPath)));
  const withinAllowedRoots = allowedRootRealpaths.some((rootRealpath) => isPathWithinRoot(rootRealpath, candidateRealpathBeforeCreate));
  if (!withinAllowedRoots) throw new Error(`cwd not allowed: ${candidateRealpathBeforeCreate}`);

  return resolvedWorkspaceDir;
}

async function ensureWorkspaceDirectoryExists(workspaceDir: string, user: any): Promise<void> {
  const allowedTargetWorkspaceDir = await assertWorkspaceCreateTargetAllowed(workspaceDir, user);
  // 路径不存在时自动创建；存在时保持幂等。
  await ensureDirectoryExists(fs, allowedTargetWorkspaceDir);
}

export function createUserWorkspaceRoutes(opts: CreateUserWorkspaceRoutesOptions): express.Router {
  const router = express.Router();

  router.get("/user-created", async (req, res) => {
    const username = String((req as any).user?.username ?? "").trim();
    if (!username) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    const workspaceDirs = await opts.userWorkspaceStore.listUserWorkspaceDirs(username);
    // 对外返回给前端的目录列表：剥离 Windows `\\?\` 前缀，避免 UI 展示异常。
    const sanitizedWorkspaceDirs = workspaceDirs.map((workspaceDir) => stripWindowsVerbatimPathPrefix(String(workspaceDir ?? "")));
    res.json({ ok: true, workspaceDirs: sanitizedWorkspaceDirs });
  });

  router.put("/user-created", async (req, res) => {
    const username = String((req as any).user?.username ?? "").trim();
    const user = (req as any).user;
    if (!username || !user) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }

    const body = (req.body ?? {}) as any;
    if (!Array.isArray(body.workspaceDirs)) {
      res.status(400).json({ ok: false, error: "invalid_input", details: "workspaceDirs must be an array" });
      return;
    }

    try {
      const inputWorkspaceDirs = normalizeWorkspaceDirInputs(body.workspaceDirs);
      const seen = new Set<string>();
      const validatedWorkspaceDirs: string[] = [];
      for (const workspaceDir of inputWorkspaceDirs) {
        // 用户保存目录时路径不存在则自动创建；创建前先做权限边界校验。
        await ensureWorkspaceDirectoryExists(workspaceDir, user);
        // 复用现有访问控制：同时校验目录存在性与用户权限边界，返回 canonical 绝对路径。
        const canonicalWorkspaceDir = await assertCwdAllowedForUser({ cwd: workspaceDir, user });
        if (seen.has(canonicalWorkspaceDir)) continue;
        seen.add(canonicalWorkspaceDir);
        validatedWorkspaceDirs.push(canonicalWorkspaceDir);
      }

      logCwdSwitch({
        event: "http_user_workspace_dirs_put",
        username,
        role: String((user as any)?.role ?? ""),
        requestedWorkspaceDirs: inputWorkspaceDirs,
        canonicalWorkspaceDirs: validatedWorkspaceDirs,
        workspacesCount: Array.isArray((user as any)?.workspaces) ? ((user as any).workspaces as unknown[]).length : 0,
      });

      const workspaceDirs = await opts.userWorkspaceStore.replaceUserWorkspaceDirs(username, validatedWorkspaceDirs);
      // 对外返回给前端的目录列表：剥离 Windows `\\?\` 前缀，避免 UI 展示异常。
      const sanitizedWorkspaceDirs = workspaceDirs.map((workspaceDir) => stripWindowsVerbatimPathPrefix(String(workspaceDir ?? "")));
      res.json({ ok: true, workspaceDirs: sanitizedWorkspaceDirs });
    } catch (error) {
      const mapped = mapWorkspaceValidationError(error);
      res.status(mapped.status).json({ ok: false, error: mapped.code, details: mapped.details });
    }
  });

  return router;
}
