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

describe("admin-only apis", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;

    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
  });

  test("member cannot call /api/experimental/set", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const userStore = await createUserStore({ filePath: path.join(dir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });

    const configWrites: Array<{ keyPath: string; value: unknown }> = [];
    const codex = {
      setConfigValue: async ({ keyPath, value }: { keyPath: string; value: unknown }) => {
        configWrites.push({ keyPath, value });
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
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/experimental/set`, {
      method: "POST",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ name: "test-feature", enabled: true }),
    });
    expect(res.status).toBe(403);
    expect(configWrites).toEqual([]);
  });

  test("member cannot call /api/skills/set", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const userStore = await createUserStore({ filePath: path.join(dir, "users.json") });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });

    const skillWrites: Array<{ path: string; enabled: boolean }> = [];
    const codex = {
      setSkillEnabled: async ({ path: skillPath, enabled }: { path: string; enabled: boolean }) => {
        skillWrites.push({ path: skillPath, enabled });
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
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/skills/set`, {
      method: "POST",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ path: "/tmp/skill", enabled: true }),
    });
    expect(res.status).toBe(403);
    expect(skillWrites).toEqual([]);
  });
});

