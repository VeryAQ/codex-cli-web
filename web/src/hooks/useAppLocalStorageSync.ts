import { useEffect } from "react";
import {
  CHAT_COMPACT_VIEW_STORAGE_KEY,
  CUSTOM_MODELS_STORAGE_KEY,
  DEFAULT_WORKSPACE_STORAGE_KEY,
  THREAD_COLLAB_OVERRIDES_STORAGE_KEY,
  THREAD_MODEL_OVERRIDES_STORAGE_KEY,
  THREAD_NAME_OVERRIDES_STORAGE_KEY,
  THREAD_PERMISSIONS_OVERRIDES_STORAGE_KEY,
  WEB_MODEL_DEFAULTS_STORAGE_KEY,
} from "../features/app-settings";
import {
  APP_ACCENT_COLOR_STORAGE_KEY,
  APP_BACKGROUND_COLOR_STORAGE_KEY,
  APP_THEME_STORAGE_KEY,
  normalizeAccentColor,
  normalizeBackgroundColor,
  resolveScrollbarColors,
  themeBrowserColor,
} from "../features/theme";
import type { AppTheme, CollaborationMode, ThreadModelOverride, ThreadPermissionsOverride, WebModelDefaults } from "../types/app";

type RgbColor = {
  r: number;
  g: number;
  b: number;
};

/**
 * 主题默认背景色映射，用于未设置自定义背景色时的滚动条配色基准。
 */
const THEME_DEFAULT_BACKGROUND_COLOR_MAP: Record<AppTheme, string> = {
  light: "#f6f7f9",
  dark: "#081225",
};

/**
 * 把 `#rrggbb` 颜色转为 RGB 数值，失败返回 null。
 */
function parseHexColorToRgb(hexColor: string): RgbColor | null {
  const normalizedHexColor = normalizeAccentColor(hexColor);
  if (!normalizedHexColor) return null;
  const red = Number.parseInt(normalizedHexColor.slice(1, 3), 16);
  const green = Number.parseInt(normalizedHexColor.slice(3, 5), 16);
  const blue = Number.parseInt(normalizedHexColor.slice(5, 7), 16);
  if (![red, green, blue].every((channel) => Number.isFinite(channel))) return null;
  return { r: red, g: green, b: blue };
}

