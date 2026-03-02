import type { UserWorkspaceDirsResponse } from "../types/app";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

type WorkspaceApiResponse = {
  ok?: boolean;
  error?: string;
  details?: unknown;
  workspaceDirs?: unknown;
};

function normalizeWorkspaceDirs(rawWorkspaceDirs: unknown): string[] {
  const input = Array.isArray(rawWorkspaceDirs) ? rawWorkspaceDirs : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const workspaceDir of input) {
    const trimmedWorkspaceDir = String(workspaceDir ?? "").trim();
    if (!trimmedWorkspaceDir) continue;
    if (seen.has(trimmedWorkspaceDir)) continue;
    seen.add(trimmedWorkspaceDir);
    normalized.push(trimmedWorkspaceDir);
  }
  return normalized;
}

async function fetchUserWorkspaceDirsJson(init?: RequestInit): Promise<UserWorkspaceDirsResponse> {
  const response = await fetchSameOriginWithAuth("/api/workspaces/user-created", init);
  const data = (await response.json()) as WorkspaceApiResponse;
  if (!response.ok || !data?.ok) {
    const detailMessage = data?.details ? String(data.details) : data?.error ? data.error : `HTTP ${response.status}`;
    throw new Error(detailMessage);
  }
  return {
    workspaceDirs: normalizeWorkspaceDirs(data.workspaceDirs),
  };
}

// 读取当前登录用户保存的工作目录列表。
export async function fetchUserWorkspaceDirsRequest(): Promise<string[]> {
  const data = await fetchUserWorkspaceDirsJson();
  return data.workspaceDirs;
}

// 覆盖当前登录用户保存的工作目录列表。
export async function replaceUserWorkspaceDirsRequest(workspaceDirs: string[]): Promise<string[]> {
  const normalizedWorkspaceDirs = normalizeWorkspaceDirs(workspaceDirs);
  const data = await fetchUserWorkspaceDirsJson({
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceDirs: normalizedWorkspaceDirs }),
  });
  return data.workspaceDirs;
}
