import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { verifyPassword } from "../src/auth/password";
import { createUserStore } from "../src/auth/userStore";

describe("userStore", () => {
  test("user store can create user and persist workspaces", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    const filePath = path.join(dir, "users.json");

    const store = await createUserStore({ filePath });
    await store.createUser({ username: "alice", password: "123456", role: "member" });
    await store.assignWorkspaces("alice", ["/repo/a", "/repo/b"]);

    const user = await store.getUserByUsername("alice");
    expect(user?.workspaces).toEqual(["/repo/a", "/repo/b"]);
  });

  test("user store can reset password", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    const filePath = path.join(dir, "users.json");

    // 初始化 user store，创建用户后再执行改密。
    const store = await createUserStore({ filePath });
    await store.createUser({ username: "alice", password: "123456", role: "member" });

    // 改密前：旧密码应可通过校验。
    const before = await store.getUserByUsername("alice");
    expect(before).not.toBeNull();
    const beforeHash = String(before?.passwordHash ?? "");
    expect(await verifyPassword("123456", beforeHash)).toBe(true);

    await store.setUserPassword("alice", "abcdef");

    // 改密后：旧密码失败，新密码成功。
    const after = await store.getUserByUsername("alice");
    expect(after).not.toBeNull();
    const afterHash = String(after?.passwordHash ?? "");
    expect(await verifyPassword("123456", afterHash)).toBe(false);
    expect(await verifyPassword("abcdef", afterHash)).toBe(true);
  });
});
