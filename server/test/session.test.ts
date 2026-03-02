import { describe, expect, test } from "vitest";
import { createSessionCookieValue, parseCookieHeader, verifySessionCookieValue } from "../src/auth/session";

describe("session cookie", () => {
  test("round-trips a valid session cookie", () => {
    const secret = "test-secret";
    const nowMs = 1_700_000_000_000;
    const value = createSessionCookieValue({ username: "admin" }, secret, nowMs, 60);
    const parsed = verifySessionCookieValue(value, secret, nowMs);
    expect(parsed).toEqual({ username: "admin" });
  });

  test("rejects tampered cookies", () => {
    const secret = "test-secret";
    const nowMs = 1_700_000_000_000;
    const value = createSessionCookieValue({ username: "admin" }, secret, nowMs, 60);
    const parts = value.split(".");
    expect(parts.length).toBeGreaterThanOrEqual(3);
    // Flip a bit in the payload segment.
    parts[1] = parts[1].slice(0, -1) + (parts[1].endsWith("A") ? "B" : "A");
    const tampered = parts.join(".");
    const parsed = verifySessionCookieValue(tampered, secret, nowMs);
    expect(parsed).toBeNull();
  });

  test("rejects expired cookies", () => {
    const secret = "test-secret";
    const nowMs = 1_700_000_000_000;
    const value = createSessionCookieValue({ username: "admin" }, secret, nowMs, 1);
    const parsed = verifySessionCookieValue(value, secret, nowMs + 2_000);
    expect(parsed).toBeNull();
  });

  test("parseCookieHeader tolerates malformed percent-encoding", () => {
    expect(() => parseCookieHeader("x=%E0%A4%A")).not.toThrow();
  });
});
