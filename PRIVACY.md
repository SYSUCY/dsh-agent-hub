# 隐私与数据说明

Agent Hub 是本地优先的 DSH 插件：不提供遥测、不上传插件状态，也不保存任何模型 API Key、OAuth token 或登录 cookie。下面列出它读取、发送和写入的全部数据范围，便于你在安装前了解。

## 本机写入

| 位置 | 内容 |
| --- | --- |
| `<DSH_HOME>/agent-hub/state.json`（默认 `~/.dsh/agent-hub/state.json`） | 勾选的 Agent、手动额度、Agent 调度档案、每日福利标记、任务记录与事件、任务产生的隔离 worktree 路径、额度采样历史 |
| `<DSH_HOME>/agent-hub/worktrees/<repo>-<taskId>/` | 可写任务默认使用的隔离 git worktree（分支 `agent-hub/<taskId>`）；任务卡和 `agent_hub_worktree` 可查看 diff 或清理（分支保留） |

卸载插件不会自动删除上述文件；需要时可在 DSH 停止后手动删除 `<DSH_HOME>/agent-hub`。

## 本机只读

- 已安装 Agent 的探测：Windows 注册表卸载项、AppX 包、桌面与开始菜单快捷方式、PATH、常见安装目录和配置目录（如 `~/.claude`、`~/.codex`、`~/.workbuddy`、`~/.qoder`、`~/.zcode` 等）。
- 额度探测：
  - Claude Code：`~/.claude/.credentials.json` 中的 OAuth token 或 `CLAUDE_CODE_OAUTH_TOKEN` 环境变量，仅用于本次只读查询；
  - WorkBuddy：`~/.workbuddy/wbipc/endpoint.json` 的本地 IPC 端点与临时 ticket（只参与本机 HMAC 握手，不写入日志、不返回前端）；企业账号会读取 `workbuddy-desktop.info` 中的账号类型标记；
  - Qoder：未设置 `QODER_ACCESS_TOKEN` 时读取 `%APPDATA%/com.qoder.app.stable/logs/*/main.log` 中最近一次「用量响应摘要」；
  - 其他 Agent：各自 CLI 的本地登录态（如 Codex `app-server`、`ZHIPUAI_API_KEY` / `KIMI_API_KEY` 环境变量）。
- 本地用量统计（仅当打开「用量」页签或调用 `agent_hub_usage` 时扫描）：Claude Code `~/.claude/projects`、Codex `~/.codex/sessions`、WorkBuddy `~/.workbuddy/projects`、Qoder `~/.qoder/projects`、DSH `~/.dsh/sessions` 下的会话日志，只提取 token 用量、请求数、积分/credits 等计数字段。
- 外部 Agent 调度：通过本机已有的无头 CLI 启动子进程（stdin 传提示词），任务结束读取工作目录的 `git status` / `git diff --stat` 生成改动清单。

## 网络请求

所有额度与用量请求都是只读的，且只访问对应厂商的官方接口；不抓取任何客户端私有签到接口，不做代理，不修改第三方 CLI 配置或登录态：

| 目标 | 用途 |
| --- | --- |
| `api.anthropic.com/api/oauth/usage` | Claude Code 官方 usage（需本机已登录 OAuth，且供应商为 Anthropic 官方） |
| WorkBuddy 本地 IPC 转发的官方 billing summary 接口 | WorkBuddy 积分余额（需桌面端运行并登录） |
| `openapi.qoder.sh/sash/api/v2/me/usage` | Qoder 用量（需设置 `QODER_ACCESS_TOKEN`；否则只读本地日志缓存） |
| `open.bigmodel.cn/api/monitor/usage/quota/limit` | 智谱 / ZCode Coding Plan 额度（需设置 `ZHIPUAI_API_KEY` 等） |
| `api.kimi.com/coding/v1/usages` | Kimi Coding Plan 额度（需设置 `KIMI_API_KEY`） |
| LLM 服务商接口 | 由外部 Agent CLI（Codex、Claude Code 等）按各自配置自行发起，不经过本插件 |

凭据、token、ticket 只在单次进程内存中使用，不落盘、不写入任务日志、不出现在工具结果或前端快照中；插件没有自己的额外网络请求。

## 不会做的事

- 不会自动点击或代刷每日签到，不会调用非公开签到接口；福利页只负责打开官方客户端与本地记录。
- 不会修改 CC Switch 或任何第三方客户端的供应商配置、凭据文件。
- 不会把文件内容、会话日志内容或额度快照上传到任何服务器。
- 外部 Agent 运行在 DSH 沙箱之外，它按自己的权限与配置执行任务；请只派发给你信任的 Agent。
