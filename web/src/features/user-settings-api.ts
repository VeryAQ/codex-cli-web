import type { UserSettings, CollaborationMode, CollaborationModeKind, ThreadModelOverride, ThreadPermissionsOverride, WebModelDefaults } from "../types/app";
import type { AppLocale } from "../i18n/types";
import { normalizeLocale } from "../i18n/storage";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

type JsonResponse = { ok?: boolean; details?: unknown; settings?: unknown };

/**
 * 用户配置默认值：用于服务端返回为空或字段缺失时兜底。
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
 * 判断值是否为 plain object。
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
 * 规范化用户语言配置；非法值回退为 `zh-CN`。
 */
function normalizeUserLocale(input: unknown): AppLocale {
  return normalizeLocale(input) ?? "zh-CN";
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
function normalizeThreadModelOverrides(input: unknown): Record<string, ThreadModelOverride> {
  if (!isRecord(input)) return {};
  const out: Record<string, ThreadModelOverride> = {};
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
function normalizeWebModelDefaults(input: unknown): WebModelDefaults {
  if (!isRecord(input)) return {};
  const model = normalizeOptionalStringAsUndefined(input.model);
  const reasoningEffort = normalizeOptionalStringAsUndefined(input.reasoningEffort);
  if (!model && !reasoningEffort) return {};
  return { model, reasoningEffort };
}

/**
 * 规范化线程权限覆盖映射。
 */
function normalizeThreadPermissionsOverrides(input: unknown): Record<string, ThreadPermissionsOverride> {
  if (!isRecord(input)) return {};
  const out: Record<string, ThreadPermissionsOverride> = {};
  for (const [threadId, rawOverride] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId || !isRecord(rawOverride)) continue;

    const approvalPolicyRaw = rawOverride.approvalPolicy;
    const approvalPolicy =
      approvalPolicyRaw === "untrusted" ||
      approvalPolicyRaw === "on-failure" ||
      approvalPolicyRaw === "on-request" ||
      approvalPolicyRaw === "never"
        ? approvalPolicyRaw
        : undefined;

    const sandboxRaw = rawOverride.sandbox;
    const sandbox = sandboxRaw === "read-only" || sandboxRaw === "workspace-write" || sandboxRaw === "danger-full-access" ? sandboxRaw : undefined;
    if (!approvalPolicy && !sandbox) continue;

    out[normalizedThreadId] = { approvalPolicy, sandbox };
  }
  return out;
}

/**
 * 规范化线程协作模式覆盖映射。
 */
function normalizeThreadCollaborationOverrides(input: unknown): Record<string, CollaborationMode> {
  if (!isRecord(input)) return {};
  const out: Record<string, CollaborationMode> = {};
  for (const [threadId, rawOverride] of Object.entries(input)) {
    const normalizedThreadId = String(threadId ?? "").trim();
    if (!normalizedThreadId || !isRecord(rawOverride)) continue;

    const mode = rawOverride.mode === "plan" || rawOverride.mode === "default" ? (rawOverride.mode as CollaborationModeKind) : null;
    const settings = isRecord(rawOverride.settings) ? rawOverride.settings : null;
    const model = normalizeOptionalString(settings?.model);
    if (!mode || !settings || !model) continue;

    // 协作模式设置中的文本字段严格收敛为 `string | null`，避免对象等非法值透传到 UI 状态。
    const developerInstructions = normalizeOptionalString(settings.developer_instructions);
    const reasoningEffort = mode === "plan" ? null : normalizeOptionalString(settings.reasoning_effort);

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
 * 统一规范化用户配置数据。
 */
export function normalizeUserSettings(input: unknown): UserSettings {
  const record = isRecord(input) ? input : {};
  return {
    locale: normalizeUserLocale(record.locale),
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

/**
 * 请求失败时抛出统一错误。
 */
function assertResponseOk(response: Response, payload: JsonResponse): void {
  if (response.ok && payload?.ok) return;
  throw new Error(payload?.details ? String(payload.details) : `HTTP ${response.status}`);
}

/**
 * 安全解析 JSON 响应：对 HTML/空响应给出可读错误，避免直接抛原生 SyntaxError。
 */
async function parseJsonResponse(response: Response): Promise<JsonResponse> {
  const responseText = await response.text();
  const normalizedResponseText = String(responseText ?? "");
  if (!normalizedResponseText.trim()) return {};

  try {
    return JSON.parse(normalizedResponseText) as JsonResponse;
  } catch {
    const snippet = normalizedResponseText.slice(0, 120).replace(/\s+/g, " ");
    throw new Error(`non_json_response status=${response.status} body=${snippet}`);
  }
}

/**
 * 拉取当前登录用户配置。
 */
export async function fetchUserSettingsRequest(): Promise<UserSettings> {
  const response = await fetchSameOriginWithAuth("/api/user-settings");
  const payload = await parseJsonResponse(response);
  assertResponseOk(response, payload);
  return normalizeUserSettings(payload.settings ?? DEFAULT_USER_SETTINGS);
}

/**
 * 覆盖写入当前登录用户配置。
 */
export async function replaceUserSettingsRequest(settings: UserSettings): Promise<UserSettings> {
  const response = await fetchSameOriginWithAuth("/api/user-settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ settings }),
  });
  const payload = await parseJsonResponse(response);
  assertResponseOk(response, payload);
  return normalizeUserSettings(payload.settings ?? settings);
}
