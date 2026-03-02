import fs from "node:fs";
import http from "http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

async function setupAdminAndGetCookiePair(port: number): Promise<string> {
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

function tinyPngBytes(): Uint8Array {
  // 1x1 transparent PNG
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HwAFgwJ/lv7W2QAAAABJRU5ErkJggg==";
  return Uint8Array.from(Buffer.from(b64, "base64"));
}

describe("uploads", () => {
  const servers: http.Server[] = [];
  const tempUploadDirs: string[] = [];
  afterEach(async () => {
    delete process.env.CODEX_WEB_MAX_UPLOAD_BYTES;
    delete process.env.CODEX_WEB_UPLOAD_BASE_DIR;
    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
    for (const tempUploadDir of tempUploadDirs) {
      await fs.promises.rm(tempUploadDir, { recursive: true, force: true });
    }
    tempUploadDirs.length = 0;
  });

  test("requires auth for /api/uploads/attachment", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const form = new FormData();
    form.append("file", new Blob([tinyPngBytes()], { type: "image/png" }), "tiny.png");
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/uploads/attachment`, { method: "POST", body: form });
    expect(res.status).toBe(401);
  });

  test("uploads an attachment and serves it back", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await setupAdminAndGetCookiePair(addr.port);

    const form = new FormData();
    form.append("file", new Blob([tinyPngBytes()], { type: "image/png" }), "tiny.png");
    const up = await fetch(`http://127.0.0.1:${addr.port}/api/uploads/attachment`, {
      method: "POST",
      headers: { Cookie: cookiePair },
      body: form,
    });
    expect(up.status).toBe(200);
    const body = (await up.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.filename).toBeTypeOf("string");
    expect(body.originalName).toBeTypeOf("string");
    expect(body.apiUrl).toBeTypeOf("string");
    expect(body.localPath).toBeTypeOf("string");

    const dl = await fetch(`http://127.0.0.1:${addr.port}${body.apiUrl}`, { headers: { Cookie: cookiePair } });
    expect(dl.status).toBe(200);
    expect(String(dl.headers.get("content-type") ?? "")).toContain("application/octet-stream");
    const bytes = new Uint8Array(await dl.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(0);
  });

  test("accepts non-image uploads", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await setupAdminAndGetCookiePair(addr.port);

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array([1, 2, 3])], { type: "text/plain" }), "note.txt");
    const up = await fetch(`http://127.0.0.1:${addr.port}/api/uploads/attachment`, {
      method: "POST",
      headers: { Cookie: cookiePair },
      body: form,
    });
    expect(up.status).toBe(200);
  });

  test("stores uploads under configurable base directory", async () => {
    const customUploadBaseDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-upload-base-"));
    tempUploadDirs.push(customUploadBaseDir);
    process.env.CODEX_WEB_UPLOAD_BASE_DIR = customUploadBaseDir;

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await setupAdminAndGetCookiePair(addr.port);

    const form = new FormData();
    form.append("file", new Blob([tinyPngBytes()], { type: "image/png" }), "tiny.png");
    const up = await fetch(`http://127.0.0.1:${addr.port}/api/uploads/attachment`, {
      method: "POST",
      headers: { Cookie: cookiePair },
      body: form,
    });
    expect(up.status).toBe(200);
    const body = (await up.json()) as any;
    expect(typeof body.localPath).toBe("string");

    const normalizedUploadBaseDir = path.resolve(customUploadBaseDir);
    const normalizedLocalPath = path.resolve(String(body.localPath));
    expect(normalizedLocalPath === normalizedUploadBaseDir || normalizedLocalPath.startsWith(`${normalizedUploadBaseDir}${path.sep}`)).toBe(true);
  });

  test("rejects large uploads", async () => {
    process.env.CODEX_WEB_MAX_UPLOAD_BYTES = String(1024 * 1024);
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);

    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const cookiePair = await setupAdminAndGetCookiePair(addr.port);

    const tooBig = new Uint8Array(1024 * 1024 + 1);
    const form = new FormData();
    form.append("file", new Blob([tooBig], { type: "image/png" }), "big.png");
    const up = await fetch(`http://127.0.0.1:${addr.port}/api/uploads/attachment`, {
      method: "POST",
      headers: { Cookie: cookiePair },
      body: form,
    });
    expect([400, 413]).toContain(up.status);
  });
});
