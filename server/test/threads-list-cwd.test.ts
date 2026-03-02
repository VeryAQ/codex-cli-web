import { describe, expect, test } from "vitest";

import { resolveThreadsListCwd } from "../../web/src/features/threads-list-cwd";

describe("resolveThreadsListCwd", () => {
  test("member 在未选 workspace 时返回 null（不按 cwd 过滤）", () => {
    expect(
      resolveThreadsListCwd({
        isAdmin: false,
        activeWorkspace: null,
      }),
    ).toBeNull();
  });

  test("admin 在未选 workspace 时返回 null（不按 cwd 过滤）", () => {
    expect(
      resolveThreadsListCwd({
        isAdmin: true,
        activeWorkspace: null,
      }),
    ).toBeNull();
  });

  test("active workspace 优先级最高", () => {
    expect(
      resolveThreadsListCwd({
        isAdmin: true,
        activeWorkspace: "/repo/active",
      }),
    ).toBe("/repo/active");
  });
});
