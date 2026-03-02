import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";
import { createUserStore } from "../src/auth/userStore";
import { createAuthDb } from "../src/auth/sqlite/authDb";
import { createUserSettingsStore } from "../src/settings/userSettingsStore";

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

  const setCookieHeader = loginResponse.headers.get("set-cookie");
  expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setCookieHeader).split(";")[0];
}

describe("user settings api", () => {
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

  test("PUT persists settings and GET returns saved settings", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-settings-api-"));
    tmpDirs.push(tmpDir);
    const authDbPath = path.join(tmpDir, "auth.db");
    const authDb = createAuthDb({ dbPath: authDbPath });

    const userStore = await createUserStore({ authDb });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    const userSettingsStore = await createUserSettingsStore({ authDb });

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      userSettingsStore,
    });

    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });

    const nextSettings = {
      locale: "en-US",
      theme: "dark",
      accentColor: "#556677",
      backgroundColor: "#0f172a",
      sidebarCollapsed: false,
      compactView: false,
      threadNameOverrides: { thread1: "我的线程" },
      threadModelOverrides: { thread1: { model: "gpt-5", reasoningEffort: "high" } },
      webModelDefaults: { model: "gpt-5", reasoningEffort: "medium" },
      customModels: ["gpt-5", "o3-mini"],
      threadPermissionsOverrides: { thread1: { approvalPolicy: "on-request", sandbox: "workspace-write" } },
      threadCollaborationOverrides: {
        thread1: {
          mode: "default",
          settings: { model: "gpt-5", developer_instructions: null, reasoning_effort: "high" },
        },
      },
      defaultWorkspace: "/repo/a",
    };

    const putResponse = await fetch(`http://127.0.0.1:${address.port}/api/user-settings`, {
      method: "PUT",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ settings: nextSettings }),
    });
    expect(putResponse.status).toBe(200);

    const putBody = (await putResponse.json()) as any;
    expect(putBody.ok).toBe(true);
    expect(putBody.settings).toEqual(nextSettings);

    const getResponse = await fetch(`http://127.0.0.1:${address.port}/api/user-settings`, {
      headers: { Cookie: cookiePair },
    });
    expect(getResponse.status).toBe(200);

    const getBody = (await getResponse.json()) as any;
    expect(getBody.ok).toBe(true);
    expect(getBody.settings).toEqual(nextSettings);
  });

  test("PUT/GET strip windows verbatim defaultWorkspace prefix", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-settings-api-"));
    tmpDirs.push(tmpDir);
    const authDbPath = path.join(tmpDir, "auth.db");
    const authDb = createAuthDb({ dbPath: authDbPath });

    const userStore = await createUserStore({ authDb });
    await userStore.createUser({ username: "alice", password: "123456", role: "member" });
    const userSettingsStore = await createUserSettingsStore({ authDb });

    const app = createApp({
      sessionSecret: "secret-token",
      userStore,
      userSettingsStore,
    });

    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(address.port, { username: "alice", password: "123456" });

    const verbatimWorkspace = "\\\\?\\C:\\.sisyphus";
    const expectedWorkspace = "C:\\.sisyphus";
    const inputSettings = {
      locale: "en-US",
      theme: "dark",
      accentColor: "#556677",
      backgroundColor: "#0f172a",
      sidebarCollapsed: false,
      compactView: false,
      threadNameOverrides: { thread1: "我的线程" },
      threadModelOverrides: { thread1: { model: "gpt-5", reasoningEffort: "high" } },
      webModelDefaults: { model: "gpt-5", reasoningEffort: "medium" },
      customModels: ["gpt-5", "o3-mini"],
      threadPermissionsOverrides: { thread1: { approvalPolicy: "on-request", sandbox: "workspace-write" } },
      threadCollaborationOverrides: {
        thread1: {
          mode: "default",
          settings: { model: "gpt-5", developer_instructions: null, reasoning_effort: "high" },
        },
      },
      defaultWorkspace: verbatimWorkspace,
    };
    const expectedSettings = { ...inputSettings, defaultWorkspace: expectedWorkspace };

    const putResponse = await fetch(`http://127.0.0.1:${address.port}/api/user-settings`, {
      method: "PUT",
      headers: { Cookie: cookiePair, "content-type": "application/json" },
      body: JSON.stringify({ settings: inputSettings }),
    });
    expect(putResponse.status).toBe(200);

    const putBody = (await putResponse.json()) as any;
    expect(putBody.ok).toBe(true);
    expect(putBody.settings).toEqual(expectedSettings);

    const getResponse = await fetch(`http://127.0.0.1:${address.port}/api/user-settings`, {
      headers: { Cookie: cookiePair },
    });
    expect(getResponse.status).toBe(200);

    const getBody = (await getResponse.json()) as any;
    expect(getBody.ok).toBe(true);
    expect(getBody.settings).toEqual(expectedSettings);
  });
});
