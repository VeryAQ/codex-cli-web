import type { ChatItem, ChatRole, ChatRender, FileChange } from "./types";
import { redactAttachmentPathsForDisplay } from "./attachmentPathRedaction";
import { enrichChatItemForUi } from "./chatItemEnricher";
import { extractFileChangesFromAny } from "./fileChangeExtractor";

/**
 * 将历史 turn 里的完整 diff 收敛为摘要，避免在聊天记录中携带大 patch 内容。
 */
function toDiffSummaryChanges(changes: FileChange[]): FileChange[] {
  return changes.map((change) => ({
    path: change.path,
    kind: change.kind,
    diff: "",
  }));
}

/**
 * 构造 reasoning summary 的稳定消息 id（与实时 chat_ops / SQLite 历史保持一致）。
 */
function buildReasoningSummaryMessageId(turnId: string, itemId: string, summaryIndex: number): string {
  const normalizedTurnId = String(turnId ?? "").trim();
  const normalizedItemId = String(itemId ?? "").trim();
  const normalizedSummaryIndex = Number.isFinite(summaryIndex) ? Math.max(0, Math.floor(summaryIndex)) : 0;
  return `v2:rs-${normalizedTurnId}:${normalizedItemId}:${normalizedSummaryIndex}`;
}

/**
 * 把 turns/item 中的 id 归一化为稳定字符串：
 * - 支持 string/number；
 * - 其他类型视为缺失，回退到既有的 best-effort id 生成逻辑。
 */
function normalizeStableId(rawId: unknown): string {
  if (typeof rawId === "string") return rawId.trim();
  if (typeof rawId === "number" && Number.isFinite(rawId)) return String(rawId);
  return "";
}

/**
 * 将 thread payload 中的 turns 转换为 ChatItem[]（用于 thread_opened 快照）。
 */
export function projectThreadToChatItems(thread: unknown): ChatItem[] {
  const t = thread as any;
  const turns = Array.isArray(t?.turns) ? (t.turns as any[]) : [];
  const turnsStart = Number.isFinite(t?.turnsStart) ? Math.max(0, Math.floor(Number(t.turnsStart))) : 0;
  const createdAtMs = Number.isFinite(t?.createdAt) ? Number(t.createdAt) * 1000 : Date.now();
  return projectTurnsToChatItems(turns, { createdAtMs, turnsStart });
}

/**
 * 将 thread turns slice 转换为 ChatItem[]（用于翻页加载旧消息）。
 */
