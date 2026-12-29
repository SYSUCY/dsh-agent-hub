# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.10.0] - 2026-12-29

上架前收尾版本。

- 新增 `docs/DETAIL.md` / `docs/DETAIL.zh.md` 与 16:9 `docs/preview.svg`，`locale/*.json` 增加 `meta.detail`；插件详情页不再回退到整篇 README。
- 收窄 `engines.dsh` 为已实测的 `^0.4.0-rc.1`（不再声明未经 0.3 实测的版本）。
- 拆分 `host/lossless.js` 与 `host/dispatch-command.js`，补充 `node --test` 回归测试（24 项：路由、额度节奏、任务队列/改派/DAG/取消/会话派发/worktree、lossless JSON、`/dispatch` 解析、插件入口与 Client slot 注册）。
- 新增 `scripts/check.mjs`、`scripts/build-market-index.mjs`、`.github/workflows/ci.yml`，并生成根目录 `index.json`（DSH 插件市场 format 1）。
- 新增 `PRIVACY.md`、`CHANGELOG.md`、`RELEASING.md`，`package.json` 增加 `publishConfig.access=public` 与 `scripts`。
- 修复 `windowMsForWindow` 无法识别 `5-hour` / `7-day` 这类带连字符标签的问题（英文标签的窗口节奏计算不再丢失）。
- README 更新兼容范围、目录结构与发布/隐私说明。

## [0.9.2] - 2026-12-29

- 修复右侧栏「取消任务」总是提示「找不到这个任务」：`cancelTask` 现在同时接受 `{ taskId }` 对象与 taskId 字符串。

## [0.9.1] - 2026-12-29

- 修复 `agent_hub_status` 在 DSH 0.4 报 `value is not lossless JSON`：所有工具输出统一 lossless JSON 归一化；`quota.windows` 改为数组或 `null`。
- `agent_hub_dispatch` 返回与描述提示以 `agent_hub_status` 的 `tasks[].agentName` / `attempts` 确认最终执行者。

## [0.9.0] - 2026-12-29

- 会话视图新增「当前对话派发」状态条（`conversation.input.dock`），显示本会话运行中/排队/最近任务，可直达右侧栏任务页签。
- 任务记录新增来源 `sessionId`，新增 `GET /plugins/agent-hub/session-dispatch` 轻量接口。

## [0.8.0] - 2026-12-29

- 新增宿主斜杠命令 `/dispatch`，支持在 DSH 输入框直接派发任务（不经过模型），支持 `--agent / --write / --cwd / --type / --priority / --no-fallback / --no-queue / --no-worktree / --timeout` 与引号。

## [0.7.1] - 2026-12-29

- 修复 DSH 0.4.0-rc.1 判定不兼容：`engines.dsh` 放宽以包含 `0.4.0-rc.1`（0.10.0 起收窄为 `^0.4.0-rc.1`）。

## [0.7.0] - 2026-12-29

- 借鉴 Orca 完成任务编排：任务/尝试模型、队列与并发（1–4）、`agent_hub_plan` 依赖 DAG、失败自动改派（≤3 次）、可写任务独立 git worktree 与 diff/清理、`agent_hub_followup` 追问续作、可编辑 Agent 调度档案、节奏/重置/类型历史路由升级。
- 内置 Agent 扩到 42 个（对齐 Orca 检测命令表）。

## [0.6.1] - 2026-12-29

- 包名/插件 id 改为 `@sysucy/agent-hub`；README 增加界面预览图。

## [0.6.0] - 2026-12-17

- 借鉴 CC Switch 增加额度节奏、时间基准线、重置倒计时、额度采样趋势与预计耗尽、低额度提醒。
- 新增本地用量统计（`host/usage-stats.js`）与「用量」页签/`agent_hub_usage` 工具；内置 Agent 扩到 22 个。

## [0.5.0] - 2026-12-17

- 新增 WorkBuddy / Qoder / 智谱 Coding Plan / Kimi 官方只读额度探测。

## [0.4.0] - 2026-12-17

- 借鉴 CC Switch 增加配置目录探测、Claude Code 官方只读额度、Gemini/Kimi/Copilot/OpenCode 识别（14 个内置 Agent）。

## [0.3.0] - 2026-12-17

- 新增豆包每日签到福利；福利与自定义 Agent 可编辑/新增/恢复默认；自定义 Agent 支持桌面应用类型。

## [0.2.0] - 2026-12-17

- 自动发现多 Agent（10 个内置 + 桌面快捷方式）、首次勾选常用 Agent、自定义 CLI、每日福利目录与一键打开官方领取入口。

## [0.1.0] - 2026-12-17

- 初始版本：右侧栏多 Agent 调度台、额度手动校准、任务派发与基础工具。
