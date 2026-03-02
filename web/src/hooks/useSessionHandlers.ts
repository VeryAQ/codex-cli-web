import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Socket } from "socket.io-client";
import { cancelPendingAction, logoutAction, respondPendingAction } from "../features/session-actions";
import type {
  ChatItem,
  ConnectionStatus,
  PendingRequest,
  PendingUserInputDraft,
  ThreadSummary,
} from "../types/app";

export function useSessionHandlers(input: {
  wsRef: MutableRefObject<Socket | null>;
  reconnectAttemptRef: MutableRefObject<number>;
  wsOutboxRef: MutableRefObject<Map<string, { message: Record<string, unknown>; enqueuedAtMs: number; expiresAtMs: number | null }>>;
  setAuth: Dispatch<SetStateAction<"checking" | "authed" | "unauthed">>;
  setUser: Dispatch<SetStateAction<string | null>>;
  setStatus: Dispatch<SetStateAction<ConnectionStatus>>;
  setThreads: Dispatch<SetStateAction<ThreadSummary[]>>;
  setChatByThread: Dispatch<SetStateAction<Record<string, ChatItem[]>>>;
  setCurrentThreadId: Dispatch<SetStateAction<string | null>>;
  setPendingByThread: Dispatch<SetStateAction<Record<string, PendingRequest>>>;
  userInputDraftByThreadRef: MutableRefObject<Record<string, PendingUserInputDraft>>;

  queueWsMessage: (message: Record<string, unknown>, opts?: { ttlMs?: number }) => void;
}): {
  respondPending: (p: PendingRequest | null, response: unknown) => void;
  cancelPending: (p: PendingRequest | null) => void;
  logout: () => Promise<void>;
} {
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
    queueWsMessage,
  } = input;

  const respondPending = useCallback(
    (p: PendingRequest | null, response: unknown) => {
      respondPendingAction({
        pending: p,
        response,
        queueWsMessage,
        userInputDraftByThreadRef,
        setPendingByThread: (updater) => setPendingByThread(updater),
      });
    },
    [queueWsMessage, setPendingByThread, userInputDraftByThreadRef],
  );

  const cancelPending = useCallback(
    (p: PendingRequest | null) => {
      cancelPendingAction({
        pending: p,
        respondPending,
      });
    },
    [respondPending],
  );

  const logout = useCallback(async () => {
    await logoutAction({
      wsRef,
      reconnectAttemptRef,
      wsOutboxRef,
      setAuth: (_state) => setAuth("unauthed"),
      setUser: (_user) => setUser(null),
      setStatus: (nextStatus) => setStatus(nextStatus),
      setThreads: (nextThreads) => setThreads(nextThreads),
      setChatByThread: (nextChatByThread) => setChatByThread(nextChatByThread),
      setCurrentThreadId: (_threadId) => setCurrentThreadId(null),
      setPendingByThread: (nextPendingByThread) => setPendingByThread(nextPendingByThread),
      userInputDraftByThreadRef,
    });
  }, [
    reconnectAttemptRef,
    setAuth,
    setChatByThread,
    setCurrentThreadId,
    setPendingByThread,
    setStatus,
    setThreads,
    setUser,
    userInputDraftByThreadRef,
    wsOutboxRef,
    wsRef,
  ]);

  return { respondPending, cancelPending, logout };
}
