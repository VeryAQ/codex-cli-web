import path from "node:path";

function isWindowsLikePath(value: string): boolean {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("\\\\")) return true;
  if (trimmed.startsWith("//")) return true;
  return /^[a-zA-Z]:[\\/]/.test(trimmed) || /^[a-zA-Z]:$/.test(trimmed);
}

function stripTrailingSeparatorsNonRootWin32(value: string): string {
  const normalized = String(value ?? "");
  if (/^[a-zA-Z]:\\$/.test(normalized)) return normalized;
  return normalized.replace(/[\\\/]+$/g, "");
}

function stripTrailingSlashNonRootPosix(value: string): string {
  const normalized = String(value ?? "");
  if (normalized === "/") return "/";
  return normalized.replace(/\/+$/g, "");
}

export function toExactPathKey(rawPath: string): string {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) return "";

  if (isWindowsLikePath(trimmed)) {
    const resolved = path.win32.resolve(trimmed);
    const normalized = path.win32.normalize(resolved);
    const withoutTrailing = stripTrailingSeparatorsNonRootWin32(normalized);
    return withoutTrailing.toLowerCase();
  }

  const normalized = path.posix.normalize(trimmed);
  const withoutTrailing = stripTrailingSlashNonRootPosix(normalized);
  return withoutTrailing;
}

export function isExactPathEqual(left: string, right: string): boolean {
  const l = toExactPathKey(left);
  const r = toExactPathKey(right);
  return Boolean(l) && l === r;
}

