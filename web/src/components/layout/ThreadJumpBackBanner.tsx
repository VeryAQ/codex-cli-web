import { useI18n } from "../../i18n/context";

type ThreadJumpBackBannerProps = {
  threadTitle: string | null;
  onJumpBack: () => void;
  onDismiss: () => void;
};

/**
 * 通知跳转后展示的回跳提示条：支持一键回到来源线程。
 */
export function ThreadJumpBackBanner(props: ThreadJumpBackBannerProps) {
  const { t } = useI18n();
  const normalizedThreadTitle = props.threadTitle?.trim() ? String(props.threadTitle).trim() : null;

  return (
    <div className="noticeBanner" role="status" aria-live="polite">
      <span className="noticeBannerText">
        {t("notice.jumpBackReady")}
        {normalizedThreadTitle ? <span className="noticeBannerThread"> · {normalizedThreadTitle}</span> : null}
      </span>
      <div className="noticeBannerActions">
        <button
          type="button"
          className="noticeBannerBtn"
          onClick={props.onJumpBack}
          title={t("notice.jumpBackTitle")}
          aria-label={t("notice.jumpBackTitle")}
        >
          {t("notice.jumpBack")}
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
