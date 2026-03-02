import { describe, expect, test } from "vitest";
import { applyConfigArgToEnv, parseConfigArgFromArgv } from "../../src/cli/configArg";

describe("configArg", () => {
  test("parses --config value", () => {
    const parsed = parseConfigArgFromArgv(["--config", "./config.json"]);
    expect(parsed.configValue).toBe("./config.json");
  });

  test("parses --config=value", () => {
    const parsed = parseConfigArgFromArgv(["--config=./config.json"]);
    expect(parsed.configValue).toBe("./config.json");
  });

  test("parses ---config value", () => {
    const parsed = parseConfigArgFromArgv(["---config", "./config.json"]);
    expect(parsed.configValue).toBe("./config.json");
  });

  test("parses ---config= with separated value", () => {
    const parsed = parseConfigArgFromArgv(["---config=", "./config.json"]);
    expect(parsed.configValue).toBe("./config.json");
  });

  test("keeps null when missing config value", () => {
    const parsed = parseConfigArgFromArgv(["--config"]);
    expect(parsed.configValue).toBeNull();
  });

  test("applyConfigArgToEnv writes CODEX_CONFIG", () => {
    const testEnv: NodeJS.ProcessEnv = {};
    applyConfigArgToEnv(["--config", "./config.json"], testEnv);
    expect(testEnv.CODEX_CONFIG).toBe("./config.json");
  });
});
