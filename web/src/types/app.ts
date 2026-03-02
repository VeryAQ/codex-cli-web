export type ThreadSummary = {
  id: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  modelProvider: string;
};

export type Thread = {
  id: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  modelProvider: string;
  turns?: unknown[];
  turnsStart?: number;
  turnsTotal?: number;
};

export type ApiStatus = {
  ok: boolean;
  nowMs: number;
  server: {
    pid: number;
    startedAtMs: number;
    uptimeMs: number;
  };
  webUi?: {
    version: string | null;
  };
  codex?: {
    pid: number | null;
    running: boolean;
    ready: boolean;
    readyState: "starting" | "ready" | "error";
    readyError?: string;
    lastExit?: { code: number | null; signal: string | null };
  };
  codexTask?: {
    busy: boolean;
    activeTurnCount: number;
    activeThreads: string[];
    activeByThread: Record<string, number>;
    lastEventAtMs: number | null;
  };
  ws?: { clients: number };
};

export type WsReady = { type: "ready"; serverVersion: string; threads: ThreadSummary[] };
export type WsStatus = { type: "status"; snapshot: { codex?: ApiStatus["codex"]; codexTask?: ApiStatus["codexTask"]; ws?: ApiStatus["ws"] } };
export type WsThreads = { type: "threads"; threads: ThreadSummary[]; requestId?: string; cwd?: string | null };
export type WsThreadOpened = { type: "thread_opened"; thread: Thread; chatItems?: ChatItem[] };
export type WsAck = {
  type: "ack";
  ackType: "submit" | "open_thread" | "load_thread_turns" | "interrupt" | "respond_user_input";
  clientMessageId: string;
  threadId?: string;
  requestId?: string | number;
};
export type WsUserInputRequired = {
  type: "user_input_required";
  requestId: string | number;
  threadId?: string | null;
  method: string;
  params: unknown;
  fileChanges?: FileChange[];
};
export type WsUserInputResolved = {
  type: "user_input_resolved";
  requestId: string | number;
  threadId: string | null;
  method?: string;
  response?: unknown;
  mappedResponse?: unknown;
  requestParams?: unknown;
};
export type WsError = { type: "error"; message: string; details?: unknown; clientMessageId?: string; requestId?: string };
export type WsThreadTurns = {
  type: "thread_turns";
  threadId: string;
  turns: unknown[];
  turnsStart: number;
  turnsTotal: number;
  chatItems?: ChatItem[];
};

/**
 * 文本指标：用于折叠阈值与高度估算。
 */
export type TextMetrics = {
  lines: number;
  chars: number;
};

/**
 * 后端解析后的 Markdown AST（HAST 精简版，可 JSON 序列化）。
 */
export type UiMarkdownAst = {
  type: "root" | "element" | "text";
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: UiMarkdownAst[];
  value?: string;
};

/**
 * CLI 风格 system 工具调用摘要里的“阶段”节点。
 */
export type SystemToolCallStage = {
  title: string;
  steps: string[];
};

/**
 * 解析后的 system 工具调用摘要结构。
 */
export type SystemToolCallSummary = {
  stages: SystemToolCallStage[];
  statusLines: string[];
};

/**
 * ChatItem 的补丁结构：仅覆盖需要变更的字段。
 */
export type ChatItemPatch = {
  text?: string;
  plainText?: string;
  metrics?: TextMetrics;
  render?: ChatItem["render"];
  diff?: DiffData;
  markdownAst?: UiMarkdownAst | null;
  systemToolCallSummary?: SystemToolCallSummary | null;
};

/**
 * 后端投影后的增量操作；前端只需要按 op 合并并渲染即可。
 */
export type ChatOp =
  | { op: "upsert"; item: ChatItem; preserveTs?: boolean }
  | { op: "text_delta"; id: string; ts: number; role: ChatItem["role"]; delta: string; render?: ChatItem["render"] }
  | { op: "diff_output_delta"; id: string; ts: number; delta: string }
  | { op: "finalize"; id: string; ts: number; patch?: ChatItemPatch }
  | { op: "mark_all_streaming_done"; ts: number }
  | { op: "mark_streaming_done_by_prefix"; ts: number; prefix: string };

