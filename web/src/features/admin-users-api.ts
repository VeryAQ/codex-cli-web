import type { UserRole } from "../types/app";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

export type AdminUser = {
  username: string;
  role: UserRole;
  workspaces: string[];
};

type JsonResponse = { ok?: boolean; details?: unknown; error?: unknown; users?: unknown; user?: unknown };

async function fetchJsonOk(url: string, init?: RequestInit): Promise<JsonResponse> {
  const res = await fetchSameOriginWithAuth(url, init);
  const data = (await res.json()) as JsonResponse;
  if (!res.ok || !data?.ok) {
    const details = data?.details ?? data?.error;
    throw new Error(details ? String(details) : `HTTP ${res.status}`);
  }
  return data;
}

function parseUserRole(raw: unknown): UserRole {
  return raw === "admin" ? "admin" : "member";
}

function parseAdminUser(raw: unknown): AdminUser | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as any;
  const username = typeof r.username === "string" ? r.username.trim() : "";
  if (!username) return null;
  const role = parseUserRole(r.role);
  const workspaces = Array.isArray(r.workspaces)
    ? (r.workspaces as unknown[]).filter((v) => typeof v === "string").map((v) => v.trim()).filter(Boolean)
    : [];
  return { username, role, workspaces };
}

// 获取用户列表（不含密码哈希）：仅 admin 可调用。
export async function fetchAdminUsers(): Promise<AdminUser[]> {
  const data = await fetchJsonOk("/api/admin/users");
  const usersRaw = Array.isArray(data.users) ? data.users : [];
  const out: AdminUser[] = [];
  for (const u of usersRaw) {
    const parsed = parseAdminUser(u);
    if (parsed) out.push(parsed);
  }
  return out;
}

// 创建新用户：仅 admin 可调用。
export async function createUserRequest(input: { username: string; password: string; role: UserRole }): Promise<AdminUser> {
  const data = await fetchJsonOk("/api/admin/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const user = parseAdminUser(data.user);
  if (!user) throw new Error("Invalid server response");
  return user;
}

// 覆盖分配指定用户的工作区列表：仅 admin 可调用。
export async function assignUserWorkspacesRequest(username: string, workspaces: string[]): Promise<AdminUser> {
  const normalizedUsername = String(username ?? "").trim();
  if (!normalizedUsername) throw new Error("username is required");
  const data = await fetchJsonOk(`/api/admin/users/${encodeURIComponent(normalizedUsername)}/workspaces`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaces }),
  });
  const user = parseAdminUser(data.user);
  if (!user) throw new Error("Invalid server response");
  return user;
}
