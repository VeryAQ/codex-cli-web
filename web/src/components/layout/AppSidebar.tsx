import { type ChangeEvent, type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { CodexLogoMark } from "../brand/CodexLogoMark";
import { ArchiveIcon } from "../icons";
import { formatTime } from "../../features/common-utils";
import { useI18n } from "../../i18n/context";
import type { AppLocale } from "../../i18n/types";
import { normalizeAccentColor, normalizeBackgroundColor, themeLabel } from "../../features/theme";
import type { AppTheme, PendingRequest, ThreadSummary } from "../../types/app";
import { WorkspaceRail } from "./WorkspaceRail";

type AppSidebarProps = {
  isNarrow: boolean;
  sidebarDrawerOpen: boolean;
  closeSidebar: () => void;
  onCloseDrawer: () => void;
  onCreateThread: () => void;
  onRefreshThreads: () => void;
  workspaces: string[];
  activeWorkspace: string | null;
  onSwitchWorkspace: (cwd: string | null) => void;
  onAddWorkspace: () => void;
  canAddWorkspace: boolean;
  canManageUsers: boolean;
  onLogout: () => void;
  onOpenAdminUsers: () => void;
  canManageMcp: boolean;
  onOpenMcpManager: () => void;
  user: string | null;
  role: "admin" | "member" | null;
  theme: AppTheme;
  onToggleTheme: () => void;
  locale: AppLocale;
  onToggleLocale: () => void;
  accentColor: string | null;
  onAccentColorChange: (color: string) => void;
  onAccentColorReset: () => void;
  backgroundColor: string | null;
  onBackgroundColorChange: (color: string) => void;
  onBackgroundColorReset: () => void;
  compactView: boolean;
  onToggleCompactView: () => void;
  currentThreadId: string | null;
  threads: ThreadSummary[];
  threadsLoading?: boolean;
  runningTurnsByThread: Record<string, number>;
  threadNameOverrides: Record<string, string>;
  derivedThreadTitleById: Record<string, string>;
  pendingByThread: Record<string, PendingRequest>;
  onOpenThread: (threadId: string) => void;
  archivingThreadId: string | null;
  onArchiveThread: (threadId: string) => Promise<void>;
};

// 解析线程最近活动时间：优先 updatedAt，缺失时回退 createdAt，确保排序有稳定时间键。
function resolveThreadLastActivityTimestamp(thread: ThreadSummary): number {
  const updatedAt = Number(thread.updatedAt ?? 0);
  if (Number.isFinite(updatedAt) && updatedAt > 0) return updatedAt;
  const createdAt = Number(thread.createdAt ?? 0);
  if (Number.isFinite(createdAt) && createdAt > 0) return createdAt;
  return 0;
}

// 统一判断线程是否运行中，避免排序与渲染处出现规则分叉。
function isThreadRunning(threadId: string, runningTurnsByThread: Record<string, number>): boolean {
  const runningTurnCount = runningTurnsByThread[threadId] ?? 0;
  return typeof runningTurnCount === "number" && runningTurnCount > 0;
}

// 侧栏线程排序：运行中优先；同组按最近活动时间倒序；再按创建时间与 id 保底稳定排序。
function compareSidebarThreads(a: ThreadSummary, b: ThreadSummary, runningTurnsByThread: Record<string, number>): number {
  const aRunning = isThreadRunning(a.id, runningTurnsByThread);
  const bRunning = isThreadRunning(b.id, runningTurnsByThread);
  if (aRunning !== bRunning) return aRunning ? -1 : 1;

  const activityTimeDelta = resolveThreadLastActivityTimestamp(b) - resolveThreadLastActivityTimestamp(a);
  if (activityTimeDelta !== 0) return activityTimeDelta;

  const createdAtDelta = Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0);
  if (createdAtDelta !== 0) return createdAtDelta;

  return a.id.localeCompare(b.id);
}

