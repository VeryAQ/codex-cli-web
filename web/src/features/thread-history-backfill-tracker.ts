/**
 * 线程历史回填（SQLite 历史补拉）追踪器：
 * - 避免在用户频繁切换线程时，对同一线程重复触发全量历史请求；
 * - 对同一线程做 in-flight 去重；
 * - 对同一线程做 cooldown 冷却（短时间内不重复回填）；
 * - 使用 sequence 防止旧请求回写覆盖新状态。
 */

/**
 * 单线程的历史回填状态。
 */
export type ThreadHistoryBackfillState = {
  /**
   * 当前线程是否存在正在进行中的回填请求。
   */
  inFlight: boolean;
  /**
   * 最近一次回填完成时间；null 表示从未成功完成过回填。
   */
  lastCompletedAtMs: number | null;
  /**
   * 回填序列号：每次 begin 时递增，用于识别“旧请求晚到”的回写。
   */
  sequence: number;
};

/**
 * 历史回填冷却时间：在该窗口内重复 open 同一线程，不再重复触发 SQLite 全量补拉。
 */
export const HISTORY_BACKFILL_COOLDOWN_MS = 10 * 60_000;

/**
 * 判断当前线程是否应该发起历史回填。
 */
export function shouldStartThreadHistoryBackfill(input: {
  state: ThreadHistoryBackfillState | undefined;
  nowMs: number;
}): boolean {
  const state = input.state;
  if (!state) return true;
  if (state.inFlight) return false;
  if (state.lastCompletedAtMs === null) return true;
  return input.nowMs - state.lastCompletedAtMs >= HISTORY_BACKFILL_COOLDOWN_MS;
}

/**
 * 开始一次历史回填：标记 inFlight=true，并递增 sequence。
 */
export function beginThreadHistoryBackfill(input: {
  prev: ThreadHistoryBackfillState | undefined;
  nowMs: number;
}): ThreadHistoryBackfillState {
  const previous = input.prev;
  return {
    inFlight: true,
    lastCompletedAtMs: previous?.lastCompletedAtMs ?? null,
    sequence: (previous?.sequence ?? 0) + 1,
  };
}

/**
 * 完成一次历史回填：仅当 sequence 匹配时才落完成时间并清除 inFlight。
 */
export function completeThreadHistoryBackfill(input: {
  prev: ThreadHistoryBackfillState;
  completedAtMs: number;
  sequence: number;
}): ThreadHistoryBackfillState {
  if (input.prev.sequence !== input.sequence) return input.prev;
  return {
    ...input.prev,
    inFlight: false,
    lastCompletedAtMs: input.completedAtMs,
  };
}

/**
 * 回填失败：仅当 sequence 匹配时清除 inFlight，允许下次重试。
 */
export function failThreadHistoryBackfill(input: {
  prev: ThreadHistoryBackfillState;
  sequence: number;
}): ThreadHistoryBackfillState {
  if (input.prev.sequence !== input.sequence) return input.prev;
  return {
    ...input.prev,
    inFlight: false,
  };
}

