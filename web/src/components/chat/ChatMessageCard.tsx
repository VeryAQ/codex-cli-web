import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { AttachmentIcon, CheckIcon, CopyIcon } from "../icons";
import type { AppTheme, ChatItem, SystemToolCallSummary as SystemToolCallSummaryModel, UiMarkdownAst } from "../../types/app";
import {
  DEFAULT_COLLAPSE_CHAR_LIMIT,
  DEFAULT_COLLAPSE_CHAR_LIMIT_REASONING,
  DEFAULT_COLLAPSE_LINE_LIMIT,
  DEFAULT_COLLAPSE_LINE_LIMIT_REASONING,
  diffToPlainText,
  makeCollapsedPreview,
  makeCollapsedTailPreview,
  reasoningHasMoreContent,
  reasoningOneLinePreviewMarkdown,
  terminalHeightPx,
} from "./chat-message-utils";
import { DiffBlock } from "./DiffBlock";
import { ApprovalRecordInline } from "../approval/ApprovalRecordInline";
import { SystemToolCallSummary } from "./SystemToolCallSummary";
import { parseAttachmentLineForDisplay } from "../../features/attachment-path-redaction";
import { fetchChatMessageDiffDetail } from "../../features/chat-diff-details-api";
import { useI18n } from "../../i18n/context";
import type { TranslateFn } from "../../i18n/types";
import type { DiffData } from "../../types/app";

type ProposedPlanAction = {
  executeDisabled: boolean;
  onExecute: () => void;
  onDismiss: () => void;
};

export type ChatMessageCardProps = {
  item: ChatItem;
  threadId?: string | null;
  theme: AppTheme;
  fold: "expanded" | "collapsed" | undefined;
  onSetFold: (id: string, next: "expanded" | "collapsed") => void;
  copied: boolean;
  onCopied: (id: string) => void;
  lifecycleCompleted?: boolean;
  proposedPlanAction?: ProposedPlanAction | null;
  compact?: boolean;
};

function xtermTheme(theme: AppTheme): { foreground: string; background: string; cursor: string } {
  const style = getComputedStyle(document.documentElement);
  // 仅 dark 使用深色兜底，其余主题统一沿用浅色回退。
  const isDarkTheme = theme === "dark";
  const foreground = style.getPropertyValue("--fg").trim() || (isDarkTheme ? "#e8e8ea" : "#0f1115");
  const background = style.getPropertyValue("--panel-2").trim() || (isDarkTheme ? "#101019" : "#f2f3f8");
  return { foreground, background, cursor: "transparent" };
}

function TerminalBlock(props: { text: string; theme: AppTheme; height: number }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const previousTextRef = useRef("");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const fitAddon = new FitAddon();
    const terminal = new Terminal({
      convertEol: true,
      disableStdin: true,
      cursorBlink: false,
      cursorStyle: "block",
      scrollback: 4000,
      fontSize: 12,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      theme: xtermTheme(props.theme),
    });
    terminal.loadAddon(fitAddon);
    terminal.open(host);

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    requestAnimationFrame(() => {
      try {
        fitAddon.fit();
      } catch {
        // 容器尚未可见时忽略 fit 失败。
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {
        // 同上，保持容错。
      }
    });
    resizeObserver.observe(host);

    previousTextRef.current = "";
    terminal.write(props.text);
    previousTextRef.current = props.text;

    return () => {
      resizeObserver.disconnect();
      try {
        terminal.dispose();
      } catch {
        // 卸载阶段仅做 best-effort。
      }
      terminalRef.current = null;
      fitAddonRef.current = null;
      previousTextRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!terminal) return;

    const previousText = previousTextRef.current;
    if (props.text.startsWith(previousText)) {
      const deltaText = props.text.slice(previousText.length);
      if (deltaText) terminal.write(deltaText);
    } else {
      terminal.reset();
      terminal.write(props.text);
    }
    previousTextRef.current = props.text;

    if (!fitAddon) return;
    requestAnimationFrame(() => {
      try {
        fitAddon.fit();
      } catch {
        // 容错处理。
      }
    });
  }, [props.text]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.theme = xtermTheme(props.theme);
  }, [props.theme]);

  return (
    <div className="terminalWrap" style={{ height: `${props.height}px` }}>
      <div className="terminalHost" ref={hostRef} />
    </div>
  );
}

