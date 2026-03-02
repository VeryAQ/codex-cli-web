import { MutableRefObject } from "react";
import type { Socket } from "socket.io-client";
import type {
  ChatItem,
  ConnectionStatus,
  PendingRequest,
  PendingUserInputDraft,
  ThreadSummary,
} from "../types/app";

type QueueWsMessage = (message: Record<string, unknown>, opts?: { ttlMs?: number }) => void;

export function respondPendingAction(input: {
  pending: PendingRequest | null;
  response: unknown;
  queueWsMessage: QueueWsMessage;
  userInputDraftByThreadRef: MutableRefObject<Record<string, PendingUserInputDraft>>;
  setPendingByThread: (updater: (prev: Record<string, PendingRequest>) => Record<string, PendingRequest>) => void;
}): void {
  const { pending, response, queueWsMessage, userInputDraftByThreadRef, setPendingByThread } = input;
  if (!pending) return;
  queueWsMessage({ type: "respond_user_input", requestId: pending.requestId, response }, { ttlMs: 10 * 60_000 });
  const key = pending.threadId ? pending.threadId : "__global__";
  if (pending.method === "item/tool/requestUserInput") delete userInputDraftByThreadRef.current[key];
  setPendingByThread((prev) => {
    const existing = prev[key];
    if (!existing || existing.requestId !== pending.requestId) return prev;
    const next = { ...prev };
    delete next[key];
    return next;
  });
}

export function cancelPendingAction(input: {
  pending: PendingRequest | null;
  respondPending: (pending: PendingRequest | null, response: unknown) => void;
}): void {
  const { pending, respondPending } = input;
  if (!pending) return;
  if (pending.method === "item/tool/requestUserInput") {
    respondPending(pending, { answers: {} });
    return;
  }
  if (pending.method === "applyPatchApproval" || pending.method === "execCommandApproval") {
    respondPending(pending, { decision: "abort" });
    return;
  }
  respondPending(pending, { decision: "decline" });
}

type WsOutboxItem = {
  message: Record<string, unknown>;
  enqueuedAtMs: number;
  expiresAtMs: number | null;
};

export async function logoutAction(input: {
  wsRef: MutableRefObject<Socket | null>;
  reconnectAttemptRef: MutableRefObject<number>;
  wsOutboxRef: MutableRefObject<Map<string, WsOutboxItem>>;
  setAuth: (state: "unauthed") => void;
  setUser: (user: null) => void;
  setStatus: (status: ConnectionStatus) => void;
  setThreads: (threads: ThreadSummary[]) => void;
  setChatByThread: (value: Record<string, ChatItem[]>) => void;
  setCurrentThreadId: (threadId: null) => void;
  setPendingByThread: (value: Record<string, PendingRequest>) => void;
  userInputDraftByThreadRef: MutableRefObject<Record<string, PendingUserInputDraft>>;
}): Promise<void> {
  const {
    wsRef,
    reconnectAttemptRef,
    wsOutboxRef,
    setAuth,
    setUser,
    setStatus,
    setThreads,
    setChatByThread,
    setCurrentThreadId,
    setPendingByThread,
    userInputDraftByThreadRef,
  } = input;

  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    // ignore
  }
  wsRef.current?.close();
  wsRef.current = null;
  reconnectAttemptRef.current = 0;
  wsOutboxRef.current.clear();
  setAuth("unauthed");
  setUser(null);
  setStatus("disconnected");
  setThreads([]);
  setChatByThread({});
  setCurrentThreadId(null);
  localStorage.removeItem("threadId");
  setPendingByThread({});
  userInputDraftByThreadRef.current = {};
}
