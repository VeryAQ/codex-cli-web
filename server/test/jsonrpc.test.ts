import { describe, expect, test } from "vitest";
import { JsonRpcClient } from "../src/codex/jsonrpc";

class StubTransport {
  sent: unknown[] = [];
  send(message: unknown) {
    this.sent.push(message);
  }
}

describe("JsonRpcClient", () => {
  test("resolves responses for matching request id", async () => {
    const transport = new StubTransport();
    const client = new JsonRpcClient(transport);

    const pending = client.request("initialize", { x: 1 });
    expect(transport.sent).toHaveLength(1);

    const req = transport.sent[0] as any;
    expect(req.jsonrpc).toBe("2.0");
    expect(req.method).toBe("initialize");
    expect(req.params).toEqual({ x: 1 });
    expect(req.id).toBeTruthy();

    client.handleMessage({ jsonrpc: "2.0", id: req.id, result: { ok: true } });
    await expect(pending).resolves.toEqual({ ok: true });
  });

  test("emits notifications", () => {
    const transport = new StubTransport();
    const client = new JsonRpcClient(transport);

    const notifications: Array<{ method: string; params: unknown }> = [];
    client.onNotification((method, params) => notifications.push({ method, params }));

    client.handleMessage({ jsonrpc: "2.0", method: "turn/started", params: { threadId: "t1" } });
    expect(notifications).toEqual([{ method: "turn/started", params: { threadId: "t1" } }]);
  });

  test("handles server requests and sends responses", async () => {
    const transport = new StubTransport();
    const client = new JsonRpcClient(transport);

    client.onServerRequest(async (req) => {
      expect(req.method).toBe("item/tool/call");
      return { success: false, contentItems: [{ type: "inputText", text: "nope" }] };
    });

    await client.handleMessage({
      jsonrpc: "2.0",
      id: "srv-1",
      method: "item/tool/call",
      params: { tool: "web_search" },
    });

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toEqual({
      jsonrpc: "2.0",
      id: "srv-1",
      result: { success: false, contentItems: [{ type: "inputText", text: "nope" }] },
    });
  });
});