function MarkdownAstBlock(props: { ast: UiMarkdownAst; className?: string }) {
  const content = useMemo(() => {
    try {
      return toJsxRuntime(props.ast as any, { Fragment, jsx, jsxs });
    } catch {
      return null;
    }
  }, [props.ast]);

  return <div className={`md ${props.className ?? ""}`.trim()}>{content}</div>;
}

function PlainTextBlock(props: { text: string; t: TranslateFn; className?: string }) {
  // Preserve original line order so normal text and attachment chips can interleave naturally.
  const lines = useMemo(() => props.text.split("\n"), [props.text]);
  const lineItems = useMemo(
    () =>
      lines.map((lineText) => {
        const parsedAttachmentLine = parseAttachmentLineForDisplay(lineText);
        return { lineText, parsedAttachmentLine };
      }),
    [lines],
  );
  const hasAttachmentLine = lineItems.some((lineItem) => Boolean(lineItem.parsedAttachmentLine));
  if (!hasAttachmentLine) {
    return <pre className={`msgText ${props.className ?? ""}`.trim()}>{props.text}</pre>;
  }

  return (
    <div className={`msgText msgTextMixed ${props.className ?? ""}`.trim()}>
      {lineItems.map((lineItem, lineIndex) => {
        const lineKey = `${lineIndex}:${lineItem.lineText}`;
        if (!lineItem.parsedAttachmentLine) {
          const isEmptyLine = lineItem.lineText.length === 0;
          return (
            <span key={lineKey} className={`msgTextMixedLine${isEmptyLine ? " msgTextMixedLineEmpty" : ""}`}>
              {isEmptyLine ? "\u00A0" : lineItem.lineText}
            </span>
          );
        }

        const attachmentLine = lineItem.parsedAttachmentLine;
        return (
          <a
            key={lineKey}
            className="msgAttachmentChip"
            href={attachmentLine.downloadUrl}
            target="_blank"
            rel="noreferrer"
            title={attachmentLine.displayName}
            aria-label={props.t("composer.attachment.download")}
          >
            <AttachmentIcon />
            <span className="msgAttachmentChipName">{attachmentLine.displayName}</span>
          </a>
        );
      })}
    </div>
  );
}

function HeightAnimatedSwap(props: { stateKey: string; className?: string; children: ReactNode }) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const previousStateKeyRef = useRef<string>(props.stateKey);
  const previousHeightRef = useRef<number | null>(null);
  const endHandlerRef = useRef<((event: TransitionEvent) => void) | null>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const reduceMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const nextHeight = Math.max(0, Math.ceil(inner.getBoundingClientRect().height));
    const previousHeight = previousHeightRef.current;
    const previousStateKey = previousStateKeyRef.current;

    previousStateKeyRef.current = props.stateKey;

    if (reduceMotion || previousHeight === null || previousStateKey === props.stateKey) {
      outer.style.height = "auto";
      previousHeightRef.current = nextHeight;
      return;
    }

    if (previousHeight === nextHeight) {
      outer.style.height = "auto";
      previousHeightRef.current = nextHeight;
      return;
    }

    if (endHandlerRef.current) outer.removeEventListener("transitionend", endHandlerRef.current);

    outer.style.height = `${previousHeight}px`;
    outer.getBoundingClientRect();
    requestAnimationFrame(() => {
      outer.style.height = `${nextHeight}px`;
    });

    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== outer) return;
      if (event.propertyName !== "height") return;
      outer.style.height = "auto";
      outer.removeEventListener("transitionend", onTransitionEnd);
      if (endHandlerRef.current === onTransitionEnd) endHandlerRef.current = null;
    };
    endHandlerRef.current = onTransitionEnd;
    outer.addEventListener("transitionend", onTransitionEnd);

    previousHeightRef.current = nextHeight;

    return () => {
      outer.removeEventListener("transitionend", onTransitionEnd);
      if (endHandlerRef.current === onTransitionEnd) endHandlerRef.current = null;
    };
  }, [props.stateKey]);

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    previousHeightRef.current = Math.max(0, Math.ceil(inner.getBoundingClientRect().height));
  });

  return (
    <div ref={outerRef} className={props.className}>
      <div ref={innerRef}>{props.children}</div>
    </div>
  );
}

function labelRole(role: ChatItem["role"], t: TranslateFn): string {
  if (role === "reasoning") return t("chat.role.reasoning");
  return role;
}

