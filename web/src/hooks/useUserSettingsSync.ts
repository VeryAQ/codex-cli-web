import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { fetchUserSettingsRequest, normalizeUserSettings, replaceUserSettingsRequest } from "../features/user-settings-api";
import type { AppTheme, CollaborationMode, ThreadModelOverride, ThreadPermissionsOverride, UserSettings, WebModelDefaults } from "../types/app";

/**
 * 与 App 鉴权状态对齐的认证态。
 */
type SyncAuthStatus = "checking" | "authed" | "unauthed";

/**
 * 用户配置状态快照（来自 App state）。
 */
type UserSettingsState = {
  locale: "zh-CN" | "en-US";
  theme: AppTheme;
  accentColor: string | null;
  backgroundColor: string | null;
  sidebarCollapsed: boolean;
  compactView: boolean;
  threadNameOverrides: Record<string, string>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  customModels: string[];
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  defaultWorkspace: string | null;
};

/**
 * 用户配置状态写入器。
 */
type UserSettingsSetters = {
  setLocale: (locale: "zh-CN" | "en-US") => void;
  setTheme: Dispatch<SetStateAction<AppTheme>>;
  setAccentColor: Dispatch<SetStateAction<string | null>>;
  setBackgroundColor: Dispatch<SetStateAction<string | null>>;
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>;
  setCompactView: Dispatch<SetStateAction<boolean>>;
  setThreadNameOverrides: Dispatch<SetStateAction<Record<string, string>>>;
  setThreadModelOverrides: Dispatch<SetStateAction<Record<string, ThreadModelOverride>>>;
  setWebModelDefaults: Dispatch<SetStateAction<WebModelDefaults>>;
  setCustomModels: Dispatch<SetStateAction<string[]>>;
  setThreadPermissionsOverrides: Dispatch<SetStateAction<Record<string, ThreadPermissionsOverride>>>;
  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  setDefaultWorkspace: Dispatch<SetStateAction<string | null>>;
};

/**
 * 用户配置同步 hook 入参。
 */
type UseUserSettingsSyncInput = {
  auth: SyncAuthStatus;
  username: string | null;
  setError: Dispatch<SetStateAction<string | null>>;
  state: UserSettingsState;
  setters: UserSettingsSetters;
};

/**
 * 防抖写回延迟（毫秒）。
 */
const USER_SETTINGS_SAVE_DEBOUNCE_MS = 600;

/**
 * 拉取后短时间内抑制回写，避免“刚读完就写回”的重复请求。
 */
const USER_SETTINGS_SAVE_SUPPRESS_AFTER_HYDRATE_MS = 1200;

/**
 * 判断错误是否属于“后端不支持用户配置同步”。
 */
function isUserSettingsSyncUnsupportedError(error: unknown): boolean {
  const message = String(error ?? "");
  if (!message) return false;
  // 非 JSON（通常是 index.html）表示请求落到了旧服务或错误反代。
  if (message.includes("non_json_response")) return true;
  // 404/501 表示接口未实现或版本过低，按不支持处理。
  if (message.includes("HTTP 404") || message.includes("HTTP 501")) return true;
  return false;
}

/**
 * 将配置快照映射为可序列化 payload。
 */
function toUserSettingsPayload(state: UserSettingsState): UserSettings {
  return normalizeUserSettings({
    locale: state.locale,
    theme: state.theme,
    accentColor: state.accentColor,
    backgroundColor: state.backgroundColor,
    sidebarCollapsed: state.sidebarCollapsed,
    compactView: state.compactView,
    threadNameOverrides: state.threadNameOverrides,
    threadModelOverrides: state.threadModelOverrides,
    webModelDefaults: state.webModelDefaults,
    customModels: state.customModels,
    threadPermissionsOverrides: state.threadPermissionsOverrides,
    threadCollaborationOverrides: state.threadCollaborationOverrides,
    defaultWorkspace: state.defaultWorkspace,
  });
}

/**
 * 把服务端配置写回 App state。
 */
function applyUserSettingsToState(setters: UserSettingsSetters, settings: UserSettings): void {
  setters.setLocale(settings.locale);
  setters.setTheme(settings.theme);
  setters.setAccentColor(settings.accentColor);
  setters.setBackgroundColor(settings.backgroundColor);
  setters.setSidebarCollapsed(settings.sidebarCollapsed);
  setters.setCompactView(settings.compactView);
  setters.setThreadNameOverrides(settings.threadNameOverrides);
  setters.setThreadModelOverrides(settings.threadModelOverrides);
  setters.setWebModelDefaults(settings.webModelDefaults);
  setters.setCustomModels(settings.customModels);
  setters.setThreadPermissionsOverrides(settings.threadPermissionsOverrides);
  setters.setThreadCollaborationOverrides(settings.threadCollaborationOverrides);
  setters.setDefaultWorkspace(settings.defaultWorkspace);
}

