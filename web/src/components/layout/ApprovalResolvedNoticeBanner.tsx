import { useMemo } from "react";
import type { AppNotice } from "../../features/approval-resolved-notice";
import { useI18n } from "../../i18n/context";

type ApprovalResolvedNoticeBannerProps = {
  notice: AppNotice;
  threadTitle: string | null;
  showThreadTitle: boolean;
  onJump: () => void;
  onDismiss: () => void;
};

/**
 * 审批/选择题待处理提示：点击可跳转到对应的 pending 卡片。
 */
export function ApprovalResolvedNoticeBanner(props: ApprovalResolvedNoticeBannerProps) {
  const { t } = useI18n();
  const noticeText = useMemo(() => {
    if (props.notice.type === "session_completed") return t("notice.sessionCompleted");
    return props.notice.kind === "choice" ? t("notice.choiceRequired") : t("notice.approvalRequired");
  }, [props.notice, t]);

  const primaryActionLabel = props.notice.type === "session_completed" ? t("notice.openThread") : t("notice.jump");
  const primaryActionTitle = props.notice.type === "session_completed" ? t("notice.openThread") : t("notice.jumpTitle");

  const threadTitle = props.threadTitle?.trim() ? String(props.threadTitle).trim() : null;
  const showThreadTitle = props.showThreadTitle && Boolean(threadTitle);

  return (
    <div className="noticeBanner" role="status" aria-live="polite" title={props.notice.threadId}>
      <span className="noticeBannerText">
        {noticeText}
        {showThreadTitle ? <span className="noticeBannerThread"> · {threadTitle}</span> : null}
      </span>
      <div className="noticeBannerActions">
        <button
          type="button"
          className="noticeBannerBtn"
          onClick={props.onJump}
          title={primaryActionTitle}
          aria-label={primaryActionTitle}
        >
          {primaryActionLabel}
        </button>
        <button
          type="button"
          className="noticeBannerBtn noticeBannerBtnSecondary"
          onClick={props.onDismiss}
          title={t("notice.dismiss")}
          aria-label={t("notice.dismiss")}
        >
          {t("notice.dismiss")}
        </button>
      </div>
    </div>
  );
}
