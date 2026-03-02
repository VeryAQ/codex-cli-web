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

describe("/api/thread/submit", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(async () => {
    for (const key of ["CODEX_CWD", "CODEX_ALLOWED_CWD_ROOTS", "CODEX_APPROVAL_POLICY", "CODEX_SANDBOX_MODE"]) {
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

  test("member submit coerces unsafe approvalPolicy/sandbox", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;
    prevEnv.CODEX_APPROVAL_POLICY = process.env.CODEX_APPROVAL_POLICY;
    prevEnv.CODEX_SANDBOX_MODE = process.env.CODEX_SANDBOX_MODE;

    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submit-api-workspace-"));
    tmpDirs.push(workspaceRoot);
    process.env.CODEX_CWD = workspaceRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = workspaceRoot;
    // 设置成不安全默认值，确保 member 会回退到安全兜底。
    process.env.CODEX_APPROVAL_POLICY = "never";
    process.env.CODEX_SANDBOX_MODE = "danger-full-access";

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submit-api-users-"));
    tmpDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.db") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [workspaceRoot]);

    const startTurnCalls: Array<{ threadId: string; text: string; opts: any }> = [];
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t-1", cwd: workspaceRoot }),
      startTurn: async (threadId: string, text: string, opts: any) => {
        startTurnCalls.push({ threadId, text, opts });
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
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/thread/submit`, {
      method: "POST",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({
        threadId: "t-1",
        text: "hi",
        approvalPolicy: "never",
        sandbox: "danger-full-access",
        clientMessageId: "c-1",
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body?.ok).toBe(true);

    expect(startTurnCalls).toHaveLength(1);
    expect(startTurnCalls[0]?.threadId).toBe("t-1");
    expect(startTurnCalls[0]?.text).toBe("hi");
    expect(startTurnCalls[0]?.opts?.approvalPolicy).toBe("on-request");
    expect(startTurnCalls[0]?.opts?.sandbox).toBe("workspace-write");
  });

  test("member cannot submit thread outside assigned workspaces", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submit-api-allowed-"));
    const outsideRoot = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submit-api-outside-"));
    tmpDirs.push(allowedRoot, outsideRoot);
    process.env.CODEX_CWD = allowedRoot;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedRoot},${outsideRoot}`;

    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submit-api-users-"));
    tmpDirs.push(usersDir);
    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.db") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedRoot]);

    const startTurnCalls: string[] = [];
    const codex = {
      readThread: async (_threadId: string) => ({ id: "t-outside", cwd: outsideRoot }),
      startTurn: async (threadId: string) => {
        startTurnCalls.push(threadId);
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
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/thread/submit`, {
      method: "POST",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ threadId: "t-outside", text: "hi" }),
    });

    expect(res.status).toBe(403);
    expect(startTurnCalls).toEqual([]);
  });
});

