# Agent Hub · 多 Agent 调度台

一个带 **右侧边栏入口** 的 DSH（DeepSeek Harness）插件：自动发现本机已安装的 AI Agent，让你勾选常用的那几款，在一个工作台里看额度、状态、每日免费福利和任务进度；DSH 可以结合能力、已知额度、负载与历史成功率推荐接单者，也可以由你手动指定后以无头 CLI 派发。

> 状态：v0.10.0（MIT）。仓库：<https://github.com/SYSUCY/dsh-agent-hub>。欢迎提 Issue / PR。实际能力以各 Agent 客户端与官方活动页面为准。

<p align="center">
  <img src="docs/preview-overview.png" width="360" alt="总览：额度节奏、提醒与趋势" />
  <img src="docs/preview-usage.png" width="360" alt="用量：基于本机会话日志的 Token 与积分统计" />
</p>

> 上图由插件真实组件按示例快照渲染（含示例额度窗口），用于展示界面布局与主要信息。

## 功能总览

- **自动发现本机 Agent**：读取注册表卸载项、AppX 包、桌面/开始菜单快捷方式、PATH 与常见安装目录，识别内置目录中的 Agent，并把其他带 AI 关键词的桌面快捷方式列为「桌面发现」候选。
- **用户勾选常用 Agent**：首次打开有引导，勾选后只展示/推荐/派发这些 Agent；取消勾选即从总览、任务推荐和福利中移除；之后新装的 Agent 会带「新发现」标记出现，可随时增删。
- **未检测到也能手动加**：支持添加自定义 CLI（无头可派发）或自定义桌面应用（仅打开/福利/手动额度），可随时删除。
- **每日免费福利**：内置 WorkBuddy、Trae CN、Qoder、ZCode、**豆包** 的每日免费额度/签到福利；福利页逐个展示奖励说明、步骤与官方链接，支持**一键打开全部待领取入口**和本地「我已领取」标记。
- **福利可配置可修改**：任何内置福利都能在页面里直接编辑标题/奖励/步骤/链接并一键恢复默认；没有内置福利的已勾选 Agent 也能手工添加每日福利，可删除。
- **额度节奏与重置倒计时**：借鉴 CC Switch 的额度节奏（pace）设计，每个额度窗口都有一条「时间基准线」，并把消耗速度标成 宽裕 / 正常 / 偏快 / 极快；重置时间实时倒计时（每 30 秒刷新）。
- **额度变化趋势与预估耗尽**：每次自动探测会在本机记一条额度采样（最多 96 条、最多 7 天），据此显示「近 1 小时消耗 X，按此速度约 N 小时后用尽」；遇到额度重置会自动以重置后的值为基准。
- **额度提醒**：已勾选 Agent 额度 ≤ 15% 或已耗尽时，总览页顶部出现提醒条，页头摘要与 `agent_hub_status` 也会带 alerts，避免派发到没额度的 Agent。
- **本地用量统计**：新增「用量」页签，只读聚合本机各 Agent 自己写入的会话日志（Claude Code / Codex / WorkBuddy / Qoder / DeepSeek Harness），展示今日与近 7 天 Token（输入/输出/缓存读）、请求次数，以及 WorkBuddy 积分、Qoder credits 消耗；另有 `agent_hub_usage` 工具。
- **任务路由与派发（借鉴 Orca 的任务编排模型）**：四因子确定性评分（能力匹配、额度含消耗节奏与重置时间、连续负载、按任务类型细分的成功率），未知额度按中性值处理；支持只读/可写模式、每任务超时与取消。每个 Agent 有可编辑的**调度档案**（模型备注、并发数 1–4、能力分、常驻说明自动注入任务）。
- **像 Orca 一样编排**：任务先入队再调度——Agent 忙碌自动排队、支持 `dependsOn` 前置依赖的 **DAG 计划**（`agent_hub_plan`，最多 12 个任务，失败前置会把下游标记为 blocked）、失败/超时自动改派给备选 Agent（最多 3 次尝试，记录每次尝试）、可写任务默认在**独立 git worktree 分支**中执行并可查看改动/清理、任务结束可「继续追问」同一 Agent（注入上一轮结论摘要，沿用工作区）。
- **42 个内置 Agent**：除上述外还检测 Aider、Goose、Amp、Kilo、Kiro、Crush、Auggie、Cline、Continue、Droid、Devin、Reasonix、Command Code、Codebuff、Freebuff、Autohand、Mistral Vibe、MiMo Code、Rovo Dev、DeepSeek Harness 等 CLI（命令名对齐 Orca 的检测清单）。
- **会话视图里的派发状态条**：在当前对话输入框上方显示「当前对话派发」卡片——本会话派发的运行中 / 排队中 / 最近完成任务、接单 Agent、只读或可写、用时与最后活动、排队原因、失败原因或结果摘要；点「打开任务页」直达右侧栏 Agent Hub 的「任务」页签。没有本会话派发时不占位置；任务按来源会话隔离记录（旧任务没有来源会话，只在右侧栏显示）。
- **在对话框直接派发**：在 DSH 输入框键入 `/dispatch <任务描述>` 直接派发任务（不经过 DSH 模型、立即返回任务号与接单 Agent）；也可以直接用自然语言让 DSH 调 `agent_hub_dispatch` 工具。
- **DSH 对话工具**：`agent_hub_status`、`agent_hub_usage`、`agent_hub_route`、`agent_hub_dispatch`、`agent_hub_plan`、`agent_hub_followup`、`agent_hub_retry`、`agent_hub_worktree`、`agent_hub_cancel`、`agent_hub_set_quota`、`agent_hub_save_agent_profile`、`agent_hub_benefits`、`agent_hub_select_agents`。

