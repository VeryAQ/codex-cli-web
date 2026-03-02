import type { ChatItem, DiffData } from "../../types/app";

export const DEFAULT_COLLAPSE_CHAR_LIMIT = 800;
export const DEFAULT_COLLAPSE_LINE_LIMIT = 5;
export const DEFAULT_COLLAPSE_CHAR_LIMIT_REASONING = 2400;
export const DEFAULT_COLLAPSE_LINE_LIMIT_REASONING = 24;

/**
 * 生成头部预览，适合普通消息折叠展示。
 */
export function makeCollapsedPreview(text: string, maxLines: number, maxChars: number): string {
  if (!text) return "";
  let preview = text;

  const lines = preview.split(/\r?\n/);
  if (lines.length > maxLines) preview = lines.slice(0, maxLines).join("\n");
  if (preview.length > maxChars) preview = preview.slice(0, maxChars);

  if (preview.length < text.length) {
    preview = `${preview.replace(/\s+$/, "")}\n…`;
  }

  return preview;
}

/**
 * 生成尾部预览，适合终端输出类消息折叠展示。
 */
export function makeCollapsedTailPreview(text: string, maxLines: number, maxChars: number): string {
  if (!text) return "";

  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const truncatedByLines = lines.length > maxLines;
  const tailLines = truncatedByLines ? lines.slice(Math.max(0, lines.length - maxLines)) : lines;
  let preview = tailLines.join("\n");

  const truncatedByChars = preview.length > maxChars;
  if (truncatedByChars) preview = preview.slice(Math.max(0, preview.length - maxChars));
  if (truncatedByLines || truncatedByChars || preview.length < normalized.length) {
    preview = `…\n${preview.replace(/^\s+/, "")}`;
  }

  return preview;
}

function firstNonEmptyLine(text: string): { idx: number; line: string } | null {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim()) return { idx: index, line };
  }
  return null;
}

/**
 * 判断思考摘要是否还有多行有效内容，用于决定是否可折叠。
 */
export function reasoningHasMoreContent(text: string): boolean {
  const firstLine = firstNonEmptyLine(text);
  if (!firstLine) return false;

  const lines = text.split(/\r?\n/);
  for (let index = firstLine.idx + 1; index < lines.length; index += 1) {
    if ((lines[index] ?? "").trim()) return true;
  }
  return false;
}

/**
 * 将思考摘要折叠成单行 markdown 友好文本。
 */
export function reasoningOneLinePreviewMarkdown(text: string): string {
  if (!text) return "思考摘要";
  let preview = text.replace(/\r\n/g, "\n");
  preview = preview.replace(/```+/g, "`");
  preview = preview.replace(/\n+/g, " ").replace(/\s+/g, " ").trim();
  preview = preview.replace(/^#{1,6}\s+/, "");
  preview = preview.replace(/^>\s+/, "");
  preview = preview.replace(/^[-*+]\s+/, "");
  preview = preview.replace(/^\d+\.\s+/, "");
  return preview.trim() || "思考摘要";
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 根据纯文本行数估算终端区域高度，避免消息占满整屏。
 */
export function terminalHeightPx(plainLineCount: number): number {
  return clamp(44 + plainLineCount * 16, 84, 420);
}

/**
 * 将 diff 结构转成可复制纯文本。
 */
export function diffToPlainText(diff?: DiffData): string {
  if (!diff) return "";
  const lines: string[] = [];
  lines.push(diff.title);

  for (const change of diff.changes) {
    lines.push(`\n--- ${change.path} (${change.kind || "change"})\n`);
    if (change.diff) lines.push(`${change.diff.trimEnd()}\n`);
  }

  if (diff.output?.trim()) {
    lines.push("\n# tool output\n");
    lines.push(diff.output.trimEnd());
    lines.push("\n");
  }

  return lines.join("").trimEnd();
}

/**
 * 生成消息内容签名，用于滚动贴地跟随判定。
 */
export function chatItemAutoscrollKey(item: ChatItem): string {
  const diffOutputLength = item.diff?.output?.length ?? 0;
  const diffChangesLength = item.diff?.changes?.length ?? 0;
  const diffTitleLength = item.diff?.title?.length ?? 0;
  return [item.text.length, item.streaming ? 1 : 0, item.render ?? "", diffTitleLength, diffChangesLength, diffOutputLength].join(":");
}
