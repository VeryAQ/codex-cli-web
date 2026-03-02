import http from "http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

async function setupAdmin(port: number, input: { username: string; password: string }): Promise<string> {
  const setupRes = await fetch(`http://127.0.0.1:${port}/api/auth/bootstrap-admin/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  expect(setupRes.status).toBe(200);
  const setupCookie = setupRes.headers.get("set-cookie");
  expect(setupCookie).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setupCookie).split(";")[0];
}

describe("http auth", () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("allows /api/status without auth", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.server?.pid).toBeTypeOf("number");
    expect(body.server?.startedAtMs).toBeTypeOf("number");
    expect(body.server?.uptimeMs).toBeTypeOf("number");
  });

  test("requires auth for /api/config", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/config`);
    expect(res.status).toBe(401);
  });

  test("sets a session cookie on successful login and allows /api/config", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    await setupAdmin(addr.port, { username: "root", password: "newpass123" });

    const login = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });

    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie");
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    const cookiePair = String(setCookie).split(";")[0];
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/config`, {
      headers: { Cookie: cookiePair },
    });
    expect(res.status).toBe(200);

    const cfg = (await res.json()) as any;
    // Security: /api/config should not leak server startup directories (e.g. CODEX_CWD).
    expect(cfg.cwd).toBeUndefined();
  });

  test("does not auto-create admin even when CODEX_ADMIN_PASSWORD override is set", async () => {
    // 保存原环境变量，避免污染其他用例。
    const prevAdminPassword = process.env.CODEX_ADMIN_PASSWORD;
    process.env.CODEX_ADMIN_PASSWORD = "custom-pass";
    try {
      const app = createApp({ sessionSecret: "secret-token" });
      const server = http.createServer(app);
      servers.push(server);

      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("expected address");

      const customLogin = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "custom-pass" }),
      });
      expect(customLogin.status).toBe(401);

      const defaultLogin = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "pass" }),
      });
      expect(defaultLogin.status).toBe(401);

      const statusRes = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/status`);
      expect(statusRes.status).toBe(200);
      const statusBody = (await statusRes.json()) as any;
      expect(statusBody.adminExists).toBe(false);
      expect(statusBody.isDefaultPassword).toBe(false);
      expect(statusBody.requiresSetup).toBe(true);
    } finally {
      // 恢复原环境变量，避免用例间串扰。
      if (typeof prevAdminPassword === "string") {
        process.env.CODEX_ADMIN_PASSWORD = prevAdminPassword;
      } else {
        delete process.env.CODEX_ADMIN_PASSWORD;
      }
    }
  });

  test("setup-created admin has default workspace /", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await setupAdmin(addr.port, { username: "root", password: "newpass123" });

    const me = await fetch(`http://127.0.0.1:${addr.port}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    expect(me.status).toBe(200);
    const body = (await me.json()) as any;
    expect(body.username).toBe("root");
    expect(body.role).toBe("admin");
    expect(body.workspaces).toEqual(["/"]);
  });

  test("bootstrap admin status reports setup required and setup endpoint can set a custom admin account", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    // status：未初始化时应提示 requiresSetup=true。
    const statusRes = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/status`);
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as any;
    expect(statusBody.ok).toBe(true);
    expect(statusBody.adminExists).toBe(false);
    expect(statusBody.isDefaultPassword).toBe(false);
    expect(statusBody.requiresSetup).toBe(true);

    // setup：设置新密码并返回会话 cookie（等价“设置并登录”）。
    const setupRes = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });
    expect(setupRes.status).toBe(200);
    const setupBody = (await setupRes.json()) as any;
    expect(setupBody.ok).toBe(true);
    expect(setupBody.status).toBeTypeOf("string");
    const setupCookie = setupRes.headers.get("set-cookie");
    expect(setupCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    // setup 后：旧密码应失败，新密码应成功。
    const oldLogin = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "pass" }),
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });
    expect(newLogin.status).toBe(200);

    // status：设置完成后 requiresSetup=false。
    const statusResAfter = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/status`);
    expect(statusResAfter.status).toBe(200);
    const statusBodyAfter = (await statusResAfter.json()) as any;
    expect(statusBodyAfter.ok).toBe(true);
    expect(statusBodyAfter.requiresSetup).toBe(false);

    // 再次 setup：应返回 409（已配置过）。
    const setupAgain = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "anotherpass123" }),
    });
    expect(setupAgain.status).toBe(409);
  });

  test("rejects bad credentials", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const login = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "wrong" }),
    });
    expect(login.status).toBe(401);
  });

  test("allows non-admin user login after being created by store", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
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

    const login = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "123456" }),
    });
    expect(login.status).toBe(200);
  });

  test("/api/auth/me returns assigned workspaces for member (not filtered by CODEX_ALLOWED_CWD_ROOTS)", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevRoots = process.env.CODEX_ALLOWED_CWD_ROOTS;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-authme-"));
    const allowedRoot = path.join(dir, "allowed-root");
    const allowedWs = path.join(allowedRoot, "repo-a");
    const outsideWs = path.join(dir, "outside");
    await fs.mkdir(allowedWs, { recursive: true });
    await fs.mkdir(outsideWs, { recursive: true });

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    try {
      const userFile = path.join(dir, "users.json");
      const userStore = await createUserStore({ filePath: userFile });
      await userStore.createUser({ username: "alice", password: "123456", role: "member" });
      await userStore.assignWorkspaces("alice", [allowedWs, outsideWs]);

      const app = createApp({ sessionSecret: "secret-token", userStore });
      const server = http.createServer(app);
      servers.push(server);

      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("expected address");

      const login = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "alice", password: "123456" }),
      });
      expect(login.status).toBe(200);

      const setCookie = login.headers.get("set-cookie");
      const cookiePair = String(setCookie).split(";")[0];

      const me = await fetch(`http://127.0.0.1:${addr.port}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      expect(me.status).toBe(200);
      const body = (await me.json()) as any;
      expect(body.username).toBe("alice");
      expect(body.role).toBe("member");
      expect(body.workspaces).toEqual([allowedWs, outsideWs]);
      // 原始分配范围用于 UI 展示，语义上应与 member 的 workspaces 一致。
      expect(body.assignedWorkspaces).toEqual([allowedWs, outsideWs]);
    } finally {
      process.env.CODEX_CWD = prevCwd;
      process.env.CODEX_ALLOWED_CWD_ROOTS = prevRoots;
    }
  });

  test("/api/auth/me strips windows verbatim prefix for admin workspaces", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-authme-admin-"));
    const usersDbPath = path.join(dir, "users.db");
    const userStore = await createUserStore({ filePath: usersDbPath });
    await userStore.createUser({ username: "admin", password: "123456", role: "admin" });
    await userStore.assignWorkspaces("admin", ["\\\\?\\C:\\.sisyphus"]);

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const login = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "123456" }),
    });
    expect(login.status).toBe(200);

    const setCookie = login.headers.get("set-cookie");
    const cookiePair = String(setCookie).split(";")[0];

    const me = await fetch(`http://127.0.0.1:${addr.port}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    expect(me.status).toBe(200);
    const body = (await me.json()) as any;
    expect(body.username).toBe("admin");
    expect(body.role).toBe("admin");
    expect(body.workspaces).toEqual(["C:\\.sisyphus"]);
    expect(body.assignedWorkspaces).toEqual(["C:\\.sisyphus"]);
  });
});
