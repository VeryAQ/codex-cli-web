import { MESSAGES } from "./messages";
import { resolveInitialLocale } from "./storage";
import type { AppLocale, TranslationParams } from "./types";

let activeLocale: AppLocale = resolveInitialLocale();

/**
 * 将模板字符串中的 `{key}` 占位符替换为参数值。
 */
function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;

  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    const value = params[key];
    if (value === null || value === undefined) return "";
    return String(value);
  });
}

/**
 * 获取当前生效 locale（供非 React 模块使用）。
 */
export function getActiveLocale(): AppLocale {
  return activeLocale;
}

/**
 * 更新当前生效 locale（供 Provider 与外部逻辑同步）。
 */
export function setActiveLocale(locale: AppLocale): void {
  activeLocale = locale;
}

/**
 * 统一翻译入口：按 key 读取文案并做占位符插值。
 */
export function translate(key: string, params?: TranslationParams, locale: AppLocale = activeLocale): string {
  const localeMessages = MESSAGES[locale] ?? MESSAGES["zh-CN"];
  const template = localeMessages[key] ?? key;
  return interpolate(template, params);
}
