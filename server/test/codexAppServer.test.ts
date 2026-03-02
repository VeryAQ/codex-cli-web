import { describe, expect, test, vi } from "vitest";

const mockState = vi.hoisted(() => ({ instances: [] as any[] }));

vi.mock("../src/codex/appServerProcess", () => {
  const { EventEmitter } = require("events");
  class MockAppServerProcess extends EventEmitter {
    sent: unknown[] = [];

    constructor(_opts: unknown) {
      super();
      mockState.instances.push(this);
    }

    send(message: unknown): void {
      this.sent.push(message);
    }

    dispose(): void {}
  }

  return { AppServerProcess: MockAppServerProcess };
});

import { CodexAppServer } from "../src/codex/codexAppServer";

describe("CodexAppServer", () => {
  test("opts into experimentalApi capability when initializing", async () => {
    const app = new CodexAppServer({ codexBin: "codex", cwd: "/tmp" });
    const proc = mockState.instances.at(-1);
    expect(proc).toBeTruthy();

    const initReq = proc!.sent[0] as any;
    expect(initReq.method).toBe("initialize");
    expect(initReq.params?.capabilities?.experimentalApi).toBe(true);

    // Resolve initialization to avoid leaving pending promises.
    proc!.emit("message", { jsonrpc: "2.0", id: initReq.id, result: {} });
    await new Promise<void>((r) => setTimeout(r, 0));
    app.dispose();
  });

  test("falls back when thread/read is not supported (includeTurns=false -> thread/list)", async () => {
    const app = new CodexAppServer({ codexBin: "codex", cwd: "/tmp" });
    const proc = mockState.instances.at(-1);
    expect(proc).toBeTruthy();

    const initReq = proc!.sent[0] as any;
    proc!.emit("message", { jsonrpc: "2.0", id: initReq.id, result: {} });
    await new Promise<void>((r) => setTimeout(r, 0));

    const p = app.readThread("t-1", false);
    // `readThread` 内部会先 `await this.ready`，即使 ready 已 resolve 也会让出一个 microtask。
    // Yield a tick so the request is actually sent.
    await new Promise<void>((r) => setTimeout(r, 0));
    const readReq = proc!.sent.find((m: any) => m?.method === "thread/read") as any;
    expect(readReq).toBeTruthy();

    // Simulate older/Windows Codex that does not implement thread/read.
    proc!.emit("message", { jsonrpc: "2.0", id: readReq.id, error: { code: -32601, message: "Method not found" } });
    await new Promise<void>((r) => setTimeout(r, 0));

    const listReq = proc!.sent.find((m: any) => m?.method === "thread/list") as any;
    expect(listReq).toBeTruthy();
    proc!.emit("message", {
      jsonrpc: "2.0",
      id: listReq.id,
      result: { data: [{ id: "t-1", cwd: "C:\\\\repo", preview: "", createdAt: 0, updatedAt: 0, modelProvider: "default" }] },
    });

    await expect(p).resolves.toMatchObject({ id: "t-1", cwd: "C:\\\\repo" });
    app.dispose();
  });

  test("falls back when thread/read is not supported (includeTurns=true -> thread/resume)", async () => {
    const app = new CodexAppServer({ codexBin: "codex", cwd: "/tmp" });
    const proc = mockState.instances.at(-1);
    expect(proc).toBeTruthy();

    const initReq = proc!.sent[0] as any;
    proc!.emit("message", { jsonrpc: "2.0", id: initReq.id, result: {} });
    await new Promise<void>((r) => setTimeout(r, 0));

    const p = app.readThread("t-2", true);
    await new Promise<void>((r) => setTimeout(r, 0));
    const readReq = proc!.sent.find((m: any) => m?.method === "thread/read") as any;
    expect(readReq).toBeTruthy();

    proc!.emit("message", { jsonrpc: "2.0", id: readReq.id, error: { code: -32601, message: "Method not found" } });
    await new Promise<void>((r) => setTimeout(r, 0));

    const resumeReq = proc!.sent.find((m: any) => m?.method === "thread/resume") as any;
    expect(resumeReq).toBeTruthy();
    proc!.emit("message", {
      jsonrpc: "2.0",
      id: resumeReq.id,
      result: { thread: { id: "t-2", cwd: "C:\\\\repo", turns: [] } },
    });

    await expect(p).resolves.toMatchObject({ id: "t-2", cwd: "C:\\\\repo" });
    app.dispose();
  });
});
