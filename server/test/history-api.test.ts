import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME, createSessionCookieValue } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";
import { createSqliteHistoryStore } from "../src/history/sqlite/sqliteHistoryStore";

/**
 * 记录原始环境变量，保证每个用例后恢复。
 */
const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];

afterEach(async () => {
  process.env = { ...ORIGINAL_ENV };
  for (const tempDirPath of tempDirs.splice(0, tempDirs.length)) {
    await fs.rm(tempDirPath, { recursive: true, force: true });
  }
});

describe("history api", () => {
  test("GET /history/threads/:threadId/messages works as a legacy alias for /api/history", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-legacy-alias-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-legacy-alias-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => []),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/history/threads/t1/messages?limit=2`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as any;
      expect(body.ok).toBe(true);
      expect(body.items).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages caches thread access checks (避免重复 codex.readThread)", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-access-cache-root-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-access-cache-users-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => []),
    };

    const codex = {
      readThread: vi.fn(async (_threadId: string) => ({ id: "t1", cwd: allowedRoot })),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const headers = { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` };

      const res1 = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages`, { headers });
      expect(res1.status).toBe(200);
      await res1.json();

      const res2 = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages`, { headers });
      expect(res2.status).toBe(200);
      await res2.json();

      expect(codex.readThread).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages defaults limit=2 (UA 边界计数)", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-default-limit-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-default-limit-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      // listMessages：返回值不重要，本用例主要验证默认 limit 的入参。
      listMessages: vi.fn(() => []),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      expect(response.status).toBe(200);
      await response.json();
      expect(historyQuery.listMessages).toHaveBeenCalledWith({
        threadId: "t1",
        limit: 2,
        beforeTs: null,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages default limit follows CODEX_WEB_HISTORY_PAGE_LIMIT", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-default-limit-env-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;
    process.env.CODEX_WEB_HISTORY_PAGE_LIMIT = "7";

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-default-limit-env-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      // listMessages：返回值不重要，本用例主要验证默认 limit 的入参。
      listMessages: vi.fn(() => []),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      expect(response.status).toBe(200);
      await response.json();
      expect(historyQuery.listMessages).toHaveBeenCalledWith({
        threadId: "t1",
        limit: 7,
        beforeTs: null,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages returns persisted messages", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => [
        { id: "v2:u-turn-1:item-1", role: "user", text: "hello", ts: 1, streaming: false },
        { id: "v2:s-turn-1:item-2", role: "system", text: "system", ts: 2, streaming: false },
        { id: "v2:a-turn-1:item-3", role: "assistant", text: "world", ts: 3, streaming: false },
      ]),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/history/threads/t1/messages?limit=2`,
        { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } },
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      // limit 语义：只按 user/assistant 边界计数，夹在边界之间的 system 也会返回，因此 items.length 可能大于 limit。
      expect(body.items).toHaveLength(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages returns 500 when history query throws (避免未处理异常导致进程退出)", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-worker-closed-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-worker-closed-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(async () => {
        throw new Error("history query failed");
      }),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      expect(response.status).toBe(500);

      const body = (await response.json().catch(() => ({}))) as any;
      expect(body?.ok).toBe(false);
      expect(body?.error).toBe("request_failed");
      expect(String(body?.details ?? "")).toContain("history query failed");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages falls back to sqlite when history worker is closed", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-worker-closed-fallback-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const historyDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-db-worker-closed-fallback-"));
    tempDirs.push(historyDir);
    const historyDbPath = path.join(historyDir, "history.db");
    process.env.CODEX_WEB_HISTORY_DB_PATH = historyDbPath;

    const historyStore = createSqliteHistoryStore({ dbPath: historyDbPath });
    try {
      historyStore.upsertMessage({
        threadId: "t1",
        messageId: "v2:u-turn-1:item-1",
        role: "user",
        messageType: "text",
        status: "done",
        finalText: "hello",
        startedAtMs: 100,
        finishedAtMs: 100,
        createdAtMs: 100,
        updatedAtMs: 100,
      });
      historyStore.upsertMessage({
        threadId: "t1",
        messageId: "v2:a-turn-1:item-2",
        role: "assistant",
        messageType: "text",
        status: "done",
        finalText: "world",
        startedAtMs: 200,
        finishedAtMs: 200,
        createdAtMs: 200,
        updatedAtMs: 200,
      });
    } finally {
      historyStore.close();
    }

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-worker-closed-fallback-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(async () => {
        throw new Error("history worker is closed");
      }),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/messages?limit=2`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      expect(response.status).toBe(200);

      const body = (await response.json()) as any;
      expect(body.ok).toBe(true);
      expect(body.items.map((item: any) => item.text)).toEqual(["world", "hello"]);
      expect(historyQuery.listMessages).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages keeps system history items", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-system-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-system-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => [
        {
          id: "v2:cmd-turn-1:cmd-1",
          role: "system",
          text: "$ echo hi\\nhi\\n",
          ts: 10,
          streaming: false,
        },
      ]),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/history/threads/t1/messages?limit=10`,
        { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } },
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        id: "v2:cmd-turn-1:cmd-1",
        role: "system",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages keeps fileChange system items", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-filechange-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-filechange-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => [
        {
          id: "v2:fc-turn-1:fc-1",
          role: "system",
          text: "文件变更",
          ts: 20,
          streaming: false,
          render: "diff",
          diff: {
            title: "文件变更",
            changes: [
              {
                path: "web/src/App.tsx",
                kind: "update",
                diff: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
              },
            ],
            output: "@@ -1,1 +1,1 @@\\n-old\\n+new\\n",
          },
        },
      ]),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/history/threads/t1/messages?limit=10`,
        { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } },
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        id: "v2:fc-turn-1:fc-1",
        role: "system",
        render: "diff",
        diff: {
          title: "文件变更",
        },
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/messages/:messageId/diff returns full diff details", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-filechange-detail-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-filechange-detail-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => []),
      getMessageDiff: vi.fn(() => ({
        title: "文件变更",
        changes: [
          {
            path: "web/src/App.tsx",
            kind: "update",
            diff: "@@ -1,1 +1,1 @@\n-old\n+new\n",
          },
        ],
        output: "@@ -1,1 +1,1 @@\n-old\n+new\n",
      })),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/history/threads/t1/messages/${encodeURIComponent("v2:fc-turn-1:fc-1")}/diff`,
        { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } },
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.ok).toBe(true);
      expect(body.diff?.title).toBe("文件变更");
      expect(body.diff?.changes?.[0]).toMatchObject({
        path: "web/src/App.tsx",
        kind: "update",
      });
      expect(String(body.diff?.changes?.[0]?.diff ?? "")).toContain("@@ -1,1 +1,1 @@");
      expect(String(body.diff?.output ?? "")).toContain("@@ -1,1 +1,1 @@");
      expect(historyQuery.getMessageDiff).toHaveBeenCalledWith({
        threadId: "t1",
        messageId: "v2:fc-turn-1:fc-1",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/file-changes returns diff summary items", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-file-changes-"));
    tempDirs.push(allowedRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = allowedRoot;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-file-changes-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => []),
      listThreadFileChanges: vi.fn(() => [
        {
          id: "v2:fc-turn-1:fc-1",
          role: "system",
          text: "文件变更",
          ts: 20,
          streaming: false,
          render: "diff",
          diff: { title: "文件变更", changes: [{ path: "a.ts", kind: "update", diff: "" }] },
        },
      ]),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: allowedRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/file-changes`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.ok).toBe(true);
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({ id: "v2:fc-turn-1:fc-1", render: "diff" });
      expect(historyQuery.listThreadFileChanges).toHaveBeenCalledWith("t1");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("GET /api/history/threads/:threadId/file-changes rejects when user lacks thread access", async () => {
    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-file-changes-deny-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-root-file-changes-deny-outside-"));
    tempDirs.push(allowedRoot, outsideRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-history-api-users-file-changes-deny-"));
    tempDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const historyQuery = {
      listMessages: vi.fn(() => []),
      listThreadFileChanges: vi.fn(() => []),
    };
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t1", cwd: outsideRoot }),
    } as any;

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      codex,
      historyQuery: historyQuery as any,
    } as any);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("expected address");

      const cookieValue = createSessionCookieValue(
        { username: "alice", role: "member" },
        "secret-token",
        Date.now(),
        60,
      );
      const response = await fetch(`http://127.0.0.1:${address.port}/api/history/threads/t1/file-changes`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });

      expect(response.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

});
