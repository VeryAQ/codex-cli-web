import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { EventEmitter } from "events";
import { JsonlDecoder } from "./jsonl";
import { buildCodexLaunchArgs, type CodexHistoryPersistence } from "./cliArgs";
import { shouldUseShellForCodexBin } from "./codexSpawn";

type AppServerProcessEvents = {
  message: (msg: unknown) => void;
  stderr: (line: string) => void;
  exit: (code: number | null, signal: NodeJS.Signals | null) => void;
};

export class AppServerProcess extends EventEmitter {
  readonly child: ChildProcessWithoutNullStreams;
  private readonly decoder = new JsonlDecoder();

  constructor(opts: {
    codexBin: string;
    args?: string[];
    cwd: string;
    env?: NodeJS.ProcessEnv;
    historyPersistence?: CodexHistoryPersistence | null;
    disableResponseStorage?: boolean | null;
  }) {
    super();
    const args = buildCodexLaunchArgs({
      baseArgs: opts.args,
      historyPersistence: opts.historyPersistence,
      disableResponseStorage: opts.disableResponseStorage,
    });

    this.child = spawn(opts.codexBin, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: "pipe",
      // Windows 下按 `CODEX_BIN` 形态决定是否启用 shell：
      // - 命令名：启用 shell（兼容 `codex.cmd`）
      // - 路径：禁用 shell（避免空格/引号解析问题）
      // Decide shell usage on Windows based on `CODEX_BIN` shape.
      shell: shouldUseShellForCodexBin(opts.codexBin),
      // 避免在 Windows 上弹出多余窗口（best-effort）。
      // Best-effort: avoid extra console windows on Windows.
      windowsHide: true,
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      let messages: unknown[] = [];
      try {
        messages = this.decoder.push(chunk);
      } catch (err) {
        this.emit("stderr", `[codex app-server stdout parse error] ${String(err)}`);
        return;
      }
      for (const msg of messages) this.emit("message", msg);
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.emit("stderr", chunk.toString("utf8"));
    });

    this.child.on("error", (err) => {
      this.emit("stderr", `[codex app-server error] ${String(err)}`);
    });

    this.child.on("exit", (code, signal) => {
      this.emit("exit", code, signal);
    });
  }

  send(message: unknown): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  dispose(): void {
    this.child.kill();
  }

  override on<E extends keyof AppServerProcessEvents>(event: E, listener: AppServerProcessEvents[E]): this {
    return super.on(event, listener);
  }
}
