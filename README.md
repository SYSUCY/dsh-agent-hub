# Agent Hub · 多 Agent 调度台

一个带 **右侧边栏入口** 的 DSH（DeepSeek Harness）插件：自动发现本机已安装的 AI Agent，让你勾选常用的那几款，在一个工作台里看额度、状态、每日免费福利和任务进度；DSH 可以结合能力、已知额度、负载与历史成功率推荐接单者，也可以由你手动指定后以无头 CLI 派发。

> 状态：v0.5.0（开源准备版，MIT）。欢迎提 Issue / PR。实际能力以各 Agent 客户端与官方活动页面为准。

## 功能总览

- **自动发现本机 Agent**：读取注册表卸载项、AppX 包、桌面/开始菜单快捷方式、PATH 与常见安装目录，识别内置目录中的 Agent，并把其他带 AI 关键词的桌面快捷方式列为「桌面发现」候选。
- **用户勾选常用 Agent**：首次打开有引导，勾选后只展示/推荐/派发这些 Agent；取消勾选即从总览、任务推荐和福利中移除；之后新装的 Agent 会带「新发现」标记出现，可随时增删。
- **未检测到也能手动加**：支持添加自定义 CLI（无头可派发）或自定义桌面应用（仅打开/福利/手动额度），可随时删除。
- **每日免费福利**：内置 WorkBuddy、Trae CN、Qoder、ZCode、**豆包** 的每日免费额度/签到福利；福利页逐个展示奖励说明、步骤与官方链接，支持**一键打开全部待领取入口**和本地「我已领取」标记。
- **福利可配置可修改**：任何内置福利都能在页面里直接编辑标题/奖励/步骤/链接并一键恢复默认；没有内置福利的已勾选 Agent 也能手工添加每日福利，可删除。
- **任务路由与派发**：四因子确定性评分（能力匹配、已知额度比例、当前负载、历史成功率），未知额度按中性值处理，不编造余额；支持只读/可写模式、超时与取消。
- **DSH 对话工具**：`agent_hub_status`、`agent_hub_route`、`agent_hub_dispatch`、`agent_hub_cancel`、`agent_hub_set_quota`、`agent_hub_benefits`、`agent_hub_select_agents`。

## 入口

- 会话右上角工具区 **Agent Hub** 图标按钮，点一下打开右侧边栏。
- 右侧边栏「开始」页的 **Agent Hub** 卡片。
- 面板页签：**总览 / 任务 / Agent 管理 / 福利 / 设置**。

## Agent 发现与勾选

### 内置目录（14 个）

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

- **桌面端 ≠ 可派发**：只有内置了无头 CLI 适配器的 Agent（Codex、Claude Code、WorkBuddy、Qoder、自定义 CLI）才会进入自动推荐；其余显示「仅桌面端」或「待连接 CLI」，仍可在「Agent 管理」里勾选、打开应用和手动校准额度。
- **桌面发现**：不在目录里的 AI 桌面快捷方式会以 `extra-xxxx` 形式出现，仅支持打开应用；若它有 CLI，请用「添加自定义 CLI Agent」接入。
- **配置目录痕迹**：即使 CLI 不在 PATH，只要本机存在对应配置目录（如 `~/.claude`、`~/.codex`、`~/.gemini`、`~/.qoder`、`~/.zcode`、`~/.workbuddy`、`~/.cursor`、`~/.copilot`、`~/.kimi`、`~/.opencode`）也会被识别为已安装候选，再由你决定是否勾选。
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

## 任务路由与派发

- 填任务说明，选任务类型（自动/编程/办公/调研/写作/通用）与策略（均衡/质量优先/省额度优先）。
- 「帮我选」给出前 3 名、权重与分项得分；未手动指定时自动派发采用最推荐且可执行的 Agent。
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
- 不抓取 WorkBuddy / Trae / Qoder / ZCode / 豆包 等客户端的私有签到或写接口。

> 借鉴说明：本插件学习了本机 CC Switch 的发现与只读计量思路（多 Agent 清单 + 配置目录扫描 + 沿用官方登录态/WBIPC 查询官方 usage 接口），但**不修改**任何第三方客户端的配置/凭据，也不做 provider 切换或代理。

## DSH 对话工具

| 工具 | 作用 |
| --- | --- |
| `agent_hub_status` | 查看已勾选 Agent 的状态、额度、福利、任务，以及未勾选的已安装 Agent |
| `agent_hub_route` | 只推荐不执行：返回排序、得分与理由 |
| `agent_hub_dispatch` | 派发给推荐或指定 Agent（默认只读） |
| `agent_hub_cancel` | 取消插件派发的运行中任务 |
| `agent_hub_set_quota` | 在用户给出真实数字时保存手动额度 |
| `agent_hub_benefits` | 查看福利；`action="open"` 打开指定或全部未领取的官方入口 |
| `agent_hub_select_agents` | 仅在用户明确要求时保存勾选集合 |

## 安全与限制

- 外部 Agent 运行在 **DSH 自己的沙箱之外**。可写模式会按其 CLI 的权限参数运行；DSH 不会拦截外部 Agent 的文件或命令操作。请只把任务交给你信任的 Agent。
- 每个 Agent 同一时刻只运行 1 个插件派发任务；不同 Agent 可并行。只读/可写参数只是传给 CLI 的指令，真正限制由该 CLI 执行。
- 最多保留 80 条任务记录（每条摘要上限 8000 字符）；不会读你已有的会话内容，也不会 attach 到桌面端已打开的会话。
- 探测依赖已安装痕迹（注册表/快捷方式/PATH/常见目录），**不保证发现所有软件**；macOS 仅覆盖部分常见安装路径且未实测。
- 桌面发现类应用与 ZCode/Cursor/QClaw/Qworks/豆包 目前不支持无头派发；Gemini CLI / Kimi CLI / GitHub Copilot CLI / OpenCode 已能识别但本版尚未内置无头适配器（状态为「待适配 CLI」）；如需派发请用自定义 CLI 或等后续适配。

## 安装与开发

- 包名：`@local/agent-hub`，类型：ESM，无第三方运行时依赖（仅使用 Node 内置模块）。
- 目录结构：
  - `index.js`：Host 入口（工具注册、Web 路由）
  - `host/catalog.js`：内置 Agent、能力预设、福利元数据
  - `host/detect.js`：环境探测（CLI/注册表/AppX/快捷方式/桌面发现）
  - `host/service.js`：状态、勾选、自定义 Agent、额度、福利、任务生命周期
  - `host/router.js`：确定性路由；`host/adapters.js`：无头 CLI 参数与输出解析；`host/codex-probe.js`：Codex 额度只读探测
  - `client.js`：右侧栏 UI（React，无构建步骤）
- 本地安装：在 DSH 插件管理中选择本地目录，或用 `plugin_manager` 的 `install_bundle` 指向本目录；安装/更新后重启或重载 DSH 生效。
- 自测建议：
  - `node --check index.js client.js host/*.js`
  - 在临时 `DSH_HOME` 下实例化 `AgentHubService`，验证 `getSnapshot` / `saveSelection` / `addCustomAgent` / `route`（不触碰真实状态文件）
  - 重新扫描确认本机识别出的 Agent 列表与状态

## License

MIT
