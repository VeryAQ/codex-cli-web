import type { FileChange } from "./types";

/**
 * 判断字符串是否为对象被隐式转字符串后的占位值。
 */
function isObjectStringPlaceholder(value: string): boolean {
  return value.trim().toLowerCase() === "[object object]";
}

/**
 * 从候选值中提取可用字符串；无效时返回空串。
 */
function normalizeStringCandidate(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value || isObjectStringPlaceholder(value)) return "";
  return value;
}

/**
 * 归一化文件路径，避免对象路径被渲染成 `[object Object]`。
 */
function normalizeFileChangePath(change: Record<string, unknown>): string {
  // 常见路径来源字段，按优先级尝试。
  const rawPath =
    change.path ??
    change.file ??
    change.filename ??
    (change.target as any)?.path ??
    (change.target as any)?.file ??
    (change.source as any)?.path ??
    (change.source as any)?.file;

  const directPath = normalizeStringCandidate(rawPath);
  if (directPath) return directPath;

  if (rawPath && typeof rawPath === "object") {
    // 某些协议会把路径包在对象里，继续提取常见字段。
    const nestedPathObject = rawPath as Record<string, unknown>;
    const nestedPath =
      normalizeStringCandidate(nestedPathObject.path) ||
      normalizeStringCandidate(nestedPathObject.file) ||
      normalizeStringCandidate(nestedPathObject.filename) ||
      normalizeStringCandidate(nestedPathObject.value) ||
      normalizeStringCandidate(nestedPathObject.text);
    if (nestedPath) return nestedPath;
  }

  return "";
}

/**
 * 归一化文件变更类型，支持对象结构并提供稳定回退值。
 */
function normalizeFileChangeKind(change: Record<string, unknown>): string {
  // 常见 kind/type 来源字段，优先使用顶层。
  const rawKind = change.kind ?? change.type ?? change.action ?? change.operation ?? change.op ?? change.status;
  const directKind = normalizeStringCandidate(rawKind);
  if (directKind) return directKind;

  if (rawKind && typeof rawKind === "object") {
    // kind 本身可能是对象，如 { type: "edit" }。
    const nestedKindObject = rawKind as Record<string, unknown>;
    const nestedKind =
      normalizeStringCandidate(nestedKindObject.kind) ||
      normalizeStringCandidate(nestedKindObject.type) ||
      normalizeStringCandidate(nestedKindObject.action) ||
      normalizeStringCandidate(nestedKindObject.operation) ||
      normalizeStringCandidate(nestedKindObject.op) ||
      normalizeStringCandidate(nestedKindObject.status) ||
      normalizeStringCandidate(nestedKindObject.value) ||
      normalizeStringCandidate(nestedKindObject.name) ||
      normalizeStringCandidate(nestedKindObject.label) ||
      normalizeStringCandidate(nestedKindObject.text);
    if (nestedKind) return nestedKind;

    // 兜底：处理 { added: true } 这类布尔键语义。
    const truthyKey = Object.entries(nestedKindObject).find((entry) => entry[1] === true)?.[0];
    const normalizedTruthyKey = normalizeStringCandidate(truthyKey);
    if (normalizedTruthyKey) return normalizedTruthyKey;
  }

  return "change";
}

/**
 * 将未知结构的 fileChange 数组归一化为 `FileChange[]`。
 */
function normalizeFileChanges(raw: unknown): FileChange[] {
  const arr = Array.isArray(raw) ? (raw as any[]) : [];
  const out: FileChange[] = [];
  for (const change of arr) {
    // 每条变更先归一化路径，路径缺失则忽略该条目。
    const path = normalizeFileChangePath((change as Record<string, unknown>) ?? {});
    if (!path) continue;
    // 归一化 kind，避免对象直接 String 化成 `[object Object]`。
    const kind = normalizeFileChangeKind((change as Record<string, unknown>) ?? {});
    const diff =
      typeof (change as any)?.diff === "string"
        ? String((change as any).diff)
        : typeof (change as any)?.patch === "string"
          ? String((change as any).patch)
          : typeof (change as any)?.unifiedDiff === "string"
            ? String((change as any).unifiedDiff)
            : "";
    out.push({ path, kind, diff });
  }
  return out;
}

/**
 * 从未知对象中提取 file changes。
 */
export function extractFileChangesFromAny(raw: unknown): FileChange[] {
  const record = raw as any;
  if (!record) return [];

  return normalizeFileChanges(
    record?.changes ??
      record?.diff?.changes ??
      record?.patch?.changes ??
      record?.fileChanges ??
      record?.file_changes ??
      record?.files ??
      record?.edits ??
      [],
  );
}

