import type { PendingAttachment } from "../types/app";
import { translate } from "../i18n/translate";
import { fetchSameOriginWithAuth } from "./fetch-with-auth";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/**
 * 标识“附件体积超限”的可识别错误类型，便于上层避免二次包装文案。
 */
class AttachmentTooLargeError extends Error {
  readonly code = "ATTACHMENT_TOO_LARGE";
}

/**
 * 判断错误是否为“附件体积超限”。
 */
export function isAttachmentTooLargeError(error: unknown): error is AttachmentTooLargeError {
  return error instanceof AttachmentTooLargeError;
}

export function ensureAttachmentWithinLimit(file: File): void {
  if (file.size <= MAX_UPLOAD_BYTES) return;
  throw new AttachmentTooLargeError(
    translate("attachment.error.tooLarge", {
      sizeMb: Math.ceil(file.size / (1024 * 1024)),
    }),
  );
}

export async function uploadAttachmentFileOnce(file: File): Promise<PendingAttachment> {
  const form = new FormData();
  form.append("file", file, file.name || "attachment");
  const res = await fetchSameOriginWithAuth("/api/uploads/attachment", {
    method: "POST",
    body: form,
  });
  const data = (await res.json()) as any;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
  }
  const apiUrl = String(data.apiUrl ?? "").trim();
  const localPath = String(data.localPath ?? "").trim();
  const filename = String(data.filename ?? "").trim();
  const originalName = String(data.originalName ?? "").trim();
  const mime = String(data.mime ?? "").trim();
  const size = Number(data.size ?? 0);
  if (!apiUrl || !localPath || !filename || !mime || !Number.isFinite(size) || size <= 0) {
    throw new Error(translate("attachment.error.uploadResponseIncomplete"));
  }
  return { apiUrl, localPath, filename, originalName, mime, size, withinCodexCwd: Boolean(data.withinCodexCwd) };
}

export function appendPendingAttachmentsToText(base: string, pendingAttachments: PendingAttachment[]): string {
  const uniquePaths: string[] = [];
  const seen = new Set<string>();
  for (const a of pendingAttachments) {
    const p = String(a.localPath ?? "").trim();
    if (!p || base.includes(p) || seen.has(p)) continue;
    seen.add(p);
    uniquePaths.push(p);
  }
  if (!uniquePaths.length) return base;
  return `${base}\n\n${uniquePaths.map((p) => `[attachment] ${p}`).join("\n")}`;
}
