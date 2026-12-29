/**
 * Host half of Agent Hub.
 *
 * One service owns the data and operations. The owner-authenticated Web route
 * is called by the right-sidebar UI, while Agent Hub tools let the DSH lead use
 * the same operations. User-only confirmations (marking a benefit as claimed)
 * are intentionally not exposed as agent tools.
 */
import { AgentHubService, UserError } from './host/service.js'

export const name = 'agent-hub'
export const inject = ['tools', 'commands', 'webServer', 'subprocess', 'agents', 'workingDirectory']

const ROUTE_PREFIX = '/plugins/agent-hub'
const MAX_BODY = 512 * 1024

function textOutput() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/**
 * Normalize a tool result into lossless JSON: DSH 0.4 rejects undefined
 * properties, non-finite numbers and -0 in tool output. Objects keep plain
 * prototypes, arrays are dense and undefined entries become null.
 */
function toLossless(value, seen) {
  if (value === null) return null
  const type = typeof value
  if (type === 'boolean' || type === 'string') return value
  if (type === 'number') {
    if (!Number.isFinite(value)) return null
    return Object.is(value, -0) ? 0 : value
  }
  if (type === 'bigint') return String(value)
  if (type !== 'object') return undefined
  const stack = seen || new Set()
  if (stack.has(value)) return '[Circular]'
  stack.add(value)
  try {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
    if (Array.isArray(value)) {
      return value.map(item => {
        const next = toLossless(item, stack)
        return next === undefined ? null : next
      })
    }
    const out = {}
    for (const key of Object.keys(value)) {
      const next = toLossless(value[key], stack)
      if (next !== undefined) out[key] = next
    }
    return out
  } finally {
    stack.delete(value)
  }
}

function makeTool(definition) {
  return {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: textOutput(),
    host: 'independent',
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      try {
        return toLossless(await definition.run(asObject(args), exec))
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : String(error))
      }
    },
  }
}

