import { describe, expect, test } from "vitest";
import {
  beginThreadHistoryBackfill,
  completeThreadHistoryBackfill,
  failThreadHistoryBackfill,
  HISTORY_BACKFILL_COOLDOWN_MS,
  shouldStartThreadHistoryBackfill,
} from "../../web/src/features/thread-history-backfill-tracker";

describe("thread history backfill tracker", () => {
  test("dedup in flight + cooldown", () => {
    const nowMs = 1_000;

    expect(shouldStartThreadHistoryBackfill({ state: undefined, nowMs })).toBe(true);

    const started = beginThreadHistoryBackfill({ prev: undefined, nowMs });
    expect(shouldStartThreadHistoryBackfill({ state: started, nowMs: nowMs + 1 })).toBe(false);

    const completed = completeThreadHistoryBackfill({
      prev: started,
      completedAtMs: nowMs + 10,
      sequence: started.sequence,
    });
    expect(shouldStartThreadHistoryBackfill({ state: completed, nowMs: nowMs + 11 })).toBe(false);

    const afterCooldownNowMs = (completed.lastCompletedAtMs ?? 0) + HISTORY_BACKFILL_COOLDOWN_MS + 1;
    const afterCooldown = shouldStartThreadHistoryBackfill({ state: completed, nowMs: afterCooldownNowMs });
    expect(afterCooldown).toBe(true);

    const restarted = beginThreadHistoryBackfill({ prev: completed, nowMs: afterCooldownNowMs });
    const failed = failThreadHistoryBackfill({ prev: restarted, sequence: restarted.sequence });
    expect(shouldStartThreadHistoryBackfill({ state: failed, nowMs: afterCooldownNowMs + 1 })).toBe(true);
  });
});
