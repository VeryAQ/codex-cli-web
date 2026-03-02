import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, test, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { WsHub } from "../src/ws/wsHub";
import { SESSION_COOKIE_NAME, createSessionCookieValue } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

describe("WsHub", () => {
  const servers: http.Server[] = [];
  const hubs: WsHub[] = [];
  afterEach(async () => {
    for (const h of hubs) h.dispose();
    hubs.length = 0;
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("rejects connections without an auth cookie", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);

    const closed = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout waiting for close")), 2000);
      ws.on("close", (code, reason) => {
        clearTimeout(t);
        resolve({ code, reason: reason.toString("utf8") });
      });
    });

    expect(closed.code).toBe(1008);
    ws.close();
  });

  test("accepts connections even when Origin is non-local (auth cookie still required)", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Origin: "http://evil.example", Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

    const readyP = new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout waiting for ready")), 2000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type !== "ready") return;
        clearTimeout(t);
        resolve(msg);
      });
    });
    await once(ws as any, "open");
    const msg = await readyP;

    expect(msg.type).toBe("ready");
    ws.close();
  });

  test("sends an error message when a client request handler throws", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      resumeThread: async () => {
        throw new Error("boom");
      },
      readThread: async () => ({}),
    } as any;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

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

    ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));

    const msg = await new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout waiting for error")), 2000);
      ws.on("message", (data) => {
        const parsed = JSON.parse(String(data));
        if (parsed.type !== "error") return;
        clearTimeout(t);
        resolve(parsed);
      });
    });

    expect(msg.type).toBe("error");
    expect(String(msg.message ?? "")).toContain("open_thread failed");
    expect(String(msg.details ?? "")).toContain("boom");
    ws.close();
  });

  test("persists codex notification before broadcasting event", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    let notificationHandler: ((notification: any) => void) | null = null;
    const codex = {
      onNotification: (handler: (notification: any) => void) => {
        notificationHandler = handler;
        return () => {};
      },
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;
    const historyIngest = {
      recordCodexEvent: vi.fn(async () => {}),
      flushAndClose: vi.fn(async () => {}),
    };

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { historyIngest });
    hubs.push(hub);

    if (!notificationHandler) throw new Error("expected notification handler");
    notificationHandler({
      method: "item/agentMessage/delta",
      params: {
        threadId: "t1",
        turnId: "turn-1",
        itemId: "item-1",
        delta: "hello",
      },
    });

    expect(historyIngest.recordCodexEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        method: "item/agentMessage/delta",
      }),
    );
  });

  test("only broadcasts codex notifications to users who can access the thread cwd", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-event-allowed-"));
    const outsideRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-event-outside-"));

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const userDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-event-users-"));
    const userStore = await createUserStore({ filePath: path.join(userDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.createUser({ username: "bob", password: "123456", role: "member" });
    await userStore.createUser({ username: "eve", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);
    await userStore.assignWorkspaces("bob", [allowedRoot]);
    await userStore.assignWorkspaces("eve", [outsideRoot]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    let notificationHandler: ((n: any) => void) | null = null;
    const codex = {
      onNotification: (handler: (n: any) => void) => {
        notificationHandler = handler;
        return () => {};
      },
      onServerRequest: () => {},
      listThreads: async () => [],
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const sockets: WebSocket[] = [];
    const connect = async (username: string) => {
      const cookieValue = createSessionCookieValue({ username }, "secret-token", Date.now(), 60);
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      sockets.push(ws);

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

      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;
      return { ws, waitFor };
    };

    const expectNoMessage = (ws: WebSocket, type: string, timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        const onMessage = (data: any) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== type) return;
          cleanup();
          reject(new Error(`unexpected message: ${type}`));
        };
        const t = setTimeout(() => {
          cleanup();
          resolve();
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(t);
          ws.off("message", onMessage);
        };
        ws.on("message", onMessage);
      });

    try {
      // 先连接无权限用户，确保不会因为“连接顺序”误通过。
      const eve = await connect("eve");
      const alice = await connect("alice");
      const bob = await connect("bob");

      if (!notificationHandler) throw new Error("expected notification handler");

      const aliceEventP = alice.waitFor("chat_ops");
      const bobEventP = bob.waitFor("chat_ops");
      const noEveEventP = expectNoMessage(eve.ws, "chat_ops", 50);

      notificationHandler({
        method: "item/agentMessage/delta",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-1",
          delta: "hello",
        },
      });

      await Promise.all([aliceEventP, bobEventP, noEveEventP]);
    } finally {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      if (typeof prevCwd === "string") process.env.CODEX_CWD = prevCwd;
      else delete process.env.CODEX_CWD;
      if (typeof prevAllowed === "string") process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
      else delete process.env.CODEX_ALLOWED_CWD_ROOTS;

      await fs.promises.rm(userDir, { recursive: true, force: true });
      await fs.promises.rm(allowedRoot, { recursive: true, force: true });
      await fs.promises.rm(outsideRoot, { recursive: true, force: true });
    }
  });

  test("does not broadcast codex notifications from a nested workspace to parent workspace users", async () => {
    const rootWorkspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-event-root-"));
    const nestedWorkspace = path.join(rootWorkspace, "gx");
    await fs.promises.mkdir(nestedWorkspace, { recursive: true });

    const userDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-event-users-"));
    const userStore = await createUserStore({ filePath: path.join(userDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.createUser({ username: "bob", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [rootWorkspace]);
    await userStore.assignWorkspaces("bob", [nestedWorkspace]);
    const aliceStored = await userStore.getUserByUsername("alice");
    const bobStored = await userStore.getUserByUsername("bob");
    expect(aliceStored?.workspaces).toEqual([rootWorkspace]);
    expect(bobStored?.workspaces).toEqual([nestedWorkspace]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    let notificationHandler: ((n: any) => void) | null = null;
    const codex = {
      onNotification: (handler: (n: any) => void) => {
        notificationHandler = handler;
        return () => {};
      },
      onServerRequest: () => {},
      listThreads: async () => [],
      readThread: async (_threadId: string) => ({ id: "t1", cwd: nestedWorkspace }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const sockets: WebSocket[] = [];
    const connect = async (username: string) => {
      const cookieValue = createSessionCookieValue({ username }, "secret-token", Date.now(), 60);
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      sockets.push(ws);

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

      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;
      return { ws, waitFor };
    };

    const expectNoMessage = (ws: WebSocket, type: string, timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        const onMessage = (data: any) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== type) return;
          cleanup();
          reject(new Error(`unexpected message: ${type}`));
        };
        const t = setTimeout(() => {
          cleanup();
          resolve();
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(t);
          ws.off("message", onMessage);
        };
        ws.on("message", onMessage);
      });

    try {
      const alice = await connect("alice");
      const bob = await connect("bob");

      if (!notificationHandler) throw new Error("expected notification handler");

      const wsUsers = Array.from(((hub as any).wsUser?.values?.() as Iterable<any>) ?? []);
      const aliceWsUser = wsUsers.find((u) => u?.username === "alice");
      const bobWsUser = wsUsers.find((u) => u?.username === "bob");
      expect(aliceWsUser?.workspaces).toEqual([path.resolve(rootWorkspace)]);
      expect(bobWsUser?.workspaces).toEqual([path.resolve(nestedWorkspace)]);

      const bobEventP = bob.waitFor("chat_ops");
      const noAliceEventP = expectNoMessage(alice.ws, "chat_ops", 50);

      notificationHandler({
        method: "item/agentMessage/delta",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-1",
          delta: "hello",
        },
      });

      await Promise.all([bobEventP, noAliceEventP]);
    } finally {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      await fs.promises.rm(userDir, { recursive: true, force: true });
      await fs.promises.rm(rootWorkspace, { recursive: true, force: true });
    }
  });

  test("does not broadcast user_input_required from a nested workspace to parent workspace users", async () => {
    const rootWorkspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-approval-root-"));
    const nestedWorkspace = path.join(rootWorkspace, "gx");
    await fs.promises.mkdir(nestedWorkspace, { recursive: true });

    const userDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-approval-users-"));
    const userStore = await createUserStore({ filePath: path.join(userDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.createUser({ username: "bob", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [rootWorkspace]);
    await userStore.assignWorkspaces("bob", [nestedWorkspace]);
    const aliceStored = await userStore.getUserByUsername("alice");
    const bobStored = await userStore.getUserByUsername("bob");
    expect(aliceStored?.workspaces).toEqual([rootWorkspace]);
    expect(bobStored?.workspaces).toEqual([nestedWorkspace]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (handler: (req: any) => Promise<unknown>) => {
        serverRequestHandler = handler;
      },
      listThreads: async () => [],
      readThread: async (_threadId: string) => ({ id: "t1", cwd: nestedWorkspace }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const sockets: WebSocket[] = [];
    const connect = async (username: string) => {
      const cookieValue = createSessionCookieValue({ username }, "secret-token", Date.now(), 60);
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      sockets.push(ws);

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

      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;
      return { ws, waitFor };
    };

    const expectNoMessage = (ws: WebSocket, type: string, timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        const onMessage = (data: any) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== type) return;
          cleanup();
          reject(new Error(`unexpected message: ${type}`));
        };
        const t = setTimeout(() => {
          cleanup();
          resolve();
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(t);
          ws.off("message", onMessage);
        };
        ws.on("message", onMessage);
      });

    try {
      const alice = await connect("alice");
      const bob = await connect("bob");

      if (!serverRequestHandler) throw new Error("expected server request handler");

      const bobApprovalP = bob.waitFor("user_input_required");
      const noAliceApprovalP = expectNoMessage(alice.ws, "user_input_required", 50);

      const reqP = serverRequestHandler({
        id: 1,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "t1", turnId: "turn-1", itemId: "item-1" },
      });

      const [bobApproval] = await Promise.all([bobApprovalP, noAliceApprovalP]);
      expect(bobApproval.requestId).toBe(1);

      const bobResolvedP = bob.waitFor("user_input_resolved");
      const noAliceResolvedP = expectNoMessage(alice.ws, "user_input_resolved", 50);
      bob.ws.send(JSON.stringify({ type: "respond_user_input", requestId: 1, response: { decision: "acceptForSession" } }));

      await expect(reqP).resolves.toEqual({ decision: "acceptForSession" });
      const bobResolved = await bobResolvedP;
      await noAliceResolvedP;
      expect(bobResolved.requestId).toBe(1);
      expect(String(bobResolved.threadId)).toBe("t1");
    } finally {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      await fs.promises.rm(userDir, { recursive: true, force: true });
      await fs.promises.rm(rootWorkspace, { recursive: true, force: true });
    }
  });

  test("broadcasts user_input_required to all connected users who can access the thread cwd", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-approval-allowed-"));
    const outsideRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-approval-outside-"));

    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const userDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-approval-users-"));
    const userStore = await createUserStore({ filePath: path.join(userDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.createUser({ username: "bob", password: "123456", role: "member" });
    await userStore.createUser({ username: "eve", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);
    await userStore.assignWorkspaces("bob", [allowedRoot]);
    await userStore.assignWorkspaces("eve", [outsideRoot]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (handler: (req: any) => Promise<unknown>) => {
        serverRequestHandler = handler;
      },
      listThreads: async () => [],
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { userStore });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const sockets: WebSocket[] = [];
    const connect = async (username: string) => {
      const cookieValue = createSessionCookieValue({ username }, "secret-token", Date.now(), 60);
      const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      sockets.push(ws);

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

      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;
      return { ws, waitFor };
    };

    const expectNoMessage = (ws: WebSocket, type: string, timeoutMs: number) =>
      new Promise<void>((resolve, reject) => {
        const onMessage = (data: any) => {
          const msg = JSON.parse(String(data));
          if (msg.type !== type) return;
          cleanup();
          reject(new Error(`unexpected message: ${type}`));
        };
        const t = setTimeout(() => {
          cleanup();
          resolve();
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(t);
          ws.off("message", onMessage);
        };
        ws.on("message", onMessage);
      });

    try {
      const eve = await connect("eve");
      const alice = await connect("alice");
      const bob = await connect("bob");

      if (!serverRequestHandler) throw new Error("expected server request handler");

      const aliceApprovalP = alice.waitFor("user_input_required");
      const bobApprovalP = bob.waitFor("user_input_required");
      const noEveApprovalP = expectNoMessage(eve.ws, "user_input_required", 50);

      const reqP = serverRequestHandler({
        id: 1,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "t1", turnId: "turn-1", itemId: "item-1" },
      });

      const [aliceApproval, bobApproval] = await Promise.all([aliceApprovalP, bobApprovalP, noEveApprovalP]);

      expect(aliceApproval.requestId).toBe(1);
      expect(bobApproval.requestId).toBe(1);

      const bobResolvedP = bob.waitFor("user_input_resolved");
      alice.ws.send(JSON.stringify({ type: "respond_user_input", requestId: 1, response: { decision: "acceptForSession" } }));

      await expect(reqP).resolves.toEqual({ decision: "acceptForSession" });
      const resolved = await bobResolvedP;
      expect(resolved.requestId).toBe(1);
      expect(String(resolved.threadId)).toBe("t1");
    } finally {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      if (typeof prevCwd === "string") process.env.CODEX_CWD = prevCwd;
      else delete process.env.CODEX_CWD;
      if (typeof prevAllowed === "string") process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
      else delete process.env.CODEX_ALLOWED_CWD_ROOTS;

      await fs.promises.rm(userDir, { recursive: true, force: true });
      await fs.promises.rm(allowedRoot, { recursive: true, force: true });
      await fs.promises.rm(outsideRoot, { recursive: true, force: true });
    }
  });

  test("member cannot request never + danger-full-access via open_thread / submit", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;
    const prevApproval = process.env.CODEX_APPROVAL_POLICY;
    const prevSandbox = process.env.CODEX_SANDBOX_MODE;

    const allowedRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-policy-allowed-"));
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;
    process.env.CODEX_APPROVAL_POLICY = "on-request";
    process.env.CODEX_SANDBOX_MODE = "workspace-write";

    const userDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-ws-policy-users-"));
    const userStore = await createUserStore({ filePath: path.join(userDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const server = http.createServer();
    servers.push(server);
    const wss = new WebSocketServer({ server, path: "/ws" });

    let startThreadParams: any = null;
    let startTurnOpts: any = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startThread: async (params: any) => {
        startThreadParams = params;
        return { id: "t-new", cwd: allowedRoot, turns: [] };
      },
      startTurn: async (_threadId: string, _text: string, opts: any) => {
        startTurnOpts = opts;
        return {};
      },
      readThread: async (threadId: string) => ({ id: threadId, cwd: allowedRoot, turns: [] }),
    } as any;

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

      const openedP = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", approvalPolicy: "never", sandbox: "danger-full-access" }));
      const opened = await openedP;
      const threadId = String(opened?.thread?.id ?? "");
      expect(threadId).toBeTruthy();

      expect(startThreadParams?.approvalPolicy).not.toBe("never");
      expect(startThreadParams?.sandbox).not.toBe("danger-full-access");

      const ackP = waitFor("ack");
      ws.send(
        JSON.stringify({
          type: "submit",
          threadId,
          text: "hello",
          clientMessageId: "m1",
          approvalPolicy: "never",
          sandbox: "danger-full-access",
        }),
      );
      const ack = await ackP;
      expect(ack.ackType).toBe("submit");

      expect(startTurnOpts?.approvalPolicy).not.toBe("never");
      expect(startTurnOpts?.sandbox).not.toBe("danger-full-access");
    } finally {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
      if (typeof prevCwd === "string") process.env.CODEX_CWD = prevCwd;
      else delete process.env.CODEX_CWD;
      if (typeof prevAllowed === "string") process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
      else delete process.env.CODEX_ALLOWED_CWD_ROOTS;
      if (typeof prevApproval === "string") process.env.CODEX_APPROVAL_POLICY = prevApproval;
      else delete process.env.CODEX_APPROVAL_POLICY;
      if (typeof prevSandbox === "string") process.env.CODEX_SANDBOX_MODE = prevSandbox;
      else delete process.env.CODEX_SANDBOX_MODE;

      await fs.promises.rm(userDir, { recursive: true, force: true });
      await fs.promises.rm(allowedRoot, { recursive: true, force: true });
    }
  });

  test("list_threads with cwd only returns threads within workspace", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-list-threads-root-"));
    const workspaceA = path.join(tmpRoot, "a");
    const workspaceAChild = path.join(workspaceA, "child");
    const workspaceB = path.join(tmpRoot, "b");
    await fs.promises.mkdir(workspaceAChild, { recursive: true });
    await fs.promises.mkdir(workspaceB, { recursive: true });

    process.env.CODEX_CWD = tmpRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = tmpRoot;

    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [
        { id: "t-a", preview: "", createdAt: 1, updatedAt: 1, cwd: workspaceA, modelProvider: "test" },
        { id: "t-a-child", preview: "", createdAt: 1, updatedAt: 1, cwd: workspaceAChild, modelProvider: "test" },
        { id: "t-b", preview: "", createdAt: 1, updatedAt: 1, cwd: workspaceB, modelProvider: "test" },
      ],
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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
      ws.send(JSON.stringify({ type: "list_threads", cwd: workspaceA }));
      const threadsMsg = await threadsP;

      expect(Array.isArray(threadsMsg.threads)).toBe(true);
      expect(threadsMsg.threads.map((thread: any) => String(thread.id))).toEqual(["t-a"]);
    } finally {
      ws.terminate();
      if (typeof prevCwd === "string") process.env.CODEX_CWD = prevCwd;
      else delete process.env.CODEX_CWD;
      if (typeof prevAllowed === "string") process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
      else delete process.env.CODEX_ALLOWED_CWD_ROOTS;
      await fs.promises.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  test("pushes status snapshots over WS after ready", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;

    const getStatusSnapshot = () => ({
      codex: { pid: 123, running: true, ready: true, readyState: "ready" },
      codexTask: { busy: false, activeTurnCount: 0, activeThreads: [], activeByThread: {}, lastEventAtMs: null },
      ws: { clients: 1 },
    });

    const hub = new WsHub(wss, codex, "secret-token", getStatusSnapshot);
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

    const statusP = new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout waiting for status")), 2000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type !== "status") return;
        clearTimeout(t);
        resolve(msg);
      });
    });

    await once(ws as any, "open");
    const msg = await statusP;
    expect(msg.type).toBe("status");
    expect(msg.snapshot?.codexTask?.busy).toBe(false);
    ws.close();
  });

  test("terminates clients that stop responding to ping", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { heartbeatIntervalMs: 100 });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      autoPong: false,
    });

    const closed = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timeout waiting for close")), 2000);
      ws.on("close", (code, reason) => {
        clearTimeout(t);
        resolve({ code, reason: reason.toString("utf8") });
      });
    });

    // ws.terminate() does not perform a close handshake, so clients observe abnormal closure.
    expect(closed.code).toBe(1006);
  });

  test("interrupts active turns for a thread", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    let interrupted: Array<{ threadId: string; turnId: string }> = [];
    const interruptP = new Promise<void>((resolve) => {
      const tick = () => {
        if (interrupted.length >= 2) resolve();
        else setTimeout(tick, 10);
      };
      tick();
    });

    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      interruptTurn: async (threadId: string, turnId: string) => {
        interrupted = [...interrupted, { threadId, turnId }];
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), {
      getActiveTurnIds: () => ["turn-1", "turn-2"],
    });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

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

    ws.send(JSON.stringify({ type: "interrupt", threadId: "t1" }));
    await interruptP;

    expect(interrupted).toEqual([
      { threadId: "t1", turnId: "turn-1" },
      { threadId: "t1", turnId: "turn-2" },
    ]);

    ws.close();
  });

  test("falls back to interrupt latest thread turn when active turn tracker is empty", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const interrupted: Array<{ threadId: string; turnId: string }> = [];
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      readThread: async () => ({
        id: "t1",
        turns: [{ id: "turn-1", items: [] }, { id: "turn-2", items: [] }],
      }),
      interruptTurn: async (threadId: string, turnId: string) => {
        interrupted.push({ threadId, turnId });
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), {
      getActiveTurnIds: () => [],
    });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const ackP = waitFor("ack");
      ws.send(JSON.stringify({ type: "interrupt", threadId: "t1", clientMessageId: "i-fallback-1" }));
      await ackP;

      expect(interrupted).toEqual([{ threadId: "t1", turnId: "turn-2" }]);
    } finally {
      ws.terminate();
    }
  });

  test("acks submit and de-duplicates by clientMessageId", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    const started: Array<{ threadId: string; text: string }> = [];
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startTurn: async (threadId: string, text: string) => {
        started.push({ threadId, text });
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

    const readyP = waitFor("ready");
    await once(ws as any, "open");
    await readyP;

    ws.send(JSON.stringify({ type: "submit", threadId: "t1", text: "hello", clientMessageId: "m1" }));
    const ack1 = await waitFor("ack");
    expect(ack1.ackType).toBe("submit");
    expect(ack1.threadId).toBe("t1");
    expect(ack1.clientMessageId).toBe("m1");
    expect(started).toEqual([{ threadId: "t1", text: "hello" }]);

    ws.send(JSON.stringify({ type: "submit", threadId: "t1", text: "hello", clientMessageId: "m1" }));
    const ack2 = await waitFor("ack");
    expect(ack2.clientMessageId).toBe("m1");
    expect(started).toEqual([{ threadId: "t1", text: "hello" }]);

    ws.close();
  });

  test("submit error carries clientMessageId", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startTurn: async () => {
        throw new Error("submit exploded");
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const errorP = waitFor("error");
      ws.send(JSON.stringify({ type: "submit", threadId: "t1", text: "hello", clientMessageId: "m-err-1" }));
      const error = await errorP;

      expect(error.message).toContain("submit failed");
      expect(error.message).toContain("submit exploded");
      expect(error.clientMessageId).toBe("m-err-1");
    } finally {
      ws.terminate();
    }
  });

  test("auto-recovers submit when thread not found", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    const started: Array<{ threadId: string; text: string }> = [];
    let startTurnCalls = 0;
    let resumeCalls = 0;
    let readCalls = 0;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startTurn: async (threadId: string, text: string) => {
        startTurnCalls += 1;
        if (startTurnCalls === 1) throw new Error(`thread not found: ${threadId}`);
        started.push({ threadId, text });
      },
      resumeThread: async (threadId: string) => {
        resumeCalls += 1;
        return { id: threadId };
      },
      readThread: async (threadId: string) => {
        readCalls += 1;
        return { id: threadId, preview: "", createdAt: 0, updatedAt: 0, cwd: "", modelProvider: "", turns: [] };
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const openedP = waitFor("thread_opened");
      const ackP = waitFor("ack");
      ws.send(JSON.stringify({ type: "submit", threadId: "t1", text: "hello", clientMessageId: "m-recover-1" }));
      const [opened, ack] = await Promise.all([openedP, ackP]);

      expect(opened.thread?.id).toBe("t1");
      expect(ack.ackType).toBe("submit");
      expect(ack.threadId).toBe("t1");
      expect(ack.clientMessageId).toBe("m-recover-1");
      expect(startTurnCalls).toBe(2);
      expect(resumeCalls).toBe(1);
      expect(readCalls).toBe(1);
      expect(started).toEqual([{ threadId: "t1", text: "hello" }]);
    } finally {
      ws.terminate();
    }
  });

  test("acks open_thread and de-duplicates new thread creation by clientMessageId", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let startedThreads = 0;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      startThread: async () => {
        startedThreads += 1;
        return { id: "t-new", preview: "", createdAt: 0, updatedAt: 0, cwd: "", modelProvider: "" };
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const opened1P = waitFor("thread_opened");
      const ack1P = waitFor("ack");
      ws.send(JSON.stringify({ type: "open_thread", clientMessageId: "o1" }));
      const opened1 = await opened1P;
      const ack1 = await ack1P;

      expect(startedThreads).toBe(1);
      expect(opened1.thread?.id).toBe("t-new");
      expect(ack1.ackType).toBe("open_thread");
      expect(ack1.clientMessageId).toBe("o1");

      const opened2P = waitFor("thread_opened");
      const ack2P = waitFor("ack");
      ws.send(JSON.stringify({ type: "open_thread", clientMessageId: "o1" }));
      const opened2 = await opened2P;
      const ack2 = await ack2P;

      expect(startedThreads).toBe(1);
      expect(opened2.thread?.id).toBe("t-new");
      expect(ack2.clientMessageId).toBe("o1");
    } finally {
      ws.terminate();
    }
  });

  test("open_thread supports cwd override when within allowed roots", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-root-"));
    const subdir = path.join(tmpRoot, "project-a");
    await fs.promises.mkdir(subdir, { recursive: true });

    try {
      process.env.CODEX_CWD = tmpRoot;
      process.env.CODEX_ALLOWED_CWD_ROOTS = tmpRoot;

      const server = http.createServer();
      servers.push(server);

      const wss = new WebSocketServer({ server, path: "/ws" });

      let receivedCwd: string | null = null;
      const codex = {
        onNotification: () => () => {},
        onServerRequest: () => {},
        listThreads: async () => [],
        startThread: async (params: { cwd: string }) => {
          receivedCwd = params.cwd;
          return { id: "t-new", preview: "", createdAt: 0, updatedAt: 0, cwd: params.cwd, modelProvider: "" };
        },
      } as any;

      const hub = new WsHub(wss, codex, "secret-token", () => ({}));
      hubs.push(hub);

      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

        const openedP = waitFor("thread_opened");
        ws.send(JSON.stringify({ type: "open_thread", cwd: "project-a" }));
        await openedP;

        const expected = await fs.promises.realpath(subdir);
        expect(receivedCwd).toBe(expected);
      } finally {
        ws.terminate();
      }
    } finally {
      if (prevCwd === undefined) delete process.env.CODEX_CWD;
      else process.env.CODEX_CWD = prevCwd;
      if (prevAllowed === undefined) delete process.env.CODEX_ALLOWED_CWD_ROOTS;
      else process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
    }
  });

  test("open_thread rejects cwd outside allowed roots for non-admin", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-root-"));
    const outside = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-outside-"));

    try {
      process.env.CODEX_CWD = tmpRoot;
      process.env.CODEX_ALLOWED_CWD_ROOTS = tmpRoot;

      const server = http.createServer();
      servers.push(server);

      const wss = new WebSocketServer({ server, path: "/ws" });

      let startedThreads = 0;
      const codex = {
        onNotification: () => () => {},
        onServerRequest: () => {},
        listThreads: async () => [],
        startThread: async () => {
          startedThreads += 1;
          return { id: "t-new", preview: "", createdAt: 0, updatedAt: 0, cwd: "", modelProvider: "" };
        },
      } as any;

      const hub = new WsHub(wss, codex, "secret-token", () => ({}));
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

        const errP = waitFor("error");
        ws.send(JSON.stringify({ type: "open_thread", cwd: outside }));
        const err = await errP;

        expect(startedThreads).toBe(0);
        expect(String(err.message ?? "")).toContain("open_thread failed");
        expect(String(err.message ?? "")).toContain("cwd not allowed");
      } finally {
        ws.terminate();
      }
    } finally {
      if (prevCwd === undefined) delete process.env.CODEX_CWD;
      else process.env.CODEX_CWD = prevCwd;
      if (prevAllowed === undefined) delete process.env.CODEX_ALLOWED_CWD_ROOTS;
      else process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
    }
  });

  test("open_thread allows admin to use cwd outside allowed roots", async () => {
    const prevCwd = process.env.CODEX_CWD;
    const prevAllowed = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-root-"));
    const outside = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-outside-"));

    try {
      process.env.CODEX_CWD = tmpRoot;
      process.env.CODEX_ALLOWED_CWD_ROOTS = tmpRoot;

      const server = http.createServer();
      servers.push(server);

      const wss = new WebSocketServer({ server, path: "/ws" });

      let startedThreads = 0;
      let lastStartedCwd: string | null = null;
      const codex = {
        onNotification: () => () => {},
        onServerRequest: () => {},
        listThreads: async () => [],
        startThread: async (opts: any) => {
          startedThreads += 1;
          lastStartedCwd = String(opts?.cwd ?? "");
          return { id: "t-new", preview: "", createdAt: 0, updatedAt: 0, cwd: lastStartedCwd, modelProvider: "" };
        },
      } as any;

      const hub = new WsHub(wss, codex, "secret-token", () => ({}));
      hubs.push(hub);

      server.listen(0, "127.0.0.1");
      await once<void>(server, "listening");

      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

        const openedP = waitFor("thread_opened");
        ws.send(JSON.stringify({ type: "open_thread", cwd: outside }));
        await openedP;

        expect(startedThreads).toBe(1);
        const outsideReal = await fs.promises.realpath(outside).catch(() => outside);
        expect(lastStartedCwd).toBe(outsideReal);
      } finally {
        ws.terminate();
      }
    } finally {
      await fs.promises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(outside, { recursive: true, force: true }).catch(() => {});
      if (prevCwd === undefined) delete process.env.CODEX_CWD;
      else process.env.CODEX_CWD = prevCwd;
      if (prevAllowed === undefined) delete process.env.CODEX_ALLOWED_CWD_ROOTS;
      else process.env.CODEX_ALLOWED_CWD_ROOTS = prevAllowed;
    }
  });

  test("open_thread sends the latest page by default and supports load_thread_turns paging", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let readCalls = 0;
    const turns = Array.from({ length: 80 }, (_v, i) => ({ id: `turn-${i}`, items: [] }));
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => {
        readCalls += 1;
        return { id: "t1", preview: "", createdAt: 0, updatedAt: 0, cwd: "", modelProvider: "", turns };
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const openedP = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
      const opened = await openedP;

      expect(readCalls).toBe(1);
      expect(opened.thread?.id).toBe("t1");
      expect(opened.thread?.turnsTotal).toBe(80);
      // 默认只返回最新一页 turns（避免一次性推送全量历史）。
      expect(Array.isArray(opened.thread?.turns) ? opened.thread.turns.length : 0).toBe(2);
      expect(opened.thread?.turnsStart).toBe(78);
      expect(opened.thread?.turns?.[0]?.id).toBe("turn-78");
      expect(opened.thread?.turns?.[1]?.id).toBe("turn-79");

      const turnsP = waitFor("thread_turns");
      ws.send(JSON.stringify({ type: "load_thread_turns", threadId: "t1", before: 78, limit: 2 }));
      const older = await turnsP;

      expect(readCalls).toBe(1);
      expect(older.threadId).toBe("t1");
      expect(older.turnsTotal).toBe(80);
      expect(older.turnsStart).toBe(76);
      expect(Array.isArray(older.turns) ? older.turns.length : 0).toBe(2);
      expect(older.turns?.[0]?.id).toBe("turn-76");
      expect(older.turns?.[1]?.id).toBe("turn-77");
    } finally {
      ws.terminate();
    }
  });

  test("open_thread respects CODEX_WEB_OPEN_THREAD_TURNS_LIMIT", async () => {
    const prevLimit = process.env.CODEX_WEB_OPEN_THREAD_TURNS_LIMIT;
    process.env.CODEX_WEB_OPEN_THREAD_TURNS_LIMIT = "20";

    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let readCalls = 0;
    const turns = Array.from({ length: 30 }, (_v, i) => ({ id: `turn-${i}`, items: [] }));
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => {
        readCalls += 1;
        return { id: "t1", preview: "", createdAt: 0, updatedAt: 0, cwd: "", modelProvider: "", turns };
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const openedP = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
      const opened = await openedP;

      expect(readCalls).toBe(1);
      expect(opened.thread?.id).toBe("t1");
      expect(opened.thread?.turnsTotal).toBe(30);
      expect(opened.thread?.turnsStart).toBe(10);
      expect(Array.isArray(opened.thread?.turns) ? opened.thread.turns.length : 0).toBe(20);
      expect(opened.thread?.turns?.[0]?.id).toBe("turn-10");
      expect(opened.thread?.turns?.[19]?.id).toBe("turn-29");

      const turnsP = waitFor("thread_turns");
      ws.send(JSON.stringify({ type: "load_thread_turns", threadId: "t1", before: 10, limit: 5 }));
      const older = await turnsP;

      expect(readCalls).toBe(1);
      expect(older.threadId).toBe("t1");
      expect(older.turnsTotal).toBe(30);
      expect(older.turnsStart).toBe(5);
      expect(Array.isArray(older.turns) ? older.turns.length : 0).toBe(5);
      expect(older.turns?.[0]?.id).toBe("turn-5");
      expect(older.turns?.[4]?.id).toBe("turn-9");
    } finally {
      ws.terminate();
      if (prevLimit === undefined) delete process.env.CODEX_WEB_OPEN_THREAD_TURNS_LIMIT;
      else process.env.CODEX_WEB_OPEN_THREAD_TURNS_LIMIT = prevLimit;
    }
  });

  test("acks interrupt even when there are no active turns (and de-duplicates)", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    const interrupted: Array<{ threadId: string; turnId: string }> = [];
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      interruptTurn: async (threadId: string, turnId: string) => {
        interrupted.push({ threadId, turnId });
      },
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), {
      getActiveTurnIds: () => [],
    });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

      const ack1P = waitFor("ack");
      ws.send(JSON.stringify({ type: "interrupt", threadId: "t1", clientMessageId: "i1" }));
      const ack1 = await ack1P;
      expect(ack1.ackType).toBe("interrupt");
      expect(ack1.threadId).toBe("t1");
      expect(ack1.clientMessageId).toBe("i1");
      expect(interrupted).toEqual([]);

      const ack2P = waitFor("ack");
      ws.send(JSON.stringify({ type: "interrupt", threadId: "t1", clientMessageId: "i1" }));
      const ack2 = await ack2P;
      expect(ack2.clientMessageId).toBe("i1");
      expect(interrupted).toEqual([]);
    } finally {
      ws.terminate();
    }
  });

  test("forwards command execution approval requests to the thread owner and maps responses", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (h: (req: any) => Promise<unknown>) => {
        serverRequestHandler = h;
      },
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1" }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

    const readyP = waitFor("ready");
    await once(ws as any, "open");
    await readyP;

    try {
      const openedP = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
      await openedP;

      if (!serverRequestHandler) throw new Error("expected server request handler");

      const approvalP = waitFor("user_input_required");
      const reqP = serverRequestHandler({
        id: 1,
        method: "item/commandExecution/requestApproval",
        params: {
          thread_id: "t1",
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-1",
          proposedExecpolicyAmendment: ["allow:ls"],
        },
      });

      const ui = await approvalP;
      expect(ui.method).toBe("item/commandExecution/requestApproval");
      expect(ui.threadId).toBe("t1");

      ws.send(JSON.stringify({ type: "respond_user_input", requestId: 1, response: { decision: "acceptForSession" } }));
      await expect(reqP).resolves.toEqual({ decision: "acceptForSession" });

      const approvalP2 = waitFor("user_input_required");
      const reqP2 = serverRequestHandler({
        id: 2,
        method: "item/commandExecution/requestApproval",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-2",
          proposedExecpolicyAmendment: ["allow:rg"],
        },
      });

      await approvalP2;

      ws.send(
        JSON.stringify({
          type: "respond_user_input",
          requestId: 2,
          response: {
            decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["allow:rg"] } },
          },
        }),
      );
      await expect(reqP2).resolves.toEqual({
        decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["allow:rg"] } },
      });
    } finally {
      ws.terminate();
    }
  });

  test("forwards file change approval with full diff payload", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (handler: (req: any) => Promise<unknown>) => {
        serverRequestHandler = handler;
      },
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1" }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

    const readyP = waitFor("ready");
    await once(ws as any, "open");
    await readyP;

    try {
      const openedP = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
      await openedP;

      if (!serverRequestHandler) throw new Error("expected server request handler");

      const approvalP = waitFor("user_input_required");
      const reqP = serverRequestHandler({
        id: 1,
        method: "item/fileChange/requestApproval",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-1",
          details: "apply patch",
          changes: [
            {
              path: "web/src/App.tsx",
              kind: "update",
              diff: "@@ -1,1 +1,1 @@\n-old\n+new\n",
            },
          ],
        },
      });

      const ui = await approvalP;
      expect(ui.method).toBe("item/fileChange/requestApproval");
      expect(ui.threadId).toBe("t1");
      expect(ui.fileChanges).toEqual([
        {
          path: "web/src/App.tsx",
          kind: "update",
          diff: "@@ -1,1 +1,1 @@\n-old\n+new\n",
        },
      ]);
      expect(String((ui.params as any)?.details ?? "")).toBe("apply patch");
      expect(JSON.stringify(ui.params)).toContain("@@ -1,1 +1,1 @@");

      ws.send(JSON.stringify({ type: "respond_user_input", requestId: 1, response: { decision: "accept" } }));
      await expect(reqP).resolves.toEqual({ decision: "accept" });
    } finally {
      ws.terminate();
    }
  });

  test("persists user_input_required and user_input_resolved through history ingest", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (handler: (req: any) => Promise<unknown>) => {
        serverRequestHandler = handler;
      },
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1" }),
    } as any;
    const historyIngest = {
      recordCodexEvent: vi.fn(async () => {}),
      flushAndClose: vi.fn(async () => {}),
    };

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { historyIngest });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
    });

    const waitFor = (type: string) =>
      new Promise<any>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 2000);
        const onMessage = (data: any) => {
          const message = JSON.parse(String(data));
          if (message.type !== type) return;
          clearTimeout(timeout);
          ws.off("message", onMessage);
          resolve(message);
        };
        ws.on("message", onMessage);
      });

    const readyPromise = waitFor("ready");
    await once(ws as any, "open");
    await readyPromise;

    try {
      const openedPromise = waitFor("thread_opened");
      ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
      await openedPromise;

      if (!serverRequestHandler) throw new Error("expected server request handler");

      const requiredPromise = waitFor("user_input_required");
      const reqPromise = serverRequestHandler({
        id: 101,
        method: "item/commandExecution/requestApproval",
        params: {
          threadId: "t1",
          turnId: "turn-1",
          itemId: "cmd-1",
          command: "npm test",
        },
      });
      await requiredPromise;

      const resolvedPromise = waitFor("user_input_resolved");
      ws.send(
        JSON.stringify({
          type: "respond_user_input",
          requestId: 101,
          response: { decision: "acceptForSession" },
        }),
      );
      await expect(reqPromise).resolves.toEqual({ decision: "acceptForSession" });
      const resolvedMessage = await resolvedPromise;
      expect(resolvedMessage.method).toBe("item/commandExecution/requestApproval");
      expect(resolvedMessage.response).toEqual({ decision: "acceptForSession" });
      expect(resolvedMessage.requestParams).toBeTruthy();
      expect(resolvedMessage.requestParams).toMatchObject({
        threadId: "t1",
      });

      expect(historyIngest.recordCodexEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "t1",
          method: "web/user_input_required",
        }),
      );
      expect(historyIngest.recordCodexEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "t1",
          method: "web/user_input_resolved",
        }),
      );
    } finally {
      ws.terminate();
    }
  });

  test("keeps pending user input across disconnect and allows reconnect to respond", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (h: (req: any) => Promise<unknown>) => {
        serverRequestHandler = h;
      },
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1" }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);

    const connect = async () => {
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
      const readyP = waitFor("ready");
      await once(ws as any, "open");
      await readyP;
      return { ws, waitFor };
    };

    const c1 = await connect();
    const openedP = c1.waitFor("thread_opened");
    c1.ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
    await openedP;

    if (!serverRequestHandler) throw new Error("expected server request handler");

    const approvalP = c1.waitFor("user_input_required");
    const reqP = serverRequestHandler({
      id: 1,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "t1", turnId: "turn-1", itemId: "item-1" },
    });
    await approvalP;

    const closed1P = once<void>(c1.ws as any, "close");
    c1.ws.terminate();
    await closed1P;

    const notResolved = await Promise.race([
      reqP.then(() => "resolved", () => "rejected"),
      new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 50)),
    ]);
    expect(notResolved).toBe("timeout");

    const c2 = await connect();
    const approval2P = c2.waitFor("user_input_required");
    const ui2 = await approval2P;
    expect(ui2.requestId).toBe(1);

    c2.ws.send(JSON.stringify({ type: "respond_user_input", requestId: 1, response: { decision: "acceptForSession" } }));
    await expect(reqP).resolves.toEqual({ decision: "acceptForSession" });

    c2.ws.close();
  });

  test("auto-declines pending user input after timeout while user is offline", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });

    let serverRequestHandler: ((req: any) => Promise<unknown>) | null = null;
    const codex = {
      onNotification: () => () => {},
      onServerRequest: (h: (req: any) => Promise<unknown>) => {
        serverRequestHandler = h;
      },
      listThreads: async () => [],
      resumeThread: async () => ({ id: "t1" }),
      readThread: async () => ({ id: "t1" }),
    } as any;

    const hub = new WsHub(wss, codex, "secret-token", () => ({}), { pendingTimeoutMs: 50 });
    hubs.push(hub);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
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

    const readyP = waitFor("ready");
    await once(ws as any, "open");
    await readyP;

    const openedP = waitFor("thread_opened");
    ws.send(JSON.stringify({ type: "open_thread", threadId: "t1" }));
    await openedP;

    if (!serverRequestHandler) throw new Error("expected server request handler");

    const approvalP = waitFor("user_input_required");
    const reqP = serverRequestHandler({
      id: 1,
      method: "item/commandExecution/requestApproval",
      params: { threadId: "t1", turnId: "turn-1", itemId: "item-1" },
    });
    await approvalP;

    const closedP = once<void>(ws as any, "close");
    ws.terminate();
    await closedP;

    const notResolved = await Promise.race([
      reqP.then(() => "resolved", () => "rejected"),
      new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 20)),
    ]);
    expect(notResolved).toBe("timeout");

    await expect(reqP).resolves.toEqual({ decision: "decline" });
  });

  // Image upload is handled via HTTP and surfaced to Codex as plain text + local path in the prompt.
});
