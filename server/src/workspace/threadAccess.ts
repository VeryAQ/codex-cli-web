import { isAdminRole } from "../auth/roles";
import type { UserRole } from "../auth/userTypes";
import type { CodexAppServer } from "../codex/codexAppServer";
import { assertCwdAllowedForUser } from "./accessControl";

type ThreadAccessUser = {
  username: string;
  role: UserRole;
  workspaces: string[];
};

/**
 * 断言当前用户可以访问指定 threadId。
 * 规则：threadId -> 读取 thread.cwd -> 复用 assertCwdAllowedForUser 校验是否在用户分配 workspaces 内。
 */
export async function assertThreadAllowedForUser(opts: {
  threadId: string;
  user: ThreadAccessUser;
  codex: Pick<CodexAppServer, "readThread">;
}): Promise<{ canonicalCwd: string }> {
  // admin 默认允许访问所有线程（更细粒度的隔离需要 codex/app-server 侧支持）。
  if (isAdminRole(opts.user.role)) {
    return { canonicalCwd: "" };
  }

  const thread = await opts.codex.readThread(opts.threadId, false);
  const cwd = String((thread as any)?.cwd ?? "").trim();
  if (!cwd) throw new Error("cwd not allowed");

  const canonicalCwd = await assertCwdAllowedForUser({ cwd, user: opts.user });
  return { canonicalCwd };
}

