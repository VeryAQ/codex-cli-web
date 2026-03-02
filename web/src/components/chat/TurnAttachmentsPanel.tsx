import { memo, useCallback, useLayoutEffect, useRef } from "react";
import type { AppTheme, ChatRow } from "../../types/app";
import { useI18n } from "../../i18n/context";
import { ChatMessageCard } from "./ChatMessageCard";
import { chatItemAutoscrollKey } from "./chat-message-utils";

type TurnAttachmentsPanelProps = {
  row: Extract<ChatRow, { kind: "attachments" }>;
  threadId: string | null;
  theme: AppTheme;
  foldById: Record<string, "expanded" | "collapsed">;
  onSetFold: (id: string, next: "expanded" | "collapsed") => void;
  turnFold: "expanded" | "collapsed" | undefined;
  onSetTurnFold: (key: string, next: "expanded" | "collapsed") => void;
  copiedId: string | null;
  onCopied: (id: string) => void;
  completedMessageIds: ReadonlySet<string>;
};

/**
 * 附件面板内部贴地逻辑：展开后默认跟随底部，用户手动上滑后停止跟随。
 */
function useAttachmentStickyBottom(input: { collapsed: boolean; contentKey: string }) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const shouldFollowBottomRef = useRef<boolean>(true);
  const previousCollapsedRef = useRef<boolean>(true);

  const scrollToBottom = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.scrollTop = body.scrollHeight;
  }, []);

  const onBodyScroll = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const remainingHeight = body.scrollHeight - body.scrollTop - body.clientHeight;
    shouldFollowBottomRef.current = remainingHeight <= 24;
  }, []);

  useLayoutEffect(() => {
    if (input.collapsed) {
      previousCollapsedRef.current = true;
      return;
    }

    // 从折叠转为展开时，优先滚动到最新内容。
    if (previousCollapsedRef.current) {
      previousCollapsedRef.current = false;
      shouldFollowBottomRef.current = true;
      scrollToBottom();
      return;
    }

    // 展开状态下，如果用户没有上滑，则持续贴地显示新内容。
    if (shouldFollowBottomRef.current) scrollToBottom();
  }, [input.collapsed, input.contentKey, scrollToBottom]);

  return { bodyRef, onBodyScroll };
}

export const TurnAttachmentsPanel = memo(function TurnAttachmentsPanel(props: TurnAttachmentsPanelProps) {
  const { t } = useI18n();
  const row = props.row;
  if (!row.items.length) return null;

  // 选择题/审核记录属于关键上下文，默认不跟随附件区自动折叠。
  const hasApprovalRecord = row.items.some((item) => item.render === "approval");
  // 手动折叠状态优先；仅在未设置手动状态时，基于审批记录调整默认折叠。
  const collapsed = props.turnFold ? props.turnFold === "collapsed" : hasApprovalRecord ? false : row.autoCollapsed;
  const toggle = () => props.onSetTurnFold(row.key, collapsed ? "expanded" : "collapsed");

  const lastItem = row.items.length ? row.items[row.items.length - 1] : null;
  const contentKey = lastItem ? `${lastItem.id}:${chatItemAutoscrollKey(lastItem)}` : "";
  const { bodyRef, onBodyScroll } = useAttachmentStickyBottom({ collapsed, contentKey });

  const summaryParts: string[] = [];
  if (row.systemCount) summaryParts.push(t("chat.attachments.summary.system", { count: row.systemCount }));
  if (row.reasoningCount) summaryParts.push(t("chat.attachments.summary.reasoning", { count: row.reasoningCount }));
  const summary = summaryParts.join(" · ") || t("chat.attachments.summary.default");

  return (
    <div className="turnAttachments" aria-label={t("chat.attachments.aria")}>
      <div className="turnAttachmentsHeader">
        <span className="turnAttachmentsSummary">{summary}</span>
        <button
          type="button"
          className="foldBtn foldBtnInline"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t("common.expand") : t("common.collapse")}
          title={collapsed ? t("common.expand") : t("common.collapse")}
        >
          {collapsed ? t("common.expand") : t("common.collapse")}
        </button>
      </div>
      {!collapsed ? (
        <div ref={bodyRef} className="turnAttachmentsBody" onScroll={onBodyScroll}>
          {row.items.map((item) => (
            <ChatMessageCard
              key={item.id}
              item={item}
              threadId={props.threadId}
              theme={props.theme}
              fold={props.foldById[item.id]}
              onSetFold={props.onSetFold}
              copied={props.copiedId === item.id}
              onCopied={props.onCopied}
              lifecycleCompleted={props.completedMessageIds.has(item.id)}
              proposedPlanAction={null}
              compact={item.role === "reasoning"}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
});
