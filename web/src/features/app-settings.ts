type ModelReasoningEffort = { reasoningEffort: string; description?: string };
type ModelListItem = {
  id: string;
  model: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  supportedReasoningEfforts?: ModelReasoningEffort[];
  defaultReasoningEffort?: string;
  isDefault?: boolean;
};

type ThreadModelOverride = {
  model?: string;
  reasoningEffort?: string;
};

type WebModelDefaults = {
  model?: string;
  reasoningEffort?: string;
};

type ThreadPermissionsOverride = {
  approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
};

type CollaborationModeKind = "plan" | "default";
type CollaborationMode = {
  mode: CollaborationModeKind;
  settings: {
    model: string;
    developer_instructions?: string | null;
    reasoning_effort?: string | null;
  };
};

export const THREAD_NAME_OVERRIDES_STORAGE_KEY = "threadNameOverrides";
export const THREAD_MODEL_OVERRIDES_STORAGE_KEY = "threadModelOverrides";
export const WEB_MODEL_DEFAULTS_STORAGE_KEY = "webModelDefaults";
export const CUSTOM_MODELS_STORAGE_KEY = "customModels";
export const THREAD_PERMISSIONS_OVERRIDES_STORAGE_KEY = "threadPermissionsOverrides";
export const THREAD_COLLAB_OVERRIDES_STORAGE_KEY = "threadCollaborationOverrides";
export const CHAT_COMPACT_VIEW_STORAGE_KEY = "chatCompactView";
// 历史遗留键：仅保留兼容读取，不再作为主数据源写入。
export const WORKSPACES_STORAGE_KEY = "workspaces";
export const DEFAULT_WORKSPACE_STORAGE_KEY = "defaultWorkspace";

function safeParseJsonObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function readWorkspaces(): string[] {
  // 兼容旧版本本地数据，供迁移场景按需读取。
  const raw = localStorage.getItem(WORKSPACES_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of parsed) {
      if (typeof v !== "string") continue;
      const cwd = v.trim();
      if (!cwd) continue;
      if (seen.has(cwd)) continue;
      seen.add(cwd);
      out.push(cwd);
    }
    return out;
  } catch {
    return [];
  }
}

export function readDefaultWorkspace(): string | null {
  const raw = localStorage.getItem(DEFAULT_WORKSPACE_STORAGE_KEY);
  const cwd = String(raw ?? "").trim();
  return cwd ? cwd : null;
}

export function readThreadNameOverrides(): Record<string, string> {
  const obj = safeParseJsonObject(localStorage.getItem(THREAD_NAME_OVERRIDES_STORAGE_KEY));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== "string") continue;
    const name = v.trim();
    if (!name) continue;
    out[k] = name;
  }
  return out;
}

export function readThreadModelOverrides(): Record<string, ThreadModelOverride> {
  const obj = safeParseJsonObject(localStorage.getItem(THREAD_MODEL_OVERRIDES_STORAGE_KEY));
  const out: Record<string, ThreadModelOverride> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const raw = v as any;
    const model = typeof raw.model === "string" ? raw.model.trim() : "";
    const reasoningEffort = typeof raw.reasoningEffort === "string" ? raw.reasoningEffort.trim() : "";
    out[k] = {
      model: model || undefined,
      reasoningEffort: reasoningEffort || undefined,
    };
  }
  return out;
}

export function readWebModelDefaults(): WebModelDefaults {
  const obj = safeParseJsonObject(localStorage.getItem(WEB_MODEL_DEFAULTS_STORAGE_KEY));
  const raw = obj as any;
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  const reasoningEffort = typeof raw.reasoningEffort === "string" ? raw.reasoningEffort.trim() : "";
  return {
    model: model || undefined,
    reasoningEffort: reasoningEffort || undefined,
  };
}

export function readCustomModels(): string[] {
  const raw = localStorage.getItem(CUSTOM_MODELS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of parsed) {
      if (typeof v !== "string") continue;
      const id = v.trim();
      if (!id) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  } catch {
    return [];
  }
}

export function mergeModelLists(serverModels: ModelListItem[] | null, customModels: string[]): ModelListItem[] | null {
  const merged: ModelListItem[] = [];
  const seen = new Set<string>();
  const add = (m: ModelListItem) => {
    const id = String(m.model || m.id || "").trim();
    if (!id) return;
    if (seen.has(id)) return;
    seen.add(id);
    merged.push(m);
  };
  for (const m of serverModels ?? []) add(m);
  for (const id of customModels) {
    const modelId = id.trim();
    if (!modelId) continue;
    if (seen.has(modelId)) continue;
    seen.add(modelId);
    merged.push({ id: modelId, model: modelId, displayName: modelId, description: "自定义模型" });
  }
  return merged.length ? merged : null;
}

export function readThreadPermissionsOverrides(): Record<string, ThreadPermissionsOverride> {
  const obj = safeParseJsonObject(localStorage.getItem(THREAD_PERMISSIONS_OVERRIDES_STORAGE_KEY));
  const out: Record<string, ThreadPermissionsOverride> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const raw = v as any;
    const approvalPolicy =
      raw.approvalPolicy === "untrusted" || raw.approvalPolicy === "on-failure" || raw.approvalPolicy === "on-request" || raw.approvalPolicy === "never"
        ? (raw.approvalPolicy as ThreadPermissionsOverride["approvalPolicy"])
        : undefined;
    const sandbox =
      raw.sandbox === "read-only" || raw.sandbox === "workspace-write" || raw.sandbox === "danger-full-access"
        ? (raw.sandbox as ThreadPermissionsOverride["sandbox"])
        : undefined;
    out[k] = { approvalPolicy, sandbox };
  }
  return out;
}

export function readThreadCollaborationOverrides(): Record<string, CollaborationMode> {
  const obj = safeParseJsonObject(localStorage.getItem(THREAD_COLLAB_OVERRIDES_STORAGE_KEY));
  const out: Record<string, CollaborationMode> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const raw = v as any;
    const mode = raw.mode === "plan" || raw.mode === "default" ? (raw.mode as CollaborationModeKind) : null;
    const settings = raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings) ? (raw.settings as any) : null;
    const model = settings && typeof settings.model === "string" ? settings.model.trim() : "";
    if (!mode || !model) continue;
    out[k] = {
      mode,
      settings: {
        model,
        developer_instructions:
          typeof settings.developer_instructions === "string" ? settings.developer_instructions : settings.developer_instructions ?? null,
        reasoning_effort:
          mode === "plan" ? null : typeof settings.reasoning_effort === "string" ? settings.reasoning_effort : settings.reasoning_effort ?? null,
      },
    };
  }
  return out;
}

export function displayThreadTitle(threadId: string, fallback: string, overrides: Record<string, string>): string {
  return overrides[threadId]?.trim() || fallback;
}

export function parseSlashLine(input: string): { cmd: string; args: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed === "/") return { cmd: "/", args: "" };
  const m = /^\/(\S+)(?:\s+(.*))?$/.exec(trimmed);
  if (!m) return null;
  return { cmd: `/${m[1]}`, args: String(m[2] ?? "").trim() };
}

export function extractThreadIdFromParams(params: unknown): string | null {
  const p = params as any;
  const candidates = [p?.threadId, p?.conversationId, p?.thread_id, p?.conversation_id];
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const trimmed = c.trim();
    if (trimmed) return trimmed;
  }
  return null;
}