export type WsChatOps = { type: "chat_ops"; threadId: string; ops: ChatOp[] };
export type WsTodoPlanUpdateMessage = { type: "todo_plan_update"; update: TodoPlanUpdate };
export type WsThreadContextUsage = { type: "thread_context_usage"; threadId: string; usagePercent: number };
export type WsServerMessage =
  | WsAck
  | WsReady
  | WsStatus
  | WsThreads
  | WsThreadOpened
  | WsThreadTurns
  | WsChatOps
  | WsTodoPlanUpdateMessage
  | WsThreadContextUsage
  | WsUserInputRequired
  | WsUserInputResolved
  | WsError;

export type ThreadTurnsMeta = {
  createdAtMs: number;
  turnsStart: number;
  turnsTotal: number;
  loadingOlder: boolean;
};

/**
 * 线程历史消息分页（HTTP `/api/history/.../messages`）元信息。
 */
export type ThreadHistoryPagingMeta = {
  /**
   * beforeTs：下一页“更早消息”的游标（ms）；null 表示尚未准备好或无需翻页。
   */
  beforeTs: number | null;
  /**
   * hasMore：是否可能存在更早的消息；当接口返回空页或游标无法推进时会置为 false。
   */
  hasMore: boolean;
  /**
   * loadingOlder：是否正在拉取更早消息。
   */
  loadingOlder: boolean;
};

export type PendingRequest = {
  requestId: string | number;
  threadId: string | null;
  method: string;
  params: any;
  fileChanges?: FileChange[];
};

export type PendingUserInputDraft = {
  answers: Record<string, string>;
  remembered: Record<string, string>;
};

export type PendingAttachment = {
  localPath: string;
  apiUrl: string;
  filename: string;
  originalName?: string;
  mime: string;
  size: number;
  withinCodexCwd?: boolean;
};

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";
export type BackendReachability = "checking" | "online" | "offline";
export type AppTheme = "light" | "dark";

// 与后端用户角色保持一致：用于区分 admin 权限与普通成员权限。
export type UserRole = "admin" | "member";

// `/api/auth/me` 的用户信息：
// - workspaces: 当前生效的权限根目录（已通过服务端全局边界过滤）；
// - assignedWorkspaces: 管理员原始分配目录（用于展示“已分配但未生效”提示）。
export type AuthMe = {
  username: string;
  role: UserRole;
  workspaces: string[];
  assignedWorkspaces?: string[];
};

// 用户自建工作目录接口响应体：与 auth/me.workspaces（权限根目录）语义分离。
export type UserWorkspaceDirsResponse = {
  workspaceDirs: string[];
};

export type FileChange = {
  path: string;
  kind: string;
  diff: string;
};

export type DiffData = {
  title: string;
  changes: FileChange[];
  output?: string;
};

/**
 * Web UI 的单条聊天消息结构（用于渲染与历史合并）。
 */
export type ChatItem = {
  id: string;
  ts: number;
  role: "user" | "assistant" | "system" | "reasoning";
  text: string;
  /**
   * plainText：用于复制/折叠预览的“纯文本”（terminal 会做转义与擦除序列归一化）。
   */
  plainText?: string;
  /**
   * metrics：文本指标；优先由后端/增量合并逻辑维护，避免前端重复扫描大字符串。
   */
  metrics?: TextMetrics;
  clientMessageId?: string;
  deliveryStatus?: MessageDeliveryStatus;
  deliveryError?: string;
  streaming?: boolean;
  render?: "text" | "terminal" | "diff" | "approval";
  diff?: DiffData;
  /**
   * markdownAst：后端解析后的 Markdown AST（仅对 text 渲染场景生效）。
   */
  markdownAst?: UiMarkdownAst | null;
  /**
   * systemToolCallSummary：后端解析后的 system 工具调用摘要（仅对 system/text 生效）。
   */
  systemToolCallSummary?: SystemToolCallSummary | null;
};