/**
 * 登录后同步用户配置：先拉取远端，再按变更防抖回写。
 */
export function useUserSettingsSync(input: UseUserSettingsSyncInput): void {
  // 把 setter 引用放入 ref，避免对象引用变化导致 effect 误触发。
  const settersRef = useRef(input.setters);
  // 把错误上报函数放入 ref，避免 effect 依赖抖动。
  const setErrorRef = useRef(input.setError);
  // 已完成拉取初始化的用户名；用于避免重复 hydration。
  const hydratedUsernameRef = useRef<string | null>(null);
  // 正在执行 hydration 拉取时，暂停回写流程。
  const hydratingRef = useRef(false);
  // 最近一次已成功同步到后端的 JSON 快照。
  const lastSyncedSettingsJsonRef = useRef<string | null>(null);
  // 拉取后回写抑制截止时间戳。
  const suppressSaveUntilMsRef = useRef(0);
  // 防抖回写定时器。
  const saveTimerRef = useRef<number | null>(null);
  // 当前会话内远端同步能力标记；遇到“后端不支持”时关闭读写同步。
  const remoteSyncAvailableRef = useRef(true);

  // 当前状态快照统一序列化：便于轻量比较是否发生真实变更。
  const settingsPayload = useMemo(() => toUserSettingsPayload(input.state), [input.state]);
  const settingsPayloadJson = useMemo(() => JSON.stringify(settingsPayload), [settingsPayload]);

  useEffect(() => {
    settersRef.current = input.setters;
    setErrorRef.current = input.setError;
  }, [input.setError, input.setters]);

  useEffect(() => {
    const normalizedUsername = String(input.username ?? "").trim();
    if (input.auth !== "authed" || !normalizedUsername) {
      hydratedUsernameRef.current = null;
      hydratingRef.current = false;
      lastSyncedSettingsJsonRef.current = null;
      suppressSaveUntilMsRef.current = 0;
      remoteSyncAvailableRef.current = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      return;
    }

    if (hydratedUsernameRef.current === normalizedUsername) return;

    let cancelled = false;
    hydratingRef.current = true;

    void fetchUserSettingsRequest()
      .then((serverSettings) => {
        if (cancelled) return;
        applyUserSettingsToState(settersRef.current, serverSettings);
        lastSyncedSettingsJsonRef.current = JSON.stringify(serverSettings);
        suppressSaveUntilMsRef.current = Date.now() + USER_SETTINGS_SAVE_SUPPRESS_AFTER_HYDRATE_MS;
      })
      .catch((error) => {
        if (cancelled) return;
        // 旧后端/错误反代场景：静默降级为本地配置，不再重复报错。
        if (isUserSettingsSyncUnsupportedError(error)) {
          remoteSyncAvailableRef.current = false;
          return;
        }
        setErrorRef.current(`加载用户配置失败：${String(error)}`);
      })
      .finally(() => {
        if (cancelled) return;
        hydratedUsernameRef.current = normalizedUsername;
        hydratingRef.current = false;
      });

    return () => {
      cancelled = true;
    };
  }, [input.auth, input.username]);

  useEffect(() => {
    const normalizedUsername = String(input.username ?? "").trim();
    if (input.auth !== "authed" || !normalizedUsername) return;
    if (hydratedUsernameRef.current !== normalizedUsername) return;
    if (!remoteSyncAvailableRef.current) return;
    if (hydratingRef.current) return;
    if (Date.now() < suppressSaveUntilMsRef.current) return;
    if (settingsPayloadJson === lastSyncedSettingsJsonRef.current) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    saveTimerRef.current = window.setTimeout(() => {
      const nextPayload = normalizeUserSettings(JSON.parse(settingsPayloadJson));
      void replaceUserSettingsRequest(nextPayload)
        .then((savedSettings) => {
          const savedJson = JSON.stringify(savedSettings);
          lastSyncedSettingsJsonRef.current = savedJson;
          // 后端规范化后若和本地不同，回灌一次，避免“本地脏值”持续触发回写。
          if (savedJson !== settingsPayloadJson) {
            applyUserSettingsToState(settersRef.current, savedSettings);
          }
        })
        .catch((error) => {
          // 后端不支持写回时关闭远端同步，避免后续每次状态变化都重复报错。
          if (isUserSettingsSyncUnsupportedError(error)) {
            remoteSyncAvailableRef.current = false;
            return;
          }
          setErrorRef.current(`保存用户配置失败：${String(error)}`);
        });
      saveTimerRef.current = null;
    }, USER_SETTINGS_SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [input.auth, input.username, settingsPayloadJson]);
}
