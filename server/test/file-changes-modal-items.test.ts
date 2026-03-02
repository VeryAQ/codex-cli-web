import { describe, expect, test } from "vitest";
import { mergeFileChangesModalItems } from "../../web/src/features/file-changes-modal-items";

describe("file changes modal items", () => {
  test("mergeFileChangesModalItems 合并同一条消息时不会让文件列表变少", () => {
    const apiItems = [
      {
        id: "v2:fc-turn-1:fc-1",
        ts: 1_000,
        role: "system",
        text: "文件变更",
        streaming: false,
        render: "diff",
        diff: {
          title: "文件变更",
          changes: [
            { path: "a.ts", kind: "update", diff: "" },
            { path: "b.ts", kind: "update", diff: "" },
            { path: "c.ts", kind: "update", diff: "" },
          ],
        },
      } as any,
    ];

    const streamingItems = [
      {
        id: "turn-1:fc-1",
        ts: 2_000,
        role: "system",
        text: "文件变更",
        streaming: false,
        render: "diff",
        diff: {
          title: "文件变更",
          changes: [{ path: "a.ts", kind: "update", diff: "" }],
        },
      } as any,
    ];

    const merged = mergeFileChangesModalItems({ apiItems, streamingItems });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.diff.changes).toHaveLength(3);
  });

  test("mergeFileChangesModalItems 优先保留 v2 id 便于点查 diff 详情", () => {
    const apiItems = [
      {
        id: "turn-1:fc-1",
        ts: 1_000,
        role: "system",
        text: "文件变更",
        streaming: false,
        render: "diff",
        diff: {
          title: "文件变更",
          changes: [{ path: "a.ts", kind: "update", diff: "" }],
        },
      } as any,
    ];

    const streamingItems = [
      {
        id: "v2:fc-turn-1:fc-1",
        ts: 2_000,
        role: "system",
        text: "文件变更",
        streaming: false,
        render: "diff",
        diff: {
          title: "文件变更",
          changes: [{ path: "a.ts", kind: "update", diff: "" }],
        },
      } as any,
    ];

    const merged = mergeFileChangesModalItems({ apiItems, streamingItems });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe("v2:fc-turn-1:fc-1");
  });
});

