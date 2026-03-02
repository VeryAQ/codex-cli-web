import { describe, expect, test } from "vitest";

import { isOpenThreadMissingErrorMessage, normalizeWsErrorMessage } from "../../web/src/features/ws-errors";

describe("ws error normalization", () => {
  test("maps open_thread cwd validation errors", () => {
    expect(normalizeWsErrorMessage("open_thread failed: cwd not allowed: /x")).toBe("工作区不可用：该目录不在允许范围内。");
    expect(normalizeWsErrorMessage("open_thread failed: cwd not found: /x")).toBe("工作区不可用：目录不存在。");
    expect(normalizeWsErrorMessage("open_thread failed: cwd is not a directory: /x")).toBe("工作区不可用：该路径不是目录。");
    expect(normalizeWsErrorMessage("open_thread failed: invalid cwd")).toBe("工作区不可用：目录路径不合法。");
  });

  test("maps open_thread permission errors", () => {
    expect(normalizeWsErrorMessage("open_thread failed: EACCES: permission denied, stat '/x'")).toBe("工作区不可用：没有权限访问该目录。");
    expect(normalizeWsErrorMessage("open_thread failed: EPERM: operation not permitted")).toBe("工作区不可用：没有权限访问该目录。");
  });

  test("maps open_thread missing thread errors", () => {
    expect(normalizeWsErrorMessage("open_thread failed: thread not found")).toBe("会话不可用：该会话不存在或已被清理。");
    expect(normalizeWsErrorMessage("open_thread failed: no such thread")).toBe("会话不可用：该会话不存在或已被清理。");
    expect(normalizeWsErrorMessage("open_thread failed: no rollout found for thread id 019c9cc8-c6f3-7df2-b26d-0041e9109007")).toBe(
      "会话不可用：该会话不存在或已被清理。",
    );
  });

  test("detects open_thread missing thread errors", () => {
    expect(isOpenThreadMissingErrorMessage("open_thread failed: thread not found")).toBe(true);
    expect(isOpenThreadMissingErrorMessage("open_thread failed: no such thread")).toBe(true);
    expect(isOpenThreadMissingErrorMessage("open_thread failed: no rollout found for thread id 019c9cc8-c6f3-7df2-b26d-0041e9109007")).toBe(
      true,
    );
    expect(isOpenThreadMissingErrorMessage("open_thread failed: cwd not allowed")).toBe(false);
  });

  test("falls back to base error message when unknown", () => {
    expect(normalizeWsErrorMessage("open_thread failed: boom")).toBe("打开会话失败：boom");
  });

  test("falls back to retry message when base is missing", () => {
    expect(normalizeWsErrorMessage("open_thread failed")).toBe("打开会话失败：请稍后重试。");
  });
});
