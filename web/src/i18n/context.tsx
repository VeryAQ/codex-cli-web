import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { resolveInitialLocale, writeStoredLocale } from "./storage";
import { setActiveLocale, translate } from "./translate";
import type { AppLocale, TranslateFn, TranslationParams } from "./types";

type I18nContextValue = {
  locale: AppLocale;
  setLocale: (locale: AppLocale) => void;
  toggleLocale: () => void;
  t: TranslateFn;
};

const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * Web i18n Provider：负责 locale 状态、持久化与文案翻译函数注入。
 */
export function I18nProvider(props: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(() => resolveInitialLocale());

  const setLocale = useCallback((nextLocale: AppLocale) => {
    setLocaleState(nextLocale);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((currentLocale) => (currentLocale === "zh-CN" ? "en-US" : "zh-CN"));
  }, []);

  useEffect(() => {
    setActiveLocale(locale);
    writeStoredLocale(locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const t = useCallback((key: string, params?: TranslationParams) => translate(key, params, locale), [locale]);

  const contextValue = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t,
    }),
    [locale, setLocale, toggleLocale, t],
  );

  return <I18nContext.Provider value={contextValue}>{props.children}</I18nContext.Provider>;
}

/**
 * 读取 i18n 上下文的 Hook。
 */
export function useI18n(): I18nContextValue {
  const contextValue = useContext(I18nContext);
  if (!contextValue) throw new Error("useI18n must be used within I18nProvider");
  return contextValue;
}
