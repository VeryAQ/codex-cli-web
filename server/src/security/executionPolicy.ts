import { isAdminRole } from "../auth/roles";
import type { UserRole } from "../auth/userTypes";

/**
 * Codex 执行审批策略：
 * - `never` 风险最高（不做审批）；
 * - 其余策略均比 `never` 更严格。
 */
export type ApprovalPolicy = "untrusted" | "on-failure" | "on-request" | "never";

/**
 * Codex 沙箱策略：
 * - `danger-full-access` 风险最高（不受沙箱限制）；
 * - `workspace-write`/`read-only` 属于受控范围。
 */
export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";

/**
 * member 允许的审批策略集合（显式禁用 `never`）。
 */
const MEMBER_ALLOWED_APPROVAL_POLICIES = new Set<ApprovalPolicy>(["untrusted", "on-failure", "on-request"]);

/**
 * member 允许的沙箱策略集合（显式禁用 `danger-full-access`）。
 */
const MEMBER_ALLOWED_SANDBOX_MODES = new Set<SandboxMode>(["read-only", "workspace-write"]);

/**
 * 当请求值/默认值不安全时，member 的审批策略兜底值。
 */
const MEMBER_FALLBACK_APPROVAL_POLICY: ApprovalPolicy = "on-request";

/**
 * 当请求值/默认值不安全时，member 的沙箱策略兜底值。
 */
const MEMBER_FALLBACK_SANDBOX_MODE: SandboxMode = "workspace-write";

/**
 * 解析客户端上报的 approvalPolicy；非法值返回 null。
 */
function parseApprovalPolicy(requested: unknown): ApprovalPolicy | null {
  const raw = typeof requested === "string" ? requested.trim() : "";
  if (raw === "untrusted" || raw === "on-failure" || raw === "on-request" || raw === "never") return raw;
  return null;
}

/**
 * 解析客户端上报的 sandbox；非法值返回 null。
 */
function parseSandboxMode(requested: unknown): SandboxMode | null {
  const raw = typeof requested === "string" ? requested.trim() : "";
  if (raw === "read-only" || raw === "workspace-write" || raw === "danger-full-access") return raw;
  return null;
}

/**
 * 按用户角色收敛 approvalPolicy：
 * - admin：允许使用请求值（若合法），否则使用 fallback；
 * - member：仅允许 MEMBER_ALLOWED_APPROVAL_POLICIES；请求值或 fallback 不安全则回退到 MEMBER_FALLBACK_APPROVAL_POLICY。
 */
export function coerceApprovalPolicyForUser(opts: { userRole: UserRole; requested: unknown; fallback: ApprovalPolicy }): ApprovalPolicy {
  const requestedPolicy = parseApprovalPolicy(opts.requested);
  if (isAdminRole(opts.userRole)) {
    return requestedPolicy ?? opts.fallback;
  }

  if (requestedPolicy && MEMBER_ALLOWED_APPROVAL_POLICIES.has(requestedPolicy)) return requestedPolicy;
  if (MEMBER_ALLOWED_APPROVAL_POLICIES.has(opts.fallback)) return opts.fallback;
  return MEMBER_FALLBACK_APPROVAL_POLICY;
}

/**
 * 按用户角色收敛 sandbox：
 * - admin：允许使用请求值（若合法），否则使用 fallback；
 * - member：仅允许 MEMBER_ALLOWED_SANDBOX_MODES；请求值或 fallback 不安全则回退到 MEMBER_FALLBACK_SANDBOX_MODE。
 */
export function coerceSandboxModeForUser(opts: { userRole: UserRole; requested: unknown; fallback: SandboxMode }): SandboxMode {
  const requestedSandbox = parseSandboxMode(opts.requested);
  if (isAdminRole(opts.userRole)) {
    return requestedSandbox ?? opts.fallback;
  }

  if (requestedSandbox && MEMBER_ALLOWED_SANDBOX_MODES.has(requestedSandbox)) return requestedSandbox;
  if (MEMBER_ALLOWED_SANDBOX_MODES.has(opts.fallback)) return opts.fallback;
  return MEMBER_FALLBACK_SANDBOX_MODE;
}

