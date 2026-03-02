import http from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

describe("origin policy disabled", () => {
  const servers: http.Server[] = [];
  const prevEnv: Record<string, string | undefined> = {};

  afterEach(async () => {
    for (const key of ["CODEX_WEB_STRICT_ORIGIN", "CODEX_WEB_ALLOWED_ORIGINS"]) {
      const prev = prevEnv[key];
      if (typeof prev === "string") process.env[key] = prev;
      else delete process.env[key];
    }

    for (const s of servers) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("allows non-GET setup requests even when Origin is not in allowlist", async () => {
    prevEnv.CODEX_WEB_STRICT_ORIGIN = process.env.CODEX_WEB_STRICT_ORIGIN;
    prevEnv.CODEX_WEB_ALLOWED_ORIGINS = process.env.CODEX_WEB_ALLOWED_ORIGINS;
    process.env.CODEX_WEB_STRICT_ORIGIN = "1";
    process.env.CODEX_WEB_ALLOWED_ORIGINS = "http://allowed.example";

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/setup`, {
      method: "POST",
      headers: { Origin: "http://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });
    expect(res.status).toBe(200);
  });

  test("allows non-GET setup requests when Origin is in allowlist", async () => {
    prevEnv.CODEX_WEB_STRICT_ORIGIN = process.env.CODEX_WEB_STRICT_ORIGIN;
    prevEnv.CODEX_WEB_ALLOWED_ORIGINS = process.env.CODEX_WEB_ALLOWED_ORIGINS;
    process.env.CODEX_WEB_STRICT_ORIGIN = "1";
    process.env.CODEX_WEB_ALLOWED_ORIGINS = "http://allowed.example";

    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected address");

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/bootstrap-admin/setup`, {
      method: "POST",
      headers: { Origin: "http://allowed.example", "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });
    expect(res.status).toBe(200);
  });
});
