/**
 * Host-side Agent Hub service.
 *
 * Owns the small persistent ledger (manual quota calibrations, dispatched
 * tasks, opt-in benefit checkmarks), the user's selected-agent preferences,
 * custom CLI agents, and the live child processes. The UI and agent tools call
 * exactly the same methods.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawn as spawnDetached, spawnSync } from 'node:child_process'
import {
  AGENT_CATALOG, AGENT_BY_ID, CUSTOM_PROFILES, DISCOVERED_TYPE_SCORES,
  MODES, PRIORITIES, TASK_TYPES, TYPE_LABELS,
} from './catalog.js'
import { ADAPTERS, buildArgs, createParser, mergeUsage } from './adapters.js'
import { routeTask, normalizePriority, normalizeTaskType, resolveTaskType, classifyTask } from './router.js'
import { detectEnvironment } from './detect.js'
import { probeCodexRateLimits } from './codex-probe.js'
import { probeClaudeUsage } from './quota-probes.js'
import { probeWorkBuddyQuota, probeQoderUsage, probeZhipuQuota, probeKimiQuota } from './agent-quota-probes.js'
import { computeBalancePace, computeQuotaPace, computeQuotaTrend } from './quota-pace.js'
import { collectUsageStats, compactUsageStats } from './usage-stats.js'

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
const MAX_CUSTOM_AGENTS = 20
const DETECTION_TTL_MS = 45_000
const QUOTA_PROBE_TTL_MS = 120_000
const DEFAULT_TASK_TIMEOUT_MS = 15 * 60 * 1000

const now = () => Date.now()
const clip = (value, max) => {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}
const clipTail = (value, max) => {
  const text = String(value ?? '')
  return text.length > max ? `…${text.slice(-Math.max(0, max - 1))}` : text
}
const existsFile = candidate => {
  if (!candidate || typeof candidate !== 'string') return false
  try { return fs.statSync(candidate).isFile() } catch { return false }
}

export function localDateKey(at = new Date()) {
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function defaultState() {
  return {
    version: 2,
    createdAt: now(),
    updatedAt: now(),
    config: {},
    manualQuotas: {},
    tasks: [],
    benefits: {},
    benefitConfig: {},
    selection: { configured: false, selectedIds: [], knownIds: [] },
    customAgents: [],
    quotaHistory: {},
    agentProfiles: {},
  }
}

function normalizeState(raw) {
  const base = defaultState()
  if (!raw || typeof raw !== 'object') return base
  const selectionRaw = raw.selection && typeof raw.selection === 'object' ? raw.selection : {}
  const selectedIds = Array.isArray(selectionRaw.selectedIds)
    ? [...new Set(selectionRaw.selectedIds.filter(id => typeof id === 'string' && id))]
    : []
  const knownIds = Array.isArray(selectionRaw.knownIds)
    ? [...new Set(selectionRaw.knownIds.filter(id => typeof id === 'string' && id))]
    : []
  const customAgents = Array.isArray(raw.customAgents)
    ? raw.customAgents.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id.startsWith('custom-'))
      .map(item => ({
        id: item.id,
        name: clip(item.name ?? '自定义 Agent', 60),
        kind: item.kind === 'desktop' ? 'desktop' : 'cli',
        executable: typeof item.executable === 'string' ? item.executable : '',
        extraArgs: Array.isArray(item.extraArgs) ? item.extraArgs.filter(arg => typeof arg === 'string') : [],
        profile: Object.prototype.hasOwnProperty.call(CUSTOM_PROFILES, item.profile) ? item.profile : 'general',
        createdAt: Number(item.createdAt) || now(),
      }))
    : []
  const benefitConfig = {}
  if (raw.benefitConfig && typeof raw.benefitConfig === 'object') {
    for (const [agentId, value] of Object.entries(raw.benefitConfig)) {
      if (!value || typeof value !== 'object') continue
      const title = clip(String(value.title ?? '').trim(), 120)
      if (!title) continue
      const steps = Array.isArray(value.steps) ? value.steps.filter(step => typeof step === 'string' && step.trim()).slice(0, 12).map(step => clip(step.trim(), 500)) : []
      benefitConfig[agentId] = {
        title,
        titleEn: clip(String(value.titleEn ?? value.title ?? '').trim(), 120) || title,
        reward: clip(String(value.reward ?? '').trim(), 600),
        rewardEn: clip(String(value.rewardEn ?? value.reward ?? '').trim(), 600),
        docUrl: typeof value.docUrl === 'string' ? clip(value.docUrl.trim(), 500) : '',
        steps,
        stepsEn: Array.isArray(value.stepsEn) && value.stepsEn.length ? value.stepsEn.filter(step => typeof step === 'string' && step.trim()).slice(0, 12).map(step => clip(step.trim(), 500)) : steps,
        schedule: 'daily',
        updatedAt: Number(value.updatedAt) || now(),
      }
    }
  }
  const quotaHistory = {}
  if (raw.quotaHistory && typeof raw.quotaHistory === 'object') {
    for (const [agentId, list] of Object.entries(raw.quotaHistory)) {
      if (!Array.isArray(list)) continue
      const samples = list
        .filter(item => item && typeof item === 'object' && Number.isFinite(Number(item.t)) && Number.isFinite(Number(item.value)))
        .map(item => ({ t: Number(item.t), value: Number(item.value) }))
        .sort((a, b) => a.t - b.t)
        .slice(-96)
      if (samples.length) quotaHistory[agentId] = samples
    }
  }
  const agentProfiles = {}
  if (raw.agentProfiles && typeof raw.agentProfiles === 'object') {
    for (const [agentId, profile] of Object.entries(raw.agentProfiles)) {
      if (!profile || typeof profile !== 'object') continue
      const entry = {}
      if (typeof profile.model === 'string' && profile.model.trim()) entry.model = clip(profile.model.trim(), 60)
      if (typeof profile.notes === 'string' && profile.notes.trim()) entry.notes = clip(profile.notes.trim(), 1000)
      const mc = Number(profile.maxConcurrent)
      if (Number.isInteger(mc) && mc >= 1 && mc <= 4) entry.maxConcurrent = mc
      if (profile.typeScores && typeof profile.typeScores === 'object') {
        const scores = {}
        for (const type of TASK_TYPES) {
          const value = Number(profile.typeScores[type])
          if (Number.isFinite(value)) scores[type] = Math.max(0, Math.min(1, value))
        }
        if (Object.keys(scores).length) entry.typeScores = scores
      }
      if (Object.keys(entry).length) agentProfiles[agentId] = entry
    }
  }
  return {
    ...base,
    version: 2,
    createdAt: Number(raw.createdAt) || base.createdAt,
    updatedAt: Number(raw.updatedAt) || base.updatedAt,
    config: raw.config && typeof raw.config === 'object' ? raw.config : {},
    manualQuotas: raw.manualQuotas && typeof raw.manualQuotas === 'object' ? raw.manualQuotas : {},
    tasks: Array.isArray(raw.tasks) ? raw.tasks.filter(task => task && typeof task === 'object' && typeof task.id === 'string') : [],
    benefits: raw.benefits && typeof raw.benefits === 'object' ? raw.benefits : {},
    benefitConfig,
    selection: {
      configured: selectionRaw.configured === true,
      selectedIds,
      knownIds,
    },
    customAgents,
    quotaHistory,
    agentProfiles,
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

function normalizeArgs(input) {
  let args = input
  if (typeof args === 'string') args = args.split(/\r?\n/)
  if (!Array.isArray(args)) throw new UserError('额外参数必须是数组或逐行文本。')
  const parsed = args.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
  if (parsed.length > 40) throw new UserError('额外参数过多（最多 40 项）。')
  if (parsed.some(item => item.length > 1000)) throw new UserError('单条额外参数过长。')
  return parsed
}

function summarizeTask(task) {
  return {
    id: task.id,
    title: task.title,
    sessionId: task.sessionId ?? null,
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
    planId: task.planId ?? null,
    planKey: task.planKey ?? null,
    parentTaskId: task.parentTaskId ?? null,
    dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn : [],
    queueReason: task.queueReason ?? null,
    waitingFor: task.waitingFor ?? null,
    fallbackNeeded: task.fallbackNeeded === true,
    fallbackReason: task.fallbackReason ?? null,
    autoFallback: task.autoFallback !== false,
    maxAttempts: Number(task.maxAttempts) || 3,
    isolate: task.isolate || 'auto',
    attempts: Array.isArray(task.attempts) ? task.attempts.slice(-6) : [],
    attemptCount: Array.isArray(task.attempts) ? task.attempts.length : 0,
    worktree: task.worktree ? { branch: task.worktree.branch, path: task.worktree.path, removed: Boolean(task.worktree.removed) } : null,
    result: task.result ? {
      filesModified: Array.isArray(task.result.filesModified) ? task.result.filesModified.slice(0, 30) : [],
      filesModifiedCount: Number(task.result.filesModifiedCount) || 0,
      diffStat: task.result.diffStat || '',
      gitStatus: task.result.gitStatus || '',
    } : null,
  }
}

function benefitDto(benefit) {
  if (!benefit) return null
  return {
    id: benefit.id,
    title: benefit.title,
    titleEn: benefit.titleEn || benefit.title,
    schedule: benefit.schedule || 'daily',
    reward: benefit.reward || '',
    rewardEn: benefit.rewardEn || benefit.reward || '',
    docUrl: benefit.docUrl || '',
    steps: Array.isArray(benefit.steps) ? benefit.steps : [],
    stepsEn: Array.isArray(benefit.stepsEn) ? benefit.stepsEn : (Array.isArray(benefit.steps) ? benefit.steps : []),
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
    this.usageCache = null
    this.usagePromise = null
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
          extraApps: [],
          configDetected: {},
          configDirPaths: {},
        }
        return this.detectCache
      })
      .finally(() => { this.detectPromise = null })
    return this.detectPromise
  }

  async _refreshAutoQuotas(force = false, detection = null) {
    const env = detection || await this._ensureDetection()
    const probes = [
      {
        id: 'codex', label: 'Codex 官方只读',
        available: Boolean(env.executables?.codex),
        okZh: '已从 Codex 官方只读接口读取额度', okEn: 'Read official Codex quota (read-only) at',
        failZh: 'Codex 官方额度暂不可用。', failEn: 'Official Codex quota is not available right now.',
        run: () => probeCodexRateLimits(env.executables.codex),
      },
      {
        id: 'claude-code', label: 'Claude 官方只读',
        available: Boolean(env.executables?.['claude-code']) || Boolean(env.configDetected?.['claude-code']),
        okZh: '已从 Claude Code 官方只读接口读取额度', okEn: 'Read official Claude Code quota (read-only) at',
        failZh: 'Claude 官方额度暂不可用。', failEn: 'Official Claude Code usage is not available right now.',
        run: () => probeClaudeUsage(),
      },
      {
        id: 'workbuddy', label: 'WorkBuddy 官方只读',
        available: Boolean(env.apps?.workbuddy?.installed) || Boolean(env.configDetected?.workbuddy),
        okZh: '已从 WorkBuddy 官方只读接口读取积分', okEn: 'Read official WorkBuddy credits (read-only) at',
        failZh: 'WorkBuddy 官方积分暂不可用。', failEn: 'Official WorkBuddy credits are not available right now.',
        run: () => probeWorkBuddyQuota(),
      },
      {
        id: 'qoder', label: 'Qoder 官方只读',
        available: Boolean(env.apps?.qoder?.installed) || Boolean(env.configDetected?.qoder),
        okZh: '已读取 Qoder 官方用量', okEn: 'Read official Qoder usage at',
        failZh: 'Qoder 官方用量暂不可用。', failEn: 'Qoder usage is not available right now.',
        run: () => probeQoderUsage(),
      },
      {
        id: 'zcode', label: '智谱 Coding Plan 只读',
        available: Boolean(env.apps?.zcode?.installed) || Boolean(env.configDetected?.zcode),
        okZh: '已从智谱 Coding Plan 只读接口读取额度', okEn: 'Read Zhipu Coding Plan quota (read-only) at',
        failZh: '智谱 Coding Plan 额度暂不可用。', failEn: 'Zhipu Coding Plan quota is not available right now.',
        run: () => probeZhipuQuota(),
      },
      {
        id: 'kimi', label: 'Kimi Coding Plan 只读',
        available: Boolean(env.executables?.kimi) || Boolean(env.configDetected?.kimi),
        okZh: '已从 Kimi Coding Plan 只读接口读取额度', okEn: 'Read Kimi Coding Plan quota (read-only) at',
        failZh: 'Kimi Coding Plan 额度暂不可用。', failEn: 'Kimi Coding Plan quota is not available right now.',
        run: () => probeKimiQuota(),
      },
    ]
    const stale = id => !this.probeStates[id] || force || now() - this.probeStates[id].at >= QUOTA_PROBE_TTL_MS
    const pending = []
    for (const probe of probes) {
      if (!probe.available) {
        this.autoQuotas[probe.id] = null
        this.probeStates[probe.id] = undefined
        continue
      }
      if (stale(probe.id)) pending.push(probe)
    }
    if (pending.length === 0) return
    if (this.probePromise) return this.probePromise
    this.probePromise = (async () => {
      const timeText = ts => {
        const timeZh = new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
        const timeEn = new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
        return { timeZh, timeEn }
      }
      const settled = await Promise.allSettled(pending.map(async probe => {
        try { return { probe, result: await probe.run() } }
        catch (error) {
          return { probe, result: { ok: false, reason: 'failed', message: `${probe.failZh}（${error?.message ?? error}）`, messageEn: probe.failEn } }
        }
      }))
      if (this.disposed) return
      for (const item of settled) {
        if (item.status !== 'fulfilled') continue
        const { probe, result } = item.value
        if (result?.ok) {
          result.sourceLabel = result.sourceLabel || probe.label
          this.autoQuotas[probe.id] = result
          const { timeZh, timeEn } = timeText(result.updatedAt || now())
          this.probeStates[probe.id] = {
            at: now(), ok: true, reason: null,
            message: `${probe.okZh}（${timeZh}）`,
            messageEn: `${probe.okEn} ${timeEn}`,
          }
        } else {
          this.autoQuotas[probe.id] = null
          this.probeStates[probe.id] = {
            at: now(), ok: false, reason: result?.reason || 'failed',
            message: result?.message || probe.failZh,
            messageEn: result?.messageEn || probe.failEn || 'Official quota is not available right now.',
          }
        }
      }
      this._recordQuotaSamples()
    })().finally(() => { this.probePromise = null })
    return this.probePromise
  }

  /**
   * Append a timestamped sample of each auto-probed quota so the UI can show
   * burn rate / ETA ("按近 1 小时速度约 N 小时后耗尽"). Samples are only added
   * when the value changes and at most once a minute; history is capped.
   */
  _recordQuotaSamples() {
    const t = now()
    let changed = false
    for (const [agentId, result] of Object.entries(this.autoQuotas)) {
      if (!result || typeof result !== 'object' || result.ok === false) continue
      let value = null
      if (result.kind === 'balance') value = Number(result.remaining)
      else if (Array.isArray(result.windows) && result.windows.length) value = Number((result.primary || result.windows[0])?.remainingPercent)
      if (!Number.isFinite(value)) continue
      const list = Array.isArray(this.state.quotaHistory[agentId]) ? this.state.quotaHistory[agentId] : []
      const last = list[list.length - 1]
      const due = !last
        || (t - last.t >= 60_000 && Math.abs(last.value - value) > 1e-6)
        || t - last.t >= 6 * 60 * 60 * 1000
      if (!due) continue
      list.push({ t, value: Math.round(value * 100) / 100 })
      const cutoff = t - 7 * 24 * 60 * 60 * 1000
      this.state.quotaHistory[agentId] = list
        .filter(item => item && Number.isFinite(item.t) && Number.isFinite(item.value) && item.t >= cutoff)
        .slice(-96)
      changed = true
    }
    if (changed) this._persistSoon(1200)
  }

  _trendFor(agentId, unit) {
    return computeQuotaTrend(this.state.quotaHistory?.[agentId], { unit, nowMs: now() })
  }

  async _ensureUsage(force = false) {
    if (this.usageCache && !force && now() - this.usageCache.generatedAt < 60_000) return this.usageCache
    if (this.usagePromise) return this.usagePromise
    this.usagePromise = collectUsageStats({ force })
      .then(stats => {
        this.usageCache = stats
        return stats
      })
      .catch(error => {
        this.ctx.logger?.warn?.('agent-hub: usage stats failed', error)
        return this.usageCache
      })
      .finally(() => { this.usagePromise = null })
    return this.usagePromise
  }

  _taskStats(agentId) {
    const stats = { succeeded: 0, failed: 0, cancelled: 0, total: 0, reliability: 0.7, byType: {}, avgDurationMs: null }
    let durationSum = 0
    let durationCount = 0
    for (const task of this.state.tasks) {
      if (task.agentId !== agentId) continue
      const type = task.taskType || 'general'
      if (task.status === 'succeeded' || task.status === 'failed') {
        const bucket = stats.byType[type] || { succeeded: 0, failed: 0 }
        if (task.status === 'succeeded') bucket.succeeded++
        else bucket.failed++
        stats.byType[type] = bucket
        if (task.startedAt && task.endedAt && task.endedAt >= task.startedAt) {
          durationSum += task.endedAt - task.startedAt
          durationCount++
        }
      }
      if (task.status === 'succeeded') stats.succeeded++
      else if (task.status === 'failed') stats.failed++
      else if (task.status === 'cancelled') stats.cancelled++
    }
    stats.total = stats.succeeded + stats.failed + stats.cancelled
    // A small neutral prior avoids treating "no history" as perfect or broken.
    stats.reliability = Math.max(0, Math.min(1, (stats.succeeded + 0.7 * 3) / (stats.succeeded + stats.failed + 3)))
    stats.avgDurationMs = durationCount ? Math.round(durationSum / durationCount) : null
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
    const autoProbe = this.autoQuotas[agentId]
    if (autoProbe && typeof autoProbe === 'object') {
      if (autoProbe.kind === 'balance') {
        return {
          kind: 'auto-balance',
          remaining: autoProbe.remaining,
          total: autoProbe.total,
          unit: autoProbe.unit || '积分',
          percent: autoProbe.percent,
          primaryQuotaPercent: autoProbe.percent,
          exhausted: Boolean(autoProbe.exhausted),
          expired: false,
          resetAt: autoProbe.resetAt ?? null,
          note: autoProbe.planName ? String(autoProbe.planName) : '',
          updatedAt: autoProbe.updatedAt ?? null,
          planName: autoProbe.planName || null,
          unlimited: Boolean(autoProbe.unlimited),
          isPaid: Boolean(autoProbe.isPaid),
          fromCache: Boolean(autoProbe.fromCache),
          sourceLabel: autoProbe.sourceLabel || '官方只读',
          pace: computeBalancePace({
            remaining: autoProbe.remaining,
            total: autoProbe.total,
            resetsAt: autoProbe.resetAt ?? null,
            nowMs: now(),
            queriedAt: autoProbe.updatedAt ?? null,
          }),
          trend: this._trendFor(agentId, autoProbe.unit || '积分'),
        }
      }
      if (Array.isArray(autoProbe.windows) && autoProbe.windows.length) {
        const primary = autoProbe.primary || autoProbe.windows[0]
        const exhausted = Boolean(autoProbe.rateLimitReachedType) || !primary || primary.remainingPercent <= 0
        const creditsDepleted = autoProbe.credits && autoProbe.credits.hasCredits === false && autoProbe.credits.unlimited !== true
        const windows = autoProbe.windows.map(item => ({
          ...item,
          pace: computeQuotaPace({
            remainingPercent: item.remainingPercent,
            utilizationPercent: item.utilizationPercent,
            resetsAt: item.resetsAt,
            windowDurationMins: item.windowDurationMins,
            nowMs: now(),
            queriedAt: autoProbe.updatedAt ?? null,
          }),
        }))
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
          updatedAt: autoProbe.updatedAt,
          windows,
          pace: windows[0]?.pace ?? null,
          trend: this._trendFor(agentId, '%'),
          planType: autoProbe.planType,
          credits: autoProbe.credits,
          rateLimitReachedType: autoProbe.rateLimitReachedType,
          sourceLabel: autoProbe.sourceLabel || '官方只读',
        }
      }
    }
    return null
  }

  _agentDefs(detection) {
    const defs = AGENT_CATALOG.map(agent => ({ ...agent, source: 'builtin', custom: false }))
    for (const custom of this.state.customAgents) {
      const isDesktop = custom.kind === 'desktop'
      defs.push({
        id: custom.id,
        name: custom.name,
        vendor: '自定义',
        vendorEn: 'Custom',
        glyph: (custom.name || 'C').trim().slice(0, 1).toUpperCase() || 'C',
        accent: '#0ea5e9',
        typeScores: CUSTOM_PROFILES[custom.profile] || CUSTOM_PROFILES.general,
        cliCommands: [],
        appExeNames: [],
        appNames: null,
        appHint: custom.name,
        cliHint: isDesktop
          ? '自定义桌面应用：仅支持打开应用与记录福利，不进入自动派发'
          : '自定义 CLI：提示词经 stdin 传入，额外参数按「设置」里的列表原样传递',
        cliHintEn: isDesktop
          ? 'Custom desktop app: open-only, not part of automatic dispatch'
          : 'Custom CLI: prompt is passed through stdin; extra arguments are passed as-is',
        defaultUnit: '次',
        quotaPeriod: 'monthly',
        source: 'custom',
        custom: true,
        kind: custom.kind === 'desktop' ? 'desktop' : 'cli',
        profile: custom.profile || 'general',
        executable: custom.executable || '',
        extraArgs: Array.isArray(custom.extraArgs) ? custom.extraArgs : [],
      })
    }
    for (const extra of detection.extraApps || []) {
      defs.push({
        id: extra.id,
        name: extra.name,
        vendor: '桌面应用',
        vendorEn: 'Desktop app',
        glyph: String(extra.name || 'A').trim().slice(0, 1).toUpperCase() || 'A',
        accent: '#64748b',
        typeScores: DISCOVERED_TYPE_SCORES,
        cliCommands: [],
        appExeNames: [],
        appNames: null,
        appHint: extra.name,
        cliHint: '从桌面快捷方式自动发现，未内置无头 CLI 适配器；可勾选并打开应用',
        cliHintEn: 'Discovered from a desktop shortcut; no built-in headless adapter. Select it to keep and open it.',
        defaultUnit: '次',
        quotaPeriod: 'monthly',
        source: 'discovered',
        custom: false,
        discovered: true,
        appPath: extra.path || '',
      })
    }
    return defs
  }

  _executableFor(def, detection, config) {
    if (def.source === 'custom') {
      if (def.kind === 'desktop') return ''
      return existsFile(def.executable) ? def.executable : ''
    }
    if (def.source === 'discovered') return ''
    const override = typeof config.executable === 'string' ? config.executable.trim() : ''
    if (override) return existsFile(override) ? override : ''
    return detection.executables?.[def.id] || ''
  }

  _appFor(def, detection) {
    if (def.source === 'custom') {
      if (def.kind === 'desktop') return { installed: existsFile(def.executable), path: def.executable || '' }
      return { installed: false, path: '' }
    }
    if (def.source === 'discovered') return { installed: true, path: def.appPath || '' }
    return detection.apps?.[def.id] || { installed: false, path: '' }
  }

  /**
   * Effective daily-benefit definition for an agent: built-in metadata merged
   * with the user's local override, or a user-created benefit when the agent
   * has no built-in one. This is what makes perks configurable/correctable.
   */
  _effectiveBenefit(def) {
    const override = this.state.benefitConfig[def.id]
    const base = benefitDto(def.benefit) || {
      id: `custom-${def.id}`,
      title: '',
      titleEn: '',
      schedule: 'daily',
      reward: '',
      rewardEn: '',
      docUrl: '',
      steps: [],
      stepsEn: [],
    }
    if (!override) {
      if (!def.benefit) return null
      return { ...base, customized: false, hasDefault: true }
    }
    const steps = override.steps?.length ? override.steps : base.steps
    return {
      id: base.id,
      title: override.title || base.title,
      titleEn: override.titleEn || base.titleEn || override.title || base.title,
      schedule: 'daily',
      reward: override.reward || base.reward,
      rewardEn: override.rewardEn || base.rewardEn || override.reward || base.reward,
      docUrl: override.docUrl !== undefined ? override.docUrl : base.docUrl,
      steps,
      stepsEn: override.stepsEn?.length ? override.stepsEn : (steps.length ? steps : base.stepsEn),
      customized: true,
      hasDefault: Boolean(def.benefit),
    }
  }

  _agentDto(def, detection) {
    const id = def.id
    const config = this.state.config[id] || {}
    const agentProfile = this.state.agentProfiles[id] || {}
    const typeScores = { ...(def.typeScores || {}), ...(agentProfile.typeScores || {}) }
    const executable = this._executableFor(def, detection, config)
    const app = this._appFor(def, detection)
    const enabled = config.enabled !== false
    const dispatchSupported = def.source === 'custom' ? def.kind !== 'desktop' : (def.source === 'builtin' && Boolean(ADAPTERS[id]))
    const runnable = Boolean(executable) && enabled && dispatchSupported
    const configTrace = Boolean(detection.configDetected?.[id]) && def.source === 'builtin'
    const installed = Boolean(executable) || app.installed || configTrace
    const cliCapable = def.source === 'builtin' && Array.isArray(def.cliCommands) && def.cliCommands.length > 0
    const selectionConfigured = this.state.selection.configured === true
    const selected = selectionConfigured ? this.state.selection.selectedIds.includes(id) : installed
    const isNew = selectionConfigured && installed && !this.state.selection.knownIds.includes(id)
    const quota = this._quotaFor(id)
    const running = this.state.tasks.filter(task => task.agentId === id && task.status === 'running')
    const stats = this._taskStats(id)
    const latest = this.state.tasks.find(task => task.agentId === id)
    const probe = this.probeStates[id] || null
    const extraArgs = def.source === 'custom'
      ? (Array.isArray(config.extraArgs) ? normalizeArgsSafe(config.extraArgs) : (def.extraArgs || []))
      : (Array.isArray(config.extraArgs) ? config.extraArgs : [])
    let connectionError = detection.errors?.[id] || ''
    if (def.source === 'custom' && !installed) connectionError = `自定义${def.kind === 'desktop' ? '应用' : '可执行文件'}不存在：${def.executable || '（未填写）'}`
    let status
    if (running.length > 0) status = 'running'
    else if (!enabled) status = 'disabled'
    else if (runnable) status = 'ready'
    else if (installed) status = dispatchSupported ? 'needs-cli' : (executable ? 'needs-adapter' : (cliCapable ? 'needs-cli' : 'desktop-only'))
    else status = 'missing'
    return {
      id,
      name: def.name,
      vendor: def.vendor || '',
      vendorEn: def.vendorEn || def.vendor || '',
      glyph: def.glyph,
      accent: def.accent,
      typeScores,
      strengths: Object.entries(typeScores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([type]) => type),
      source: def.source || 'builtin',
      custom: Boolean(def.custom),
      customKind: def.source === 'custom' ? (def.kind || 'cli') : null,
      discovered: Boolean(def.discovered),
      profile: def.profile || null,
      selected,
      isNew,
      enabled,
      runnable,
      dispatchSupported,
      desktopOnly: installed && !dispatchSupported && !executable && !cliCapable,
      unadaptedCli: Boolean(executable) && !dispatchSupported,
      configDetected: configTrace,
      installed,
      appInstalled: app.installed,
      appPath: app.path || '',
      hasCli: Boolean(executable),
      cliInstalled: Boolean(executable),
      executable: executable || '',
      configuredExecutable: typeof config.executable === 'string' ? config.executable : '',
      extraArgs,
      connectionError,
      cliHint: def.cliHint || '',
      cliHintEn: def.cliHintEn || def.cliHint || '',
      appHint: def.appHint || '',
      defaultUnit: def.defaultUnit || '次',
      quotaPeriod: def.quotaPeriod || 'monthly',
      quota,
      quotaKnown: Boolean(quota && !quota.expired && typeof quota.primaryQuotaPercent === 'number'),
      primaryQuotaPercent: quota && !quota.expired ? quota.primaryQuotaPercent : null,
      quotaExhausted: Boolean(quota?.exhausted && !quota.expired),
      quotaProbe: probe,
      runningCount: running.length,
      runningTaskIds: running.map(task => task.id),
      maxConcurrent: Math.max(1, Math.min(4, Number(agentProfile.maxConcurrent || config.maxConcurrent) || 1)),
      model: agentProfile.model || '',
      dispatchNotes: agentProfile.notes || '',
      profileCustomized: Boolean(Object.keys(agentProfile).length),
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
      benefit: this._effectiveBenefit(def),
      status,
    }
  }

  _buildAllAgents(detection) {
    return this._agentDefs(detection).map(def => this._agentDto(def, detection))
  }

  _findDef(id, detection) {
    return this._agentDefs(detection).find(def => def.id === id) || null
  }

  async _requireDef(agentId) {
    const id = typeof agentId === 'string' ? agentId.trim() : ''
    const detection = await this._ensureDetection(false)
    const def = id ? this._findDef(id, detection) : null
    if (!def) throw new UserError('未知的 Agent。')
    return { def, detection }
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

  _buildBenefits(activeAgents) {
    const date = localDateKey()
    const result = []
    for (const agent of activeAgents) {
      if (!agent.benefit) continue
      const key = `${agent.id}:${date}`
      const record = this.state.benefits[key] || {}
      result.push({
        agentId: agent.id,
        agentName: agent.name,
        benefitId: agent.benefit.id,
        title: agent.benefit.title,
        titleEn: agent.benefit.titleEn || agent.benefit.title,
        schedule: agent.benefit.schedule || 'daily',
        reward: agent.benefit.reward || '',
        rewardEn: agent.benefit.rewardEn || agent.benefit.reward || '',
        docUrl: agent.benefit.docUrl || '',
        steps: agent.benefit.steps || [],
        stepsEn: agent.benefit.stepsEn || agent.benefit.steps || [],
        date,
        claimed: Boolean(record.claimed),
        claimedAt: record.claimedAt ?? null,
        openedAt: record.openedAt ?? null,
        appInstalled: Boolean(agent.appInstalled),
        appPath: agent.appPath || '',
        customized: Boolean(agent.benefit.customized),
        hasDefault: agent.benefit.hasDefault !== false,
        claimMode: 'assist-open',
        automated: false,
      })
    }
    return result
  }

  async getSnapshot(sessionId, options = {}) {
    const force = options.force === true
    const detection = await this._ensureDetection(force)
    await this._refreshAutoQuotas(force, detection)
    const usage = await this._ensureUsage(force)
    const allAgents = this._buildAllAgents(detection)
    const agents = allAgents.filter(agent => agent.selected)
    const tasks = this.state.tasks.slice(0, 60).map(summarizeTask)
    const benefits = this._buildBenefits(agents)
    const running = tasks.filter(task => task.status === 'running').length
    const queued = tasks.filter(task => task.status === 'queued').length
    const quotaGroups = {}
    const alerts = []
    for (const agent of agents) {
      if (agent.quota && agent.quota.kind === 'manual' && agent.quota.total > 0 && !agent.quota.expired) {
        const unit = agent.quota.unit || agent.defaultUnit || '单位'
        const group = quotaGroups[unit] || { unit, remaining: 0, total: 0, agents: 0 }
        group.remaining += Number(agent.quota.remaining) || 0
        group.total += Number(agent.quota.total) || 0
        group.agents++
        quotaGroups[unit] = group
      }
      if (agent.quotaKnown && typeof agent.primaryQuotaPercent === 'number') {
        if (agent.quotaExhausted) {
          alerts.push({ type: 'exhausted', agentId: agent.id, agentName: agent.name, percent: agent.primaryQuotaPercent, unit: agent.quota.unit || '' })
        } else if (agent.primaryQuotaPercent <= 15) {
          alerts.push({ type: 'low-quota', agentId: agent.id, agentName: agent.name, percent: agent.primaryQuotaPercent, unit: agent.quota.unit || '' })
        }
      }
    }
    const usageTotals = usage?.totals || null
    return {
      version: 2,
      now: now(),
      today: localDateKey(),
      defaultCwd: this._defaultCwd(sessionId),
      statePath: this.statePath,
      loadError: this.loadError,
      lastDetectionAt: detection.refreshedAt,
      agents,
      allAgents,
      selection: {
        configured: this.state.selection.configured === true,
        selectedIds: agents.map(agent => agent.id),
        knownIds: [...(this.state.selection.knownIds || [])],
      },
      tasks,
      benefits,
      alerts,
      usage: usage ? compactUsageStats(usage) : null,
      summary: {
        totalAgents: agents.length,
        selectedAgents: agents.length,
        installedDiscovered: allAgents.filter(agent => agent.installed).length,
        catalogAgents: allAgents.length,
        connectedAgents: agents.filter(agent => agent.runnable).length,
        availableAgents: agents.filter(agent => agent.enabled !== false && agent.runnable && agent.runningCount === 0 && !agent.quotaExhausted).length,
        unselectedInstalled: allAgents.filter(agent => agent.installed && !agent.selected).length,
        newAgents: allAgents.filter(agent => agent.isNew).length,
        dailyBenefitAgents: allAgents.filter(agent => agent.benefit && agent.installed).length,
        runningTasks: running,
        queuedTasks: queued,
        calibratedAgents: agents.filter(agent => agent.quotaKnown).length,
        lowQuotaAgents: agents.filter(agent => agent.quotaKnown && !agent.quotaExhausted && agent.primaryQuotaPercent <= 15).length,
        exhaustedAgents: agents.filter(agent => agent.quotaExhausted).length,
        alerts: alerts.length,
        todayTokens: usageTotals?.today?.total ?? 0,
        weekTokens: usageTotals?.week?.total ?? 0,
        todayCredits: usageTotals?.today?.credits ?? 0,
        benefitsTotal: benefits.length,
        benefitsClaimed: benefits.filter(item => item.claimed).length,
        benefitsOpened: benefits.filter(item => item.openedAt).length,
        quotaGroups: Object.values(quotaGroups),
      },
      limits: {
        taskTimeoutMs: this.taskTimeoutMs,
        maxParallelPerAgent: 1,
        tasksStored: this.state.tasks.length,
        maxCustomAgents: MAX_CUSTOM_AGENTS,
      },
    }
  }

  async getUsage(sessionId, options = {}) {
    const stats = await this._ensureUsage(options.force === true)
    return stats ? compactUsageStats(stats) : { today: localDateKey(), totals: null, agents: [], note: '暂时无法统计本机会话日志。' }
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

  _normalizeIsolate(value, mode) {
    if (value === true) return 'worktree'
    if (value === false || value === 'none' || value === 'off') return 'none'
    if (value === 'worktree' || value === 'auto') return value
    return 'auto'
  }

  _buildTaskRecord(fields) {
    const t = now()
    return {
      id: fields.id || `task-${randomUUID().slice(0, 8)}`,
      title: fields.title,
      prompt: fields.prompt,
      taskType: fields.taskType,
      taskTypeInferred: Boolean(fields.taskTypeInferred),
      priority: fields.priority,
      mode: fields.mode,
      cwd: fields.cwd,
      baseCwd: fields.baseCwd || fields.cwd,
      agentId: fields.agentId,
      agentName: fields.agentName,
      status: 'queued',
      createdAt: t,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      error: null,
      summary: '',
      lastActivity: fields.initialActivity || '等待启动',
      lastActivityAt: t,
      events: [{ time: t, type: 'start', text: fields.initialActivity || `准备交给 ${fields.agentName}` }],
      usage: { reported: false },
      routing: fields.routing || null,
      dependsOn: Array.isArray(fields.dependsOn) ? fields.dependsOn : [],
      parentTaskId: fields.parentTaskId || null,
      planId: fields.planId || null,
      planKey: fields.planKey || null,
      sessionId: typeof fields.sessionId === 'string' && fields.sessionId ? fields.sessionId : null,
      attempts: [],
      maxAttempts: Math.max(1, Math.min(4, Number(fields.maxAttempts) || 3)),
      autoFallback: fields.autoFallback !== false,
      fallbackChain: Array.isArray(fields.fallbackChain) ? fields.fallbackChain : [],
      fallbackNeeded: false,
      fallbackReason: null,
      excludedAgents: [],
      queueReason: null,
      waitingFor: null,
      isolate: fields.isolate || 'auto',
      timeoutMs: Math.max(0, Number(fields.timeoutMs) || 0),
      worktree: fields.worktree || null,
      result: null,
    }
  }

  _promptForTask(task, agent) {
    const parts = []
    if (agent.dispatchNotes) {
      parts.push(`[Agent Hub 调度说明 · ${agent.name}]\n${agent.dispatchNotes}\n[/调度说明]`)
    }
    if (task.parentTaskId) {
      const parent = this.state.tasks.find(item => item.id === task.parentTaskId)
      if (parent) {
        parts.push(`[承接上一任务 · ${parent.title}]\n上一轮结论：\n${clip(parent.summary || parent.error || '（无摘要）', 1500)}\n请在此基础上继续完成下面的新要求，不要重复已完成的工作。`)
      }
    }
    parts.push(task.prompt)
    return parts.join('\n\n')
  }

  _resolveDependencies(ids) {
    const list = Array.isArray(ids) ? ids : []
    const out = []
    for (const id of list) {
      if (typeof id !== 'string' || !id.trim()) continue
      const dep = this.state.tasks.find(task => task.id === id.trim())
      if (!dep) throw new UserError(`依赖的任务不存在：${id}`)
      out.push(dep.id)
    }
    return [...new Set(out)]
  }

  _git(cwd, args) {
    try {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
      return {
        ok: result.status === 0,
        status: result.status,
        stdout: String(result.stdout || ''),
        stderr: String(result.stderr || ''),
        error: result.error ? String(result.error.message || result.error) : '',
      }
    } catch (error) {
      return { ok: false, status: null, stdout: '', stderr: '', error: String(error.message ?? error) }
    }
  }

  _gitSnapshot(cwd) {
    const inside = this._git(cwd, ['rev-parse', '--show-toplevel'])
    if (!inside.ok) return null
    const status = this._git(cwd, ['status', '--porcelain'])
    if (!status.ok) return null
    return { root: inside.stdout.trim(), lines: status.stdout.split(/\r?\n/).filter(Boolean) }
  }

  _parseGitStatus(lines) {
    const files = []
    for (const line of lines) {
      if (!line || line.length < 4) continue
      let file = line.slice(3).trim()
      const arrow = file.indexOf(' -> ')
      if (arrow >= 0) file = file.slice(arrow + 4)
      if (file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1)
      if (file) files.push(file)
    }
    return [...new Set(files)]
  }

  _ensureWorktree(task) {
    if (task.worktree && task.worktree.path && fs.existsSync(task.worktree.path)) {
      task.worktree.removed = false
      return task.worktree
    }
    const repo = this._git(task.baseCwd || task.cwd, ['rev-parse', '--show-toplevel'])
    if (!repo.ok) throw new UserError('这个任务要求隔离工作区，但工作目录不在 git 仓库内。')
    const repoRoot = repo.stdout.trim()
    const base = path.join(path.dirname(this.statePath), 'worktrees')
    fs.mkdirSync(base, { recursive: true })
    const worktreePath = path.join(base, `${path.basename(repoRoot)}-${task.id}`)
    const branch = (task.worktree && task.worktree.branch) || `agent-hub/${task.id}`
    if (fs.existsSync(worktreePath)) {
      task.worktree = { repoRoot, path: worktreePath, branch, createdAt: task.worktree?.createdAt || now(), removed: false }
      return task.worktree
    }
    const existsBranch = this._git(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
    const add = existsBranch.ok
      ? this._git(repoRoot, ['worktree', 'add', worktreePath, branch])
      : this._git(repoRoot, ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'])
    if (!add.ok) {
      throw new UserError(`创建隔离工作区失败：${(add.stderr || add.error || 'git worktree add 失败').trim()}`)
    }
    task.worktree = { repoRoot, path: worktreePath, branch, createdAt: now(), removed: false }
    return task.worktree
  }

  _collectResult(task, live) {
    let filesModified = []
    let gitStatus = ''
    let diffStat = ''
    const wt = task.worktree
    const cwd = wt && wt.path ? wt.path : task.cwd
    if (wt && wt.path) {
      const st = this._git(cwd, ['status', '--porcelain'])
      if (st.ok) {
        const lines = st.stdout.split(/\r?\n/).filter(Boolean)
        filesModified = this._parseGitStatus(lines)
        gitStatus = lines.slice(0, 30).join('\n')
      }
      const diff = this._git(cwd, ['diff', '--stat', 'HEAD'])
      if (diff.ok) diffStat = clip(diff.stdout.trim(), 2000)
    } else if (live && live.preGit) {
      const post = this._gitSnapshot(task.cwd)
      if (post) {
        const before = new Set(live.preGit.lines)
        const changed = post.lines.filter(line => !before.has(line))
        filesModified = this._parseGitStatus(changed)
        gitStatus = changed.slice(0, 30).join('\n')
      }
    }
    const result = {
      filesModified: filesModified.slice(0, 50),
      filesModifiedCount: filesModified.length,
      gitStatus: clip(gitStatus, 1500),
      diffStat: clip(diffStat, 2000),
    }
    if (task.worktree) result.worktree = { branch: task.worktree.branch, path: task.worktree.path, removed: Boolean(task.worktree.removed) }
    return result
  }

  _pickFallbackAgent(task, allAgents) {
    const tried = new Set([...(task.attempts || []).map(attempt => attempt.agentId), ...(task.excludedAgents || [])])
    const eligible = agent => agent && !tried.has(agent.id) && agent.enabled !== false && agent.runnable && !agent.quotaExhausted
    for (const id of task.fallbackChain || []) {
      const agent = allAgents.find(item => item.id === id)
      if (eligible(agent)) return agent
    }
    const routing = routeTask(allAgents, { prompt: task.prompt, taskType: task.taskType, priority: task.priority, allowQueue: true })
    for (const item of routing.ranking) {
      if (!item.eligible || tried.has(item.agentId)) continue
      const agent = allAgents.find(entry => entry.id === item.agentId)
      if (eligible(agent)) return agent
    }
    return null
  }

  _scheduleDrain() {
    if (this.disposed || this.drainScheduled) return
    this.drainScheduled = true
    const timer = setTimeout(() => {
      this.drainScheduled = false
      this._drainQueue().catch(error => this.ctx.logger?.warn?.('agent-hub: drain queue failed', error))
    }, 0)
    if (typeof timer.unref === 'function') timer.unref()
  }

  async _drainQueue() {
    if (this.draining) { this.drainAgain = true; return this.drainPromise }
    this.draining = true
    this.drainPromise = (async () => {
      do {
        this.drainAgain = false
        let detection
        try { detection = await this._ensureDetection(false) } catch { detection = null }
        if (!detection) break
        const allAgents = this._buildAllAgents(detection)
        const selectedAgents = allAgents.filter(agent => agent.selected)
        const byId = new Map(selectedAgents.map(agent => [agent.id, agent]))
        let changed = false
        const ordered = [...this.state.tasks].reverse()
        for (const task of ordered) {
          if (task.status !== 'queued') continue
          // dependencies
          if (Array.isArray(task.dependsOn) && task.dependsOn.length) {
            const deps = task.dependsOn.map(id => this.state.tasks.find(item => item.id === id)).filter(Boolean)
            const failedDep = deps.find(dep => dep.status === 'failed' || dep.status === 'cancelled' || dep.status === 'blocked')
            if (failedDep) {
              task.status = 'blocked'
              task.endedAt = now()
              task.error = `前置任务未完成：${failedDep.title}（${failedDep.status}）`
              task.queueReason = null
              task.waitingFor = null
              this._pushEvent(task, { type: 'error', text: task.error })
              changed = true
              continue
            }
            const pending = deps.filter(dep => dep.status !== 'succeeded')
            if (pending.length) {
              task.queueReason = 'waiting-deps'
              task.waitingFor = pending.map(dep => ({ id: dep.id, title: dep.title }))
              continue
            }
            task.waitingFor = null
          }
          // automatic fallback assignment after a failed attempt
          if (task.fallbackNeeded) {
            const candidate = this._pickFallbackAgent(task, selectedAgents)
            if (!candidate) {
              task.status = 'failed'
              task.fallbackNeeded = false
              task.endedAt = now()
              task.queueReason = null
              task.error = clip(`${task.fallbackReason || '执行失败'}（没有更多可改派的候选 Agent）`, 1500)
              this._pushEvent(task, { type: 'error', text: task.error })
              changed = true
              continue
            }
            const previousName = task.agentName
            const previousReason = task.fallbackReason || '上一轮执行失败'
            task.agentId = candidate.id
            task.agentName = candidate.name
            task.error = null
            task.endedAt = null
            task.exitCode = null
            task.summary = ''
            task.fallbackNeeded = false
            task.fallbackReason = null
            task.queueReason = null
            if (task.routing) task.routing.selectedId = candidate.id
            this._pushEvent(task, { type: 'event', text: `自动改派：${previousName}（${clip(previousReason, 80)}）→ ${candidate.name}` })
            changed = true
          }
          let agent = byId.get(task.agentId)
          if (!agent) {
            task.status = 'failed'
            task.endedAt = now()
            task.error = '找不到任务指定的 Agent（可能已取消勾选或删除）。'
            task.queueReason = null
            this._pushEvent(task, { type: 'error', text: task.error })
            changed = true
            continue
          }
          if (!agent.runnable || agent.quotaExhausted || agent.enabled === false) {
            const reason = agent.enabled === false ? `${agent.name} 已停用`
              : agent.quotaExhausted ? `${agent.name} 额度已耗尽`
                : `${agent.name} 当前不可派发`
            const blockedName = agent.name
            task.excludedAgents = [...new Set([...(task.excludedAgents || []), agent.id])]
            const candidate = task.autoFallback !== false && (task.attempts || []).length < (Number(task.maxAttempts) || 1)
              ? this._pickFallbackAgent(task, selectedAgents)
              : null
            if (candidate) {
              task.agentId = candidate.id
              task.agentName = candidate.name
              if (task.routing) task.routing.selectedId = candidate.id
              this._pushEvent(task, { type: 'event', text: `自动改派：${blockedName}（${reason}）→ ${candidate.name}` })
              agent = candidate
              changed = true
            } else {
              task.status = 'failed'
              task.endedAt = now()
              task.error = `${reason}，且没有其他可改派的候选 Agent。`
              task.queueReason = null
              this._pushEvent(task, { type: 'error', text: task.error })
              changed = true
              continue
            }
          }
          const running = this.state.tasks.filter(item => item.agentId === agent.id && item.status === 'running').length
          if (running >= agent.maxConcurrent) {
            if (task.queueReason !== 'agent-busy') { task.queueReason = 'agent-busy'; changed = true }
            continue
          }
          task.queueReason = null
          task.agentName = agent.name
          this._startTask(task, agent)
          changed = true
        }
        if (changed) this._persistSync()
      } while (this.drainAgain)
    })().finally(() => { this.draining = false; this.drainPromise = null })
    return this.drainPromise
  }

  async dispatchTask(sessionId, input = {}) {
    const prompt = String(input.prompt ?? input.task ?? '').trim()
    if (!prompt) throw new UserError('请先写下任务内容。')
    if (prompt.length > MAX_PROMPT) throw new UserError(`任务内容过长（最多 ${MAX_PROMPT} 个字符）。`)
    const mode = MODES.includes(input.mode) ? input.mode : 'read-only'
    const priority = normalizePriority(input.priority)
    const taskTypeInput = normalizeTaskType(input.taskType)
    const queue = input.queue !== false
    const snapshot = await this.getSnapshot(sessionId)
    const routing = routeTask(snapshot.agents, { prompt, taskType: taskTypeInput, priority, allowQueue: queue })
    const requestedAgentId = typeof input.agentId === 'string' && input.agentId.trim() ? input.agentId.trim() : null
    const chosenId = requestedAgentId || routing.recommendedId
    if (!chosenId) {
      if (!this.state.selection.configured && snapshot.agents.length === 0) {
        throw new UserError('本机还没有检测到可用的 Agent。请先在 Agent Hub 的「Agent 管理」里添加或勾选。')
      }
      const all = snapshot.allAgents || []
      const unselected = all.find(agent => agent.id === requestedAgentId && !agent.selected)
      if (unselected) throw new UserError(`${unselected.name} 未启用。请先在右侧栏「Agent 管理」里勾选它。`)
      throw new UserError(routing.reasonNoEligible || '当前没有可派发的 Agent。')
    }
    const ranked = routing.ranking.find(item => item.agentId === chosenId)
    if (!ranked) {
      const known = (snapshot.allAgents || []).find(agent => agent.id === chosenId)
      if (known && !known.selected) throw new UserError(`${known.name} 未启用。请先在右侧栏「Agent 管理」里勾选它。`)
      throw new UserError('找不到指定的 Agent。')
    }
    if (!ranked.eligible) throw new UserError(`${ranked.agentName} 目前不能接单：${ranked.blockedBy.join('、')}。`)
    const agent = snapshot.agents.find(item => item.id === chosenId)
    if (!agent) throw new UserError('找不到指定的 Agent。')
    const cwd = this._validateCwd(input.cwd, snapshot.defaultCwd)
    // Validate arguments before writing a ledger entry; real arguments are rebuilt at start time.
    if (agent.source !== 'custom') {
      try { buildArgs(agent.id, mode, cwd, agent.extraArgs) } catch (error) { throw new UserError(String(error.message ?? error)) }
    }
    const dependsOn = this._resolveDependencies(input.dependsOn)
    const reuseWorktree = input.reuseWorktree && input.reuseWorktree.path && !input.reuseWorktree.removed && fs.existsSync(input.reuseWorktree.path)
      ? { ...input.reuseWorktree, removed: false }
      : null
    const fallbackChain = routing.ranking.filter(item => item.eligible && item.agentId !== agent.id).slice(0, 3).map(item => item.agentId)
    const autoFallback = input.fallback !== false
    const maxAttempts = autoFallback ? Math.max(1, Math.min(4, Number(input.maxAttempts) || 3)) : 1
    const timeoutMs = Number.isFinite(Number(input.timeoutMs)) ? Math.max(0, Math.min(6 * 60 * 60 * 1000, Number(input.timeoutMs))) : 0
    const parentTaskId = typeof input.parentTaskId === 'string' && this.state.tasks.some(task => task.id === input.parentTaskId) ? input.parentTaskId : null
    const task = this._buildTaskRecord({
      sessionId,
      title: deriveTitle(prompt, input.title),
      prompt,
      taskType: routing.taskType,
      taskTypeInferred: routing.taskTypeInferred,
      priority,
      mode,
      cwd: reuseWorktree ? reuseWorktree.path : cwd,
      baseCwd: cwd,
      agentId: agent.id,
      agentName: agent.name,
      initialActivity: `准备交给 ${agent.name}${requestedAgentId ? '（手动选择）' : '（DSH 推荐）'}`,
      routing: {
        recommendedId: routing.recommendedId,
        selectedId: agent.id,
        score: ranked.score,
        manual: requestedAgentId !== null,
        taskType: routing.taskType,
        priority,
      },
      dependsOn,
      parentTaskId,
      planId: typeof input.planId === 'string' ? input.planId : null,
      planKey: typeof input.planKey === 'string' ? input.planKey : null,
      autoFallback,
      fallbackChain,
      maxAttempts,
      isolate: reuseWorktree ? 'none' : this._normalizeIsolate(input.isolate, mode),
      timeoutMs,
      worktree: reuseWorktree,
    })
    this.state.tasks.unshift(task)
    this._trimTasks()
    this._persistSync()
    await this._drainQueue()
    const fresh = this.state.tasks.find(item => item.id === task.id) || task
    const next = await this.getSnapshot(sessionId)
    return {
      snapshot: next,
      taskId: task.id,
      agentId: fresh.agentId,
      started: fresh.status === 'running',
      queued: fresh.status === 'queued',
      status: fresh.status,
      task: summarizeTask(fresh),
      routing,
    }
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

  _startTask(task, agent) {
    let live
    try {
      if (task.isolate === 'worktree' || (task.isolate === 'auto' && task.mode === 'workspace-write')) {
        const wt = this._ensureWorktree(task)
        task.cwd = wt.path
      }
      let preGit = null
      if (!task.worktree) preGit = this._gitSnapshot(task.cwd)
      const args = agent.source === 'custom'
        ? [...(agent.extraArgs || [])]
        : buildArgs(agent.id, task.mode, task.cwd, agent.extraArgs)
      const promptText = this._promptForTask(task, agent)
      const parser = createParser(agent.id)
      const controller = new AbortController()
      const handle = this.ctx.subprocess.spawn({
        argv: [agent.executable, ...args],
        cwd: task.cwd,
        stdio: { stdin: { data: promptText }, stdout: 'pipe', stderr: 'pipe' },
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
        preGit,
      }
      this.live.set(task.id, live)
      task.attempts = Array.isArray(task.attempts) ? task.attempts : []
      task.attempts.push({ agentId: agent.id, agentName: agent.name, startedAt: now(), endedAt: null, status: 'running', error: null })
      if (task.attempts.length > 8) task.attempts.splice(0, task.attempts.length - 8)
      task.status = 'running'
      task.startedAt = task.startedAt || now()
      task.endedAt = null
      task.error = null
      task.summary = ''
      task.fallbackNeeded = false
      task.fallbackReason = null
      task.queueReason = null
      this._pushEvent(task, { type: 'start', text: `已启动 ${agent.name}${task.worktree ? `（隔离工作区 ${task.worktree.branch}）` : ''}` })
      const timeoutMs = Number(task.timeoutMs) > 0 ? Number(task.timeoutMs) : this.taskTimeoutMs
      const timer = setTimeout(() => this._abortLive(live, 'timeout', `超过 ${Math.round(timeoutMs / 1000)} 秒，任务已自动终止。`), timeoutMs)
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
    const attempts = Array.isArray(task.attempts) ? task.attempts : []
    const attempt = attempts[attempts.length - 1]
    if (attempt) {
      attempt.endedAt = now()
      attempt.status = task.status
      attempt.error = task.status === 'succeeded' ? null : clip(task.error || '', 300)
    }
    task.summary = clip(
      task.status === 'succeeded'
        ? (live.finalText || live.assistantFallback || live.plainTail || '任务完成，Agent 没有返回文本。')
        : (task.error || live.finalText || live.assistantFallback || live.plainTail || '任务未完成。'),
      8000,
    )
    try { task.result = this._collectResult(task, live) } catch { /* keep previous result */ }
    const canFallback = task.status === 'failed'
      && task.autoFallback !== false
      && attempts.length < (Number(task.maxAttempts) || 1)
    if (canFallback) {
      task.status = 'queued'
      task.queueReason = 'fallback'
      task.fallbackNeeded = true
      task.fallbackReason = task.error || '执行失败'
      task.endedAt = null
      this._pushEvent(task, { type: 'event', text: `本轮失败（${clip(task.fallbackReason, 120)}）；准备自动改派给下一位候选 Agent` })
    } else if (task.status === 'succeeded') {
      task.error = null
      this._pushEvent(task, { type: 'result', text: '任务完成' })
    } else {
      this._pushEvent(task, { type: 'error', text: task.error || (task.status === 'cancelled' ? '任务已取消' : '任务未完成') })
    }
    this._persistSync()
    this._scheduleDrain()
  }

  async cancelTask(sessionId, target) {
    const taskId = typeof target === 'string'
      ? target
      : (target && typeof target === 'object' && typeof target.taskId === 'string' ? target.taskId : '')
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

  async saveSelection(sessionId, payload = {}) {
    const rawIds = Array.isArray(payload.selectedIds) ? payload.selectedIds : []
    const detection = await this._ensureDetection(false)
    const defs = this._agentDefs(detection)
    const validIds = new Set(defs.map(def => def.id))
    const selectedIds = [...new Set(rawIds.filter(id => typeof id === 'string' && validIds.has(id)))]
    this.state.selection = {
      configured: true,
      selectedIds,
      knownIds: defs.map(def => def.id),
    }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async addCustomAgent(sessionId, payload = {}) {
    if (this.state.customAgents.length >= MAX_CUSTOM_AGENTS) throw new UserError(`最多添加 ${MAX_CUSTOM_AGENTS} 个自定义 Agent。`)
    const name = clip(String(payload.name ?? '').trim(), 60)
    if (!name) throw new UserError('请填写自定义 Agent 的名称。')
    const kind = payload.kind === 'desktop' ? 'desktop' : 'cli'
    const rawExe = String(payload.executable ?? '').trim().replace(/^"(.*)"$/, '$1')
    if (!rawExe) throw new UserError(kind === 'desktop' ? '请填写桌面应用的可执行文件路径。' : '请填写可执行文件路径。')
    if (rawExe.length > 1000) throw new UserError('可执行文件路径过长。')
    const executable = path.resolve(rawExe)
    if (!existsFile(executable)) throw new UserError(`找不到可执行文件：${executable}`)
    const extraArgs = kind === 'desktop' || payload.extraArgs === undefined ? [] : normalizeArgs(payload.extraArgs)
    const profile = Object.prototype.hasOwnProperty.call(CUSTOM_PROFILES, payload.profile) ? payload.profile : 'general'
    const id = `custom-${randomUUID().slice(0, 8)}`
    this.state.customAgents.push({ id, name, kind, executable, extraArgs, profile, createdAt: now() })
    if (this.state.selection.configured) {
      if (!this.state.selection.selectedIds.includes(id)) this.state.selection.selectedIds.push(id)
      if (!this.state.selection.knownIds.includes(id)) this.state.selection.knownIds.push(id)
    }
    this._persistSync()
    return { agentId: id, snapshot: await this.getSnapshot(sessionId) }
  }

  async removeCustomAgent(sessionId, payload = {}) {
    const agentId = typeof payload.agentId === 'string' ? payload.agentId.trim() : ''
    const index = this.state.customAgents.findIndex(item => item.id === agentId)
    if (index < 0) throw new UserError('找不到这个自定义 Agent。')
    this.state.customAgents.splice(index, 1)
    delete this.state.config[agentId]
    delete this.state.manualQuotas[agentId]
    this.state.selection.selectedIds = this.state.selection.selectedIds.filter(id => id !== agentId)
    this.state.selection.knownIds = this.state.selection.knownIds.filter(id => id !== agentId)
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async saveQuota(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    const agentId = def.id
    const remaining = Number(payload.remaining)
    const total = Number(payload.total)
    if (!Number.isFinite(remaining) || remaining < 0) throw new UserError('剩余额度必须是非负数字。')
    if (!Number.isFinite(total) || total <= 0) throw new UserError('总额度必须是大于 0 的数字。')
    if (remaining > total) throw new UserError('剩余额度不能大于总额度。')
    const unit = clip(String(payload.unit ?? def.defaultUnit ?? '').trim() || def.defaultUnit || '单位', 24)
    const resetAt = normalizeResetAt(payload.resetAt)
    const note = clip(String(payload.note ?? '').trim(), 200)
    this.state.manualQuotas[agentId] = { remaining, total, unit, resetAt, note, updatedAt: now() }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async clearQuota(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    delete this.state.manualQuotas[def.id]
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async saveAgentProfile(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    const input = payload.profile && typeof payload.profile === 'object' ? payload.profile : {}
    const entry = {}
    if (typeof input.model === 'string' && input.model.trim()) entry.model = clip(input.model.trim(), 60)
    if (typeof input.notes === 'string' && input.notes.trim()) entry.notes = clip(input.notes.trim(), 1000)
    if (input.maxConcurrent !== undefined && input.maxConcurrent !== null && input.maxConcurrent !== '') {
      const mc = Number(input.maxConcurrent)
      if (!Number.isInteger(mc) || mc < 1 || mc > 4) throw new UserError('并发数需为 1 到 4 的整数。')
      entry.maxConcurrent = mc
    }
    if (input.typeScores && typeof input.typeScores === 'object') {
      const scores = {}
      for (const type of TASK_TYPES) {
        if (input.typeScores[type] === undefined || input.typeScores[type] === null || input.typeScores[type] === '') continue
        const value = Number(input.typeScores[type])
        if (!Number.isFinite(value)) throw new UserError('能力分值必须是数字。')
        const normalized = value > 1 ? value / 100 : value
        scores[type] = Math.max(0, Math.min(1, Math.round(normalized * 100) / 100))
      }
      if (Object.keys(scores).length) entry.typeScores = scores
    }
    if (Object.keys(entry).length) this.state.agentProfiles[def.id] = entry
    else delete this.state.agentProfiles[def.id]
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId), agentId: def.id }
  }

  async resetAgentProfile(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    delete this.state.agentProfiles[def.id]
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId), agentId: def.id }
  }

  async saveAgentConfig(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    const agentId = def.id
    const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {}
    if (def.source === 'custom') {
      const record = this.state.customAgents.find(item => item.id === agentId)
      if (!record) throw new UserError('找不到这个自定义 Agent。')
      if (Object.prototype.hasOwnProperty.call(patch, 'executable')) {
        if (patch.executable !== null && typeof patch.executable !== 'string') throw new UserError('可执行文件路径必须是文本。')
        const executable = String(patch.executable ?? '').trim().replace(/^"(.*)"$/, '$1')
        if (executable) {
          const resolved = path.resolve(executable)
          if (!existsFile(resolved)) throw new UserError(`找不到可执行文件：${resolved}`)
          record.executable = resolved
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'extraArgs')) record.extraArgs = normalizeArgs(patch.extraArgs)
      if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
        const existing = this.state.config[agentId] || {}
        this.state.config[agentId] = { ...existing, enabled: patch.enabled !== false }
      }
      this._persistSync()
      return { snapshot: await this.getSnapshot(sessionId) }
    }
    if (def.source === 'discovered') {
      throw new UserError('这是自动发现的桌面应用，没有可配置的启动器。')
    }
    const existing = this.state.config[agentId] || {}
    const next = { ...existing }
    if (Object.prototype.hasOwnProperty.call(patch, 'executable')) {
      if (patch.executable !== null && typeof patch.executable !== 'string') throw new UserError('可执行文件路径必须是文本。')
      const executable = String(patch.executable ?? '').trim()
      if (executable.length > 1000) throw new UserError('可执行文件路径过长。')
      next.executable = executable
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'extraArgs')) next.extraArgs = normalizeArgs(patch.extraArgs)
    if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) next.enabled = patch.enabled !== false
    this.state.config[agentId] = next
    this.detectCache = null
    this.probeStates = {}
    this._persistSync()
    await this._ensureDetection(true)
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async resetAgentConfig(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    if (def.source === 'discovered') throw new UserError('这是自动发现的桌面应用，没有可重置的启动器配置。')
    if (def.source === 'custom') throw new UserError('自定义 Agent 请直接编辑或删除。')
    delete this.state.config[def.id]
    this.detectCache = null
    this.probeStates = {}
    this._persistSync()
    await this._ensureDetection(true)
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async saveBenefitConfig(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    const raw = payload.benefit && typeof payload.benefit === 'object' ? payload.benefit : {}
    const title = clip(String(raw.title ?? '').trim(), 120)
    if (!title) throw new UserError('请填写福利标题。')
    const reward = clip(String(raw.reward ?? '').trim(), 600)
    let docUrl = String(raw.docUrl ?? '').trim()
    if (docUrl) {
      if (docUrl.length > 500) throw new UserError('官方链接过长。')
      if (!/^https?:\/\//i.test(docUrl)) throw new UserError('官方链接需以 http:// 或 https:// 开头。')
    } else {
      docUrl = ''
    }
    let steps = raw.steps
    if (typeof steps === 'string') steps = steps.split(/\r?\n/)
    if (!Array.isArray(steps)) steps = []
    steps = steps.filter(step => typeof step === 'string').map(step => step.trim()).filter(Boolean)
    if (steps.length > 12) throw new UserError('领取步骤过多（最多 12 步）。')
    if (steps.some(step => step.length > 500)) throw new UserError('单条领取步骤过长。')
    const titleEn = clip(String(raw.titleEn ?? '').trim() || title, 120)
    const rewardEn = clip(String(raw.rewardEn ?? '').trim() || reward, 600)
    const stepsEnRaw = typeof raw.stepsEn === 'string' ? raw.stepsEn.split(/\r?\n/) : raw.stepsEn
    const stepsEn = Array.isArray(stepsEnRaw)
      ? stepsEnRaw.filter(step => typeof step === 'string').map(step => step.trim()).filter(Boolean).slice(0, 12).map(step => clip(step, 500))
      : []
    this.state.benefitConfig[def.id] = {
      title,
      titleEn,
      reward,
      rewardEn,
      docUrl,
      steps: steps.map(step => clip(step, 500)),
      stepsEn: stepsEn.length ? stepsEn : steps.map(step => clip(step, 500)),
      schedule: 'daily',
      updatedAt: now(),
    }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async resetBenefitConfig(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    delete this.state.benefitConfig[def.id]
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async markBenefit(sessionId, payload = {}) {
    const { def } = await this._requireDef(payload.agentId)
    const benefit = this._effectiveBenefit(def)
    if (!benefit) throw new UserError('这个 Agent 没有登记的每日福利；请先在福利页添加。')
    const date = localDateKey()
    const key = `${def.id}:${date}`
    const existing = this.state.benefits[key] || {}
    if (payload.claimed === false) {
      const next = { ...existing }
      delete next.claimed
      delete next.claimedAt
      if (next.openedAt) this.state.benefits[key] = next
      else delete this.state.benefits[key]
    } else {
      this.state.benefits[key] = { ...existing, claimed: true, claimedAt: now(), title: benefit.title }
    }
    this._persistSync()
    return { snapshot: await this.getSnapshot(sessionId) }
  }

  async _openPath(target, name) {
    if (!target || !fs.existsSync(target)) throw new UserError(`已检测到 ${name}，但没有可用于打开的应用路径。`)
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
      throw new UserError(`打开 ${name} 失败：${error.message ?? error}`)
    }
  }

  async openAgentApp(sessionId, payload = {}) {
    const { def, detection } = await this._requireDef(payload.agentId)
    const app = this._appFor(def, detection)
    if (!app?.installed) throw new UserError(`未检测到 ${def.name} 桌面端。`)
    await this._openPath(app.path, def.name)
    return { snapshot: await this.getSnapshot(sessionId), message: `已打开 ${def.name}。` }
  }

  /**
   * Open the official desktop app(s) that host daily benefit entries.
   * This only launches the official client and records that it was opened;
   * it never clicks, scripts or calls private check-in APIs.
   */
  async claimBenefit(sessionId, payload = {}) {
    const detection = await this._ensureDetection(false)
    const allAgents = this._buildAllAgents(detection)
    const active = allAgents.filter(agent => agent.selected)
    const date = localDateKey()
    let targets = []
    if (payload.all === true) {
      targets = active.filter(agent => {
        if (!agent.benefit || !agent.appInstalled || !agent.appPath) return false
        const record = this.state.benefits[`${agent.id}:${date}`] || {}
        return !record.claimed
      })
      if (targets.length === 0) {
        const snapshot = await this.getSnapshot(sessionId)
        return { snapshot, opened: [], failed: [], message: '今天可领取的福利都已标记领取，或未检测到对应桌面端。' }
      }
    } else {
      const agent = active.find(item => item.id === payload.agentId)
      if (!agent) {
        const known = allAgents.find(item => item.id === payload.agentId)
        if (known && !known.selected) throw new UserError(`${known.name} 未启用。请先在「Agent 管理」里勾选它。`)
        throw new UserError('找不到指定的 Agent。')
      }
      if (!agent.benefit) throw new UserError('这个 Agent 没有登记的每日福利。')
      if (!agent.appInstalled || !agent.appPath) throw new UserError(`未检测到 ${agent.name} 桌面端，请手动打开客户端领取。`)
      targets = [agent]
    }
    const opened = []
    const failed = []
    for (const agent of targets) {
      try {
        await this._openPath(agent.appPath, agent.name)
        const key = `${agent.id}:${date}`
        const existing = this.state.benefits[key] || {}
        this.state.benefits[key] = { ...existing, openedAt: now(), title: agent.benefit.title }
        opened.push(agent.name)
      } catch (error) {
        failed.push(`${agent.name}：${error.message ?? error}`)
      }
    }
    this._persistSync()
    const snapshot = await this.getSnapshot(sessionId)
    const message = opened.length
      ? `已打开 ${opened.join('、')} 的官方领取入口，请按页面步骤手动领取。`
      : '没有成功打开任何应用。'
    return { snapshot, opened, failed, message }
  }

  async worktreeAction(sessionId, payload = {}) {
    const task = this.state.tasks.find(item => item.id === payload.taskId)
    if (!task) throw new UserError('找不到这个任务。')
    const wt = task.worktree
    if (!wt) throw new UserError('这个任务没有隔离工作区。')
    const action = payload.action || 'status'
    if (action === 'diff') {
      if (wt.removed) throw new UserError('隔离工作区已清理，只能查看分支：' + wt.branch)
      const st = this._git(wt.path, ['status', '--porcelain'])
      const diff = this._git(wt.path, ['diff', '--stat', 'HEAD'])
      const parts = []
      if (diff.ok && diff.stdout.trim()) parts.push(diff.stdout.trim())
      if (st.ok && st.stdout.trim()) parts.push('未提交/未跟踪改动：\n' + st.stdout.trim())
      return { taskId: task.id, branch: wt.branch, path: wt.path, ok: diff.ok, diff: clip(parts.join('\n') || '（没有检测到未提交的改动）', 6000) }
    }
    if (action === 'remove') {
      if (wt.removed) return { snapshot: await this.getSnapshot(sessionId), taskId: task.id, removed: true, branch: wt.branch }
      const st = this._git(wt.path, ['status', '--porcelain'])
      const dirty = st.ok && st.stdout.trim().length > 0
      if (dirty && payload.force !== true) throw new UserError('隔离工作区还有未提交的改动；确认丢弃请带 force=true 再试。')
      const remove = this._git(wt.repoRoot || task.baseCwd, ['worktree', 'remove', ...(payload.force === true ? ['--force'] : []), wt.path])
      if (!remove.ok && fs.existsSync(wt.path)) {
        throw new UserError(`移除隔离工作区失败：${(remove.stderr || remove.error || '').trim()}`)
      }
      wt.removed = true
      wt.removedAt = now()
      this._pushEvent(task, { type: 'event', text: `已清理隔离工作区（分支 ${wt.branch} 保留）` })
      this._persistSync()
      return { snapshot: await this.getSnapshot(sessionId), taskId: task.id, removed: true, branch: wt.branch }
    }
    return { taskId: task.id, worktree: { branch: wt.branch, path: wt.path, removed: Boolean(wt.removed) } }
  }

  async retryTask(sessionId, payload = {}) {
    const task = this.state.tasks.find(item => item.id === payload.taskId)
    if (!task) throw new UserError('找不到这个任务。')
    if (task.status === 'running' || task.status === 'queued') throw new UserError('这个任务正在运行或排队，无需重试。')
    if (task.status === 'succeeded') throw new UserError('这个任务已经成功完成；要追加要求请用「继续追问」。')
    if (typeof payload.agentId === 'string' && payload.agentId.trim()) {
      const snapshot = await this.getSnapshot(sessionId)
      const agent = snapshot.agents.find(item => item.id === payload.agentId.trim())
      if (!agent) throw new UserError('指定的 Agent 不可用（可能未勾选或不存在）。')
      task.agentId = agent.id
      task.agentName = agent.name
    }
    task.status = 'queued'
    task.error = null
    task.endedAt = null
    task.exitCode = null
    task.summary = ''
    task.fallbackNeeded = false
    task.fallbackReason = null
    task.queueReason = null
    if (task.worktree && task.worktree.removed) {
      task.worktree = null
      task.cwd = task.baseCwd || task.cwd
    }
    this._pushEvent(task, { type: 'event', text: '重新加入队列' })
    this._persistSync()
    await this._drainQueue()
    const fresh = this.state.tasks.find(item => item.id === task.id)
    return { snapshot: await this.getSnapshot(sessionId), taskId: task.id, status: fresh?.status || 'queued', task: summarizeTask(fresh || task) }
  }

  async followUpTask(sessionId, payload = {}) {
    const parent = this.state.tasks.find(item => item.id === payload.taskId)
    if (!parent) throw new UserError('找不到这个任务。')
    if (parent.status === 'running' || parent.status === 'queued') throw new UserError('这个任务还在运行或排队，请等它结束或先取消。')
    const prompt = String(payload.prompt ?? '').trim()
    if (!prompt) throw new UserError('请写下要继续或追问的内容。')
    const reuseWorktree = parent.worktree && !parent.worktree.removed && parent.worktree.path && fs.existsSync(parent.worktree.path)
      ? { ...parent.worktree }
      : null
    const result = await this.dispatchTask(sessionId, {
      prompt,
      title: payload.title || `续：${parent.title}`,
      taskType: payload.taskType || parent.taskType,
      priority: payload.priority || parent.priority,
      mode: MODES.includes(payload.mode) ? payload.mode : parent.mode,
      agentId: typeof payload.agentId === 'string' && payload.agentId.trim() ? payload.agentId.trim() : parent.agentId,
      cwd: reuseWorktree ? undefined : (parent.baseCwd || parent.cwd),
      parentTaskId: parent.id,
      reuseWorktree,
      fallback: payload.fallback,
      isolate: reuseWorktree ? 'none' : (payload.isolate || 'auto'),
      queue: payload.queue,
    })
    return { ...result, parentTaskId: parent.id }
  }

  async createPlan(sessionId, payload = {}) {
    const rawTasks = Array.isArray(payload.tasks) ? payload.tasks : []
    if (rawTasks.length === 0) throw new UserError('计划里至少需要一个任务。')
    if (rawTasks.length > 12) throw new UserError('一个计划最多 12 个任务。')
    const snapshot = await this.getSnapshot(sessionId)
    const planId = `plan-${randomUUID().slice(0, 8)}`
    const shared = payload.defaults && typeof payload.defaults === 'object' ? payload.defaults : {}
    const keys = new Map()
    rawTasks.forEach((item, index) => {
      const key = typeof item?.key === 'string' && item.key.trim() ? item.key.trim() : `t${index + 1}`
      if (keys.has(key)) throw new UserError(`任务 key 重复：${key}`)
      keys.set(key, { index })
    })
    const planned = {}
    const created = []
    const max = (a, b) => Math.min(4, Math.max(a, b))
    for (let index = 0; index < rawTasks.length; index++) {
      const item = rawTasks[index] || {}
      const prompt = String(item.prompt ?? item.task ?? '').trim()
      if (!prompt) throw new UserError(`第 ${index + 1} 个任务缺少描述。`)
      if (prompt.length > MAX_PROMPT) throw new UserError(`第 ${index + 1} 个任务内容过长。`)
      const key = typeof item.key === 'string' && item.key.trim() ? item.key.trim() : `t${index + 1}`
      const dependsOn = []
      for (const depRef of Array.isArray(item.dependsOn) ? item.dependsOn : []) {
        const ref = keys.get(String(depRef))
        if (!ref) throw new UserError(`任务 ${key} 依赖了不存在的 key：${depRef}`)
        if (ref.index >= index) throw new UserError(`任务 ${key} 只能依赖排在它前面的任务。`)
        const depKey = rawTasks[ref.index]?.key && String(rawTasks[ref.index].key).trim() ? String(rawTasks[ref.index].key).trim() : `t${ref.index + 1}`
        const depTask = created.find(task => task.planKey === depKey)
        if (depTask) dependsOn.push(depTask.id)
      }
      const mode = MODES.includes(item.mode) ? item.mode : (MODES.includes(shared.mode) ? shared.mode : 'read-only')
      const priority = normalizePriority(item.priority || shared.priority)
      const taskTypeInput = normalizeTaskType(item.taskType !== undefined ? item.taskType : shared.taskType)
      const requestedAgentId = typeof (item.agentId ?? item.assignee) === 'string' && String(item.agentId ?? item.assignee).trim() ? String(item.agentId ?? item.assignee).trim() : null
      if (requestedAgentId && !snapshot.agents.some(agent => agent.id === requestedAgentId)) {
        throw new UserError(`任务 ${key} 指定的 Agent 不在已启用列表中：${requestedAgentId}`)
      }
      // Spread parallel tasks across agents: count tasks planned so far as extra load.
      const overlayAgents = snapshot.agents.map(agent => ({ ...agent, runningCount: (agent.runningCount || 0) + (planned[agent.id] || 0) }))
      const routing = routeTask(overlayAgents, { prompt, taskType: taskTypeInput, priority, allowQueue: true })
      const chosenId = requestedAgentId || routing.recommendedId
      if (!chosenId) throw new UserError(routing.reasonNoEligible || `任务 ${key} 当前没有可派发的 Agent。`)
      const ranked = routing.ranking.find(row => row.agentId === chosenId)
      if (ranked && !ranked.eligible) throw new UserError(`任务 ${key} 不能交给 ${ranked.agentName}：${ranked.blockedBy.join('、')}`)
      const agent = snapshot.agents.find(entry => entry.id === chosenId)
      if (!agent) throw new UserError(`任务 ${key} 指定的 Agent 不可用。`)
      if (agent.source !== 'custom') {
        try { buildArgs(agent.id, mode, snapshot.defaultCwd, agent.extraArgs) } catch (error) { throw new UserError(`任务 ${key}：${error.message ?? error}`) }
      }
      planned[chosenId] = (planned[chosenId] || 0) + 1
      const cwd = this._validateCwd(item.cwd !== undefined ? item.cwd : shared.cwd, snapshot.defaultCwd)
      const fallbackChain = routing.ranking.filter(row => row.eligible && row.agentId !== agent.id).slice(0, 3).map(row => row.agentId)
      const autoFallback = (item.fallback !== undefined ? item.fallback : shared.fallback) !== false
      const task = this._buildTaskRecord({
        sessionId,
        title: deriveTitle(prompt, item.title),
        prompt,
        taskType: routing.taskType,
        taskTypeInferred: routing.taskTypeInferred,
        priority,
        mode,
        cwd,
        baseCwd: cwd,
        agentId: agent.id,
        agentName: agent.name,
        initialActivity: `计划 ${planId}：已分配 ${agent.name}`,
        routing: { recommendedId: routing.recommendedId, selectedId: agent.id, score: ranked?.score ?? 0, manual: requestedAgentId !== null, taskType: routing.taskType, priority },
        dependsOn,
        planId,
        planKey: key,
        autoFallback,
        fallbackChain,
        maxAttempts: autoFallback ? 3 : 1,
        isolate: this._normalizeIsolate(item.isolate !== undefined ? item.isolate : shared.isolate, mode),
        timeoutMs: Number(item.timeoutMs) || Number(shared.timeoutMs) || 0,
      })
      this.state.tasks.unshift(task)
      created.push(task)
      this._trimTasks()
    }
    this._persistSync()
    await this._drainQueue()
    const tasks = created.map(task => {
      const fresh = this.state.tasks.find(item => item.id === task.id) || task
      return {
        id: fresh.id, key: fresh.planKey, title: fresh.title, agentId: fresh.agentId, agentName: fresh.agentName,
        status: fresh.status, dependsOn: fresh.dependsOn, queueReason: fresh.queueReason || null,
      }
    })
    return { planId, goal: clip(String(payload.goal ?? ''), 300), tasks, snapshot: await this.getSnapshot(sessionId) }
  }

  _summarizeDispatchTask(task) {
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      agentId: task.agentId,
      agentName: task.agentName,
      mode: task.mode,
      taskType: task.taskType,
      createdAt: task.createdAt,
      startedAt: task.startedAt ?? null,
      endedAt: task.endedAt ?? null,
      lastActivity: task.lastActivity ?? '',
      lastActivityAt: task.lastActivityAt ?? null,
      error: clip(task.error ?? '', 500),
      summary: clip(task.summary ?? '', 600),
      promptPreview: clip(task.prompt ?? '', 200),
      queueReason: task.queueReason ?? null,
      waitingFor: task.waitingFor ?? null,
      attemptCount: Array.isArray(task.attempts) ? task.attempts.length : 0,
      planId: task.planId ?? null,
      planKey: task.planKey ?? null,
      parentTaskId: task.parentTaskId ?? null,
      dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn : [],
      worktree: task.worktree ? { branch: task.worktree.branch, path: task.worktree.path, removed: Boolean(task.worktree.removed) } : null,
      filesModifiedCount: Number(task.result?.filesModifiedCount) || 0,
    }
  }

  /** Lightweight per-conversation dispatch state for the composer dock. */
  getSessionDispatch(sessionId) {
    const sid = String(sessionId ?? '')
    const all = sid ? this.state.tasks.filter(task => task.sessionId === sid) : []
    const running = all.filter(task => task.status === 'running')
    const queued = all.filter(task => task.status === 'queued')
    const finished = all.filter(task => task.status !== 'running' && task.status !== 'queued')
    const counts = {
      total: all.length,
      running: running.length,
      queued: queued.length,
      succeeded: finished.filter(task => task.status === 'succeeded').length,
      failed: finished.filter(task => task.status === 'failed' || task.status === 'blocked').length,
      cancelled: finished.filter(task => task.status === 'cancelled').length,
    }
    const ordered = [...running, ...queued, ...finished.slice(0, 8)].slice(0, 12)
    return {
      sessionId: sid,
      now: now(),
      counts,
      activeCount: running.length + queued.length,
      tasks: ordered.map(task => this._summarizeDispatchTask(task)),
    }
  }

  compactStatus(snapshot, includeTasks = true, includeLogs = false) {
    const allAgents = snapshot.allAgents || snapshot.agents
    const result = {
      today: snapshot.today,
      summary: snapshot.summary,
      selection: {
        configured: Boolean(snapshot.selection?.configured),
        selectedCount: snapshot.agents.length,
        installedDiscovered: allAgents.filter(agent => agent.installed).length,
      },
      defaultCwd: snapshot.defaultCwd,
      agents: snapshot.agents.map(agent => ({
        id: agent.id,
        name: agent.name,
        status: agent.status,
        selected: true,
        runnable: agent.runnable,
        dispatchSupported: agent.dispatchSupported,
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
          planName: agent.quota.planName || null,
          pace: agent.quota.pace || null,
          trend: agent.quota.trend || null,
          windows: Array.isArray(agent.quota.windows) ? agent.quota.windows : null,
        } : null,
        quotaProbe: agent.quotaProbe,
        runningCount: agent.runningCount,
        reliability: Number(agent.reliability?.toFixed?.(2) ?? agent.reliability),
        model: agent.model || '',
        maxConcurrent: agent.maxConcurrent ?? 1,
        dispatchNotes: agent.dispatchNotes || '',
        strengths: agent.strengths,
        taskStats: { succeeded: agent.taskStats.succeeded, failed: agent.taskStats.failed, cancelled: agent.taskStats.cancelled },
        executable: agent.executable,
        connectionError: agent.connectionError,
        benefit: agent.benefit ? { title: agent.benefit.title, reward: agent.benefit.reward } : null,
      })),
      unselectedAgents: allAgents.filter(agent => !agent.selected && agent.installed).map(agent => ({
        id: agent.id,
        name: agent.name,
        status: agent.status,
        dispatchSupported: agent.dispatchSupported,
        hasCli: agent.hasCli,
        dailyBenefit: agent.benefit ? agent.benefit.title : null,
      })),
      benefits: snapshot.benefits,
      alerts: snapshot.alerts || [],
      usage: snapshot.usage || null,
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
        planId: task.planId ?? null,
        planKey: task.planKey ?? null,
        parentTaskId: task.parentTaskId ?? null,
        dependsOn: task.dependsOn || [],
        queueReason: task.queueReason ?? null,
        waitingFor: task.waitingFor ?? null,
        attemptCount: task.attemptCount ?? 0,
        attempts: (task.attempts || []).map(attempt => ({ agentId: attempt.agentId, agentName: attempt.agentName, status: attempt.status, error: attempt.error || null, startedAt: attempt.startedAt, endedAt: attempt.endedAt })),
        worktree: task.worktree || null,
        result: task.result || null,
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

function normalizeArgsSafe(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
}
