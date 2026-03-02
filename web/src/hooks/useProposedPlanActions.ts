import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { executeCurrentProposedPlanAction } from "../features/plan-actions";
import type {
  CollaborationMode,
  ConnectionStatus,
  PendingRequest,
  ThreadModelOverride,
  ThreadPermissionsOverride,
  ThreadStartDefaults,
  WebModelDefaults,
} from "../types/app";

export function useProposedPlanActions(input: {
  currentThreadId: string | null;
  currentProposedPlanMessageId: string | null;
  status: ConnectionStatus;
  currentThreadBusy: boolean;
  currentPending: PendingRequest | null;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  resolveCollaborationMode: (mode: "plan" | "default", fallbackModel: string | undefined) => Promise<CollaborationMode | null>;
  setError: Dispatch<SetStateAction<string | null>>;
  setDismissedProposedPlanByThread: Dispatch<SetStateAction<Record<string, string>>>;
  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => void;
  composerTextareaRef: MutableRefObject<HTMLTextAreaElement | null>;
}): {
  dismissCurrentProposedPlan: () => void;
  executeCurrentProposedPlan: () => void;
} {
  const {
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
  } = input;

  const dismissCurrentProposedPlan = useCallback(() => {
    const threadId = currentThreadId;
    const messageId = currentProposedPlanMessageId;
    if (!threadId || !messageId) return;
    setDismissedProposedPlanByThread((prev) => ({ ...prev, [threadId]: messageId }));
    requestAnimationFrame(() => composerTextareaRef.current?.focus());
  }, [composerTextareaRef, currentProposedPlanMessageId, currentThreadId, setDismissedProposedPlanByThread]);

  const executeCurrentProposedPlan = useCallback(() => {
    void (async () => {
      await executeCurrentProposedPlanAction({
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
        setError: (message) => setError(message),
        setDismissedProposedPlanByThread,
        setThreadCollaborationOverrides,
        threadPermissionsOverrides,
        queueWsMessage,
      });
    })();
  }, [
    currentPending,
    currentProposedPlanMessageId,
    currentThreadBusy,
    currentThreadId,
    queueWsMessage,
    resolveCollaborationMode,
    setDismissedProposedPlanByThread,
    setError,
    setThreadCollaborationOverrides,
    status,
    threadCollaborationOverrides,
    threadModelOverrides,
    threadPermissionsOverrides,
    threadStartDefaults,
    webModelDefaults,
  ]);

  return { dismissCurrentProposedPlan, executeCurrentProposedPlan };
}
