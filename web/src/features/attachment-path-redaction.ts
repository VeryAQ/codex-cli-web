const ATTACHMENT_PREFIX_REGEX = /^(\s*\[attachment\]\s+)(.+)$/i;

/**
 * Extract a filename from an attachment path.
 */
function extractAttachmentFilename(rawAttachmentPath: string): string {
  // Trim and remove trailing separators, supporting both `/` and `\`.
  const normalizedAttachmentPath = rawAttachmentPath.trim().replace(/[\\/]+$/g, "");
  if (!normalizedAttachmentPath) return "";

  const pathParts = normalizedAttachmentPath.split(/[\\/]/).filter(Boolean);
  if (!pathParts.length) return "";

  return pathParts[pathParts.length - 1] ?? "";
}

/**
 * Extract a safe display name (basename only) from an attachment path.
 */
function extractAttachmentDisplayName(rawAttachmentPath: string): string {
  const attachmentFilename = extractAttachmentFilename(rawAttachmentPath);
  if (!attachmentFilename) return "attachment";
  return attachmentFilename;
}

export type AttachmentLineDisplayMeta = {
  prefix: string;
  rawPath: string;
  filename: string;
  displayName: string;
  downloadUrl: string;
};

/**
 * Parse a single `[attachment] ...` line into display metadata.
 */
export function parseAttachmentLineForDisplay(line: string): AttachmentLineDisplayMeta | null {
  const matchedAttachmentLine = line.match(ATTACHMENT_PREFIX_REGEX);
  if (!matchedAttachmentLine) return null;

  // Keep the original prefix for compatibility with potential future formatting needs.
  const linePrefix = matchedAttachmentLine[1] ?? "[attachment] ";
  const rawAttachmentPath = String(matchedAttachmentLine[2] ?? "").trim();
  if (!rawAttachmentPath) return null;

  const attachmentFilename = extractAttachmentFilename(rawAttachmentPath);
  if (!attachmentFilename) return null;

  const attachmentDisplayName = extractAttachmentDisplayName(rawAttachmentPath);
  const attachmentDownloadUrl = `/api/uploads/${encodeURIComponent(attachmentFilename)}`;
  return {
    prefix: linePrefix,
    rawPath: rawAttachmentPath,
    filename: attachmentFilename,
    displayName: attachmentDisplayName,
    downloadUrl: attachmentDownloadUrl,
  };
}

/**
 * Redact `[attachment] <path>` lines to `[attachment] <filename>` for UI display only.
 */
export function redactAttachmentPathsForDisplay(text: string): string {
  if (!text.trim()) return text;

  return text
    .split("\n")
    .map((line) => {
      const parsedAttachmentLine = parseAttachmentLineForDisplay(line);
      if (!parsedAttachmentLine) return line;
      return `${parsedAttachmentLine.prefix}${parsedAttachmentLine.displayName}`;
    })
    .join("\n");
}
