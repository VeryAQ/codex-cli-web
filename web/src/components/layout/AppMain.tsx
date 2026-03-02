import { MutableRefObject, useMemo } from "react";
import {
  ChatAttachmentsBar,
  Composer,
  ComposerAttachmentAction,
  ComposerToolbar,
} from "../composer/Composer";
import { ChatView } from "../chat/ChatPanel";
import { ApprovalResolvedNoticeBanner } from "./ApprovalResolvedNoticeBanner";
import { ThreadJumpBackBanner } from "./ThreadJumpBackBanner";
import { AttachmentUploadingIcon, ContextUsageIcon, FolderIcon, MenuIcon, PlusIcon, RefreshIcon, WsIcon } from "../icons";
import { TodoPlanPanel } from "../todo/TodoPlanPanel";
import { buildSlashCommands } from "../../features/slash-commands";
import type { AppNotice } from "../../features/approval-resolved-notice";
import { useI18n } from "../../i18n/context";
import type {
  AppTheme,
  ChatItem,
  CollaborationMode,
  ConnectionStatus,
  ModelListItem,
  PendingAttachment,
  PendingRequest,
  PendingUserInputDraft,
  SkillItem,
  ThreadModelOverride,
  TodoPlanState,
  ThreadStartDefaults,
  ThreadHistoryPagingMeta,
  WebModelDefaults,
} from "../../types/app";

type AppMainProps = {
  error: string | null;
  updateAvailable: boolean;
  onReloadForUpdate: () => void;
  onDismissUpdate: () => void;
  approvalResolvedNotice: AppNotice | null;
  approvalResolvedNoticeThreadTitle: string | null;
  onJumpApprovalResolvedNotice: () => void;
  onDismissApprovalResolvedNotice: () => void;
  showNoticeJumpBack: boolean;
  noticeJumpBackThreadTitle: string | null;
  onJumpNoticeBack: () => void;
  onDismissNoticeBack: () => void;
  jumpToPendingKey: string | null;
  onJumpedToPending: () => void;
  toggleSidebar: () => void;
  sidebarOpen: boolean;
  currentThreadId: string | null;
  currentThreadTitle: string | null;
  currentDiffCount: number;
  currentThreadContextUsagePercent: number | null;
  currentTodoPlan: TodoPlanState | null;
  currentPending: PendingRequest | null;
  status: ConnectionStatus;
  threadSwitching: boolean;
  chatRefreshing: boolean;
  onRefreshChatMessages: () => void;
  onCreateThread: () => void;
  onOpenChanges: () => void;
  currentChat: ChatItem[];
  theme: AppTheme;
  compactView: boolean;
  currentThreadBusy: boolean;
  threadHistoryMetaByThread: Record<string, ThreadHistoryPagingMeta>;
  onLoadEarlierHistoryMessages: (threadId: string) => void;
  currentPendingRequestKey: string;
  currentProposedPlanMessageId: string | null;
  currentThreadInPlan: boolean;
  executeCurrentProposedPlan: () => void;
  dismissCurrentProposedPlan: () => void;
  pendingAttachments: PendingAttachment[];
  onRemovePendingAttachment: (localPath: string) => void;
  userInputDraftByThreadRef: MutableRefObject<Record<string, PendingUserInputDraft>>;
  onCancelPending: () => void;
  onSubmitPending: (response: unknown) => void;
  composerText: string;
  onComposerTextChange: (text: string) => void;
  composerTextareaRef: MutableRefObject<HTMLTextAreaElement | null>;
  modelList: ModelListItem[] | null;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  threadStartDefaults: ThreadStartDefaults;
  webModelDefaults: WebModelDefaults;
  onTogglePlan: () => Promise<void>;
  onCycleModel: () => Promise<void>;
  onCycleReasoningEffort: () => void;
  attachmentUploading: boolean;
  imageFileInputRef: MutableRefObject<HTMLInputElement | null>;
  onUploadAttachments: (files: File[], threadId: string) => void;
  skillsForPicker: SkillItem[];
  onLoadSkills: () => Promise<void>;
  onSubmitComposer: (text: string) => void;
  onStop: () => void;
};

