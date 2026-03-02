# codex-cli-web

> Local-first Web UI for Codex CLI, powered by `codex app-server` (JSON-RPC over stdio).

English | [简体中文](README.zh-CN.md)

## Table of Contents

- [Highlights](#highlights)
- [Quickstart](#quickstart)
- [Web UI](#web-ui)
- [Configuration](#configuration)
- [Authentication and Multi-user](#authentication-and-multi-user)
- [History (SQLite)](#history-sqlite)
- [Uploads](#uploads)
- [Development](#development)
- [Contributing](#contributing)
- [Security](#security)
- [Tips](#tips)
- [License](#license)

## Highlights

- Integrates with a locally installed `codex` CLI (this repository does not bundle Codex).
- Loopback-first network defaults (`127.0.0.1`) to reduce accidental exposure during local deployment.
- Multi-user authentication with admin-assigned workspace boundaries.
- Single-entry runtime configuration via `CODEX_CONFIG` (JSON string or JSON file path).
- SQLite-backed history pipeline (disable with `CODEX_WEB_HISTORY_MODE=off`).

## Quickstart

### Requirements

- Node.js 18+
- `codex` CLI installed and available on `PATH` (`codex --help` should work)

### Install

```bash
npm ci
# or: npm install
```

### Run in development

```bash
npm run dev
```

Then open `http://127.0.0.1:5173`.

Dev mode uses:

- Web server: `127.0.0.1:8787`
- Vite UI: `127.0.0.1:5173`
- Proxy: `/api`, `/ws`, and `/socket.io` to the server

### Build and run (production)

```bash
npm run build
npm start
```

Then open `http://127.0.0.1:8787`.

By default the server binds to loopback (`127.0.0.1`). To expose on LAN:

```bash
CODEX_WEB_HOST=0.0.0.0 npm start
```

On Windows PowerShell:

```powershell
$env:CODEX_WEB_HOST="0.0.0.0"; npm start
```

On Windows cmd.exe:

```bat
set CODEX_WEB_HOST=0.0.0.0 && npm start
```

Note: the server refuses to bind to a non-loopback host until admin initialization is completed on loopback.
Start on loopback first, complete the admin initialization flow in the Web UI, then restart with `CODEX_WEB_HOST=0.0.0.0`.

### Use as an npm CLI (`ccw`)

This section applies after the package is published to npm (or installed via npm from a local path).

With `npx` (no global install):

```bash
npx -p @very_aq/codex-cli-web ccw --config ./config.json
```

Global install:

```bash
npm install -g @very_aq/codex-cli-web
ccw --config ./config.json
```

Bind host/port via CLI args (equivalent to `CODEX_WEB_HOST` / `CODEX_WEB_PORT`):

```bash
ccw -hostname 127.0.0.1 --prot 8787 --config ./config.json
# or
ccw --hostname 127.0.0.1 --port 8787 --config ./config.json
```

If you run from a git checkout and `ccw` fails with "missing `server/dist/index.js`", run:

```bash
npm run build
```

## Web UI

This section describes the main Web UI entry points (matching the current runtime UI).

![Web UI screenshot](docs/screenshots/web-ui.png)

### Workspaces (workspace rail)

- The left workspace rail shows available workspace dirs (rendered as an initial letter or `/`). Click to switch the active workspace.
- The active workspace affects:
  - Which threads are shown in the sidebar list
  - The default `cwd` used when creating a new thread

### Sidebar (threads + settings)

- Primary actions: `New thread`, `Settings`.
- The `Settings` panel includes common actions like refresh thread list, logout, theme/locale toggles, accent/background colors, and compact view; admins also get a user management entry.
- Thread cards show the derived title, model provider, and last activity time; the archive button archives a thread.

### Main area and composer

- Header shortcuts: refresh current thread, quick new thread, view file changes (Changes), context usage, and WS connection status.
- The composer toolbar supports:
  - Plan / Model / Reasoning effort (click to cycle)
  - File uploads (pasting images also triggers upload)
  - Type `/` for the slash command menu (or `/help`)
  - Type `$` for the skills picker (loaded from the server)

## Configuration

### Config precedence

Runtime config is resolved in this order:

1. Environment variables
2. `CODEX_CONFIG` (inline JSON or a JSON file path)
3. Built-in defaults (`server/src/config/serverConfig.ts`)

### `CODEX_CONFIG` (single-entry config)

`CODEX_CONFIG` supports two forms:

- Inline JSON: `CODEX_CONFIG='{\"web\":{\"port\":9000}}' npm start`
- JSON file path: `CODEX_CONFIG=./config.json npm start`

On Windows PowerShell (recommended to use the JSON file form):

```powershell
$env:CODEX_CONFIG="./config.json"; npm start
```

On Windows cmd.exe:

```bat
set CODEX_CONFIG=./config.json && npm start
```

This repository includes a commented example file: `config.json`.

### CLI config flag

The server parses a config flag at startup and maps it to `CODEX_CONFIG`:

- `--config ./config.json`
- `---config ./config.json` (compat)
- `--config=./config.json` (same)
- `---config=./config.json` (same)

### Common environment variables

- Web: `CODEX_WEB_HOST`, `CODEX_WEB_PORT`
- Auth: `SESSION_TOKEN`, `CODEX_WEB_AUTH_DB_PATH`
- Codex: `CODEX_BIN`, `CODEX_APP_SERVER_ARGS`, `CODEX_CWD`, `CODEX_ALLOWED_CWD_ROOTS`, `CODEX_APPROVAL_POLICY`, `CODEX_SANDBOX_MODE`, `CODEX_HISTORY_PERSISTENCE`, `CODEX_DISABLE_RESPONSE_STORAGE`
- History: `CODEX_WEB_HISTORY_MODE`, `CODEX_WEB_HISTORY_DB_PATH`, `CODEX_WEB_HISTORY_PAGE_LIMIT`, `CODEX_WEB_HISTORY_WORKERS`
- Uploads: `CODEX_WEB_UPLOAD_BASE_DIR`, `CODEX_WEB_MAX_UPLOAD_BYTES`
- Debug/logs: `CODEX_WEB_LOG_CWD_SWITCH`
- `CODEX_CWD` is the base directory for relative cwd resolution, and is used when a new thread does not provide `cwd`.

### Windows-native Codex CLI differences

On native Windows, Codex CLI subcommands/flags may differ from Linux/macOS. If `codex app-server --listen stdio://` does not work on your setup, override the app-server args:

- Via `CODEX_CONFIG` (`codex.appServerArgs`), or
- Via `CODEX_APP_SERVER_ARGS` (JSON array or comma-delimited list), e.g.:

PowerShell:

```powershell
$env:CODEX_APP_SERVER_ARGS="app-server,--listen,stdio://"; npm start
```

cmd.exe:

```bat
set CODEX_APP_SERVER_ARGS=app-server,--listen,stdio:// && npm start
```

### Thread loading

- `CODEX_WEB_OPEN_THREAD_TURNS_LIMIT`: max turns included when opening a thread (default: `2`; set a number to cap the initial payload; set `all`, `unlimited`, or `infinite` to disable the cap, equivalent to `Number.MAX_SAFE_INTEGER` / `9007199254740991`).

## Authentication and Multi-user

This server supports multiple users with per-user workspace isolation.

- Admin initialization:
  - On first install, no admin account is pre-created (the server does not auto-create `admin/pass`).
  - The first visit to the login page enters the setup flow (backed by `POST /api/auth/bootstrap-admin/setup`), where you choose the admin username and password (minimum length: 8).
  - Before setup is completed, the server refuses to bind to a non-loopback host (for example `0.0.0.0`).
  - `pass` is only a legacy-compatibility marker for upgrade scenarios; it is not a usable default password on fresh installs, and setup rejects `pass` as a new password.
- Auth/settings DB: users, assigned workspaces, user-created workspace dirs, and per-user UI preferences are stored in SQLite.
  - Override path with `CODEX_WEB_AUTH_DB_PATH` (default: `~/.codex_cli_web/auth.db`).
- Two workspace concepts (decoupled):
  - `auth workspaces`: permission roots assigned by admin (returned by `/api/auth/me` as `workspaces`).
  - `user-created workspaceDirs`: user-saved concrete cwd list (managed by `/api/workspaces/user-created`).
- Workspace isolation: non-admin users can only operate within workspaces assigned by admin.
  - Enforced on both HTTP endpoints and WebSocket actions.
  - Member access is enforced against admin-assigned `workspaces` only (it does not intersect with `CODEX_ALLOWED_CWD_ROOTS`).

## History (SQLite)

The web server can persist session history to SQLite.

- `CODEX_WEB_HISTORY_MODE`: `off` / `shadow` / `primary` (`shadow` is accepted for compatibility and currently behaves like `primary`)
- `CODEX_WEB_HISTORY_DB_PATH`: SQLite path (default: `~/.codex_cli_web/history.db`; relative paths resolve from repo/workspace root)
- `CODEX_WEB_HISTORY_PAGE_LIMIT`: default page size when listing history messages (default: `2`, counts user/assistant boundaries only; max: `500`)
- `CODEX_WEB_HISTORY_WORKERS`: SQLite worker count (default: `1`; `0` disables workers; max: `16`)

## Uploads

- `CODEX_WEB_UPLOAD_BASE_DIR`: upload base directory (default: `<CODEX_CWD>/.codex-web/uploads`, relative paths resolve from `CODEX_CWD`)
- `CODEX_WEB_MAX_UPLOAD_BYTES`: max bytes for a single file (default: `104857600` = 100MB)

## Development

### Commands

```bash
npm run dev              # run server + web in development mode
npm run build            # build web then server
npm start                # start built server
npm test                 # run server tests (Vitest)
npm run codex:generate   # regenerate Codex protocol TS types (requires codex on PATH)
```

### Project structure

```text
server/  # Node/TypeScript app server, Codex process integration
web/     # React + Vite UI
docs/    # plans and project documents
```

## Contributing

See `CONTRIBUTING.md`.

## Security

See `SECURITY.md`.

## Tips

If this project helps you, tips are appreciated. Thank you for your support!

| Alipay | WeChat Pay |
| --- | --- |
| <img src="docs/images/donate-alipay.jpeg" alt="Alipay QR code" width="240" /> | <img src="docs/images/donate-wechat.jpeg" alt="WeChat Pay QR code" width="240" /> |

## License

This project is licensed under the MIT License. See `LICENSE`.
