import { beforeEach, describe, expect, test, vi } from "vitest";
import { fetchAllThreadHistoryMessages, fetchThreadHistoryMessages } from "../../web/src/features/history-api";
import { fetchSameOriginWithAuth } from "../../web/src/features/fetch-with-auth";

vi.mock("../../web/src/features/fetch-with-auth", () => {
  return {
    fetchSameOriginWithAuth: vi.fn(),
  };
});

/**
 * 构造最小可用 Response 对象，便于测试 history-api 的解析逻辑。
 */
function buildJsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

describe("web history api", () => {
  beforeEach(() => {
    vi.mocked(fetchSameOriginWithAuth).mockReset();
  });

  test("fetchThreadHistoryMessages 应解析 file_change 的 diff 结构", async () => {
    vi.mocked(fetchSameOriginWithAuth).mockResolvedValue(
      buildJsonResponse({
        ok: true,
        items: [
          {
            id: "v2:fc-turn-1:fc-1",
            role: "system",
            text: "文件变更",
            ts: 1_000,
            streaming: false,
            render: "diff",
            diff: {
              title: "文件变更",
              changes: [
                {
                  path: "web/src/App.tsx",
                  kind: "update",
                  diff: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
                },
              ],
              output: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
            },
          },
        ],
      }),
    );

    const items = await fetchThreadHistoryMessages("t1");
    expect(items).toHaveLength(1);
    expect(items[0] as any).toMatchObject({
      render: "diff",
      diff: {
        title: "文件变更",
      },
    });
    expect((items[0] as any)?.diff?.changes?.[0]?.path).toBe("web/src/App.tsx");
  });

  test("fetchAllThreadHistoryMessages 应分页拉取并聚合完整历史", async () => {
    vi.mocked(fetchSameOriginWithAuth)
      .mockResolvedValueOnce(
        buildJsonResponse({
          ok: true,
          items: [
            { id: "m3", role: "assistant", text: "third", ts: 300, streaming: false },
            { id: "m4", role: "assistant", text: "fourth", ts: 400, streaming: false },
          ],
        }),
      )
      .mockResolvedValueOnce(
        buildJsonResponse({
          ok: true,
          items: [
            { id: "m1", role: "assistant", text: "first", ts: 100, streaming: false },
            { id: "m2", role: "assistant", text: "second", ts: 200, streaming: false },
          ],
        }),
      )
      .mockResolvedValueOnce(
        buildJsonResponse({
          ok: true,
          items: [],
        }),
      );

    const items = await fetchAllThreadHistoryMessages("t1", { pageSize: 2, maxItems: 10 });
    expect(items.map((item) => item.id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(vi.mocked(fetchSameOriginWithAuth)).toHaveBeenCalledTimes(3);
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[0]?.[0]).toBe("/api/history/threads/t1/messages?limit=2");
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[1]?.[0]).toBe("/api/history/threads/t1/messages?limit=2&beforeTs=301");
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[2]?.[0]).toBe("/api/history/threads/t1/messages?limit=2&beforeTs=101");
  });
});
