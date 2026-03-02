import { describe, expect, test } from "vitest";
import { buildCodexLaunchArgs } from "../src/codex/cliArgs";

describe("buildCodexLaunchArgs", () => {
  test("returns app-server args by default", () => {
    const args = buildCodexLaunchArgs({});
    expect(args).toEqual(["app-server", "--listen", "stdio://"]);
  });

  test("prepends history persistence override before app-server command", () => {
    const args = buildCodexLaunchArgs({ historyPersistence: "save-all" });
    expect(args).toEqual(["-c", "history.persistence='save-all'", "app-server", "--listen", "stdio://"]);
  });

  test("prepends disable_response_storage override before app-server command", () => {
    const args = buildCodexLaunchArgs({ disableResponseStorage: false });
    expect(args).toEqual(["-c", "disable_response_storage=false", "app-server", "--listen", "stdio://"]);
  });

  test("keeps stable override order when both options are set", () => {
    const args = buildCodexLaunchArgs({
      historyPersistence: "save-all",
      disableResponseStorage: false,
    });
    expect(args).toEqual([
      "-c",
      "history.persistence='save-all'",
      "-c",
      "disable_response_storage=false",
      "app-server",
      "--listen",
      "stdio://",
    ]);
  });
});
