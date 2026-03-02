import { fetchSameOriginWithAuth } from "./fetch-with-auth";

export type McpServer = {
  // MCP server name：用于删除操作；缺失时 UI 退化为只读展示。
  name: string;
  // 原始配置项（由 Codex CLI 返回）。
  raw: unknown;
};

type JsonResponse = { ok?: boolean; details?: unknown; error?: unknown; servers?: unknown };

async function fetchJsonOk(url: string, init?: RequestInit): Promise<JsonResponse> {
  const res = await fetchSameOriginWithAuth(url, init);
  const data = (await res.json()) as JsonResponse;
  if (!res.ok || !data?.ok) {
    const details = data?.details ?? data?.error;
    throw new Error(details ? String(details) : `HTTP ${res.status}`);
  }
  return data;
}

function inferMcpServerName(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "";
  const r = raw as any;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (name) return name;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  return id;
}

function parseMcpServers(raw: unknown): McpServer[] {
  const items = Array.isArray(raw) ? raw : [];
  return items.map((item) => ({ name: inferMcpServerName(item), raw: item }));
}

// 获取 MCP server 列表：仅 admin 可调用。
export async function fetchMcpServers(): Promise<McpServer[]> {
  const data = await fetchJsonOk("/api/admin/mcp/servers");
  return parseMcpServers((data as any)?.servers);
}

// 新增 MCP HTTP URL server：仅 admin 可调用。
export async function addMcpUrlServerRequest(input: { name: string; url: string }): Promise<void> {
  const name = String(input?.name ?? "").trim();
  const url = String(input?.url ?? "").trim();
  if (!name || !url) throw new Error("name and url are required");

  await fetchJsonOk("/api/admin/mcp/add", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, url }),
  });
}

// 删除 MCP server：仅 admin 可调用。
export async function removeMcpServerRequest(name: string): Promise<void> {
  const normalizedName = String(name ?? "").trim();
  if (!normalizedName) throw new Error("name is required");

  await fetchJsonOk("/api/admin/mcp/remove", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: normalizedName }),
  });
}

