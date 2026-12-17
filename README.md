# Agent Hub · 多 Agent 调度台

一个带 **右侧边栏入口** 的 DSH 插件：把本机多个 Agent 的额度、空闲/运行状态、任务进度和每日福利放在一个工作台里，让 DSH 推荐合适的接单者，也允许你随时手动改选。

## 入口

- 会话右上角工具区新增一个 **Agent Hub** 图标按钮，点一下打开右侧边栏。
- 右侧边栏默认「开始」页新增 **Agent Hub** 卡片，可从那里进入。
- 面板内分四个页签：**总览 / 任务 / 福利 / 设置**。

## 能做什么

### 总览：额度与在做什么

每个 Agent 一张卡，显示：

- 桌面端 / CLI 是否安装、是否可派发；
- 能力标签与当前状态（运行中、空闲可用、待连接 CLI）；
- 额度：手动校准的「剩余 / 总额 / 单位」，或 Codex 官方只读接口返回的额度窗口；
- 正在执行的任务标题、用时、上次任务；点击「派给它」可把该 Agent 设为手选接单者。

额度来源两种，界面都会标明：

1. **手动校准**（所有 Agent）：填剩余、总额、单位、重置时间和备注。手动额度是快照，任务不会自动扣减，也不会编造余额。
2. **Codex 官方只读**：通过本机 Codex CLI 的 `app-server` 协议调用 `account/rateLimits/read`。需要 Codex CLI 已登录；未登录时界面会显示原因并回退到「额度未校准」。不会启动 Codex 任务、不会动凭据。

没有抓取 WorkBuddy、Trae、Qoder 客户端的私有接口；它们的额度可手动校准。

### 任务：DSH 推荐或你自己选

- 填任务说明，选任务类型（自动 / 编程 / 办公 / 调研 / 写作 / 通用）和策略（均衡 / 质量优先 / 省额度优先）。
- 「帮我选」给出前 3 名、策略权重与每项的四因子得分构成；最推荐是自动派发的默认选择，也可以点「改用这位」或在「交给谁」下拉里指定其他 Agent。
- 评分是确定性的四因子加权：**能力匹配、已知额度比例、当前负载、历史成功率**。未知额度按中性值处理，不会假装余额很充足。被停用、未连接 CLI、额度耗尽或正在执行的 Agent 不会成为自动推荐。
- 「派发任务」由 DSH 或你选中的 Agent 在本机以无头 CLI 执行，默认只读；勾选「允许修改下方工作目录中的文件」后才用可写参数，界面会直接显示实际可写路径。
- 任务卡片实时显示状态、最近活动、摘要、退出码、上报的 Token / 费用；可展开执行记录。运行中可取消。
- 每 2 秒左右自动刷新（空闲时降频，页面隐藏时暂停）。

### 福利：WorkBuddy 每日签到

- 福利页显示 WorkBuddy「每日签到积分」的今日本地状态。
- **打开 WorkBuddy 去签到** 会启动本机官方桌面端；给出「头像 → 签到领积分 → 今日签到」的官方步骤。
- 完成后点 **我已领取**，插件按本机自然日保存标记；可撤销。
- **不自动代签。** WorkBuddy 官方活动规则禁止以脚本、插件、模拟器、接口调用等方式刷取签到奖励，因此本插件不调用非公开签到接口，也不假装知道官方签到状态。这是产品取舍，不是漏做功能。

### 设置：连接本机 CLI

支持的内置适配器与默认无头方式：

| Agent | 默认方式 | 说明 |
| --- | --- | --- |
| Codex | `codex exec --json --skip-git-repo-check -C <cwd> --sandbox read-only|workspace-write -` | 自动发现 Codex 桌面端附带 CLI；提示词经 stdin |
| Claude Code | `claude -p --output-format stream-json --verbose --permission-mode plan|acceptEdits` | 从 PATH 自动发现 |
| WorkBuddy | `codebuddy -p --output-format stream-json` | 需安装并登录 WorkBuddy Code CLI（`@tencent-ai/codebuddy-code`） |
| Qoder | `qodercli -p --output-format stream-json` | 需安装并登录 Qoder CLI |
| Trae CN | 使用你在设置中填写的参数 | 未内置未经验证的 Trae CLI 参数；找到 CLI 后请在设置中填入完整启动参数，提示词经 stdin 传入 |

设置页可为任意 Agent 指定：

- 可执行文件绝对路径（留空自动探测 PATH；Windows 上还会查 Codex 包的安装位置与常见应用目录）；
- 额外参数（每行一个，直接作为 argv 传给子进程，不经过 shell）；
- 是否启用调度。

