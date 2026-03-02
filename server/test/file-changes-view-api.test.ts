import { beforeEach, describe, expect, test, vi } from "vitest";
import { fetchSameOriginWithAuth } from "../../web/src/features/fetch-with-auth";
import { fetchFileChangesViewItems } from "../../web/src/features/file-changes-view-api";

vi.mock("../../web/src/features/fetch-with-auth", () => {
  return {
    fetchSameOriginWithAuth: vi.fn(),
  };
});

/**
 * 构造最小可用 Response，便于测试 API 解析逻辑。
 */
function buildJsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

describe("file changes view api", () => {
  beforeEach(() => {
    vi.mocked(fetchSameOriginWithAuth).mockReset();
  });

  test("fetchFileChangesViewItems 优先调用 /api/thread/* 并仅返回 diff 消息", async () => {
    vi.mocked(fetchSameOriginWithAuth).mockResolvedValue(
      buildJsonResponse({
        ok: true,
        items: [
          {
            id: "m2",
            ts: 2_000,
            role: "system",
            text: "文件变更",
            streaming: false,
            render: "diff",
            diff: {
              title: "文件变更",
              changes: [{ path: "a.ts", kind: "update", diff: "" }],
            },
          },
        ],
      }),
    );

    const items = await fetchFileChangesViewItems("t1");
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[0]?.[0]).toBe("/api/thread/t1/file-changes");
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("m2");
    expect(items[0]?.diff.changes?.[0]?.diff).toBe("");
  });

  test("fetchFileChangesViewItems 在 /api/thread/* 404 时回退到 /api/history/*", async () => {
    vi.mocked(fetchSameOriginWithAuth)
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) } as Response)
      .mockResolvedValueOnce(
        buildJsonResponse({
          ok: true,
          items: [
            {
              id: "m2",
              ts: 2_000,
              role: "system",
              text: "文件变更",
              streaming: false,
              render: "diff",
              diff: {
                title: "文件变更",
                changes: [{ path: "a.ts", kind: "update", diff: "" }],
              },
            },
          ],
        }),
      );

    const items = await fetchFileChangesViewItems("t1");
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[0]?.[0]).toBe("/api/thread/t1/file-changes");
    expect(vi.mocked(fetchSameOriginWithAuth).mock.calls[1]?.[0]).toBe("/api/history/threads/t1/file-changes");
    expect(items).toHaveLength(1);
  });
});
