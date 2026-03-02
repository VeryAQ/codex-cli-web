export function displayWorkspaceName(cwd: string): string {
  // 特殊哨兵：服务端对“允许任意路径”的用户可能返回 `/` 作为根目录标记。
  // Sentinel: the server may return `/` to indicate "all paths allowed".
  if (cwd === "/") return "All";

  const normalized = cwd.replace(/[\\\/]+$/, "");
  const parts = normalized.split(/[\\\/]/g).filter(Boolean);
  return parts[parts.length - 1] || normalized || cwd;
}

export function workspaceInitial(cwd: string): string {
  const name = displayWorkspaceName(cwd).trim();
  const first = name.slice(0, 1);
  return first ? first.toUpperCase() : "?";
}

export function workspaceSortKey(cwd: string): string {
  const name = displayWorkspaceName(cwd).trim().toLowerCase();
  const first = name.slice(0, 1);
  const isAlpha = first >= "a" && first <= "z";
  const bucket = isAlpha ? `0-${first}` : `1-${first || "~"}`;
  return `${bucket}-${name}-${cwd.toLowerCase()}`;
}

export function sortWorkspacesUnique(workspaces: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of workspaces) {
    const cwd = String(w ?? "").trim();
    if (!cwd) continue;
    if (seen.has(cwd)) continue;
    seen.add(cwd);
    out.push(cwd);
  }
  out.sort((a, b) => workspaceSortKey(a).localeCompare(workspaceSortKey(b)));
  return out;
}

// 统一做一个“跨平台的最小路径规范化”，用于 UI 层做前缀判断（不作为安全边界）。
function normalizePathForPrefixMatch(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "/";

  // 统一分隔符为 `/`，便于做字符串前缀判断。
  // Normalize separators to `/` for string prefix checks.
  const withSlashSep = trimmed.replace(/\\/g, "/");

  // Windows UNC 路径以 `\\server\share` 开头；替换分隔符后会变成 `//server/share`。
  // 注意：不能把开头的 `//` 压缩成 `/`，否则 UNC 语义丢失并影响前缀匹配。
  // Windows UNC paths start with `\\server\share` -> `//server/share` after normalization.
  const hasUncPrefix = withSlashSep.startsWith("//");

  // Windows 盘符前缀（如 `C:`）大小写不敏感；这里统一小写化，避免 UI 过滤/去重异常。
  // Normalize Windows drive letter (e.g. `C:`) to lowercase.
  const withNormalizedDrive = withSlashSep.replace(/^([A-Z]):/i, (_m, drive: string) => `${String(drive).toLowerCase()}:`);

  // 压缩重复 `/`：UNC 情况保留开头 `//`，其余位置压缩为单个 `/`。
  // Collapse duplicate `/` while preserving leading `//` for UNC.
  const collapsed = hasUncPrefix
    ? `//${withNormalizedDrive.slice(2).replace(/\/+/g, "/")}`
    : withNormalizedDrive.replace(/\/+/g, "/");

  // 移除末尾 `/`（根目录 `/` 除外），确保前缀匹配在目录边界上稳定。
  // Remove trailing `/` (except root) to keep prefix checks stable.
  const withoutTrailing = collapsed === "/" ? "/" : collapsed.replace(/\/+$/, "");
  return withoutTrailing || "/";
}

// 判断 candidate 是否位于 root 目录之下（含 root 本身）。仅用于前端过滤展示；真正鉴权以服务端为准。
export function isWorkspaceWithinRoot(root: string, candidate: string): boolean {
  const r = normalizePathForPrefixMatch(root);
  const c = normalizePathForPrefixMatch(candidate);
  if (r === "/") return true;
  if (c === r) return true;
  // “右模糊匹配（前缀匹配）”：要求在目录边界上命中，避免 `/foo` 误匹配 `/foobar`。
  return c.startsWith(`${r}/`);
}

// 按“允许根目录列表”过滤工作区列表，避免把用户不可用的路径展示在 UI 中。
export function filterWorkspacesByAllowedRoots(workspaces: string[], allowedRoots: string[]): string[] {
  const roots = allowedRoots.map(normalizePathForPrefixMatch).filter(Boolean);
  if (!roots.length) return [];
  return workspaces.filter((w) => roots.some((root) => isWorkspaceWithinRoot(root, w)));
}

export function matchesWorkspaceRightFuzzy(cwd: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const full = cwd.trim().toLowerCase();
  if (full.startsWith(q)) return true;
  const name = displayWorkspaceName(cwd).trim().toLowerCase();
  return name.startsWith(q);
}

export function isSameWorkspacePath(left: string, right: string): boolean {
  const l = normalizePathForPrefixMatch(left);
  const r = normalizePathForPrefixMatch(right);
  if (!l || !r) return false;
  return l === r;
}
