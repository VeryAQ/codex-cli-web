import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME, createSessionCookieValue } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";
import { WsHub } from "../src/ws/wsHub";
import { CodexAppServer } from "../src/codex/codexAppServer";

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

describe("multi-user workspace access", () => {
  const servers: http.Server[] = [];
  const hubs: WsHub[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    delete process.env.CODEX_CWD;
    delete process.env.CODEX_ALLOWED_CWD_ROOTS;
    for (const h of hubs) h.dispose();
    hubs.length = 0;
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  test("non-admin /api/cwd/suggest rejects outside assigned workspaces", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-outside-"));
    tmpDirs.push(allowedRoot, outsideRoot);
    await fs.mkdir(path.join(outsideRoot, "subdir"));

    // 全局允许范围包含 outsideRoot：旧逻辑会放行；新逻辑应按用户 workspaces 限制。
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const app = createApp({ sessionSecret: "secret-token", userStore });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(addr.port, { username: "alice", password: "123456" });
    // 这里传入 `outsideRoot/`，确保服务端会尝试 list outsideRoot 本身，而不是其父目录。
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/cwd/suggest?q=${encodeURIComponent(`${outsideRoot}${path.sep}`)}`, {
      headers: { Cookie: cookiePair },
    });
    expect(res.status).toBe(403);
  });

  test("non-admin open_thread rejects cwd outside assigned workspaces", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-outside-"));
    tmpDirs.push(allowedRoot, outsideRoot);

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    // 只要不会被调用即可；越权应在启动线程前拦截。
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startThread: async () => ({ id: "t1", cwd: outsideRoot }),
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1", cwd: outsideRoot, turns: [] }),
    } as unknown as CodexAppServer;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "alice" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

    try {
      const readyP = new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout waiting for ready")), 2000);
        ws.on("message", (data) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== "ready") return;
          clearTimeout(t);
          resolve();
        });
      });
      await once(ws as any, "open");
      await readyP;

      const outcomeP = new Promise<any>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout waiting for open_thread outcome")), 2000);
        ws.on("message", (data) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== "error" && msg.type !== "thread_opened") return;
          clearTimeout(t);
          resolve(msg);
        });
      });

      ws.send(JSON.stringify({ type: "open_thread", cwd: outsideRoot }));
      const outcome = await outcomeP;
      expect(outcome.type).toBe("error");
      expect(String(outcome.message)).toContain("cwd not allowed");
    } finally {
      ws.close();
    }
  });

  test("non-admin list_threads only returns assigned workspace threads", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-outside-"));
    tmpDirs.push(allowedRoot, outsideRoot);

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [
        { id: "t-allowed", preview: "", createdAt: 1, updatedAt: 1, cwd: allowedRoot, modelProvider: "test" },
        { id: "t-outside", preview: "", createdAt: 1, updatedAt: 1, cwd: outsideRoot, modelProvider: "test" },
      ],
      startThread: async () => ({ id: "t1", cwd: outsideRoot }),
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1", cwd: outsideRoot, turns: [] }),
    } as unknown as CodexAppServer;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "alice" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

    const waitFor = (type: string) =>
      new Promise<any>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 2000);
        const onMessage = (data: any) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== type) return;
          clearTimeout(t);
          ws.off("message", onMessage);
          resolve(msg);
        };
        ws.on("message", onMessage);
      });

    try {
      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;

      const threadsP = waitFor("threads");
      ws.send(JSON.stringify({ type: "list_threads" }));
      const threadsMsg = await threadsP;
      expect(threadsMsg.threads.map((thread: any) => String(thread.id))).toEqual(["t-allowed"]);
    } finally {
      ws.close();
    }
  });
});
