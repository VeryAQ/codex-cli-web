import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { SendHorizontal, Square, X } from "lucide-react";
import { extractImageFilesFromClipboardEvent } from "../../features/clipboard-image";
import {
  AttachmentIcon,
  AttachmentUploadingIcon,
  ModelIcon,
  PlanIcon,
  ReasoningIcon,
  SkillTokenIcon,
  SlashTokenIcon,
} from "../icons";
import { useI18n } from "../../i18n/context";
import { rankByFuzzyMatch } from "../../features/fuzzy-match";

export type SlashCommandDef = {
  name: string;
  description: string;
  args?: string;
};

type SkillItemLike = {
  name: string;
  description?: string;
  path: string;
};

type CollaborationModeLike = {
  mode: "plan" | "default";
  settings: {
    model: string;
  };
};

type ThreadModelOverrideLike = {
  model?: string;
  reasoningEffort?: string;
};

type ThreadStartDefaultsLike = {
  model?: string;
  reasoningEffort?: string;
};

type WebModelDefaultsLike = {
  model?: string;
  reasoningEffort?: string;
};

type ModelListItemLike = {
  id: string;
  model: string;
  displayName?: string;
};

export type PendingAttachmentLike = {
  localPath: string;
  apiUrl: string;
  filename: string;
  originalName?: string;
  mime: string;
  size: number;
  withinCodexCwd?: boolean;
};

