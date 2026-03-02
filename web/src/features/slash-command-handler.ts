import { buildSlashHelpText, parseReviewTarget } from "./slash-command-helpers";
import { translate } from "../i18n/translate";
import type { CollaborationMode, ModelListItem, ThreadModelOverride, ThreadStartDefaults, WebModelDefaults } from "../types/app";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

type ParsedSlashLine = { cmd: string; args: string } | null;
type CollaborationOverridesSetter = (updater: (prev: Record<string, CollaborationMode>) => Record<string, CollaborationMode>) => void;
type ThreadNameOverridesSetter = (updater: (prev: Record<string, string>) => Record<string, string>) => void;

type HandleSlashCommandInput = {
  parsed: ParsedSlashLine;
  currentThreadId: string | null;
  openThread: (threadId?: string) => void;
  setError: (message: string) => void;
  openModelSettings: () => void;
  setShowPermissions: (value: boolean) => void;
  setShowExperimental: (value: boolean) => void;
  loadExperimental: () => Promise<void>;
  setShowSkills: (value: boolean) => void;
  loadSkills: () => Promise<void>;
  canManageMcp: boolean;
  setShowMcpManager: (value: boolean) => void;
  setShowResume: (value: boolean) => void;
  setShowWorkspace: (value: boolean) => void;
  appendLocalSystemMessage: (threadId: string, text: string) => void;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  threadStartDefaults: ThreadStartDefaults;
  effectiveModelList: ModelListItem[] | null;
  resolveCollaborationMode: (mode: "plan" | "default", fallbackModel?: string) => Promise<CollaborationMode | null>;
  stripReasoningEffortFromCollab: (preset: CollaborationMode) => CollaborationMode;
  setThreadCollaborationOverrides: CollaborationOverridesSetter;
  setThreadNameOverrides: ThreadNameOverridesSetter;
  refreshThreads: () => void;
};

