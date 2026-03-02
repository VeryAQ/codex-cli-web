import { appendPendingAttachmentsToText } from "./attachments";
import { parseSlashLine } from "./app-settings";
import { handleSlashCommand } from "./slash-command-handler";
import type {
  CollaborationMode,
  CollaborationModeKind,
  ModelListItem,
  PendingAttachment,
  ThreadModelOverride,
  ThreadPermissionsOverride,
  ThreadStartDefaults,
  WebModelDefaults,
} from "../types/app";

type CollaborationOverridesSetter = (updater: (prev: Record<string, CollaborationMode>) => Record<string, CollaborationMode>) => void;
type ThreadNameOverridesSetter = (updater: (prev: Record<string, string>) => Record<string, string>) => void;

export function submitComposerTextAction(input: {
  text: string;
  currentThreadBusy: boolean;
  currentThreadId: string | null;
  pendingAttachments: PendingAttachment[];
  clearPendingAttachments: () => void;
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => string;
  appendOptimisticUserMessage?: (payload: { threadId: string; text: string; clientMessageId: string; ts: number }) => void;

  // slash command dependencies
  openThread: (threadId?: string) => void;
  setError: (message: string | null) => void;
  openModelSettings: () => void;
  setShowPermissions: (value: boolean) => void;
  setShowExperimental: (value: boolean) => void;
  loadExperimental: () => Promise<void>;
  setShowSkills: (value: boolean) => void;
  loadSkills: () => Promise<void>;
  canManageMcp: boolean;
  setShowMcpManager: (value: boolean) => void;
  setShowResume: (value: boolean) => void;
  setShowWorkspace: (value: boolean) => void;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  effectiveModelList: ModelListItem[] | null;
  resolveCollaborationMode: (mode: CollaborationModeKind, fallbackModel: string | undefined) => Promise<CollaborationMode | null>;
  stripReasoningEffortFromCollab: (preset: CollaborationMode) => CollaborationMode;
  setThreadCollaborationOverrides: CollaborationOverridesSetter;
  setThreadNameOverrides: ThreadNameOverridesSetter;
  refreshThreads: () => void;

  // message construction dependencies
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
}): void {
  if (input.currentThreadBusy) return;
  const trimmed = input.text.trim();
  if (!trimmed) return;

  // Escape hatch: send literal leading slash by typing `//...` (we strip one slash).
  if (trimmed.startsWith("//")) {
    if (!input.currentThreadId) {
      input.setError("请先打开线程（可输入 /new 新建线程）");
      return;
    }
    let outText = trimmed.slice(1);
    outText = appendPendingAttachmentsToText(outText, input.pendingAttachments);
    const clientMessageId = input.queueWsMessage({ type: "submit", threadId: input.currentThreadId, text: outText });
    input.appendOptimisticUserMessage?.({ threadId: input.currentThreadId, text: outText, clientMessageId, ts: Date.now() });
    if (input.pendingAttachments.length) input.clearPendingAttachments();
    return;
  }

  // Escape hatch: send literal leading `$` by typing `$$...` (we strip one `$`).
  if (trimmed.startsWith("$$")) {
    if (!input.currentThreadId) {
      input.setError("请先打开线程（可输入 /new 新建线程）");
      return;
    }
    let outText = trimmed.slice(1);
    outText = appendPendingAttachmentsToText(outText, input.pendingAttachments);
    const clientMessageId = input.queueWsMessage({ type: "submit", threadId: input.currentThreadId, text: outText });
    input.appendOptimisticUserMessage?.({ threadId: input.currentThreadId, text: outText, clientMessageId, ts: Date.now() });
    if (input.pendingAttachments.length) input.clearPendingAttachments();
    return;
  }

  const parsed = parseSlashLine(trimmed);
  if (
    handleSlashCommand({
      parsed,
      currentThreadId: input.currentThreadId,
      openThread: input.openThread,
      setError: (message) => input.setError(message),
      openModelSettings: input.openModelSettings,
      setShowPermissions: input.setShowPermissions,
      setShowExperimental: input.setShowExperimental,
      loadExperimental: input.loadExperimental,
      setShowSkills: input.setShowSkills,
      loadSkills: input.loadSkills,
      canManageMcp: input.canManageMcp,
      setShowMcpManager: input.setShowMcpManager,
      setShowResume: input.setShowResume,
      setShowWorkspace: input.setShowWorkspace,
      appendLocalSystemMessage: input.appendLocalSystemMessage,
      threadModelOverrides: input.threadModelOverrides,
      webModelDefaults: input.webModelDefaults,
      threadStartDefaults: input.threadStartDefaults,
      effectiveModelList: input.effectiveModelList,
      resolveCollaborationMode: input.resolveCollaborationMode,
      stripReasoningEffortFromCollab: input.stripReasoningEffortFromCollab,
      setThreadCollaborationOverrides: input.setThreadCollaborationOverrides,
      setThreadNameOverrides: input.setThreadNameOverrides,
      refreshThreads: input.refreshThreads,
    })
  ) {
    return;
  }

  const override = input.currentThreadId ? input.threadModelOverrides[input.currentThreadId] ?? {} : {};
  const model = override.model?.trim() || input.webModelDefaults.model?.trim() || input.threadStartDefaults.model?.trim() || undefined;
  const reasoningEffort =
    override.reasoningEffort?.trim() ||
    input.webModelDefaults.reasoningEffort?.trim() ||
    input.threadStartDefaults.reasoningEffort?.trim() ||
    undefined;
  const permissions = input.currentThreadId ? input.threadPermissionsOverrides[input.currentThreadId] ?? {} : {};
  const collaboration = input.currentThreadId ? input.threadCollaborationOverrides[input.currentThreadId] : undefined;
  let outText = trimmed;
  outText = appendPendingAttachmentsToText(outText, input.pendingAttachments);
  const msg: Record<string, unknown> = { type: "submit", threadId: input.currentThreadId, text: outText };
  if (collaboration) msg.collaborationMode = collaboration;
  else {
    if (model) msg.model = model;
  }
  if (reasoningEffort) msg.effort = reasoningEffort;
  if (permissions.approvalPolicy) msg.approvalPolicy = permissions.approvalPolicy;
  if (permissions.sandbox) msg.sandbox = permissions.sandbox;
  const clientMessageId = input.queueWsMessage(msg);
  const optimisticThreadId = input.currentThreadId ?? "__global__";
  input.appendOptimisticUserMessage?.({ threadId: optimisticThreadId, text: outText, clientMessageId, ts: Date.now() });
  if (input.pendingAttachments.length) input.clearPendingAttachments();
}

export function stopComposerAction(input: {
  currentThreadId: string | null;
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => void;
}): void {
  if (!input.currentThreadId) return;
  // Interrupt should not be delayed too long; otherwise it may stop a different future turn.
  input.queueWsMessage({ type: "interrupt", threadId: input.currentThreadId }, { ttlMs: 5000 });
}
