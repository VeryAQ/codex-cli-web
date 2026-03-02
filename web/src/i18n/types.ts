export type AppLocale = "zh-CN" | "en-US";

export type TranslationParamValue = string | number | boolean | null | undefined;

export type TranslationParams = Record<string, TranslationParamValue>;

export type TranslationMessages = Record<string, string>;

export type TranslateFn = (key: string, params?: TranslationParams) => string;