export function projectTurnsToChatItems(turns: unknown[], opts: { createdAtMs: number; turnsStart: number }): ChatItem[] {
  const out: ChatItem[] = [];
  const baseTs = Number.isFinite(opts.createdAtMs) ? opts.createdAtMs : Date.now();
  const start = Number.isFinite(opts.turnsStart) ? Math.max(0, Math.floor(opts.turnsStart)) : 0;

  for (let turnIdx = 0; turnIdx < turns.length; turnIdx += 1) {
    const turn = turns[turnIdx] as any;
    const stableTurnId = normalizeStableId(turn?.id);
    const turnId = stableTurnId || `turn-${start + turnIdx}`;
    const items = Array.isArray(turn?.items) ? (turn.items as any[]) : [];
    const turnTsBase = baseTs + (start + turnIdx) * 1000;

    for (let itemIdx = 0; itemIdx < items.length; itemIdx += 1) {
      const item = items[itemIdx];
      const changes = extractFileChangesFromAny(item);
      const role = roleFromTurnItem(item);
      const effectiveRole: ChatRole | null = role ?? (changes.length ? "system" : null);
      if (!effectiveRole) continue;

      if (changes.length) {
        const stableItemId = normalizeStableId((item as any)?.id);
        const itemId = stableItemId || `${role}-${out.length}`;
        const title = "文件变更";
        const summaryChanges = toDiffSummaryChanges(changes);
        out.push(enrichChatItemForUi({
          id: `${turnId}:${itemId}`,
          ts: turnTsBase + itemIdx,
          role: effectiveRole === "assistant" ? "system" : effectiveRole,
          text: title,
          render: "diff",
          diff: { title, changes: summaryChanges },
        }));
        continue;
      }

      // reasoning summary 在 SQLite 历史中会按 summaryIndex 拆分为多条记录；
      // turns 投影也需要使用相同 v2 id，否则前端合并历史时会产生重复卡片。
      if (effectiveRole === "reasoning") {
        const summaryItems = Array.isArray((item as any)?.summary) ? ((item as any).summary as unknown[]) : [];
        const itemId = normalizeStableId((item as any)?.id);
        if (summaryItems.length && itemId) {
          for (let summaryIndex = 0; summaryIndex < summaryItems.length; summaryIndex += 1) {
            const summaryText = String(summaryItems[summaryIndex] ?? "").trim();
            if (!summaryText) continue;
            out.push(enrichChatItemForUi({
              id: buildReasoningSummaryMessageId(turnId, itemId, summaryIndex),
              // turns 的 ts 仅用于排序；这里用极小增量确保每条 summary 在同一 item 内保持稳定顺序。
              ts: turnTsBase + itemIdx + summaryIndex / 1000,
              role: "reasoning",
              text: summaryText,
            }));
          }
          continue;
        }
      }

      const text = extractTurnItemText(item);
      if (!text) continue;
      const displayText = effectiveRole === "user" ? redactAttachmentPathsForDisplay(text) : text;

      const stableItemId = normalizeStableId(item?.id);
      const itemId = stableItemId || `${role}-${out.length}`;
      const render: ChatRender | undefined = typeof (item as any)?.command === "string" ? "terminal" : undefined;
      const itemType = typeof (item as any)?.type === "string" ? String((item as any).type).toLowerCase() : "";
      const id = itemType.includes("plan") ? `v2:plan-${turnId}:${itemId}` : `${turnId}:${itemId}`;
      out.push(enrichChatItemForUi({
        id,
        ts: turnTsBase + itemIdx,
        role: effectiveRole,
        text: displayText,
        render,
        deliveryStatus: effectiveRole === "user" ? "sent" : undefined,
      }));
    }
  }

  return out;
}

/**
 * 从 turn item 推导其角色（兼容 `role` 字段与 `type` 字段）。
 */
function roleFromTurnItem(item: unknown): ChatRole | null {
  const it = item as any;

  const role = typeof it?.role === "string" ? it.role.toLowerCase() : "";
  if (role === "user" || role === "assistant" || role === "system" || role === "reasoning") return role;

  const t = it?.type;
  if (typeof t !== "string") return null;
  const normalized = t.toLowerCase();

  if (normalized.includes("user")) return "user";
  if (normalized.includes("system")) return "system";
  if (normalized.includes("reasoning")) return "reasoning";
  if (normalized.includes("assistant") || normalized.includes("agent")) return "assistant";
  if (normalized.includes("plan")) return "assistant";

  return null;
}

type StructuredPlanStepStatus = "pending" | "in_progress" | "completed";

type StructuredPlanStep = {
  status: StructuredPlanStepStatus;
  step: string;
};

/**
 * 将历史 plan step 的状态值归一化为 Web 侧统一状态。
 */
function normalizeStructuredPlanStepStatus(rawStatus: unknown): StructuredPlanStepStatus | null {
  if (typeof rawStatus !== "string") return null;
  const normalized = rawStatus
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!normalized) return null;
  if (normalized === "pending") return "pending";
  if (normalized === "completed" || normalized === "done") return "completed";
  if (normalized === "in_progress" || normalized === "inprogress" || normalized === "doing") return "in_progress";
  return null;
}

/**
 * 从结构化 step 对象中抽取可展示的文本。
 */
function extractStructuredPlanStepText(rawStep: unknown): string {
  if (typeof rawStep === "string") return rawStep.trim();
  if (!rawStep || typeof rawStep !== "object") return "";
  const step = rawStep as Record<string, unknown>;
  const candidates = [step.step, step.text, step.title, step.description, step.name, step.task, step.label];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const normalizedText = candidate.trim();
    if (normalizedText) return normalizedText;
  }
  return "";
}

/**
 * 从结构化 plan item 中提取步骤数组（兼容 plan/steps/items 字段）。
 */
