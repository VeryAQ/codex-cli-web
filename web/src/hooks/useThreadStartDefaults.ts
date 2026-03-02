import { useEffect, useState } from "react";
import type { ThreadStartDefaults } from "../types/app";
import { fetchSameOriginWithAuth } from "../features/fetch-with-auth";

export function useThreadStartDefaults(auth: "checking" | "authed" | "unauthed"): ThreadStartDefaults {
  const [threadStartDefaults, setThreadStartDefaults] = useState<ThreadStartDefaults>({});

  useEffect(() => {
    if (auth !== "authed") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchSameOriginWithAuth("/api/config");
        if (!res.ok) return;
        const data = (await res.json()) as any;
        if (cancelled) return;

        const approvalPolicy =
          data.approvalPolicy === "untrusted" ||
          data.approvalPolicy === "on-failure" ||
          data.approvalPolicy === "on-request" ||
          data.approvalPolicy === "never"
            ? (data.approvalPolicy as ThreadStartDefaults["approvalPolicy"])
            : undefined;
        const sandbox =
          data.sandboxMode === "read-only" || data.sandboxMode === "workspace-write" || data.sandboxMode === "danger-full-access"
            ? (data.sandboxMode as ThreadStartDefaults["sandbox"])
            : undefined;
        const model = typeof data.model === "string" ? data.model.trim() : "";
        const reasoningEffort = typeof data.reasoningEffort === "string" ? data.reasoningEffort.trim() : "";
        const rawHistoryPageLimit = Number(data.historyPageLimit);
        const historyPageLimit =
          Number.isFinite(rawHistoryPageLimit) && rawHistoryPageLimit > 0 ? Math.min(500, Math.max(1, Math.floor(rawHistoryPageLimit))) : undefined;

        setThreadStartDefaults({
          approvalPolicy,
          sandbox,
          model: model || undefined,
          reasoningEffort: reasoningEffort || undefined,
          historyPageLimit,
        });
      } catch {
        // Best-effort only.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth]);

  return threadStartDefaults;
}
