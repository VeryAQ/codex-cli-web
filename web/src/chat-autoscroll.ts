export type ContentResizeAutoScrollState = {
  currentShouldAutoScroll: boolean;
  atBottom: boolean;
  isProgrammaticScroll: boolean;
};

export type ProgrammaticScrollTarget = "top" | "bottom" | null;

export type ProgrammaticScrollOnScrollState = {
  isProgrammaticScroll: boolean;
  programmaticTarget: ProgrammaticScrollTarget;
  currentShouldAutoScroll: boolean;
  atBottom: boolean;
  scrollTop: number;
  topThresholdPx: number;
  forceFollowWhileRunning?: boolean;
};

export type ProgrammaticScrollOnScrollResult = {
  shouldAutoScroll: boolean;
  keepProgrammaticScroll: boolean;
};

export type ForceFollowBottomTickState = {
  forceFollowWhileRunning: boolean;
  atBottom: boolean;
  isProgrammaticScroll: boolean;
  programmaticTarget: ProgrammaticScrollTarget;
};

export type ForceFollowBottomTickResult = {
  shouldSnapToBottom: boolean;
  shouldClearProgrammatic: boolean;
};

export type ForceFollowActiveState = {
  forceFollowWhileRunning: boolean;
  nowMs: number;
  pausedUntilMs: number;
};

export function nextShouldAutoScrollOnContentResize(state: ContentResizeAutoScrollState): boolean {
  if (state.isProgrammaticScroll) return state.currentShouldAutoScroll;
  if (state.currentShouldAutoScroll) return true;
  return state.atBottom;
}

export function resolveProgrammaticScrollOnScroll(state: ProgrammaticScrollOnScrollState): ProgrammaticScrollOnScrollResult {
  if (state.forceFollowWhileRunning) {
    return {
      shouldAutoScroll: true,
      keepProgrammaticScroll: state.isProgrammaticScroll,
    };
  }

  if (!state.isProgrammaticScroll) {
    return { shouldAutoScroll: state.atBottom, keepProgrammaticScroll: false };
  }

  if (state.programmaticTarget === "bottom") {
    if (state.atBottom) return { shouldAutoScroll: true, keepProgrammaticScroll: false };
    return { shouldAutoScroll: state.currentShouldAutoScroll, keepProgrammaticScroll: true };
  }

  if (state.programmaticTarget === "top") {
    if (state.scrollTop <= state.topThresholdPx) return { shouldAutoScroll: false, keepProgrammaticScroll: false };
    return { shouldAutoScroll: state.currentShouldAutoScroll, keepProgrammaticScroll: true };
  }

  return { shouldAutoScroll: state.currentShouldAutoScroll, keepProgrammaticScroll: false };
}

export function nextForceFollowBottomTick(state: ForceFollowBottomTickState): ForceFollowBottomTickResult {
  if (!state.forceFollowWhileRunning) {
    return { shouldSnapToBottom: false, shouldClearProgrammatic: false };
  }

  if (!state.atBottom) {
    return { shouldSnapToBottom: true, shouldClearProgrammatic: false };
  }

  const shouldClearProgrammatic = state.isProgrammaticScroll && state.programmaticTarget === "bottom";
  return { shouldSnapToBottom: false, shouldClearProgrammatic };
}

export function isForceFollowActive(state: ForceFollowActiveState): boolean {
  return state.forceFollowWhileRunning && state.nowMs >= state.pausedUntilMs;
}
