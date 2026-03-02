import http from "http";
import { afterEach, describe, expect, test } from "vitest";
import { Server as SocketIoServer } from "socket.io";
import { io as createSocketIoClient } from "socket.io-client";
import { WebSocketServer } from "ws";
import { SESSION_COOKIE_NAME, createSessionCookieValue } from "../src/auth/session";
import { createSocketIoBridge, type SocketIoBridge } from "../src/ws/socketIoBridge";
import { WsHub } from "../src/ws/wsHub";

/**
 * 等待 Node 事件触发并返回一次性 Promise。
 */
function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

/**
 * 仅在 `/ws` 路径接管 upgrade，避免 ws 在 path 不匹配时返回 400 误伤 socket.io websocket upgrade。
 */
function attachWsUpgradeHandler(server: http.Server, wss: WebSocketServer) {
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      if (url.pathname !== "/ws") return;
    } catch {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });
}

describe("Socket.IO bridge", () => {
  /** 测试期间启动的 HTTP 服务列表。 */
  const servers: http.Server[] = [];
  /** 测试期间创建的 WsHub 列表。 */
  const hubs: WsHub[] = [];
  /** 测试期间创建的 Socket.IO 服务列表。 */
  const ioServers: SocketIoServer[] = [];
  /** 测试期间创建的 bridge 列表。 */
  const bridges: SocketIoBridge[] = [];

  afterEach(async () => {
    for (const bridge of bridges) bridge.dispose();
    bridges.length = 0;

    for (const ioServer of ioServers) {
      await ioServer.close();
    }
    ioServers.length = 0;

    for (const hub of hubs) hub.dispose();
    hubs.length = 0;

    for (const server of servers) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("disconnects Socket.IO client when auth cookie is missing", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    const ioServer = new SocketIoServer(server, { path: "/socket.io", transports: ["websocket", "polling"] });
    ioServers.push(ioServer);
    const bridge = createSocketIoBridge({
      ioServer,
      upstreamWsUrlFactory: ({ host, port }) => `ws://${host}:${port}/ws`,
    });
    bridges.push(bridge);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addressInfo = server.address();
    if (!addressInfo || typeof addressInfo === "string") throw new Error("expected tcp address");

    const client = createSocketIoClient(`http://127.0.0.1:${addressInfo.port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      reconnection: false,
    });

    const disconnectedReason = await new Promise<string>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for disconnect")), 2000);
      client.on("connect_error", (err) => {
        clearTimeout(timeoutId);
        resolve(`connect_error:${String(err?.message ?? err)}`);
      });
      client.on("disconnect", (reason) => {
        clearTimeout(timeoutId);
        resolve(String(reason));
      });
    });

    expect(disconnectedReason).toBeTruthy();
    client.close();
  });

  test("supports websocket transport when ws hub uses noServer upgrade handling", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ noServer: true });
    attachWsUpgradeHandler(server, wss);
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
    } as any;
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    const ioServer = new SocketIoServer(server, { path: "/socket.io", transports: ["websocket", "polling"] });
    ioServers.push(ioServer);
    const bridge = createSocketIoBridge({
      ioServer,
      upstreamWsUrlFactory: ({ host, port }) => `ws://${host}:${port}/ws`,
    });
    bridges.push(bridge);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addressInfo = server.address();
    if (!addressInfo || typeof addressInfo === "string") throw new Error("expected tcp address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const client = createSocketIoClient(`http://127.0.0.1:${addressInfo.port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: {
        Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
      },
    });

    await new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for connect")), 2000);
      client.on("connect_error", (err) => {
        clearTimeout(timeoutId);
        reject(new Error(`connect_error:${String(err?.message ?? err)}`));
      });
      client.on("connect", () => {
        clearTimeout(timeoutId);
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for ready")), 2000);
      client.on("message", (msg: any) => {
        if (msg?.type !== "ready") return;
        clearTimeout(timeoutId);
        resolve();
      });
    });

    client.close();
  });

  test("forwards message event bi-directionally between socket.io and ws hub", async () => {
    const server = http.createServer();
    servers.push(server);

    const wss = new WebSocketServer({ server, path: "/ws" });
    const codex = {
      onNotification: () => () => {},
      onServerRequest: () => {},
      listThreads: async () => [],
      resumeThread: async (threadId: string) => ({ id: threadId }),
      readThread: async (threadId: string) => ({ id: threadId, title: "demo", turns: [] }),
    } as any;
    const hub = new WsHub(wss, codex, "secret-token", () => ({}));
    hubs.push(hub);

    const ioServer = new SocketIoServer(server, { path: "/socket.io", transports: ["websocket", "polling"] });
    ioServers.push(ioServer);
    const bridge = createSocketIoBridge({
      ioServer,
      upstreamWsUrlFactory: ({ host, port }) => `ws://${host}:${port}/ws`,
    });
    bridges.push(bridge);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addressInfo = server.address();
    if (!addressInfo || typeof addressInfo === "string") throw new Error("expected tcp address");

    const cookieValue = createSessionCookieValue({ username: "admin" }, "secret-token", Date.now(), 60);
    const client = createSocketIoClient(`http://127.0.0.1:${addressInfo.port}`, {
      path: "/socket.io",
      transports: ["polling"],
      reconnection: false,
      extraHeaders: {
        Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}`,
      },
    });

    await new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for connect")), 2000);
      client.on("connect_error", (err) => {
        clearTimeout(timeoutId);
        reject(new Error(`connect_error:${String(err?.message ?? err)}`));
      });
      client.on("connect", () => {
        clearTimeout(timeoutId);
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for ready")), 2000);
      client.on("message", (msg: any) => {
        if (msg?.type !== "ready") return;
        clearTimeout(timeoutId);
        resolve();
      });
    });

    const openedThread = await new Promise<any>((resolve, reject) => {
      const timeoutId = setTimeout(() => reject(new Error("timeout waiting for thread_opened")), 2000);
      client.on("message", (msg: any) => {
        if (msg?.type !== "thread_opened") return;
        clearTimeout(timeoutId);
        resolve(msg);
      });
      client.emit("message", { type: "open_thread", threadId: "t-demo" });
    });

    expect(openedThread?.thread?.id).toBe("t-demo");
    client.close();
  });
});
