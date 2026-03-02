import type { AppLocale } from "./types";

export const SUPPORTED_LOCALES: AppLocale[] = ["zh-CN", "en-US"];

export const I18N_LOCALE_STORAGE_KEY = "codex.web.locale";

/**
 * 判断值是否为受支持的 locale。
 */
export function isSupportedLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && SUPPORTED_LOCALES.includes(value as AppLocale);
}

/**
 * 将浏览器/外部输入的语言标识归一化为项目支持的 locale。
 */
export function normalizeLocale(value: unknown): AppLocale | null {
  const normalizedValue = String(value ?? "").trim();
  if (!normalizedValue) return null;
  if (normalizedValue.toLowerCase() === "zh" || normalizedValue.toLowerCase().startsWith("zh-")) return "zh-CN";
  if (normalizedValue.toLowerCase() === "en" || normalizedValue.toLowerCase().startsWith("en-")) return "en-US";
  return isSupportedLocale(normalizedValue) ? normalizedValue : null;
}

/**
 * 从 localStorage 读取用户上次选择的语言。
 */
export function readStoredLocale(): AppLocale | null {
  try {
    return normalizeLocale(window.localStorage.getItem(I18N_LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * 将语言选择持久化到 localStorage。
 */
export function writeStoredLocale(locale: AppLocale): void {
  try {
    window.localStorage.setItem(I18N_LOCALE_STORAGE_KEY, locale);
  } catch {
    // 本地存储不可用时静默降级，保持 UI 可用。
  }
}

/**
 * 从浏览器语言设置推断首选 locale。
 */
export function detectBrowserLocale(): AppLocale {
  if (typeof window === "undefined") return "zh-CN";

  const candidates = Array.isArray(window.navigator.languages) && window.navigator.languages.length
    ? window.navigator.languages
    : [window.navigator.language];

  for (const candidate of candidates) {
    const normalizedLocale = normalizeLocale(candidate);
    if (normalizedLocale) return normalizedLocale;
  }

  return "zh-CN";
}

/**
 * 解析应用初始化时应使用的 locale：localStorage 优先，其次浏览器语言。
 */
export function resolveInitialLocale(): AppLocale {
  return readStoredLocale() ?? detectBrowserLocale();
}
