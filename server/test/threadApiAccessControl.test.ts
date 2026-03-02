import http from "node:http";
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

describe("thread api access control", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(async () => {
    for (const key of ["CODEX_CWD", "CODEX_ALLOWED_CWD_ROOTS"]) {
      const prev = prevEnv[key];
      if (typeof prev === "string") process.env[key] = prev;
      else delete process.env[key];
    }

    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;

    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  test("member cannot archive thread outside assigned workspaces", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-api-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-api-outside-"));
    tmpDirs.push(allowedRoot, outsideRoot);

    // 全局安全边界包含 outsideRoot：此用例验证“用户分配 workspaces”仍能限制越权线程操作。
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-api-users-"));
    tmpDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    // 记录 codex 是否被调用：越权时不应触发写操作。
    const archiveCalls: string[] = [];
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t-outside", cwd: outsideRoot }),
      archiveThread: async ({ threadId }: { threadId: string }) => {
        archiveCalls.push(threadId);
        return {};
      },
    } as any;

    const app = createApp({ sessionSecret: "secret-token", userStore, codex });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(addr.port, { username: "alice", password: "123456" });
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/thread/archive`, {
      method: "POST",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ threadId: "t-outside" }),
    });
    expect(res.status).toBe(403);
    expect(archiveCalls).toEqual([]);
  });
});

