import fs from "node:fs";
import os from "node:os";
import path from "path";
import { afterEach, describe, expect, test } from "vitest";
import {
  getCodexWebAuthDbPath,
  getPort,
  getWebHistoryDbPath,
  getWebHistoryPageLimit,
  getWebHistoryWorkerCount,
  getWebHistoryMode,
  getWebMaxUploadBytes,
  getWebUploadBaseDir,
  getWebOpenThreadTurnsLimit,
  getCodexDisableResponseStorage,
  getCodexHistoryPersistence,
  getHost,
  getCodexAppServerArgs,
} from "../src/env";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("env", () => {
  test("getHost defaults to 127.0.0.1", () => {
    delete process.env.CODEX_WEB_HOST;
    expect(getHost()).toBe("127.0.0.1");
  });

  test("getWebOpenThreadTurnsLimit defaults to paged value", () => {
    delete process.env.CODEX_WEB_OPEN_THREAD_TURNS_LIMIT;
    expect(getWebOpenThreadTurnsLimit()).toBe(2);
  });

  test("getCodexHistoryPersistence returns null when unset", () => {
    delete process.env.CODEX_HISTORY_PERSISTENCE;
    expect(getCodexHistoryPersistence()).toBeNull();
  });

  test("getCodexHistoryPersistence accepts valid values", () => {
    process.env.CODEX_HISTORY_PERSISTENCE = "save-all";
    expect(getCodexHistoryPersistence()).toBe("save-all");

    process.env.CODEX_HISTORY_PERSISTENCE = "resume-based";
    expect(getCodexHistoryPersistence()).toBe("resume-based");

    process.env.CODEX_HISTORY_PERSISTENCE = "none";
    expect(getCodexHistoryPersistence()).toBe("none");
  });

  test("getCodexHistoryPersistence rejects invalid values", () => {
    process.env.CODEX_HISTORY_PERSISTENCE = "everything";
    expect(getCodexHistoryPersistence()).toBeNull();
  });

  test("getCodexDisableResponseStorage returns null when unset", () => {
    delete process.env.CODEX_DISABLE_RESPONSE_STORAGE;
    expect(getCodexDisableResponseStorage()).toBeNull();
  });

  test("getCodexDisableResponseStorage parses truthy values", () => {
    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "1";
    expect(getCodexDisableResponseStorage()).toBe(true);

    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "true";
    expect(getCodexDisableResponseStorage()).toBe(true);

    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "yes";
    expect(getCodexDisableResponseStorage()).toBe(true);
  });

  test("getCodexDisableResponseStorage parses falsy values", () => {
    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "0";
    expect(getCodexDisableResponseStorage()).toBe(false);

    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "false";
    expect(getCodexDisableResponseStorage()).toBe(false);

    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "no";
    expect(getCodexDisableResponseStorage()).toBe(false);
  });

  test("getCodexDisableResponseStorage rejects invalid values", () => {
    process.env.CODEX_DISABLE_RESPONSE_STORAGE = "maybe";
    expect(getCodexDisableResponseStorage()).toBeNull();
  });

  test("getCodexAppServerArgs defaults to app-server stdio transport", () => {
    delete process.env.CODEX_APP_SERVER_ARGS;
    expect(getCodexAppServerArgs()).toEqual(["app-server", "--listen", "stdio://"]);
  });

  test("getCodexAppServerArgs parses comma-delimited env list", () => {
    process.env.CODEX_APP_SERVER_ARGS = "app-server,--listen,stdio://";
    expect(getCodexAppServerArgs()).toEqual(["app-server", "--listen", "stdio://"]);
  });

  test("getCodexAppServerArgs parses JSON array env", () => {
    process.env.CODEX_APP_SERVER_ARGS = JSON.stringify(["app-server", "--listen", "stdio://"]);
    expect(getCodexAppServerArgs()).toEqual(["app-server", "--listen", "stdio://"]);
  });
});

describe("env CODEX_CONFIG", () => {
  test("supports inline JSON for single-entry config", () => {
    delete process.env.CODEX_WEB_PORT;
    process.env.CODEX_CONFIG = JSON.stringify({
      web: {
        port: 9900,
      },
    });

    expect(getPort()).toBe(9900);
  });

  test("supports JSON file path for single-entry config", async () => {
    const tempConfigDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-config-"));
    const tempConfigFilePath = path.join(tempConfigDir, "server.config.json");
    try {
      await fs.promises.writeFile(
        tempConfigFilePath,
        JSON.stringify({
          web: {
            maxUploadBytes: 4096,
          },
        }),
        "utf8",
      );

      delete process.env.CODEX_WEB_MAX_UPLOAD_BYTES;
      process.env.CODEX_CONFIG = tempConfigFilePath;

      expect(getWebMaxUploadBytes()).toBe(4096);
    } finally {
      await fs.promises.rm(tempConfigDir, { recursive: true, force: true });
    }
  });

  test("keeps legacy env var precedence over CODEX_CONFIG", () => {
    process.env.CODEX_CONFIG = JSON.stringify({
      web: {
        port: 9900,
      },
    });
    process.env.CODEX_WEB_PORT = "9911";

    expect(getPort()).toBe(9911);
  });

  test("supports overriding codex.appServerArgs via CODEX_CONFIG", () => {
    delete process.env.CODEX_APP_SERVER_ARGS;
    process.env.CODEX_CONFIG = JSON.stringify({
      codex: {
        appServerArgs: ["app-server", "--listen", "stdio://"],
      },
    });
    expect(getCodexAppServerArgs()).toEqual(["app-server", "--listen", "stdio://"]);
  });
});

