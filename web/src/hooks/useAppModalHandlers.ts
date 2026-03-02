import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { CollaborationMode, ThreadModelOverride, ThreadPermissionsOverride, WebModelDefaults } from "../types/app";

export function useAppModalHandlers(input: {
  openThread: (threadId?: string) => void;
  insertSkillIntoComposer: (skillName: string) => void;

  setShowChanges: Dispatch<SetStateAction<boolean>>;
  setShowModel: Dispatch<SetStateAction<boolean>>;
  setShowCollabModel: Dispatch<SetStateAction<boolean>>;
  setShowPermissions: Dispatch<SetStateAction<boolean>>;
  setShowExperimental: Dispatch<SetStateAction<boolean>>;
  setShowSkills: Dispatch<SetStateAction<boolean>>;
  setShowResume: Dispatch<SetStateAction<boolean>>;

  setThreadModelOverrides: Dispatch<SetStateAction<Record<string, ThreadModelOverride>>>;
  setThreadCollaborationOverrides: Dispatch<SetStateAction<Record<string, CollaborationMode>>>;
  setThreadPermissionsOverrides: Dispatch<SetStateAction<Record<string, ThreadPermissionsOverride>>>;
  setWebModelDefaults: Dispatch<SetStateAction<WebModelDefaults>>;
}): {
  onCloseChanges: () => void;
  onSetThreadModelOverride: (threadId: string, next: ThreadModelOverride) => void;
  onClearThreadModelOverride: (threadId: string) => void;
  onSetWebDefaults: (next: WebModelDefaults) => void;
  onClearWebDefaults: () => void;
  onCloseModel: () => void;
  onSetThreadCollaborationOverride: (threadId: string, next: CollaborationMode) => void;
  onClearThreadCollaborationOverride: (threadId: string) => void;
  onCloseCollabModel: () => void;
  onSetThreadPermissionsOverride: (threadId: string, next: ThreadPermissionsOverride) => void;
  onClearThreadPermissionsOverride: (threadId: string) => void;
  onNewThread: () => void;
  onClosePermissions: () => void;
  onCloseExperimental: () => void;
  onInsertSkill: (name: string) => void;
  onCloseSkills: () => void;
  onOpenResume: (id: string) => void;
  onCloseResume: () => void;
} {
  const {
    openThread,
    insertSkillIntoComposer,
    setShowChanges,
    setShowModel,
    setShowCollabModel,
    setShowPermissions,
    setShowExperimental,
    setShowSkills,
    setShowResume,
    setThreadModelOverrides,
    setThreadCollaborationOverrides,
    setThreadPermissionsOverrides,
    setWebModelDefaults,
  } = input;

  const onCloseChanges = useCallback(() => setShowChanges(false), [setShowChanges]);

  const onSetThreadModelOverride = useCallback(
    (tid: string, next: ThreadModelOverride) => {
      setThreadModelOverrides((prev) => ({
        ...prev,
        [tid]: { ...(prev[tid] ?? {}), ...next },
      }));
    },
    [setThreadModelOverrides],
  );

  const onClearThreadModelOverride = useCallback(
    (tid: string) => {
      setThreadModelOverrides((prev) => {
        if (!(tid in prev)) return prev;
        const next = { ...prev };
        delete next[tid];
        return next;
      });
    },
    [setThreadModelOverrides],
  );

  const onSetWebDefaults = useCallback((next: WebModelDefaults) => setWebModelDefaults(next), [setWebModelDefaults]);
  const onClearWebDefaults = useCallback(() => setWebModelDefaults({}), [setWebModelDefaults]);
  const onCloseModel = useCallback(() => setShowModel(false), [setShowModel]);

  const onSetThreadCollaborationOverride = useCallback(
    (tid: string, next: CollaborationMode) => setThreadCollaborationOverrides((prev) => ({ ...prev, [tid]: next })),
    [setThreadCollaborationOverrides],
  );

  const onClearThreadCollaborationOverride = useCallback(
    (tid: string) => {
      setThreadCollaborationOverrides((prev) => {
        if (!(tid in prev)) return prev;
        const next = { ...prev };
        delete next[tid];
        return next;
      });
    },
    [setThreadCollaborationOverrides],
  );

  const onCloseCollabModel = useCallback(() => setShowCollabModel(false), [setShowCollabModel]);

  const onSetThreadPermissionsOverride = useCallback(
    (tid: string, next: ThreadPermissionsOverride) => {
      setThreadPermissionsOverrides((prev) => ({
        ...prev,
        [tid]: { ...(prev[tid] ?? {}), ...next },
      }));
    },
    [setThreadPermissionsOverrides],
  );

  const onClearThreadPermissionsOverride = useCallback(
    (tid: string) => {
      setThreadPermissionsOverrides((prev) => {
        if (!(tid in prev)) return prev;
        const next = { ...prev };
        delete next[tid];
        return next;
      });
    },
    [setThreadPermissionsOverrides],
  );

  const onNewThread = useCallback(() => openThread(), [openThread]);
  const onClosePermissions = useCallback(() => setShowPermissions(false), [setShowPermissions]);
  const onCloseExperimental = useCallback(() => setShowExperimental(false), [setShowExperimental]);

  const onInsertSkill = useCallback(
    (name: string) => {
      insertSkillIntoComposer(name);
      setShowSkills(false);
    },
    [insertSkillIntoComposer, setShowSkills],
  );
  const onCloseSkills = useCallback(() => setShowSkills(false), [setShowSkills]);

  const onOpenResume = useCallback(
    (id: string) => {
      openThread(id);
      setShowResume(false);
    },
    [openThread, setShowResume],
  );

  const onCloseResume = useCallback(() => setShowResume(false), [setShowResume]);

  return {
    onCloseChanges,
    onSetThreadModelOverride,
    onClearThreadModelOverride,
    onSetWebDefaults,
    onClearWebDefaults,
    onCloseModel,
    onSetThreadCollaborationOverride,
    onClearThreadCollaborationOverride,
    onCloseCollabModel,
    onSetThreadPermissionsOverride,
    onClearThreadPermissionsOverride,
    onNewThread,
    onClosePermissions,
    onCloseExperimental,
    onInsertSkill,
    onCloseSkills,
    onOpenResume,
    onCloseResume,
  };
}