插件不保存密码或 API Key，只沿用各 CLI 自己的登录态。

## 安全与限制

- 外部 Agent 运行在 **DSH 自己的沙箱之外**。可写模式会按其 CLI 的权限参数运行；DSH 不会拦截外部 Agent 的文件或命令操作。请只把任务交给你信任的 Agent。
- 每个 Agent 同一时刻只运行 1 个插件派发任务；不同 Agent 可并行。只读/可写参数只是传给 CLI 的指令，真正限制由该 CLI 执行。
- 单个任务 15 分钟超时（`AGENT_HUB_TASK_TIMEOUT_MS` 可覆盖），超时会终止子进程。取消同样会终止。
- 重载插件或退出 DSH 会终止由插件启动的进程；未完成任务标记为失败/已取消。不自动重试、不自动提交 Git。
- 最多保留 80 条任务记录（每条摘要上限 8000 字符）；不会读你已有的 Codex / WorkBuddy 会话内容，也不会 attach 到它们已经打开的会话。
- 本轮插件派发进度来自子进程的 stdout/stderr / 流式 JSON。它不是对桌面端已有任务的原生监控器。

## Agent 工具

DSH 对当前会话可直接调用：

- `agent_hub_status`：连接、额度、最近任务与福利（只读）。参数 `includeTasks`、`includeLogs`。
- `agent_hub_route`：只给建议、不执行；返回完整评分与理由。
- `agent_hub_dispatch`：派发任务。`agentId` 省略则用推荐；默认只读，`mode: "workspace-write"` 才可写。
- `agent_hub_cancel`：取消仍在运行的插件任务。
- `agent_hub_set_quota`：仅在用户给出真实数字时保存手动额度校准。
- `agent_hub_benefits`：查看福利；`action: "open"` 会打开对应桌面应用，不会代签。

「我已领取」、改额度等用户确认操作只在右侧栏 UI 中开放；工具不会替用户确认领取，也不能绕过额度硬阻断。

## 本机数据

状态文件默认在 `$DSH_HOME/agent-hub/state.json`（当前 profile 是 `C:\Users\17911\.dsh\agent-hub\state.json`），只包含：

- 每个 Agent 的可执行文件 / 参数 / 启停设置；
- 手动校准的额度；
- 最近任务摘要、日志尾部与用量；
- 福利的本地领取标记。

没有 token、密码或 API Key。插件卸载或停用后这些数据仍在该文件；可手动删除。

## 安装位置与开发验证

- 包名：`@local/agent-hub`
- 目录：本目录，含 `index.js`（Host 入口）、`host/`（服务、路由、探测、适配器）、`client.js`（Web 模块）。
- 本地安装：DSH 插件管理里选择本地目录，或由 `plugin_manager` 的 `install_bundle` 指向本目录。
- 本机验证覆盖：Host 语法与模块导入；真实本机探测（Codex CLI、Claude Code CLI、WorkBuddy/Trae/Qoder 桌面端）；Codex 官方额度只读协议（未登录时返回明确原因）；带模拟 CLI 的完整派发 / 流式 JSON / 用量 / 超额校验 / 手动额度 / 持久化测试；安装后的右侧栏真实 UI。*实际外部 CLI 执行取决于对应账号已登录，界面对失败会显示原因。*

## 测试重点（本机）

- 当前 Codex 官方额度接口在未登录状态返回 `not_authenticated`，**不会显示任何虚假数字**；登录 Codex CLI 后自动出现窗口百分比。
- 当前 WorkBuddy / Trae / Qoder 桌面端已安装但未检测到对应无头 CLI；卡片显示「待连接 CLI」，可打开桌面端或手动校准额度，不会误报可自动派发。

### 实际验证记录（2026-12-17，本机）

- 通过右侧边栏和 `agent_hub_dispatch` 向**真实 Claude Code CLI** 派发只读自检任务，两次均成功返回 `AGENT_HUB_OK` / `AGENT_HUB_UI_OK`，界面与工具均读到完成状态、摘要、Token 用量与费用。
- 右侧边栏内实际验证：`帮我选` 推荐与手动选人、派发任务、任务卡进度、额度校准保存/清除、福利本地标记/撤销、设置保存并恢复自动检测、`Ctrl+,` 设置页切换深色/跟随系统后的明暗主题渲染。
- 自动化脚本覆盖：流式 JSON 解析、任务成功/失败/取消、额度过期不参与推荐、路径越界校验（剩余 > 总额被拒）、持久化、`Where` 代替桌面端的安全启动探测。
