import type { CollaborationModeMask, ExperimentalFeature, ModelListItem, SkillsByCwd, ThreadSummary } from "../types/app";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

type JsonResponse = { ok?: boolean; details?: unknown; data?: unknown };

async function fetchJsonOk(url: string, init?: RequestInit): Promise<JsonResponse> {
  const res = await fetchSameOriginWithAuth(url, init);
  const data = (await res.json()) as JsonResponse;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
  }
  return data;
}

export async function fetchVisibleModels(): Promise<ModelListItem[]> {
  const data = await fetchJsonOk("/api/model/list");
  const items = Array.isArray(data?.data) ? (data.data as ModelListItem[]) : [];
  return items.filter((m) => !m.hidden);
}

export async function fetchExperimentalFeatures(): Promise<ExperimentalFeature[]> {
  const data = await fetchJsonOk("/api/experimental/list");
  return Array.isArray(data?.data) ? (data.data as ExperimentalFeature[]) : [];
}

export async function setExperimentalFeatureRequest(name: string, enabled: boolean): Promise<void> {
  await fetchJsonOk("/api/experimental/set", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, enabled }),
  });
}

export async function fetchSkillsByCwd(): Promise<SkillsByCwd[]> {
  const data = await fetchJsonOk("/api/skills/list");
  return Array.isArray(data?.data) ? (data.data as SkillsByCwd[]) : [];
}

export async function setSkillEnabledRequest(path: string, enabled: boolean): Promise<void> {
  await fetchJsonOk("/api/skills/set", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, enabled }),
  });
}

export async function fetchCollaborationModes(): Promise<CollaborationModeMask[]> {
  const data = await fetchJsonOk("/api/collaboration/list");
  return Array.isArray(data?.data) ? (data.data as CollaborationModeMask[]) : [];
}

export async function fetchThreadsList(cwd?: string | null): Promise<{ threads: ThreadSummary[]; cwd: string | null }> {
  const normalizedCwd = typeof cwd === "string" ? cwd.trim() : "";
  const requestUrl = normalizedCwd ? `/api/thread/list?cwd=${encodeURIComponent(normalizedCwd)}` : "/api/thread/list";
  const data = (await fetchJsonOk(requestUrl, { cache: "no-store" })) as JsonResponse & { threads?: unknown; cwd?: unknown };
  const threads = Array.isArray(data?.threads) ? (data.threads as ThreadSummary[]) : [];
  const responseCwd = typeof data?.cwd === "string" ? data.cwd.trim() : "";
  return { threads, cwd: responseCwd || null };
}

// 归档指定线程，供侧栏按钮和其他入口复用。
export async function archiveThreadRequest(threadId: string): Promise<void> {
  await fetchJsonOk("/api/thread/archive", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ threadId }),
  });
}
