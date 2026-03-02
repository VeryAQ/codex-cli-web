import http from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import { SESSION_COOKIE_NAME } from "../src/auth/session";

function once<T>(emitter: NodeJS.EventEmitter, event: string): Promise<T> {
  return new Promise((resolve) => emitter.once(event, resolve as any));
}

describe("api fallback", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const server of servers) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    servers.length = 0;
  });

  test("unknown /api route returns json 404 instead of html fallback", async () => {
    const app = createApp({ sessionSecret: "secret-token" });
    const server = http.createServer(app);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once<void>(server, "listening");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected address");

    const setupResponse = await fetch(`http://127.0.0.1:${address.port}/api/auth/bootstrap-admin/setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "root", password: "newpass123" }),
    });
    expect(setupResponse.status).toBe(200);
    const setCookieHeader = setupResponse.headers.get("set-cookie");
    expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    const cookiePair = String(setCookieHeader).split(";")[0];

    const response = await fetch(`http://127.0.0.1:${address.port}/api/__unknown__`, {
      headers: { Cookie: cookiePair },
    });
    expect(response.status).toBe(404);
    expect(String(response.headers.get("content-type") ?? "")).toContain("application/json");

    const body = (await response.json()) as any;
    expect(body).toEqual({ ok: false, error: "not_found" });
  });
});
