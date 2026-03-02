import fs from "node:fs/promises";
import path from "node:path";
import { getCodexCwd } from "../env";
import { isAdminRole } from "../auth/roles";
import type { UserRole } from "../auth/userTypes";
import { stripWindowsVerbatimPathPrefix } from "./windowsVerbatimPath";

export type UserAccessInfo = {
  username: string;
  role: UserRole;
  // 对 member：仅允许在这些工作区内操作；为空表示无任何工作区权限。
  workspaces: string[];
};

export type AllowedRoots = {
  // admin 允许从 `/` 起跳（不受根目录列表限制）。
  allowAnyRoot: boolean;
  // 非 admin 允许访问的根目录列表（已做绝对路径化与去重）。
  roots: string[];
};

// 判断 candidate 是否位于 root 目录之下（含 root 本身）。
export function isPathWithinRoot(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  if (!rel) return true;
  if (rel.startsWith("..")) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

function normalizeRoots(roots: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of roots) {
    const trimmedRoot = String(r ?? "").trim();
    const sanitizedRoot = stripWindowsVerbatimPathPrefix(trimmedRoot);
    const resolved = path.resolve(sanitizedRoot);
    if (!resolved) continue;
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

// 计算用户可访问的根目录：
// - admin：允许从 `/` 起跳；
// - member：仅允许访问被管理员分配的 workspaces（不再与 CODEX_ALLOWED_CWD_ROOTS 取交集）。
export function resolveAllowedRootsForUser(user: Pick<UserAccessInfo, "role" | "workspaces"> | null | undefined): AllowedRoots {
  const role = user?.role;
  if (isAdminRole(role)) {
    return { allowAnyRoot: true, roots: [] };
  }

  const assigned = normalizeRoots(user?.workspaces ?? []);
  return { allowAnyRoot: false, roots: assigned };
}

async function resolveRealpathOrFallback(candidate: string): Promise<string> {
  const rawCandidate = String(candidate ?? "");
  return fs
    .realpath(rawCandidate)
    .then((realpathValue) => stripWindowsVerbatimPathPrefix(realpathValue))
    .catch(() => stripWindowsVerbatimPathPrefix(path.resolve(rawCandidate)));
}

// 校验 cwd 是否在用户允许范围内；返回 canonical（尽力 realpath）后的 cwd。
export async function assertCwdAllowedForUser(opts: { cwd: string; user: Pick<UserAccessInfo, "role" | "workspaces"> }): Promise<string> {
  const base = path.resolve(getCodexCwd());
  const raw = typeof opts.cwd === "string" ? stripWindowsVerbatimPathPrefix(opts.cwd.trim()) : "";
  if (raw.includes("\0")) throw new Error("invalid cwd");

  // 空 cwd 等价于使用默认 CODEX_CWD，保持与历史行为一致。
  const resolved = raw ? (path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(base, raw)) : base;

  let st: any;
  try {
    st = await fs.stat(resolved);
  } catch {
    throw new Error(`cwd not found: ${resolved}`);
  }
  if (!st.isDirectory()) throw new Error(`cwd is not a directory: ${resolved}`);

  const candidateReal = await resolveRealpathOrFallback(resolved);
  const allowed = resolveAllowedRootsForUser(opts.user);
  if (allowed.allowAnyRoot) return candidateReal;

  // 非 admin：必须在管理员分配的工作区根目录内。
  if (!allowed.roots.length) throw new Error(`cwd not allowed: ${candidateReal}`);

  const allowedRootsReal = await Promise.all(allowed.roots.map((r) => resolveRealpathOrFallback(r)));
  const ok = allowedRootsReal.some((root) => isPathWithinRoot(root, candidateReal));
  if (!ok) throw new Error(`cwd not allowed: ${candidateReal}`);

  return candidateReal;
}
