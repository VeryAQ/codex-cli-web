import { useCallback, type Dispatch, type SetStateAction } from "react";
import { stopComposerAction, submitComposerTextAction } from "../features/composer-actions";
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

export function useComposerHandlers(input: {
  currentThreadBusy: boolean;
  currentThreadId: string | null;
  pendingAttachments: PendingAttachment[];
  clearPendingAttachments: () => void;
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => string;
  appendOptimisticUserMessage: (payload: { threadId: string; text: string; clientMessageId: string; ts: number }) => void;
  openThread: (threadId?: string) => void;
  openModelSettings: () => void;
  setError: Dispatch<SetStateAction<string | null>>;
  setShowPermissions: Dispatch<SetStateAction<boolean>>;
  setShowExperimental: Dispatch<SetStateAction<boolean>>;
  loadExperimental: () => Promise<void>;
  setShowSkills: Dispatch<SetStateAction<boolean>>;
  loadSkills: () => Promise<void>;
  canManageMcp: boolean;
  setShowMcpManager: Dispatch<SetStateAction<boolean>>;
  setShowResume: Dispatch<SetStateAction<boolean>>;
  setShowWorkspace: Dispatch<SetStateAction<boolean>>;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  effectiveModelList: ModelListItem[] | null;
  resolveCollaborationMode: (mode: CollaborationModeKind, fallbackModel: string | undefined) => Promise<CollaborationMode | null>;
  stripReasoningEffortFromCollab: (preset: CollaborationMode) => CollaborationMode;
  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  setThreadNameOverrides: Dispatch<SetStateAction<Record<string, string>>>;
  refreshThreads: () => void;
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
}): { submit: (text: string) => void; stop: () => void } {
  const submit = useCallback(
    (text: string) => {
      submitComposerTextAction({
        text,
        currentThreadBusy: input.currentThreadBusy,
        currentThreadId: input.currentThreadId,
        pendingAttachments: input.pendingAttachments,
        clearPendingAttachments: input.clearPendingAttachments,
        queueWsMessage: input.queueWsMessage,
        appendOptimisticUserMessage: input.appendOptimisticUserMessage,
        openThread: input.openThread,
        setError: (message) => input.setError(message),
        openModelSettings: input.openModelSettings,
        setShowPermissions: (value) => input.setShowPermissions(value),
        setShowExperimental: (value) => input.setShowExperimental(value),
        loadExperimental: input.loadExperimental,
        setShowSkills: (value) => input.setShowSkills(value),
        loadSkills: input.loadSkills,
        canManageMcp: input.canManageMcp,
        setShowMcpManager: (value) => input.setShowMcpManager(value),
        setShowResume: (value) => input.setShowResume(value),
        setShowWorkspace: (value) => input.setShowWorkspace(value),
        appendLocalSystemMessage: input.appendLocalSystemMessage,
        threadModelOverrides: input.threadModelOverrides,
        webModelDefaults: input.webModelDefaults,
        threadStartDefaults: input.threadStartDefaults,
        effectiveModelList: input.effectiveModelList,
        resolveCollaborationMode: input.resolveCollaborationMode,
        stripReasoningEffortFromCollab: input.stripReasoningEffortFromCollab,
        setThreadCollaborationOverrides: (updater) => input.setThreadCollaborationOverrides(updater),
        setThreadNameOverrides: (updater) => input.setThreadNameOverrides(updater),
        refreshThreads: input.refreshThreads,
        threadPermissionsOverrides: input.threadPermissionsOverrides,
        threadCollaborationOverrides: input.threadCollaborationOverrides,
      });
    },
    [input],
  );

  const stop = useCallback(() => {
    stopComposerAction({ currentThreadId: input.currentThreadId, queueWsMessage: input.queueWsMessage });
  }, [input.currentThreadId, input.queueWsMessage]);

  return { submit, stop };
}