## 入口

- 会话右上角工具区 **Agent Hub** 图标按钮，点一下打开右侧边栏。
- 右侧边栏「开始」页的 **Agent Hub** 卡片。
- 面板页签：**总览 / 任务 / Agent 管理 / 用量 / 福利 / 设置**。

## Agent 发现与勾选

### 内置目录（42 个）

| Agent | 桌面端探测 | 无头派发 | 每日福利 |
| --- | --- | --- | --- |
| WorkBuddy | 是 | 需装 `codebuddy` CLI | 每日签到积分（以客户端为准） |
| Trae CN | 是 | 需自备 CLI 与启动参数 | 每日签到领积分（以客户端为准） |
| Qoder | 是 | 需装 `qodercli` CLI | 每日领取 100 Credits（以官方资格为准） |
| ZCode（智谱） | 是 | 本版仅打开应用 | 每日免费 GLM-5.3-Flash Tokens（19:00 后可领） |
| Codex | AppX + CLI | `codex exec` | — |
| Claude Code | CLI | `claude -p` | — |
| Gemini CLI | CLI + 配置目录 | 待适配（已识别 CLI） | — |
| Kimi CLI | CLI + 配置目录 | 待适配（已识别 CLI） | — |
| GitHub Copilot CLI | CLI + 配置目录 | 待适配（已识别 CLI） | — |
| OpenCode | CLI + 配置目录 | 待适配（已识别 CLI） | — |
| Cursor | 是 | 本版仅打开应用 | — |
| QClaw | 是 | 本版仅打开应用 | — |
| Qworks | 是 | 本版仅打开应用 | — |
| 豆包 | 是 | 仅桌面端，不支持自动派发 | 每日签到领额度（200/天，周一翻倍，30 天最高约 8800） |
| Grok Build CLI | 配置目录 | 待适配（已识别 CLI） | — |
| Pi | 配置目录 | 待适配（已识别 CLI） | — |
| OpenClaw | 配置目录 | 待适配（已识别 CLI） | — |
| Qwen Code | 配置目录 | 待适配（已识别 CLI） | — |
| MiniMax Code | 配置目录 | 待适配（已识别 CLI） | — |
| Antigravity | 配置目录 | 待适配（已识别 CLI） | — |
| Hermes Agent | 配置目录 | 待适配（已识别 CLI） | — |
| Oh My Pi | 配置目录 | 待适配（已识别 CLI） | — |

