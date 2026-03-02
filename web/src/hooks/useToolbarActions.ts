import { useCallback, type Dispatch, type SetStateAction } from "react";
import { cycleModelFromToolbarAction, cycleReasoningEffortFromToolbarAction } from "../features/model-toolbar-actions";
import { togglePlanFromToolbarAction } from "../features/plan-actions";
import type {
  CollaborationMode,
  ModelListItem,
  ThreadModelOverride,
  ThreadStartDefaults,
  WebModelDefaults,
} from "../types/app";

export function useToolbarActions(input: {
  modelListLoading: boolean;
  effectiveModelList: ModelListItem[] | null;
  modelList: ModelListItem[] | null;
  loadModels: () => Promise<ModelListItem[] | null>;
  customModels: string[];

  currentThreadId: string | null;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;

  resolveCollaborationMode: (mode: "plan" | "default", fallbackModel: string | undefined) => Promise<CollaborationMode | null>;
  stripReasoningEffortFromCollab: (preset: CollaborationMode) => CollaborationMode;

  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  setThreadModelOverrides: Dispatch<SetStateAction<Record<string, ThreadModelOverride>>>;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  setError: Dispatch<SetStateAction<string | null>>;
}): {
  togglePlanFromToolbar: () => Promise<void>;
  cycleReasoningEffortFromToolbar: () => void;
  cycleModelFromToolbar: () => Promise<void>;
} {
  const {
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
  } = input;

  const togglePlanFromToolbar = useCallback(async (): Promise<void> => {
    await togglePlanFromToolbarAction({
      currentThreadId,
      threadCollaborationOverrides,
      setThreadCollaborationOverrides,
      appendLocalSystemMessage,
      threadModelOverrides,
      webModelDefaults,
      threadStartDefaults,
      effectiveModelList,
      resolveCollaborationMode,
      stripReasoningEffortFromCollab,
      setError: (message) => setError(message),
    });
  }, [
    appendLocalSystemMessage,
    currentThreadId,
    effectiveModelList,
    resolveCollaborationMode,
    setError,
    setThreadCollaborationOverrides,
    stripReasoningEffortFromCollab,
    threadCollaborationOverrides,
    threadModelOverrides,
    threadStartDefaults,
    webModelDefaults,
  ]);

  const cycleReasoningEffortFromToolbar = useCallback((): void => {
    cycleReasoningEffortFromToolbarAction({
      currentThreadId,
      threadCollaborationOverrides,
      threadModelOverrides,
      webModelDefaults,
      threadStartDefaults,
      effectiveModelList,
      setThreadModelOverrides,
      appendLocalSystemMessage,
      setError: (message) => setError(message),
    });
  }, [
    appendLocalSystemMessage,
    currentThreadId,
    effectiveModelList,
    setError,
    setThreadModelOverrides,
    threadCollaborationOverrides,
    threadModelOverrides,
    threadStartDefaults,
    webModelDefaults,
  ]);

  const cycleModelFromToolbar = useCallback(async (): Promise<void> => {
    await cycleModelFromToolbarAction({
      modelListLoading,
      effectiveModelList,
      modelList,
      setError: (message) => setError(message),
      loadModels,
      customModels,
      currentThreadId,
      threadCollaborationOverrides,
      threadModelOverrides,
      webModelDefaults,
      threadStartDefaults,
      setThreadCollaborationOverrides,
      setThreadModelOverrides,
      appendLocalSystemMessage,
    });
  }, [
    appendLocalSystemMessage,
    currentThreadId,
    customModels,
    effectiveModelList,
    loadModels,
    modelList,
    modelListLoading,
    setError,
    setThreadCollaborationOverrides,
    setThreadModelOverrides,
    threadCollaborationOverrides,
    threadModelOverrides,
    threadStartDefaults,
    webModelDefaults,
  ]);

  return { togglePlanFromToolbar, cycleReasoningEffortFromToolbar, cycleModelFromToolbar };
}
