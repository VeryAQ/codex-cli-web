import { describe, expect, test } from "vitest";
import { applyWebBindArgsToEnv, parseWebBindArgsFromArgv } from "../../src/cli/webBindArgs";

describe("webBindArgs", () => {
  test("parses -hostname value", () => {
    const parsed = parseWebBindArgsFromArgv(["-hostname", "0.0.0.0"]);
    expect(parsed.hostname).toBe("0.0.0.0");
  });

  test("parses --hostname=value", () => {
    const parsed = parseWebBindArgsFromArgv(["--hostname=0.0.0.0"]);
    expect(parsed.hostname).toBe("0.0.0.0");
  });

  test("parses --prot value as port", () => {
    const parsed = parseWebBindArgsFromArgv(["--prot", "8787"]);
    expect(parsed.port).toBe(8787);
  });

  test("parses --port=value", () => {
    const parsed = parseWebBindArgsFromArgv(["--port=8787"]);
    expect(parsed.port).toBe(8787);
  });

  test("ignores invalid port", () => {
    const parsed = parseWebBindArgsFromArgv(["--prot", "not-a-number"]);
    expect(parsed.port).toBeNull();
  });

  test("applyWebBindArgsToEnv writes CODEX_WEB_HOST / CODEX_WEB_PORT", () => {
    const testEnv: NodeJS.ProcessEnv = {};
    applyWebBindArgsToEnv(["-hostname", "0.0.0.0", "--prot", "9999"], testEnv);
    expect(testEnv.CODEX_WEB_HOST).toBe("0.0.0.0");
    expect(testEnv.CODEX_WEB_PORT).toBe("9999");
  });
});