- **桌面端 ≠ 可派发**：只有内置了无头 CLI 适配器的 Agent（Codex、Claude Code、WorkBuddy、Qoder、自定义 CLI）才会进入自动推荐；其余显示「仅桌面端」或「待连接 CLI」，仍可在「Agent 管理」里勾选、打开应用和手动校准额度。
- **桌面发现**：不在目录里的 AI 桌面快捷方式会以 `extra-xxxx` 形式出现，仅支持打开应用；若它有 CLI，请用「添加自定义 CLI Agent」接入。
- **Orca 同款检测命令别名**：`traecli`（Trae）、`cursor-agent`（Cursor）、`qodercli/qoderclicn/qodercn`、`agy`（Antigravity）、`mcode`（MiniMax）、`kimi-code`、`opencode2`、`dsh-tui/dst`（DeepSeek Harness）等均已纳入探测；42 个内置条目中 5 个有内置无头适配器（Codex、Claude Code、WorkBuddy CLI、Qoder CLI，以及需自填启动参数的 Trae），其余为「待适配 CLI」，可在「Agent 管理」勾选并打开应用，或用自定义 CLI 接入派发。
- **配置目录痕迹**：即使 CLI 不在 PATH，只要本机存在对应配置目录（如 `~/.claude`、`~/.codex`、`~/.gemini`、`~/.qoder`、`~/.zcode`、`~/.workbuddy`、`~/.codebuddy`、`~/.cursor`、`~/.copilot`、`~/.kimi`、`~/.opencode`、`~/.trae`、`~/.grok`、`~/.pi`、`~/.openclaw`、`~/.qwen`、`~/.minimax`、`~/.hermes`、`~/.omp` 等）也会被识别为已安装候选，再由你决定是否勾选。
- 探测失败或没有发现某 Agent 时，可点「重新扫描」；插件也会每 45 秒重新探测。

### 数据与选择

- 勾选保存在本机 `$DSH_HOME/agent-hub/state.json`（默认 `~/.dsh/agent-hub/state.json`），只包含偏好、手动额度、任务摘要、福利本地标记和自定义 Agent 配置，**不保存密码、token 或 API Key**。
- 默认（尚未勾选时）把已检测到的已安装 Agent 全部视为启用，方便开箱即用；保存一次勾选后按你的集合过滤。

## 每日免费福利：怎么“一键领取”

福利页与工具统一说明：

1. **不会自动点击/代签**。WorkBuddy、Trae 等活动规则限制脚本、插件、接口自动刷取，且没有公开签到接口；插件不调用私有接口、不模拟点击、不伪造已领取状态。
2. **一键 = 一次打开所有官方入口**。`一键打开全部待领取入口` 会启动所有今日未标记领取、且已检测到桌面端的福利应用（WorkBuddy / Trae CN / Qoder / ZCode / 豆包），并在卡片上给对应步骤与官方链接；打开记录 `openedAt` 也会保存。
3. **领取后点「我已领取」** 只记录本地确认（按自然日），可撤销；不代表插件读取了官方账户余额。

福利规则可能随官方活动调整；插件内数字与入口来自公开资料，**以各客户端当日页面为准**。因此福利不是写死的：
- 每张福利卡展开「编辑这个福利」，可修改标题、奖励说明、官方链接与领取步骤，保存后即时生效；点「恢复默认」回到内置版本。
- 顶部「添加自定义每日福利」可给任何已勾选、尚无福利的 Agent 手工登记一条（例如某桌面 Agent 的签到活动），之后与内置福利一样支持一键打开入口、本地标记和删除。
- 自定义内容保存在 `state.json` 的 `benefitConfig` 中，只影响本机。

## 任务编排（借鉴 Orca）

