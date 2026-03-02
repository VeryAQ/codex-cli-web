import { describe, expect, test, vi } from "vitest";
import type { ChatItem } from "../src/chat/types";
import type { GetHistoryMessageDiffInput, ListHistoryMessagesInput } from "../src/history/query/historyQueryService";
import type { RecordCodexEventInput } from "../src/history/types";
import type { CreateHistoryWorkerClientOptions, HistoryWorkerClient } from "../src/history/worker/historyWorkerClient";

/**
 * createHistoryWorkerClient 的可控 mock：
 * - 用于在不启动真实 worker_threads 的前提下，精确模拟 worker 关闭/重建行为；
 * - 避免测试在 CI/不同平台下出现不稳定（flaky）。
 */
const mockState = vi.hoisted(() => ({
  createHistoryWorkerClient: vi.fn<(options: CreateHistoryWorkerClientOptions) => HistoryWorkerClient>(),
}));

vi.mock("../src/history/worker/historyWorkerClient", () => ({
  createHistoryWorkerClient: mockState.createHistoryWorkerClient,
}));

import { createHistoryWorkerPool } from "../src/history/worker/historyWorkerPool";

/**
 * 构造一个最小可用的 HistoryWorkerClient mock（严格模式下避免漏字段）。
 */
function createMockHistoryWorkerClient(overrides: Partial<HistoryWorkerClient>): HistoryWorkerClient {
  const base: HistoryWorkerClient = {
    recordEvent: async (_input: RecordCodexEventInput) => {},
    listMessages: async (_input: ListHistoryMessagesInput) => [],
    listThreadFileChanges: async (_threadId: string) => [],
    getMessageDiff: async (_input: GetHistoryMessageDiffInput) => null,
    close: async () => {},
  };
  return { ...base, ...overrides };
}

describe("history worker pool", () => {
  test("listMessages 遇到 worker closed 后会自动重建并重试一次", async () => {
    const closedError = new Error("history worker is closed");

    // closedClient：模拟 pool 中某个 worker 已经退出/关闭，任何请求都会抛错。
    const closedClient = createMockHistoryWorkerClient({
      listMessages: async () => {
        throw closedError;
      },
      close: vi.fn(async () => {}),
    });

    const expectedItems: ChatItem[] = [
      {
        id: "m1",
        ts: 1,
        role: "assistant",
        text: "ok",
        streaming: false,
      },
    ];

    // healthyClient：模拟重建后的 worker 能正常返回查询结果。
    const healthyClient = createMockHistoryWorkerClient({
      listMessages: vi.fn(async () => expectedItems),
      close: vi.fn(async () => {}),
    });

    mockState.createHistoryWorkerClient.mockImplementationOnce(() => closedClient).mockImplementationOnce(() => healthyClient);

    const pool = createHistoryWorkerPool({ dbPath: "/tmp/ignored.db", workerCount: 1 });
    await expect(pool.query.listMessages({ threadId: "t1", limit: 2, beforeTs: null })).resolves.toEqual(expectedItems);

    // 断言：触发过一次重建（writer 被替换）。
    expect(mockState.createHistoryWorkerClient).toHaveBeenCalledTimes(2);
    await pool.close();
  });
});
