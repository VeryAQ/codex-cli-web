import { useEffect, useState } from "react";
import type { ApiStatus, BackendReachability } from "../types/app";

export function useBackendStatusPoll(input?: {
  connected?: boolean;
}): { backendReachability: BackendReachability; backendStatus: ApiStatus | null } {
  const [backendReachability, setBackendReachability] = useState<BackendReachability>("checking");
  const [backendStatus, setBackendStatus] = useState<ApiStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    // When WS is connected, status is primarily driven by WS messages.
    // Keep polling for liveness/version checks, but at a lower frequency to reduce main-thread churn.
    const pollIntervalMs = input?.connected ? 15_000 : 3000;

    const poll = async () => {
      try {
        const res = await fetch("/api/status", { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as ApiStatus;
        if (cancelled) return;
        setBackendReachability("online");
        setBackendStatus(data);
      } catch {
        if (cancelled) return;
        setBackendReachability("offline");
        setBackendStatus(null);
      } finally {
        if (cancelled) return;
        timer = window.setTimeout(poll, pollIntervalMs);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [input?.connected]);

  return { backendReachability, backendStatus };
}