- **任务 / 尝试（Attempt）模型**：任务是一个可排队的记录，每次实际执行追加一条 attempt（Agent、起止时间、状态、错误）；失败后任务回到队列等待改派或重试，历史保留在任务卡里。
- **队列与并发**：每个 Agent 的并发数来自调度档案（默认 1，可设 1–4）。超过并发时任务保持 `queued` 并标注 `agent-busy`；Agent 完成后自动启动下一个队首任务。取消排队中的任务不会影响正在运行的任务。
- **依赖 DAG**：`agent_hub_plan` 创建带 `dependsOn` 的任务组；前置全部成功后才启动，任一前置失败/取消/阻塞则下游变为 `blocked` 并写明原因。
- **失败自动改派**：失败或超时且未到 `maxAttempts`（默认 3）时，按创建时的备选顺序（路由排名的后续可执行 Agent）逐个改派；备选不足时按当前可用情况重新路由。可在派发时用 `fallback=false` 关闭。每次改派都会写入事件流与尝试记录。
- **隔离 git worktree**：`isolate=auto`（默认）时，可写任务会在 `<DSH_HOME>/agent-hub/worktrees/<repo>-<taskId>` 创建分支 `agent-hub/<taskId>` 的 worktree 再执行，基础仓库不被直接改动；只读任务原地执行。只读任务结束后会对比运行前后的 `git status`，同样报告改动文件。任务结果包含改动/新增文件清单、`git status` 与 `diff --stat`；任务卡可查看工作区 diff、清理工作区（有未提交改动需强制，分支保留）。
- **继续追问（Follow-up）**：对已结束的任务点「继续追问」或调用 `agent_hub_followup`，会沿用同一个 Agent 与工作区，并把上一轮结论摘要注入提示词；所有适配器均可用，不依赖 CLI 的 resume 能力。
- **常驻调度说明**：类似 Orca Bot 的 `SOUL.md`/`MEMORY.md`，每个 Agent 可写一段常驻说明，派发时作为上下文注入提示词开头；模型备注仅用于展示与推荐理由，不会改变 CLI 参数。

> 说明：Orca 还提供交互式终端注入、worktree 实时状态评论、决策门（ask/reply）和跨机调度；本插件运行在 DSH 内部，没有终端面板与远程主机概念，因此只借鉴了与其场景匹配的任务/尝试/队列/DAG/改派/worktree/追问模型。

## 任务路由与派发

- 填任务说明，选任务类型（自动/编程/办公/调研/写作/通用）与策略（均衡/质量优先/省额度优先）。
- 「帮我选」给出前 3 名、权重与分项得分；未手动指定时自动派发采用最推荐且可执行的 Agent。
- 路由细节：额度因子会把消耗节奏（偏快 −0.15、极快 −0.35、宽裕 +0.05）与 2 小时内即将重置纳入计算；负载按 running / maxConcurrent 连续计分；历史成功率会与该任务类型的历史按 40/60 加权；`agent_hub_route` 默认只返回前 5 名摘要和备选顺序（`verbose=true` 返回完整列表）。
- 权重：
  - 均衡：能力 0.50 / 额度 0.20 / 负载 0.15 / 历史 0.15
  - 质量优先：0.65 / 0.08 / 0.12 / 0.15
  - 省额度优先：0.30 / 0.40 / 0.15 / 0.15
- 默认只读模式；勾选「允许修改工作目录中的文件」才用可写参数。外部 Agent 运行在 DSH 沙箱之外，权限最终由各自 CLI 控制。
- 单任务默认 15 分钟超时（`AGENT_HUB_TASK_TIMEOUT_MS` 可覆盖）；同一 Agent 同时只跑 1 个插件任务；插件重载或退出会终止其启动的子进程。

## 额度

优先级：手动校准 > 自动只读探测。所有自动探测都只读、失败时明确显示原因并回退「额度未校准」，不会编造数字。