export function handleSlashCommand(input: HandleSlashCommandInput): boolean {
  const {
    parsed,
    currentThreadId,
    openThread,
    setError,
    openModelSettings,
    setShowPermissions,
    setShowExperimental,
    loadExperimental,
    setShowSkills,
    loadSkills,
    canManageMcp,
    setShowMcpManager,
    setShowResume,
    setShowWorkspace,
    appendLocalSystemMessage,
    threadModelOverrides,
    webModelDefaults,
    threadStartDefaults,
    effectiveModelList,
    resolveCollaborationMode,
    stripReasoningEffortFromCollab,
    setThreadCollaborationOverrides,
    setThreadNameOverrides,
    refreshThreads,
  } = input;

  if (!currentThreadId) {
    if (parsed?.cmd === "/new") {
      openThread();
      return true;
    }
    if (parsed?.cmd === "/resume" && parsed.args) {
      openThread(parsed.args);
      return true;
    }
    if (parsed?.cmd === "/permissions") {
      setError(translate("slash.error.needThread"));
      return true;
    }
    if (parsed?.cmd === "/plan" || parsed?.cmd === "/default") {
      setError(translate("slash.error.needThread"));
      return true;
    }
    if (parsed?.cmd === "/" || parsed?.cmd === "/help") {
      setError(buildSlashHelpText());
      return true;
    }
    if (parsed?.cmd === "/model") {
      openModelSettings();
      return true;
    }
    if (parsed?.cmd === "/workspace") {
      setShowWorkspace(true);
      return true;
    }
    if (parsed?.cmd === "/permissions") {
      setShowPermissions(true);
      return true;
    }
    if (parsed?.cmd === "/experimental") {
      setShowExperimental(true);
      void loadExperimental();
      return true;
    }
    if (parsed?.cmd === "/skills") {
      setShowSkills(true);
      void loadSkills();
      return true;
    }
    if (parsed?.cmd === "/mcp") {
      if (!canManageMcp) {
        setError(translate("slash.error.adminOnly"));
        return true;
      }
      setShowMcpManager(true);
      return true;
    }
    if (parsed?.cmd === "/resume") {
      setShowResume(true);
      return true;
    }
    setError(translate("slash.error.needThread"));
    return true;
  }

  if (!parsed) return false;

  const { cmd, args } = parsed;
  const threadId = currentThreadId;

  if (cmd === "/" || cmd === "/help") {
    appendLocalSystemMessage(threadId, buildSlashHelpText());
    return true;
  }

  if (cmd === "/plan") {
    void (async () => {
      const fallbackModel =
        threadModelOverrides[threadId]?.model ??
        webModelDefaults.model ??
        threadStartDefaults.model ??
        effectiveModelList?.find((m) => m.isDefault)?.model ??
        undefined;
      const rawPreset = await resolveCollaborationMode("plan", fallbackModel);
      const preset = rawPreset ? stripReasoningEffortFromCollab(rawPreset) : null;
      if (!preset) {
        appendLocalSystemMessage(threadId, translate("slash.plan.enableFailed"));
        return;
      }
      setThreadCollaborationOverrides((prev) => ({ ...prev, [threadId]: preset }));
      appendLocalSystemMessage(threadId, translate("slash.plan.enabled"));
    })();
    return true;
  }

  if (cmd === "/default") {
    setThreadCollaborationOverrides((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    appendLocalSystemMessage(threadId, translate("slash.plan.default"));
    return true;
  }

  if (cmd === "/new") {
    openThread();
    return true;
  }

  if (cmd === "/resume") {
    if (args) {
      openThread(args);
      return true;
    }
    setShowResume(true);
    return true;
  }

  if (cmd === "/model") {
    openModelSettings();
    return true;
  }

  if (cmd === "/workspace") {
    setShowWorkspace(true);
    return true;
  }

  if (cmd === "/permissions") {
    setShowPermissions(true);
    return true;
  }

  if (cmd === "/experimental") {
    setShowExperimental(true);
    void loadExperimental();
    return true;
  }

  if (cmd === "/skills") {
    setShowSkills(true);
    void loadSkills();
    return true;
  }
  if (cmd === "/mcp") {
    if (!canManageMcp) {
      setError(translate("slash.error.adminOnly"));
      return true;
    }
    setShowMcpManager(true);
    return true;
  }

  if (cmd === "/rename") {
    const name = args.trim();
    if (!name) {
      appendLocalSystemMessage(threadId, translate("slash.rename.usage"));
      return true;
    }
    if (name === "-" || name.toLowerCase() === "clear") {
      setThreadNameOverrides((prev) => {
        if (!(threadId in prev)) return prev;
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      appendLocalSystemMessage(threadId, translate("slash.rename.cleared"));
      return true;
    }
    void (async () => {
      try {
        const res = await fetchSameOriginWithAuth("/api/thread/name/set", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, name }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.rename.failed", { error: String(err) }));
      }
      setThreadNameOverrides((prev) => ({ ...prev, [threadId]: name }));
      appendLocalSystemMessage(threadId, translate("slash.rename.succeeded", { name }));
    })();
    return true;
  }

  if (cmd === "/compact") {
    void (async () => {
      appendLocalSystemMessage(threadId, translate("slash.compact.requested"));
      try {
        const res = await fetchSameOriginWithAuth("/api/thread/compact/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.compact.failed", { error: String(err) }));
      }
    })();
    return true;
  }

  if (cmd === "/fork") {
    void (async () => {
      appendLocalSystemMessage(threadId, translate("slash.fork.running"));
      try {
        const res = await fetchSameOriginWithAuth("/api/thread/fork", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
        const nextThreadId = String(data?.threadId ?? "").trim();
        if (nextThreadId) openThread(nextThreadId);
        else appendLocalSystemMessage(threadId, translate("slash.fork.successNoId"));
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.fork.failed", { error: String(err) }));
      }
    })();
    return true;
  }

  if (cmd === "/archive" || cmd === "/unarchive") {
    void (async () => {
      const endpoint = cmd === "/archive" ? "/api/thread/archive" : "/api/thread/unarchive";
      appendLocalSystemMessage(threadId, cmd === "/archive" ? translate("slash.archive.running") : translate("slash.unarchive.running"));
      try {
        const res = await fetchSameOriginWithAuth(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
        refreshThreads();
        appendLocalSystemMessage(threadId, cmd === "/archive" ? translate("slash.archive.done") : translate("slash.unarchive.done"));
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.command.failed", { cmd, error: String(err) }));
      }
    })();
    return true;
  }

  if (cmd === "/rollback") {
    const raw = args.trim();
    const numTurns = raw ? Number.parseInt(raw, 10) : 1;
    if (!Number.isFinite(numTurns) || numTurns < 1) {
      appendLocalSystemMessage(threadId, translate("slash.rollback.usage"));
      return true;
    }
    void (async () => {
      appendLocalSystemMessage(threadId, translate("slash.rollback.running", { numTurns: Math.floor(numTurns) }));
      try {
        const res = await fetchSameOriginWithAuth("/api/thread/rollback", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, numTurns: Math.floor(numTurns) }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
        openThread(threadId);
        appendLocalSystemMessage(threadId, translate("slash.rollback.done"));
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.rollback.failed", { error: String(err) }));
      }
    })();
    return true;
  }

  if (cmd === "/review") {
    void (async () => {
      const target = parseReviewTarget(args);
      try {
        const res = await fetchSameOriginWithAuth("/api/review/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId, target }),
        });
        const data = (await res.json()) as any;
        if (!res.ok || !data?.ok) throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
        const reviewThreadId = String(data?.reviewThreadId ?? "").trim();
        if (reviewThreadId) openThread(reviewThreadId);
        else appendLocalSystemMessage(threadId, translate("slash.review.successNoId"));
      } catch (err) {
        appendLocalSystemMessage(threadId, translate("slash.review.failed", { error: String(err) }));
      }
    })();
    return true;
  }

  if (cmd === "/experimental" || cmd === "/skills") return true;
  return false;
}