export function Composer(props: {
  mode: "send" | "stop";
  textareaDisabled: boolean;
  buttonDisabled: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
  // 输入框顶部插槽：用于展示 TODO 面板等“与输入强相关”的信息。
  topPanel?: React.ReactNode;
  placeholder?: string;
  text: string;
  onTextChange: (text: string) => void;
  textareaRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
  onPasteImageFiles?: (files: File[]) => void;
  toolbar?: React.ReactNode;
  toolbarRight?: React.ReactNode;
  slashCommands: SlashCommandDef[];
  skills: SkillItemLike[];
  onLoadSkills: () => void;
}) {
  const { t } = useI18n();
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [slashIdx, setSlashIdx] = useState(0);
  const [skillIdx, setSkillIdx] = useState(0);
  const canSendNow = props.mode === "send" && !props.buttonDisabled;

  const slashState = useMemo(() => {
    const singleLine = !props.text.includes("\n");
    const trimmedLeft = props.text.replace(/^\s+/, "");
    const isSlash = singleLine && trimmedLeft.startsWith("/") && !trimmedLeft.startsWith("//");
    if (!isSlash) return { open: false as const, query: "", items: [] as SlashCommandDef[], tokenOnly: false as const };
    const token = trimmedLeft.split(/\s+/, 1)[0] ?? "/";
    const q = token.trim();
    const query = q.startsWith("/") ? q.slice(1) : q;
    const rest = trimmedLeft.slice(token.length);
    const tokenOnly = rest.trim().length === 0;
    const items =
      q === "/"
        ? props.slashCommands
        : rankByFuzzyMatch(props.slashCommands, query, (command) => (command.name.startsWith("/") ? command.name.slice(1) : command.name));
    return { open: tokenOnly as boolean, query: q, items, tokenOnly };
  }, [props.text, props.slashCommands]);

  const skillState = useMemo(() => {
    const singleLine = !props.text.includes("\n");
    const trimmedLeft = props.text.replace(/^\s+/, "");
    const isSkill = singleLine && trimmedLeft.startsWith("$") && !trimmedLeft.startsWith("$$");
    if (!isSkill) return { open: false as const, query: "", items: [] as SkillItemLike[], tokenOnly: false as const };
    const token = trimmedLeft.split(/\s+/, 1)[0] ?? "$";
    const q = token.trim().slice(1);
    const rest = trimmedLeft.slice(token.length);
    const tokenOnly = rest.trim().length === 0;
    const items = !q ? props.skills : rankByFuzzyMatch(props.skills, q, (skill) => skill.name);
    return { open: tokenOnly as boolean, query: q, items, tokenOnly };
  }, [props.text, props.skills]);

  useEffect(() => {
    if (!skillState.open) return;
    if (!props.skills.length) props.onLoadSkills();
  }, [skillState.open, props.skills.length, props.onLoadSkills]);

  const submit = () => {
    if (!canSendNow) return;
    const trimmed = props.text.trim();
    if (!trimmed) return;
    props.onSubmit(trimmed);
    props.onTextChange("");
    setSlashIdx(0);
    setSkillIdx(0);
  };

  useLayoutEffect(() => {
    const el = localTextareaRef.current;
    if (!el) return;

    const style = window.getComputedStyle(el);
    const minHeight = parseFloat(style.minHeight);
    const maxHeight = parseFloat(style.maxHeight);
    const borderTop = parseFloat(style.borderTopWidth);
    const borderBottom = parseFloat(style.borderBottomWidth);

    const min = Number.isFinite(minHeight) ? minHeight : 0;
    const max = Number.isFinite(maxHeight) ? maxHeight : Number.POSITIVE_INFINITY;
    const border = (Number.isFinite(borderTop) ? borderTop : 0) + (Number.isFinite(borderBottom) ? borderBottom : 0);

    // Auto-size down and up as the user types (up to CSS max-height).
    el.style.height = "auto";
    const isExpanded = el.scrollHeight > el.clientHeight + 1;
    const desired = Math.min(Math.max(el.scrollHeight + border, min), max);
    el.style.height = `${desired}px`;
    el.style.overflowY = el.scrollHeight + border > max ? "auto" : "hidden";
    setExpanded((prev) => {
      const next = isExpanded;
      return prev === next ? prev : next;
    });
  }, [props.text]);

  useEffect(() => {
    if (!slashState.open) return;
    setSlashIdx((prev) => {
      const max = Math.max(0, slashState.items.length - 1);
      return Math.min(Math.max(0, prev), max);
    });
  }, [slashState.open, slashState.items.length]);

  useEffect(() => {
    if (!skillState.open) return;
    setSkillIdx((prev) => {
      const max = Math.max(0, skillState.items.length - 1);
      return Math.min(Math.max(0, prev), max);
    });
  }, [skillState.open, skillState.items.length]);

  const applySlashSelection = (selected: SlashCommandDef) => {
    const original = props.text;
    const m = /^(\s*)(\/\S*)(.*)$/s.exec(original);
    if (!m) return;
    const leading = m[1] ?? "";
    const afterToken = (m[3] ?? "").replace(/^\s+/, "");
    const wantsSpace = Boolean(afterToken) || Boolean(selected.args);
    props.onTextChange(`${leading}${selected.name}${wantsSpace ? " " : ""}${afterToken}`);
    requestAnimationFrame(() => localTextareaRef.current?.focus());
  };

  const applySkillSelection = (selected: SkillItemLike) => {
    const original = props.text;
    const m = /^(\s*)(\$\S*)(.*)$/s.exec(original);
    if (!m) return;
    const leading = m[1] ?? "";
    const afterToken = (m[3] ?? "").replace(/^\s+/, "");
    props.onTextChange(`${leading}$${selected.name} ${afterToken}`);
    requestAnimationFrame(() => localTextareaRef.current?.focus());
  };

  const handleQuickToken = (token: "/" | "$") => {
    // Avoid altering existing content; if user already typed something, just focus the input.
    if (!props.text.trim()) props.onTextChange(token);
    requestAnimationFrame(() => localTextareaRef.current?.focus());
  };

  return (
    <div className="composer">
      {props.topPanel ? <div className="composerTopPanel">{props.topPanel}</div> : null}
      <div className="composerToolbar">
        <div className="composerToolbarMain">{props.toolbar}</div>
        <div className="composerToolbarRight" role="toolbar" aria-label={t("composer.toolbarRight")}>
          <div className="composerQuickTokens" role="toolbar" aria-label={t("composer.quickTokens")}>
            <button
              type="button"
              className="mainActionBtn composerTokenBtn"
              disabled={props.textareaDisabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleQuickToken("/")}
              aria-label={t("composer.insertSlash")}
              title={t("composer.insertSlashTitle")}
            >
              <SlashTokenIcon />
            </button>
            <button
              type="button"
              className="mainActionBtn composerTokenBtn"
              disabled={props.textareaDisabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleQuickToken("$")}
              aria-label={t("composer.insertSkill")}
              title={t("composer.insertSkillTitle")}
            >
              <SkillTokenIcon />
            </button>
            {props.toolbarRight}
          </div>
        </div>
      </div>
      <div className={expanded ? "composerBox composerBoxExpanded" : "composerBox"}>
        {slashState.open && slashState.items.length ? (
          <div className="slashMenu" role="listbox" aria-label={t("composer.menu.slash")}>
            {slashState.items.map((c, idx) => {
              const selected = idx === slashIdx;
              return (
                <button
                  key={c.name}
                  type="button"
                  className={selected ? "slashItem slashItemSelected" : "slashItem"}
                  onMouseDown={(e) => {
                    // Keep focus in textarea.
                    e.preventDefault();
                    applySlashSelection(c);
                  }}
                  aria-selected={selected}
                  role="option"
                  title={c.description}
                >
                  <span className="slashName">
                    {c.name}
                    {c.args ? <span className="slashArgs"> {c.args}</span> : null}
                  </span>
                  <span className="slashDesc">{c.description}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        {skillState.open && skillState.items.length ? (
          <div className="slashMenu" role="listbox" aria-label={t("composer.menu.skills")}>
            {skillState.items.map((s, idx) => {
              const selected = idx === skillIdx;
              return (
                <button
                  key={s.name}
                  type="button"
                  className={selected ? "slashItem slashItemSelected" : "slashItem"}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySkillSelection(s);
                  }}
                  aria-selected={selected}
                  role="option"
                  title={s.description ?? s.path}
                >
                  <span className="slashName">${s.name}</span>
                  <span className="slashDesc">{s.description ?? ""}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="composerInputGroup">
          <textarea
            className="composerInput"
            ref={(el) => {
              localTextareaRef.current = el;
              if (props.textareaRef) props.textareaRef.current = el;
            }}
            rows={1}
            placeholder={props.placeholder ?? (props.textareaDisabled ? t("composer.placeholder.openThread") : t("composer.placeholder.typeMessage"))}
            value={props.text}
            disabled={props.textareaDisabled}
            onChange={(e) => props.onTextChange(e.target.value)}
            onPaste={(event) => {
              const pastedImageFiles = extractImageFilesFromClipboardEvent(event);
              if (!pastedImageFiles.length) return;
              if (!props.onPasteImageFiles) return;
              // 识别到图片后由附件上传流程接管，避免默认粘贴行为干扰输入框内容。
              event.preventDefault();
              props.onPasteImageFiles(pastedImageFiles);
            }}
            onKeyDown={(e) => {
              if (props.mode !== "send") return;
              if (slashState.open && slashState.items.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIdx((v) => Math.min(slashState.items.length - 1, v + 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIdx((v) => Math.max(0, v - 1));
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const selected = slashState.items[slashIdx] ?? slashState.items[0];
                  if (selected) applySlashSelection(selected);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (!canSendNow) return;
                  const selected = slashState.items[slashIdx] ?? slashState.items[0];
                  if (!selected) return;
                  props.onTextChange("");
                  props.onSubmit(selected.name);
                  setSlashIdx(0);
                  setSkillIdx(0);
                  return;
                }
                if (e.key === "Escape") {
                  // Close menu by breaking the leading slash (keep text; user can still send with //).
                  e.preventDefault();
                  props.onTextChange(props.text.replace(/^(\s*)\//, "$1"));
                  return;
                }
              }
              if (skillState.open && skillState.items.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSkillIdx((v) => Math.min(skillState.items.length - 1, v + 1));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSkillIdx((v) => Math.max(0, v - 1));
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const selected = skillState.items[skillIdx] ?? skillState.items[0];
                  if (selected) applySkillSelection(selected);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const selected = skillState.items[skillIdx] ?? skillState.items[0];
                  if (selected) applySkillSelection(selected);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  props.onTextChange(props.text.replace(/^(\s*)\$/, "$1"));
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <Button
            className={props.mode === "stop" ? "composerBtn composerBtnStop" : "composerBtn composerBtnSend"}
            isDisabled={props.buttonDisabled}
            onPress={() => (props.mode === "stop" ? props.onStop() : submit())}
            aria-label={props.mode === "stop" ? t("composer.stop") : t("composer.send")}
          >
            {props.mode === "stop" ? <Square className="composerBtnIcon" aria-hidden="true" /> : <SendHorizontal className="composerBtnIcon" aria-hidden="true" />}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ComposerToolbar(props: {
  connected: boolean;
  threadId: string | null;
  threadCollaboration: CollaborationModeLike | undefined;
  threadModelOverride: ThreadModelOverrideLike | undefined;
  cliDefaults: ThreadStartDefaultsLike;
  webDefaults: WebModelDefaultsLike;
  modelList: ModelListItemLike[] | null;
  onTogglePlan: () => Promise<void>;
  onCycleModel: () => Promise<void>;
  onCycleReasoningEffort: () => void;
}) {
  const { t } = useI18n();
  const effectiveCollab = props.threadId ? props.threadCollaboration : undefined;
  const planOn = effectiveCollab?.mode === "plan";
  const model = effectiveCollab
    ? String(effectiveCollab.settings.model ?? props.webDefaults.model ?? props.cliDefaults.model ?? "").trim()
    : String(props.threadModelOverride?.model ?? props.webDefaults.model ?? props.cliDefaults.model ?? "").trim();
  const effort = String(props.threadModelOverride?.reasoningEffort ?? props.webDefaults.reasoningEffort ?? props.cliDefaults.reasoningEffort ?? "").trim();

  const effortLabel = effort || t("common.default");
  const selectedModel = useMemo(() => {
    if (!props.modelList || !model) return null;
    return props.modelList.find((m) => m.model === model || m.id === model) ?? null;
  }, [props.modelList, model]);
  const modelLabel = selectedModel?.displayName || model || t("common.default");
  const modelTitle = model
    ? t("composer.model.title.selected", { model: selectedModel?.displayName || model })
    : t("composer.model.title.unselected");
  const planTitle = planOn ? t("composer.plan.title.on") : t("composer.plan.title.off");
  const effortTitle = model
    ? t("composer.reasoning.title.withModel", { effort: effortLabel, model })
    : t("composer.reasoning.title.noModel", { effort: effortLabel });

  return (
    <div className="composerToolbarRow" role="toolbar" aria-label={t("composer.toolbar")}>
      <button
        type="button"
        className={planOn ? "mainActionBtn composerToolbarBtn composerToolbarBtnActive" : "mainActionBtn composerToolbarBtn"}
        onClick={() => void props.onTogglePlan()}
        disabled={!props.connected}
        title={planTitle}
        aria-label={planOn ? t("composer.plan.on") : t("composer.plan.off")}
      >
        <PlanIcon />
      </button>
      <button
        type="button"
        className="mainActionBtn composerToolbarBtn"
        onClick={() => void props.onCycleModel()}
        disabled={!props.connected}
        title={modelTitle}
        aria-label={t("composer.model.aria", { model: modelLabel })}
      >
        <ModelIcon />
        <span className="composerToolbarBtnValue">{modelLabel}</span>
      </button>
      <button
        type="button"
        className="mainActionBtn composerToolbarBtn"
        onClick={props.onCycleReasoningEffort}
        disabled={!props.connected}
        title={effortTitle}
        aria-label={t("composer.reasoning.aria", { effort: effortLabel })}
      >
        <ReasoningIcon />
        <span className="composerToolbarBtnValue">{effortLabel}</span>
      </button>
    </div>
  );
}

export function ComposerAttachmentAction(props: {
  connected: boolean;
  threadId: string | null;
  busy: boolean;
  uploading: boolean;
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>;
  onUpload: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const disabled = !props.connected || props.busy || props.uploading || !props.threadId;
  const title = !props.threadId ? t("composer.attachment.needThread") : props.uploading ? t("composer.attachment.uploading") : t("composer.attachment.upload");

  const pick = () => {
    if (disabled) return;
    props.fileInputRef.current?.click();
  };

  return (
    <>
      <input
        ref={props.fileInputRef}
        type="file"
        multiple
        className="composerHiddenFileInput"
        onChange={(e) => {
          if (!props.threadId) return;
          const files = Array.from(e.currentTarget.files ?? []);
          if (!files.length) return;
          props.onUpload(files);
        }}
      />
      <button
        type="button"
        className="mainActionBtn composerTokenBtn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={pick}
        disabled={disabled}
        title={title}
        aria-label={props.uploading ? t("composer.attachment.uploadingAria") : t("composer.attachment.addAria")}
      >
        {props.uploading ? <AttachmentUploadingIcon /> : <AttachmentIcon />}
      </button>
    </>
  );
}

export function ComposerAttachmentToolbar(props: { pendingAttachment: PendingAttachmentLike; onClear: () => void }) {
  const { t } = useI18n();
  // 统一附件展示名称：优先原始文件名，其次回退服务端生成文件名。
  const attachmentDisplayName = props.pendingAttachment.originalName || props.pendingAttachment.filename;
  // 删除按钮文案复用 i18n，保证 title/aria 一致。
  const removeAttachmentLabel = t("composer.attachment.remove");

  return (
    <div className="composerAttachmentItem" aria-label={t("composer.attachments.item")}>
      <div className="composerAttachmentNameRow">
        <AttachmentIcon />
        <a
          className="composerAttachmentDownloadName"
          href={props.pendingAttachment.apiUrl}
          target="_blank"
          rel="noreferrer"
          title={attachmentDisplayName}
          aria-label={t("composer.attachment.download")}
        >
          {attachmentDisplayName}
        </a>
      </div>
      <button
        type="button"
        className="composerAttachmentRemoveBtn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={props.onClear}
        title={removeAttachmentLabel}
        aria-label={removeAttachmentLabel}
      >
        <X />
      </button>
    </div>
  );
}

export function ChatAttachmentsBar(props: { pendingAttachments: PendingAttachmentLike[]; onRemove: (localPath: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="chatAttachments" role="region" aria-label={t("composer.attachments.region")}>
      <div className="chatAttachmentsList" aria-label={t("composer.attachments.pendingList")}>
        {props.pendingAttachments.map((a) => (
          <ComposerAttachmentToolbar key={a.localPath} pendingAttachment={a} onClear={() => props.onRemove(a.localPath)} />
        ))}
      </div>
    </div>
  );
}
