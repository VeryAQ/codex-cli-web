import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME, createSessionCookieValue } from "../src/auth/session";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

async function loginAndGetCookiePair(port: number): Promise<string> {
  const setupRes = await fetch(`http://127.0.0.1:${port}/api/auth/bootstrap-admin/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "root", password: "newpass123" }),
  });
  expect(setupRes.status).toBe(200);
  const setCookie = setupRes.headers.get("set-cookie");
  expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
  return String(setCookie).split(";")[0];
}

describe("/api/cwd/suggest", () => {
  const servers: http.Server[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    delete process.env.CODEX_CWD;
    delete process.env.CODEX_ALLOWED_CWD_ROOTS;
    for (const dir of tmpDirs) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
    tmpDirs.length = 0;
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("requires auth", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/cwd/suggest?q=/`);
    expect(res.status).toBe(401);
  });

  test("suggests directories under CODEX_CWD for relative prefix queries", async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cwd-suggest-"));
    tmpDirs.push(rootDir);
    process.env.CODEX_CWD = rootDir;
    process.env.CODEX_ALLOWED_CWD_ROOTS = rootDir;

    await fs.promises.mkdir(path.join(rootDir, "app-one"));
    await fs.promises.mkdir(path.join(rootDir, "apple"));
    await fs.promises.mkdir(path.join(rootDir, "beta"));
    await fs.promises.writeFile(path.join(rootDir, "app.txt"), "x");

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(addr.port);
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/cwd/suggest?q=app&limit=10`, { headers: { Cookie: cookiePair } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);

    const suggestions = Array.isArray(body.suggestions) ? (body.suggestions as string[]) : [];
    expect(suggestions).toContain(path.join(rootDir, "app-one"));
    expect(suggestions).toContain(path.join(rootDir, "apple"));
    expect(suggestions).not.toContain(path.join(rootDir, "beta"));
    expect(suggestions).not.toContain(path.join(rootDir, "app.txt"));
  });

  test("rejects listing outside CODEX_ALLOWED_CWD_ROOTS", async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cwd-suggest-"));
    tmpDirs.push(rootDir);
    process.env.CODEX_CWD = rootDir;
    process.env.CODEX_ALLOWED_CWD_ROOTS = rootDir;

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookieValue = createSessionCookieValue({ username: "alice" }, "secret-token", Date.now(), 60);
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/cwd/suggest?q=../`, { headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` } });
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.error).toBe("path_not_allowed");
  });

  test("allows admin to query from / even when allowed roots are restrictive", async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cwd-suggest-"));
    tmpDirs.push(rootDir);
    process.env.CODEX_CWD = rootDir;
    process.env.CODEX_ALLOWED_CWD_ROOTS = rootDir;

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await loginAndGetCookiePair(addr.port);
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/cwd/suggest?q=/&limit=5`, { headers: { Cookie: cookiePair } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.suggestions)).toBe(true);
  });
});
