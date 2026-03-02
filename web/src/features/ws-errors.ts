function extractActionFailedBase(raw: string, action: string): string | null {
  const prefix = `${action} failed`;
  if (!raw.toLowerCase().startsWith(prefix)) return null;

  const rest = raw.slice(prefix.length).trimStart();
  if (!rest) return null;
  if (!rest.startsWith(":")) return rest.trim() || null;

  const base = rest.slice(1).trim();
  return base || null;
}

/**
 * 统一把任意输入规整为可判定的错误文本（小写、去首尾空白）。
 */
function normalizeErrorForMatch(message: unknown): string {
  return String(message ?? "").trim().toLowerCase();
}

/**
 * 判断是否为 open_thread 请求失败。
 */
export function isOpenThreadErrorMessage(message: unknown): boolean {
  return normalizeErrorForMatch(message).includes("open_thread failed");
}

/**
 * 判断 open_thread 失败是否属于“会话不存在/已清理”。
 * 兼容 codex 不同版本返回的错误文本。
 */
export function isOpenThreadMissingErrorMessage(message: unknown): boolean {
  const normalized = normalizeErrorForMatch(message);
  return (
    normalized.includes("thread not found") ||
    normalized.includes("no such thread") ||
    normalized.includes("no rollout found for thread id")
  );
}

export function normalizeWsErrorMessage(message: string): string {
  const raw = String(message ?? "").trim();
  if (!raw) return "请求失败";

  const normalized = normalizeErrorForMatch(raw);

  if (isOpenThreadErrorMessage(normalized)) {
    if (normalized.includes("cwd not allowed")) return "工作区不可用：该目录不在允许范围内。";
    if (normalized.includes("cwd not found")) return "工作区不可用：目录不存在。";
    if (normalized.includes("cwd is not a directory")) return "工作区不可用：该路径不是目录。";
    if (normalized.includes("invalid cwd")) return "工作区不可用：目录路径不合法。";
    if (normalized.includes("eacces") || normalized.includes("eperm") || normalized.includes("permission denied")) {
      return "工作区不可用：没有权限访问该目录。";
    }
    if (isOpenThreadMissingErrorMessage(normalized)) {
      return "会话不可用：该会话不存在或已被清理。";
    }

    const base = extractActionFailedBase(raw, "open_thread");
    if (base) return `打开会话失败：${base}`;
    return "打开会话失败：请稍后重试。";
  }

  return raw;
}
