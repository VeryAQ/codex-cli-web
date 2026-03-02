# Security Policy / 安全策略

## English

### Supported Versions

- The `main` branch is actively maintained.
- Security fixes are typically released on the latest code first.

### Reporting a Vulnerability

Please do **not** disclose security issues in public issues.

Preferred private channels:

1. GitHub Security Advisory (if enabled in this repository)
2. Private maintainer contact channel configured by repository owners

Include the following details in your report:

- Affected component (`server/`, `web/`, auth, workspace isolation, etc.)
- Reproduction steps or PoC
- Impact assessment (data exposure, privilege escalation, RCE, etc.)
- Suggested mitigation if available

### Response Expectations

- Initial triage target: within 3 business days
- Status update target: within 7 business days
- Fix timeline depends on severity and required validation

## 中文

### 支持版本

- `main` 分支为当前主要维护分支。
- 安全修复通常优先在最新代码上发布。

### 漏洞报告方式

请 **不要** 在公开 Issue 中直接披露安全漏洞细节。

建议使用私密渠道：

1. GitHub Security Advisory（若仓库已启用）
2. 仓库维护者配置的私下联系方式

提交漏洞时建议提供：

- 受影响模块（`server/`、`web/`、认证、工作区隔离等）
- 复现步骤或 PoC
- 影响评估（数据泄露、提权、远程执行等）
- 可选的缓解建议

### 响应时效（目标）

- 首次分级与确认：3 个工作日内
- 阶段性进展反馈：7 个工作日内
- 修复发布时间取决于漏洞严重级别与验证复杂度
