import { useCallback, type MutableRefObject } from "react";
import { newClientMessageId } from "../features/common-utils";
import type { ChatItem, CollaborationMode } from "../types/app";

export function useAppUiActions(input: {
  isNarrow: boolean;
  setSidebarCollapsed: (next: boolean | ((prev: boolean) => boolean)) => void;
  setSidebarDrawerOpen: (next: boolean | ((prev: boolean) => boolean)) => void;

  currentThreadId: string | null;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  setShowModel: (value: boolean) => void;
  setShowCollabModel: (value: boolean) => void;
  loadModels: () => Promise<unknown>;

  setComposerText: (next: string | ((prev: string) => string)) => void;
  composerTextareaRef: MutableRefObject<HTMLTextAreaElement | null>;

  setChatByThread: (updater: (prev: Record<string, ChatItem[]>) => Record<string, ChatItem[]>) => void;
  setCustomModels: (updater: (prev: string[]) => string[]) => void;
}): {
  toggleSidebar: () => void;
  closeSidebar: () => void;
  openModelSettings: () => void;
  insertSkillIntoComposer: (skillName: string) => void;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  addCustomModel: (modelId: string) => boolean;
  removeCustomModel: (modelId: string) => void;
} {
  const toggleSidebar = useCallback(() => {
    if (input.isNarrow) {
      input.setSidebarDrawerOpen((v) => !v);
      return;
    }
    input.setSidebarCollapsed((v) => !v);
  }, [input.isNarrow, input.setSidebarCollapsed, input.setSidebarDrawerOpen]);

  const closeSidebar = useCallback(() => {
    if (input.isNarrow) {
      input.setSidebarDrawerOpen(false);
      return;
    }
    input.setSidebarCollapsed(true);
  }, [input.isNarrow, input.setSidebarCollapsed, input.setSidebarDrawerOpen]);

  const openModelSettings = useCallback(() => {
    const collab = input.currentThreadId ? input.threadCollaborationOverrides[input.currentThreadId] : undefined;
    if (collab) {
      input.setShowModel(false);
      input.setShowCollabModel(true);
    } else {
      input.setShowCollabModel(false);
      input.setShowModel(true);
    }
    void input.loadModels();
  }, [input.currentThreadId, input.loadModels, input.setShowCollabModel, input.setShowModel, input.threadCollaborationOverrides]);

  const insertSkillIntoComposer = useCallback(
    (skillName: string) => {
      input.setComposerText((prev) => {
        const trimmedLeft = prev.replace(/^\s+/, "");
        const remainder = trimmedLeft.startsWith("$") ? trimmedLeft.replace(/^\$\S+\s*/, "") : prev;
        const rem = remainder.trimStart();
        return `$${skillName}${rem ? ` ${rem}` : " "}`;
      });
      requestAnimationFrame(() => input.composerTextareaRef.current?.focus());
    },
    [input.composerTextareaRef, input.setComposerText],
  );

  const appendLocalSystemMessage = useCallback(
    (threadId: string, text: string) => {
      const ts = Date.now();
      const id = `local-${newClientMessageId()}`;
      input.setChatByThread((prev) => {
        const existing = prev[threadId] ?? [];
        return {
          ...prev,
          [threadId]: [...existing, { id, ts, role: "system", text }],
        };
      });
    },
    [input.setChatByThread],
  );

  const addCustomModel = useCallback(
    (modelId: string): boolean => {
      const id = modelId.trim();
      if (!id) return false;
      input.setCustomModels((prev) => (prev.includes(id) ? prev : [...prev, id]));
      return true;
    },
    [input.setCustomModels],
  );

  const removeCustomModel = useCallback(
    (modelId: string): void => {
      const id = modelId.trim();
      if (!id) return;
      input.setCustomModels((prev) => prev.filter((m) => m !== id));
    },
    [input.setCustomModels],
  );

  return {
    toggleSidebar,
    closeSidebar,
    openModelSettings,
    insertSkillIntoComposer,
    appendLocalSystemMessage,
    addCustomModel,
    removeCustomModel,
  };
}
