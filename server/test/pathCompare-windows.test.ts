import { describe, expect, test } from "vitest";
import { isExactPathEqual, toExactPathKey } from "../src/workspace/pathCompare";

describe("pathCompare (windows-ish)", () => {
  test("treats drive letter casing as equal", () => {
    expect(isExactPathEqual("C:\\root", "c:\\root")).toBe(true);
  });

  test("treats trailing slash as equal", () => {
    expect(isExactPathEqual("C:\\root\\", "c:\\root")).toBe(true);
  });

  test("does not treat child directory as equal", () => {
    expect(isExactPathEqual("C:\\root", "C:\\root\\child")).toBe(false);
  });

  test("treats forward slashes as equal", () => {
    expect(isExactPathEqual("C:/root", "c:\\root")).toBe(true);
  });

  test("toExactPathKey is stable", () => {
    expect(toExactPathKey("C:/root/")).toBe(toExactPathKey("c:\\root"));
  });
});

