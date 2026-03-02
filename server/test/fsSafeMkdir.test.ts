import { describe, expect, test, vi } from "vitest";
import { ensureDirectoryExists } from "../src/workspace/fsSafeMkdir";

describe("ensureDirectoryExists", () => {
  test("skips mkdir when directory exists (e.g. Windows drive root)", async () => {
    const fsOps = {
      stat: vi.fn().mockResolvedValue({ isDirectory: () => true }),
      mkdir: vi.fn().mockRejectedValue(Object.assign(new Error("EPERM"), { code: "EPERM" })),
    };

    await expect(ensureDirectoryExists(fsOps as any, "C:\\")).resolves.toBeUndefined();
    expect(fsOps.mkdir).not.toHaveBeenCalled();
  });

  test("creates directory when missing", async () => {
    const fsOps = {
      stat: vi.fn().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
      mkdir: vi.fn().mockResolvedValue(undefined),
    };

    await expect(ensureDirectoryExists(fsOps as any, "/missing/dir")).resolves.toBeUndefined();
    expect(fsOps.mkdir).toHaveBeenCalledWith("/missing/dir", { recursive: true });
  });

  test("throws when existing path is not a directory", async () => {
    const fsOps = {
      stat: vi.fn().mockResolvedValue({ isDirectory: () => false }),
      mkdir: vi.fn(),
    };

    await expect(ensureDirectoryExists(fsOps as any, "/some/file")).rejects.toThrow("cwd is not a directory");
    expect(fsOps.mkdir).not.toHaveBeenCalled();
  });
});

