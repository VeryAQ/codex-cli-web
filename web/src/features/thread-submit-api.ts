import { fetchSameOriginWithAuth } from "./fetch-with-auth";

type SubmitThreadTurnApiResponse = {
  ok?: boolean;
  error?: unknown;
  details?: unknown;
};

/**
 * 将前端的 submit 消息通过 HTTP 发送到后端。
 * 说明：该请求仅负责触发执行；后续流式输出仍由 WS 通道推送。
 */
export async function submitThreadTurnRequest(input: {
  threadId: string;
  text: string;
  clientMessageId: string;
  model?: unknown;
  effort?: unknown;
  approvalPolicy?: unknown;
  sandbox?: unknown;
  collaborationMode?: unknown;
}): Promise<void> {
  const normalizedThreadId = String(input.threadId ?? "").trim();
  const normalizedClientMessageId = String(input.clientMessageId ?? "").trim();
  const text = typeof input.text === "string" ? input.text : "";

  if (!normalizedThreadId || !text.trim()) {
    throw new Error("invalid_request");
  }

  const res = await fetchSameOriginWithAuth("/api/thread/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      threadId: normalizedThreadId,
      text,
      clientMessageId: normalizedClientMessageId || undefined,
      model: input.model,
      effort: input.effort,
      approvalPolicy: input.approvalPolicy,
      sandbox: input.sandbox,
      collaborationMode: input.collaborationMode,
    }),
  });

  let data: SubmitThreadTurnApiResponse | null = null;
  try {
    data = (await res.json()) as SubmitThreadTurnApiResponse;
  } catch {
    data = null;
  }

  if (!res.ok || !data?.ok) {
    const details = data?.details;
    const reason =
      typeof details === "string" && details.trim()
        ? details.trim()
        : typeof data?.error === "string" && String(data.error).trim()
          ? String(data.error).trim()
          : `HTTP ${res.status}`;
    throw new Error(reason);
  }
}

