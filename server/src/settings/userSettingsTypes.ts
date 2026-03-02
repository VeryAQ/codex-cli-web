/**
 * 用户可同步的审批策略。
 */
export type UserApprovalPolicy = "untrusted" | "on-failure" | "on-request" | "never";

/**
 * 用户可同步的语言配置。
 */
export type UserLocale = "zh-CN" | "en-US";

/**
 * 用户可同步的沙箱模式。
 */
export type UserSandboxMode = "read-only" | "workspace-write" | "danger-full-access";

/**
 * 线程级模型覆盖配置。
 */
export type UserThreadModelOverride = {
  model?: string;
  reasoningEffort?: string;
};

/**
 * Web 默认模型配置。
 */
export type UserWebModelDefaults = {
  model?: string;
  reasoningEffort?: string;
};

/**
 * 线程级权限覆盖配置。
 */
export type UserThreadPermissionsOverride = {
  approvalPolicy?: UserApprovalPolicy;
  sandbox?: UserSandboxMode;
};

/**
 * 线程级协作模式覆盖配置。
 */
export type UserThreadCollaborationOverride = {
  mode: "plan" | "default";
  settings: {
    model: string;
    developer_instructions?: string | null;
    reasoning_effort?: string | null;
  };
};

/**
 * 用户配置持久化结构（用于跨端同步）。
 */
export type UserSettings = {
  locale: UserLocale;
  theme: "light" | "dark";
  accentColor: string | null;
  backgroundColor: string | null;
  sidebarCollapsed: boolean;
  compactView: boolean;
  threadNameOverrides: Record<string, string>;
  threadModelOverrides: Record<string, UserThreadModelOverride>;
  webModelDefaults: UserWebModelDefaults;
  customModels: string[];
  threadPermissionsOverrides: Record<string, UserThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, UserThreadCollaborationOverride>;
  defaultWorkspace: string | null;
};

/**
 * 默认用户配置（每次读取时应复制，避免引用污染）。
 */
export const DEFAULT_USER_SETTINGS: UserSettings = {
  locale: "zh-CN",
  theme: "light",
  accentColor: null,
  backgroundColor: null,
  sidebarCollapsed: true,
  compactView: true,
  threadNameOverrides: {},
  threadModelOverrides: {},
  webModelDefaults: {},
  customModels: [],
  threadPermissionsOverrides: {},
  threadCollaborationOverrides: {},
  defaultWorkspace: null,
};

/**
 * 判断输入是否为 plain object。
 */
function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

/**
 * 规范化字符串；空串回退为 null。
 */
function normalizeOptionalString(input: unknown): string | null {
  const normalized = typeof input === "string" ? input.trim() : "";
  return normalized ? normalized : null;
}

/**
 * 规范化字符串；空串回退为 undefined。
 */
function normalizeOptionalStringAsUndefined(input: unknown): string | undefined {
  const normalized = typeof input === "string" ? input.trim() : "";
  return normalized ? normalized : undefined;
}

/**
 * 规范化语言配置；非法值统一回退到 `zh-CN`。
 */
function normalizeLocale(input: unknown): UserLocale {
  const normalized = String(input ?? "").trim();
  if (normalized === "en-US") return "en-US";
  return "zh-CN";
}

/**
 * 去重并保序地规范化字符串数组。
 */
function normalizeStringArray(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of input) {
    const value = String(item ?? "").trim();
    if (!value) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    normalized.push(value);
  }
  return normalized;
}

/**
 * 规范化线程标题覆盖映射。
 */
function normalizeThreadNameOverrides(input: unknown): Record<string, string> {
  if (!isRecord(input)) return {};
  const out: Record<string, string> = {};
  for (const [threadId, rawTitle] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId) continue;
    const title = String(rawTitle ?? "").trim();
    if (!title) continue;
    out[normalizedThreadId] = title;
  }
  return out;
}

/**
 * 规范化线程模型覆盖映射。
 */
function normalizeThreadModelOverrides(input: unknown): Record<string, UserThreadModelOverride> {
  if (!isRecord(input)) return {};
  const out: Record<string, UserThreadModelOverride> = {};
  for (const [threadId, rawOverride] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId || !isRecord(rawOverride)) continue;
    const model = normalizeOptionalStringAsUndefined(rawOverride.model);
    const reasoningEffort = normalizeOptionalStringAsUndefined(rawOverride.reasoningEffort);
    if (!model && !reasoningEffort) continue;
    out[normalizedThreadId] = { model, reasoningEffort };
  }
  return out;
}

