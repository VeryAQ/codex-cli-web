import { sanitizeUri } from "micromark-util-sanitize-uri";
import { unified } from "unified";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import type { UiMarkdownAst } from "../types";

type HastRoot = {
  type: "root";
  children?: unknown[];
};

type HastElement = {
  type: "element";
  tagName: string;
  properties?: Record<string, unknown>;
  children?: unknown[];
};

type HastText = {
  type: "text";
  value: string;
};

type HastNode = HastRoot | HastElement | HastText;

/**
 * 判断未知节点是否为 HAST element。
 */
function isHastElement(node: unknown): node is HastElement {
  if (!node || typeof node !== "object") return false;
  return (node as any).type === "element" && typeof (node as any).tagName === "string";
}

/**
 * 判断未知节点是否为 HAST root。
 */
function isHastRoot(node: unknown): node is HastRoot {
  if (!node || typeof node !== "object") return false;
  return (node as any).type === "root";
}

/**
 * 判断未知节点是否为 HAST text。
 */
function isHastText(node: unknown): node is HastText {
  if (!node || typeof node !== "object") return false;
  return (node as any).type === "text" && typeof (node as any).value === "string";
}

/**
 * 归一化 className 字段为 string[]，便于追加自定义样式类。
 */
function normalizeClassName(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v ?? "").trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/\s+/u).map((v) => v.trim()).filter(Boolean);
  return [];
}

/**
 * 为 properties.className 追加一个 class（去重）。
 */
function appendClassName(properties: Record<string, unknown>, className: string): void {
  const normalizedClassName = className.trim();
  if (!normalizedClassName) return;

  const existing = normalizeClassName(properties.className);
  if (existing.includes(normalizedClassName)) {
    properties.className = existing;
    return;
  }

  properties.className = [...existing, normalizedClassName];
}

/**
 * 安全读取可序列化的字符串属性。
 */
function readStringProperty(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/**
 * 归一化链接地址，避免 `javascript:` 等危险协议。
 */
function normalizeSafeUrl(rawUrl: unknown): string {
  const raw = readStringProperty(rawUrl).trim();
  if (!raw) return "";
  return sanitizeUri(raw);
}

/**
 * 将 HAST 节点转换为可 JSON 序列化、前端可直接渲染的 UiMarkdownAst。
 *
 * 说明：
 * - 后端解析 Markdown，前端仅渲染；
 * - 不透传 position/data 等调试字段，降低 payload；
 * - 注入与现有 CSS 对齐的 className（mdPre/mdCodeInline）；
 * - 对 url 做 sanitize，避免 XSS。
 */
function toUiMarkdownAst(node: unknown, parentTagName: string | null): UiMarkdownAst | null {
  if (isHastRoot(node)) {
    const children = Array.isArray(node.children) ? node.children : [];
    const nextChildren = children
      .map((child) => toUiMarkdownAst(child, null))
      .filter((child): child is UiMarkdownAst => Boolean(child));
    return { type: "root", children: nextChildren };
  }

  if (isHastText(node)) return { type: "text", value: node.value };

  if (!isHastElement(node)) return null;
  const tagName = node.tagName;
  if (!tagName) return null;

  const rawProperties = node.properties && typeof node.properties === "object" ? node.properties : {};
  const properties: Record<string, unknown> = { ...rawProperties };

  if (tagName === "a") {
    properties.href = normalizeSafeUrl(properties.href);
    properties.target = "_blank";
    properties.rel = "noreferrer";
  }

  if (tagName === "img") {
    properties.src = normalizeSafeUrl(properties.src);
    properties.loading = "lazy";
    properties.alt = readStringProperty(properties.alt);
  }

  if (tagName === "pre") {
    appendClassName(properties, "mdPre");
  }

  if (tagName === "code" && parentTagName !== "pre") {
    appendClassName(properties, "mdCodeInline");
  }

  const children = Array.isArray(node.children) ? node.children : [];
  const nextChildren = children
    .map((child) => toUiMarkdownAst(child, tagName))
    .filter((child): child is UiMarkdownAst => Boolean(child));

  const outNode: UiMarkdownAst = {
    type: "element",
    tagName,
    properties: Object.keys(properties).length ? properties : undefined,
    children: nextChildren,
  };

  return outNode;
}

/**
 * 解析 Markdown 文本为 UiMarkdownAst；无内容时返回 null。
 */
export function buildMarkdownAst(markdown: string): UiMarkdownAst | null {
  const normalizedMarkdown = String(markdown ?? "");
  if (!normalizedMarkdown.trim()) return null;

  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkBreaks)
    // 默认不允许危险 HTML，保持与前端 `skipHtml` 一致。
    .use(remarkRehype, { allowDangerousHtml: false });

  const mdast = processor.parse(normalizedMarkdown);
  const hast = processor.runSync(mdast) as HastNode | undefined;
  if (!hast) return null;

  const root = isHastRoot(hast) ? hast : ({ type: "root", children: [hast] } satisfies HastRoot);
  return toUiMarkdownAst(root, null);
}
