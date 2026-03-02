import { useMemo, useState } from "react";
import { useI18n } from "../../i18n/context";
import type { TranslateFn } from "../../i18n/types";
import type { TodoPlanState, TodoPlanStepStatus } from "../../types/app";

type TodoPlanPanelProps = {
  threadId: string | null;
  plan: TodoPlanState | null;
  variant: "inline" | "modal";
};

type InlineTodoStepGroups = {
  runningSteps: TodoPlanState["plan"];
  otherSteps: TodoPlanState["plan"];
};

/**
 * 将内部 status 映射为展示文案与样式名。
 */
function todoStatusUi(status: TodoPlanStepStatus, t: TranslateFn): { label: string; className: string } {
  if (status === "completed") return { label: t("todo.status.completed"), className: "completed" };
  if (status === "in_progress") return { label: t("todo.status.inProgress"), className: "in_progress" };
  return { label: t("todo.status.pending"), className: "pending" };
}

/**
 * 将内联 TODO 步骤分组：进行中与其它（待办/完成）。
 * 内联默认只展示进行中项，其它项通过折叠展开。
 */
function groupInlineTodoSteps(steps: TodoPlanState["plan"]): InlineTodoStepGroups {
  const runningSteps: TodoPlanState["plan"] = [];
  const otherSteps: TodoPlanState["plan"] = [];
  for (const step of steps) {
    if (step.status === "in_progress") runningSteps.push(step);
    else otherSteps.push(step);
  }
  return { runningSteps, otherSteps };
}

/**
 * TODO 列表主内容面板，可用于内联场景和弹窗场景。
 */
export function TodoPlanPanel(props: TodoPlanPanelProps) {
  const { t } = useI18n();
  const isInlineVariant = props.variant === "inline";
  const steps = props.plan?.plan ?? [];
  const explanation = props.plan?.explanation ?? null;
  const updatedAtMs = props.plan?.updatedAtMs ?? null;
  // 内联面板折叠状态：默认只显示进行中项，其它项折叠。
  const [inlineExpanded, setInlineExpanded] = useState(false);

  const summaryTextForModal = useMemo(() => {
    if (!steps.length) return t("todo.summary.none");
    let completedCount = 0;
    let inProgressCount = 0;
    for (const step of steps) {
      if (step.status === "completed") completedCount += 1;
      else if (step.status === "in_progress") inProgressCount += 1;
    }
    const remaining = Math.max(0, steps.length - completedCount);
    const inProgressSuffix = inProgressCount ? t("todo.summary.inProgressSuffix", { inProgress: inProgressCount }) : "";
    return t("todo.summary.totalRemaining", { total: steps.length, remaining, inProgressSuffix });
  }, [steps, t]);

  const metaLine = useMemo(() => {
    const thread = typeof props.threadId === "string" ? props.threadId.trim() : "";
    const updatedAt = typeof updatedAtMs === "number" ? new Date(updatedAtMs).toLocaleString() : "";
    if (!thread && !updatedAt) return "";
    if (thread && updatedAt) return t("todo.meta.threadUpdated", { thread, updatedAt });
    return thread ? t("todo.meta.thread", { thread }) : t("todo.meta.updated", { updatedAt });
  }, [props.threadId, t, updatedAtMs]);

  const inlineGroups = useMemo(() => groupInlineTodoSteps(steps), [steps]);
  const inlineHasOtherSteps = inlineGroups.otherSteps.length > 0;
  const inlineVisibleSteps = useMemo(() => {
    if (!isInlineVariant) return steps;
    if (!inlineExpanded) return inlineGroups.runningSteps;
    return [...inlineGroups.runningSteps, ...inlineGroups.otherSteps];
  }, [inlineExpanded, inlineGroups, isInlineVariant, steps]);

  const summaryTextForInline = useMemo(() => {
    // 内联面板不展示计数类描述，避免出现“共 X 步 / 还有 X 项”等数字信息。
    if (!steps.length) return t("todo.summary.none");
    if (inlineGroups.runningSteps.length) return t("todo.summary.inline.inProgress");
    return t("todo.summary.inline.noneInProgress");
  }, [inlineGroups.runningSteps.length, steps.length, t]);

  const rootClassName = isInlineVariant ? "todoPanel todoPanel-inline" : "todoPanel todoPanel-modal";

  return (
    <section className={rootClassName} aria-label="todo plan panel">
      <div className="todoBody">
        {isInlineVariant ? (
          <div className="todoInlineHeader">
            <div className="todoPanelTitle">{t("todo.title")}</div>
            {inlineHasOtherSteps ? (
              <button
                type="button"
                className="todoInlineToggle"
                onClick={() => setInlineExpanded((prev) => !prev)}
                aria-expanded={inlineExpanded}
              >
                {inlineExpanded ? t("todo.inline.collapse") : t("todo.inline.expandOthers")}
              </button>
            ) : null}
          </div>
        ) : null}
        {!isInlineVariant && metaLine ? <div className="todoMeta">{metaLine}</div> : null}
        {!isInlineVariant && explanation ? <div className="todoExplanation">{explanation}</div> : null}
        <div className="todoSummary">{isInlineVariant ? summaryTextForInline : summaryTextForModal}</div>

        {inlineVisibleSteps.length ? (
          <ul className="todoList">
            {inlineVisibleSteps.map((step, index) => {
              const ui = todoStatusUi(step.status, t);
              return (
                <li className={`todoStep todoStep-${ui.className}`} key={`${index}:${step.step}`}>
                  <span className={`todoStatusPill todoStatusPill-${ui.className}`}>{ui.label}</span>
                  <span className="todoStepText">{step.step}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