function registerTools(ctx, service) {
  const sessionIdOf = exec => exec?.agent?.id
  const definitions = [
    makeTool({
      name: 'agent_hub_status',
      description: '查看本机 Agent 的发现与勾选情况、已启用 Agent 的连接状态、额度（手动校准或官方只读，含消耗节奏 pace 与趋势 trend）、额度预警 alerts（不足 15% 或已耗尽）、今日/近 7 天本地用量 usage、任务队列/依赖/自动改派进展与每日免费福利。只读，不会启动或取消任务。未勾选的已安装 Agent 会列在 unselectedAgents 中。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          includeTasks: { type: 'boolean', description: '是否包含最近任务（默认 true）。' },
          includeLogs: { type: 'boolean', description: '是否包含最近任务的事件日志（默认 false）。' },
        },
      },
      run: async (args, exec) => {
        const snapshot = await service.getSnapshot(sessionIdOf(exec))
        return service.compactStatus(snapshot, args.includeTasks !== false, args.includeLogs === true)
      },
    }),
    makeTool({
      name: 'agent_hub_usage',
      description: '读取本机各 Agent 自己写入的本地会话日志（Claude Code、Codex、WorkBuddy、Qoder、DeepSeek Harness），统计今日与近 7 天的 Token 消耗（输入/输出/缓存）、请求次数，以及 WorkBuddy 积分和 Qoder credits 消耗。只读、离线聚合，不联网、不调用任何接口。用于回答“今天各 Agent 用了多少”“哪个 Agent 最费额度”。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          refresh: { type: 'boolean', description: 'true 时忽略 60 秒缓存重新扫描（默认 false）。' },
        },
      },
      run: async (args, exec) => service.getUsage(sessionIdOf(exec), { force: args.refresh === true }),
    }),
    makeTool({
      name: 'agent_hub_select_agents',
      description: '仅当用户明确要求启用或停用某些 Agent（例如“只保留 Claude Code 和 Codex”“把豆包去掉”）时调用：保存用户常用 Agent 的勾选集合。之后总览、推荐、派发与福利只面向前这些已勾选的 Agent。selectedIds 传完整列表，可用 agent_hub_status 获取所有候选 id。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['selectedIds'],
        properties: {
          selectedIds: { type: 'array', items: { type: 'string' }, description: '用户要保留/启用的 Agent id 完整列表。' },
        },
      },
      run: async (args, exec) => {
        const result = await service.saveSelection(sessionIdOf(exec), { selectedIds: args.selectedIds })
        return {
          selection: result.snapshot.selection,
          selectedAgents: result.snapshot.agents.map(agent => ({ id: agent.id, name: agent.name, status: agent.status })),
          unselectedAgents: result.snapshot.allAgents.filter(agent => !agent.selected && agent.installed).map(agent => ({ id: agent.id, name: agent.name })),
        }
      },
    }),
    makeTool({
      name: 'agent_hub_route',
      description: '为一件事推荐最合适的本机 Agent，不会执行任务。根据任务类型、能力匹配、已知额度比例、当前负载与历史成功率给出可解释排序；用户可覆盖推荐结果。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['task'],
        properties: {
          task: { type: 'string', description: '要做的事情的完整描述。' },
          taskType: { type: 'string', enum: ['auto', 'coding', 'office', 'research', 'writing', 'general'], description: '可显式指定任务类型；默认 auto 按关键词判断。' },
          priority: { type: 'string', enum: ['balanced', 'quality', 'quota'], description: 'balanced=均衡，quality=质量优先，quota=省额度优先。' },
          verbose: { type: 'boolean', description: '默认只返回前 5 名摘要；true 返回全部 Agent 与完整理由。' },
        },
      },
      run: async (args, exec) => {
        const result = await service.route(sessionIdOf(exec), { prompt: args.task, taskType: args.taskType, priority: args.priority })
        const verbose = args.verbose === true
        const limit = verbose ? result.ranking.length : Math.min(5, result.ranking.length)
        return {
          taskType: result.taskType,
          taskTypeLabel: result.taskTypeLabel,
          taskTypeInferred: result.taskTypeInferred,
          priority: result.priority,
          recommendedId: result.recommendedId,
          fallbackChain: result.ranking.filter(item => item.eligible).slice(1, 4).map(item => item.agentId),
          eligibleCount: result.eligibleCount,
          ranking: result.ranking.slice(0, limit).map(item => ({
            agentId: item.agentId,
            agentName: item.agentName,
            score: item.score,
            eligible: item.eligible,
            blockedBy: item.blockedBy,
            reasons: verbose ? item.reasons : item.reasons.slice(0, 4),
            capability: item.capability,
            quotaPercent: item.quotaPercent,
            quotaPace: item.quotaPace,
            runningCount: item.runningCount,
            model: item.model,
            recommended: item.recommended,
          })),
          tip: result.tip,
          reasonNoEligible: result.reasonNoEligible,
          defaultCwd: result.defaultCwd,
        }
      },
    }),
    makeTool({
      name: 'agent_hub_dispatch',
      description: '把任务派发给一个已连接的本机 Agent CLI。省略 agentId 时使用 DSH 推荐且当前可执行的 Agent；显式 agentId 时尊重用户选择。默认只读模式；可写任务默认在独立的 git worktree 分支中执行（不弄脏当前工作区）。Agent 忙碌时默认排队（queue），失败/超时时默认按备选顺序自动改派（fallback）；可用 dependsOn 指定前置任务。外部 Agent 运行在 DSH 沙箱之外，请确认任务范围。注意：本次返回的 agentName 只是启动时的 Agent，任务失败后可能已自动改派；向用户汇报完成前请调用 agent_hub_status 查看 tasks[].agentName 与 attempts，确认最终执行者。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['task'],
        properties: {
          task: { type: 'string', description: '完整任务说明，会作为提示词传给被选中的 Agent。' },
          title: { type: 'string', description: '可选的任务标题。' },
          taskType: { type: 'string', enum: ['auto', 'coding', 'office', 'research', 'writing', 'general'] },
          priority: { type: 'string', enum: ['balanced', 'quality', 'quota'] },
          mode: { type: 'string', enum: ['read-only', 'workspace-write'], description: '默认 read-only。' },
          cwd: { type: 'string', description: '工作目录；省略时使用当前 DSH 会话工作区。' },
          agentId: { type: 'string', description: '可选的 Agent id；查询 agent_hub_status 可获得。省略则由 DSH 推荐。' },
          queue: { type: 'boolean', description: 'Agent 忙碌或依赖未完成时是否排队（默认 true）；false 则忙碌时报错。' },
          fallback: { type: 'boolean', description: '失败/超时时是否自动改派给次优 Agent（默认 true）；false 则直接失败。' },
          isolate: { type: 'string', enum: ['auto', 'worktree', 'none'], description: 'auto（默认）：可写任务在独立 git worktree 中执行，只读任务原地执行；worktree：总是隔离；none：不隔离。' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: '前置任务 id 列表；全部成功后才启动。' },
          timeoutSeconds: { type: 'number', description: '可选的任务超时秒数（默认 900，最大 21600）。' },
        },
      },
      run: async (args, exec) => {
        const result = await service.dispatchTask(sessionIdOf(exec), {
          prompt: args.task,
          title: args.title,
          taskType: args.taskType,
          priority: args.priority,
          mode: args.mode,
          cwd: args.cwd,
          agentId: args.agentId,
          queue: args.queue,
          fallback: args.fallback,
          isolate: args.isolate,
          dependsOn: args.dependsOn,
          timeoutMs: Number(args.timeoutSeconds) > 0 ? Number(args.timeoutSeconds) * 1000 : undefined,
        })
        const task = result.snapshot.tasks.find(item => item.id === result.taskId)
        return {
          taskId: result.taskId,
          agentId: result.agentId,
          agentName: task?.agentName ?? result.agentId,
          started: result.started,
          status: task?.status ?? 'queued',
          routing: {
            recommendedId: result.routing.recommendedId,
            eligibleCount: result.routing.eligibleCount,
            ranking: result.routing.ranking.map(item => ({
              agentId: item.agentId,
              agentName: item.agentName,
              score: item.score,
              eligible: item.eligible,
              blockedBy: item.blockedBy,
              reasons: item.reasons,
            })),
          },
          next: '查看执行进度请调用 agent_hub_status 查看 tasks[].status、agentName 与 attempts。',
          note: '本次返回的 agentName 是任务启动时的 Agent。若该 Agent 失败或超时，任务会自动改派给备选 Agent；请以 agent_hub_status 返回的 tasks[].agentName / attempts 为准，不要直接把启动时的 agentName 当作最终执行者汇报。',
        }
      },
    }),
    makeTool({
      name: 'agent_hub_cancel',
      description: '取消一个由 Agent Hub 派发且仍在运行的任务。不会结束外部应用里原本就存在的会话。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['taskId'],
        properties: { taskId: { type: 'string' } },
      },
      run: async (args, exec) => {
        const result = await service.cancelTask(sessionIdOf(exec), args.taskId)
        const task = result.snapshot.tasks.find(item => item.id === result.taskId)
        return { taskId: result.taskId, status: task?.status ?? 'cancelled' }
      },
    }),
    makeTool({
      name: 'agent_hub_set_quota',
      description: '在用户明确提供数字时，保存某个 Agent 的手动额度校准（剩余、总额、单位、重置时间）。UI 的「校准」表单与该方法共享同一逻辑。不要猜测或编造余额。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['agentId', 'remaining', 'total'],
        properties: {
          agentId: { type: 'string' },
          remaining: { type: 'number' },
          total: { type: 'number' },
          unit: { type: 'string', description: '例如 积分、次、Credits、USD。' },
          resetAt: { type: 'string', description: '可选的 ISO 时间或本地日期时间。' },
          note: { type: 'string' },
        },
      },
      run: async (args, exec) => {
        const result = await service.saveQuota(sessionIdOf(exec), args)
        const agent = result.snapshot.agents.find(item => item.id === args.agentId)
        return { agentId: args.agentId, quota: agent?.quota ?? null }
      },
    }),
    makeTool({
      name: 'agent_hub_benefits',
      description: '查看已启用 Agent 的每日免费福利（如 WorkBuddy / Trae 每日签到积分、Qoder 每日 100 Credits、ZCode 每日免费 Tokens），以及今天是否已打开/已标记领取。action="open" 时打开官方桌面端领取入口（省略 agentId 则一次打开今天所有未领取且已安装的福利入口），不会自动点击、不会调用非公开签到接口；领取后请让用户在右侧栏福利页点「我已领取」做本地标记。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['status', 'open'], description: '默认 status；open 打开官方桌面端领取入口。' },
          agentId: { type: 'string', description: '可选 Agent id；省略且 action=open 时打开所有今日未领取的已安装福利入口。' },
        },
      },
      run: async (args, exec) => {
        if (args.action === 'open') {
          const result = await service.claimBenefit(sessionIdOf(exec), args.agentId ? { agentId: args.agentId } : { all: true })
          return {
            message: result.message,
            opened: result.opened,
            failed: result.failed,
            benefits: result.snapshot.benefits,
            next: '请在打开的官方桌面端里按页面步骤手动领取；完成后回到右侧栏福利页点「我已领取」。本插件不模拟点击、不调用非公开接口。',
          }
        }
        const snapshot = await service.getSnapshot(sessionIdOf(exec))
        return {
          benefits: snapshot.benefits,
          today: snapshot.today,
          note: 'claimed 仅表示本插件里的本地勾选，不代表已读取官方签到状态；本插件不代签。openedAt 表示本插件曾在今天打开过官方领取入口。',
        }
      },
    }),
    makeTool({
      name: 'agent_hub_plan',
      description: '把一个较大的目标拆成多个任务（最多 12 个）并按依赖关系（DAG）排队执行，类似 Orca 的 orchestration：每个任务可指定 Prompt、标题、Agent（省略则按当前能力/额度/负载自动分配，并尽量把并行任务分散到不同 Agent）、mode 与 dependsOn 前置 key。任务自动排队、可写任务默认使用独立 git worktree；前置任务失败会把下游标记为 blocked。返回 planId 与每个任务的分配结果。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['tasks'],
        properties: {
          goal: { type: 'string', description: '可选的整体目标描述。' },
          defaults: {
            type: 'object', additionalProperties: false,
            properties: {
              mode: { type: 'string', enum: ['read-only', 'workspace-write'] },
              priority: { type: 'string', enum: ['balanced', 'quality', 'quota'] },
              taskType: { type: 'string', enum: ['auto', 'coding', 'office', 'research', 'writing', 'general'] },
              isolate: { type: 'string', enum: ['auto', 'worktree', 'none'] },
              cwd: { type: 'string' },
              fallback: { type: 'boolean' },
              timeoutSeconds: { type: 'number' },
            },
          },
          tasks: {
            type: 'array',
            description: '任务列表；后面的任务可用 dependsOn: ["t1"] 依赖前面的 key。',
            items: {
              type: 'object', additionalProperties: false, required: ['prompt'],
              properties: {
                key: { type: 'string', description: '可选的任务 key（默认 t1、t2…），供 dependsOn 引用。' },
                title: { type: 'string' },
                prompt: { type: 'string', description: '完整任务说明（要自包含，子任务之间不会共享对话）。' },
                agentId: { type: 'string', description: '可选；省略则自动分配。' },
                taskType: { type: 'string', enum: ['auto', 'coding', 'office', 'research', 'writing', 'general'] },
                priority: { type: 'string', enum: ['balanced', 'quality', 'quota'] },
                mode: { type: 'string', enum: ['read-only', 'workspace-write'] },
                cwd: { type: 'string' },
                dependsOn: { type: 'array', items: { type: 'string' }, description: '前置任务的 key 列表（必须排在本任务之前）。' },
                fallback: { type: 'boolean' },
                isolate: { type: 'string', enum: ['auto', 'worktree', 'none'] },
                timeoutSeconds: { type: 'number' },
              },
            },
          },
        },
      },
      run: async (args, exec) => {
        const payload = { ...args, tasks: (args.tasks || []).map(item => ({
          ...item,
          timeoutMs: Number(item.timeoutSeconds) > 0 ? Number(item.timeoutSeconds) * 1000 : undefined,
        })) }
        if (payload.defaults && Number(payload.defaults.timeoutSeconds) > 0) {
          payload.defaults = { ...payload.defaults, timeoutMs: Number(payload.defaults.timeoutSeconds) * 1000 }
        }
        const result = await service.createPlan(sessionIdOf(exec), payload)
        return {
          planId: result.planId,
          goal: result.goal,
          tasks: result.tasks,
          next: '用 agent_hub_status 查看各任务进度；失败任务可用 agent_hub_retry 重试，已结束任务可用 agent_hub_followup 追问。',
        }
      },
    }),
    makeTool({
      name: 'agent_hub_followup',
      description: '承接一个已结束的任务，把追问/评审意见/下一步要求发给同一个 Agent（沿用它的工作目录和隔离工作区；只读任务沿用原模式）。会自动把上一轮结论摘要作为上下文注入，不需要重复粘贴。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['taskId', 'prompt'],
        properties: {
          taskId: { type: 'string', description: '要承接的任务 id。' },
          prompt: { type: 'string', description: '继续追问、反馈或下一步要求。' },
          mode: { type: 'string', enum: ['read-only', 'workspace-write'] },
        },
      },
      run: async (args, exec) => {
        const result = await service.followUpTask(sessionIdOf(exec), args)
        return { parentTaskId: result.parentTaskId, taskId: result.taskId, agentId: result.agentId, status: result.status, started: result.started, queued: result.queued }
      },
    }),
    makeTool({
      name: 'agent_hub_retry',
      description: '重试一个失败、取消或被阻塞的任务；可指定改用另一个 Agent。会保留已有的隔离工作区（若已被清理则重新创建），并重新加入队列。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['taskId'],
        properties: {
          taskId: { type: 'string' },
          agentId: { type: 'string', description: '可选：改用指定 Agent。' },
        },
      },
      run: async (args, exec) => {
        const result = await service.retryTask(sessionIdOf(exec), args)
        return { taskId: result.taskId, status: result.status, agentId: result.task?.agentId || null, task: result.task }
      },
    }),
    makeTool({
      name: 'agent_hub_worktree',
      description: '查看或清理某个任务的隔离 git worktree 工作区。action="diff" 查看未提交改动摘要与文件列表；action="remove" 移除工作区（默认拒绝有未提交改动，需 force=true 强制丢弃；分支会保留便于之后合并或审查）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['taskId', 'action'],
        properties: {
          taskId: { type: 'string' },
          action: { type: 'string', enum: ['diff', 'status', 'remove'] },
          force: { type: 'boolean', description: 'action="remove" 时强制丢弃未提交改动。' },
        },
      },
      run: async (args, exec) => {
        const result = await service.worktreeAction(sessionIdOf(exec), { taskId: args.taskId, action: args.action, force: args.force === true })
        if (result.snapshot) {
          const task = result.snapshot.tasks.find(item => item.id === args.taskId)
          return { taskId: result.taskId, branch: result.branch, removed: result.removed === true, worktree: task?.worktree || null }
        }
        return result
      },
    }),
    makeTool({
      name: 'agent_hub_save_agent_profile',
      description: '仅在用户要求调整某个 Agent 的调度档案时调用：模型名备注、常驻调度说明（会注入该 Agent 的每次任务）、并发数（1-4）、各任务类型能力分（0-100 或 0-1）。修改后会影响路由排序与派发。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['agentId'],
        properties: {
          agentId: { type: 'string' },
          model: { type: 'string', description: '备注用模型名（不改变 CLI 实际模型）。' },
          notes: { type: 'string', description: '常驻调度说明，会作为上下文注入该 Agent 的任务。' },
          maxConcurrent: { type: 'number', description: '并发任务数 1-4。' },
          typeScores: { type: 'object', additionalProperties: true, description: '例如 {coding: 95, office: 40}，缺省项沿用默认。' },
          reset: { type: 'boolean', description: 'true 时恢复默认调度档案。' },
        },
      },
      run: async (args, exec) => {
        const result = args.reset === true
          ? await service.resetAgentProfile(sessionIdOf(exec), { agentId: args.agentId })
          : await service.saveAgentProfile(sessionIdOf(exec), { agentId: args.agentId, profile: { model: args.model, notes: args.notes, maxConcurrent: args.maxConcurrent, typeScores: args.typeScores } })
        const agent = result.snapshot.agents.find(item => item.id === args.agentId)
        return { agentId: args.agentId, model: agent?.model || '', maxConcurrent: agent?.maxConcurrent ?? 1, typeScores: agent?.typeScores || null, notes: agent?.dispatchNotes || '' }
      },
    }),
  ]
  for (const definition of definitions) ctx.effect(() => ctx.tools.register(definition))
}


