import type { NextFunction, Request, Response } from "express";
import { isAdminRole } from "./roles";

// 要求当前请求用户为 admin；用于保护用户管理与其他高权限接口。
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const role = (req as any).user?.role;
  if (!isAdminRole(role)) {
    res.status(403).json({ ok: false, error: "forbidden" });
    return;
  }
  next();
}