/**
 * 将 usagePercent 规范化为展示文本（整数百分比）。
 */
function formatContextUsagePercent(usagePercent: number): string {
  const safeUsagePercent = Math.max(0, Math.min(100, usagePercent));
  return `${Math.round(safeUsagePercent)}%`;
}

/**
 * 根据 usagePercent 返回分段样式名，便于 UI 高亮风险区间。
 */
function contextUsageLevel(usagePercent: number): "low" | "mid" | "high" {
  if (usagePercent >= 85) return "high";
  if (usagePercent >= 60) return "mid";
  return "low";
}

export function AppMain(props: AppMainProps) {
  const { locale, t } = useI18n();
  // 仅在选中线程时展示上下文使用率；usage 缺失时用占位符提示“暂无数据”。
  const hasThread = Boolean(props.currentThreadId);
  const currentThreadHistoryMeta = props.currentThreadId ? props.threadHistoryMetaByThread[props.currentThreadId] : null;
  // 上传遮蔽层优先级更高；上传中时不重复显示会话切换遮蔽层。
  const showThreadSwitchOverlay = props.threadSwitching && !props.attachmentUploading;
  // 手动刷新提示只在“非上传/非切线程”时显示，避免多层遮蔽叠加。
  const showChatRefreshOverlay = props.chatRefreshing && !showThreadSwitchOverlay && !props.attachmentUploading;
  const currentContextUsagePercent = props.currentThreadContextUsagePercent;
  const hasUsagePercent = typeof currentContextUsagePercent === "number";
  const usageText = hasUsagePercent ? formatContextUsagePercent(currentContextUsagePercent) : "--";
  const usageLevel = hasUsagePercent ? contextUsageLevel(currentContextUsagePercent) : "unknown";
  const usageTitle = hasUsagePercent ? t("main.contextUsage.withValue", { value: usageText }) : t("main.contextUsage.noData");
  // 标题在“无线程”时复用现有提示，避免新增重复文案。
  const refreshChatTitle = !hasThread ? t("main.changes.noThread") : props.chatRefreshing ? t("main.overlay.chatRefreshing") : t("main.chat.refresh");
  // 文件变更按钮提示：集中计算并同时复用于 title/aria-label，避免文案判断分叉。
  const changesButtonTitle = !props.currentThreadId
    ? t("main.changes.noThread")
    : !props.currentDiffCount
      ? t("main.changes.none")
      : t("main.changes.view");
  const slashCommands = useMemo(() => buildSlashCommands(locale), [locale]);
  // 仅当 TODO 列表有步骤数据时展示内联 TODO 面板，避免空面板占用输入区空间。
  const todoTopPanel = props.currentThreadId && props.currentTodoPlan?.plan.length ? (
    <TodoPlanPanel threadId={props.currentThreadId} plan={props.currentTodoPlan} variant="inline" />
  ) : null;

  return (
    <main className="main">
      {props.error ? <div className="errorBanner">{props.error}</div> : null}
      {props.updateAvailable ? (
        <div className="updateBanner" role="status" aria-live="polite">
          <span>{t("main.update.available")}</span>
          <div className="updateBannerActions">
            <button type="button" className="updateBannerBtn" onClick={props.onReloadForUpdate}>
              {t("main.update.reloadNow")}
            </button>
            <button type="button" className="updateBannerBtn updateBannerBtnSecondary" onClick={props.onDismissUpdate}>
              {t("main.update.later")}
            </button>
          </div>
        </div>
      ) : null}
      {props.approvalResolvedNotice ? (
        <ApprovalResolvedNoticeBanner
          notice={props.approvalResolvedNotice}
          threadTitle={props.approvalResolvedNoticeThreadTitle}
          showThreadTitle={!props.currentThreadId || props.approvalResolvedNotice.threadId !== props.currentThreadId}
          onJump={props.onJumpApprovalResolvedNotice}
          onDismiss={props.onDismissApprovalResolvedNotice}
        />
      ) : props.showNoticeJumpBack ? (
        <ThreadJumpBackBanner
          threadTitle={props.noticeJumpBackThreadTitle}
          onJumpBack={props.onJumpNoticeBack}
          onDismiss={props.onDismissNoticeBack}
        />
      ) : null}

      <div className="mainHeader">
        <div className="mainHeaderRow">
          <div className="mainHeaderLeft">
            <button
              className="sidebarToggle"
              onClick={props.toggleSidebar}
              title={props.sidebarOpen ? t("main.sidebar.close") : t("main.sidebar.open")}
              aria-label={props.sidebarOpen ? t("main.sidebar.close") : t("main.sidebar.open")}
              aria-controls="sidebar"
              aria-expanded={props.sidebarOpen}
            >
              <span className="sidebarToggleIcon" aria-hidden="true">
                <MenuIcon />
              </span>
              <span className="sidebarToggleText">{props.sidebarOpen ? t("main.close") : t("main.menu")}</span>
            </button>
            <div className="mainTitle" title={props.currentThreadId || undefined}>
              {props.currentThreadId ? props.currentThreadTitle || t("main.thread.title", { id: props.currentThreadId }) : t("main.thread.none")}
            </div>
          </div>
          <div className="mainHeaderActions">
            <button
              type="button"
              className="mainActionBtn mainActionBtnIconOnly"
              onClick={props.onRefreshChatMessages}
              disabled={!props.currentThreadId || props.chatRefreshing}
              title={refreshChatTitle}
              aria-label={refreshChatTitle}
            >
              <RefreshIcon />
            </button>
            {/* 主区快捷入口：无需展开侧栏即可新建线程。 */}
            <button
              type="button"
              className="mainActionBtn mainActionBtnIconOnly"
              onClick={props.onCreateThread}
              title={t("sidebar.newThread")}
              aria-label={t("sidebar.newThread")}
            >
              <PlusIcon />
            </button>
            <button
              type="button"
              className="mainActionBtn"
              onClick={props.onOpenChanges}
              disabled={!props.currentThreadId || !props.currentDiffCount || Boolean(props.currentPending)}
              title={changesButtonTitle}
              aria-label={changesButtonTitle}
            >
              <FolderIcon />
              {props.currentDiffCount ? <span className="badge">{props.currentDiffCount}</span> : null}
            </button>
            {hasThread ? (
              <div className={`contextUsage contextUsage-${usageLevel}`} title={usageTitle} aria-label={usageTitle}>
                <span className="contextUsageIcon" aria-hidden="true">
                  <ContextUsageIcon usagePercent={currentContextUsagePercent} />
                </span>
                <span className="contextUsageText">{usageText}</span>
              </div>
            ) : null}
            <div className={`status status-${props.status} statusIcon`} title={`ws:${props.status}`} aria-label={`ws:${props.status}`}>
              <WsIcon />
            </div>
          </div>
        </div>
      </div>

      <div className="mainBody">
        <ChatView
          items={props.currentChat}
          theme={props.theme}
          compactView={props.compactView}
          threadId={props.currentThreadId}
          canLoadEarlier={Boolean(props.currentThreadId && currentThreadHistoryMeta?.hasMore && currentThreadHistoryMeta.beforeTs !== null)}
          loadingEarlier={Boolean(props.currentThreadId && currentThreadHistoryMeta?.loadingOlder)}
          onLoadEarlier={props.currentThreadId ? () => props.onLoadEarlierHistoryMessages(props.currentThreadId as string) : undefined}
          pendingRequest={props.currentPending}
          pendingRequestKey={props.currentPendingRequestKey}
          pendingDraftStoreRef={props.userInputDraftByThreadRef}
          onCancelPendingRequest={props.onCancelPending}
          onSubmitPendingRequest={props.onSubmitPending}
          jumpToPendingKey={props.jumpToPendingKey}
          onJumpedToPending={props.onJumpedToPending}
          proposedPlanAction={
            props.currentProposedPlanMessageId && props.currentThreadInPlan
              ? {
                  messageId: props.currentProposedPlanMessageId,
                  executeDisabled: props.status !== "connected" || props.currentThreadBusy || Boolean(props.currentPending),
                  onExecute: props.executeCurrentProposedPlan,
                  onDismiss: props.dismissCurrentProposedPlan,
                }
              : null
          }
        />

        {props.pendingAttachments.length ? (
          <ChatAttachmentsBar pendingAttachments={props.pendingAttachments} onRemove={props.onRemovePendingAttachment} />
        ) : null}

        <Composer
          mode={props.currentThreadBusy ? "stop" : "send"}
          textareaDisabled={false}
          buttonDisabled={
            props.currentThreadBusy ? !props.currentThreadId || props.status !== "connected" : props.status !== "connected" || props.currentThreadBusy
          }
          toolbar={
            <ComposerToolbar
              connected={props.status === "connected"}
              threadId={props.currentThreadId}
              threadCollaboration={props.currentThreadId ? props.threadCollaborationOverrides[props.currentThreadId] : undefined}
              threadModelOverride={props.currentThreadId ? props.threadModelOverrides[props.currentThreadId] : undefined}
              cliDefaults={props.threadStartDefaults}
              webDefaults={props.webModelDefaults}
              modelList={props.modelList}
              onTogglePlan={props.onTogglePlan}
              onCycleModel={props.onCycleModel}
              onCycleReasoningEffort={props.onCycleReasoningEffort}
            />
          }
          toolbarRight={
            <ComposerAttachmentAction
              connected={props.status === "connected"}
              threadId={props.currentThreadId}
              busy={props.currentThreadBusy}
              uploading={props.attachmentUploading}
              fileInputRef={props.imageFileInputRef}
              onUpload={(files) => {
                if (!props.currentThreadId) return;
                props.onUploadAttachments(files, props.currentThreadId);
              }}
            />
          }
          topPanel={todoTopPanel}
          placeholder={
            !props.currentThreadId
              ? t("main.placeholder.newThread")
              : props.status !== "connected"
                ? t("main.placeholder.connecting")
                : props.currentThreadBusy
                  ? t("main.placeholder.busy")
                  : t("main.placeholder.typeMessage")
          }
          text={props.composerText}
          onTextChange={props.onComposerTextChange}
          textareaRef={props.composerTextareaRef}
          onPasteImageFiles={(files) => {
            // 粘贴上传与“添加附件”按钮保持相同门禁条件，避免离线/忙碌态触发无效上传。
            const canUploadByPaste =
              props.status === "connected" && Boolean(props.currentThreadId) && !props.currentThreadBusy && !props.attachmentUploading;
            if (!canUploadByPaste || !props.currentThreadId) return;
            props.onUploadAttachments(files, props.currentThreadId);
          }}
          slashCommands={slashCommands}
          skills={props.skillsForPicker}
          onLoadSkills={props.onLoadSkills}
          onSubmit={props.onSubmitComposer}
          onStop={props.onStop}
        />
      </div>

      {showChatRefreshOverlay ? (
        <div className="chatRefreshOverlay" role="status" aria-live="polite" aria-label={t("main.overlay.chatRefreshing")}>
          <div className="chatRefreshOverlayPanel">
            <span className="chatRefreshOverlayIcon" aria-hidden="true">
              <RefreshIcon />
            </span>
            <span className="chatRefreshOverlayText">{t("main.overlay.chatRefreshing")}</span>
          </div>
        </div>
      ) : null}

      {showThreadSwitchOverlay ? (
        <div className="threadSwitchOverlay" role="status" aria-live="polite" aria-label={t("main.overlay.threadSwitching")}>
          <div className="threadSwitchOverlayPanel">
            <span className="threadSwitchOverlayText">{t("main.overlay.threadSwitching")}</span>
          </div>
        </div>
      ) : null}

      {props.attachmentUploading ? (
        <div className="uploadOverlay" role="status" aria-live="polite" aria-label={t("main.overlay.uploading")}>
          <div className="uploadOverlayPanel">
            <span className="uploadOverlayIcon" aria-hidden="true">
              <AttachmentUploadingIcon />
            </span>
            <span className="uploadOverlayText">{t("main.overlay.uploading")}</span>
          </div>
        </div>
      ) : null}
    </main>
  );
}
