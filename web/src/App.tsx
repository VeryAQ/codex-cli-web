import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Socket } from "socket.io-client";
import { LoginView } from "./components/LoginView";
import { AppMain } from "./components/layout/AppMain";
import { AppSidebar } from "./components/layout/AppSidebar";
import { AppModalStack } from "./components/modals/AppModalStack";
import { deriveTodoPlanStateFromChatItems } from "./features/todo-plan-from-chat";
import { isSameTodoPlanSteps } from "./features/todo-plan";
import { mergeFileChangesModalItems, type FileChangesChatItem } from "./features/file-changes-modal-items";
import { filterWorkspacesByAllowedRoots, isSameWorkspacePath, isWorkspaceWithinRoot, sortWorkspacesUnique } from "./features/workspaces";
import { resolveWorkspaceSelection, shouldResetThreadOnWorkspaceChange } from "./features/workspace-selection";
import { canOpenWorkspaceModal, canRemoveWorkspaceEntry } from "./features/workspace-ui-permissions";
import { resolveThreadsListCwd } from "./features/threads-list-cwd";
import { resolveCollaborationModeAction, stripReasoningEffortFromCollab } from "./features/collaboration-actions";
import { buildDerivedThreadTitles } from "./features/thread-title";
import { normalizeThreadSummaries } from "./features/thread-utils";
import type { AppNotice, ApprovalRequiredNotice, SessionCompletedNotice } from "./features/approval-resolved-notice";
import {
  archiveThreadRequest,
  fetchThreadsList,
  setExperimentalFeatureRequest,
  setSkillEnabledRequest,
} from "./features/app-api";
import {
  mergeModelLists,
} from "./features/app-settings";
import { resolveNextAuthPath } from "./features/auth-routes";
import { nextTheme, normalizeAccentColor, normalizeBackgroundColor } from "./features/theme";
import {
  appendOptimisticUserMessageToThread,
  buildOptimisticUserMessage,
  patchUserMessageDeliveryStatusByClientMessageId,
} from "./features/local-message-status";
import { onAuthExpired } from "./features/auth-expired";
import { useI18n } from "./i18n/context";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { useAuthMe } from "./hooks/useAuthMe";
import { useAppCatalogs } from "./hooks/useAppCatalogs";
import { useAppModalHandlers } from "./hooks/useAppModalHandlers";
import { useAppUiActions } from "./hooks/useAppUiActions";
import { useBackendStatusPoll } from "./hooks/useBackendStatusPoll";
import { useComposerDraftCache } from "./hooks/useComposerDraftCache";
import { useComposerHandlers } from "./hooks/useComposerHandlers";
import { usePendingAttachments } from "./hooks/usePendingAttachments";
import { usePersistedAppSettings } from "./hooks/usePersistedAppSettings";
import { useSidebarDrawerEffects } from "./hooks/useSidebarDrawerEffects";
import { useProposedPlanActions } from "./hooks/useProposedPlanActions";
import { useSessionHandlers } from "./hooks/useSessionHandlers";
import { useSkillsForPicker } from "./hooks/useSkillsForPicker";
import { useThreadView } from "./hooks/useThreadView";
import { useThreadFileChangesBaseline } from "./hooks/useThreadFileChangesBaseline";
import { useToolbarActions } from "./hooks/useToolbarActions";
import { useThreadStartDefaults } from "./hooks/useThreadStartDefaults";
import { useUserWorkspaceDirs } from "./hooks/useUserWorkspaceDirs";
import { useUserSettingsSync } from "./hooks/useUserSettingsSync";
import { useWsBridge } from "./hooks/useWsBridge";
import type {
  ChatItem,
  CollaborationMode,
  CollaborationModeKind,
  ConnectionStatus,
  UserRole,
  PendingRequest,
  PendingUserInputDraft,
  ThreadModelOverride,
  ThreadPermissionsOverride,
  ThreadSummary,
  ThreadHistoryPagingMeta,
  ThreadTurnsMeta,
  TodoPlanState,
  TodoPlanUpdate,
  WebModelDefaults,
  WsStatus,
} from "./types/app";

const APP_ERROR_BANNER_AUTO_DISMISS_MS = 3500;
const SUBMIT_ACK_TIMEOUT_MS = 15_000;
const THREAD_SWITCH_OVERLAY_TIMEOUT_MS = 12_000;
const CHAT_REFRESH_OVERLAY_TIMEOUT_MS = 12_000;

