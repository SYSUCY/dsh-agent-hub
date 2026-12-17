/**
 * Host-side Agent Hub service.
 *
 * Owns the small persistent ledger (manual quota calibrations, dispatched
 * tasks, opt-in benefit checkmarks) and the live child processes. The UI and
 * agent tools call exactly the same methods.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawn as spawnDetached } from 'node:child_process'
import { AGENT_CATALOG, AGENT_BY_ID, MODES, PRIORITIES, TASK_TYPES, TYPE_LABELS } from './catalog.js'
import { buildArgs, createParser, mergeUsage } from './adapters.js'
import { routeTask, normalizePriority, normalizeTaskType, resolveTaskType, classifyTask } from './router.js'
import { detectEnvironment } from './detect.js'
import { probeCodexRateLimits } from './codex-probe.js'

export class UserError extends Error {
  constructor(message, code = 'user_error') {
    super(message)
    this.name = 'UserError'
    this.code = code
  }
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])
const MAX_TASKS = 80
const MAX_PROMPT = 12000
const DETECTION_TTL_MS = 45_000
const QUOTA_PROBE_TTL_MS = 120_000
const DEFAULT_TASK_TIMEOUT_MS = 15 * 60 * 1000

const now = () => Date.now()
const clone = value => structuredClone(value)
const clip = (value, max) => {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}
const clipTail = (value, max) => {
  const text = String(value ?? '')
  return text.length > max ? `…${text.slice(-Math.max(0, max - 1))}` : text
}

export function localDateKey(at = new Date()) {
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function defaultState() {
  return {
    version: 1,
    createdAt: now(),
    updatedAt: now(),
    config: {},
    manualQuotas: {},
    tasks: [],
    benefits: {},
  }
}

function normalizeState(raw) {
  const base = defaultState()
  if (!raw || typeof raw !== 'object') return base
  return {
    ...base,
    createdAt: Number(raw.createdAt) || base.createdAt,
    updatedAt: Number(raw.updatedAt) || base.updatedAt,
    config: raw.config && typeof raw.config === 'object' ? raw.config : {},
    manualQuotas: raw.manualQuotas && typeof raw.manualQuotas === 'object' ? raw.manualQuotas : {},
    tasks: Array.isArray(raw.tasks) ? raw.tasks.filter(task => task && typeof task === 'object' && typeof task.id === 'string') : [],
    benefits: raw.benefits && typeof raw.benefits === 'object' ? raw.benefits : {},
  }
}

function deriveTitle(prompt, explicit) {
  const given = typeof explicit === 'string' ? explicit.trim() : ''
  if (given) return clip(given.replace(/\s+/g, ' '), 120)
  const first = String(prompt).split(/\r?\n/).map(line => line.replace(/^[#>*\-\d.\s]+/, '').trim()).find(Boolean) || '未命名任务'
  const sentence = first.split(/[。！？!?]/)[0].trim() || first
  return clip(sentence, 52)
}

function normalizeResetAt(value) {
  if (value === undefined || value === null || value === '') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new UserError('重置时间不是有效的日期。')
  return date.toISOString()
}

function usageTotal(usage) {
  if (!usage?.reported) return undefined
  const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0
  const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
  if (typeof usage.inputTokens !== 'number' && typeof usage.outputTokens !== 'number' && !usage.cost) return undefined
  return input + output
}

function summarizeTask(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    agentId: task.agentId,
    agentName: task.agentName,
    taskType: task.taskType,
    priority: task.priority,
    mode: task.mode,
    cwd: task.cwd,
    createdAt: task.createdAt,
    startedAt: task.startedAt ?? null,
    endedAt: task.endedAt ?? null,
    exitCode: task.exitCode ?? null,
    error: task.error ?? null,
    summary: task.summary ?? '',
    lastActivity: task.lastActivity ?? '',
    lastActivityAt: task.lastActivityAt ?? null,
    events: Array.isArray(task.events) ? task.events.slice(-10) : [],
    usage: task.usage?.reported ? task.usage : { reported: false },
    routing: task.routing ?? null,
    promptPreview: clip(task.prompt ?? '', 240),
  }
}

export class AgentHubService {
  constructor(ctx, options = {}) {
    this.ctx = ctx
    this.options = options
    const base = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
    this.statePath = options.statePath || path.join(base, 'agent-hub', 'state.json')
    this.state = defaultState()
    this.live = new Map()
    this.detectCache = null
    this.detectPromise = null
    this.autoQuotas = {}
    this.probeStates = {}
    this.probePromise = null
    this.persistTimer = null
    this.disposed = false
    this.taskTimeoutMs = Number(options.taskTimeoutMs ?? process.env.AGENT_HUB_TASK_TIMEOUT_MS) || DEFAULT_TASK_TIMEOUT_MS
    this.loadError = null
  }

  async init() {
    this._load()
    this._recoverInterrupted()
  }

  _load() {
    try {
      const text = fs.readFileSync(this.statePath, 'utf8')
      this.state = normalizeState(JSON.parse(text))
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.loadError = String(error.message ?? error)
        this.ctx.logger?.warn?.('agent-hub: could not read state; starting with an empty ledger', error)
      }
      this.state = defaultState()
    }
  }

  _recoverInterrupted() {
    let changed = false
    for (const task of this.state.tasks) {
      if (!TERMINAL.has(task.status)) {
        task.status = 'failed'
        task.endedAt = now()
        task.error = '调度台重载时任务尚未结束，进程状态无法恢复。请检查外部 Agent 或重新派发。'
        task.lastActivityAt = now()
        changed = true
      }
    }
    if (changed) this._persistSync()
  }

  _persistSync() {
    this.state.updatedAt = now()
    try {
      const dir = path.dirname(this.statePath)
      fs.mkdirSync(dir, { recursive: true })
      const temp = `${this.statePath}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), 'utf8')
      fs.renameSync(temp, this.statePath)
    } catch (error) {
      this.ctx.logger?.warn?.('agent-hub: could not persist state', error)
    }
  }

  _persistSoon(delay = 500) {
    if (this.disposed || this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      if (!this.disposed) this._persistSync()
    }, delay)
    if (typeof this.persistTimer.unref === 'function') this.persistTimer.unref()
  }

  async _ensureDetection(force = false) {
    if (!force && this.detectCache && now() - this.detectCache.refreshedAt < DETECTION_TTL_MS) return this.detectCache
    if (this.detectPromise) return this.detectPromise
    this.detectPromise = detectEnvironment(this.ctx, { overrides: this.state.config })
      .then(result => {
        this.detectCache = result
        return result
      })
      .catch(error => {
        this.ctx.logger?.warn?.('agent-hub: environment detection failed', error)
        this.detectCache = {
          refreshedAt: now(),
          executables: {},
          cliDetected: {},
          errors: Object.fromEntries(AGENT_CATALOG.map(agent => [agent.id, `检测失败：${error.message ?? error}`])),
          apps: {},
        }
        return this.detectCache
      })
      .finally(() => { this.detectPromise = null })
    return this.detectPromise
  }

  async _refreshAutoQuotas(force = false, detection = null) {
    const env = detection || await this._ensureDetection()
    const codexExecutable = env.executables?.codex || ''
    if (!codexExecutable) {
      this.autoQuotas.codex = null
      this.probeStates.codex = undefined
      return
    }
    const previous = this.probeStates.codex
    if (!force && previous && now() - previous.at < QUOTA_PROBE_TTL_MS) return
    if (this.probePromise) return this.probePromise
    this.probePromise = (async () => {
      const result = await probeCodexRateLimits(codexExecutable)
      if (this.disposed) return
      if (result.ok) {
        this.autoQuotas.codex = result
        const timeZh = new Date(result.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
        const timeEn = new Date(result.updatedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
        this.probeStates.codex = {
          at: now(), ok: true, reason: null,
          message: `已从 Codex 官方只读接口读取额度（${timeZh}）`,
          messageEn: `Read official Codex quota (read-only) at ${timeEn}`,
        }
      } else {
        this.autoQuotas.codex = null
        this.probeStates.codex = {
          at: now(), ok: false, reason: result.reason,
          message: result.message || 'Codex 官方额度暂不可用。',
          messageEn: result.reason === 'not_authenticated'
            ? 'Codex CLI is not signed in; sign in to read official quota.'
            : (result.reason === 'no_executable' ? 'Codex executable was not found.' : 'Official Codex quota is not available right now.'),
        }
      }
    })().finally(() => { this.probePromise = null })
    return this.probePromise
  }

  _taskStats(agentId) {
    const stats = { succeeded: 0, failed: 0, cancelled: 0, total: 0, reliability: 0.7 }
    for (const task of this.state.tasks) {
      if (task.agentId !== agentId) continue
      if (task.status === 'succeeded') stats.succeeded++
      else if (task.status === 'failed') stats.failed++
      else if (task.status === 'cancelled') stats.cancelled++
    }
    stats.total = stats.succeeded + stats.failed + stats.cancelled
    // A small neutral prior avoids treating "no history" as perfect or broken.
    stats.reliability = Math.max(0, Math.min(1, (stats.succeeded + 0.7 * 3) / (stats.succeeded + stats.failed + 3)))
    return stats
  }

  _quotaFor(agentId) {
    const manual = this.state.manualQuotas[agentId]
    if (manual) {
      const percent = manual.total > 0 ? Math.max(0, Math.min(100, (manual.remaining / manual.total) * 100)) : null
      const expired = Boolean(manual.resetAt) && new Date(manual.resetAt).getTime() <= now()
      return {
        kind: 'manual',
        remaining: manual.remaining,
        total: manual.total,
        unit: manual.unit,
        percent,
        primaryQuotaPercent: percent,
        exhausted: manual.remaining <= 0 && !expired,
        expired,
        resetAt: manual.resetAt ?? null,
        note: manual.note ?? '',
        updatedAt: manual.updatedAt ?? null,
        sourceLabel: '手动校准',
      }
    }
    if (agentId === 'codex' && this.autoQuotas.codex) {
      const auto = this.autoQuotas.codex
      const primary = auto.primary
      const exhausted = Boolean(auto.rateLimitReachedType) || !primary || primary.remainingPercent <= 0
      const creditsDepleted = auto.credits && auto.credits.hasCredits === false && auto.credits.unlimited !== true
      return {
        kind: 'auto',
        remaining: null,
        total: 100,
        unit: '%',
        percent: primary?.remainingPercent ?? 0,
        primaryQuotaPercent: primary?.remainingPercent ?? 0,
        exhausted: exhausted || Boolean(creditsDepleted),
        resetAt: primary?.resetsAt ?? null,
        note: '',
        updatedAt: auto.updatedAt,
        windows: auto.windows,
        planType: auto.planType,
        credits: auto.credits,
        rateLimitReachedType: auto.rateLimitReachedType,
        sourceLabel: 'Codex 官方只读',
      }
    }
    return null
  }

  _agentDto(agent, detection) {
    const id = agent.id
    const config = this.state.config[id] || {}
    const executable = detection.executables?.[id] || ''
    const app = detection.apps?.[id] || { installed: false, path: '' }
    const enabled = config.enabled !== false
    const runnable = Boolean(executable) && enabled
    const quota = this._quotaFor(id)
    const running = this.state.tasks.filter(task => task.agentId === id && task.status === 'running')
    const stats = this._taskStats(id)
    const latest = this.state.tasks.find(task => task.agentId === id)
    const probe = id === 'codex' ? this.probeStates.codex || null : null
    return {
      id,
      name: agent.name,
      vendor: agent.vendor,
      vendorEn: agent.vendorEn || agent.vendor,
      glyph: agent.glyph,
      accent: agent.accent,
      typeScores: agent.typeScores,
      strengths: Object.entries(agent.typeScores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([type]) => type),
      enabled,
      runnable,
      installed: Boolean(executable) || app.installed,
      appInstalled: app.installed,
      appPath: app.path || '',
      hasCli: Boolean(executable),
      cliInstalled: Boolean(executable),
      executable: executable || '',
      configuredExecutable: typeof config.executable === 'string' ? config.executable : '',
      extraArgs: Array.isArray(config.extraArgs) ? config.extraArgs : [],
      connectionError: detection.errors?.[id] || '',
      cliHint: agent.cliHint,
      cliHintEn: agent.cliHintEn || agent.cliHint,
      appHint: agent.appHint,
      defaultUnit: agent.defaultUnit,
      quota,
      quotaKnown: Boolean(quota && !quota.expired && typeof quota.primaryQuotaPercent === 'number'),
      primaryQuotaPercent: quota && !quota.expired ? quota.primaryQuotaPercent : null,
      quotaExhausted: Boolean(quota?.exhausted && !quota.expired),
      quotaProbe: probe,
      runningCount: running.length,
      runningTaskIds: running.map(task => task.id),
      maxConcurrent: Math.max(1, Number(config.maxConcurrent) || 1),
      taskStats: stats,
      reliability: stats.reliability,
      lastTask: latest ? {
        id: latest.id,
        title: latest.title,
        status: latest.status,
        endedAt: latest.endedAt ?? null,
        error: latest.error ?? null,
        summary: clip(latest.summary ?? '', 300),
      } : null,
      benefit: agent.benefit ? { id: agent.benefit.id, title: agent.benefit.title, docUrl: agent.benefit.docUrl } : null,
      status: running.length > 0
        ? 'running'
        : !enabled
          ? 'disabled'
          : runnable
            ? 'ready'
            : app.installed || executable
              ? 'needs-cli'
              : 'missing',
    }
  }

  _buildAgents(detection) {
    return AGENT_CATALOG.map(agent => this._agentDto(agent, detection))
  }

  _defaultCwd(sessionId) {
    try {
      const agent = this.ctx.agents?.get?.(sessionId)
      if (agent) {
        const wd = this.ctx.workingDirectory || this.ctx.get?.('workingDirectory')
        if (wd && typeof wd.get === 'function') {
          const value = wd.get(agent.session || sessionId)
          if (value) return value
        }
        if (agent.session?.header?.cwd) return agent.session.header.cwd
      }
    } catch { /* use process cwd as the last resort */ }
    return process.cwd()
  }

  _buildBenefits(agents) {
    const date = localDateKey()
    const result = []
    for (const agent of agents) {
      if (!agent.benefit) continue
      const key = `${agent.id}:${date}`
      const record = this.state.benefits[key]
      result.push({
        agentId: agent.id,
        agentName: agent.name,
        benefitId: agent.benefit.id,
        title: agent.benefit.title,
        docUrl: agent.benefit.docUrl,
        date,
        claimed: Boolean(record?.claimed),
        claimedAt: record?.claimedAt ?? null,
        appInstalled: Boolean(agent.appInstalled),
        automated: false,
      })
    }
    return result
  }

  async getSnapshot(sessionId, options = {}) {
    const force = options.force === true
    const detection = await this._ensureDetection(force)
    await this._refreshAutoQuotas(force, detection)
    const agents = this._buildAgents(detection)
    const tasks = this.state.tasks.slice(0, 60).map(summarizeTask)
    const benefits = this._buildBenefits(agents)
    const running = tasks.filter(task => task.status === 'running').length
    const quotaGroups = {}
    for (const agent of agents) {
      if (agent.quota && agent.quota.kind === 'manual' && agent.quota.total > 0 && !agent.quota.expired) {
        const unit = agent.quota.unit || agent.defaultUnit || '单位'
        const group = quotaGroups[unit] || { unit, remaining: 0, total: 0, agents: 0 }
        group.remaining += Number(agent.quota.remaining) || 0
        group.total += Number(agent.quota.total) || 0
        group.agents++
        quotaGroups[unit] = group
      }
    }
    return {
      version: 1,
      now: now(),
      today: localDateKey(),
      defaultCwd: this._defaultCwd(sessionId),
      statePath: this.statePath,
      loadError: this.loadError,
      lastDetectionAt: detection.refreshedAt,
      agents,
      tasks,
      benefits,
      summary: {
        totalAgents: agents.length,
        connectedAgents: agents.filter(agent => agent.runnable).length,
        availableAgents: agents.filter(agent => agent.enabled !== false && agent.runnable && agent.runningCount === 0 && !agent.quotaExhausted).length,
        runningTasks: running,
        calibratedAgents: agents.filter(agent => agent.quotaKnown).length,
        benefitsTotal: benefits.length,
        benefitsClaimed: benefits.filter(item => item.claimed).length,
        quotaGroups: Object.values(quotaGroups),
      },
      limits: {
        taskTimeoutMs: this.taskTimeoutMs,
        maxParallelPerAgent: 1,
        tasksStored: this.state.tasks.length,
      },
    }
  }

  async route(sessionId, input) {
    const snapshot = await this.getSnapshot(sessionId)
    return { ...routeTask(snapshot.agents, input), defaultCwd: snapshot.defaultCwd, generatedAt: now() }
  }

  _validateCwd(inputCwd, fallbackCwd) {
    const raw = String(inputCwd ?? '').trim() || fallbackCwd || process.cwd()
    let resolved
    try { resolved = path.resolve(raw.replace(/^"(.*)"$/, '$1')) } catch { throw new UserError('工作目录无效。') }
    try {
      if (!fs.statSync(resolved).isDirectory()) throw new UserError('工作目录不是文件夹。')
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError(`工作目录不存在：${resolved}`)
    }
    return resolved
  }

  async dispatchTask(sessionId, input = {}) {
    const prompt = String(input.prompt ?? input.task ?? '').trim()
    if (!prompt) throw new UserError('请先写下任务内容。')
    if (prompt.length > MAX_PROMPT) throw new UserError(`任务内容过长（最多 ${MAX_PROMPT} 个字符）。`)
    const mode = MODES.includes(input.mode) ? input.mode : 'read-only'
    const priority = normalizePriority(input.priority)
    const taskTypeInput = normalizeTaskType(input.taskType)
    const snapshot = await this.getSnapshot(sessionId)
    const routing = routeTask(snapshot.agents, { prompt, taskType: taskTypeInput, priority })
    const requestedAgentId = typeof input.agentId === 'string' && input.agentId.trim() ? input.agentId.trim() : null
    const chosenId = requestedAgentId || routing.recommendedId
    if (!chosenId) throw new UserError(routing.reasonNoEligible || '当前没有可派发的 Agent。')
    const ranked = routing.ranking.find(item => item.agentId === chosenId)
    if (!ranked) throw new UserError('找不到指定的 Agent。')
    if (!ranked.eligible) throw new UserError(`${ranked.agentName} 目前不能接单：${ranked.blockedBy.join('、')}。`)
    const agent = snapshot.agents.find(item => item.id === chosenId)
    if (!agent) throw new UserError('找不到指定的 Agent。')
    const cwd = this._validateCwd(input.cwd, snapshot.defaultCwd)
    // Validate arguments before writing a ledger entry, so a misconfigured
    // adapter produces a clear error instead of an instantly-failed task.
    let args
    try { args = buildArgs(agent.id, mode, cwd, agent.extraArgs) }
    catch (error) { throw new UserError(String(error.message ?? error)) }

    const task = {
      id: `task-${randomUUID().slice(0, 8)}`,
      title: deriveTitle(prompt, input.title),
      prompt,
      taskType: routing.taskType,
      taskTypeInferred: routing.taskTypeInferred,
      priority,
      mode,
      cwd,
      agentId: agent.id,
      agentName: agent.name,
      status: 'queued',
      createdAt: now(),
      startedAt: null,
      endedAt: null,
      exitCode: null,
      error: null,
      summary: '',
      lastActivity: '等待启动',
      lastActivityAt: now(),
      events: [{ time: now(), type: 'start', text: `准备交给 ${agent.name}${requestedAgentId ? '（手动选择）' : '（DSH 推荐）'}` }],
      usage: { reported: false },
      routing: {
        recommendedId: routing.recommendedId,
        selectedId: agent.id,
        score: ranked.score,
        manual: requestedAgentId !== null,
        taskType: routing.taskType,
        priority,
      },
    }
    this.state.tasks.unshift(task)
    this._trimTasks()
    this._persistSync()
    const started = this._startTask(task, agent, args)
    const next = await this.getSnapshot(sessionId)
    return { snapshot: next, taskId: task.id, agentId: agent.id, started, routing }
  }

  _trimTasks() {
    if (this.state.tasks.length <= MAX_TASKS) return
    for (let index = this.state.tasks.length - 1; index >= 0 && this.state.tasks.length > MAX_TASKS; index--) {
      if (TERMINAL.has(this.state.tasks[index].status)) this.state.tasks.splice(index, 1)
    }
  }

  _pushEvent(task, event) {
    const item = { time: now(), ...event, text: clip(event?.text ?? '', 500) }
    if (!Array.isArray(task.events)) task.events = []
    task.events.push(item)
    if (task.events.length > 12) task.events.splice(0, task.events.length - 12)
    task.lastActivity = item.text
    task.lastActivityAt = item.time
  }

  _startTask(task, agent, args) {
    let live
    try {
      const parser = createParser(agent.id)
      const controller = new AbortController()
      const handle = this.ctx.subprocess.spawn({
        argv: [agent.executable, ...args],
        cwd: task.cwd,
        stdio: { stdin: { data: task.prompt }, stdout: 'pipe', stderr: 'pipe' },
        graceMs: 4000,
        signal: controller.signal,
        env: { ...process.env },
      })
      live = {
        taskId: task.id,
        handle,
        controller,
        parser,
        buffer: '',
        stderrTail: '',
        finalText: '',
        assistantFallback: '',
        plainTail: '',
        errors: [],
        model: null,
        externalSessionId: null,
        usage: { reported: false },
        abortReason: null,
        abortMessage: null,
        finalized: false,
      }
      this.live.set(task.id, live)
      task.status = 'running'
      task.startedAt = now()
      this._pushEvent(task, { type: 'start', text: `已启动 ${agent.name}` })
      const timer = setTimeout(() => this._abortLive(live, 'timeout', `超过 ${Math.round(this.taskTimeoutMs / 1000)} 秒，任务已自动终止。`), this.taskTimeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
      live.timer = timer
      handle.stdout?.on('data', chunk => this._onOutput(live, String(chunk)))
      handle.stderr?.on('data', chunk => {
        live.stderrTail = clipTail(`${live.stderrTail}${String(chunk)}`, 6000)
        task.stderrTail = live.stderrTail
        this._persistSoon(1200)
      })
      handle.done.then(
        outcome => this._finishLive(live, outcome ?? null, null),
        failure => this._finishLive(live, null, failure),
      ).catch(() => {})
      return true
    } catch (error) {
      if (live?.timer) clearTimeout(live.timer)
      if (live) this.live.delete(task.id)
      task.status = 'failed'
      task.endedAt = now()
      task.error = clip(String(error.message ?? error), 1500)
      this._pushEvent(task, { type: 'error', text: `启动失败：${task.error}` })
      this._persistSync()
      return false
    }
  }

  _abortLive(live, reason, message) {
    if (!live || live.finalized) return
    if (!live.abortReason) {
      live.abortReason = reason
      live.abortMessage = message || null
    }
    try { live.handle?.terminate() } catch { /* already gone */ }
    try { live.controller?.abort(new Error(reason)) } catch { /* already aborted */ }
  }

  _onOutput(live, chunk) {
    if (live.finalized) return
    live.buffer += chunk
    let index
    while ((index = live.buffer.indexOf('\n')) >= 0) {
      const line = live.buffer.slice(0, index).replace(/\r$/, '')
      live.buffer = live.buffer.slice(index + 1)
      if (line.trim()) this._onLine(live, line)
    }
    if (live.buffer.length > 1_000_000) live.buffer = live.buffer.slice(-200_000)
  }

  _onLine(live, line) {
    const task = this.state.tasks.find(item => item.id === live.taskId)
    if (!task) return
    let parsed
    try { parsed = JSON.parse(line.trim()) } catch { parsed = null }
    if (!parsed) {
      const text = line.trim()
      live.plainTail = clipTail(`${live.plainTail}\n${text}`, 4000)
      live.assistantFallback = live.assistantFallback || text
      this._pushEvent(task, { type: 'log', text })
      this._persistSoon()
      return
    }
    const signals = live.parser.feed(JSON.stringify(parsed))
    let touched = false
    for (const signal of signals) {
      if (signal.type === 'session') { live.externalSessionId = signal.id; task.externalSessionId = signal.id }
      else if (signal.type === 'model') { live.model = signal.model; task.model = signal.model }
      else if (signal.type === 'event' && signal.event?.text) {
        this._pushEvent(task, { type: signal.event.type || 'event', text: signal.event.text })
        touched = true
      } else if (signal.type === 'final') {
        live.finalText = signal.text
      } else if (signal.type === 'assistant') {
        live.assistantFallback = signal.text
      } else if (signal.type === 'error') {
        const message = clip(String(signal.message ?? 'Agent 执行失败'), 1200)
        live.errors.push(message)
        if (live.errors.length > 6) live.errors.splice(0, live.errors.length - 6)
        this._pushEvent(task, { type: 'error', text: message })
        touched = true
      } else if (signal.type === 'usage') {
        live.usage = mergeUsage(live.usage, signal.usage, signal.mode)
        task.usage = live.usage
        touched = true
      }
    }
    if (touched) this._persistSoon()
  }

  _finishLive(live, outcome, failure) {
    if (!live || live.finalized) return
    live.finalized = true
    if (live.timer) clearTimeout(live.timer)
    if (live.buffer.trim()) this._onLine(live, live.buffer)
    live.buffer = ''
    this.live.delete(live.taskId)
    const task = this.state.tasks.find(item => item.id === live.taskId)
    if (!task) return
    if (task.status !== 'cancelled') {
      if (live.abortReason === 'cancelled') {
        task.status = 'cancelled'
        task.error = live.abortMessage || '已取消'
      } else if (live.abortReason === 'timeout') {
        task.status = 'failed'
        task.error = live.abortMessage || '任务超时，已自动终止。'
      } else if (live.abortReason === 'disposed') {
        task.status = 'cancelled'
        task.error = live.abortMessage || '调度台停止，任务已中断。'
      } else if (failure) {
        task.status = 'failed'
        task.error = clip(String(failure.message ?? failure), 1500)
      } else if (outcome?.exitCode === 0) {
        task.status = 'succeeded'
      } else {
        task.status = 'failed'
        task.error = clip(live.errors.join('; ') || live.stderrTail || `Agent 进程退出，代码 ${outcome?.exitCode ?? '未知'}`, 1500)
      }
    }
    task.exitCode = outcome?.exitCode ?? null
    task.endedAt = now()
    task.usage = live.usage.reported ? live.usage : { reported: false }
    task.finalText = live.finalText || live.assistantFallback || ''
    task.summary = clip(
      task.status === 'succeeded'
        ? (live.finalText || live.assistantFallback || live.plainTail || '任务完成，Agent 没有返回文本。')
        : (task.error || live.finalText || live.assistantFallback || live.plainTail || '任务未完成。'),
      8000,
    )
    if (task.status === 'succeeded') {
      task.error = null
      this._pushEvent(task, { type: 'result', text: '任务完成' })
    } else {
      this._pushEvent(task, { type: 'error', text: task.error || '任务未完成' })
    }
    this._persistSync()
  }

  async cancelTask(sessionId, taskId) {
    const task = this.state.tasks.find(item => item.id === taskId)
    if (!task) throw new UserError('找不到这个任务。')
    if (TERMINAL.has(task.status)) throw new UserError('这个任务已经结束。')
    const live = this.live.get(taskId)
    if (live) {
      task.status = 'cancelled'
      task.error = '用户取消'
      task.endedAt = now()
      this._pushEvent(task, { type: 'error', text: '已取消任务' })
      this._abortLive(live, 'cancelled', '用户取消')
      this._persistSync()
    } else {
      task.status = 'cancelled'
      task.error = '用户取消'
      task.endedAt = now()
      this._persistSync()
    }
    return { snapshot: await this.getSnapshot(sessionId), taskId }
  }

  async saveQuota(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    if (!AGENT_BY_ID[agentId]) throw new UserError('未知的 Agent。')
    const remaining = Number(payload.remaining)
    const total = Number(payload.total)
    if (!Number.isFinite(remaining) || remaining < 0) throw new UserError('剩余额度必须是非负数字。')
    if (!Number.isFinite(total) || total <= 0) throw new UserError('总额度必须是大于 0 的数字。')
    if (remaining > total) throw new UserError('剩余额度不能大于总额度。')
    const unit = clip(String(payload.unit ?? AGENT_BY_ID[agentId].defaultUnit ?? '').trim() || AGENT_BY_ID[agentId].defaultUnit || '单位', 24)
    const resetAt = normalizeResetAt(payload.resetAt)
    const note = clip(String(payload.note ?? '').trim(), 200)
    this.state.manualQuotas[agentId] = { remaining, total, unit, resetAt, note, updatedAt: now() }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async clearQuota(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    if (!AGENT_BY_ID[agentId]) throw new UserError('未知的 Agent。')
    delete this.state.manualQuotas[agentId]
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async saveAgentConfig(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    if (!AGENT_BY_ID[agentId]) throw new UserError('未知的 Agent。')
    const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {}
    const existing = this.state.config[agentId] || {}
    const next = { ...existing }
    if (Object.prototype.hasOwnProperty.call(patch, 'executable')) {
      if (patch.executable !== null && typeof patch.executable !== 'string') throw new UserError('可执行文件路径必须是文本。')
      const executable = String(patch.executable ?? '').trim()
      if (executable.length > 1000) throw new UserError('可执行文件路径过长。')
      next.executable = executable
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'extraArgs')) {
      let args = patch.extraArgs
      if (typeof args === 'string') args = args.split(/\r?\n/)
      if (!Array.isArray(args)) throw new UserError('额外参数必须是数组或逐行文本。')
      const parsed = args.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
      if (parsed.length > 40) throw new UserError('额外参数过多（最多 40 项）。')
      if (parsed.some(item => item.length > 1000)) throw new UserError('单条额外参数过长。')
      next.extraArgs = parsed
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) next.enabled = patch.enabled !== false
    this.state.config[agentId] = next
    this.detectCache = null
    this.probeStates.codex = undefined
    this._persistSync()
    await this._ensureDetection(true)
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async resetAgentConfig(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    if (!AGENT_BY_ID[agentId]) throw new UserError('未知的 Agent。')
    delete this.state.config[agentId]
    this.detectCache = null
    this.probeStates.codex = undefined
    this._persistSync()
    await this._ensureDetection(true)
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async markBenefit(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    const agent = AGENT_BY_ID[agentId]
    if (!agent?.benefit) throw new UserError('这个 Agent 没有登记的每日福利。')
    const date = localDateKey()
    const key = `${agentId}:${date}`
    if (payload.claimed === false) delete this.state.benefits[key]
    else this.state.benefits[key] = { claimed: true, claimedAt: now(), title: agent.benefit.title }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async openAgentApp(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId : ''
    if (!AGENT_BY_ID[agentId]) throw new UserError('未知的 Agent。')
    const detection = await this._ensureDetection(false)
    const app = detection.apps?.[agentId]
    if (!app?.installed) throw new UserError(`未检测到 ${AGENT_BY_ID[agentId].name} 桌面端。`)
    const target = app.path
    if (!target || !fs.existsSync(target)) throw new UserError(`已检测到 ${AGENT_BY_ID[agentId].name}，但没有可用于打开的应用路径。`)
    try {
      await new Promise((resolve, reject) => {
        const child = spawnDetached(target, [], { detached: true, stdio: 'ignore', windowsHide: false })
        let settled = false
        child.once('error', error => { if (!settled) { settled = true; reject(error) } })
        child.once('spawn', () => {
          if (settled) return
          settled = true
          child.unref()
          resolve()
        })
      })
    } catch (error) {
      throw new UserError(`打开 ${AGENT_BY_ID[agentId].name} 失败：${error.message ?? error}`)
    }
    return { snapshot: await this.getSnapshot(sessionId), message: `已打开 ${AGENT_BY_ID[agentId].name}。` }
  }

  compactStatus(snapshot, includeTasks = true, includeLogs = false) {
    const result = {
      today: snapshot.today,
      summary: snapshot.summary,
      defaultCwd: snapshot.defaultCwd,
      agents: snapshot.agents.map(agent => ({
        id: agent.id,
        name: agent.name,
        status: agent.status,
        runnable: agent.runnable,
        quotaKnown: agent.quotaKnown,
        quota: agent.quota ? {
          kind: agent.quota.kind,
          remaining: agent.quota.remaining,
          total: agent.quota.total,
          unit: agent.quota.unit,
          percent: agent.quota.percent,
          resetAt: agent.quota.resetAt,
          exhausted: agent.quota.exhausted,
          expired: Boolean(agent.quota.expired),
          sourceLabel: agent.quota.sourceLabel,
          windows: agent.quota.windows,
        } : null,
        quotaProbe: agent.quotaProbe,
        runningCount: agent.runningCount,
        reliability: Number(agent.reliability?.toFixed?.(2) ?? agent.reliability),
        strengths: agent.strengths,
        taskStats: { succeeded: agent.taskStats.succeeded, failed: agent.taskStats.failed, cancelled: agent.taskStats.cancelled },
        executable: agent.executable,
        connectionError: agent.connectionError,
      })),
      benefits: snapshot.benefits,
    }
    if (includeTasks) {
      result.tasks = snapshot.tasks.slice(0, 20).map(task => ({
        id: task.id,
        title: task.title,
        agentId: task.agentId,
        agentName: task.agentName,
        status: task.status,
        mode: task.mode,
        taskType: task.taskType,
        createdAt: task.createdAt,
        startedAt: task.startedAt,
        endedAt: task.endedAt,
        lastActivity: task.lastActivity,
        error: task.error,
        summary: clip(task.summary ?? '', 800),
        usage: task.usage,
        ...(includeLogs ? { events: task.events } : {}),
      }))
    }
    return result
  }

  async dispose() {
    this.disposed = true
    if (this.persistTimer) { clearTimeout(this.persistTimer); this.persistTimer = null }
    const lives = [...this.live.values()]
    for (const live of lives) this._abortLive(live, 'disposed', 'DSH 会话或调度台停止，任务已中断。')
    await Promise.allSettled(lives.map(live => new Promise(resolve => {
      const timer = setTimeout(resolve, 2000)
      Promise.resolve(live.handle?.done).then(() => { clearTimeout(timer); resolve() }, () => { clearTimeout(timer); resolve() })
    })))
    this._persistSync()
  }
}
