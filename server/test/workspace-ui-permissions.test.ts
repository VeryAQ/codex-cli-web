import { describe, expect, test } from "vitest";

import { canOpenWorkspaceModal, canRemoveWorkspaceEntry } from "../../web/src/features/workspace-ui-permissions";

describe("workspace ui permissions", () => {
  test("admin 总是允许打开工作区弹窗", () => {
    expect(canOpenWorkspaceModal({ role: "admin", allowedWorkspaceRoots: [] })).toBe(true);
    expect(canOpenWorkspaceModal({ role: "admin", allowedWorkspaceRoots: ["/repo"] })).toBe(true);
  });

  test("member 打开工作区弹窗不受 allowed roots 硬限制", () => {
    expect(canOpenWorkspaceModal({ role: "member", allowedWorkspaceRoots: [] })).toBe(true);
    expect(canOpenWorkspaceModal({ role: "member", allowedWorkspaceRoots: ["/repo"] })).toBe(true);
  });

  test("删除按钮：只允许删除用户保存的 workspaceDirs，且不允许删除“权限根目录本身”", () => {
    expect(
      canRemoveWorkspaceEntry({
        cwd: "/repo",
        userWorkspaceDirs: ["/repo"],
        allowedWorkspaceRoots: ["/repo"],
      }),
    ).toBe(false);

    expect(
      canRemoveWorkspaceEntry({
        cwd: "/repo/proj",
        userWorkspaceDirs: ["/repo/proj"],
        allowedWorkspaceRoots: ["/repo"],
      }),
    ).toBe(true);
  });
});