export default function App() {
  const { locale, setLocale, t, toggleLocale } = useI18n();
  const wsRef = useRef<Socket | null>(null);
  const reconnectAttempt = useRef(0);
  const wsOutboxRef = useRef<Map<string, { message: Record<string, unknown>; enqueuedAtMs: number; expiresAtMs: number | null }>>(new Map());
  const userInputDraftByThreadRef = useRef<Record<string, PendingUserInputDraft>>({});
  const submitAckTimeoutByClientMessageIdRef = useRef<Record<string, number>>({});
  // 会话切换遮蔽层超时定时器：避免网络异常时遮蔽层长时间不消失。
  const threadSwitchOverlayTimeoutRef = useRef<number | null>(null);
  // 聊天手动刷新遮蔽层超时定时器：避免刷新链路异常导致遮蔽层常驻。
  const chatRefreshOverlayTimeoutRef = useRef<number | null>(null);
  // 会话列表请求序号：仅最新请求允许落地，避免切换 workspace 时旧响应覆盖新列表。
  const latestThreadsListRequestIdRef = useRef(0);
  // 防止同一轮“401 风暴”触发多次 logout，造成重复请求和状态抖动。
  const authExpiredHandlingRef = useRef(false);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);

  const isNarrow = useMediaQuery("(max-width: 900px)");
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false);

  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [error, setError] = useState<string | null>(null);
  // 用于在登录/登出后强制刷新 `/api/auth/me`（拿到 role/workspaces）。
  const [authReloadToken, setAuthReloadToken] = useState(0);
  // 当前用户的“允许工作区根目录列表”由后端返回；前端只做展示过滤，真正鉴权仍由后端兜底。
  const { auth, setAuth, user, setUser, role, workspaces: allowedWorkspaceRoots } = useAuthMe({
    setError,
    reloadToken: authReloadToken,
  });
  const { backendReachability, backendStatus } = useBackendStatusPoll({ connected: status === "connected" });
  const [wsStatusSnapshot, setWsStatusSnapshot] = useState<WsStatus["snapshot"] | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  // 会话列表加载态：用于在切换工作区后避免短暂展示旧会话。
  const [threadsLoading, setThreadsLoading] = useState(false);
  // 会话切换遮蔽态：在线程切换发起到 thread_opened 完成期间阻断主区域交互。
  const [threadSwitching, setThreadSwitching] = useState(false);
  // 聊天手动刷新态：用于在主区域展示“刷新中”可感知反馈。
  const [chatRefreshing, setChatRefreshing] = useState(false);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(() => localStorage.getItem("threadId"));
  const { composerText, setComposerText } = useComposerDraftCache({ currentThreadId });
  // 记录当前正在归档的线程，避免重复点击造成并发请求。
  const [archivingThreadId, setArchivingThreadId] = useState<string | null>(null);
  const { pendingAttachments, attachmentUploading, clearPendingAttachments, removePendingAttachment, uploadAttachmentFiles } = usePendingAttachments({
    currentThreadId,
    composerTextareaRef,
    imageFileInputRef,
    setError,
  });
  const {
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
  } = usePersistedAppSettings();

  // 用户配置同步：登录后从服务端拉取，并在本地变更后防抖回写。
  useUserSettingsSync({
    auth,
    username: user,
    setError,
    state: {
      locale,
      theme,
      accentColor,
      backgroundColor,
      sidebarCollapsed,
      compactView,
      threadNameOverrides,
      threadModelOverrides,
      webModelDefaults,
      customModels,
      threadPermissionsOverrides,
      threadCollaborationOverrides,
      defaultWorkspace,
    },
    setters: {
      setLocale,
      setTheme,
      setAccentColor,
      setBackgroundColor,
      setSidebarCollapsed,
      setCompactView,
      setThreadNameOverrides,
      setThreadModelOverrides,
      setWebModelDefaults,
      setCustomModels,
      setThreadPermissionsOverrides,
      setThreadCollaborationOverrides,
      setDefaultWorkspace,
    },
  });

  // member 当前选择的工作区：仅在内存中保存，避免污染 admin 的本地持久化设置。
  const [memberWorkspace, setMemberWorkspace] = useState<string | null>(null);

  // 角色信息来自 `/api/auth/me`；在 role 还未回填前做保守推断（永不前端推断 admin）。
  const effectiveRole: UserRole | null = role ?? (user ? "member" : null);
  const isAdmin = effectiveRole === "admin";
  const { workspaceDirs: userWorkspaceDirs, addWorkspaceDir, removeWorkspaceDir } = useUserWorkspaceDirs({
    auth,
    username: user,
    setError,
  });

  // 前端只展示“允许根目录范围内”的工作区，避免把用户不可用的工作区暴露到 UI。
  const effectiveWorkspaces = useMemo(() => {
    if (!allowedWorkspaceRoots.length) return [];
    // 工作区展示来源：权限根目录 + 用户保存目录 + 已有线程目录，最终统一按允许根目录过滤。
    const threadCwds = threads.map((t) => String(t.cwd ?? "").trim()).filter(Boolean);
    const merged = sortWorkspacesUnique([...allowedWorkspaceRoots, ...userWorkspaceDirs, ...threadCwds]);
    const filtered = filterWorkspacesByAllowedRoots(merged, allowedWorkspaceRoots);
    return sortWorkspacesUnique(filtered);
  }, [allowedWorkspaceRoots, threads, userWorkspaceDirs]);
  const activeWorkspace = isAdmin ? defaultWorkspace : memberWorkspace;
  const threadStartDefaults = useThreadStartDefaults(auth);
  const [showModel, setShowModel] = useState(false);
  const [showCollabModel, setShowCollabModel] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  const [showExperimental, setShowExperimental] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const [showResume, setShowResume] = useState(false);
  const [showWorkspace, setShowWorkspace] = useState(false);
  // admin 用户管理弹窗：仅管理员可打开。
  const [showAdminUsers, setShowAdminUsers] = useState(false);
  // admin MCP 管理弹窗：仅管理员可打开。
  const [showMcpManager, setShowMcpManager] = useState(false);
  // 是否允许打开“工作区/工作目录”弹窗：前端不对已登录用户做角色硬限制。
  const canOpenWorkspaceModalForUser = useMemo(
    () => canOpenWorkspaceModal({ role: effectiveRole, allowedWorkspaceRoots }),
    [allowedWorkspaceRoots, effectiveRole],
  );
  const setShowWorkspaceSafe = useCallback<Dispatch<SetStateAction<boolean>>>(
    (valueOrUpdater) => {
      // 保留统一入口，便于后续扩展开关逻辑；当前只负责切换状态，不做权限硬拦截。
      setShowWorkspace((prev) => (typeof valueOrUpdater === "function" ? valueOrUpdater(prev) : valueOrUpdater));
    },
    [],
  );
  const {
    modelList,
    modelListLoading,
    modelListError,
    loadModels,
    experimentalList,
    experimentalLoading,
    experimentalError,
    loadExperimental,
    skillsList,
    skillsLoading,
    skillsError,
    loadSkills,
    collaborationList,
    loadCollaborationModes,
  } = useAppCatalogs();
  const [chatByThread, setChatByThread] = useState<Record<string, ChatItem[]>>({});
  const [threadTurnsMetaByThread, setThreadTurnsMetaByThread] = useState<Record<string, ThreadTurnsMeta>>({});
  const [threadHistoryMetaByThread, setThreadHistoryMetaByThread] = useState<Record<string, ThreadHistoryPagingMeta>>({});
  // 线程级上下文使用率（百分比），由后端解析并通过 websocket 下发。
  const [threadContextUsagePercentByThread, setThreadContextUsagePercentByThread] = useState<Record<string, number>>({});
  // 线程级 TODO/Checklist（Codex CLI 的 todo 列表），由 `turn/plan/updated` 事件驱动。
  const [todoPlanByThread, setTodoPlanByThread] = useState<Record<string, TodoPlanState>>({});
  const [showChanges, setShowChanges] = useState(false);
  const [pendingByThread, setPendingByThread] = useState<Record<string, PendingRequest>>({});
  const [dismissedProposedPlanByThread, setDismissedProposedPlanByThread] = useState<Record<string, string>>({});
  const [pendingWebUiVersion, setPendingWebUiVersion] = useState<string | null>(null);
  // 顶部提示条：统一承载 required（待处理）与 session_completed（会话完成）两类通知。
  const [approvalResolvedNotice, setApprovalResolvedNotice] = useState<AppNotice | null>(null);
  // 通知跳转后的回跳目标：用于一键返回到跳转前的线程。
  const [noticeJumpBack, setNoticeJumpBack] = useState<{ threadId: string } | null>(null);
  // 待跳转的 pending 卡片（由 notice 点击触发）：由 ChatView 消费并在滚动后回调清理。
  const [pendingChatJump, setPendingChatJump] = useState<{ threadId: string; pendingKey: string } | null>(null);
  const seenWebUiVersionRef = useRef<string | null>(null);
  const dismissedWebUiVersionRef = useRef<string | null>(null);
  // required notice 去重：避免重复 ws 推送造成提示重复出现。
  const lastApprovalRequiredNoticeTokenRef = useRef<string | null>(null);
  // 仅用于 notice 点击跳转：记录待同步 workspace 的目标线程。
  const pendingNoticeWorkspaceSyncThreadIdRef = useRef<string | null>(null);
  // 仅用于 notice 点击跳转：记录来源线程，便于跳转成功后提供“回跳”入口。
  const pendingNoticeReturnThreadIdRef = useRef<string | null>(null);
  // 保持当前线程快照给稳定回调使用，避免把 socket 回调绑定到陈旧闭包。
  const currentThreadIdForNoticeRef = useRef<string | null>(null);
  // 保持当前会话列表过滤 cwd 快照：用于判断 thread_opened 是否允许写入当前列表。
  const threadsListCwdForOpenedThreadRef = useRef<string | null>(null);
  const threadCwdByIdForNoticeRef = useRef<Map<string, string>>(new Map());
  const userWorkspaceDirsForNoticeRef = useRef<Set<string>>(new Set());
  // 通知跳转目录同步依赖：通过 ref 保持“最新权限/角色”供稳定回调读取。
  const allowedWorkspaceRootsForNoticeRef = useRef<string[]>([]);
  const isAdminForNoticeRef = useRef<boolean>(false);
  const addWorkspaceDirForNoticeRef = useRef(addWorkspaceDir);
  // submit 长时间未收到 ack 时，给用户可读失败原因，避免只看到“发送失败”。
  const submitAckTimeoutReason = useMemo(
    () => t("app.submitTimeoutReason", { seconds: Math.floor(SUBMIT_ACK_TIMEOUT_MS / 1000) }),
    [t],
  );

  useEffect(() => {
    // 从 admin 切到 member 时，确保关闭工作区管理弹窗。
    if (!isAdmin) setShowWorkspace(false);
  }, [isAdmin]);

  useEffect(() => {
    // 从 admin 切到 member 时，确保关闭用户管理弹窗（member 完全不可见）。
    if (!isAdmin) setShowAdminUsers(false);
  }, [isAdmin]);

  useEffect(() => {
    // 从 admin 切到 member 时，确保关闭 MCP 管理弹窗（member 完全不可见）。
    if (!isAdmin) setShowMcpManager(false);
  }, [isAdmin]);

  useEffect(() => {
    // member 的 activeWorkspace 必须来自服务端分配列表；缺省时自动回退到首个可用工作区。
    if (auth !== "authed" || isAdmin) {
      setMemberWorkspace(null);
      return;
    }
    const nextMemberWorkspace = resolveWorkspaceSelection({
      allowedWorkspaceRoots,
      effectiveWorkspaces,
      currentWorkspace: memberWorkspace,
    });
    if (nextMemberWorkspace === memberWorkspace) return;
    setMemberWorkspace(nextMemberWorkspace);
  }, [allowedWorkspaceRoots, auth, effectiveWorkspaces, isAdmin, memberWorkspace]);

  useEffect(() => {
    // admin 未选中工作目录时，自动回退到首个可用工作区，避免出现“未选择项目路径”。
    if (auth !== "authed" || !isAdmin) return;
    const nextDefaultWorkspace = resolveWorkspaceSelection({
      allowedWorkspaceRoots,
      effectiveWorkspaces,
      currentWorkspace: defaultWorkspace,
    });
    if (nextDefaultWorkspace === defaultWorkspace) return;
    setDefaultWorkspace(nextDefaultWorkspace);
  }, [auth, allowedWorkspaceRoots, defaultWorkspace, effectiveWorkspaces, isAdmin, setDefaultWorkspace]);

  useEffect(() => {
    // 登出/未登录时清空线程级状态，避免切换账号后复用旧值。
    if (auth !== "authed") {
      setThreadContextUsagePercentByThread({});
      setTodoPlanByThread({});
    }
  }, [auth]);

  useEffect(() => {
    // 同步当前线程快照：供 notice 回调读取“实时线程”，并保持回调引用稳定。
    const normalizedCurrentThreadId = typeof currentThreadId === "string" ? currentThreadId.trim() : "";
    currentThreadIdForNoticeRef.current = normalizedCurrentThreadId || null;
  }, [currentThreadId]);

  useEffect(() => {
    // 同步当前列表过滤 cwd：用于 thread_opened 时判定“是否应写入当前列表”。
    const normalizedActiveWorkspace = typeof activeWorkspace === "string" ? activeWorkspace.trim() : "";
    threadsListCwdForOpenedThreadRef.current = normalizedActiveWorkspace || null;
  }, [activeWorkspace]);

  useEffect(() => {
    userWorkspaceDirsForNoticeRef.current = new Set(userWorkspaceDirs.map((dir) => String(dir ?? "").trim()).filter(Boolean));
  }, [userWorkspaceDirs]);

  useEffect(() => {
    if (auth !== "authed") {
      threadCwdByIdForNoticeRef.current = new Map();
      return;
    }
    const nextThreadCwdById = threadCwdByIdForNoticeRef.current;
    for (const thread of threads) {
      const normalizedThreadId = String(thread.id ?? "").trim();
      const normalizedThreadCwd = String(thread.cwd ?? "").trim();
      if (!normalizedThreadId || !normalizedThreadCwd) continue;
      nextThreadCwdById.set(normalizedThreadId, normalizedThreadCwd);
    }
  }, [auth, threads]);

  useEffect(() => {
    if (!noticeJumpBack) return;
    const normalizedCurrentThreadId = typeof currentThreadId === "string" ? currentThreadId.trim() : "";
    if (!normalizedCurrentThreadId) return;
    // 用户已回到来源线程时自动收起回跳提示，避免提示残留。
    if (normalizedCurrentThreadId === noticeJumpBack.threadId) setNoticeJumpBack(null);
  }, [currentThreadId, noticeJumpBack]);

  useEffect(() => {
    // 同步通知跳转可见根目录：避免旧闭包使用过期权限造成工作区异常切换。
    allowedWorkspaceRootsForNoticeRef.current = allowedWorkspaceRoots;
  }, [allowedWorkspaceRoots]);

  useEffect(() => {
    // 同步当前角色到 ref：通知跳转时按最新角色更新 active workspace。
    isAdminForNoticeRef.current = isAdmin;
  }, [isAdmin]);

  useEffect(() => {
    // 同步 workspace 持久化函数：确保通知跳转时写入的是最新回调引用。
    addWorkspaceDirForNoticeRef.current = addWorkspaceDir;
  }, [addWorkspaceDir]);

  /**
   * 接收 websocket 上报的线程上下文使用率，并落到 App 状态里供 UI 使用。
   */
  const onThreadContextUsage = useCallback((payload: { threadId: string; usagePercent: number }) => {
    const normalizedThreadId = payload.threadId.trim();
    if (!normalizedThreadId) return;
    // 同一数值不触发 state 更新，减少渲染抖动。
    setThreadContextUsagePercentByThread((prev) => {
      const previousUsagePercent = prev[normalizedThreadId];
      if (previousUsagePercent === payload.usagePercent) return prev;
      return { ...prev, [normalizedThreadId]: payload.usagePercent };
    });
  }, []);

  /**
   * 接收 websocket 上报的线程 TODO/Checklist 更新，并落到 App 状态里供 UI 使用。
   */
  const onThreadTodoPlanUpdate = useCallback((payload: TodoPlanUpdate) => {
    const normalizedThreadId = payload.threadId.trim();
    if (!normalizedThreadId) return;

    // 同一计划内容不触发 state 更新，减少渲染抖动。
    setTodoPlanByThread((prev) => {
      const previousPlan = prev[normalizedThreadId];
      if (
        previousPlan &&
        previousPlan.turnId === payload.turnId &&
        previousPlan.explanation === payload.explanation &&
        isSameTodoPlanSteps(previousPlan.plan, payload.plan)
      ) {
        return prev;
      }

      return {
        ...prev,
        [normalizedThreadId]: {
          turnId: payload.turnId,
          explanation: payload.explanation,
          plan: payload.plan,
          updatedAtMs: Date.now(),
        },
      };
    });
  }, []);

  /**
   * 接收 websocket 上报的 `user_input_required` 提示：在“需要处理”阶段展示可跳转 notice。
   * 说明：该回调必须保持稳定；useWsBridge 的 socket effect 仅依赖 auth，避免闭包陈旧。
   */
  const onUserInputRequiredNotice = useCallback((notice: ApprovalRequiredNotice) => {
    const normalizedThreadId = notice.threadId.trim();
    const normalizedPendingKey = notice.pendingKey.trim();
    if (!normalizedThreadId || !normalizedPendingKey) return;
    // 当前正在看的线程不再弹通知，避免无意义打扰。
    if (currentThreadIdForNoticeRef.current === normalizedThreadId) return;
    const noticeThreadCwd = threadCwdByIdForNoticeRef.current.get(normalizedThreadId);
    const normalizedNoticeThreadCwd = String(noticeThreadCwd ?? "").trim();
    if (!normalizedNoticeThreadCwd) return;
    const activeWorkspaceCwd = threadsListCwdForOpenedThreadRef.current;
    const isInActiveWorkspace = activeWorkspaceCwd ? isSameWorkspacePath(normalizedNoticeThreadCwd, activeWorkspaceCwd) : false;
    const isInAddedWorkspace = userWorkspaceDirsForNoticeRef.current.has(normalizedNoticeThreadCwd);
    if (!isInActiveWorkspace && !isInAddedWorkspace) return;
    const noticeToken = `${normalizedThreadId}:${String(notice.requestId)}:${normalizedPendingKey}`;
    if (lastApprovalRequiredNoticeTokenRef.current === noticeToken) return;
    lastApprovalRequiredNoticeTokenRef.current = noticeToken;

    setApprovalResolvedNotice((prev) => {
      if (!prev) return notice;
      if (prev.type === "required") {
        const sameToken = `${prev.threadId}:${String(prev.requestId)}:${prev.pendingKey}` === noticeToken;
        if (sameToken) return prev;
      }
      return notice;
    });
  }, []);

  /**
   * 接收 websocket 上报的会话完成通知：线程活跃计数从 >0 降为 0 时触发。
   */
  const onSessionCompletedNotice = useCallback((notice: SessionCompletedNotice) => {
    const normalizedThreadId = notice.threadId.trim();
    if (!normalizedThreadId) return;
    // 当前正在看的线程不再弹通知，用户已在上下文内可直接看到完成状态。
    if (currentThreadIdForNoticeRef.current === normalizedThreadId) return;
    const noticeThreadCwd = threadCwdByIdForNoticeRef.current.get(normalizedThreadId);
    const normalizedNoticeThreadCwd = String(noticeThreadCwd ?? "").trim();
    if (!normalizedNoticeThreadCwd) return;
    const activeWorkspaceCwd = threadsListCwdForOpenedThreadRef.current;
    const isInActiveWorkspace = activeWorkspaceCwd ? isSameWorkspacePath(normalizedNoticeThreadCwd, activeWorkspaceCwd) : false;
    const isInAddedWorkspace = userWorkspaceDirsForNoticeRef.current.has(normalizedNoticeThreadCwd);
    if (!isInActiveWorkspace && !isInAddedWorkspace) return;
    setApprovalResolvedNotice(notice);
  }, []);

  useEffect(() => {
    const normalizedCurrentThreadId = typeof currentThreadId === "string" ? currentThreadId.trim() : "";
    if (!normalizedCurrentThreadId) return;
    // 用户切到通知所属线程后，自动收起同线程通知，避免提示残留。
    setApprovalResolvedNotice((previousNotice) => {
      if (!previousNotice) return previousNotice;
      const normalizedNoticeThreadId = previousNotice.threadId.trim();
      if (!normalizedNoticeThreadId) return previousNotice;
      if (normalizedNoticeThreadId !== normalizedCurrentThreadId) return previousNotice;
      return null;
    });
  }, [currentThreadId]);

  const patchDeliveryStatus = useCallback(
    (clientMessageId: string, nextStatus: "pending" | "sent" | "failed", failureReason?: string | null) => {
      setChatByThread((prevChatByThread) =>
        patchUserMessageDeliveryStatusByClientMessageId({
          prev: prevChatByThread,
          clientMessageId,
          nextStatus,
          failureReason,
        }),
      );
    },
    [],
  );

  const appendOptimisticUserMessage = useCallback(
    (payload: { threadId: string; text: string; clientMessageId: string; ts: number }) => {
      const optimisticUserMessage = buildOptimisticUserMessage(payload);
      setChatByThread((prevChatByThread) =>
        appendOptimisticUserMessageToThread({
          prev: prevChatByThread,
          threadId: payload.threadId,
          message: optimisticUserMessage,
        }),
      );

      const existingTimerId = submitAckTimeoutByClientMessageIdRef.current[payload.clientMessageId];
      if (typeof existingTimerId === "number") window.clearTimeout(existingTimerId);
      // If submit ack is missing for too long, degrade to "failed" so user can see delivery state.
      submitAckTimeoutByClientMessageIdRef.current[payload.clientMessageId] = window.setTimeout(() => {
        delete submitAckTimeoutByClientMessageIdRef.current[payload.clientMessageId];
        patchDeliveryStatus(payload.clientMessageId, "failed", submitAckTimeoutReason);
      }, SUBMIT_ACK_TIMEOUT_MS);
    },
    [patchDeliveryStatus],
  );

  const onSubmitAck = useCallback(
    (clientMessageId: string) => {
      const existingTimerId = submitAckTimeoutByClientMessageIdRef.current[clientMessageId];
      if (typeof existingTimerId === "number") {
        window.clearTimeout(existingTimerId);
        delete submitAckTimeoutByClientMessageIdRef.current[clientMessageId];
      }
      patchDeliveryStatus(clientMessageId, "sent", null);
    },
    [patchDeliveryStatus],
  );

  const onSubmitError = useCallback(
    (clientMessageId: string, reason: string) => {
      // 服务端显式返回 submit 错误时，立即标记对应消息失败并取消超时定时器。
      const existingTimerId = submitAckTimeoutByClientMessageIdRef.current[clientMessageId];
      if (typeof existingTimerId === "number") {
        window.clearTimeout(existingTimerId);
        delete submitAckTimeoutByClientMessageIdRef.current[clientMessageId];
      }
      patchDeliveryStatus(clientMessageId, "failed", reason);
    },
    [patchDeliveryStatus],
  );

  /**
   * 仅在“通知触发的线程跳转”成功后，同步 active workspace 到目标线程 cwd。
   * 注意：这里不清空当前线程，避免刚切过去又被 workspace 切换逻辑重置。
   */
  const syncWorkspaceForNoticeOpenedThread = useCallback(
    (threadCwd: string | null | undefined) => {
      const normalizedThreadCwd = String(threadCwd ?? "").trim();
      if (!normalizedThreadCwd) return;
      const allowedWorkspaceRootsForNotice = allowedWorkspaceRootsForNoticeRef.current;
      // 仅在“当前可见根目录”已就绪时才同步，避免把 active workspace 写成后续会被回退的无效值。
      if (!allowedWorkspaceRootsForNotice.length) return;
      const withinAllowedRoots = allowedWorkspaceRootsForNotice.some((workspaceRoot) =>
        isWorkspaceWithinRoot(workspaceRoot, normalizedThreadCwd),
      );
      if (!withinAllowedRoots) return;

      if (isAdminForNoticeRef.current) {
        setDefaultWorkspace((previousWorkspace) =>
          previousWorkspace === normalizedThreadCwd ? previousWorkspace : normalizedThreadCwd,
        );
      } else {
        setMemberWorkspace((previousWorkspace) =>
          previousWorkspace === normalizedThreadCwd ? previousWorkspace : normalizedThreadCwd,
        );
      }

      void addWorkspaceDirForNoticeRef.current(normalizedThreadCwd);
    },
    [setDefaultWorkspace],
  );

  useEffect(() => {
    return () => {
      for (const timerId of Object.values(submitAckTimeoutByClientMessageIdRef.current)) {
        if (typeof timerId === "number") window.clearTimeout(timerId);
      }
      submitAckTimeoutByClientMessageIdRef.current = {};
    };
  }, []);

  // 清理会话切换遮蔽层超时定时器，避免重复触发与内存泄露。
  const clearThreadSwitchOverlayTimeout = useCallback(() => {
    const threadSwitchOverlayTimeoutId = threadSwitchOverlayTimeoutRef.current;
    if (threadSwitchOverlayTimeoutId === null) return;
    window.clearTimeout(threadSwitchOverlayTimeoutId);
    threadSwitchOverlayTimeoutRef.current = null;
  }, []);

  // 开启会话切换遮蔽层，并注册兜底超时自动关闭。
  const startThreadSwitchOverlay = useCallback(() => {
    setThreadSwitching(true);
    clearThreadSwitchOverlayTimeout();
    threadSwitchOverlayTimeoutRef.current = window.setTimeout(() => {
      threadSwitchOverlayTimeoutRef.current = null;
      setThreadSwitching(false);
    }, THREAD_SWITCH_OVERLAY_TIMEOUT_MS);
  }, [clearThreadSwitchOverlayTimeout]);

  // 结束会话切换遮蔽层，并同步清理超时定时器。
  const stopThreadSwitchOverlay = useCallback(() => {
    clearThreadSwitchOverlayTimeout();
    setThreadSwitching(false);
  }, [clearThreadSwitchOverlayTimeout]);

  // 清理聊天刷新遮蔽层超时定时器，避免重复触发与内存泄露。
  const clearChatRefreshOverlayTimeout = useCallback(() => {
    const chatRefreshOverlayTimeoutId = chatRefreshOverlayTimeoutRef.current;
    if (chatRefreshOverlayTimeoutId === null) return;
    window.clearTimeout(chatRefreshOverlayTimeoutId);
    chatRefreshOverlayTimeoutRef.current = null;
  }, []);

  // 开启聊天刷新遮蔽层，并注册兜底超时自动关闭。
  const startChatRefreshOverlay = useCallback(() => {
    setChatRefreshing(true);
    clearChatRefreshOverlayTimeout();
    chatRefreshOverlayTimeoutRef.current = window.setTimeout(() => {
      chatRefreshOverlayTimeoutRef.current = null;
      setChatRefreshing(false);
    }, CHAT_REFRESH_OVERLAY_TIMEOUT_MS);
  }, [clearChatRefreshOverlayTimeout]);

  // 结束聊天刷新遮蔽层，并同步清理超时定时器。
  const stopChatRefreshOverlay = useCallback(() => {
    clearChatRefreshOverlayTimeout();
    setChatRefreshing(false);
  }, [clearChatRefreshOverlayTimeout]);

  useEffect(() => {
    return () => {
      clearThreadSwitchOverlayTimeout();
    };
  }, [clearThreadSwitchOverlayTimeout]);

  useEffect(() => {
    return () => {
      clearChatRefreshOverlayTimeout();
    };
  }, [clearChatRefreshOverlayTimeout]);

  /**
   * 判定 `thread_opened` 是否应写入“当前显示中的会话列表”。
   * 规则：
   * - admin 且未选 workspace（列表不按 cwd 过滤）时，允许写入；
   * - 其余场景仅允许 `thread.cwd === 当前 workspace cwd`。
   */
  const shouldIncludeOpenedThreadInList = useCallback((payload: { threadId: string; cwd: string | null }) => {
    const normalizedThreadCwd = String(payload.cwd ?? "").trim();
    if (!normalizedThreadCwd) return false;
    const currentListCwd = threadsListCwdForOpenedThreadRef.current;
    if (!currentListCwd) return isAdminForNoticeRef.current;
    return isSameWorkspacePath(normalizedThreadCwd, currentListCwd);
  }, []);

  const { queueWsMessage, send, openThread: openThreadRaw, loadEarlierHistoryMessages } = useWsBridge({
    auth,
    currentThreadId,
    chatByThread,
    threadTurnsMetaByThread,
    threadHistoryMetaByThread,
    historyPageLimit: typeof threadStartDefaults.historyPageLimit === "number" ? threadStartDefaults.historyPageLimit : null,
    webModelDefaults,
    wsRef,
    reconnectAttemptRef: reconnectAttempt,
    wsOutboxRef,
    setAuth,
    setUser,
    setStatus,
    setThreads,
    setWsStatusSnapshot,
    setCurrentThreadId,
    setThreadTurnsMetaByThread,
    setThreadHistoryMetaByThread,
    setChatByThread,
    setPendingByThread,
    setError,
    onSubmitAck,
    onSubmitError,
    onThreadContextUsage,
    onThreadTodoPlanUpdate,
    onUserInputRequiredNotice,
    onSessionCompletedNotice,
    shouldIncludeOpenedThreadInList,
    onThreadOpened: (payload) => {
      const normalizedThreadId = String(payload.threadId ?? "").trim();
      const normalizedThreadCwd = String(payload.cwd ?? "").trim();
      if (normalizedThreadId && normalizedThreadCwd) {
        threadCwdByIdForNoticeRef.current.set(normalizedThreadId, normalizedThreadCwd);
      }
      stopThreadSwitchOverlay();
      stopChatRefreshOverlay();
      const pendingNoticeThreadId = pendingNoticeWorkspaceSyncThreadIdRef.current;
      const pendingNoticeReturnThreadId = pendingNoticeReturnThreadIdRef.current;
      if (!pendingNoticeThreadId) return;
      pendingNoticeWorkspaceSyncThreadIdRef.current = null;
      pendingNoticeReturnThreadIdRef.current = null;
      if (pendingNoticeThreadId !== payload.threadId) return;
      syncWorkspaceForNoticeOpenedThread(payload.cwd);
      if (pendingNoticeReturnThreadId && pendingNoticeReturnThreadId !== payload.threadId) {
        setNoticeJumpBack({ threadId: pendingNoticeReturnThreadId });
      } else {
        setNoticeJumpBack(null);
      }
    },
    onThreadOpenFailed: () => {
      pendingNoticeWorkspaceSyncThreadIdRef.current = null;
      pendingNoticeReturnThreadIdRef.current = null;
      stopThreadSwitchOverlay();
      stopChatRefreshOverlay();
    },
  });

  const openThread = useCallback(
    (threadId?: string) => {
      const normalizedCurrentThreadId = typeof currentThreadId === "string" ? currentThreadId.trim() : "";
      const normalizedTargetThreadId = typeof threadId === "string" ? threadId.trim() : "";
      if (normalizedTargetThreadId) {
        // 仅在真正切换到其他线程时显示遮蔽层；重复打开当前线程不阻断交互。
        const shouldShowSwitchOverlay = !normalizedCurrentThreadId || normalizedCurrentThreadId !== normalizedTargetThreadId;
        if (shouldShowSwitchOverlay) startThreadSwitchOverlay();
        openThreadRaw(normalizedTargetThreadId);
        return;
      }
      // 新建线程也属于会话切换流程，统一显示遮蔽层。
      startThreadSwitchOverlay();
      const cwd = typeof activeWorkspace === "string" ? activeWorkspace.trim() : "";
      openThreadRaw(undefined, { cwd: cwd || undefined });
    },
    [activeWorkspace, currentThreadId, openThreadRaw, startThreadSwitchOverlay],
  );

  /**
   * 手动刷新当前线程聊天消息：复用现有 open_thread 流程，避免引入额外协议。
   */
  const refreshCurrentThreadMessages = useCallback(() => {
    const normalizedCurrentThreadId = typeof currentThreadId === "string" ? currentThreadId.trim() : "";
    if (!normalizedCurrentThreadId) return;
    // 点击刷新时显式给出“刷新中”反馈，避免用户误判未触发。
    startChatRefreshOverlay();
    openThread(normalizedCurrentThreadId);
  }, [currentThreadId, openThread, startChatRefreshOverlay]);

  // 切换工作区后清空当前线程选择，避免聊天区继续显示旧工作区的内容。
  const clearThreadSelectionForWorkspaceSwitch = useCallback(() => {
    setCurrentThreadId(null);
    localStorage.removeItem("threadId");
  }, []);

  // 统一按角色与当前 workspace 状态决定会话列表请求的 cwd。
  const threadsListCwd = useMemo(() => {
    return resolveThreadsListCwd({
      isAdmin,
      activeWorkspace,
    });
  }, [activeWorkspace, isAdmin]);

  // 发起会话列表请求：统一直接走服务端，由服务端负责缓存策略。
  const requestThreadsForCwd = useCallback(
    (cwd: string | null) => {
      const normalizedCwd = typeof cwd === "string" ? cwd.trim() : "";
      // member 在刷新早期可能尚未完成 workspace 选择，此时不发请求，避免列表与目录错位。
      if (!isAdmin && !normalizedCwd) {
        latestThreadsListRequestIdRef.current += 1;
        setThreads([]);
        setThreadsLoading(false);
        return;
      }

      const requestId = latestThreadsListRequestIdRef.current + 1;
      latestThreadsListRequestIdRef.current = requestId;
      setThreadsLoading(true);
      setThreads([]);
      void fetchThreadsList(normalizedCwd || null)
        .then((response) => {
          if (requestId !== latestThreadsListRequestIdRef.current) return;
          const normalizedThreads = normalizeThreadSummaries(response.threads);
          setThreads(normalizedThreads);
          for (const thread of normalizedThreads) {
            const normalizedThreadId = String(thread.id ?? "").trim();
            const normalizedThreadCwd = String(thread.cwd ?? "").trim();
            if (!normalizedThreadId || !normalizedThreadCwd) continue;
            threadCwdByIdForNoticeRef.current.set(normalizedThreadId, normalizedThreadCwd);
          }
          setThreadsLoading(false);
        })
        .catch((err) => {
          if (requestId !== latestThreadsListRequestIdRef.current) return;
          setThreadsLoading(false);
          setError(String((err as any)?.message ?? err));
        });
    },
    [isAdmin, setError],
  );

  // 兼容旧命名：按当前 active workspace 发起请求。
  const requestThreadsForActiveWorkspace = useCallback(() => {
    requestThreadsForCwd(threadsListCwd);
  }, [requestThreadsForCwd, threadsListCwd]);

  // 手动刷新入口：强制从服务端拉取最新列表。
  const refreshThreadsForActiveWorkspace = useCallback(() => {
    requestThreadsForActiveWorkspace();
  }, [requestThreadsForActiveWorkspace]);

  const switchWorkspace = useCallback(
    (cwd: string | null) => {
      const next = typeof cwd === "string" ? cwd.trim() : "";
      const previous = typeof activeWorkspace === "string" ? activeWorkspace.trim() : "";
      // 仅在工作区发生实质变化时才清空线程，避免同目录重复点击造成不必要重置。
      const workspaceChanged = shouldResetThreadOnWorkspaceChange(previous || null, next || null);
      // 工作区切换只更新“新线程默认 cwd”，不隐式创建新线程。
      if (!next) {
        if (workspaceChanged) clearThreadSelectionForWorkspaceSwitch();
        if (isAdmin) setDefaultWorkspace(null);
        else setMemberWorkspace(null);
        // 主动按“全部工作区”刷新会话列表，避免仅依赖 effect 导致 UI 不更新。
        requestThreadsForCwd(null);
        return;
      }
      if (isAdmin) {
        if (allowedWorkspaceRoots.length && !allowedWorkspaceRoots.some((root) => isWorkspaceWithinRoot(root, next))) {
          setError(t("app.error.workspaceUnauthorized", { workspace: next }));
          return;
        }
        if (workspaceChanged) clearThreadSelectionForWorkspaceSwitch();
        setDefaultWorkspace(next);
        void addWorkspaceDir(next);
        // 主动刷新会话列表：统一直接请求服务端。
        requestThreadsForCwd(next);
        return;
      }

      // member：不在前端做路径权限硬拦截，统一交给后端返回校验结果。
      if (workspaceChanged) clearThreadSelectionForWorkspaceSwitch();
      setMemberWorkspace(next);
      void addWorkspaceDir(next);
      // 主动刷新会话列表：统一直接请求服务端。
      requestThreadsForCwd(next);
    },
    [
      activeWorkspace,
      addWorkspaceDir,
      allowedWorkspaceRoots,
      clearThreadSelectionForWorkspaceSwitch,
      isAdmin,
      requestThreadsForCwd,
      setDefaultWorkspace,
      setError,
    ],
  );

  // 未登录时递增请求序号，避免旧请求回包覆盖新状态。
  useEffect(() => {
    if (auth === "authed") return;
    latestThreadsListRequestIdRef.current += 1;
  }, [auth]);

  useEffect(() => {
    // 连接就绪后按当前 workspace 从后端刷新会话列表；避免仅靠前端本地过滤产生状态偏差。
    if (auth !== "authed" || status !== "connected") return;
    requestThreadsForActiveWorkspace();
  }, [auth, requestThreadsForActiveWorkspace, status]);

  useEffect(() => {
    // 非 authed/connected 时关闭会话切换遮蔽层，避免断线后 UI 被遮挡。
    if (auth === "authed" && status === "connected") return;
    stopThreadSwitchOverlay();
    stopChatRefreshOverlay();
  }, [auth, status, stopChatRefreshOverlay, stopThreadSwitchOverlay]);

  useSidebarDrawerEffects({
    isNarrow,
    sidebarDrawerOpen,
    setSidebarDrawerOpen,
  });

  const {
    currentChat,
    currentPending,
    currentPendingRequestKey,
    currentThreadInPlan,
    currentProposedPlanMessageId,
    currentThreadTitle,
    currentDiffItems,
  } = useThreadView({
    currentThreadId,
    chatByThread,
    pendingByThread,
    threadCollaborationOverrides,
    dismissedProposedPlanByThread,
    threadNameOverrides,
    threads,
    setShowChanges,
  });

  // 进入线程即预拉取 file-changes：文件变更已存索引表，预拉可让徽标数字与弹窗首屏更准确。
  const { apiItems: apiFileChangesBaselineItems } = useThreadFileChangesBaseline({
    auth,
    threadId: currentThreadId,
  });

  // 合并“API 基线”与“当前内存/WS diff items”，避免徽标数字只统计当前窗口。
  const mergedFileChangesItems = useMemo(
    () =>
      mergeFileChangesModalItems({
        apiItems: apiFileChangesBaselineItems,
        streamingItems: currentDiffItems as FileChangesChatItem[],
      }),
    [apiFileChangesBaselineItems, currentDiffItems],
  );
  // currentDiffCount：用于驱动顶部文件夹徽标数字与按钮禁用状态。
  const currentDiffCount = mergedFileChangesItems.length;

  // `/api/status` poll and `/api/auth/me` are handled by hooks.

  // `/api/config` defaults are handled by useThreadStartDefaults().

  const codexExec =
    status === "connected"
      ? wsStatusSnapshot?.codexTask ?? (backendReachability === "online" ? (backendStatus?.codexTask ?? null) : null)
      : backendReachability === "online"
        ? (backendStatus?.codexTask ?? null)
        : null;

  const currentThreadBusy = useMemo(() => {
    if (!currentThreadId) return false;
    const n = codexExec?.activeByThread?.[currentThreadId];
    return typeof n === "number" && n > 0;
  }, [codexExec, currentThreadId]);

  // 当前线程上下文使用率（百分比）；未采集到时为 null。
  const currentThreadContextUsagePercent = useMemo(() => {
    if (!currentThreadId) return null;
    const usagePercent = threadContextUsagePercentByThread[currentThreadId];
    return typeof usagePercent === "number" ? usagePercent : null;
  }, [currentThreadId, threadContextUsagePercentByThread]);

  // 当前线程 TODO/Checklist；未收到更新时为 null。
  const currentTodoPlan = useMemo(() => {
    if (!currentThreadId) return null;

    // 优先使用实时事件驱动的线程 TODO 状态。
    const realTimeTodoPlan = todoPlanByThread[currentThreadId] ?? null;
    if (realTimeTodoPlan?.plan.length) return realTimeTodoPlan;

    // 回填兜底：历史线程常见“有 plan 文本但当前会话未收到 plan_update 事件”的场景。
    const fallbackTodoPlan = deriveTodoPlanStateFromChatItems(currentChat);
    if (fallbackTodoPlan?.plan.length) return fallbackTodoPlan;

    // 若二者都没有有效步骤，保留实时结构（可能仅有 explanation）并最终退回 null。
    return realTimeTodoPlan ?? fallbackTodoPlan ?? null;
  }, [currentThreadId, currentChat, todoPlanByThread]);

  const runningTurnsByThread: Record<string, number> = codexExec?.activeByThread ?? {};
  /**
   * 侧栏线程切换：重复点击当前线程不触发 open_thread，避免“重复加载/重复对话”体感。
   */
  const openThreadFromSidebar = useCallback(
    (threadId: string) => {
      const normalizedTargetThreadId = String(threadId ?? "").trim();
      if (!normalizedTargetThreadId) return;

      const normalizedCurrentThreadId = String(currentThreadId ?? "").trim();
      if (normalizedCurrentThreadId && normalizedCurrentThreadId === normalizedTargetThreadId) return;
      openThread(normalizedTargetThreadId);
    },
    [currentThreadId, openThread],
  );
  // 侧栏线程标题映射：与主区标题使用同一推导规则，修复首次打开时的显示不同步。
  const derivedThreadTitleById = useMemo(
    () =>
      buildDerivedThreadTitles({
        threads,
        chatByThread,
        threadNameOverrides,
      }),
    [chatByThread, threadNameOverrides, threads],
  );

  // 提示条对应线程标题：用于在提示条里给出“跳到哪一个线程”的上下文。
  const approvalResolvedNoticeThreadTitle = useMemo(() => {
    if (!approvalResolvedNotice) return null;
    return derivedThreadTitleById[approvalResolvedNotice.threadId] ?? approvalResolvedNotice.threadId;
  }, [approvalResolvedNotice, derivedThreadTitleById]);

  const noticeJumpBackThreadTitle = useMemo(() => {
    if (!noticeJumpBack) return null;
    return derivedThreadTitleById[noticeJumpBack.threadId] ?? noticeJumpBack.threadId;
  }, [derivedThreadTitleById, noticeJumpBack]);

  // 仅当跳转目标属于当前线程时，才透传给 ChatView 执行滚动。
  const jumpToPendingKey = useMemo(() => {
    if (!pendingChatJump) return null;
    const normalizedCurrentThreadId = String(currentThreadId ?? "").trim();
    if (!normalizedCurrentThreadId) return null;
    if (pendingChatJump.threadId !== normalizedCurrentThreadId) return null;
    return pendingChatJump.pendingKey;
  }, [currentThreadId, pendingChatJump]);

  const onJumpedToPending = useCallback(() => {
    setPendingChatJump(null);
  }, []);

  const dismissApprovalResolvedNotice = useCallback(() => {
    setApprovalResolvedNotice(null);
  }, []);

  const dismissNoticeJumpBack = useCallback(() => {
    setNoticeJumpBack(null);
  }, []);

  const jumpBackToPreviousThread = useCallback(() => {
    if (!noticeJumpBack) return;
    const normalizedThreadId = noticeJumpBack.threadId.trim();
    setNoticeJumpBack(null);
    if (!normalizedThreadId) return;
    const normalizedCurrentThreadId = String(currentThreadId ?? "").trim();
    if (normalizedCurrentThreadId && normalizedCurrentThreadId === normalizedThreadId) return;
    pendingNoticeWorkspaceSyncThreadIdRef.current = normalizedThreadId;
    pendingNoticeReturnThreadIdRef.current = null;
    openThread(normalizedThreadId);
  }, [currentThreadId, noticeJumpBack, openThread]);

  const jumpToApprovalResolvedNotice = useCallback(() => {
    if (!approvalResolvedNotice) return;
    const normalizedThreadId = approvalResolvedNotice.threadId.trim();
    pendingNoticeWorkspaceSyncThreadIdRef.current = null;
    pendingNoticeReturnThreadIdRef.current = null;
    setApprovalResolvedNotice(null);
    if (!normalizedThreadId) return;

    const normalizedCurrentThreadId = String(currentThreadId ?? "").trim();
    if (normalizedCurrentThreadId && normalizedCurrentThreadId !== normalizedThreadId) {
      pendingNoticeReturnThreadIdRef.current = normalizedCurrentThreadId;
    }

    if (approvalResolvedNotice.type === "required") {
      const normalizedPendingKey = approvalResolvedNotice.pendingKey.trim();
      if (!normalizedPendingKey) return;
      setPendingChatJump({ threadId: normalizedThreadId, pendingKey: normalizedPendingKey });
    } else {
      setPendingChatJump(null);
    }

    if (normalizedCurrentThreadId && normalizedCurrentThreadId === normalizedThreadId) return;
    pendingNoticeWorkspaceSyncThreadIdRef.current = normalizedThreadId;
    openThread(normalizedThreadId);
  }, [approvalResolvedNotice, currentThreadId, openThread]);

  // send/openThread/loadEarlierHistoryMessages 由 useWsBridge 提供。

  const effectiveModelList = useMemo(() => mergeModelLists(modelList, customModels), [modelList, customModels]);

  const {
    toggleSidebar,
    closeSidebar,
    openModelSettings,
    insertSkillIntoComposer,
    appendLocalSystemMessage,
    addCustomModel,
    removeCustomModel,
  } = useAppUiActions({
    isNarrow,
    setSidebarCollapsed,
    setSidebarDrawerOpen,
    currentThreadId,
    threadCollaborationOverrides,
    setShowModel,
    setShowCollabModel,
    loadModels: async () => loadModels(),
    setComposerText,
    composerTextareaRef,
    setChatByThread,
    setCustomModels,
  });

  const setExperimentalFeature = async (name: string, enabled: boolean): Promise<void> => {
    await setExperimentalFeatureRequest(name, enabled);
  };

  // 处理侧栏归档按钮动作：调用归档接口并刷新线程列表。
  const archiveThreadFromSidebar = useCallback(
    async (threadId: string): Promise<void> => {
      const normalizedThreadId = threadId.trim();
      if (!normalizedThreadId) return;
      setArchivingThreadId(normalizedThreadId);
      try {
        await archiveThreadRequest(normalizedThreadId);
        refreshThreadsForActiveWorkspace();
      } catch (err) {
        setError(t("app.error.archiveFailed", { error: String(err) }));
      } finally {
        setArchivingThreadId((activeThreadId) => (activeThreadId === normalizedThreadId ? null : activeThreadId));
      }
    },
    [refreshThreadsForActiveWorkspace, setError],
  );

  const resolveCollaborationMode = useCallback(
    async (kind: CollaborationModeKind, fallbackModel: string | undefined): Promise<CollaborationMode | null> => {
      return resolveCollaborationModeAction({
        kind,
        fallbackModel,
        collaborationList,
        loadCollaborationModes,
      });
    },
    [collaborationList, loadCollaborationModes],
  );

  const modalHandlers = useAppModalHandlers({
    openThread,
    insertSkillIntoComposer,
    setShowChanges,
    setShowModel,
    setShowCollabModel,
    setShowPermissions,
    setShowExperimental,
    setShowSkills,
    setShowResume,
    setThreadModelOverrides,
    setThreadCollaborationOverrides,
    setThreadPermissionsOverrides,
    setWebModelDefaults,
  });

  const setSkillEnabled = async (path: string, enabled: boolean): Promise<void> => {
    await setSkillEnabledRequest(path, enabled);
  };

  const { submit, stop } = useComposerHandlers({
    currentThreadBusy,
    currentThreadId,
    pendingAttachments,
    clearPendingAttachments,
    queueWsMessage,
    appendOptimisticUserMessage,
    openThread,
    openModelSettings,
    setError,
    setShowPermissions,
	    setShowExperimental,
	    loadExperimental,
	    setShowSkills,
	    loadSkills,
	    canManageMcp: isAdmin,
	    setShowMcpManager,
	    setShowResume,
	    setShowWorkspace: setShowWorkspaceSafe,
	    appendLocalSystemMessage,
	    threadModelOverrides,
    webModelDefaults,
    threadStartDefaults,
    effectiveModelList,
    resolveCollaborationMode,
    stripReasoningEffortFromCollab,
    setThreadCollaborationOverrides,
    setThreadNameOverrides,
    refreshThreads: refreshThreadsForActiveWorkspace,
    threadPermissionsOverrides,
    threadCollaborationOverrides,
  });

  const { dismissCurrentProposedPlan, executeCurrentProposedPlan } = useProposedPlanActions({
    currentThreadId,
    currentProposedPlanMessageId,
    status,
    currentThreadBusy,
    currentPending,
    threadCollaborationOverrides,
    threadModelOverrides,
    webModelDefaults,
    threadStartDefaults,
    resolveCollaborationMode,
    setError,
    setDismissedProposedPlanByThread,
    setThreadCollaborationOverrides,
    threadPermissionsOverrides,
    queueWsMessage,
    composerTextareaRef,
  });

  const { togglePlanFromToolbar, cycleReasoningEffortFromToolbar, cycleModelFromToolbar } = useToolbarActions({
    modelListLoading,
    effectiveModelList,
    modelList,
    loadModels,
    customModels,
    currentThreadId,
    threadCollaborationOverrides,
    threadModelOverrides,
    webModelDefaults,
    threadStartDefaults,
    resolveCollaborationMode,
    stripReasoningEffortFromCollab,
    setThreadCollaborationOverrides,
    setThreadModelOverrides,
    appendLocalSystemMessage,
    setError,
  });

  const skillsForPicker = useSkillsForPicker({ skillsList, currentThreadId, threads });

  const { respondPending, cancelPending, logout } = useSessionHandlers({
    wsRef,
    reconnectAttemptRef: reconnectAttempt,
    wsOutboxRef,
    setAuth,
    setUser,
    setStatus,
    setThreads,
    setChatByThread,
    setCurrentThreadId,
    setPendingByThread,
    userInputDraftByThreadRef,
    queueWsMessage,
  });

  useEffect(() => {
    // 未登录时不需要监听（并重置一次处理标记，便于下次登录后再次生效）。
    if (auth !== "authed") {
      authExpiredHandlingRef.current = false;
      return;
    }
    return onAuthExpired(() => {
      if (authExpiredHandlingRef.current) return;
      authExpiredHandlingRef.current = true;
      void logout().finally(() => {
        setAuthReloadToken((n) => n + 1);
        setError(t("app.error.authExpired"));
      });
    });
  }, [auth, logout, setAuthReloadToken, setError]);

  useEffect(() => {
    if (auth !== "authed" || !error) return;
    const timer = window.setTimeout(() => {
      setError((current) => (current === error ? null : current));
    }, APP_ERROR_BANNER_AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [auth, error]);

  useEffect(() => {
    // 将“登录页 / 会话页”路径与鉴权状态保持一致，避免刷新后 URL 与视图语义不一致。
    const nextPathname = resolveNextAuthPath({ auth, pathname: window.location.pathname });
    if (!nextPathname) return;
    window.history.replaceState(null, "", nextPathname);
  }, [auth]);

  const webUiVersion = backendStatus?.webUi?.version ?? null;

  useEffect(() => {
    if (auth !== "authed") {
      seenWebUiVersionRef.current = null;
      dismissedWebUiVersionRef.current = null;
      setPendingWebUiVersion(null);
      return;
    }
    if (!webUiVersion) return;
    const seenWebUiVersion = seenWebUiVersionRef.current;
    if (!seenWebUiVersion) {
      seenWebUiVersionRef.current = webUiVersion;
      return;
    }
    if (seenWebUiVersion === webUiVersion) return;
    seenWebUiVersionRef.current = webUiVersion;
    if (dismissedWebUiVersionRef.current === webUiVersion) return;
    setPendingWebUiVersion(webUiVersion);
  }, [auth, webUiVersion]);

  const reloadForWebUiUpdate = useCallback(() => {
    window.location.reload();
  }, []);

  const dismissWebUiUpdate = useCallback(() => {
    if (!pendingWebUiVersion) return;
    dismissedWebUiVersionRef.current = pendingWebUiVersion;
    setPendingWebUiVersion(null);
  }, [pendingWebUiVersion]);

  // 主题切换统一走循环逻辑：Light <-> Dark。
  const toggleAppTheme = useCallback(() => {
    setTheme((currentTheme) => nextTheme(currentTheme));
  }, [setTheme]);

  // 接收颜色选择器输入，规范化后写入突出色配置。
  const updateAccentColor = useCallback(
    (nextColor: string) => {
      const normalizedAccentColor = normalizeAccentColor(nextColor);
      if (!normalizedAccentColor) return;
      setAccentColor(normalizedAccentColor);
    },
    [setAccentColor],
  );

  // 重置为主题内置突出色。
  const resetAccentColor = useCallback(() => {
    setAccentColor(null);
  }, [setAccentColor]);

  // 接收颜色选择器输入，规范化后写入背景色配置。
  const updateBackgroundColor = useCallback(
    (nextColor: string) => {
      const normalizedBackgroundColor = normalizeBackgroundColor(nextColor);
      if (!normalizedBackgroundColor) return;
      setBackgroundColor(normalizedBackgroundColor);
    },
    [setBackgroundColor],
  );

  // 重置为主题内置背景色。
  const resetBackgroundColor = useCallback(() => {
    setBackgroundColor(null);
  }, [setBackgroundColor]);

  if (auth === "checking") {
    return (
      <div className="loginLayout">
        <div className="loginCard" role="status" aria-live="polite">
          <div className="loginBody">
            <div className="loginSubtitle">{t("app.auth.checkingStatus")}</div>
          </div>
        </div>
      </div>
    );
  }

  if (auth !== "authed") {
    return (
      <LoginView
        mode={auth}
        theme={theme}
        error={error}
        backendReachability={backendReachability}
        onToggleTheme={toggleAppTheme}
        onLoggedIn={(u) => {
          setError(null);
          setUser(u);
          setAuth("authed");
          setAuthReloadToken((n) => n + 1);
        }}
      />
    );
  }

  // 登出时刷新一次 `/api/auth/me`，确保 role/workspaces 状态及时清空。
  const logoutWithRefresh = async () => {
    await logout();
    setAuthReloadToken((n) => n + 1);
  };

  const sidebarOpen = isNarrow ? sidebarDrawerOpen : !sidebarCollapsed;
  const layoutClassName = `layout ${isNarrow ? "layout-narrow" : "layout-wide"} ${sidebarOpen ? "sidebar-open" : "sidebar-closed"}`;

  return (
    <div className={layoutClassName}>
      <AppSidebar
        isNarrow={isNarrow}
        sidebarDrawerOpen={sidebarDrawerOpen}
        closeSidebar={closeSidebar}
        onCloseDrawer={() => setSidebarDrawerOpen(false)}
        onCreateThread={() => openThread()}
        onRefreshThreads={refreshThreadsForActiveWorkspace}
        workspaces={effectiveWorkspaces}
        activeWorkspace={activeWorkspace}
        onSwitchWorkspace={switchWorkspace}
        onAddWorkspace={() => setShowWorkspaceSafe(true)}
        canAddWorkspace={canOpenWorkspaceModalForUser}
        onLogout={logoutWithRefresh}
        user={user}
        role={effectiveRole}
        theme={theme}
        onToggleTheme={toggleAppTheme}
        locale={locale}
        onToggleLocale={toggleLocale}
        accentColor={accentColor}
        onAccentColorChange={updateAccentColor}
        onAccentColorReset={resetAccentColor}
        backgroundColor={backgroundColor}
        onBackgroundColorChange={updateBackgroundColor}
        onBackgroundColorReset={resetBackgroundColor}
        compactView={compactView}
        onToggleCompactView={() => setCompactView((v) => !v)}
        canManageUsers={isAdmin}
        onOpenAdminUsers={() => setShowAdminUsers(true)}
        canManageMcp={isAdmin}
        onOpenMcpManager={() => setShowMcpManager(true)}
        currentThreadId={currentThreadId}
        threads={threads}
        threadsLoading={threadsLoading}
        runningTurnsByThread={runningTurnsByThread}
        threadNameOverrides={threadNameOverrides}
        derivedThreadTitleById={derivedThreadTitleById}
        pendingByThread={pendingByThread}
        onOpenThread={openThreadFromSidebar}
        archivingThreadId={archivingThreadId}
        onArchiveThread={archiveThreadFromSidebar}
      />

      <AppMain
        error={error}
        updateAvailable={Boolean(pendingWebUiVersion)}
        onReloadForUpdate={reloadForWebUiUpdate}
        onDismissUpdate={dismissWebUiUpdate}
        approvalResolvedNotice={approvalResolvedNotice}
        approvalResolvedNoticeThreadTitle={approvalResolvedNoticeThreadTitle}
        onJumpApprovalResolvedNotice={jumpToApprovalResolvedNotice}
        onDismissApprovalResolvedNotice={dismissApprovalResolvedNotice}
        showNoticeJumpBack={Boolean(noticeJumpBack)}
        noticeJumpBackThreadTitle={noticeJumpBackThreadTitle}
        onJumpNoticeBack={jumpBackToPreviousThread}
        onDismissNoticeBack={dismissNoticeJumpBack}
        jumpToPendingKey={jumpToPendingKey}
        onJumpedToPending={onJumpedToPending}
        toggleSidebar={toggleSidebar}
        sidebarOpen={sidebarOpen}
        currentThreadId={currentThreadId}
        currentThreadTitle={currentThreadTitle}
        currentDiffCount={currentDiffCount}
        currentThreadContextUsagePercent={currentThreadContextUsagePercent}
        currentTodoPlan={currentTodoPlan}
        currentPending={currentPending}
        status={status}
        threadSwitching={threadSwitching}
        chatRefreshing={chatRefreshing}
        onRefreshChatMessages={refreshCurrentThreadMessages}
        onCreateThread={() => openThread()}
        onOpenChanges={() => setShowChanges(true)}
        currentChat={currentChat}
        theme={theme}
        compactView={compactView}
        currentThreadBusy={currentThreadBusy}
        threadHistoryMetaByThread={threadHistoryMetaByThread}
        onLoadEarlierHistoryMessages={loadEarlierHistoryMessages}
        currentPendingRequestKey={currentPendingRequestKey}
        currentProposedPlanMessageId={currentProposedPlanMessageId}
        currentThreadInPlan={currentThreadInPlan}
        executeCurrentProposedPlan={executeCurrentProposedPlan}
        dismissCurrentProposedPlan={dismissCurrentProposedPlan}
        pendingAttachments={pendingAttachments}
        onRemovePendingAttachment={removePendingAttachment}
        userInputDraftByThreadRef={userInputDraftByThreadRef}
        onCancelPending={() => cancelPending(currentPending)}
        onSubmitPending={(response) => respondPending(currentPending, response)}
        composerText={composerText}
        onComposerTextChange={setComposerText}
        composerTextareaRef={composerTextareaRef}
        modelList={effectiveModelList}
        threadCollaborationOverrides={threadCollaborationOverrides}
        threadModelOverrides={threadModelOverrides}
        threadStartDefaults={threadStartDefaults}
        webModelDefaults={webModelDefaults}
        onTogglePlan={togglePlanFromToolbar}
        onCycleModel={cycleModelFromToolbar}
        onCycleReasoningEffort={cycleReasoningEffortFromToolbar}
        attachmentUploading={attachmentUploading}
        imageFileInputRef={imageFileInputRef}
        onUploadAttachments={(files, threadId) => {
          void uploadAttachmentFiles(files, threadId);
        }}
        skillsForPicker={skillsForPicker}
        onLoadSkills={loadSkills}
        onSubmitComposer={submit}
        onStop={stop}
      />

      <AppModalStack
        showChanges={showChanges}
        currentThreadId={currentThreadId}
        currentDiffItems={currentDiffItems}
        onCloseChanges={modalHandlers.onCloseChanges}
        showWorkspace={showWorkspace && canOpenWorkspaceModalForUser}
        allowedWorkspaceRoots={allowedWorkspaceRoots}
        workspaces={effectiveWorkspaces}
        activeWorkspace={activeWorkspace}
        onSwitchWorkspace={switchWorkspace}
        canRemoveWorkspace={(cwd) =>
          canRemoveWorkspaceEntry({
            cwd,
            userWorkspaceDirs,
            allowedWorkspaceRoots,
          })
        }
        onRemoveWorkspace={(cwd) => {
          const target = cwd.trim();
          if (!target) return;
          const removable = canRemoveWorkspaceEntry({
            cwd: target,
            userWorkspaceDirs,
            allowedWorkspaceRoots,
          });
          if (!removable) return;
          void removeWorkspaceDir(target);
          if (isAdmin) {
            setDefaultWorkspace((prev) => (prev === target ? null : prev));
          } else {
            setMemberWorkspace((prev) => (prev === target ? null : prev));
          }
        }}
        onCloseWorkspace={() => setShowWorkspaceSafe(false)}
        showModel={showModel}
        modelList={effectiveModelList}
        modelListLoading={modelListLoading}
        modelListError={modelListError}
        customModels={customModels}
        onAddCustomModel={addCustomModel}
        onRemoveCustomModel={removeCustomModel}
        threadStartDefaults={threadStartDefaults}
        threadModelOverrides={threadModelOverrides}
        webModelDefaults={webModelDefaults}
        onLoadModels={loadModels}
        onSetThreadModelOverride={modalHandlers.onSetThreadModelOverride}
        onClearThreadModelOverride={modalHandlers.onClearThreadModelOverride}
        onSetWebDefaults={modalHandlers.onSetWebDefaults}
        onClearWebDefaults={modalHandlers.onClearWebDefaults}
        onCloseModel={modalHandlers.onCloseModel}
        showCollabModel={showCollabModel}
        threadCollaborationOverrides={threadCollaborationOverrides}
        onSetThreadCollaborationOverride={modalHandlers.onSetThreadCollaborationOverride}
        onClearThreadCollaborationOverride={modalHandlers.onClearThreadCollaborationOverride}
        onCloseCollabModel={modalHandlers.onCloseCollabModel}
        showPermissions={showPermissions}
        threadPermissionsOverrides={threadPermissionsOverrides}
        onSetThreadPermissionsOverride={modalHandlers.onSetThreadPermissionsOverride}
        onClearThreadPermissionsOverride={modalHandlers.onClearThreadPermissionsOverride}
        onNewThread={modalHandlers.onNewThread}
        onClosePermissions={modalHandlers.onClosePermissions}
        showExperimental={showExperimental}
        experimentalList={experimentalList}
        experimentalLoading={experimentalLoading}
        experimentalError={experimentalError}
        onLoadExperimental={loadExperimental}
        onSetExperimentalFeature={setExperimentalFeature}
        onCloseExperimental={modalHandlers.onCloseExperimental}
        showSkills={showSkills}
        skillsList={skillsList}
        skillsLoading={skillsLoading}
        skillsError={skillsError}
        onLoadSkills={loadSkills}
        onSetSkillEnabled={setSkillEnabled}
        onInsertSkill={modalHandlers.onInsertSkill}
        onCloseSkills={modalHandlers.onCloseSkills}
        showResume={showResume}
        threads={threads}
        onOpenResume={modalHandlers.onOpenResume}
        onCloseResume={modalHandlers.onCloseResume}
        showAdminUsers={showAdminUsers && isAdmin}
        onCloseAdminUsers={() => setShowAdminUsers(false)}
        showMcpManager={showMcpManager && isAdmin}
        onCloseMcpManager={() => setShowMcpManager(false)}
      />
    </div>
  );
}
