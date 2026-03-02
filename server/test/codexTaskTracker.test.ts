import { describe, expect, test } from "vitest";
import { CodexTaskTracker } from "../src/status/codexTaskTracker";

describe("CodexTaskTracker", () => {
  test("marks busy on item/started and idle on turn/completed", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", turnId: "turn-1", item: { id: "i1", type: "userMessage" } },
    });

    const s1 = tracker.getSnapshot();
    expect(s1.busy).toBe(true);
    expect(s1.activeTurnCount).toBe(1);
    expect(s1.activeByThread.t1).toBe(1);

    tracker.onNotification({
      method: "turn/completed",
      params: { threadId: "t1", turnId: "turn-1" },
    });

    const s2 = tracker.getSnapshot();
    expect(s2.busy).toBe(false);
    expect(s2.activeTurnCount).toBe(0);
    expect(Object.keys(s2.activeByThread)).toHaveLength(0);
  });

  test("treats turn/failed as completion and accepts snake_case ids", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "turn/started",
      params: { thread_id: "t1", turn_id: "turn-1" },
    });

    const s1 = tracker.getSnapshot();
    expect(s1.busy).toBe(true);
    expect(s1.activeTurnCount).toBe(1);
    expect(s1.activeByThread.t1).toBe(1);

    tracker.onNotification({
      method: "turn/failed",
      params: { thread_id: "t1", turn_id: "turn-1" },
    });

    const s2 = tracker.getSnapshot();
    expect(s2.busy).toBe(false);
    expect(s2.activeTurnCount).toBe(0);
    expect(Object.keys(s2.activeByThread)).toHaveLength(0);
  });

  test("tracks v2 turn/started notification with nested turn.id", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "turn/started",
      params: { threadId: "t1", turn: { id: "turn-1" } },
    });

    const s1 = tracker.getSnapshot();
    expect(s1.busy).toBe(true);
    expect(s1.activeTurnCount).toBe(1);
    expect(s1.activeByThread.t1).toBe(1);
  });

  test("clears only the completed v2 turn when multiple turns are active", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", turnId: "turn-1", item: { id: "i1", type: "userMessage" } },
    });
    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", turnId: "turn-2", item: { id: "i2", type: "userMessage" } },
    });

    tracker.onNotification({
      method: "turn/completed",
      params: { threadId: "t1", turn: { id: "turn-1" } },
    });

    const s = tracker.getSnapshot();
    expect(s.busy).toBe(true);
    expect(s.activeTurnCount).toBe(1);
    expect(s.activeByThread.t1).toBe(1);
  });

  test("treats v2 error notification without retry as completion", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", turnId: "turn-1", item: { id: "i1", type: "userMessage" } },
    });
    expect(tracker.getSnapshot().busy).toBe(true);

    tracker.onNotification({
      method: "error",
      params: { threadId: "t1", turnId: "turn-1", willRetry: false, error: { code: "internalServerError", message: "boom" } },
    });

    const s = tracker.getSnapshot();
    expect(s.busy).toBe(false);
    expect(s.activeTurnCount).toBe(0);
  });

  test("accepts additional turn id shapes used by upstream events", () => {
    const tracker = new CodexTaskTracker();

    tracker.onNotification({
      method: "turn/started",
      params: { threadId: "t1", turn: "turn-1" },
    });
    expect(tracker.getSnapshot().activeByThread.t1).toBe(1);

    tracker.onNotification({
      method: "turn/completed",
      params: { threadId: "t1", id: "turn-1" },
    });
    expect(tracker.getSnapshot().busy).toBe(false);

    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", item: { turnId: "turn-2" } },
    });
    expect(tracker.getSnapshot().activeByThread.t1).toBe(1);

    tracker.onNotification({
      method: "turn/completed",
      params: { threadId: "t1", item: { turn_id: "turn-2" } },
    });
    expect(tracker.getSnapshot().busy).toBe(false);

    tracker.onNotification({
      method: "item/started",
      params: { threadId: "t1", item: { turn: { id: "turn-3" } } },
    });
    expect(tracker.getSnapshot().activeByThread.t1).toBe(1);
  });
});