| Agent | 自动额度来源 | 说明 |
| --- | --- | --- |
| Codex | 官方 `app-server` 的 `account/rateLimits/read` | 需 Codex CLI 已登录；显示窗口百分比与重置时间 |
| Claude Code | 官方 `api.anthropic.com/api/oauth/usage` | 读取 `~/.claude/.credentials.json` 或 `CLAUDE_CODE_OAUTH_TOKEN`；显示 5 小时 / 7 天（含 Opus / Sonnet）窗口；凭据不落盘、不打印、不刷新 |
| WorkBuddy | 通过 WorkBuddy 桌面端本地 WBIPC 通道的 `http.fetch`，调用官方 `/billing/meter/get-user-resource-summary`（企业号走 `/v2/billing/meter/get-enterprise-user-usage`） | 需 WorkBuddy 桌面端正在运行并已登录；复用其当前登录身份，HMAC 握手后只读查询，不读取加密 token、不调用签到/写接口；显示套餐名、剩余 / 总计积分与百分比 |
| Qoder | 官方 `GET https://openapi.qoder.sh/sash/api/v2/me/usage` | 设置环境变量 `QODER_ACCESS_TOKEN`（可选 `QODER_OPENAPI_BASE`）时实时查询；未设置时读取 Qoder 桌面端最近一次用量响应缓存（`main.log`，会标注来源与时间，可能滞后） |
| ZCode / 智谱 Coding Plan | 官方 `https://open.bigmodel.cn/api/monitor/usage/quota/limit` | 设置 `ZHIPUAI_API_KEY`（或 `ZHIPU_API_KEY` / `BIGMODEL_API_KEY` / `Z_AI_API_KEY`）时查询 5 小时 / 每周窗口；ZCode 桌面端凭据为系统加密，本插件不读取，无 Key 时可手动校准 |
| Kimi CLI | 官方 `https://api.kimi.com/coding/v1/usages` | 设置 `KIMI_API_KEY`（或 `KIMI_CODE_API_KEY`）时查询 Coding Plan 窗口 |
| 其他 | 手动校准 | Trae / 豆包 / Cursor / QClaw / Qworks 等暂无公开额度接口或未接入，手动填写 |

- **手动校准**（所有 Agent）：填剩余、总额、单位、重置时间与备注；是快照，不随任务自动扣减，过期后不参与推荐；会覆盖自动探测结果。
- **只读与隐私**：自动探测只读；凭据/令牌/本地握手 ticket 仅存在于单次进程内存中，不落盘、不写日志、不随快照返回。
- **额度节奏（pace）**：对 5 小时 / 7 天 / 每日 / 每月窗口，用「已用百分比」对比「窗口已过时间百分比」，偏差 ±2 个点内为「正常」，慢 3 个点以上「宽裕」，快 3–19 个点「偏快」，快 20 个点以上「极快」；进度条上的竖线就是时间基准线。余额型额度（WorkBuddy）在已知周期结束时按 30 天周期估算节奏。
- **额度趋势**：自动探测成功后在本机记录采样（值变化且间隔 ≥ 1 分钟，或隔 6 小时），界面显示近期消耗速度与预计耗尽时间；采样只存在 `state.json`，不上传。
- 不抓取 WorkBuddy / Trae / Qoder / ZCode / 豆包 等客户端的私有签到或写接口。

## 本地用量统计（借鉴 CC Switch 的会话用量解析）

「用量」页签与 `agent_hub_usage` 工具读取各 Agent 自己写入本机的会话日志，只读聚合、不联网：

