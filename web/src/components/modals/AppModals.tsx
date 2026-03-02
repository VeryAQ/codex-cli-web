import { useEffect, useMemo, useState } from "react";
import { displayWorkspaceName, matchesWorkspaceRightFuzzy, sortWorkspacesUnique } from "../../features/workspaces";
import { fetchCwdSuggestions, getCwdSuggestErrorMessage } from "../../features/cwd-suggest";
import { fetchFileChangesViewItems } from "../../features/file-changes-view-api";
import { mergeFileChangesModalItems, type FileChangesChatItem } from "../../features/file-changes-modal-items";
import { FileChangesEntry } from "./FileChangesEntry";

type FileChange = {
  path: string;
  kind: string;
  diff: string;
};

type DiffData = {
  title: string;
  changes: FileChange[];
  output?: string;
};

type ChatItem = {
  id: string;
  ts: number;
  role: "user" | "assistant" | "system" | "reasoning";
  text: string;
  streaming?: boolean;
  render?: "text" | "terminal" | "diff" | "approval";
  diff?: DiffData;
};

type ThreadSummary = {
  id: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  modelProvider: string;
};

type ModelReasoningEffort = {
  reasoningEffort: string;
  description?: string;
};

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

type ThreadStartDefaults = {
  approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  model?: string;
  reasoningEffort?: string;
};

type ThreadModelOverride = {
  model?: string;
  reasoningEffort?: string;
};