function buildSystemToolCallSummaryPreview(summary: SystemToolCallSummaryModel): string {
  const firstStageTitle = summary.stages[0]?.title?.trim() || "工具调用";
  const totalStepCount = summary.stages.reduce((count, stage) => count + stage.steps.length, 0);
  const stageCount = summary.stages.length;
  const countPreview = totalStepCount > 0 ? `${totalStepCount} 条操作` : `${stageCount} 个阶段`;
  const statusPreview = summary.statusLines[0]?.trim();
  if (!statusPreview) return `${firstStageTitle} · ${countPreview}`;
  return `${firstStageTitle} · ${countPreview} · ${statusPreview}`;
}

/**
 * 判断当前 diff 是否已包含正文（patch/output 任意存在即视为“完整”）。
 */
function hasDiffBody(diff: DiffData): boolean {
  const hasPatchBody = diff.changes.some((change) => Boolean(String(change.diff ?? "").trim()));
  const hasOutputBody = Boolean(String(diff.output ?? "").trim());
  return hasPatchBody || hasOutputBody;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_error) {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "true");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      return copied;
    } catch (_fallbackError) {
      return false;
    }
  }
}

export const ChatMessageCard = memo(function ChatMessageCard(props: ChatMessageCardProps) {
  const { t } = useI18n();
  const message = props.item;
  // 仅在显式传入时启用紧凑样式，避免影响默认消息布局。
  const compactClassName = props.compact ? " msg-compact" : "";
  const isTerminal = message.render === "terminal";
  const isDiff = message.render === "diff";
  const isApproval = message.render === "approval";
  const [loadedDiff, setLoadedDiff] = useState<DiffData | null>(null);
  const [diffDetailsLoading, setDiffDetailsLoading] = useState(false);
  const [diffDetailsError, setDiffDetailsError] = useState("");
  const diffRequestSeqRef = useRef(0);
  const normalizedThreadId = useMemo(
    () => (typeof props.threadId === "string" ? props.threadId.trim() : ""),
    [props.threadId],
  );
  const effectiveDiff = loadedDiff ?? message.diff;
  const shouldLoadDiffDetails = Boolean(isDiff && effectiveDiff && !hasDiffBody(effectiveDiff));

  const plainText = message.plainText ?? message.text;
  const plainTextForCopy = useMemo(() => (isDiff ? diffToPlainText(effectiveDiff) : plainText), [isDiff, effectiveDiff, plainText]);
  const metrics = message.metrics ?? (isDiff ? { lines: 0, chars: 0 } : { lines: 0, chars: plainText.length });

  const isReasoning = message.role === "reasoning";
  const isAssistant = message.role === "assistant";
  const isSystem = message.role === "system";
  const isSystemTerminal = Boolean(isSystem && isTerminal);
  const isSystemSummary = Boolean(isSystem && !isTerminal && !isDiff);
  // systemToolCallSummary：后端解析后的结构化摘要；命中时禁用 markdown 路径，改走专用组件。
  const systemToolCallSummary = isSystemSummary ? (message.systemToolCallSummary ?? null) : null;
  const prefersStructuredSystemToolCall = Boolean(systemToolCallSummary);
  const userDeliveryStatus = message.role === "user" ? message.deliveryStatus ?? "sent" : null;
  // failed 时优先显示服务端或超时产生的失败原因，便于直接定位问题。
  const userDeliveryError = userDeliveryStatus === "failed" ? String(message.deliveryError ?? "").trim() : "";
  const userDeliveryText =
    userDeliveryStatus === "pending"
      ? t("chat.delivery.pending")
      : userDeliveryStatus === "failed"
        ? userDeliveryError
          ? t("chat.delivery.failedWithReason", { reason: userDeliveryError })
          : t("chat.delivery.failed")
        : userDeliveryStatus === "sent"
          ? t("chat.delivery.sent")
          : "";
  const userDeliveryClassName =
    userDeliveryStatus === "pending"
      ? "msgDelivery msgDeliveryPending"
      : userDeliveryStatus === "failed"
        ? "msgDelivery msgDeliveryFailed"
        : userDeliveryStatus === "sent"
          ? "msgDelivery msgDeliverySent"
          : "";

  const reasoningHasMore = isReasoning ? reasoningHasMoreContent(message.text) : false;
  const systemHasMore = isSystemSummary ? reasoningHasMoreContent(message.text) : false;
  const reasoningCollapsible = Boolean(isReasoning && plainText.trim());
  const maxChars = isReasoning ? DEFAULT_COLLAPSE_CHAR_LIMIT_REASONING : DEFAULT_COLLAPSE_CHAR_LIMIT;
  const maxLines = isReasoning ? DEFAULT_COLLAPSE_LINE_LIMIT_REASONING : DEFAULT_COLLAPSE_LINE_LIMIT;
  const exceedsCollapseThreshold = metrics.chars > maxChars || metrics.lines > maxLines;
  const fold = props.fold;

  const shouldCollapse = isDiff
    ? false
    : isApproval
      ? false
    : isReasoning
      ? reasoningCollapsible
      : isSystemTerminal
        ? Boolean(plainText.trim())
        : isSystemSummary
          ? Boolean(systemHasMore || exceedsCollapseThreshold)
          : Boolean(exceedsCollapseThreshold);
  const forceExpanded = Boolean((isReasoning || isSystem) && !isDiff && message.streaming && fold !== "collapsed");
  const collapsed = isDiff
    ? false
    : isApproval
      ? false
    : isAssistant
      ? Boolean(shouldCollapse && fold === "collapsed")
      : Boolean(shouldCollapse && fold !== "expanded" && !forceExpanded);
  const showFold = isDiff
    ? false
    : isApproval
      ? false
    : isReasoning
      ? reasoningCollapsible
      : isSystemTerminal
        ? Boolean(plainText.trim())
        : isSystemSummary
          ? Boolean(systemHasMore || exceedsCollapseThreshold)
          : Boolean(exceedsCollapseThreshold);
  const wantsMarkdown =
    !collapsed &&
    !isTerminal &&
    !isDiff &&
    !isApproval &&
    !prefersStructuredSystemToolCall &&
    Boolean(message.markdownAst);
  const visibleText = collapsed
    ? prefersStructuredSystemToolCall && systemToolCallSummary
      ? buildSystemToolCallSummaryPreview(systemToolCallSummary)
      : isReasoning || isSystemSummary
        ? reasoningOneLinePreviewMarkdown(plainText)
        : isTerminal
          ? makeCollapsedTailPreview(plainText, maxLines, maxChars)
          : makeCollapsedPreview(plainText, maxLines, maxChars)
    : plainText;

  const toggleFold = useCallback(() => {
    props.onSetFold(message.id, collapsed ? "expanded" : "collapsed");
  }, [props.onSetFold, message.id, collapsed]);

  const onCopy = useCallback(() => {
    void (async () => {
      const copied = await copyTextToClipboard(plainTextForCopy);
      if (!copied) return;
      props.onCopied(message.id);
    })();
  }, [plainTextForCopy, props.onCopied, message.id]);

  const foldTitle = collapsed ? t("chat.fold.expandTitle", { lines: metrics.lines, chars: metrics.chars }) : t("chat.fold.collapseTitle");
  const lifecycleState = message.streaming ? "streaming" : props.lifecycleCompleted ? "completed" : "idle";

  useEffect(() => {
    // 切换到新消息时重置按需详情状态，避免跨消息串用。
    diffRequestSeqRef.current += 1;
    setLoadedDiff(null);
    setDiffDetailsLoading(false);
    setDiffDetailsError("");
  }, [message.id]);

  const ensureDiffDetails = useCallback(() => {
    if (!shouldLoadDiffDetails) return;
    if (!normalizedThreadId || !message.id) return;
    if (diffDetailsLoading) return;
    const requestSeq = diffRequestSeqRef.current + 1;
    diffRequestSeqRef.current = requestSeq;
    setDiffDetailsLoading(true);
    setDiffDetailsError("");

    void fetchChatMessageDiffDetail({
      threadId: normalizedThreadId,
      messageId: message.id,
    })
      .then((diff) => {
        if (diffRequestSeqRef.current !== requestSeq) return;
        setLoadedDiff(diff);
      })
      .catch((error) => {
        if (diffRequestSeqRef.current !== requestSeq) return;
        const errorMessage = String((error as Error | null)?.message ?? error ?? "").trim() || "load_failed";
        setDiffDetailsError(errorMessage);
      })
      .finally(() => {
        if (diffRequestSeqRef.current !== requestSeq) return;
        setDiffDetailsLoading(false);
      });
  }, [diffDetailsLoading, message.id, normalizedThreadId, shouldLoadDiffDetails]);

  const diffContent =
    isDiff && effectiveDiff ? (
      <DiffBlock
        diff={effectiveDiff}
        streaming={message.streaming}
        needsDetails={shouldLoadDiffDetails}
        loadingDetails={diffDetailsLoading}
        detailsError={diffDetailsError}
        onRequireDetails={ensureDiffDetails}
      />
    ) : null;

  return (
    <div className={`msg msg-${message.role}${compactClassName}`} data-lifecycle={lifecycleState}>
      <div className="msgMeta">
        <span className="msgRole">{labelRole(message.role, t)}</span>
        <div className="msgMetaRight">
          <span className="msgTime">{new Date(message.ts).toLocaleTimeString()}</span>
          {showFold ? (
            <button
              type="button"
              className="foldBtn foldBtnInline"
              onClick={toggleFold}
              aria-expanded={!collapsed}
              aria-label={collapsed ? t("chat.fold.expand") : t("chat.fold.collapse")}
              title={foldTitle}
            >
              {collapsed ? t("chat.fold.expand") : t("chat.fold.collapse")}
            </button>
          ) : null}
          <button
            type="button"
            className="msgCopyBtn"
            onClick={onCopy}
            aria-label={props.copied ? t("common.copied") : t("chat.copyMessage")}
            title={props.copied ? t("common.copied") : t("common.copy")}
          >
            {props.copied ? <CheckIcon /> : <CopyIcon />}
          </button>
        </div>
      </div>
      <div className={userDeliveryStatus ? "msgBody msgBodyWithDelivery" : "msgBody"}>
        {isReasoning || (isSystem && !isDiff) ? (
          <HeightAnimatedSwap stateKey={collapsed ? "collapsed" : "expanded"} className="reasoningCollapseAnim">
            {collapsed ? (
              <PlainTextBlock
                text={visibleText}
                t={t}
                className={prefersStructuredSystemToolCall || isReasoning || isSystemSummary ? "msgTextOneLine" : undefined}
              />
            ) : isTerminal ? (
              <TerminalBlock text={message.text} theme={props.theme} height={terminalHeightPx(metrics.lines)} />
            ) : diffContent ? (
              diffContent
            ) : isApproval ? (
              <ApprovalRecordInline text={message.text} />
            ) : prefersStructuredSystemToolCall && systemToolCallSummary ? (
              <SystemToolCallSummary summary={systemToolCallSummary} streaming={Boolean(message.streaming)} />
            ) : wantsMarkdown ? (
              message.markdownAst ? (
                <MarkdownAstBlock ast={message.markdownAst} />
              ) : (
                <PlainTextBlock text={visibleText} t={t} />
              )
            ) : (
              <PlainTextBlock text={visibleText} t={t} />
            )}
          </HeightAnimatedSwap>
        ) : collapsed ? (
          <PlainTextBlock text={visibleText} t={t} />
        ) : isTerminal ? (
          <TerminalBlock text={message.text} theme={props.theme} height={terminalHeightPx(metrics.lines)} />
        ) : diffContent ? (
          diffContent
        ) : isApproval ? (
          <ApprovalRecordInline text={message.text} />
        ) : wantsMarkdown ? (
          message.markdownAst ? <MarkdownAstBlock ast={message.markdownAst} /> : <PlainTextBlock text={visibleText} t={t} />
        ) : (
          <PlainTextBlock text={visibleText} t={t} />
        )}
        {props.proposedPlanAction ? (
          <div className="msgPlanConfirm" role="group" aria-label="proposed plan actions">
            <button type="button" className="mainActionBtn" onClick={props.proposedPlanAction.onDismiss} title={t("chat.plan.skipTitle")}>
              {t("chat.plan.skip")}
            </button>
            <button
              type="button"
              className="mainActionBtn msgPlanConfirmPrimary"
              onClick={props.proposedPlanAction.onExecute}
              disabled={props.proposedPlanAction.executeDisabled}
              title={props.proposedPlanAction.executeDisabled ? t("chat.plan.executeDisabledTitle") : t("chat.plan.executeTitle")}
            >
              {t("chat.plan.execute")}
            </button>
          </div>
        ) : null}
        {userDeliveryStatus ? <span className={userDeliveryClassName}>{userDeliveryText}</span> : null}
      </div>
    </div>
  );
});
