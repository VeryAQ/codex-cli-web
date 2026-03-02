import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";
import { createUserWorkspaceStore } from "../src/workspace/userWorkspaceStore";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

async function loginAndGetCookiePair(port: number, creds: { username: string; password: string }): Promise<string> {
  const loginResponse = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(creds),
  });
  expect(loginResponse.status).toBe(200);

  // 登录成功后从 Set-Cookie 里提取 cookie-pair，供后续鉴权请求复用。
  const setCookieHeader = loginResponse.headers.get("set-cookie");
  expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setCookieHeader).split(";")[0];
}

describe("user workspace api", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;

    for (const server of servers) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("GET returns user-created workspace dirs", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspace-api-"));
    tmpDirs.push(tmpDir);
    const usersFilePath = path.join(tmpDir, "users.json");
    const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");

    const userStore = await createUserStore({ filePath: usersFilePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    const userWorkspaceStore = await createUserWorkspaceStore({ filePath: userWorkspacesFilePath });
    await userWorkspaceStore.replaceUserWorkspaceDirs("alice", ["/repo/a"]);

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      userWorkspaceStore,
    });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
    const response = await fetch(`http://127.0.0.1:${address.port}/api/workspaces/user-created`, {
      headers: { Cookie: cookiePair },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.workspaceDirs).toEqual([path.resolve("/repo/a")]);
  });

  test("GET strips windows verbatim prefix from stored workspace dirs", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspace-api-"));
    tmpDirs.push(tmpDir);
    const usersFilePath = path.join(tmpDir, "users.json");

    const userStore = await createUserStore({ filePath: usersFilePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });

    const storedWorkspaceDirs: string[] = ["\\\\?\\C:\\.sisyphus"];
    const userWorkspaceStore = {
      async listUserWorkspaceDirs(username: string): Promise<string[]> {
        if (String(username ?? "").trim() !== "alice") return [];
        return [...storedWorkspaceDirs];
      },
      async replaceUserWorkspaceDirs(username: string, workspaceDirs: string[]): Promise<string[]> {
        if (String(username ?? "").trim() !== "alice") return [];
        storedWorkspaceDirs.length = 0;
        storedWorkspaceDirs.push(...workspaceDirs);
        return [...storedWorkspaceDirs];
      },
    };

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      userWorkspaceStore,
    });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
    const response = await fetch(`http://127.0.0.1:${address.port}/api/workspaces/user-created`, {
      headers: { Cookie: cookiePair },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.workspaceDirs).toEqual(["C:\\.sisyphus"]);
  });

  test("PUT replaces user-created workspace dirs without mutating auth workspaces", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevRoots = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspace-api-"));
    tmpDirs.push(tmpDir);
    const allowedRoot = path.join(tmpDir, "allowed-root");
    const repoA = path.join(allowedRoot, "repo-a");
    await fs.mkdir(repoA, { recursive: true });

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    try {
      const usersFilePath = path.join(tmpDir, "users.json");
      const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");
      const userStore = await createUserStore({ filePath: usersFilePath });
      await userStore.createUser({ username: "alice", password: "123456", role: "member" });
      await userStore.assignWorkspaces("alice", [allowedRoot]);
      const userWorkspaceStore = await createUserWorkspaceStore({ filePath: userWorkspacesFilePath });

      const app = createApp({
        sessionSecret: "secret-token",
        userStore,
        userWorkspaceStore,
      });
      const server = http.createServer(app);
      servers.push(server);
      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
      const replaceResponse = await fetch(`http://127.0.0.1:${address.port}/api/workspaces/user-created`, {
        method: "PUT",
        headers: { Cookie: cookiePair, "content-type": "application/json" },
        body: JSON.stringify({ workspaceDirs: [repoA] }),
      });
      expect(replaceResponse.status).toBe(200);

      const meResponse = await fetch(`http://127.0.0.1:${address.port}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      expect(meResponse.status).toBe(200);
      const meBody = (await meResponse.json()) as any;
      expect(meBody.workspaces).toEqual([allowedRoot]);

      // 额外校验：用户鉴权工作区仍由 userStore 维护，不应被 user-created API 覆盖。
      const storedUser = await userStore.getUserByUsername("alice");
      expect(storedUser?.workspaces).toEqual([allowedRoot]);
    } finally {
      process.env.CODEX_CWD = prevCwd;
      process.env.CODEX_ALLOWED_CWD_ROOTS = prevRoots;
    }
  });

  test("PUT auto-creates missing user-created workspace dirs within assigned roots", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevRoots = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspace-api-"));
    tmpDirs.push(tmpDir);
    const allowedRoot = path.join(tmpDir, "allowed-root");
    await fs.mkdir(allowedRoot, { recursive: true });
    const missingWorkspaceDir = path.join(allowedRoot, "repo-a", "nested");

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    try {
      const usersFilePath = path.join(tmpDir, "users.json");
      const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");
      const userStore = await createUserStore({ filePath: usersFilePath });
      await userStore.createUser({ username: "alice", password: "123456", role: "member" });
      await userStore.assignWorkspaces("alice", [allowedRoot]);
      const userWorkspaceStore = await createUserWorkspaceStore({ filePath: userWorkspacesFilePath });

      const app = createApp({
        sessionSecret: "secret-token",
        userStore,
        userWorkspaceStore,
      });
      const server = http.createServer(app);
      servers.push(server);
      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
      const replaceResponse = await fetch(`http://127.0.0.1:${address.port}/api/workspaces/user-created`, {
        method: "PUT",
        headers: { Cookie: cookiePair, "content-type": "application/json" },
        body: JSON.stringify({ workspaceDirs: [missingWorkspaceDir] }),
      });
      expect(replaceResponse.status).toBe(200);

      const stat = await fs.stat(missingWorkspaceDir);
      expect(stat.isDirectory()).toBe(true);
    } finally {
      process.env.CODEX_CWD = prevCwd;
      process.env.CODEX_ALLOWED_CWD_ROOTS = prevRoots;
    }
  });

  test("PUT rejects workspace dirs outside assigned roots and does not create directories", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevRoots = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspace-api-"));
    tmpDirs.push(tmpDir);
    const allowedRoot = path.join(tmpDir, "allowed-root");
    await fs.mkdir(allowedRoot, { recursive: true });

    const disallowedRoot = path.join(tmpDir, "disallowed-root");
    const missingWorkspaceDir = path.join(disallowedRoot, "repo-b", "nested");

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    try {
      const usersFilePath = path.join(tmpDir, "users.json");
      const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");
      const userStore = await createUserStore({ filePath: usersFilePath });
      await userStore.createUser({ username: "alice", password: "123456", role: "member" });
      await userStore.assignWorkspaces("alice", [allowedRoot]);
      const userWorkspaceStore = await createUserWorkspaceStore({ filePath: userWorkspacesFilePath });

      const app = createApp({
        sessionSecret: "secret-token",
        userStore,
        userWorkspaceStore,
      });
      const server = http.createServer(app);
      servers.push(server);
      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
      const replaceResponse = await fetch(`http://127.0.0.1:${address.port}/api/workspaces/user-created`, {
        method: "PUT",
        headers: { Cookie: cookiePair, "content-type": "application/json" },
        body: JSON.stringify({ workspaceDirs: [missingWorkspaceDir] }),
      });
      expect(replaceResponse.status).toBe(403);

      await expect(fs.stat(missingWorkspaceDir)).rejects.toThrow();
    } finally {
      process.env.CODEX_CWD = prevCwd;
      process.env.CODEX_ALLOWED_CWD_ROOTS = prevRoots;
    }
  });
});
