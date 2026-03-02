import { describe, expect, test } from "vitest";

import { coerceCwdForCodex, ensureWindowsVerbatimPathPrefix, stripWindowsVerbatimPathPrefix } from "../src/workspace/windowsVerbatimPath";

describe("stripWindowsVerbatimPathPrefix", () => {
  test("strips extended-length drive prefix", () => {
    expect(stripWindowsVerbatimPathPrefix("\\\\?\\C:\\root\\dir")).toBe("C:\\root\\dir");
  });

  test("strips extended-length UNC prefix", () => {
    expect(stripWindowsVerbatimPathPrefix("\\\\?\\UNC\\server\\share\\dir")).toBe("\\\\server\\share\\dir");
  });

  test("keeps non-verbatim paths unchanged", () => {
    expect(stripWindowsVerbatimPathPrefix("C:\\root\\dir")).toBe("C:\\root\\dir");
    expect(stripWindowsVerbatimPathPrefix("/repo/root")).toBe("/repo/root");
  });
});

describe("ensureWindowsVerbatimPathPrefix", () => {
  test("adds extended-length drive prefix", () => {
    expect(ensureWindowsVerbatimPathPrefix("C:\\root")).toBe("\\\\?\\C:\\root");
  });

  test("adds extended-length UNC prefix", () => {
    expect(ensureWindowsVerbatimPathPrefix("\\\\server\\share\\dir")).toBe("\\\\?\\UNC\\server\\share\\dir");
  });

  test("keeps relative paths unchanged", () => {
    expect(ensureWindowsVerbatimPathPrefix("root\\dir")).toBe("root\\dir");
  });
});

describe("coerceCwdForCodex", () => {
  test("coerces to verbatim path on win32", () => {
    expect(coerceCwdForCodex("C:\\root", "win32")).toBe("\\\\?\\C:\\root");
  });

  test("keeps original path on non-win32", () => {
    expect(coerceCwdForCodex("C:\\root", "linux")).toBe("C:\\root");
  });
});