export function AppSidebar(props: AppSidebarProps) {
  const { t } = useI18n();
  // 控制设置面板是否展开，避免把所有操作都平铺在侧栏主区域。
  const [settingsOpen, setSettingsOpen] = useState(false);

  // 在窄屏抽屉模式下，部分侧栏操作执行后自动收起抽屉，减少遮挡。
  const closeDrawerIfNarrow = () => {
    if (props.isNarrow) props.onCloseDrawer();
  };

  // 切换工作区时保留侧边栏展开状态，避免频繁切换目录时反复打开抽屉。
  const switchWorkspaceFromRail = (cwd: string | null) => {
    props.onSwitchWorkspace(cwd);
    setSettingsOpen(false);
  };

  const openAddWorkspace = () => {
    props.onAddWorkspace();
    closeDrawerIfNarrow();
    setSettingsOpen(false);
  };

  // 统一封装设置项点击行为，保持所有设置项的抽屉收起逻辑一致。
  const runSettingAction = (action: () => void) => {
    action();
    closeDrawerIfNarrow();
  };

  // 归档按钮事件统一入口，先确认再执行，避免误操作。
  const handleArchiveThread = (threadId: string, preview: string) => {
    // 为确认框构造可读的线程名称，提示用户即将归档的目标。
    const confirmMessage = t("sidebar.thread.archiveConfirm", { preview });
    // 仅在用户明确确认后才触发归档请求。
    const confirmed = window.confirm(confirmMessage);
    if (!confirmed) return;
    void props.onArchiveThread(threadId);
  };

  // 统一封装线程打开行为，保持鼠标与键盘触发逻辑一致。
  const openThreadFromSidebar = (threadId: string) => {
    props.onOpenThread(threadId);
    closeDrawerIfNarrow();
  };

  // 让线程卡片支持键盘 Enter/Space 打开，补齐可访问性。
  const handleThreadCardKeyDown = (event: KeyboardEvent<HTMLDivElement>, threadId: string) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openThreadFromSidebar(threadId);
  };

  // 颜色选择器必须始终有值；未设置时使用默认蓝色占位。
  const accentColorInputValue = props.accentColor ?? "#2f73d6";
  // 背景色选择器必须始终有值；未设置时回退到当前主题的默认背景。
  const backgroundColorInputValue = props.backgroundColor ?? (props.theme === "dark" ? "#0d1422" : "#ffffff");
  // Accent 文本输入草稿：允许用户键入中间态（例如未闭合括号）而不打断输入。
  const [accentTextInputValue, setAccentTextInputValue] = useState(accentColorInputValue);
  // Background 文本输入草稿：与 Accent 一致，独立维护输入中间态。
  const [backgroundTextInputValue, setBackgroundTextInputValue] = useState(backgroundColorInputValue);

  useEffect(() => {
    setAccentTextInputValue(accentColorInputValue);
  }, [accentColorInputValue]);

  useEffect(() => {
    setBackgroundTextInputValue(backgroundColorInputValue);
  }, [backgroundColorInputValue]);

  // 统一处理突出色选择，保持组件为受控输入。
  const handleAccentColorChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    props.onAccentColorChange(nextValue);
    setAccentTextInputValue(nextValue);
  };

  // 统一处理背景色选择，保持组件为受控输入。
  const handleBackgroundColorChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    props.onBackgroundColorChange(nextValue);
    setBackgroundTextInputValue(nextValue);
  };

  // 处理 Accent 文本输入：允许 rgb/hex 两种格式。
  const handleAccentTextInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    setAccentTextInputValue(nextValue);
    props.onAccentColorChange(nextValue);
  };

  // Accent 文本框失焦时回写为当前可用规范值，避免残留非法内容。
  const handleAccentTextInputBlur = () => {
    const normalizedAccentColor = normalizeAccentColor(accentTextInputValue);
    if (normalizedAccentColor) props.onAccentColorChange(normalizedAccentColor);
    setAccentTextInputValue(normalizedAccentColor ?? accentColorInputValue);
  };

  // 处理 Background 文本输入：允许 rgb/hex 两种格式。
  const handleBackgroundTextInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    setBackgroundTextInputValue(nextValue);
    props.onBackgroundColorChange(nextValue);
  };

  // Background 文本框失焦时回写为当前可用规范值，避免残留非法内容。
  const handleBackgroundTextInputBlur = () => {
    const normalizedBackgroundColor = normalizeBackgroundColor(backgroundTextInputValue);
    if (normalizedBackgroundColor) props.onBackgroundColorChange(normalizedBackgroundColor);
    setBackgroundTextInputValue(normalizedBackgroundColor ?? backgroundColorInputValue);
  };

  // 侧栏头部第二行固定展示当前项目路径；未选择工作区时给出占位文本。
  const headerProjectPath = props.activeWorkspace ?? t("sidebar.projectPath.none");
  // 侧栏列表排序：运行中线程置顶，再按最近会话时间倒序。
  const sortedThreads = useMemo(
    () => props.threads.slice().sort((a, b) => compareSidebarThreads(a, b, props.runningTurnsByThread)),
    [props.threads, props.runningTurnsByThread],
  );

  return (
    <>
      {props.isNarrow && props.sidebarDrawerOpen ? <div className="sidebarOverlay" onClick={props.onCloseDrawer} /> : null}

      <aside className="sidebar" id="sidebar" aria-label={t("sidebar.aria.threads")}>
        <WorkspaceRail
          workspaces={props.workspaces}
          activeWorkspace={props.activeWorkspace}
          onSwitchWorkspace={switchWorkspaceFromRail}
          onAddWorkspace={openAddWorkspace}
          canAddWorkspace={props.canAddWorkspace}
        />

        <div className="threadSidebar">
          <div className="sidebarHeader">
            <div className="sidebarHeaderInfo">
              <div className="sidebarBrand">
                <CodexLogoMark className="sidebarBrandMark" />
                <div className="title sidebarBrandTitle">codex-cli-web</div>
              </div>
              <div className="sidebarHeaderSub" title={headerProjectPath}>
                {headerProjectPath}
              </div>
            </div>
            <div className="sidebarHeaderRight">
              <button className="sidebarCollapse" onClick={props.closeSidebar} title={t("sidebar.collapse")} aria-label={t("sidebar.collapse")}>
                X
              </button>
            </div>
          </div>

          <div className="sidebarActions">
            <button
              onClick={() => {
                props.onCreateThread();
                closeDrawerIfNarrow();
                setSettingsOpen(false);
              }}
            >
              {t("sidebar.newThread")}
            </button>
            <button
              className="sidebarSettingsTrigger"
              onClick={() => setSettingsOpen((open) => !open)}
              title={t("sidebar.settings.toggle")}
              aria-label={t("sidebar.settings.toggle")}
              aria-expanded={settingsOpen}
              aria-controls="sidebar-settings-panel"
            >
              {settingsOpen ? t("sidebar.settings.hide") : t("sidebar.settings.show")}
            </button>
          </div>

          <div id="sidebar-settings-panel" className={`sidebarSettingsPanel${settingsOpen ? " sidebarSettingsPanelOpen" : ""}`}>
            <button
              onClick={() => {
                runSettingAction(props.onRefreshThreads);
              }}
            >
              {t("sidebar.refresh")}
            </button>
            <button
              onClick={() => {
                runSettingAction(props.onLogout);
              }}
              title={props.user ? t("sidebar.logoutWithUser", { user: props.user }) : t("sidebar.logout")}
            >
              {t("sidebar.logout")}
            </button>
            {props.canManageUsers ? (
              <button
                onClick={() => {
                  runSettingAction(props.onOpenAdminUsers);
                }}
                title={t("sidebar.users.open")}
              >
                {t("sidebar.users")}
              </button>
            ) : null}
            {props.canManageMcp ? (
              <button
                onClick={() => {
                  runSettingAction(props.onOpenMcpManager);
                }}
                title={t("sidebar.mcp.open")}
              >
                {t("sidebar.mcp")}
              </button>
            ) : null}
            <button
              onClick={() => {
                runSettingAction(props.onToggleTheme);
              }}
              title={t("sidebar.theme.toggle")}
              aria-label={t("sidebar.theme.toggle")}
            >
              {t("sidebar.theme", { theme: themeLabel(props.theme) })}
            </button>
            <button
              onClick={() => {
                runSettingAction(props.onToggleLocale);
              }}
              title={t("language.switch")}
              aria-label={t("language.switch")}
            >
              {t("language.current", { locale: t(`language.${props.locale}`) })}
            </button>
            <label className="sidebarColorSetting" title={t("sidebar.accent")}>
              <span className="sidebarColorLabel">{t("sidebar.accent")}</span>
              <div className="sidebarColorControl">
                <input
                  className="sidebarColorTextInput"
                  type="text"
                  value={accentTextInputValue}
                  onChange={handleAccentTextInputChange}
                  onBlur={handleAccentTextInputBlur}
                  spellCheck={false}
                  placeholder={t("sidebar.accent.placeholder")}
                  aria-label={t("sidebar.accent.textInput")}
                />
                <input
                  className="sidebarColorInput"
                  type="color"
                  value={accentColorInputValue}
                  onChange={handleAccentColorChange}
                  aria-label={t("sidebar.accent.picker")}
                />
              </div>
            </label>
            <button
              onClick={() => {
                runSettingAction(props.onAccentColorReset);
              }}
              disabled={!props.accentColor}
              title={t("sidebar.accent.reset")}
              aria-label={t("sidebar.accent.reset")}
            >
              {t("sidebar.accent.reset")}
            </button>
            <label className="sidebarColorSetting" title={t("sidebar.background")}>
              <span className="sidebarColorLabel">{t("sidebar.background")}</span>
              <div className="sidebarColorControl">
                <input
                  className="sidebarColorTextInput"
                  type="text"
                  value={backgroundTextInputValue}
                  onChange={handleBackgroundTextInputChange}
                  onBlur={handleBackgroundTextInputBlur}
                  spellCheck={false}
                  placeholder={t("sidebar.background.placeholder")}
                  aria-label={t("sidebar.background.textInput")}
                />
                <input
                  className="sidebarColorInput"
                  type="color"
                  value={backgroundColorInputValue}
                  onChange={handleBackgroundColorChange}
                  aria-label={t("sidebar.background.picker")}
                />
              </div>
            </label>
            <button
              onClick={() => {
                runSettingAction(props.onBackgroundColorReset);
              }}
              disabled={!props.backgroundColor}
              title={t("sidebar.background.reset")}
              aria-label={t("sidebar.background.reset")}
            >
              {t("sidebar.background.reset")}
            </button>
            <button
              onClick={() => {
                runSettingAction(props.onToggleCompactView);
              }}
              title={t("sidebar.compact", { state: props.compactView ? t("common.on") : t("common.off") })}
              aria-label={t("sidebar.compact", { state: props.compactView ? t("common.on") : t("common.off") })}
            >
              {t("sidebar.compact", { state: props.compactView ? t("common.on") : t("common.off") })}
            </button>
          </div>

          <div className="threads">
            {props.threadsLoading ? (
              <div className="threadMeta">{t("sidebar.threads.loading")}</div>
            ) : (
              sortedThreads.map((thread) => {
                const runningTurnCount = props.runningTurnsByThread[thread.id] ?? 0;
                const isRunning = typeof runningTurnCount === "number" && runningTurnCount > 0;
                const runningSuffix = runningTurnCount > 1 ? ` (${runningTurnCount})` : "";
                const runningTitle = isRunning ? t("sidebar.thread.running", { suffix: runningSuffix }) : undefined;
                // 侧栏标题优先使用统一推导结果，确保与主区标题保持一致。
                const preview = props.derivedThreadTitleById[thread.id] || props.threadNameOverrides[thread.id]?.trim() || thread.preview || thread.id;
                const isArchiving = props.archivingThreadId === thread.id;
                return (
                  <div key={thread.id} className={`thread ${thread.id === props.currentThreadId ? "active" : ""}`} title={thread.cwd}>
                    <div
                      className="threadMain"
                      role="button"
                      tabIndex={0}
                      aria-label={t("sidebar.thread.open", { preview })}
                      onClick={() => openThreadFromSidebar(thread.id)}
                      onKeyDown={(event) => handleThreadCardKeyDown(event, thread.id)}
                    >
                      <div className="threadPreview">{preview}</div>
                      <div className="threadMeta">
                        <span>{thread.modelProvider || t("common.unknown")}</span>
                        <span className="threadMetaRight">
                          {props.pendingByThread[thread.id] ? (
                            <span className="threadPendingDot" aria-label={t("sidebar.thread.pending")} title={t("sidebar.thread.pending")} />
                          ) : null}
                          {isRunning ? <span className="threadRunningPulse" aria-label={runningTitle} title={runningTitle} /> : null}
                          <span>{formatTime(thread.updatedAt || thread.createdAt)}</span>
                        </span>
                      </div>
                    </div>
                    <button
                      className="threadArchiveIcon"
                      onClick={() => handleArchiveThread(thread.id, preview)}
                      disabled={isArchiving}
                      title={isArchiving ? t("sidebar.thread.archiving") : t("sidebar.thread.archive")}
                      aria-label={isArchiving ? t("sidebar.thread.archivingAria", { preview }) : t("sidebar.thread.archiveAria", { preview })}
                    >
                      <ArchiveIcon />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