/**
 * 规范化 Web 默认模型配置。
 */
function normalizeWebModelDefaults(input: unknown): UserWebModelDefaults {
  if (!isRecord(input)) return {};
  const model = normalizeOptionalStringAsUndefined(input.model);
  const reasoningEffort = normalizeOptionalStringAsUndefined(input.reasoningEffort);
  if (!model && !reasoningEffort) return {};
  return { model, reasoningEffort };
}

/**
 * 规范化线程权限覆盖映射。
 */
function normalizeThreadPermissionsOverrides(input: unknown): Record<string, UserThreadPermissionsOverride> {
  if (!isRecord(input)) return {};
  const out: Record<string, UserThreadPermissionsOverride> = {};
  for (const [threadId, rawOverride] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId || !isRecord(rawOverride)) continue;

    const approvalPolicyRaw = rawOverride.approvalPolicy;
    const approvalPolicy: UserApprovalPolicy | undefined =
      approvalPolicyRaw === "untrusted" ||
      approvalPolicyRaw === "on-failure" ||
      approvalPolicyRaw === "on-request" ||
      approvalPolicyRaw === "never"
        ? approvalPolicyRaw
        : undefined;

    const sandboxRaw = rawOverride.sandbox;
    const sandbox: UserSandboxMode | undefined =
      sandboxRaw === "read-only" || sandboxRaw === "workspace-write" || sandboxRaw === "danger-full-access" ? sandboxRaw : undefined;

    if (!approvalPolicy && !sandbox) continue;
    out[normalizedThreadId] = { approvalPolicy, sandbox };
  }
  return out;
}

/**
 * 规范化线程协作模式覆盖映射。
 */
function normalizeThreadCollaborationOverrides(input: unknown): Record<string, UserThreadCollaborationOverride> {
  if (!isRecord(input)) return {};
  const out: Record<string, UserThreadCollaborationOverride> = {};
  for (const [threadId, rawOverride] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId || !isRecord(rawOverride)) continue;

    const mode = rawOverride.mode === "plan" || rawOverride.mode === "default" ? rawOverride.mode : null;
    const rawSettings = isRecord(rawOverride.settings) ? rawOverride.settings : null;
    const model = normalizeOptionalString(rawSettings?.model);
    if (!mode || !model || !rawSettings) continue;

    const developerInstructions: string | null =
      typeof rawSettings.developer_instructions === "string" ? rawSettings.developer_instructions : null;
    const reasoningEffort: string | null =
      mode === "plan" ? null : typeof rawSettings.reasoning_effort === "string" ? rawSettings.reasoning_effort : null;

    out[normalizedThreadId] = {
      mode,
      settings: {
        model,
        developer_instructions: developerInstructions,
        reasoning_effort: reasoningEffort,
      },
    };
  }
  return out;
}

/**
 * 规范化用户配置输入，确保可安全入库与返回。
 */
export function normalizeUserSettings(input: unknown): UserSettings {
  const record = isRecord(input) ? input : {};

  return {
    locale: normalizeLocale(record.locale),
    theme: record.theme === "dark" ? "dark" : "light",
    accentColor: normalizeOptionalString(record.accentColor),
    backgroundColor: normalizeOptionalString(record.backgroundColor),
    sidebarCollapsed: typeof record.sidebarCollapsed === "boolean" ? record.sidebarCollapsed : true,
    compactView: typeof record.compactView === "boolean" ? record.compactView : true,
    threadNameOverrides: normalizeThreadNameOverrides(record.threadNameOverrides),
    threadModelOverrides: normalizeThreadModelOverrides(record.threadModelOverrides),
    webModelDefaults: normalizeWebModelDefaults(record.webModelDefaults),
    customModels: normalizeStringArray(record.customModels),
    threadPermissionsOverrides: normalizeThreadPermissionsOverrides(record.threadPermissionsOverrides),
    threadCollaborationOverrides: normalizeThreadCollaborationOverrides(record.threadCollaborationOverrides),
    defaultWorkspace: normalizeOptionalString(record.defaultWorkspace),
  };
}
