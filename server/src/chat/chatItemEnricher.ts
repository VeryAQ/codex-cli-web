import { buildMarkdownAst } from "./markdown/markdownAst";
import { parseSystemToolCallSummary } from "./systemToolCallSummary";
import { getTextMetrics } from "./textMetrics";
import { normalizeTerminalText } from "./terminal/terminalPlainText";
import type { ChatItem } from "./types";

/**
 * 为 ChatItem 追加“后端解析后的渲染字段”，让前端只负责渲染。
 */
export function enrichChatItemForUi(item: ChatItem): ChatItem {
  const isTerminal = item.render === "terminal";
  const isDiff = item.render === "diff";

  const next: ChatItem = { ...item };
  // streaming 缺省视为“已完成”（历史/turns 快照常省略该字段）。
  const isStreaming = next.streaming === true;

  if (isTerminal && !next.plainText && !isStreaming) {
    next.plainText = normalizeTerminalText(next.text);
  }

  if (!next.metrics) {
    const metricsSource = isDiff ? "" : next.plainText ?? next.text;
    next.metrics = getTextMetrics(metricsSource);
  }

  const isTextRender = !isTerminal && !isDiff && next.render !== "approval";
  const role = next.role;
  const canHaveMarkdown = isTextRender && (role === "assistant" || role === "reasoning" || role === "system");

  if (canHaveMarkdown && !isStreaming) {
    if (role === "system") {
      const parsedSummary = parseSystemToolCallSummary(next.text);
      next.systemToolCallSummary = parsedSummary;
      next.markdownAst = parsedSummary ? null : buildMarkdownAst(next.text);
    } else {
      next.markdownAst = buildMarkdownAst(next.text);
      next.systemToolCallSummary = null;
    }
  }

  return next;
}
