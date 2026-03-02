import http from "http";
import net from "node:net";
import { Server as SocketIoServer } from "socket.io";
import { WebSocketServer } from "ws";
import { bootstrapAdmin } from "./auth/bootstrapAdmin";
import { readAdminInitState } from "./auth/adminInit";
import { createUserStore, type UserStore } from "./auth/userStore";
import { CodexAppServer } from "./codex/codexAppServer";
import {
  WORKSPACE_ROOT,
  getCodexWebAuthDbPath,
  getCodexBin,
  getCodexCwd,
  getCodexDisableResponseStorage,
  getCodexHistoryPersistence,
  getWebHistoryDbPath,
  getWebHistoryMode,
  getWebHistoryWorkerCount,
  getCodexWebUserWorkspacesFile,
  getCodexWebUsersFile,
  getCodexAppServerArgs,
  getHost,
  getPort,
  getSessionToken,
} from "./env";
import { createApp } from "./app";
import { createAuthDb } from "./auth/sqlite/authDb";
import { maybeImportLegacyJsonSettings } from "./auth/sqlite/legacyImport";
import { createWebHistoryRuntime } from "./history";
import { CodexTaskTracker } from "./status/codexTaskTracker";
import { WsHub } from "./ws/wsHub";
import { createSocketIoBridge } from "./ws/socketIoBridge";
import { createUserWorkspaceStore } from "./workspace/userWorkspaceStore";
import { createUserSettingsStore } from "./settings/userSettingsStore";
import { applyConfigArgToEnv } from "./cli/configArg";
import { createCodexMcpCli } from "./codex/codexMcpCli";
import { applyWebBindArgsToEnv } from "./cli/webBindArgs";

async function main(): Promise<void> {
  // 启动最早阶段先处理命令行 config 参数，确保后续 env 读取拿到最终配置。
  // Parse config arg at startup earliest stage so env readers see final value.
  applyConfigArgToEnv(process.argv.slice(2));
  // 启动最早阶段处理 Web 监听参数，便于通过 `ccw` CLI 直接覆盖 host/port。
  // Parse web bind args early so `ccw` can override host/port via CLI.
  applyWebBindArgsToEnv(process.argv.slice(2));

  const host = getHost();
  const port = getPort();
  const sessionSecret = getSessionToken();
  const startedAtMs = Date.now();

  // 认证配置统一写入 auth.db，避免多 JSON 文件分散维护。
  const authDb = createAuthDb({ dbPath: getCodexWebAuthDbPath() });
  // DB 为空时尝试从 legacy JSON 导入，保证升级不丢历史账号与工作区配置。
  await maybeImportLegacyJsonSettings({
    authDb,
    usersFilePath: getCodexWebUsersFile(),
    userWorkspacesFilePath: getCodexWebUserWorkspacesFile(),
  });

  const userStore = await createUserStore({ authDb });
  // 当监听非 loopback 时，阻止“默认口令”对外暴露（误部署防呆）。
  await assertSafeAdminPasswordForHost(host, userStore);
  // 用户工作目录仓库：与鉴权 workspaces 分离，避免语义耦合。
  const userWorkspaceStore = await createUserWorkspaceStore({ authDb });
  // 用户配置仓库：用于跨端同步主题/模型等偏好设置。
  const userSettingsStore = await createUserSettingsStore({ authDb });
  await bootstrapAdmin(userStore);

  const codex = new CodexAppServer({
    codexBin: getCodexBin(),
    cwd: WORKSPACE_ROOT,
    historyPersistence: getCodexHistoryPersistence(),
    disableResponseStorage: getCodexDisableResponseStorage(),
    appServerArgs: getCodexAppServerArgs(),
  });
  const codexTasks = new CodexTaskTracker();
  const unsubscribeCodexTasks = codex.onNotification((n) => codexTasks.onNotification(n));
  // 按模式决定是否启用历史写入运行时。
  const historyRuntime = createWebHistoryRuntime({
    mode: getWebHistoryMode(),
    dbPath: getWebHistoryDbPath(),
    workerCount: getWebHistoryWorkerCount(),
  });

  let getWsClients: () => number = () => 0;
  const getStatusSnapshot = () => ({
    codex: codex.getStatus(),
    codexTask: codexTasks.getSnapshot(),
    ws: { clients: getWsClients() },
  });
  const app = createApp({
    sessionSecret,
    startedAtMs,
    getStatusSnapshot,
    codex,
    codexMcp: createCodexMcpCli({ codexBin: getCodexBin(), cwd: getCodexCwd() }),
    userStore,
    userWorkspaceStore,
    userSettingsStore,
    historyQuery: historyRuntime?.query ?? null,
  });

  const server = http.createServer(app);
  /**
   * 注意：不要用 `new WebSocketServer({ server, path: "/ws" })`。
   * 因为 ws 库在 path 不匹配时会对所有 upgrade 请求直接回 400（Bad Request），
   * 会误伤 Socket.IO 的 websocket upgrade（路径为 `/socket.io`）。
   *
   * 这里使用 `noServer` 模式，仅在 `/ws` 路径手动接管 upgrade。
   */
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      if (url.pathname !== "/ws") return;
    } catch {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });
  getWsClients = () => wss.clients.size;
  const io = new SocketIoServer(server, {
    path: "/socket.io",
    transports: ["websocket", "polling"],
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const hub = new WsHub(wss, codex, sessionSecret, getStatusSnapshot, {
    getActiveTurnIds: (threadId) => codexTasks.getActiveTurnIds(threadId),
    userStore,
    historyIngest: historyRuntime?.ingest ?? null,
  });
  const socketIoBridge = createSocketIoBridge({
    ioServer: io,
    upstreamWsUrlFactory: ({ host: bridgeHost, port: bridgePort, rawWsPath }) => `ws://${bridgeHost}:${bridgePort}${rawWsPath}`,
  });

  server.listen(port, host, () => {
    // eslint-disable-next-line no-console
    console.log(`codex-cli-web server listening on http://${host}:${port}`);
  });

  function shutdown(signal: NodeJS.Signals) {
    // eslint-disable-next-line no-console
    console.log(`shutting down (${signal})`);
    socketIoBridge.dispose();
    io.close();
    wss.close();
    server.close(() => process.exit(0));
    unsubscribeCodexTasks();
    hub.dispose();
    void historyRuntime?.close();
    codex.dispose();
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});

/**
 * 判断监听地址是否为 loopback（仅本机可访问）。
 */
function isLoopbackHost(host: string): boolean {
  const normalized = String(host ?? "").trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === "localhost") return true;
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) return normalized.startsWith("127.");
  if (ipVersion === 6) return normalized === "::1";
  return false;
}

/**
 * 当服务监听非 loopback 时，要求管理员初始化已完成，避免未初始化实例对外暴露。
 */
async function assertSafeAdminPasswordForHost(host: string, userStore: Pick<UserStore, "listUsers">): Promise<void> {
  if (isLoopbackHost(host)) return;

  const state = await readAdminInitState(userStore);
  if (!state.requiresSetup) return;
  throw new Error("Refusing to bind to a non-loopback host before admin initialization is completed on loopback.");
}
