import { describe, expect, test } from "vitest";
import { JsonlDecoder } from "../src/codex/jsonl";

describe("JsonlDecoder", () => {
  test("decodes complete lines", () => {
    const decoder = new JsonlDecoder();
    const out = decoder.push('{"a":1}\n{"b":2}\n');
    expect(out).toEqual([{ a: 1 }, { b: 2 }]);
  });

  test("buffers partial lines across chunks", () => {
    const decoder = new JsonlDecoder();
    expect(decoder.push('{"a":1}\n{"b"')).toEqual([{ a: 1 }]);
    expect(decoder.push(':2}\n')).toEqual([{ b: 2 }]);
  });

  test("ignores empty lines", () => {
    const decoder = new JsonlDecoder();
    expect(decoder.push("\n\n{\"a\":1}\n\n")).toEqual([{ a: 1 }]);
  });
});

