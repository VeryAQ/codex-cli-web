import { beforeEach, describe, expect, test, vi } from "vitest";
import { fetchSameOriginWithAuth } from "../../web/src/features/fetch-with-auth";
import { fetchChatMessageDiffDetail } from "../../web/src/features/chat-diff-details-api";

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

describe("chat diff details api", () => {
  beforeEach(() => {
    vi.mocked(fetchSameOriginWithAuth).mockReset();
  });

  test("fetchChatMessageDiffDetail 应解析完整 diff 详情", async () => {
    vi.mocked(fetchSameOriginWithAuth).mockResolvedValue(
      buildJsonResponse({
        ok: true,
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
      }),
    );

    const detail = await fetchChatMessageDiffDetail({
      threadId: "t1",
      messageId: "v2:fc-turn-1:fc-1",
    });

    expect(detail.title).toBe("文件变更");
    expect(detail.changes[0]?.path).toBe("web/src/App.tsx");
    expect(String(detail.changes[0]?.diff ?? "")).toContain("@@ -1,1 +1,1 @@");
    expect(String(detail.output ?? "")).toContain("@@ -1,1 +1,1 @@");
  });
});
