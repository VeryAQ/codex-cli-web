import { describe, expect, test } from "vitest";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { buildMarkdownAst } from "../src/chat/markdown/markdownAst";
import type { UiMarkdownAst } from "../src/chat/types";

/**
 * 深度优先遍历 UiMarkdownAst。
 */
function walkUiMarkdownAst(node: UiMarkdownAst, visit: (n: UiMarkdownAst) => void): void {
  visit(node);
  if (node.type !== "root" && node.type !== "element") return;

  const children = node.children ?? [];
  for (const child of children) {
    walkUiMarkdownAst(child, visit);
  }
}

/**
 * 收集所有 element 节点，便于做结构断言。
 */
function collectElementNodes(ast: UiMarkdownAst): Array<UiMarkdownAst & { type: "element" }> {
  const out: Array<UiMarkdownAst & { type: "element" }> = [];
  walkUiMarkdownAst(ast, (node) => {
    if (node.type !== "element") return;
    out.push(node);
  });
  return out;
}

describe("buildMarkdownAst()", () => {
  test("每个 element 节点都必须包含 children（允许空数组）", () => {
    const ast = buildMarkdownAst("line1\nline2");
    expect(ast).not.toBeNull();

    const elementNodes = collectElementNodes(ast!);
    expect(elementNodes.length).toBeGreaterThan(0);
    for (const el of elementNodes) {
      expect(Array.isArray(el.children)).toBe(true);
    }
  });

  test("输出必须可被 hast-util-to-jsx-runtime 渲染（不抛异常）", () => {
    const ast = buildMarkdownAst("line1\nline2");
    expect(ast).not.toBeNull();
    expect(() => toJsxRuntime(ast as any, { Fragment, jsx, jsxs })).not.toThrow();
  });
});

