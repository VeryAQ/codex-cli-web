import { useMemo } from "react";
import type { SkillItem, SkillsByCwd, ThreadSummary } from "../types/app";

export function useSkillsForPicker(input: {
  skillsList: SkillsByCwd[] | null;
  currentThreadId: string | null;
  threads: ThreadSummary[];
}): SkillItem[] {
  return useMemo(() => {
    const groups = input.skillsList ?? [];
    if (!groups.length) return [] as SkillItem[];
    const activeCwd = input.currentThreadId ? input.threads.find((t) => t.id === input.currentThreadId)?.cwd : null;
    const group = activeCwd ? groups.find((g) => g.cwd === activeCwd) ?? groups[0] : groups[0];
    const skills = Array.isArray(group?.skills) ? group.skills : [];
    return skills.filter((s) => s && typeof s.name === "string" && s.enabled);
  }, [input.currentThreadId, input.skillsList, input.threads]);
}

