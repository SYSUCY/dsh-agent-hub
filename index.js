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
export const inject = ['tools', 'webServer', 'subprocess', 'agents', 'workingDirectory']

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
        return await definition.run(asObject(args), exec)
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
      description: '查看本机 Agent 的发现与勾选情况、已启用 Agent 的连接状态、额度（手动校准或官方只读，含消耗节奏 pace 与趋势 trend）、额度预警 alerts（不足 15% 或已耗尽）、今日/近 7 天本地用量 usage、最近任务执行情况与每日免费福利。只读，不会启动或取消任务。未勾选的已安装 Agent 会列在 unselectedAgents 中。',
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
        },
      },
      run: async (args, exec) => service.route(sessionIdOf(exec), { prompt: args.task, taskType: args.taskType, priority: args.priority }),
    }),
    makeTool({
      name: 'agent_hub_dispatch',
      description: '把任务派发给一个已连接的本机 Agent CLI 并立即执行。省略 agentId 时使用 DSH 推荐且当前可执行的 Agent；显式 agentId 时尊重用户选择。默认只读模式，只有 mode="workspace-write" 才允许修改工作区文件。外部 Agent 运行在 DSH 沙箱之外，请确认任务范围。',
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
          next: '查看执行进度请调用 agent_hub_status。',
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
  ]
  for (const definition of definitions) ctx.effect(() => ctx.tools.register(definition))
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
  registerRoutes(ctx, service)
}
