import { useEffect, useState, type MutableRefObject } from "react";
import { ensureAttachmentWithinLimit, isAttachmentTooLargeError, uploadAttachmentFileOnce } from "../features/attachments";
import { translate } from "../i18n/translate";
import type { PendingAttachment } from "../types/app";

export function usePendingAttachments(input: {
  currentThreadId: string | null;
  composerTextareaRef: MutableRefObject<HTMLTextAreaElement | null>;
  imageFileInputRef: MutableRefObject<HTMLInputElement | null>;
  setError: (message: string | null) => void;
}): {
  pendingAttachments: PendingAttachment[];
  attachmentUploading: boolean;
  clearPendingAttachments: () => void;
  removePendingAttachment: (localPath: string) => void;
  uploadAttachmentFiles: (files: File[], threadId: string) => Promise<void>;
} {
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState(false);

  useEffect(() => {
    setPendingAttachments([]);
  }, [input.currentThreadId]);

  const clearPendingAttachments = () => {
    setPendingAttachments([]);
    if (input.imageFileInputRef.current) input.imageFileInputRef.current.value = "";
    requestAnimationFrame(() => input.composerTextareaRef.current?.focus());
  };

  const removePendingAttachment = (localPath: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.localPath !== localPath));
    requestAnimationFrame(() => input.composerTextareaRef.current?.focus());
  };

  const uploadAttachmentFiles = async (files: File[], _threadId: string): Promise<void> => {
    if (attachmentUploading) return;
    if (!files.length) return;

    setAttachmentUploading(true);
    input.setError(null);
    try {
      for (const file of files) {
        ensureAttachmentWithinLimit(file);
        const attachment = await uploadAttachmentFileOnce(file);
        setPendingAttachments((prev) => [...prev, attachment]);
      }
      requestAnimationFrame(() => input.composerTextareaRef.current?.focus());
    } catch (err) {
      if (isAttachmentTooLargeError(err)) {
        input.setError(err.message);
      } else {
        input.setError(translate("attachment.error.uploadFailed", { error: String(err) }));
      }
    } finally {
      setAttachmentUploading(false);
      if (input.imageFileInputRef.current) input.imageFileInputRef.current.value = "";
    }
  };

  return {
    pendingAttachments,
    attachmentUploading,
    clearPendingAttachments,
    removePendingAttachment,
    uploadAttachmentFiles,
  };
}
