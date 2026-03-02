# Contributing to codex-cli-web / 贡献指南

Thank you for helping improve `codex-cli-web`.
欢迎参与 `codex-cli-web` 的开源共建。

## English

### 1. Before You Start

- Check existing issues and PRs to avoid duplicate work.
- For substantial changes, open an issue first to discuss scope.
- Keep changes focused and small when possible.

### 2. Local Setup

```bash
git clone <your-fork-or-repo-url>
cd codex-cli-web
npm install
npm run dev
```

Requirements:
- Node.js 18+
- `codex` CLI on `PATH`

### 3. Development Workflow

```bash
npm run dev
npm test
npm run build
```

- `npm test` currently runs server-side Vitest tests.
- If you change server behavior, add/update tests in `server/test/`.

### 4. Code Style

- TypeScript strict mode is enabled.
- Follow existing style: 2-space indentation, double quotes, semicolons, trailing commas.
- Do not edit generated build output in `server/dist/` or `web/dist/`.

### 5. Commit and PR

- Use clear, imperative commit messages (Conventional Commits are welcome).
- Keep each PR focused on one logical change.
- In your PR description, include:
  - What changed and why
  - How to reproduce / verify
  - Screenshots or GIFs for UI updates

### 6. Documentation and Bilingual Content

- User-facing docs should keep `README.md` and `README.zh-CN.md` in sync.
- If you add new config keys or commands, update `README.md` accordingly.

## 中文

### 1. 开始前

- 先搜索现有 Issue / PR，避免重复实现。
- 改动较大时，建议先提 Issue 对齐范围。
- 尽量保持提交聚焦、单一目标。

### 2. 本地环境

```bash
git clone <你的 fork 或仓库地址>
cd codex-cli-web
npm install
npm run dev
```

环境要求：
- Node.js 18+
- `codex` CLI 已在 `PATH`

### 3. 开发流程

```bash
npm run dev
npm test
npm run build
```

- `npm test` 当前主要执行 server 侧 Vitest。
- 若修改服务端行为，请同步补充或更新 `server/test/` 中测试。

### 4. 代码风格

- TypeScript 开启 strict 模式。
- 保持现有风格：2 空格缩进、双引号、分号、尾随逗号。
- 不要手改构建产物目录：`server/dist/`、`web/dist/`。

### 5. 提交与 PR

- 提交信息请清晰、使用祈使句（欢迎 Conventional Commits）。
- 每个 PR 尽量只解决一个逻辑问题。
- PR 描述建议包含：
  - 改了什么、为什么改
  - 如何复现与验证
  - UI 改动附截图或 GIF

### 6. 文档与双语一致性

- 面向用户的文档应保持 `README.md` 与 `README.zh-CN.md` 同步。
- 新增配置项或命令时，请同步更新 `README.md`。
