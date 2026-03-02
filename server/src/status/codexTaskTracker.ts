export type CodexNotification = { method: string; params: unknown };

export type CodexTaskSnapshot = {
  busy: boolean;
  activeTurnCount: number;
  activeThreads: string[];
  activeByThread: Record<string, number>;
  lastEventAtMs: number | null;
};

export class CodexTaskTracker {
  private readonly activeByThread = new Map<string, Set<string>>();
  private lastEventAtMs: number | null = null;

  onNotification(n: CodexNotification): void {
    this.lastEventAtMs = Date.now();

    const params = n.params as any;
    const threadId = extractThreadId(params);
    if (!threadId) return;

    // Codex app-server v2 emits `error` notifications with per-turn ids.
    // If the server will not retry the turn, we can treat it as completion.
    if (n.method === "error") {
      const turnId = extractTurnId(params);
      const willRetry = Boolean(params?.willRetry);
      if (turnId && !willRetry) this.markComplete(threadId, turnId);
      return;
    }

    if (n.method === "item/started" || n.method === "turn/started") {
      const turnId = extractTurnId(params);
      if (!turnId) return;
      this.markActive(threadId, turnId);
      return;
    }

    if (
      n.method === "turn/completed" ||
      n.method === "turn/failed" ||
      n.method === "turn/cancelled" ||
      n.method === "turn/interrupted"
    ) {
      const turnId = extractTurnId(params);
      if (turnId) {
        this.markComplete(threadId, turnId);
      } else {
        this.activeByThread.delete(threadId);
      }
      return;
    }
  }

  getSnapshot(): CodexTaskSnapshot {
    const activeThreads = Array.from(this.activeByThread.keys()).sort();
    const activeByThread: Record<string, number> = {};
    let activeTurnCount = 0;
    for (const [threadId, turns] of this.activeByThread.entries()) {
      activeByThread[threadId] = turns.size;
      activeTurnCount += turns.size;
    }
    return {
      busy: activeTurnCount > 0,
      activeTurnCount,
      activeThreads,
      activeByThread,
      lastEventAtMs: this.lastEventAtMs,
    };
  }

  getActiveTurnIds(threadId: string): string[] {
    const set = this.activeByThread.get(threadId);
    if (!set) return [];
    return Array.from(set);
  }

  reset(): void {
    this.activeByThread.clear();
    this.lastEventAtMs = null;
  }

  private markActive(threadId: string, turnId: string): void {
    const set = this.activeByThread.get(threadId) ?? new Set<string>();
    set.add(turnId);
    this.activeByThread.set(threadId, set);
  }

  private markComplete(threadId: string, turnId: string): void {
    const set = this.activeByThread.get(threadId);
    if (!set) return;
    set.delete(turnId);
    if (set.size === 0) this.activeByThread.delete(threadId);
  }
}

function extractThreadId(params: unknown): string | null {
  const p = params as any;
  if (p && typeof p.threadId === "string") return p.threadId;
  if (p && typeof p.conversationId === "string") return p.conversationId;
  // Be liberal in what we accept: official app-server payloads sometimes use snake_case.
  if (p && typeof p.thread_id === "string") return p.thread_id;
  if (p && typeof p.conversation_id === "string") return p.conversation_id;
  if (p && typeof p.thread?.id === "string") return p.thread.id;
  if (p && typeof p.conversation?.id === "string") return p.conversation.id;
  return null;
}

function extractTurnId(params: unknown): string | null {
  const p = params as any;
  const candidates = [
    p?.turnId,
    p?.turn_id,
    p?.turn?.id,
    p?.turn,
    p?.id,
    p?.item?.turnId,
    p?.item?.turn_id,
    p?.item?.turn?.id,
  ];

  // Upstream event payloads are not fully stable; accept several known shapes.
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    const trimmed = String(candidate).trim();
    if (trimmed) return trimmed;
  }
  return null;
}
