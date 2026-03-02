import crypto from "crypto";
import type { UserRole } from "./userTypes";

export const SESSION_COOKIE_NAME = "codex_session";
export const DEFAULT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

type SessionPayloadV1 = {
  u: string;
  exp: number;
};

type SessionPayloadV2 = {
  u: string;
  r: UserRole;
  exp: number;
};

type SessionInfo = {
  username: string;
};

export type SessionInfoWithRole = {
  username: string;
  // 角色信息尽量放入 cookie（最小身份信息）；但服务端仍以仓库为准以便即时生效。
  role: UserRole;
};

const VERSION_V1 = "v1";
const VERSION_V2 = "v2";

export function createSessionCookieValue(
  session: SessionInfo & { role?: UserRole },
  secret: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = DEFAULT_SESSION_TTL_SECONDS,
): string {
  const nowSec = Math.floor(nowMs / 1000);
  const inferredRole: UserRole = session.role ?? (session.username === "admin" ? "admin" : "member");
  const payload: SessionPayloadV2 = { u: session.username, r: inferredRole, exp: nowSec + ttlSeconds };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signedPart = `${VERSION_V2}.${payloadB64}`;
  const sig = sign(signedPart, secret);
  return `${signedPart}.${sig}`;
}

// 兼容历史 API：只返回用户名（旧测试与旧代码依赖该行为）。
export function verifySessionCookieValue(value: string, secret: string, nowMs: number = Date.now()): SessionInfo | null {
  const detailed = verifySessionCookieValueWithRole(value, secret, nowMs);
  return detailed ? { username: detailed.username } : null;
}

// 返回更完整的 session 信息（包含 role），供鉴权/权限控制使用。
export function verifySessionCookieValueWithRole(value: string, secret: string, nowMs: number = Date.now()): SessionInfoWithRole | null {
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [ver, payloadB64, sigB64] = parts;
  if (ver !== VERSION_V1 && ver !== VERSION_V2) return null;

  const signedPart = `${ver}.${payloadB64}`;
  const expected = sign(signedPart, secret);
  if (!timingSafeEqualB64url(expected, sigB64)) return null;

  let payload: SessionPayloadV1 | SessionPayloadV2;
  try {
    const raw = Buffer.from(payloadB64, "base64url").toString("utf8");
    payload = JSON.parse(raw) as SessionPayloadV1 | SessionPayloadV2;
  } catch {
    return null;
  }

  if (!payload || typeof payload.u !== "string" || typeof payload.exp !== "number") return null;

  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSec) return null;

  if (ver === VERSION_V1) {
    return { username: payload.u, role: payload.u === "admin" ? "admin" : "member" };
  }

  const role = (payload as SessionPayloadV2).r;
  if (role !== "admin" && role !== "member") return null;
  return { username: payload.u, role };
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      // 容错：畸形 percent-encoding 不应导致请求/握手直接抛错（DoS 风险）。
      // 这里保留原始值即可，后续 session 校验会失败并返回 401/1008。
      out[key] = val;
    }
  }
  return out;
}

export function buildSessionSetCookieHeader(value: string, opts: { maxAgeSeconds: number; secure: boolean }): string {
  const segs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSeconds))}`,
  ];
  if (opts.secure) segs.push("Secure");
  return segs.join("; ");
}

export function buildSessionClearCookieHeader(opts: { secure: boolean }): string {
  const segs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (opts.secure) segs.push("Secure");
  return segs.join("; ");
}

function sign(input: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(input, "utf8").digest("base64url");
}

function timingSafeEqualB64url(a: string, b: string): boolean {
  try {
    const ab = Buffer.from(a, "base64url");
    const bb = Buffer.from(b, "base64url");
    if (ab.length !== bb.length) return false;
    return crypto.timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
}