export function useAppLocalStorageSync(input: {
  theme: AppTheme;
  accentColor: string | null;
  backgroundColor: string | null;
  threadNameOverrides: Record<string, string>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  customModels: string[];
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  defaultWorkspace: string | null;
  sidebarCollapsed: boolean;
  compactView: boolean;
}) {
  useEffect(() => {
    document.documentElement.dataset.theme = input.theme;
    localStorage.setItem(APP_THEME_STORAGE_KEY, input.theme);

    // 浏览器栏位颜色与滚动条颜色都优先跟随用户背景色，未设置时回退到主题默认值。
    const normalizedBackgroundColor = normalizeBackgroundColor(input.backgroundColor);
    const themeDefaultBackgroundColor = THEME_DEFAULT_BACKGROUND_COLOR_MAP[input.theme] ?? THEME_DEFAULT_BACKGROUND_COLOR_MAP.light;
    const effectiveBackgroundColor = normalizedBackgroundColor ?? themeDefaultBackgroundColor;
    const browserThemeColor = normalizedBackgroundColor ?? themeBrowserColor(input.theme);
    const scrollbarColors = resolveScrollbarColors(effectiveBackgroundColor);
    let themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (!(themeColorMeta instanceof HTMLMetaElement)) {
      themeColorMeta = document.createElement("meta");
      themeColorMeta.setAttribute("name", "theme-color");
      document.head.appendChild(themeColorMeta);
    }
    themeColorMeta.setAttribute("content", browserThemeColor);

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--scrollbar-track", scrollbarColors.track);
    rootStyle.setProperty("--scrollbar-thumb", scrollbarColors.thumb);
    rootStyle.setProperty("--scrollbar-thumb-hover", scrollbarColors.thumbHover);
  }, [input.backgroundColor, input.theme]);

  useEffect(() => {
    // 统一校验突出色输入，避免写入非法值污染样式变量。
    const normalizedAccentColor = normalizeAccentColor(input.accentColor);
    const rootStyle = document.documentElement.style;
    if (!normalizedAccentColor) {
      localStorage.removeItem(APP_ACCENT_COLOR_STORAGE_KEY);
      rootStyle.removeProperty("--user-accent");
      rootStyle.removeProperty("--user-accent-soft");
      rootStyle.removeProperty("--user-accent-strong");
      return;
    }

    localStorage.setItem(APP_ACCENT_COLOR_STORAGE_KEY, normalizedAccentColor);
    rootStyle.setProperty("--user-accent", normalizedAccentColor);

    // 根据用户色自动生成透明度变体，用于 glow/hover 等半透明场景。
    const rgbColor = parseHexColorToRgb(normalizedAccentColor);
    if (!rgbColor) {
      rootStyle.removeProperty("--user-accent-soft");
      rootStyle.removeProperty("--user-accent-strong");
      return;
    }

    const softAccentColor = `rgba(${rgbColor.r}, ${rgbColor.g}, ${rgbColor.b}, 0.18)`;
    const strongAccentColor = `rgba(${rgbColor.r}, ${rgbColor.g}, ${rgbColor.b}, 0.28)`;
    rootStyle.setProperty("--user-accent-soft", softAccentColor);
    rootStyle.setProperty("--user-accent-strong", strongAccentColor);
  }, [input.accentColor]);

  useEffect(() => {
    // 统一校验背景色输入，非法值直接清理，回退到主题默认背景。
    const normalizedBackgroundColor = normalizeBackgroundColor(input.backgroundColor);
    const rootStyle = document.documentElement.style;
    if (!normalizedBackgroundColor) {
      localStorage.removeItem(APP_BACKGROUND_COLOR_STORAGE_KEY);
      rootStyle.removeProperty("--user-bg");
      return;
    }
    localStorage.setItem(APP_BACKGROUND_COLOR_STORAGE_KEY, normalizedBackgroundColor);
    rootStyle.setProperty("--user-bg", normalizedBackgroundColor);
  }, [input.backgroundColor]);

  useEffect(() => {
    localStorage.setItem(THREAD_NAME_OVERRIDES_STORAGE_KEY, JSON.stringify(input.threadNameOverrides));
  }, [input.threadNameOverrides]);

  useEffect(() => {
    localStorage.setItem(THREAD_MODEL_OVERRIDES_STORAGE_KEY, JSON.stringify(input.threadModelOverrides));
  }, [input.threadModelOverrides]);

  useEffect(() => {
    localStorage.setItem(WEB_MODEL_DEFAULTS_STORAGE_KEY, JSON.stringify(input.webModelDefaults));
  }, [input.webModelDefaults]);

  useEffect(() => {
    localStorage.setItem(CUSTOM_MODELS_STORAGE_KEY, JSON.stringify(input.customModels));
  }, [input.customModels]);

  useEffect(() => {
    localStorage.setItem(THREAD_PERMISSIONS_OVERRIDES_STORAGE_KEY, JSON.stringify(input.threadPermissionsOverrides));
  }, [input.threadPermissionsOverrides]);

  useEffect(() => {
    localStorage.setItem(THREAD_COLLAB_OVERRIDES_STORAGE_KEY, JSON.stringify(input.threadCollaborationOverrides));
  }, [input.threadCollaborationOverrides]);

  useEffect(() => {
    if (!input.defaultWorkspace) {
      localStorage.removeItem(DEFAULT_WORKSPACE_STORAGE_KEY);
      return;
    }
    localStorage.setItem(DEFAULT_WORKSPACE_STORAGE_KEY, input.defaultWorkspace);
  }, [input.defaultWorkspace]);

  // threadStartDefaults is sourced from codex-cli (/api/config). Don't persist web-local defaults.

  useEffect(() => {
    localStorage.setItem("sidebarCollapsed", String(input.sidebarCollapsed));
  }, [input.sidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem(CHAT_COMPACT_VIEW_STORAGE_KEY, String(input.compactView));
  }, [input.compactView]);
}