const DISPATCH_USAGE = [
  '用法：/dispatch [选项] <任务描述>',
  '  -a, --agent <id或名称>   指定 Agent（省略则按能力/额度/负载自动路由）',
  '  -w, --write             可写模式（默认只读）',
  '  --cwd <目录>            指定工作目录（默认当前会话工作区）',
  '  --type <类型>           coding / office / research / writing / general',
  '  --priority <策略>       balanced / quality / quota',
  '  --no-fallback           失败时不自动改派',
  '  --no-queue              Agent 忙碌时不排队、直接报错',
  '  --no-worktree           可写任务不使用独立 git worktree',
  '  --timeout <秒>          任务超时',
].join('\n')

function tokenizeCommandLine(input) {
  const tokens = []
  let current = ''
  let quote = null
  let started = false
  for (const ch of String(input)) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue }
    if (/\s/.test(ch)) {
      if (started || current) { tokens.push(current); current = ''; started = false }
      continue
    }
    current += ch
    started = true
  }
  if (quote) throw new UserError('引号没有闭合。')
  if (started || current) tokens.push(current)
  return tokens
}

function parseDispatchArgs(rawInput) {
  const tokens = tokenizeCommandLine(rawInput)
  const options = { mode: 'read-only', queue: true, fallback: true, isolate: 'auto' }
  let promptStarted = false
  const promptParts = []
  const takeValue = (index, name) => {
    if (index + 1 >= tokens.length) throw new UserError(`${name} 需要跟一个值。\n${DISPATCH_USAGE}`)
    return tokens[index + 1]
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (promptStarted) { promptParts.push(token); continue }
    if (token === '--') { promptStarted = true; promptParts.push(...tokens.slice(i + 1)); break }
    if (token === '--help' || token === '-h') { options.help = true; continue }
    if (token === '-a' || token === '--agent') { options.agent = takeValue(i, token); i++; continue }
    if (token === '-w' || token === '--write') { options.mode = 'workspace-write'; continue }
    if (token === '--read') { options.mode = 'read-only'; continue }
    if (token === '--cwd') { options.cwd = takeValue(i, token); i++; continue }
    if (token === '--type') { options.taskType = takeValue(i, token); i++; continue }
    if (token === '--priority') { options.priority = takeValue(i, token); i++; continue }
    if (token === '--timeout') { options.timeoutSeconds = Number(takeValue(i, token)); i++; continue }
    if (token === '--no-fallback') { options.fallback = false; continue }
    if (token === '--no-queue') { options.queue = false; continue }
    if (token === '--no-worktree') { options.isolate = 'none'; continue }
    if (token === '--worktree') { options.isolate = 'worktree'; continue }
    if (token.startsWith('--agent=')) { options.agent = token.slice('--agent='.length); continue }
    if (token.startsWith('--cwd=')) { options.cwd = token.slice('--cwd='.length); continue }
    if (token.startsWith('--type=')) { options.taskType = token.slice('--type='.length); continue }
    if (token.startsWith('--priority=')) { options.priority = token.slice('--priority='.length); continue }
    if (token.startsWith('--timeout=')) { options.timeoutSeconds = Number(token.slice('--timeout='.length)); continue }
    if (token.startsWith('-')) throw new UserError(`未知选项：${token}\n${DISPATCH_USAGE}`)
    promptStarted = true
    promptParts.push(token)
  }
  return { options, prompt: promptParts.join(' ').trim() }
}

