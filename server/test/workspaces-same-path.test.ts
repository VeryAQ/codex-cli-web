import { describe, expect, test } from "vitest";
import { isSameWorkspacePath } from "../../web/src/features/workspaces";

describe("isSameWorkspacePath", () => {
  test("windows drive letter case-insensitive", () => {
    expect(isSameWorkspacePath("C:\\root", "c:\\root")).toBe(true);
  });

  test("windows slash variants are equal", () => {
    expect(isSameWorkspacePath("C:\\root\\", "c:/root")).toBe(true);
  });

  test("child directory is not equal", () => {
    expect(isSameWorkspacePath("C:\\root", "C:\\root\\child")).toBe(false);
  });
});

