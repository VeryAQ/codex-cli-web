import { describe, expect, test } from "vitest";

import { sanitizeThreadForClient } from "../src/workspace/threadSanitize";

describe("sanitizeThreadForClient", () => {
  test("strips windows verbatim cwd prefix for client payload", () => {
    const thread = { id: "t1", cwd: "\\\\?\\C:\\.sisyphus", title: "x" };
    expect(sanitizeThreadForClient(thread)).toEqual({ id: "t1", cwd: "C:\\.sisyphus", title: "x" });
  });

  test("returns original value when no cwd", () => {
    const thread = { id: "t2" };
    expect(sanitizeThreadForClient(thread)).toBe(thread);
  });

  test("returns original value when not object", () => {
    expect(sanitizeThreadForClient(null)).toBeNull();
    expect(sanitizeThreadForClient("x")).toBe("x");
  });
});

