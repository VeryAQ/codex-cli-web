import { mergeModelLists } from "./app-settings";
import type { CollaborationMode, ModelListItem, ThreadModelOverride, ThreadStartDefaults, WebModelDefaults } from "../types/app";

type CollaborationOverridesMap = Record<string, CollaborationMode>;
type ThreadModelOverridesMap = Record<string, ThreadModelOverride>;

type CycleReasoningEffortInput = {
  currentThreadId: string | null;
  threadCollaborationOverrides: CollaborationOverridesMap;
  threadModelOverrides: ThreadModelOverridesMap;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  effectiveModelList: ModelListItem[] | null;
  setThreadModelOverrides: (updater: (prev: ThreadModelOverridesMap) => ThreadModelOverridesMap) => void;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  setError: (message: string) => void;
};

export function cycleReasoningEffortFromToolbarAction(input: CycleReasoningEffortInput): void {
  const {
    currentThreadId,
    threadCollaborationOverrides,
    threadModelOverrides,
    webModelDefaults,
    threadStartDefaults,
    effectiveModelList,
    setThreadModelOverrides,
    appendLocalSystemMessage,
    setError,
  } = input;

  const defaultEfforts = ["low", "medium", "high", "xhigh"];
  const getEffortOptions = (modelId: string | undefined): string[] => {
    const id = String(modelId ?? "").trim();
    if (!id || !effectiveModelList?.length) return defaultEfforts;
    const m = effectiveModelList.find((x) => x.model === id || x.id === id);
    const supported = (m?.supportedReasoningEfforts ?? []).map((o) => o.reasoningEffort).filter(Boolean);
    return supported.length ? supported : defaultEfforts;
  };
  const computeNextEffort = (current: string, modelId: string | undefined): string => {
    const opts = getEffortOptions(modelId);
    const cur = current.trim();
    const idx = opts.indexOf(cur);
    if (idx < 0) return opts[1] ?? opts[0] ?? "medium";
    return opts[(idx + 1) % opts.length] ?? cur;
  };

  if (currentThreadId) {
    const threadId = currentThreadId;
    const collab = threadCollaborationOverrides[threadId];
    const modelId = collab
      ? (String(collab.settings.model ?? "").trim() || undefined)
      : (String(threadModelOverrides[threadId]?.model ?? webModelDefaults.model ?? threadStartDefaults.model ?? "").trim() || undefined);
    const currentEffort = String(
      threadModelOverrides[threadId]?.reasoningEffort ?? webModelDefaults.reasoningEffort ?? threadStartDefaults.reasoningEffort ?? "",
    );
    const nextEffort = computeNextEffort(currentEffort, modelId);
    setThreadModelOverrides((prev) => ({ ...prev, [threadId]: { ...(prev[threadId] ?? {}), reasoningEffort: nextEffort } }));
    appendLocalSystemMessage(threadId, `推理强度已设为 ${nextEffort}。`);
    return;
  }

  setError("请先打开线程后再切换推理强度。");
}

type CycleModelInput = {
  modelListLoading: boolean;
  effectiveModelList: ModelListItem[] | null;
  modelList: ModelListItem[] | null;
  setError: (message: string) => void;
  loadModels: () => Promise<ModelListItem[] | null>;
  customModels: string[];
  currentThreadId: string | null;
  threadCollaborationOverrides: CollaborationOverridesMap;
  threadModelOverrides: ThreadModelOverridesMap;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  setThreadCollaborationOverrides: (updater: (prev: CollaborationOverridesMap) => CollaborationOverridesMap) => void;
  setThreadModelOverrides: (updater: (prev: ThreadModelOverridesMap) => ThreadModelOverridesMap) => void;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
};

export async function cycleModelFromToolbarAction(input: CycleModelInput): Promise<void> {
  const {
    modelListLoading,
    effectiveModelList,
    modelList,
    setError,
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
  } = input;

  if (modelListLoading) return;

  let modelsForCycle = effectiveModelList;
  if (!modelList) {
    setError("模型列表未加载，正在加载…（也可输入 /model 手动选择）");
    const loaded = await loadModels();
    modelsForCycle = mergeModelLists(loaded, customModels);
  }

  if (!modelsForCycle || !modelsForCycle.length) {
    setError("没有可切换的模型（也可输入 /model 手动设置）");
    return;
  }

  const rawIds = modelsForCycle.map((m) => String(m.model || m.id || "").trim()).filter(Boolean);
  const ids: string[] = [];
  for (const id of rawIds) {
    if (!ids.includes(id)) ids.push(id);
  }
  if (!ids.length) {
    setError("没有可切换的模型（也可输入 /model 手动设置）");
    return;
  }

  const findModel = (id: string): ModelListItem | null => modelsForCycle.find((m) => (m.model || m.id) === id) ?? null;
  const normalizeEffortForModel = (effort: string | null | undefined, modelId: string): string | null => {
    const e = String(effort ?? "").trim();
    if (!e) return null;
    const m = findModel(modelId);
    const supported = (m?.supportedReasoningEfforts ?? []).map((o) => o.reasoningEffort).filter(Boolean);
    if (!supported.length) return e;
    if (supported.includes(e)) return e;
    const d = String(m?.defaultReasoningEffort ?? "").trim();
    if (d && supported.includes(d)) return d;
    return supported[0] ?? null;
  };

  const pickNext = (current: string | undefined): string => {
    const cur = String(current ?? "").trim();
    const idx = ids.indexOf(cur);
    if (idx < 0) return ids[0]!;
    return ids[(idx + 1) % ids.length] ?? ids[0]!;
  };

  if (currentThreadId) {
    const threadId = currentThreadId;
    const collab = threadCollaborationOverrides[threadId];
    if (collab) {
      const nextModel = pickNext(collab.settings.model);
      const nextEffort = normalizeEffortForModel(
        threadModelOverrides[threadId]?.reasoningEffort ?? webModelDefaults.reasoningEffort ?? threadStartDefaults.reasoningEffort ?? null,
        nextModel,
      );
      const next: CollaborationMode = {
        ...collab,
        settings: { ...collab.settings, model: nextModel, reasoning_effort: null },
      };
      setThreadCollaborationOverrides((prev) => ({ ...prev, [threadId]: next }));
      setThreadModelOverrides((prev) => ({
        ...prev,
        [threadId]: { ...(prev[threadId] ?? {}), reasoningEffort: nextEffort ?? undefined },
      }));
      appendLocalSystemMessage(threadId, `模型已切换为 ${findModel(nextModel)?.displayName || nextModel}（协作模式）。`);
      return;
    }

    const ov = threadModelOverrides[threadId] ?? {};
    const current = String(ov.model ?? webModelDefaults.model ?? threadStartDefaults.model ?? "").trim() || undefined;
    const nextModel = pickNext(current);
    const nextEffort = normalizeEffortForModel(ov.reasoningEffort ?? webModelDefaults.reasoningEffort ?? threadStartDefaults.reasoningEffort ?? null, nextModel);
    setThreadModelOverrides((prev) => ({
      ...prev,
      [threadId]: { ...(prev[threadId] ?? {}), model: nextModel, reasoningEffort: nextEffort ?? undefined },
    }));
    appendLocalSystemMessage(threadId, `模型已切换为 ${findModel(nextModel)?.displayName || nextModel}。`);
    return;
  }

  setError("请先打开线程后再切换模型。");
}
