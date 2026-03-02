import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchFileChangesViewItems, type FileChangesViewItem } from "../features/file-changes-view-api";

export type UseThreadFileChangesBaselineInput = {
  // 认证状态：未登录时不请求 file-changes。
  auth: "checking" | "authed" | "unauthed";
  // 当前线程 id：变化时触发预拉取。
  threadId: string | null;
};

export type UseThreadFileChangesBaselineResult = {
  // 当前线程对应的“API 基线 file-changes 列表”（summary diff）。
  apiItems: FileChangesViewItem[] | null;
  // 当前线程 API 基线请求的加载状态。
  loading: boolean;
  // 当前线程 API 基线请求错误（仅用于调试/展示；不直接触发全局 error banner）。
  error: string | null;
  // 主动刷新当前线程基线（例如用户手动刷新或需要兜底更新时）。
  reload: () => void;
};

// 进入线程时预拉取 file-changes 基线列表（来自后端索引表链路）。
export function useThreadFileChangesBaseline(input: UseThreadFileChangesBaselineInput): UseThreadFileChangesBaselineResult {
  // apiItemsByThread：缓存每个线程的 file-changes 基线，避免反复进出线程时重复请求。
  const [apiItemsByThread, setApiItemsByThread] = useState<Record<string, FileChangesViewItem[]>>({});
  // loading：仅表示“当前 threadId 的请求状态”。
  const [loading, setLoading] = useState(false);
  // error：仅表示“当前 threadId 的请求错误”。
  const [error, setError] = useState<string | null>(null);
  // requestSeqRef：请求序号，用于忽略过期响应。
  const requestSeqRef = useRef(0);
  // abortRef：用于在切线程时取消旧请求，避免无意义的网络与状态回写。
  const abortRef = useRef<AbortController | null>(null);

  // normalizedThreadId：确保比较逻辑稳定。
  const normalizedThreadId = useMemo(() => (typeof input.threadId === "string" ? input.threadId.trim() : ""), [input.threadId]);

  // apiItems：当前线程的基线列表。
  const apiItems = useMemo(() => {
    if (!normalizedThreadId) return null;
    return apiItemsByThread[normalizedThreadId] ?? null;
  }, [apiItemsByThread, normalizedThreadId]);

  // doReload：统一请求入口（供 effect 与手动 refresh 复用）。
  const doReload = useCallback(async (): Promise<void> => {
    if (input.auth !== "authed") return;
    if (!normalizedThreadId) return;

    // 取消旧请求，避免切线程后旧响应覆盖新状态。
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;

    setLoading(true);
    setError(null);

    try {
      const items = await fetchFileChangesViewItems(normalizedThreadId, controller.signal);
      if (requestSeqRef.current !== requestSeq) return;
      setApiItemsByThread((prev) => ({
        ...prev,
        [normalizedThreadId]: items,
      }));
    } catch (err) {
      if ((err as any)?.name === "AbortError") return;
      if (requestSeqRef.current !== requestSeq) return;
      const message = String((err as any)?.message ?? err ?? "").trim() || "加载失败";
      setError(message);
    } finally {
      if (requestSeqRef.current === requestSeq) {
        setLoading(false);
      }
    }
  }, [input.auth, normalizedThreadId]);

  useEffect(() => {
    if (input.auth !== "authed") {
      // 退出登录/未登录时，停止加载状态并清理可见错误，避免 UI 残留。
      abortRef.current?.abort();
      setLoading(false);
      setError(null);
      return;
    }
    if (!normalizedThreadId) {
      // 未选择线程时，不发起请求。
      abortRef.current?.abort();
      setLoading(false);
      setError(null);
      return;
    }

    // 进入线程时立即预拉取。
    void doReload();
    return () => {
      abortRef.current?.abort();
    };
  }, [doReload, input.auth, normalizedThreadId]);

  return {
    apiItems,
    loading,
    error,
    reload: doReload,
  };
}

