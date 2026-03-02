import { describe, expect, test } from "vitest";

import {
  isForceFollowActive,
  nextForceFollowBottomTick,
  nextShouldAutoScrollOnContentResize,
  resolveProgrammaticScrollOnScroll,
} from "../../web/src/chat-autoscroll";

describe("nextShouldAutoScrollOnContentResize", () => {
  test("programmatic scroll期间保持原状态", () => {
    expect(
      nextShouldAutoScrollOnContentResize({
        currentShouldAutoScroll: true,
        atBottom: false,
        isProgrammaticScroll: true,
      }),
    ).toBe(true);

    expect(
      nextShouldAutoScrollOnContentResize({
        currentShouldAutoScroll: false,
        atBottom: true,
        isProgrammaticScroll: true,
      }),
    ).toBe(false);
  });

  test("已处于跟随模式时，内容增长不应立刻丢失跟随状态", () => {
    expect(
      nextShouldAutoScrollOnContentResize({
        currentShouldAutoScroll: true,
        atBottom: false,
        isProgrammaticScroll: false,
      }),
    ).toBe(true);
  });

  test("未跟随时，仅在重新到底部后恢复自动跟随", () => {
    expect(
      nextShouldAutoScrollOnContentResize({
        currentShouldAutoScroll: false,
        atBottom: false,
        isProgrammaticScroll: false,
      }),
    ).toBe(false);

    expect(
      nextShouldAutoScrollOnContentResize({
        currentShouldAutoScroll: false,
        atBottom: true,
        isProgrammaticScroll: false,
      }),
    ).toBe(true);
  });
});

describe("resolveProgrammaticScrollOnScroll", () => {
  test("自动滚到底部未完成前，应继续保持programmatic状态", () => {
    const out = resolveProgrammaticScrollOnScroll({
      isProgrammaticScroll: true,
      programmaticTarget: "bottom",
      currentShouldAutoScroll: true,
      atBottom: false,
      scrollTop: 320,
      topThresholdPx: 0,
    });
    expect(out.keepProgrammaticScroll).toBe(true);
    expect(out.shouldAutoScroll).toBe(true);
  });

  test("自动滚到底部完成后，释放programmatic并保持跟随", () => {
    const out = resolveProgrammaticScrollOnScroll({
      isProgrammaticScroll: true,
      programmaticTarget: "bottom",
      currentShouldAutoScroll: true,
      atBottom: true,
      scrollTop: 560,
      topThresholdPx: 0,
    });
    expect(out.keepProgrammaticScroll).toBe(false);
    expect(out.shouldAutoScroll).toBe(true);
  });

  test("跳到顶部完成后，释放programmatic并关闭自动跟随", () => {
    const out = resolveProgrammaticScrollOnScroll({
      isProgrammaticScroll: true,
      programmaticTarget: "top",
      currentShouldAutoScroll: false,
      atBottom: false,
      scrollTop: 0,
      topThresholdPx: 0,
    });
    expect(out.keepProgrammaticScroll).toBe(false);
    expect(out.shouldAutoScroll).toBe(false);
  });

  test("运行中应强制保持自动跟随（忽略用户滚动）", () => {
    const out = resolveProgrammaticScrollOnScroll({
      isProgrammaticScroll: false,
      programmaticTarget: null,
      currentShouldAutoScroll: false,
      atBottom: false,
      scrollTop: 240,
      topThresholdPx: 0,
      forceFollowWhileRunning: true,
    });
    expect(out.keepProgrammaticScroll).toBe(false);
    expect(out.shouldAutoScroll).toBe(true);
  });

  test("运行中若仍在programmatic阶段，应继续保持guard", () => {
    const out = resolveProgrammaticScrollOnScroll({
      isProgrammaticScroll: true,
      programmaticTarget: "bottom",
      currentShouldAutoScroll: true,
      atBottom: false,
      scrollTop: 360,
      topThresholdPx: 0,
      forceFollowWhileRunning: true,
    });
    expect(out.keepProgrammaticScroll).toBe(true);
    expect(out.shouldAutoScroll).toBe(true);
  });
});

describe("nextForceFollowBottomTick", () => {
  test("运行中且未到底部时，需要继续拉到底部", () => {
    const out = nextForceFollowBottomTick({
      forceFollowWhileRunning: true,
      atBottom: false,
      isProgrammaticScroll: false,
      programmaticTarget: null,
    });
    expect(out.shouldSnapToBottom).toBe(true);
    expect(out.shouldClearProgrammatic).toBe(false);
  });

  test("运行中且已到底部时，若programmatic目标为bottom则可清理guard", () => {
    const out = nextForceFollowBottomTick({
      forceFollowWhileRunning: true,
      atBottom: true,
      isProgrammaticScroll: true,
      programmaticTarget: "bottom",
    });
    expect(out.shouldSnapToBottom).toBe(false);
    expect(out.shouldClearProgrammatic).toBe(true);
  });
});

describe("isForceFollowActive", () => {
  test("运行中且处于用户操作冷却期内，应暂停强制", () => {
    expect(
      isForceFollowActive({
        forceFollowWhileRunning: true,
        nowMs: 1_000,
        pausedUntilMs: 3_000,
      }),
    ).toBe(false);
  });

  test("运行中且超过冷却期，应恢复强制", () => {
    expect(
      isForceFollowActive({
        forceFollowWhileRunning: true,
        nowMs: 3_000,
        pausedUntilMs: 3_000,
      }),
    ).toBe(true);
  });

  test("非运行中始终不强制", () => {
    expect(
      isForceFollowActive({
        forceFollowWhileRunning: false,
        nowMs: 9_000,
        pausedUntilMs: 0,
      }),
    ).toBe(false);
  });
});
