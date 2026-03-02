import { useState, type Dispatch, type SetStateAction } from "react";
import {
  CHAT_COMPACT_VIEW_STORAGE_KEY,
  readCustomModels,
  readDefaultWorkspace,
  readThreadCollaborationOverrides,
  readThreadModelOverrides,
  readThreadNameOverrides,
  readThreadPermissionsOverrides,
  readWebModelDefaults,
} from "../features/app-settings";
import { readPersistedAccentColor, readPersistedBackgroundColor, readPersistedTheme } from "../features/theme";
import type { AppTheme, CollaborationMode, ThreadModelOverride, ThreadPermissionsOverride, WebModelDefaults } from "../types/app";
import { useAppLocalStorageSync } from "./useAppLocalStorageSync";

export function usePersistedAppSettings(): {
  theme: AppTheme;
  setTheme: Dispatch<SetStateAction<AppTheme>>;
  accentColor: string | null;
  setAccentColor: Dispatch<SetStateAction<string | null>>;
  backgroundColor: string | null;
  setBackgroundColor: Dispatch<SetStateAction<string | null>>;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>;
  compactView: boolean;
  setCompactView: Dispatch<SetStateAction<boolean>>;
  threadNameOverrides: Record<string, string>;
  setThreadNameOverrides: Dispatch<SetStateAction<Record<string, string>>>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  setThreadModelOverrides: Dispatch<SetStateAction<Record<string, ThreadModelOverride>>>;
  webModelDefaults: WebModelDefaults;
  setWebModelDefaults: Dispatch<SetStateAction<WebModelDefaults>>;
  customModels: string[];
  setCustomModels: Dispatch<SetStateAction<string[]>>;
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  setThreadPermissionsOverrides: Dispatch<SetStateAction<Record<string, ThreadPermissionsOverride>>>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  defaultWorkspace: string | null;
  setDefaultWorkspace: Dispatch<SetStateAction<string | null>>;
} {
  // 从统一主题工具读取本地主题，保证新增主题可被正确恢复。
  const [theme, setTheme] = useState<AppTheme>(() => readPersistedTheme());
  // 突出色为空表示使用当前主题内置强调色。
  const [accentColor, setAccentColor] = useState<string | null>(() => readPersistedAccentColor());
  // 背景色为空表示使用当前主题内置背景色。
  const [backgroundColor, setBackgroundColor] = useState<string | null>(() => readPersistedBackgroundColor());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem("sidebarCollapsed") !== "false");
  // 默认开启紧凑模式；仅当用户显式存为 "false" 时关闭。
  const [compactView, setCompactView] = useState(() => localStorage.getItem(CHAT_COMPACT_VIEW_STORAGE_KEY) !== "false");

  const [threadNameOverrides, setThreadNameOverrides] = useState<Record<string, string>>(() => readThreadNameOverrides());
  const [threadModelOverrides, setThreadModelOverrides] = useState<Record<string, ThreadModelOverride>>(() => readThreadModelOverrides());
  const [webModelDefaults, setWebModelDefaults] = useState<WebModelDefaults>(() => readWebModelDefaults());
  const [customModels, setCustomModels] = useState<string[]>(() => readCustomModels());
  const [threadPermissionsOverrides, setThreadPermissionsOverrides] = useState<Record<string, ThreadPermissionsOverride>>(() =>
    readThreadPermissionsOverrides(),
  );
  const [threadCollaborationOverrides, setThreadCollaborationOverrides] = useState<Record<string, CollaborationMode>>(() =>
    readThreadCollaborationOverrides(),
  );
  const [defaultWorkspace, setDefaultWorkspace] = useState<string | null>(() => readDefaultWorkspace());

  useAppLocalStorageSync({
    theme,
    accentColor,
    backgroundColor,
    threadNameOverrides,
    threadModelOverrides,
    webModelDefaults,
    customModels,
    threadPermissionsOverrides,
    threadCollaborationOverrides,
    defaultWorkspace,
    sidebarCollapsed,
    compactView,
  });

  return {
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    backgroundColor,
    setBackgroundColor,
    sidebarCollapsed,
    setSidebarCollapsed,
    compactView,
    setCompactView,
    threadNameOverrides,
    setThreadNameOverrides,
    threadModelOverrides,
    setThreadModelOverrides,
    webModelDefaults,
    setWebModelDefaults,
    customModels,
    setCustomModels,
    threadPermissionsOverrides,
    setThreadPermissionsOverrides,
    threadCollaborationOverrides,
    setThreadCollaborationOverrides,
    defaultWorkspace,
    setDefaultWorkspace,
  };
}