const TASK_TYPE_VALUES = ['auto', 'coding', 'office', 'research', 'writing', 'general']
const PRIORITY_VALUES = ['balanced', 'quality', 'quota']

function registerCommands(ctx, service) {
  ctx.effect(() => ctx.commands.register({
    name: 'dispatch',
    description: '通过 Agent Hub 把任务直接派发给本机 Agent（自动路由或指定 Agent）',
    input: { hint: '[选项] <任务描述>，/dispatch -h 查看选项' },
    async handler(invocation) {
      try {
        const { options, prompt } = parseDispatchArgs(invocation?.rawInput || '')
        if (options.help) return { kind: 'success', text: DISPATCH_USAGE }
        if (!prompt) return { kind: 'error', text: `请补上任务描述。\n${DISPATCH_USAGE}` }
        if (options.taskType !== undefined && !TASK_TYPE_VALUES.includes(options.taskType)) {
          return { kind: 'error', text: `未知任务类型：${options.taskType}（可选：${TASK_TYPE_VALUES.join(' / ')}）` }
        }
        if (options.priority !== undefined && !PRIORITY_VALUES.includes(options.priority)) {
          return { kind: 'error', text: `未知优先级策略：${options.priority}（可选：${PRIORITY_VALUES.join(' / ')}）` }
        }
        if (options.timeoutSeconds !== undefined && (!Number.isFinite(options.timeoutSeconds) || options.timeoutSeconds <= 0)) {
          return { kind: 'error', text: '超时时间需要是正数秒。' }
        }
        const sessionId = invocation?.agent?.id || invocation?.agent?.session?.id || ''
        let agentId = options.agent
        if (agentId) {
          const snapshot = await service.getSnapshot(sessionId)
          const needle = String(agentId).trim().toLowerCase()
          const selected = snapshot.agents.find(agent => agent.id.toLowerCase() === needle || String(agent.name).toLowerCase() === needle)
          if (selected) agentId = selected.id
          else {
            const unselected = (snapshot.allAgents || []).find(agent => agent.id.toLowerCase() === needle || String(agent.name).toLowerCase() === needle)
            if (unselected) return { kind: 'error', text: `${unselected.name} 还没有启用：请在右侧栏 Agent Hub 的「Agent 管理」里勾选它，或到「设置」连接它的 CLI。` }
            const available = snapshot.agents.map(agent => `${agent.name} (${agent.id})`).join('、') || '（无）'
            return { kind: 'error', text: `找不到 Agent：${options.agent}。当前已启用：${available}` }
          }
        }
        const result = await service.dispatchTask(sessionId, {
          prompt,
          agentId,
          taskType: options.taskType,
          priority: options.priority,
          mode: options.mode,
          cwd: options.cwd,
          queue: options.queue,
          fallback: options.fallback,
          isolate: options.isolate,
          timeoutMs: options.timeoutSeconds ? options.timeoutSeconds * 1000 : undefined,
        })
        const task = result.task || (result.snapshot?.tasks || []).find(item => item.id === result.taskId) || null
        const agentName = task?.agentName || result.agentId
        const modeLabel = options.mode === 'workspace-write' ? '可写' : '只读'
        const typeLabel = result.routing?.taskType ? `，类型 ${result.routing.taskType}` : ''
        if (result.status === 'queued' || result.queued) {
          const reason = task?.queueReason === 'waiting-deps'
            ? '等待前置任务完成后自动开始'
            : task?.queueReason === 'agent-busy'
              ? 'Agent 正在忙，空出槽位后自动开始'
              : '稍后自动开始'
          return { kind: 'success', text: `已加入队列，交给 ${agentName}（任务 ${result.taskId}，${modeLabel}${typeLabel}）：${reason}。可在右侧栏 Agent Hub 的「任务」页查看进度。` }
        }
        const wt = task?.worktree && !task.worktree.removed ? `，隔离分支 ${task.worktree.branch}` : ''
        return { kind: 'success', text: `已派发给 ${agentName}（任务 ${result.taskId}，${modeLabel}${typeLabel}${wt}）。可在右侧栏 Agent Hub 的「任务」页查看进度，完成后可让我用 agent_hub_followup 继续追问。` }
      } catch (error) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    },
  }))
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY) throw new UserError('请求内容过大。')
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new UserError('请求内容不是有效的 JSON。') }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function registerRoutes(ctx, service) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    auth: 'required',
    async handler(req, res, peer) {
      try {
        if (!peer || peer.principal?.kind !== 'owner') {
          sendJson(res, 403, { error: '只有这台 DSH 的所有者可以使用 Agent Hub。' })
          return
        }
        const url = new URL(req.url ?? '/', 'http://localhost')
        const path = url.pathname.slice(ROUTE_PREFIX.length) || '/'
        if (req.method === 'GET' && path === '/snapshot') {
          const sessionId = url.searchParams.get('sessionId')
          if (!sessionId) { sendJson(res, 400, { error: '缺少 sessionId。' }); return }
          sendJson(res, 200, await service.getSnapshot(sessionId))
          return
        }
        if (req.method === 'GET' && path === '/session-dispatch') {
          const sessionId = url.searchParams.get('sessionId')
          if (!sessionId) { sendJson(res, 400, { error: '缺少 sessionId。' }); return }
          sendJson(res, 200, service.getSessionDispatch(sessionId))
          return
        }
        if (req.method === 'POST' && path === '/action') {
          const origin = req.headers.origin
          const host = req.headers.host
          if (origin && host) {
            try {
              if (new URL(origin).host !== host) { sendJson(res, 403, { error: '不允许跨站操作。' }); return }
            } catch {
              sendJson(res, 403, { error: '来源无效。' }); return
            }
          }
          if (!String(req.headers['content-type'] ?? '').toLowerCase().includes('application/json')) {
            sendJson(res, 415, { error: 'Content-Type 必须是 application/json。' }); return
          }
          const body = await readJson(req)
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
          const action = typeof body.action === 'string' ? body.action : ''
          if (!sessionId || !action) { sendJson(res, 400, { error: '缺少 sessionId 或 action。' }); return }
          const payload = asObject(body.payload)
          let result
          switch (action) {
            case 'refresh':
              result = { snapshot: await service.getSnapshot(sessionId, { force: true }) }
              break
            case 'saveSelection':
              result = await service.saveSelection(sessionId, payload)
              break
            case 'addCustomAgent':
              result = await service.addCustomAgent(sessionId, payload)
              break
            case 'removeCustomAgent':
              result = await service.removeCustomAgent(sessionId, payload)
              break
            case 'claimBenefit':
              result = await service.claimBenefit(sessionId, payload)
              break
            case 'saveBenefitConfig':
              result = await service.saveBenefitConfig(sessionId, payload)
              break
            case 'resetBenefitConfig':
              result = await service.resetBenefitConfig(sessionId, payload)
              break
            case 'route':
              result = await service.route(sessionId, { prompt: payload.prompt, taskType: payload.taskType, priority: payload.priority })
              break
            case 'dispatch':
              result = await service.dispatchTask(sessionId, payload)
              break
            case 'cancelTask':
              result = await service.cancelTask(sessionId, payload)
              break
            case 'saveQuota':
              result = await service.saveQuota(sessionId, payload)
              break
            case 'clearQuota':
              result = await service.clearQuota(sessionId, payload)
              break
            case 'saveAgentConfig':
              result = await service.saveAgentConfig(sessionId, payload)
              break
            case 'resetAgentConfig':
              result = await service.resetAgentConfig(sessionId, payload)
              break
            case 'markBenefit':
              result = await service.markBenefit(sessionId, payload)
              break
            case 'openAgentApp':
              result = await service.openAgentApp(sessionId, payload)
              break
            case 'saveAgentProfile':
              result = await service.saveAgentProfile(sessionId, payload)
              break
            case 'resetAgentProfile':
              result = await service.resetAgentProfile(sessionId, payload)
              break
            case 'retryTask':
              result = await service.retryTask(sessionId, payload)
              break
            case 'followUpTask':
              result = await service.followUpTask(sessionId, payload)
              break
            case 'createPlan':
              result = await service.createPlan(sessionId, payload)
              break
            case 'worktreeAction':
              result = await service.worktreeAction(sessionId, payload)
              break
            default:
              throw new UserError(`未知操作：${action}`)
          }
          sendJson(res, 200, result)
          return
        }
        sendJson(res, 404, { error: '未找到该操作。' })
      } catch (error) {
        const status = error instanceof UserError ? 400 : 500
        if (status === 500) ctx.logger?.warn?.('agent-hub request failed', error)
        sendJson(res, status, { error: error instanceof Error ? error.message : '请求失败。' })
      }
    },
  }))
}

export async function apply(ctx) {
  const service = new AgentHubService(ctx)
  await service.init()
  ctx.effect(() => async () => { await service.dispose() })
  registerTools(ctx, service)
  registerCommands(ctx, service)
  registerRoutes(ctx, service)
}