describe("env History", () => {
  test("getWebHistoryMode defaults to primary", () => {
    delete process.env.CODEX_WEB_HISTORY_MODE;
    expect(getWebHistoryMode()).toBe("primary");
  });

  test("getWebHistoryWorkerCount defaults to 1", () => {
    delete process.env.CODEX_WEB_HISTORY_WORKERS;
    expect(getWebHistoryWorkerCount()).toBe(1);
  });

  test("getWebHistoryWorkerCount reads env override", () => {
    process.env.CODEX_WEB_HISTORY_WORKERS = "4";
    expect(getWebHistoryWorkerCount()).toBe(4);
  });

  test("getWebHistoryWorkerCount allows 0 to disable workers", () => {
    process.env.CODEX_WEB_HISTORY_WORKERS = "0";
    expect(getWebHistoryWorkerCount()).toBe(0);
  });

  test("getWebHistoryWorkerCount rejects invalid values", () => {
    process.env.CODEX_WEB_HISTORY_WORKERS = "-1";
    expect(getWebHistoryWorkerCount()).toBe(1);

    process.env.CODEX_WEB_HISTORY_WORKERS = "nope";
    expect(getWebHistoryWorkerCount()).toBe(1);
  });

  test("getWebHistoryPageLimit defaults to 2", () => {
    delete process.env.CODEX_WEB_HISTORY_PAGE_LIMIT;
    expect(getWebHistoryPageLimit()).toBe(2);
  });

  test("getWebHistoryPageLimit reads env override", () => {
    process.env.CODEX_WEB_HISTORY_PAGE_LIMIT = "7";
    expect(getWebHistoryPageLimit()).toBe(7);
  });

  test("getWebHistoryPageLimit falls back to CODEX_CONFIG", () => {
    delete process.env.CODEX_WEB_HISTORY_PAGE_LIMIT;
    process.env.CODEX_CONFIG = JSON.stringify({ web: { history: { pageLimit: 9 } } });
    expect(getWebHistoryPageLimit()).toBe(9);
  });

  test("getWebHistoryPageLimit rejects invalid values", () => {
    process.env.CODEX_WEB_HISTORY_PAGE_LIMIT = "0";
    expect(getWebHistoryPageLimit()).toBe(2);
  });

  test("getWebHistoryDbPath defaults to ~/.codex_cli_web/history.db", () => {
    delete process.env.CODEX_WEB_HISTORY_DB_PATH;
    expect(getWebHistoryDbPath()).toBe(path.resolve(os.homedir(), ".codex_cli_web/history.db"));
  });

  test("getWebHistoryDbPath resolves absolute path", () => {
    process.env.CODEX_WEB_HISTORY_DB_PATH = "./.codex-web/history.db";
    expect(path.isAbsolute(getWebHistoryDbPath())).toBe(true);
  });
});

describe("env Auth", () => {
  test("getCodexWebAuthDbPath defaults to ~/.codex_cli_web/auth.db", () => {
    delete process.env.CODEX_WEB_AUTH_DB_PATH;
    expect(getCodexWebAuthDbPath()).toBe(path.resolve(os.homedir(), ".codex_cli_web/auth.db"));
  });
});

describe("env Upload", () => {
  test("getWebMaxUploadBytes uses default value when unset", () => {
    delete process.env.CODEX_WEB_MAX_UPLOAD_BYTES;
    expect(getWebMaxUploadBytes()).toBe(100 * 1024 * 1024);
  });

  test("getWebMaxUploadBytes parses configured bytes", () => {
    process.env.CODEX_WEB_MAX_UPLOAD_BYTES = "2048";
    expect(getWebMaxUploadBytes()).toBe(2048);
  });

  test("getWebUploadBaseDir resolves relative path from CODEX_CWD", () => {
    process.env.CODEX_CWD = "/tmp/codex-cwd";
    process.env.CODEX_WEB_UPLOAD_BASE_DIR = "./uploads";
    expect(getWebUploadBaseDir()).toBe(path.resolve("/tmp/codex-cwd", "./uploads"));
  });

  test("getWebUploadBaseDir falls back to CODEX_CWD/.codex-web/uploads", () => {
    process.env.CODEX_CWD = "/tmp/codex-cwd";
    delete process.env.CODEX_WEB_UPLOAD_BASE_DIR;
    expect(getWebUploadBaseDir()).toBe(path.resolve("/tmp/codex-cwd/.codex-web/uploads"));
  });
});
