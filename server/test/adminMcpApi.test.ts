import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";

const ADMIN_CREDS = { username: "root", password: "newpass123" } as const;

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

/**
 * 登录并取回 cookie pair（`name=value`）供后续请求复用。
 */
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

async function seedAdminUser(store: Awaited<ReturnType<typeof createUserStore>>): Promise<void> {
  await store.createUser({ username: ADMIN_CREDS.username, password: ADMIN_CREDS.password, role: "admin" });
}

describe("admin mcp api", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tmpDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;

    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("admin can list/add/remove mcp servers; member is forbidden", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-users-"));
    tmpDirs.push(dir);
    const filePath = path.join(dir, "users.json");
    const userStore = await createUserStore({ filePath });
    await seedAdminUser(userStore);
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });

    const listCalls: number[] = [];
    const addCalls: Array<{ name: string; url: string }> = [];
    const removeCalls: string[] = [];

    // MCP stub：只记录调用，不依赖真实 codex 进程。
    const codexMcp = {
      listServers: async () => {
        listCalls.push(Date.now());
        return [{ name: "openaiDeveloperDocs", url: "https://example.com/mcp" }];
      },
      addUrlServer: async (input: { name: string; url: string }) => {
        addCalls.push({ name: input.name, url: input.url });
      },
      removeServer: async (input: { name: string }) => {
        removeCalls.push(input.name);
      },
    } as any;

    const app = createApp({ sessionSecret: "secret-token", userStore, codexMcp });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const adminCookie = await loginAndGetCookiePair(addr.port, ADMIN_CREDS);
    const memberCookie = await loginAndGetCookiePair(addr.port, { username: "alice", password: "123456" });

    const listRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/servers`, {
      headers: { Cookie: adminCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as any;
    expect(listBody.ok).toBe(true);
    expect(Array.isArray(listBody.servers)).toBe(true);
    expect(listCalls.length).toBe(1);

    const addRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/add`, {
      method: "POST",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "my-server", url: "https://example.com/mcp" }),
    });
    expect(addRes.status).toBe(200);
    expect(addCalls).toEqual([{ name: "my-server", url: "https://example.com/mcp" }]);

    const removeRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/remove`, {
      method: "POST",
      headers: { Cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "my-server" }),
    });
    expect(removeRes.status).toBe(200);
    expect(removeCalls).toEqual(["my-server"]);

    const memberListRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/servers`, {
      headers: { Cookie: memberCookie },
    });
    expect(memberListRes.status).toBe(403);

    const memberAddRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/add`, {
      method: "POST",
      headers: { Cookie: memberCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "blocked", url: "https://example.com/mcp" }),
    });
    expect(memberAddRes.status).toBe(403);

    const memberRemoveRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/mcp/remove`, {
      method: "POST",
      headers: { Cookie: memberCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "blocked" }),
    });
    expect(memberRemoveRes.status).toBe(403);
  });
});

