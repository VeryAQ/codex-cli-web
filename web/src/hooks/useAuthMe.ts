import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { AuthMe, UserRole } from "../types/app";

export function useAuthMe(input: {
  setError: (message: string | null) => void;
  // 用于在登录/登出后强制刷新 `/api/auth/me`。
  reloadToken?: number;
}): {
  auth: "checking" | "authed" | "unauthed";
  setAuth: Dispatch<SetStateAction<"checking" | "authed" | "unauthed">>;
  user: string | null;
  setUser: Dispatch<SetStateAction<string | null>>;
  role: UserRole | null;
  assignedWorkspaces: string[];
  workspaces: string[];
} {
  const [auth, setAuth] = useState<"checking" | "authed" | "unauthed">("checking");
  const [user, setUser] = useState<string | null>(null);
  // 角色与分配工作区由后端决定：这里的 workspaces 仅表示“权限根目录”。
  const [role, setRole] = useState<UserRole | null>(null);
  // 管理员原始分配目录：用于提示“已分配但未生效”。
  const [assignedWorkspaces, setAssignedWorkspaces] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (cancelled) return;
        if (!res.ok) {
          setAuth("unauthed");
          setUser(null);
          setRole(null);
          setAssignedWorkspaces([]);
          setWorkspaces([]);
          return;
        }
        const data = (await res.json()) as Partial<AuthMe> & { ok?: boolean; user?: string };
        const username = typeof data.username === "string" ? data.username.trim() : typeof data.user === "string" ? data.user.trim() : "";
        const nextUser = username || "admin";

        const rawRole = (data as any).role;
        const parsedRole: UserRole | null = rawRole === "admin" || rawRole === "member" ? rawRole : null;
        const nextRole: UserRole = parsedRole ?? (nextUser === "admin" ? "admin" : "member");

        const rawWorkspaces = Array.isArray((data as any).workspaces) ? ((data as any).workspaces as unknown[]) : [];
        const nextWorkspaces = rawWorkspaces
          .filter((v) => typeof v === "string")
          .map((v) => v.trim())
          .filter(Boolean);
        const rawAssignedWorkspaces = Array.isArray((data as any).assignedWorkspaces) ? ((data as any).assignedWorkspaces as unknown[]) : [];
        const nextAssignedWorkspaces = rawAssignedWorkspaces
          .filter((v) => typeof v === "string")
          .map((v) => v.trim())
          .filter(Boolean);

        setUser(nextUser);
        setRole(nextRole);
        setAssignedWorkspaces(nextAssignedWorkspaces);
        setWorkspaces(nextWorkspaces);
        setAuth("authed");
      } catch (err) {
        setAuth("unauthed");
        setUser(null);
        setRole(null);
        setAssignedWorkspaces([]);
        setWorkspaces([]);
        input.setError(`Failed to load /api/auth/me: ${String(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [input.reloadToken, input.setError]);

  return { auth, setAuth, user, setUser, role, assignedWorkspaces, workspaces };
}