type WebModelDefaults = {
  model?: string;
  reasoningEffort?: string;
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

type ThreadPermissionsOverride = {
  approvalPolicy?: "untrusted" | "on-failure" | "on-request" | "never";
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
};

type ExperimentalFeature = {
  name: string;
  stage: string;
  displayName?: string | null;
  description?: string | null;
  announcement?: string | null;
  enabled: boolean;
  defaultEnabled: boolean;
};

type SkillItem = {
  name: string;
  description?: string;
  path: string;
  scope?: string;
  enabled: boolean;
};

type SkillsByCwd = {
  cwd: string;
  skills: SkillItem[];
};

export function FileChangesModal(props: { threadId: string; items: Array<ChatItem & { diff: DiffData }>; onClose: () => void }) {
  // apiItems：弹窗打开时通过 API 拉取到的“历史变更摘要基线”。
  const [apiItems, setApiItems] = useState<FileChangesChatItem[] | null>(null);
  // loading：API 拉取状态（用于给用户“正在拉取历史变更”的反馈）。
  const [loading, setLoading] = useState(false);
  // loadError：API 拉取失败提示（失败时仍展示实时流缓存）。
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void fetchFileChangesViewItems(props.threadId)
      .then((items) => {
        if (cancelled) return;
        setApiItems(items);
      })
      .catch((err) => {
        if (cancelled) return;
        const message = String((err as any)?.message ?? err ?? "").trim() || "加载失败";
        setLoadError(message);
        setApiItems(null);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [props.threadId]);

  // items：合并 API 基线与 WS 流实时追加列表，按时间倒序展示。
  const items = useMemo(
    () =>
      mergeFileChangesModalItems({
        apiItems,
        streamingItems: props.items as FileChangesChatItem[],
      }),
    [apiItems, props.items],
  );
  const totalFiles = useMemo(() => items.reduce((acc, it) => acc + it.diff.changes.length, 0), [items]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.onClose]);

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal modalChanges">
        <div className="modalHeader">
          <div className="modalTitle">文件变更列表</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>

        <div className="changesBody">
          <div className="changesSummary">
            共 {items.length} 次变更 · {totalFiles} 个文件（按时间倒序）
          </div>
          {loading ? <div className="changesSummary">正在加载最新文件变更…</div> : null}
          {loadError ? <div className="changesSummary">加载失败，已展示当前缓存：{loadError}</div> : null}

          <div className="changesList">
            {items.map((m) => (
              <FileChangesEntry key={m.id} threadId={props.threadId} item={m} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ModelModal(props: {
  threadId: string | null;
  modelList: ModelListItem[] | null;
  modelListLoading: boolean;
  modelListError: string | null;
  customModels: string[];
  onAddCustomModel: (modelId: string) => boolean;
  onRemoveCustomModel: (modelId: string) => void;
  defaults: ThreadStartDefaults;
  overrides: Record<string, ThreadModelOverride>;
  webDefaults: WebModelDefaults;
  onLoadModels: () => void;
  onSetThreadOverride: (threadId: string, next: ThreadModelOverride) => void;
  onClearThreadOverride: (threadId: string) => void;
  onSetWebDefaults: (next: WebModelDefaults) => void;
  onClearWebDefaults: () => void;
  onClose: () => void;
}) {
  const effective = useMemo(() => {
    const tid = props.threadId;
    const ov = tid ? props.overrides[tid] : undefined;
    const webModel = String(props.webDefaults.model ?? "").trim();
    const webEffort = String(props.webDefaults.reasoningEffort ?? "").trim();
    const cliModel = String(props.defaults.model ?? "").trim();
    const cliEffort = String(props.defaults.reasoningEffort ?? "").trim();
    const defaultModel = webModel || cliModel;
    const defaultEffort = webEffort || cliEffort;
    return {
      defaultModel,
      defaultEffort,
      overrideModel: String(ov?.model ?? "").trim(),
      overrideEffort: String(ov?.reasoningEffort ?? "").trim(),
      webModel,
      webEffort,
      cliModel,
      cliEffort,
    };
  }, [props.threadId, props.overrides, props.webDefaults.model, props.webDefaults.reasoningEffort, props.defaults.model, props.defaults.reasoningEffort]);

  const [alsoDefault, setAlsoDefault] = useState(!props.threadId);
  const [model, setModel] = useState(props.threadId ? effective.overrideModel : effective.webModel);
  const [reasoningEffort, setReasoningEffort] = useState(props.threadId ? effective.overrideEffort : effective.webEffort);
  const [customInput, setCustomInput] = useState("");

  useEffect(() => {
    props.onLoadModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const selectedModel = useMemo(() => {
    const lookup = (model.trim() || effective.defaultModel || "").trim();
    if (!props.modelList || !lookup) return null;
    return props.modelList.find((m) => m.model === lookup || m.id === lookup) ?? null;
  }, [props.modelList, model, effective.defaultModel]);

  const modelOptions = useMemo(() => {
    const options = props.modelList ?? [];
    const current = model.trim();
    if (!current) return options;
    const found = options.some((m) => (m.model || m.id) === current);
    if (found) return options;
    return [{ id: current, model: current, displayName: `${current}（当前）`, description: "当前选择的模型不在列表中" }, ...options];
  }, [props.modelList, model]);

  const effortOptions: ModelReasoningEffort[] = useMemo(() => {
    const supported = Array.isArray(selectedModel?.supportedReasoningEfforts) ? selectedModel!.supportedReasoningEfforts! : [];
    if (supported.length) return supported;
    return [
      { reasoningEffort: "low", description: "更快、推理更轻" },
      { reasoningEffort: "medium", description: "均衡" },
      { reasoningEffort: "high", description: "更深推理" },
      { reasoningEffort: "xhigh", description: "更高推理强度" },
    ];
  }, [selectedModel]);

  useEffect(() => {
    // Keep empty to mean "follow default" unless the user explicitly set a model/default.
    if (!reasoningEffort) return;
    if (!effortOptions.some((o) => o.reasoningEffort === reasoningEffort)) {
      setReasoningEffort(effortOptions[0]?.reasoningEffort ?? "");
    }
  }, [reasoningEffort, effortOptions]);

  const save = () => {
    const nextModel = model.trim() || undefined;
    const nextEffort = reasoningEffort.trim() || undefined;

    if (props.threadId) {
      if (!nextModel && !nextEffort) props.onClearThreadOverride(props.threadId);
      else props.onSetThreadOverride(props.threadId, { model: nextModel, reasoningEffort: nextEffort });
    }

    if (alsoDefault || !props.threadId) {
      if (!nextModel && !nextEffort) props.onClearWebDefaults();
      else props.onSetWebDefaults({ model: nextModel, reasoningEffort: nextEffort });
    }

    props.onClose();
  };

  const clearThread = () => {
    if (props.threadId) props.onClearThreadOverride(props.threadId);
  };

  const clearDefault = () => {
    props.onClearWebDefaults();
  };

  const defaultSource = effective.webModel || effective.webEffort ? "Web 默认（已覆盖）" : "codex-cli 默认";
  const defaultSummary = `默认：${defaultSource}${effective.defaultModel ? ` · model=${effective.defaultModel}` : ""}${
    effective.defaultEffort ? ` · effort=${effective.defaultEffort}` : ""
  }`;

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">模型设置</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">
          {props.threadId ? "将应用到当前线程后续消息（已发送的消息不受影响）。" : "用于设置 Web 默认（新线程/未覆盖线程生效）。"}
        </div>
        <div className="modalBody">
          <div className="questionText">{defaultSummary}</div>
          <div style={{ height: 12 }} />

          {props.threadId ? (
            <label className="questionText" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
              <input type="checkbox" checked={alsoDefault} onChange={(e) => setAlsoDefault(e.target.checked)} />
              同时设为 Web 默认（覆盖 codex-cli 默认）
            </label>
          ) : null}

	          <div className="questionHeader">模型</div>
	          {props.modelListLoading ? <div className="questionText">加载中…</div> : null}
	          {props.modelListError ? <div className="questionText">加载失败：{props.modelListError}</div> : null}
	          {modelOptions && modelOptions.length ? (
	            <select className="otherInput" value={model} onChange={(e) => setModel(e.target.value)}>
	              <option value="">（跟随默认）</option>
	              {modelOptions.map((m) => (
	                <option key={m.id} value={m.model || m.id}>
	                  {m.displayName || m.model || m.id}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="otherInput"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="手动输入 model id，例如：gpt-5.2-codex"
            />
          )}

          {selectedModel?.description ? <div className="questionText">{selectedModel.description}</div> : null}

          <div style={{ height: 10 }} />

          <div className="questionText">自定义模型（本机浏览器保存）：</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
            <input
              className="otherInput"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="输入 model id 并添加到自定义列表"
              style={{ flex: 1 }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const id = customInput.trim();
                if (!id) return;
                props.onAddCustomModel(id);
                setModel(id);
                setCustomInput("");
              }}
            />
            <button
              onClick={() => {
                const id = customInput.trim();
                if (!id) return;
                props.onAddCustomModel(id);
                setModel(id);
                setCustomInput("");
              }}
              disabled={!customInput.trim()}
              title="添加到自定义列表并选中"
            >
              添加
            </button>
          </div>

          {props.customModels.length ? (
            <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
              {props.customModels.map((id) => (
                <div
                  key={id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    border: "1px solid rgba(127,127,127,0.35)",
                    borderRadius: 999,
                    padding: "4px 10px",
                  }}
                >
                  <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{id}</span>
                  <button onClick={() => setModel(id)} title="选中这个自定义模型" style={{ padding: "2px 8px" }}>
                    选中
                  </button>
                  <button
                    className="danger"
                    onClick={() => props.onRemoveCustomModel(id)}
                    title="从自定义列表删除（不会自动清除线程/默认里的选择）"
                    style={{ padding: "2px 8px" }}
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="questionText" style={{ marginTop: 6 }}>
              暂无自定义模型。
            </div>
          )}

          <div style={{ height: 12 }} />

          <div className="questionHeader">推理强度</div>
          <select className="otherInput" value={reasoningEffort} onChange={(e) => setReasoningEffort(e.target.value)}>
            <option value="">（跟随默认）</option>
            {effortOptions.map((o) => (
              <option key={o.reasoningEffort} value={o.reasoningEffort}>
                {o.reasoningEffort}
                {o.description ? ` - ${o.description}` : ""}
              </option>
            ))}
          </select>

          <div className="questionText">说明：推理强度会在每次发送消息时附带给后端（按消息生效）。</div>
        </div>
        <div className="modalActions">
          <button onClick={save}>保存</button>
          {props.threadId ? (
            <button className="danger" onClick={clearThread} title="清除当前线程覆盖（恢复为默认）">
              清除线程
            </button>
          ) : null}
          <button className="danger" onClick={clearDefault} title="清除 Web 默认（恢复为 codex-cli 默认）">
            清除默认
          </button>
        </div>
      </div>
    </div>
  );
}

export function CollaborationModelModal(props: {
  threadId: string | null;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  modelList: ModelListItem[] | null;
  modelListLoading: boolean;
  modelListError: string | null;
  customModels: string[];
  onAddCustomModel: (modelId: string) => boolean;
  onRemoveCustomModel: (modelId: string) => void;
  onLoadModels: () => void;
  onSetThreadCollaborationOverride: (threadId: string, next: CollaborationMode) => void;
  onClearThreadCollaborationOverride: (threadId: string) => void;
  onSetThreadOverride: (threadId: string, next: ThreadModelOverride) => void;
  onClose: () => void;
}) {
  const effective = useMemo(() => {
    const tid = props.threadId;
    const ov = tid ? props.threadCollaborationOverrides[tid] : undefined;
    const base = ov ?? null;
    const effortOv = tid ? props.threadModelOverrides[tid] : undefined;
    return {
      base,
      model: String(base?.settings.model ?? "").trim(),
      reasoningEffort: String(effortOv?.reasoningEffort ?? "").trim(),
    };
  }, [props.threadId, props.threadCollaborationOverrides, props.threadModelOverrides]);

  const [model, setModel] = useState(effective.model);
  const [reasoningEffort, setReasoningEffort] = useState(effective.reasoningEffort);
  const [customInput, setCustomInput] = useState("");

  useEffect(() => {
    props.onLoadModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const selectedModel = useMemo(() => {
    if (!props.modelList || !model) return null;
    return props.modelList.find((m) => m.model === model || m.id === model) ?? null;
  }, [props.modelList, model]);

  const modelOptions = useMemo(() => {
    const options = props.modelList ?? [];
    const current = model.trim();
    if (!current) return options;
    const found = options.some((m) => (m.model || m.id) === current);
    if (found) return options;
    return [{ id: current, model: current, displayName: `${current}（当前）`, description: "当前选择的模型不在列表中" }, ...options];
  }, [props.modelList, model]);

  const effortOptions: ModelReasoningEffort[] = useMemo(() => {
    const supported = Array.isArray(selectedModel?.supportedReasoningEfforts) ? selectedModel!.supportedReasoningEfforts! : [];
    if (supported.length) return supported;
    return [
      { reasoningEffort: "low", description: "更快、推理更轻" },
      { reasoningEffort: "medium", description: "均衡" },
      { reasoningEffort: "high", description: "更深推理" },
      { reasoningEffort: "xhigh", description: "更高推理强度" },
    ];
  }, [selectedModel]);

  useEffect(() => {
    if (!reasoningEffort) return;
    if (!effortOptions.some((o) => o.reasoningEffort === reasoningEffort)) {
      setReasoningEffort(effortOptions[0]?.reasoningEffort ?? "");
    }
  }, [reasoningEffort, effortOptions]);

  useEffect(() => {
    if (!effective.base) props.onClose();
  }, [effective.base, props.onClose]);

  const base = effective.base;
  if (!base) return null;

  const save = () => {
    const nextModel = model.trim();
    if (!nextModel) return;
    const nextEffort = reasoningEffort.trim() || undefined;
    const next: CollaborationMode = { ...base, settings: { ...base.settings, model: nextModel, reasoning_effort: null } };

    if (props.threadId) {
      props.onSetThreadCollaborationOverride(props.threadId, next);
      props.onSetThreadOverride(props.threadId, { reasoningEffort: nextEffort });
    }

    props.onClose();
  };

  const clear = () => {
    if (props.threadId) props.onClearThreadCollaborationOverride(props.threadId);
    props.onClose();
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">协作模式 · 模型设置</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">当前协作模式：{base.mode === "plan" ? "Plan" : "默认"}</div>
        <div className="modalBody">
	          <div className="questionHeader">模型</div>
	          {props.modelListLoading ? <div className="questionText">加载中…</div> : null}
	          {props.modelListError ? <div className="questionText">加载失败：{props.modelListError}</div> : null}
	          {modelOptions && modelOptions.length ? (
	            <select className="otherInput" value={model} onChange={(e) => setModel(e.target.value)}>
	              {modelOptions.map((m) => (
	                <option key={m.id} value={m.model || m.id}>
	                  {m.displayName || m.model || m.id}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="otherInput"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="手动输入 model id，例如：gpt-5.2-codex"
            />
          )}

          {selectedModel?.description ? <div className="questionText">{selectedModel.description}</div> : null}

          <div style={{ height: 10 }} />

          <div className="questionText">自定义模型（本机浏览器保存）：</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
            <input
              className="otherInput"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="输入 model id 并添加到自定义列表"
              style={{ flex: 1 }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const id = customInput.trim();
                if (!id) return;
                props.onAddCustomModel(id);
                setModel(id);
                setCustomInput("");
              }}
            />
            <button
              onClick={() => {
                const id = customInput.trim();
                if (!id) return;
                props.onAddCustomModel(id);
                setModel(id);
                setCustomInput("");
              }}
              disabled={!customInput.trim()}
              title="添加到自定义列表并选中"
            >
              添加
            </button>
          </div>

          {props.customModels.length ? (
            <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
              {props.customModels.map((id) => (
                <div
                  key={id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    border: "1px solid rgba(127,127,127,0.35)",
                    borderRadius: 999,
                    padding: "4px 10px",
                  }}
                >
                  <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" }}>{id}</span>
                  <button onClick={() => setModel(id)} title="选中这个自定义模型" style={{ padding: "2px 8px" }}>
                    选中
                  </button>
                  <button
                    className="danger"
                    onClick={() => props.onRemoveCustomModel(id)}
                    title="从自定义列表删除（不会自动清除线程里的选择）"
                    style={{ padding: "2px 8px" }}
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="questionText" style={{ marginTop: 6 }}>
              暂无自定义模型。
            </div>
          )}

          <div style={{ height: 12 }} />

          <div className="questionHeader">推理强度</div>
          <select className="otherInput" value={reasoningEffort} onChange={(e) => setReasoningEffort(e.target.value)}>
            <option value="">（默认）</option>
            {effortOptions.map((o) => (
              <option key={o.reasoningEffort} value={o.reasoningEffort}>
                {o.reasoningEffort}
                {o.description ? ` - ${o.description}` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="modalActions">
          <button onClick={save} disabled={!model.trim()}>
            保存
          </button>
          <button className="danger" onClick={clear} title="清除当前线程协作模式覆盖">
            清除
          </button>
        </div>
      </div>
    </div>
  );
}

export function PermissionsModal(props: {
  threadId: string | null;
  defaults: ThreadStartDefaults;
  overrides: Record<string, ThreadPermissionsOverride>;
  onSetThreadOverride: (threadId: string, next: ThreadPermissionsOverride) => void;
  onClearThreadOverride: (threadId: string) => void;
  onNewThread: () => void;
  onClose: () => void;
}) {
  const threadOverride = props.threadId ? props.overrides[props.threadId] : undefined;
  const [applyToThread, setApplyToThread] = useState<boolean>(Boolean(props.threadId));

  const [preset, setPreset] = useState<"default" | "fullAccess" | "custom">("custom");
  const [approvalPolicy, setApprovalPolicy] = useState<string>(threadOverride?.approvalPolicy ?? props.defaults.approvalPolicy ?? "");
  const [sandbox, setSandbox] = useState<string>(threadOverride?.sandbox ?? props.defaults.sandbox ?? "");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const save = () => {
    const ap =
      approvalPolicy === "untrusted" || approvalPolicy === "on-failure" || approvalPolicy === "on-request" || approvalPolicy === "never"
        ? (approvalPolicy as ThreadStartDefaults["approvalPolicy"])
        : undefined;
    const sb =
      sandbox === "read-only" || sandbox === "workspace-write" || sandbox === "danger-full-access" ? (sandbox as ThreadStartDefaults["sandbox"]) : undefined;
    if (props.threadId && applyToThread) {
      if (!ap && !sb) props.onClearThreadOverride(props.threadId);
      else props.onSetThreadOverride(props.threadId, { approvalPolicy: ap, sandbox: sb });
    }
    props.onClose();
  };

  const clear = () => {
    if (props.threadId && applyToThread) props.onClearThreadOverride(props.threadId);
    props.onClose();
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">权限设置</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">对齐 codex-cli：可修改当前线程（从下一条消息生效）。新线程默认值来自 codex-cli 配置。</div>
        <div className="modalBody">
          {props.threadId ? (
            <label className="questionText" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
              <input
                type="checkbox"
                checked={applyToThread}
                onChange={(e) => {
                  const next = e.target.checked;
                  setApplyToThread(next);
                }}
              />
              应用到当前线程（从下一条消息开始）
            </label>
          ) : null}

          <div className="questionHeader">权限预设</div>
          <select
            className="otherInput"
            value={preset}
            onChange={(e) => {
              const next = e.target.value as any;
              if (next !== "default" && next !== "fullAccess" && next !== "custom") return;
              setPreset(next);
              if (next === "default") {
                setApprovalPolicy("on-request");
                setSandbox("workspace-write");
              } else if (next === "fullAccess") {
                setApprovalPolicy("never");
                setSandbox("danger-full-access");
              }
            }}
          >
            <option value="custom">自定义</option>
            <option value="default">默认（full-auto：on-request + workspace-write）</option>
            <option value="fullAccess">完全访问（危险：never + danger-full-access）</option>
          </select>

          <div style={{ height: 12 }} />

          <div className="questionHeader">审批策略（approvalPolicy）</div>
          <select
            className="otherInput"
            value={approvalPolicy}
            onChange={(e) => {
              setPreset("custom");
              setApprovalPolicy(e.target.value);
            }}
          >
            <option value="">（服务端默认）</option>
            <option value="untrusted">untrusted</option>
            <option value="on-failure">on-failure</option>
            <option value="on-request">on-request</option>
            <option value="never">never</option>
          </select>

          <div style={{ height: 12 }} />

          <div className="questionHeader">沙箱（sandbox）</div>
          <select
            className="otherInput"
            value={sandbox}
            onChange={(e) => {
              setPreset("custom");
              setSandbox(e.target.value);
            }}
          >
            <option value="">（服务端默认）</option>
            <option value="read-only">read-only</option>
            <option value="workspace-write">workspace-write</option>
            <option value="danger-full-access">danger-full-access</option>
          </select>

          <div className="questionText">
            提示：当前线程的修改会在发送下一条消息时透传给后端，并对后续 turn 持续生效。
          </div>
        </div>
        <div className="modalActions">
          <button onClick={save}>保存</button>
          <button onClick={props.onNewThread} title="用当前设置新建线程">
            新建线程
          </button>
          <button className="danger" onClick={clear} title="清除已勾选范围的设置">
            清除
          </button>
        </div>
      </div>
    </div>
  );
}

function stageLabel(stage: string): string {
  const s = stage.trim();
  if (!s) return "";
  if (s === "stable") return "稳定";
  if (s === "underDevelopment") return "开发中";
  if (s === "deprecated") return "已废弃";
  if (s === "removed") return "已移除";
  return s;
}

export function ExperimentalModal(props: {
  items: ExperimentalFeature[] | null;
  loading: boolean;
  error: string | null;
  onLoad: () => void;
  onSet: (name: string, enabled: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    props.onLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const filtered = useMemo(() => {
    const items = props.items ?? [];
    const query = q.trim().toLowerCase();
    if (!query) return items;
    return items.filter((it) => {
      const hay = `${it.name} ${it.displayName ?? ""} ${it.description ?? ""} ${it.stage}`.toLowerCase();
      return hay.includes(query);
    });
  }, [props.items, q]);

  const toggle = async (name: string, enabled: boolean) => {
    setLocalError(null);
    setSaving((prev) => ({ ...prev, [name]: true }));
    try {
      await props.onSet(name, enabled);
      await props.onLoad();
    } catch (err) {
      setLocalError(String(err));
    } finally {
      setSaving((prev) => ({ ...prev, [name]: false }));
    }
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">实验特性</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">开关会写入 Codex 配置（相当于设置 features.&lt;feature&gt;=true/false）。</div>
        <div className="modalBody">
          <input className="otherInput" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索 feature…" />
          {props.loading ? <div className="questionText">加载中…</div> : null}
          {props.error ? <div className="questionText">加载失败：{props.error}</div> : null}
          {localError ? <div className="questionText">保存失败：{localError}</div> : null}

          <div style={{ height: 10 }} />

          <div className="slashList">
            {filtered.map((it) => {
              const stage = stageLabel(it.stage);
              const title = it.displayName ?? it.name;
              const desc = it.description ?? it.announcement ?? "";
              const busy = Boolean(saving[it.name]);
              return (
                <div className="slashRow" key={it.name}>
                  <div className="slashRowLeft">
                    <div className="slashRowTitle">
                      <span className="slashRowName">{title}</span>
                      {stage ? <span className={`badge badge-${it.stage}`}>{stage}</span> : null}
                      {it.defaultEnabled ? <span className="badge">默认开</span> : null}
                    </div>
                    <div className="slashRowMeta">{it.name}</div>
                    {desc ? <div className="slashRowDesc">{desc}</div> : null}
                  </div>
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={Boolean(it.enabled)}
                      disabled={busy}
                      onChange={(e) => void toggle(it.name, e.target.checked)}
                    />
                    <span className="toggleUi" aria-hidden="true" />
                  </label>
                </div>
              );
            })}
          </div>
        </div>
        <div className="modalActions">
          <button onClick={props.onLoad} disabled={props.loading}>
            刷新
          </button>
        </div>
      </div>
    </div>
  );
}

export function SkillsModal(props: {
  items: SkillsByCwd[] | null;
  loading: boolean;
  error: string | null;
  onLoad: () => void;
  onSet: (path: string, enabled: boolean) => Promise<void>;
  onInsert: (skillName: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    props.onLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const flat = useMemo(() => {
    const groups = props.items ?? [];
    const out: Array<{ cwd: string; skill: SkillItem }> = [];
    for (const g of groups) {
      const skills = Array.isArray(g?.skills) ? g.skills : [];
      for (const s of skills) {
        if (!s?.name || !s?.path) continue;
        out.push({ cwd: String(g.cwd ?? ""), skill: s });
      }
    }
    const query = q.trim().toLowerCase();
    if (!query) return out;
    return out.filter(({ cwd, skill }) => {
      const hay = `${cwd} ${skill.name} ${skill.description ?? ""} ${skill.scope ?? ""} ${skill.path}`.toLowerCase();
      return hay.includes(query);
    });
  }, [props.items, q]);

  const toggle = async (path: string, enabled: boolean) => {
    setLocalError(null);
    setSaving((prev) => ({ ...prev, [path]: true }));
    try {
      await props.onSet(path, enabled);
      await props.onLoad();
    } catch (err) {
      setLocalError(String(err));
    } finally {
      setSaving((prev) => ({ ...prev, [path]: false }));
    }
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">技能</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">点“插入”会把 `$skill` 前缀插入到输入框，用于指定本次任务使用该 skill。</div>
        <div className="modalBody">
          <input className="otherInput" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索 skill…" />
          {props.loading ? <div className="questionText">加载中…</div> : null}
          {props.error ? <div className="questionText">加载失败：{props.error}</div> : null}
          {localError ? <div className="questionText">保存失败：{localError}</div> : null}

          <div style={{ height: 10 }} />

          <div className="slashList">
            {flat.map(({ cwd, skill }) => {
              const busy = Boolean(saving[skill.path]);
              return (
                <div className="slashRow" key={`${cwd}:${skill.path}`}>
                  <div className="slashRowLeft">
                    <div className="slashRowTitle">
                      <span className="slashRowName">{skill.name}</span>
                      {skill.scope ? <span className="badge">{skill.scope}</span> : null}
                    </div>
                    <div className="slashRowMeta">{cwd}</div>
                    {skill.description ? <div className="slashRowDesc">{skill.description}</div> : null}
                    <div className="slashRowMeta">{skill.path}</div>
                  </div>
                  <div className="slashRowActions">
                    <button type="button" className="miniBtn" onClick={() => props.onInsert(skill.name)} title="插入到输入框">
                      插入
                    </button>
                    <label className="toggle" title="启用/禁用（影响是否可被选择/使用）">
                      <input
                        type="checkbox"
                        checked={Boolean(skill.enabled)}
                        disabled={busy}
                        onChange={(e) => void toggle(skill.path, e.target.checked)}
                      />
                      <span className="toggleUi" aria-hidden="true" />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="modalActions">
          <button onClick={props.onLoad} disabled={props.loading}>
            刷新
          </button>
        </div>
      </div>
    </div>
  );
}

export function ResumeModal(props: { threads: ThreadSummary[]; onOpen: (threadId: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return props.threads;
    return props.threads.filter((t) => {
      const hay = `${t.id} ${t.preview ?? ""} ${t.cwd ?? ""} ${t.modelProvider ?? ""}`.toLowerCase();
      return hay.includes(query);
    });
  }, [props.threads, q]);

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">恢复会话</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">选择一个已保存线程打开（等价于 CLI 的 /resume）。</div>
        <div className="modalBody">
          <input className="otherInput" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索 threadId / preview / cwd…" />
          <div style={{ height: 10 }} />
          <div className="slashList">
            {filtered.map((t) => (
              <div className="slashRow" key={t.id}>
                <div className="slashRowLeft">
                  <div className="slashRowTitle">
                    <span className="slashRowName">{t.preview || t.id}</span>
                    <span className="badge">{t.modelProvider || "unknown"}</span>
                  </div>
                  <div className="slashRowMeta">{t.cwd}</div>
                  <div className="slashRowMeta">{t.id}</div>
                </div>
                <div className="slashRowActions">
                  <button type="button" className="miniBtn" onClick={() => props.onOpen(t.id)}>
                    打开
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="modalActions">
          <button onClick={props.onClose}>关闭</button>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceModal(props: {
  // 当前用户的权限根目录列表（管理员分配，亦为鉴权依据），用于只读展示。
  allowedWorkspaceRoots: string[];
  workspaces: string[];
  activeWorkspace: string | null;
  onSwitchWorkspace: (cwd: string | null) => void;
  // 是否允许删除某条 workspace（默认 true）；用于隐藏“权限根目录”等不可删除条目。
  canRemoveWorkspace?: (cwd: string) => boolean;
  onRemoveWorkspace: (cwd: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  // 服务器目录建议列表（用于“添加/切换工作区”的路径前缀提示）。
  const [suggestions, setSuggestions] = useState<string[]>([]);
  // 目录建议接口的用户可读错误（用于避免直接展示后端错误细节）。
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  // 目录建议请求加载状态（用于在 UI 上显示“查询中”）。
  const [suggestionLoading, setSuggestionLoading] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  // 权限根目录展示值：与后端鉴权口径保持一致。
  const sortedAllowedWorkspaceRoots = useMemo(() => sortWorkspacesUnique(props.allowedWorkspaceRoots), [props.allowedWorkspaceRoots]);
  const sortedWorkspaces = useMemo(() => sortWorkspacesUnique(props.workspaces), [props.workspaces]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return sortedWorkspaces;
    return sortedWorkspaces.filter((cwd) => matchesWorkspaceRightFuzzy(cwd, q));
  }, [query, sortedWorkspaces]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSuggestions([]);
      setSuggestionError(null);
      setSuggestionLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      setSuggestionLoading(true);
      void (async () => {
        const result = await fetchCwdSuggestions({ query: q, limit: 30, signal: controller.signal });
        if (cancelled) return;
        setSuggestionLoading(false);
        setSuggestions(result.suggestions);
        setSuggestionError(result.error ? getCwdSuggestErrorMessage(result.error) : null);
      })();
    }, 160);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(t);
    };
  }, [query]);

  // 只更新当前工作区选择并关闭弹窗，不在这里触发新线程。
  const switchTo = (cwd: string | null) => {
    props.onSwitchWorkspace(cwd);
    props.onClose();
  };

  // 根据输入优先匹配建议路径，其次匹配已有列表，最后回落到原始输入路径。
  const addWorkspaceOnly = () => {
    const q = query.trim();
    if (!q) return;
    const exactSuggestion = suggestions.find((cwd) => cwd === q) ?? null;
    if (exactSuggestion) {
      switchTo(exactSuggestion);
      return;
    }
    if (suggestions.length === 1) {
      switchTo(suggestions[0]);
      return;
    }
    const exact = sortedWorkspaces.find((cwd) => cwd === q) ?? null;
    if (exact) {
      switchTo(exact);
      return;
    }
    if (filtered.length === 1) {
      switchTo(filtered[0]);
      return;
    }
    switchTo(q);
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal">
        <div className="modalHeader">
          <div className="modalTitle">工作区</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">输入路径前缀可查询服务器目录建议；权限以管理员分配工作区为准。</div>
        <div className="modalBody">
          <div style={{ opacity: 0.9, fontSize: 12, lineHeight: 1.6, padding: "0 2px 8px 2px" }}>
            <div>
              权限根目录（管理员分配）：
              {sortedAllowedWorkspaceRoots.length ? sortedAllowedWorkspaceRoots.join("，") : "未分配"}
            </div>
          </div>
          <input
            className="otherInput"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              addWorkspaceOnly();
            }}
            placeholder="输入路径前缀，例如：/root/code/proj"
          />
          <div style={{ height: 8 }} />
          <button type="button" disabled={!query.trim()} onClick={addWorkspaceOnly}>
            添加到左侧
          </button>
          <div style={{ height: 10 }} />
          <div className="slashList">
            {query.trim() ? (
              <div style={{ opacity: 0.8, fontSize: 12, padding: "0 2px" }}>
                服务器路径建议{suggestionLoading ? "（查询中…）" : ""}
                {suggestionError ? `：${suggestionError}` : ""}
              </div>
            ) : null}
            {query.trim()
              ? suggestions.map((cwd) => (
                  <div
                    className="slashRow"
                    key={`suggest-${cwd}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => switchTo(cwd)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      switchTo(cwd);
                    }}
                    title={cwd}
                  >
                    <div className="slashRowLeft">
                      <div className="slashRowTitle">
                        <span className="slashRowName">{displayWorkspaceName(cwd)}</span>
                      </div>
                      <div className="slashRowMeta">{cwd}</div>
                    </div>
                  </div>
                ))
              : null}

            <div
              className="slashRow"
              role="button"
              tabIndex={0}
              onClick={() => switchTo(null)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                switchTo(null);
              }}
              title="默认工作区"
            >
              <div className="slashRowLeft">
                <div className="slashRowTitle">
                  <span className="slashRowName">默认工作区</span>
                  {!props.activeWorkspace ? <span className="badge">当前</span> : null}
                </div>
              </div>
            </div>

            {filtered.map((cwd) => {
              const active = props.activeWorkspace === cwd;
              const removable = props.canRemoveWorkspace ? props.canRemoveWorkspace(cwd) : true;
              return (
                <div
                  className="slashRow"
                  key={cwd}
                  role="button"
                  tabIndex={0}
                  onClick={() => switchTo(cwd)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    switchTo(cwd);
                  }}
                  title={cwd}
                >
                  <div className="slashRowLeft">
                    <div className="slashRowTitle">
                      <span className="slashRowName">{displayWorkspaceName(cwd)}</span>
                      {active ? <span className="badge">当前</span> : null}
                    </div>
                    <div className="slashRowMeta">{cwd}</div>
                  </div>
                  <div className="slashRowActions">
                    {removable ? (
                      <button
                        type="button"
                        className="miniBtn danger"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          props.onRemoveWorkspace(cwd);
                        }}
                        title="从列表移除"
                      >
                        删除
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="modalActions">
          <button onClick={props.onClose}>关闭</button>
        </div>
      </div>
    </div>
  );
}