function extractStructuredPlanSteps(item: Record<string, unknown>): StructuredPlanStep[] {
  const stepSources = [item.plan, item.steps, item.items];
  const parsedSteps: StructuredPlanStep[] = [];

  for (const rawSource of stepSources) {
    if (!Array.isArray(rawSource)) continue;
    for (const rawStep of rawSource) {
      const stepText = extractStructuredPlanStepText(rawStep);
      if (!stepText) continue;

      const stepRecord = rawStep && typeof rawStep === "object" ? (rawStep as Record<string, unknown>) : {};
      const statusFromStatusField = normalizeStructuredPlanStepStatus(stepRecord.status);
      const statusFromStateField = normalizeStructuredPlanStepStatus(stepRecord.state);
      const completedFlag = typeof stepRecord.completed === "boolean" ? stepRecord.completed : null;
      const inProgressFlag = typeof stepRecord.inProgress === "boolean" ? stepRecord.inProgress : null;
      const inProgressSnakeFlag = typeof stepRecord.in_progress === "boolean" ? stepRecord.in_progress : null;

      const status =
        statusFromStatusField ??
        statusFromStateField ??
        (inProgressFlag || inProgressSnakeFlag ? "in_progress" : null) ??
        (completedFlag === null ? null : completedFlag ? "completed" : "pending") ??
        "pending";
      parsedSteps.push({ status, step: stepText });
    }
    if (parsedSteps.length) return parsedSteps;
  }

  return parsedSteps;
}

/**
 * 当历史 plan item 缺少 `text` 时，将结构化字段拼成可复用的文本计划。
 */
function extractStructuredPlanText(item: Record<string, unknown>): string {
  const explanationFromField = typeof item.explanation === "string" ? item.explanation.trim() : "";
  const summaryFromArray = Array.isArray(item.summary)
    ? item.summary.map((value) => String(value ?? "").trim()).filter(Boolean).join("\n")
    : "";
  const explanation = explanationFromField || summaryFromArray;
  const steps = extractStructuredPlanSteps(item);
  if (!steps.length) return explanation;

  const stepLines = steps.map((step) => `- (${step.status}) ${step.step}`);
  if (!explanation) return stepLines.join("\n");
  return `${explanation}\n${stepLines.join("\n")}`.trim();
}

/**
 * 从 turn item 中抽取可展示的 text（兼容多种字段与结构化 plan）。
 */
function extractTurnItemText(item: unknown): string {
  const it = item as any;
  const itemType = typeof it?.type === "string" ? String(it.type).toLowerCase() : "";

  if (typeof it?.text === "string") return it.text;
  if (typeof it?.message === "string") return it.message;

  if (itemType.includes("plan")) {
    const structuredPlanText = extractStructuredPlanText(it as Record<string, unknown>);
    if (structuredPlanText) return structuredPlanText;
  }

  if (Array.isArray(it?.summary) && it.summary.length) {
    return it.summary.map(String).filter(Boolean).join("\n").trim();
  }

  if (typeof it?.command === "string") {
    const aggregated = typeof it?.aggregatedOutput === "string" ? it.aggregatedOutput : "";
    const exit = typeof it?.exitCode === "number" ? `exitCode=${it.exitCode}` : "";
    const header = `command: ${it.command}${exit ? ` (${exit})` : ""}`;
    if (aggregated && aggregated.trim()) return `${header}\n\n${aggregated}`.trim();
    return header;
  }

  const content = Array.isArray(it?.content)
    ? (it.content as unknown[])
    : Array.isArray(it?.contentItems)
      ? (it.contentItems as unknown[])
      : null;
  if (content) {
    const parts = content
      .map((p) => extractTextPart(p))
      .filter((s): s is string => Boolean(s && s.trim()));
    return parts.join("\n").trim();
  }

  return "";
}

/**
 * 从 content item 中提取文本字段。
 */
function extractTextPart(part: unknown): string | null {
  const p = part as any;
  if (!p) return null;

  if (typeof p === "string") return p;
  if (typeof p?.text === "string") return p.text;
  if (typeof p?.value === "string") return p.value;

  return null;
}