/**
 * Codex CLI 的 TODO/Checklist（由 `update_plan` / `turn/plan/updated` 驱动）。
 * 说明：Web 侧统一把 status 规范化为 snake_case，便于样式与统计。
 */
export type TodoPlanStepStatus = "pending" | "in_progress" | "completed";

/**
 * TODO/Checklist 的单步条目。
 */
export type TodoPlanStep = {
  status: TodoPlanStepStatus;
  step: string;
};

/**
 * 某个线程当前最新的 TODO/Checklist 状态快照。
 */
export type TodoPlanState = {
  turnId: string | null;
  explanation: string | null;
  plan: TodoPlanStep[];
  updatedAtMs: number;
};

/**
 * WS 事件解析后的 TODO 更新载荷（用于上报到 App 状态）。
 */
export type TodoPlanUpdate = {
  threadId: string;
  turnId: string | null;
  explanation: string | null;
  plan: TodoPlanStep[];
};

export type MessageDeliveryStatus = "pending" | "sent" | "failed";

export type ChatRow =
  | { kind: "msg"; msg: ChatItem }
  | {
      kind: "attachments";
      key: string;
      userMsgId: string;
      items: ChatItem[];
      systemCount: number;
      reasoningCount: number;
      hasStreaming: boolean;
      autoCollapsed: boolean;
    };

export type ModelReasoningEffort = { reasoningEffort: string; description?: string };
export type ModelListItem = {
  id: string;
  model: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  supportedReasoningEfforts?: ModelReasoningEffort[];
  defaultReasoningEffort?: string;
  isDefault?: boolean;
};

export type ExperimentalFeature = {
  name: string;
  stage: string;
  displayName?: string | null;
  description?: string | null;
  announcement?: string | null;
  enabled: boolean;
  defaultEnabled: boolean;
};

export type SkillItem = {
  name: string;
  description?: string;
  path: string;
  scope?: string;
  enabled: boolean;
};

export type SkillsByCwd = { cwd: string; skills: SkillItem[] };

export type ThreadStartDefaults = {
  approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  model?: string;
  reasoningEffort?: string;
  /**
   * 历史消息分页默认大小（按 user/assistant 边界计数）。
   *
   * 说明：
   * - 来源于后端 `/api/config`；
   * - 用于首屏裁剪与“加载更早消息”逐页翻看；
   * - 若缺失则前端回退默认值。
   */
  historyPageLimit?: number;
};

export type ThreadModelOverride = {
  model?: string;
  reasoningEffort?: string;
};

export type WebModelDefaults = {
  model?: string;
  reasoningEffort?: string;
};

export type ThreadPermissionsOverride = {
  approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
};

export type CollaborationModeKind = "plan" | "default";
export type CollaborationMode = {
  mode: CollaborationModeKind;
  settings: { model: string; developer_instructions?: string | null; reasoning_effort?: string | null };
};

export type CollaborationModeMask = {
  name: string;
  mode?: CollaborationModeKind | null;
  model?: string | null;
  developer_instructions?: string | null;
  reasoning_effort?: string | null;
};

/**
 * 用户可跨端同步的 Web 偏好配置。
 */
export type UserSettings = {
  locale: "zh-CN" | "en-US";
  theme: AppTheme;
  accentColor: string | null;
  backgroundColor: string | null;
  sidebarCollapsed: boolean;
  compactView: boolean;
  threadNameOverrides: Record<string, string>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  customModels: string[];
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  defaultWorkspace: string | null;
};

export type SlashCommandDef = {
  name:
    | "/"
    | "/help"
    | "/plan"
    | "/default"
    | "/workspace"
    | "/model"
    | "/permissions"
    | "/experimental"
    | "/skills"
    | "/mcp"
    | "/review"
    | "/rename"
    | "/new"
    | "/resume"
    | "/compact"
    | "/fork"
    | "/archive"
    | "/unarchive"
    | "/rollback";
  description: string;
  args?: string;
};
