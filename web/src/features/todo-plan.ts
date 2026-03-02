import type { TodoPlanStep } from "../types/app";

/**
 * 浅比较两份计划内容是否一致（用于避免重复 setState）。
 */
export function isSameTodoPlanSteps(a: TodoPlanStep[] | null | undefined, b: TodoPlanStep[] | null | undefined): boolean {
  const left = Array.isArray(a) ? a : [];
  const right = Array.isArray(b) ? b : [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const l = left[i];
    const r = right[i];
    if (!l || !r) return false;
    if (l.status !== r.status) return false;
    if (l.step !== r.step) return false;
  }
  return true;
}

