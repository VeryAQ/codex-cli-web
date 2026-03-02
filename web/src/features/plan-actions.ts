import type {
  CollaborationMode,
  ConnectionStatus,
  ModelListItem,
  PendingRequest,
  ThreadModelOverride,
  ThreadPermissionsOverride,
  ThreadStartDefaults,
  WebModelDefaults,
} from "../types/app";

type CollaborationOverridesMap = Record<string, CollaborationMode>;
type ThreadModelOverridesMap = Record<string, ThreadModelOverride>;
type ThreadPermissionsOverridesMap = Record<string, ThreadPermissionsOverride>;

type SetCollaborationOverrides = (updater: (prev: CollaborationOverridesMap) => CollaborationOverridesMap) => void;

type ExecuteCurrentProposedPlanInput = {
  currentThreadId: string | null;
  currentProposedPlanMessageId: string | null;
  status: ConnectionStatus;
  currentThreadBusy: boolean;
  currentPending: PendingRequest | null;
  threadCollaborationOverrides: CollaborationOverridesMap;
  threadModelOverrides: ThreadModelOverridesMap;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  resolveCollaborationMode: (mode: "plan" | "default", fallbackModel?: string) => Promise<CollaborationMode | null>;
  setError: (message: string) => void;
  setDismissedProposedPlanByThread: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
  setThreadCollaborationOverrides: SetCollaborationOverrides;
  threadPermissionsOverrides: ThreadPermissionsOverridesMap;
  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => void;
};

export async function executeCurrentProposedPlanAction(input: ExecuteCurrentProposedPlanInput): Promise<void> {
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
  } = input;

  const threadId = currentThreadId;
  const messageId = currentProposedPlanMessageId;
  if (!threadId || !messageId) return;
  if (status !== "connected") {
    setError("未连接到后端，暂时无法执行。");
    return;
  }
  if (currentThreadBusy) {
    setError("Codex 正在运行，请稍后再执行。");
    return;
  }
  if (currentPending) {
    setError("当前有待处理的授权/输入，请先处理后再执行。");
    return;
  }

  const planCollab = threadCollaborationOverrides[threadId];
  const modelFromPlan = planCollab ? String(planCollab.settings.model ?? "").trim() : "";
  const modelFallback = String(threadModelOverrides[threadId]?.model ?? webModelDefaults.model ?? threadStartDefaults.model ?? "").trim();
  const effortFallback = String(
    threadModelOverrides[threadId]?.reasoningEffort ?? webModelDefaults.reasoningEffort ?? threadStartDefaults.reasoningEffort ?? "",
  ).trim();
  const model = modelFromPlan || modelFallback;
  const effort = effortFallback;

  // Plan mode persists until a developer message explicitly ends it.
  // To match codex-cli behavior, the execute action must explicitly switch back to Default mode for this turn.
  const defaultCollab =
    (await resolveCollaborationMode("default", model || undefined)) ??
    (model
      ? {
          mode: "default" as const,
          settings: {
            model,
            developer_instructions:
              "# Collaboration Mode: Default\n\nYou are now in Default mode. Any previous instructions for other modes (e.g. Plan mode) are no longer active.\n",
            reasoning_effort: null,
          },
        }
      : null);

  if (!defaultCollab) {
    setError("无法切回默认协作模式（缺少 model 或 collaborationMode 预设未加载）。请先 /model 选一个模型，再重试。");
    return;
  }

  setDismissedProposedPlanByThread((prev) => ({ ...prev, [threadId]: messageId }));
  setThreadCollaborationOverrides((prev) => {
    if (!(threadId in prev)) return prev;
    const next = { ...prev };
    delete next[threadId];
    return next;
  });

  const text = "请开始按上面的计划执行（不要再输出计划；如需确认请先问我）。";
  const msg: Record<string, unknown> = { type: "submit", threadId, text, collaborationMode: defaultCollab };
  if (effort) msg.effort = effort;

  const permissions = threadPermissionsOverrides[threadId] ?? {};
  if (permissions.approvalPolicy) msg.approvalPolicy = permissions.approvalPolicy;
  if (permissions.sandbox) msg.sandbox = permissions.sandbox;

  queueWsMessage(msg);
}

type TogglePlanFromToolbarInput = {
  currentThreadId: string | null;
  threadCollaborationOverrides: CollaborationOverridesMap;
  setThreadCollaborationOverrides: SetCollaborationOverrides;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  threadModelOverrides: ThreadModelOverridesMap;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  effectiveModelList: ModelListItem[] | null;
  resolveCollaborationMode: (mode: "plan" | "default", fallbackModel?: string) => Promise<CollaborationMode | null>;
  stripReasoningEffortFromCollab: (preset: CollaborationMode) => CollaborationMode;
  setError: (message: string) => void;
};

export async function togglePlanFromToolbarAction(input: TogglePlanFromToolbarInput): Promise<void> {
  const {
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
    setError,
  } = input;

  if (currentThreadId) {
    const threadId = currentThreadId;
    const effective = threadCollaborationOverrides[threadId];
    const isPlan = effective?.mode === "plan";

    if (isPlan) {
      setThreadCollaborationOverrides((prev) => {
        if (!(threadId in prev)) return prev;
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      appendLocalSystemMessage(threadId, "已切回默认协作模式。");
      return;
    }

    const fallbackModel =
      String(threadModelOverrides[threadId]?.model ?? "").trim() ||
      String(webModelDefaults.model ?? "").trim() ||
      String(threadStartDefaults.model ?? "").trim() ||
      effectiveModelList?.find((m) => m.isDefault)?.model?.trim() ||
      undefined;
    const preset = await resolveCollaborationMode("plan", fallbackModel);
    if (!preset) {
      appendLocalSystemMessage(threadId, "启用 Plan 失败：collaborationMode 预设未提供 model，且当前未选择 model（请先 /model 选一个）。");
      return;
    }
    setThreadCollaborationOverrides((prev) => ({ ...prev, [threadId]: stripReasoningEffortFromCollab(preset) }));
    appendLocalSystemMessage(threadId, "已切换到 Plan 协作模式（持续生效；用 /default 退出）。");
    return;
  }

  setError("请先打开线程后再切换 Plan 协作模式。");
}
