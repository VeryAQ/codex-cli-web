export type JsonRpcId = string | number;

export type JsonRpcError = {
  code: number;
  message: string;
  data?: unknown;
};

export type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
};

export interface JsonRpcTransport {
  send(message: unknown): void;
}

export type ServerRequest = {
  id: JsonRpcId;
  method: string;
  params: unknown;
};

type NotificationHandler = (method: string, params: unknown) => void;
type ServerRequestHandler = (req: ServerRequest) => Promise<unknown> | unknown;

export class JsonRpcClient {
  private idCounter = 0;
  private pendingRequests = new Map<
    JsonRpcId,
    {
      resolve: (value: unknown) => void;
      reject: (reason?: unknown) => void;
      timeout: NodeJS.Timeout;
    }
  >();

  private notificationHandlers = new Set<NotificationHandler>();
  private serverRequestHandler: ServerRequestHandler | null = null;

  constructor(
    private readonly transport: JsonRpcTransport,
    private readonly opts: { timeoutMs?: number; idPrefix?: string } = {},
  ) {}

  onNotification(handler: NotificationHandler): () => void {
    this.notificationHandlers.add(handler);
    return () => this.notificationHandlers.delete(handler);
  }

  onServerRequest(handler: ServerRequestHandler): void {
    this.serverRequestHandler = handler;
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId();

    const timeoutMs = this.opts.timeoutMs ?? 60_000;
    const promise = new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`JSON-RPC request timed out: ${method}`));
      }, timeoutMs);

      this.pendingRequests.set(id, { resolve: (v) => resolve(v as T), reject, timeout });
    });

    this.transport.send({ jsonrpc: "2.0", id, method, params });
    return promise;
  }

  notify(method: string, params?: unknown): void {
    this.transport.send({ jsonrpc: "2.0", method, params });
  }

  respond(id: JsonRpcId, result: unknown): void {
    const message: JsonRpcResponse = { jsonrpc: "2.0", id, result };
    this.transport.send(message);
  }

  respondError(id: JsonRpcId, error: JsonRpcError): void {
    const message: JsonRpcResponse = { jsonrpc: "2.0", id, error };
    this.transport.send(message);
  }

  async handleMessage(message: unknown): Promise<void> {
    if (typeof message !== "object" || message === null) return;

    const msg = message as any;

    const hasId = msg.id !== undefined && msg.id !== null;
    const hasMethod = typeof msg.method === "string";

    if (hasMethod && hasId) {
      const req: ServerRequest = { id: msg.id, method: msg.method, params: msg.params };
      if (!this.serverRequestHandler) {
        this.respondError(req.id, { code: -32601, message: "No server request handler registered" });
        return;
      }

      try {
        const result = await this.serverRequestHandler(req);
        this.respond(req.id, result);
      } catch (err) {
        this.respondError(req.id, { code: -32000, message: "Server request handler failed", data: String(err) });
      }
      return;
    }

    if (hasMethod && !hasId) {
      for (const handler of this.notificationHandlers) {
        handler(msg.method, msg.params);
      }
      return;
    }

    if (hasId && ("result" in msg || "error" in msg)) {
      const pending = this.pendingRequests.get(msg.id);
      if (!pending) return;

      clearTimeout(pending.timeout);
      this.pendingRequests.delete(msg.id);

      if (msg.error) {
        const error = msg.error as JsonRpcError;
        pending.reject(Object.assign(new Error(error.message), { code: error.code, data: error.data }));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
  }

  private nextId(): JsonRpcId {
    this.idCounter += 1;
    const prefix = this.opts.idPrefix ?? "c-";
    return `${prefix}${this.idCounter}`;
  }
}
