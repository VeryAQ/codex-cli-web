import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { assertCwdAllowedForUser } from "../src/workspace/accessControl";

describe("workspace access control (symlink)", () => {
  const tmpDirs: string[] = [];
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(async () => {
    for (const key of ["CODEX_CWD", "CODEX_ALLOWED_CWD_ROOTS"]) {
      const prev = prevEnv[key];
      if (typeof prev === "string") process.env[key] = prev;
      else delete process.env[key];
    }

    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  test("assertCwdAllowedForUser rejects symlink escape outside assigned roots", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-global-root-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-outside-root-"));
    tmpDirs.push(allowedRoot, outsideRoot);

    const projectDir = path.join(outsideRoot, "project");
    await fs.mkdir(projectDir, { recursive: true });

    const linkPath = path.join(allowedRoot, "link");
    await fs.symlink(outsideRoot, linkPath);

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    // 用户只被分配 allowedRoot，本应无法通过 symlink 跳到 outsideRoot。
    const user = { username: "alice", role: "member" as const, workspaces: [allowedRoot] };
    const candidate = path.join(linkPath, "project");

    await expect(assertCwdAllowedForUser({ cwd: candidate, user })).rejects.toThrow(/cwd not allowed/i);
  });

  test("assertCwdAllowedForUser allows assigned symlink root even when it points outside CODEX_ALLOWED_CWD_ROOTS", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-global-root-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-outside-root-"));
    tmpDirs.push(allowedRoot, outsideRoot);

    const projectDir = path.join(outsideRoot, "project");
    await fs.mkdir(projectDir, { recursive: true });

    const linkPath = path.join(allowedRoot, "link");
    await fs.symlink(outsideRoot, linkPath);

    // 全局边界不包含 outsideRoot，但管理员分配 linkPath（其 realpath 指向 outsideRoot）应当生效。
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const user = { username: "alice", role: "member" as const, workspaces: [linkPath] };
    const candidate = path.join(linkPath, "project");

    const resolved = await assertCwdAllowedForUser({ cwd: candidate, user });
    const outsideReal = await fs.realpath(outsideRoot).catch(() => path.resolve(outsideRoot));
    expect(resolved).toBe(path.join(outsideReal, "project"));
  });
});
