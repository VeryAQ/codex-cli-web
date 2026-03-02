import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE_NAME, parseCookieHeader, verifySessionCookieValueWithRole } from "./session";
import type { UserStore } from "./userStore";
import type { UserRole } from "./userTypes";

declare global {
  namespace Express {
    interface Request {
      user?: { username: string; role: UserRole; workspaces: string[] };
    }
  }
}

export function requireAuth(secret: string, userStore: UserStore) {
  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const cookies = parseCookieHeader(req.headers.cookie);
      const raw = cookies[SESSION_COOKIE_NAME];
      if (!raw) {
        res.status(401).json({ ok: false, error: "unauthorized" });
        return;
      }

      const session = verifySessionCookieValueWithRole(raw, secret);
      if (!session) {
        res.status(401).json({ ok: false, error: "unauthorized" });
        return;
      }

      const username = session.username;
      const fallbackRole: UserRole = session.role ?? (username === "admin" ? "admin" : "member");

      const stored = await userStore.getUserByUsername(username);
      req.user = stored
        ? { username: stored.username, role: stored.role, workspaces: stored.workspaces }
        : { username, role: fallbackRole, workspaces: [] };

      next();
    })().catch((err) => {
      res.status(500).json({ ok: false, error: "request_failed", details: String(err) });
    });
  };
}

export {};
