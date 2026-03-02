import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";

type CodexThreadSummary = {
  id: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  modelProvider: string;
};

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
  const setCookie = loginResponse.headers.get("set-cookie");
  expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setCookie).split(";")[0];
}

function makeThreadSummary(input: Partial<CodexThreadSummary> & Pick<CodexThreadSummary, "id" | "cwd">): CodexThreadSummary {
  return {
    id: input.id,
    cwd: input.cwd,
    preview: input.preview ?? input.id,
    createdAt: input.createdAt ?? 1,
    updatedAt: input.updatedAt ?? 1,
    modelProvider: input.modelProvider ?? "openai",
  };
}

describe("thread list api", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(async () => {
    for (const key of ["CODEX_CWD", "CODEX_ALLOWED_CWD_ROOTS"]) {
      const previousValue = prevEnv[key];
      if (typeof previousValue === "string") process.env[key] = previousValue;
      else delete process.env[key];
    }

    for (const server of servers) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    servers.length = 0;

    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  test("member /api/thread/list only returns assigned workspace threads", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const allowedWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-allowed-"));
    const outsideWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-outside-"));
    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-users-"));
    tmpDirs.push(allowedWorkspace, outsideWorkspace, usersDir);
    process.env.CODEX_CWD = allowedWorkspace;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${allowedWorkspace},${outsideWorkspace}`;

    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [allowedWorkspace]);

    const codex = {
      listThreads: async () => [
        makeThreadSummary({ id: "t-allowed", cwd: `\\\\?\\${allowedWorkspace}` }),
        makeThreadSummary({ id: "t-outside", cwd: outsideWorkspace }),
      ],
    } as any;

    const app = createApp({ sessionSecret: "secret-token", userStore, codex });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
    const response = await fetch(`http://127.0.0.1:${address.port}/api/thread/list`, {
      headers: { Cookie: cookiePair },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.cwd).toBe(null);
    expect(Array.isArray(body.threads)).toBe(true);
    expect(body.threads.map((thread: any) => String(thread.id))).toEqual(["t-allowed"]);
    expect(String(body.threads[0]?.cwd ?? "")).toBe(allowedWorkspace);
  });

  test("member /api/thread/list?cwd only returns exact workspace and rejects unauthorized cwd", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const workspaceA = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-a-"));
    const workspaceB = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-b-"));
    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-users-"));
    tmpDirs.push(workspaceA, workspaceB, usersDir);
    process.env.CODEX_CWD = workspaceA;
    process.env.CODEX_ALLOWED_CWD_ROOTS = `${workspaceA},${workspaceB}`;

    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [workspaceA]);

    let listThreadsCallCount = 0;
    const codex = {
      listThreads: async () => {
        listThreadsCallCount += 1;
        return [
          makeThreadSummary({ id: "t-a", cwd: workspaceA }),
          makeThreadSummary({ id: "t-b", cwd: workspaceB }),
        ];
      },
    } as any;

    const app = createApp({ sessionSecret: "secret-token", userStore, codex });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
    const allowedResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/thread/list?cwd=${encodeURIComponent(workspaceA)}`,
      { headers: { Cookie: cookiePair } },
    );
    expect(allowedResponse.status).toBe(200);
    const allowedBody = (await allowedResponse.json()) as any;
    expect(allowedBody.threads.map((thread: any) => String(thread.id))).toEqual(["t-a"]);
    const allowedResponseCached = await fetch(
      `http://127.0.0.1:${address.port}/api/thread/list?cwd=${encodeURIComponent(workspaceA)}`,
      { headers: { Cookie: cookiePair } },
    );
    expect(allowedResponseCached.status).toBe(200);
    const allowedBodyCached = (await allowedResponseCached.json()) as any;
    expect(allowedBodyCached.threads.map((thread: any) => String(thread.id))).toEqual(["t-a"]);

    const deniedResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/thread/list?cwd=${encodeURIComponent(workspaceB)}`,
      { headers: { Cookie: cookiePair } },
    );
    expect(deniedResponse.status).toBe(403);
    const deniedBody = (await deniedResponse.json()) as any;
    expect(deniedBody.ok).toBe(false);
    expect(deniedBody.error).toBe("path_not_allowed");
    expect(listThreadsCallCount).toBe(1);
  });

  test("routing snapshot keeps member thread list within most specific workspace root", async () => {
    prevEnv.CODEX_CWD = process.env.CODEX_CWD;
    prevEnv.CODEX_ALLOWED_CWD_ROOTS = process.env.CODEX_ALLOWED_CWD_ROOTS;

    const parentWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-parent-"));
    const childWorkspace = path.join(parentWorkspace, "child");
    await fs.mkdir(childWorkspace, { recursive: true });
    const usersDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-thread-list-users-"));
    tmpDirs.push(parentWorkspace, usersDir);
    process.env.CODEX_CWD = parentWorkspace;
    process.env.CODEX_ALLOWED_CWD_ROOTS = parentWorkspace;

    const userStore = await createUserStore({ filePath: path.join(usersDir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    await userStore.createUser({ username: "bob", password: "123456", role: "member" });
    await userStore.assignWorkspaces("alice", [parentWorkspace]);
    await userStore.assignWorkspaces("bob", [childWorkspace]);

    const codex = {
      listThreads: async () => [
        makeThreadSummary({ id: "t-parent", cwd: parentWorkspace }),
        makeThreadSummary({ id: "t-child", cwd: childWorkspace }),
      ],
    } as any;

    const app = createApp({ sessionSecret: "secret-token", userStore, codex });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });
    const response = await fetch(`http://127.0.0.1:${address.port}/api/thread/list`, {
      headers: { Cookie: cookiePair },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.threads.map((thread: any) => String(thread.id))).toEqual(["t-parent"]);
  });
});
