import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";

const ADMIN_CREDS = { username: "root", password: "newpass123" } as const;

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

async function loginAndGetCookiePair(port: number, creds: { username: string; password: string }): Promise<string> {
  const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(creds),
  });
  expect(login.status).toBe(200);
  const setCookie = login.headers.get("set-cookie");
  expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setCookie).split(";")[0];
}

async function seedAdminUser(store: Awaited<ReturnType<typeof createUserStore>>): Promise<void> {
  await store.createUser({ username: ADMIN_CREDS.username, password: ADMIN_CREDS.password, role: "admin" });
}

describe("admin users api", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;

    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("admin can create user", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await seedAdminUser(userStore);

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const adminCookie = await loginAndGetCookiePair(addr.port, ADMIN_CREDS);
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ username: "bob", password: "123456", role: "member" }),
    });
    expect(res.status).toBe(200);
  });

  test("non-admin cannot create user", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const userCookie = await loginAndGetCookiePair(addr.port, { username: "alice", password: "123456" });
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users`, {
      method: "POST",
      headers: { Cookie: userCookie, "content-type": "application/json" },
      body: JSON.stringify({ username: "eve", password: "123456", role: "member" }),
    });
    expect(res.status).toBe(403);
  });

  test("admin can assign workspaces", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await seedAdminUser(userStore);

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const adminCookie = await loginAndGetCookiePair(addr.port, ADMIN_CREDS);
    const createRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ username: "bob", password: "123456", role: "member" }),
    });
    expect(createRes.status).toBe(200);

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users/bob/workspaces`, {
      method: "PUT",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ workspaces: ["/repo/a", "/repo/b"] }),
    });
    expect(res.status).toBe(200);
  });

  test("assigning non-existent workspace path auto-creates directory", async () => {
    // 测试根目录：用于构造“原本不存在”的嵌套工作区路径。
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await seedAdminUser(userStore);

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const adminCookie = await loginAndGetCookiePair(addr.port, ADMIN_CREDS);
    const createRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ username: "bob", password: "123456", role: "member" }),
    });
    expect(createRes.status).toBe(200);

    // 分配一个不存在的多级目录，接口应自动创建该目录。
    const missingWorkspacePath = path.join(dir, "missing", "nested", "workspace");
    const assignRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/users/bob/workspaces`, {
      method: "PUT",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ workspaces: [missingWorkspacePath] }),
    });
    expect(assignRes.status).toBe(200);
    const assignBody = (await assignRes.json()) as any;
    expect(assignBody.user?.workspaces).toEqual([path.resolve(missingWorkspacePath)]);

    const missingWorkspaceStat = await fs.stat(missingWorkspacePath);
    expect(missingWorkspaceStat.isDirectory()).toBe(true);
  });
});
