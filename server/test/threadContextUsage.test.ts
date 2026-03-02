import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, test } from "vitest";
import { clearThreadContextUsageCacheForTest, readThreadContextUsagePercentFromSessionPath } from "../src/status/threadContextUsage";

const createdTempDirs: string[] = [];

/**
 * 创建临时 session 文件并写入指定 jsonl 内容。
 */
async function writeTempSessionJsonlFile(lines: string[]): Promise<string> {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "codex-cli-web-session-"));
  createdTempDirs.push(tempDir);
  const sessionPath = path.join(tempDir, "session.jsonl");
  await fs.promises.writeFile(sessionPath, `${lines.join("\n")}\n`, "utf8");
  return sessionPath;
}

describe("thread context usage reader", () => {
  afterEach(async () => {
    clearThreadContextUsageCacheForTest();
    while (createdTempDirs.length) {
      const tempDir = createdTempDirs.pop();
      if (!tempDir) continue;
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });

  test("reads latest token_count usage percent from session event lines", async () => {
    const sessionPath = await writeTempSessionJsonlFile([
      JSON.stringify({
        timestamp: "2026-02-24T06:00:00.000Z",
        type: "event_msg",
        payload: { type: "task_started", turn_id: "t1", model_context_window: 258400 },
      }),
      JSON.stringify({
        timestamp: "2026-02-24T06:00:01.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 1200 },
            model_context_window: 10000,
          },
        },
      }),
      JSON.stringify({
        timestamp: "2026-02-24T06:00:02.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 5300 },
            model_context_window: 10000,
          },
        },
      }),
    ]);

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(53);
  });

  test("supports wrapped codex/event/token_count ws payload shape", async () => {
    const sessionPath = await writeTempSessionJsonlFile([
      JSON.stringify({
        payload: {
          method: "codex/event/token_count",
          params: {
            msg: {
              info: {
                total_token_usage: { input_tokens: 26500 },
                model_context_window: 50000,
              },
            },
          },
        },
      }),
    ]);

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(53);
  });

  test("prefers last_token_usage over total_token_usage to match CLI context usage", async () => {
    const sessionPath = await writeTempSessionJsonlFile([
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 2_650_000 },
            last_token_usage: { input_tokens: 5300 },
            model_context_window: 10000,
          },
        },
      }),
    ]);

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(53);
  });

  test("returns null when session path is missing", async () => {
    await expect(readThreadContextUsagePercentFromSessionPath("/tmp/__missing__/session.jsonl")).resolves.toBeNull();
  });

  test("refreshes cached value when session file content changes", async () => {
    const sessionPath = await writeTempSessionJsonlFile([
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 1000 },
            model_context_window: 10000,
          },
        },
      }),
    ]);

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(10);

    // 拉开 mtime，确保缓存键（mtime/size）发生变化。
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fs.promises.writeFile(
      sessionPath,
      `${JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 2000 },
            model_context_window: 10000,
          },
        },
      })}\n`,
      "utf8",
    );

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(20);
  });

  test("still finds latest token_count when it is far from file tail", async () => {
    const fillerLines: string[] = [];
    for (let index = 0; index < 4000; index += 1) {
      fillerLines.push(JSON.stringify({ type: "event_msg", payload: { type: "noop", seq: index, text: "x".repeat(64) } }));
    }

    const sessionPath = await writeTempSessionJsonlFile([
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 4200 },
            model_context_window: 10000,
          },
        },
      }),
      ...fillerLines,
    ]);

    await expect(readThreadContextUsagePercentFromSessionPath(sessionPath)).resolves.toBe(42);
  });
});