| 来源 | 读取位置 | 统计内容 |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/**/*.jsonl`（或 `CLAUDE_CONFIG_DIR`） | 输入 / 输出 / 缓存读 / 缓存写 Token、请求数 |
| Codex | `~/.codex/sessions/**/*.jsonl`（或 `CODEX_HOME`） | 每个会话取最终累计 Token（输入扣除缓存命中） |
| WorkBuddy | `~/.workbuddy/projects/**/*.jsonl` | Token、请求数，以及日志里的 `credit`（积分消耗） |
| Qoder | `~/.qoder/projects/**/*.jsonl` | Token、请求数，以及日志里的 `credits` |
| DeepSeek Harness | `~/.dsh/sessions/*/*/session.v4.jsonl(.zstd)`（或 `DSH_HOME`） | 输入 / 输出 / 缓存读 Token、请求数 |

- 只统计**今天**与**最近 7 个自然日**（含今天）；扫描只读取最近改动过的文件（超过 48MB 的单文件会跳过并在扫描记录里标注），结果缓存 60 秒，单文件按 mtime+size 复用，不会每次全量重解析。
- 没有这些日志的 Agent 不会伪造数字；日志里没有积分字段的 Agent 积分显示 0。
- 数字用于比较趋势，不等于官方账单。

> 借鉴说明：本插件学习了本机 CC Switch 的发现与只读计量思路（多 Agent 清单 + 配置目录扫描 + 沿用官方登录态/WBIPC 查询官方 usage 接口），但**不修改**任何第三方客户端的配置/凭据，也不做 provider 切换或代理。

## 在 DSH 输入框直接派发

### 方式一：斜杠命令 `/dispatch`（确定、不经过模型）

在 DSH 输入框键入：

```text
/dispatch 帮我用 TypeScript 写一个登录页并补单元测试
/dispatch --agent claude-code --write --cwd D:/repo 修复登录接口的超时问题
/dispatch -h
```

- 选项：`-a/--agent <id或名称>` 指定 Agent（省略则按路由自动选）；`-w/--write` 可写模式（默认只读）；`--cwd <目录>`；`--type coding|office|research|writing|general`；`--priority balanced|quality|quota`；`--no-fallback`；`--no-queue`；`--no-worktree`；`--timeout <秒>`。
- 命令行为与 `agent_hub_dispatch` 一致：默认排队、失败自动改派、可写任务默认使用隔离 git worktree；返回任务号、接单 Agent、模式与排队原因。
- 不创建模型消息：命令与结果只记入会话的 command 事件，在输入框下方显示结果；任务列表仍在右侧栏 Agent Hub「任务」页签。
- 输入 `/` 会出现该命令的补全菜单（命令描述：“通过 Agent Hub 把任务直接派发给本机 Agent”）。

### 会话里的派发状态条

在当前对话的输入框上方，只要有本会话通过 `/dispatch`、`agent_hub_dispatch` 或 `agent_hub_plan` 派发的任务，就会出现 **当前对话派发** 卡片（`conversation.input.dock` slot）：

- 摘要：`运行中 / 排队 / 已完成 / 失败 / 已取消` 数量。
- 每行：状态徽标、任务标题、接单 Agent、可写标记、计划 key、运行中用时或完成时间；副行是运行中最后活动、排队原因（等待前置 / Agent 忙碌 / 待改派）、失败原因或完成摘要。
- 最多显示 4 条（运行中、排队优先），其余提示到任务页查看；点「打开任务页」打开右侧栏并切到「任务」页签。
- 每 1.6 秒（有活动任务时）或 5 秒（空闲时）轻量轮询 `GET /plugins/agent-hub/session-dispatch?sessionId=…`；页面隐藏时暂停。任务记录带来源会话，只显示属于当前对话的派发。

### 方式二：自然语言让 DSH 自动调用工具（由模型判断）

直接说「帮我用 Claude Code 做 X」「把这个任务派给合适的 Agent」「看看现在哪个 Agent 适合做这个」等；DSH 读到插件注册的 `agent_hub_route` / `agent_hub_dispatch` / `agent_hub_plan` 等工具后会自行调用。是否触发由 DSH 模型决定，不是关键词硬触发；若想精确控制，用上面的 `/dispatch`。

> 目前没有“任意消息都自动派发”的开关：那会让 DSH 本身就地把普通聊天也转给外部 Agent，且与 DSH 自己的工具调用模型重复。需要自动编排时，让 DSH 用 `agent_hub_plan` 拆 DAG，或用 `/dispatch` 一行直接派发。

## DSH 对话工具

| 工具 | 作用 |
| --- | --- |
| `agent_hub_status` | 查看已勾选 Agent 的状态、额度（含节奏 pace / 趋势 trend）、额度提醒 alerts、今日/近 7 天用量 usage、福利、任务，以及未勾选的已安装 Agent |
| `agent_hub_usage` | 读取本机会话日志，返回今日与近 7 天各 Agent 的 Token、请求数、积分 / credits 消耗 |
| `agent_hub_route` | 只推荐不执行：返回排序、得分与理由 |
| `agent_hub_dispatch` | 派发给推荐或指定 Agent；参数支持 `queue`（默认排队）、`fallback`（默认失败自动改派）、`isolate`（auto/worktree/none）、`dependsOn`、`timeoutSeconds` |
| `agent_hub_plan` | 一次创建最多 12 个任务组成的 DAG（`dependsOn` 引用前置 key），自动分配并分散到不同 Agent，返回 planId 与分配结果 |
| `agent_hub_followup` | 承接已结束任务，把追问/评审意见发给同一 Agent（自动注入上一轮结论摘要，复用工作区） |
| `agent_hub_retry` | 重试失败/取消/被阻塞任务，可改用其他 Agent，复用已有隔离工作区 |
| `agent_hub_worktree` | 查看任务隔离工作区的 diff/status，或 remove（有未提交改动需 force；分支保留） |
| `agent_hub_save_agent_profile` | 保存 Agent 调度档案（模型备注、并发 1–4、能力分、常驻说明） |
| `agent_hub_cancel` | 取消插件派发的运行中任务 |
| `agent_hub_set_quota` | 在用户给出真实数字时保存手动额度 |
| `agent_hub_benefits` | 查看福利；`action="open"` 打开指定或全部未领取的官方入口 |
| `agent_hub_select_agents` | 仅在用户明确要求时保存勾选集合 |

另外提供宿主斜杠命令 `/dispatch`（见上节），不会作为模型消息发送。

> 0.9.2 修复：右侧栏任务卡上的「取消任务」按钮之前把 `{ taskId }` 对象传给只接受字符串的 `cancelTask`，导致总是提示「找不到这个任务」；现在两种入参都兼容（`/dispatch`、对话工具与 UI 按钮共用同一实现）。

> 0.9.1 修复：所有工具输出在返回前都会做 lossless JSON 归一化（`undefined` 字段、`-0`、非有限数字、Date 等都会被清理），修复 DSH 0.4 下 `agent_hub_status` 因 WorkBuddy 额度对象缺少 `windows` 字段而报 `value is not lossless JSON` 的问题；`agent_hub_dispatch` 说明与返回新增提示：返回的 `agentName` 只是启动时的 Agent，任务失败自动改派后应以 `agent_hub_status` 的 `tasks[].agentName` / `attempts` 为准。

## 安全与限制

- 外部 Agent 运行在 **DSH 自己的沙箱之外**。可写模式会按其 CLI 的权限参数运行；DSH 不会拦截外部 Agent 的文件或命令操作。请只把任务交给你信任的 Agent。
- 每个 Agent 同一时刻只运行 1 个插件派发任务；不同 Agent 可并行。只读/可写参数只是传给 CLI 的指令，真正限制由该 CLI 执行。
- 最多保留 80 条任务记录（每条摘要上限 8000 字符）；不会读你已有的会话内容，也不会 attach 到桌面端已打开的会话。
- 探测依赖已安装痕迹（注册表/快捷方式/PATH/常见目录），**不保证发现所有软件**；macOS 仅覆盖部分常见安装路径且未实测。
- 桌面发现类应用与 ZCode/Cursor/QClaw/Qworks/豆包 目前不支持无头派发；Gemini CLI / Kimi CLI / GitHub Copilot CLI / OpenCode / Grok Build / Pi / OpenClaw / Qwen Code / MiniMax Code / Antigravity / Hermes / Oh My Pi 已能识别但本版尚未内置无头适配器（状态为「待适配 CLI」）；如需派发请用自定义 CLI 或等后续适配。
- 用量统计只覆盖已实现解析器的 5 家（Claude Code / Codex / WorkBuddy / Qoder / DSH）；Gemini、Kimi、Copilot 等暂无本地用量解析。

## 安装与开发

- 包名：`@sysucy/agent-hub`，类型：ESM，无第三方运行时依赖（仅使用 Node 内置模块）。GitHub：<https://github.com/SYSUCY/dsh-agent-hub>。
- **DSH 兼容范围**：`engines.dsh` 为 `^0.4.0-rc.1`（只声明已在 DSH 0.4.0-rc.1 上实测的版本线；宿主服务、右侧栏 slot、`commands`、`conversation.input.dock` 与插件清单格式均已核对）。DSH 每次升级 minor 版本（如 0.5）时，预发布版本不会匹配旧范围，需要实测后把对应 `^0.x.0-rc.1` 加进 `engines.dsh`，再发一个 patch 版本。
- 目录结构：
  - `index.js`：Host 入口（工具注册、Web 路由）
  - `host/catalog.js`：内置 Agent、能力预设、福利元数据
  - `host/detect.js`：环境探测（CLI/注册表/AppX/快捷方式/桌面发现）
  - `host/service.js`：状态、勾选、自定义 Agent、额度、福利、任务生命周期
  - `host/router.js`：确定性路由；`host/adapters.js`：无头 CLI 参数与输出解析；`host/codex-probe.js`：Codex 额度只读探测
  - `host/quota-probes.js` / `host/agent-quota-probes.js`：Claude Code 与 WorkBuddy / Qoder / 智谱 / Kimi 的官方只读额度探测
  - `host/quota-pace.js`：额度节奏（已用 vs 时间进度）、重置倒计时、趋势与预计耗尽
  - `host/usage-stats.js`：本机会话日志的 Token / 积分统计（Claude Code / Codex / WorkBuddy / Qoder / DSH）
  - `host/dispatch-command.js`：`/dispatch` 参数解析（纯函数）；`host/lossless.js`：工具输出 lossless JSON 归一化
  - `docs/`：README 界面预览图（由真实组件渲染的示例快照）、`docs/DETAIL*.md` 与 `docs/preview.svg`（插件详情页用的 16:9 预览）
  - `tests/`：`node --test` 回归测试；`scripts/`：检查与市场索引生成脚本
  - `client.js`：右侧栏 UI（React，无构建步骤）
  - `index.json`：DSH 插件市场索引；`CHANGELOG.md` / `PRIVACY.md` / `RELEASING.md`：变更、隐私与发布说明
- 本地安装：在 DSH 插件管理中选择本地目录，或用 `plugin_manager` 的 `install_bundle` 指向本目录；安装/更新后重启或重载 DSH 生效。
- 质量检查与测试（无第三方依赖）：
  - `npm run check`：所有 JS 语法检查 + 元数据 JSON 解析
  - `npm test`：Node 内置测试运行器，覆盖路由、额度节奏、任务队列/改派/DAG/取消/会话派发/worktree、lossless JSON、`/dispatch` 解析、插件入口和 Client slot 注册
  - CI：`.github/workflows/ci.yml` 在 push / PR 时运行上述两项
- 隐私说明：见 [PRIVACY.md](PRIVACY.md)；本插件不上传遥测，不保存任何 API Key / OAuth token，凭据仅用于单次只读查询。
- 发布与上架：见 [RELEASING.md](RELEASING.md)。仓库根目录的 `index.json` 是 DSH 插件市场 format 1 索引，更新版本时运行 `npm run market:index`；在 DSH 插件页的「发现」中添加索引源 `https://raw.githubusercontent.com/SYSUCY/dsh-agent-hub/main/index.json`（或 Git 源 `https://github.com/SYSUCY/dsh-agent-hub.git`）即可看到并安装本插件。

## 变更记录

见 [CHANGELOG.md](CHANGELOG.md)。当前版本 v0.10.0。

## License

MIT
