/**
 * Deterministic, explainable routing. No model call is made: the same task
 * and agent snapshot always produce the same recommendation, and every score
 * can be traced back to capability, quota, load and observed reliability.
 */
import { PRIORITIES, TASK_TYPES, TYPE_LABELS } from './catalog.js'

const KEYWORDS = {
  coding: [
    '代码', '编程', '开发', '实现', '修复', '调试', '测试', '重构', '脚本', '网页', '前端', '后端',
    '接口', '算法', '数据库', '命令行', '编译', '部署', '单元测试', 'bug', 'api', 'react', 'vue',
    'python', 'typescript', 'javascript', 'node', 'sql', 'git', 'commit', 'css', 'html', 'json',
    'cli', 'sdk', 'docker', 'pull request', 'pr', '函数', '报错', '项目', '仓库', '代码库',
  ],
  office: [
    'ppt', '演示', '幻灯片', '表格', 'excel', 'word', 'docx', 'xlsx', '文档', '排版', '报告',
    '简历', '周报', '月报', '纪要', '会议', '海报', '画图', '流程图', '图表', '信息图', '公文',
  ],
  research: [
    '调研', '研究', '检索', '搜索', '资料', '对比', '比较', '分析', '综述', '市场', '竞品',
    '趋势', '文献', '查一下', '找一下', '搜集', '汇总', '梳理', '情报', 'source', 'research',
  ],
  writing: [
    '文案', '润色', '翻译', '改写', '扩写', '缩写', '写一篇', '写一份', '撰写', '文章', '邮件',
    '总结', '摘要', '作文', '演讲稿', '标题', '随笔', '小说', '故事', '博客', 'newsletter',
  ],
}

const WEIGHTS = {
  balanced: { capability: 0.5, quota: 0.2, load: 0.15, reliability: 0.15 },
  quality: { capability: 0.65, quota: 0.08, load: 0.12, reliability: 0.15 },
  quota: { capability: 0.3, quota: 0.4, load: 0.15, reliability: 0.15 },
}

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value))
const round = value => Math.round(value)

export function normalizeTaskType(value) {
  return TASK_TYPES.includes(value) ? value : 'auto'
}

export function normalizePriority(value) {
  return PRIORITIES.includes(value) ? value : 'balanced'
}

/**
 * Lightweight keyword classifier. Users can always override the result with
 * the task-type selector; the UI and tools expose the resolved type.
 */
export function classifyTask(text) {
  const source = String(text ?? '').toLowerCase()
  let best = 'general'
  let bestScore = 0
  const scores = {}
  for (const type of ['coding', 'office', 'research', 'writing']) {
    let score = 0
    const seen = new Set()
    for (const word of KEYWORDS[type]) {
      if (!seen.has(word) && source.includes(word)) {
        seen.add(word)
        // Long specific words are stronger signals than two-letter abbreviations.
        score += Math.min(3, Math.max(1, word.length >= 4 ? 2 : 1))
      }
    }
    scores[type] = score
    if (score > bestScore) {
      bestScore = score
      best = type
    }
  }
  return { type: bestScore > 0 ? best : 'general', scores }
}

export function resolveTaskType(explicit, text) {
  const normalized = normalizeTaskType(explicit)
  if (normalized !== 'auto') return { type: normalized, inferred: false, scores: {} }
  const classified = classifyTask(text)
  return { type: classified.type, inferred: true, scores: classified.scores }
}

function capabilityReason(agent, taskType, capability) {
  const label = TYPE_LABELS[taskType]?.zh ?? taskType
  return `能力匹配：${label} ${round(capability * 100)}%`
}

function capabilityReasonEn(agent, taskType, capability) {
  const label = TYPE_LABELS[taskType]?.en ?? taskType
  return `Capability: ${label} ${round(capability * 100)}%`
}

/**
 * Rank current agents for a task.
 *
 * Agent shape consumed here:
 * { id, name, enabled, runnable, typeScores, primaryQuotaPercent, quotaKnown,
 *   quotaExhausted, runningCount, maxConcurrent, reliability, taskStats }
 */
/**
 * Quota factor for routing: remaining percentage, adjusted by the burn-rate
 * pace we learned from CC Switch (an agent burning fast relative to its
 * window gets discounted) and by an imminent reset (a window that resets
 * within two hours is treated as recoverable). Unknown quotas stay neutral.
 */
export function quotaFactor(agent) {
  const known = agent.quotaKnown === true && typeof agent.primaryQuotaPercent === 'number'
  if (!known) return { known: false, norm: 0.45, effective: 45, pace: null, resetSoon: false }
  let norm = clamp(agent.primaryQuotaPercent / 100)
  const pace = agent.quota?.pace?.status || agent.quotaPace || null
  if (pace === 'behind') norm = Math.min(1, norm + 0.05)
  else if (pace === 'ahead') norm = Math.max(0, norm - 0.15)
  else if (pace === 'fast') norm = Math.max(0, norm - 0.35)
  let resetSoon = false
  const resetAt = agent.quota?.resetAt
  if (resetAt && norm < 0.5) {
    const ms = new Date(resetAt).getTime() - Date.now()
    if (ms > 0 && ms <= 2 * 60 * 60 * 1000) { norm = Math.max(norm, 0.8); resetSoon = true }
  }
  return { known: true, norm, effective: Math.round(norm * 100), pace, resetSoon }
}

export function routeTask(agents, input) {
  const prompt = String(input?.prompt ?? input?.task ?? '')
  const taskTypeInfo = resolveTaskType(input?.taskType, prompt)
  const taskType = taskTypeInfo.type
  const priority = normalizePriority(input?.priority)
  const weights = WEIGHTS[priority]
  const allowQueue = input?.allowQueue === true
  const ranking = []

  for (const agent of agents) {
    const capability = clamp(Number(agent.typeScores?.[taskType] ?? 0.35))
    const quotaInfo = quotaFactor(agent)
    const hasQuota = quotaInfo.known
    // Unknown quota is deliberately neutral and slightly below 50%. The UI
    // says it is uncalibrated; this is not a fabricated balance.
    const quotaNorm = quotaInfo.norm
    const maxConcurrent = Math.max(1, Number(agent.maxConcurrent) || 1)
    const running = Math.max(0, Number(agent.runningCount) || 0)
    // Continuous load score: idle = 1, busy = 0, partially loaded in between.
    const loadNorm = clamp(1 - running / maxConcurrent)
    // Reliability blends the overall success rate with history for this task
    // type when it exists (Ci / Codex etc. may be stronger at coding than office).
    let reliability = clamp(Number(agent.reliability ?? 0.7))
    const byType = agent.taskStats?.byType?.[taskType]
    const typeObserved = byType ? (Number(byType.succeeded) || 0) + (Number(byType.failed) || 0) : 0
    if (byType && typeObserved > 0) {
      const typeRel = clamp((Number(byType.succeeded) + 0.7 * 3) / (typeObserved + 3))
      reliability = clamp(reliability * 0.4 + typeRel * 0.6)
    }

    const weighted = {
      capability: weights.capability * capability * 100,
      quota: weights.quota * quotaNorm * 100,
      load: weights.load * loadNorm * 100,
      reliability: weights.reliability * reliability * 100,
    }
    const score = round(weighted.capability + weighted.quota + weighted.load + weighted.reliability)

    const blockedBy = []
    const blockedByEn = []
    if (agent.enabled === false) { blockedBy.push('已停用'); blockedByEn.push('disabled') }
    if (!agent.runnable) {
      if (agent.desktopOnly) {
        blockedBy.push('仅桌面端，未适配无头 CLI')
        blockedByEn.push('desktop only; no headless CLI adapter')
      } else if (agent.unadaptedCli) {
        blockedBy.push('已检测到 CLI，但本版未内置无头适配器')
        blockedByEn.push('CLI detected, but no built-in headless adapter yet')
      } else {
        blockedBy.push(agent.cliInstalled ? 'CLI 尚未连接' : '未找到可执行 CLI')
        blockedByEn.push(agent.cliInstalled ? 'CLI not connected' : 'no executable CLI found')
      }
    }
    if (agent.quotaExhausted) { blockedBy.push('额度已耗尽'); blockedByEn.push('quota exhausted') }
    if (running >= maxConcurrent && !allowQueue) { blockedBy.push('正在执行其他任务'); blockedByEn.push('another task is running') }

    const paceSuffix = quotaInfo.pace === 'ahead' ? '，消耗偏快' : quotaInfo.pace === 'fast' ? '，消耗极快' : quotaInfo.pace === 'behind' ? '，消耗宽裕' : quotaInfo.resetSoon ? '，即将重置' : ''
    const paceSuffixEn = quotaInfo.pace === 'ahead' ? ', burning fast' : quotaInfo.pace === 'fast' ? ', burning very fast' : quotaInfo.pace === 'behind' ? ', burning slowly' : quotaInfo.resetSoon ? ', resets soon' : ''
    const reasons = [
      capabilityReason(agent, taskType, capability),
      hasQuota
        ? `剩余额度 ${round(quotaNorm * 100)}%${quotaNorm >= 0.5 ? '，比较宽裕' : '，需要省着用'}${paceSuffix}`
        : '额度未校准，按中性值估算',
      running >= maxConcurrent ? `当前有 ${running} 个任务运行，需排队` : running > 0 ? `当前有 ${running} 个任务运行` : '当前空闲',
    ]
    const quotaReasonEn = hasQuota
      ? `${round(quotaNorm * 100)}% quota left${quotaNorm >= 0.5 ? ', comfortable' : ', use sparingly'}${paceSuffixEn}`
      : 'Quota not calibrated; neutral estimate'
    const reasonsEn = [
      capabilityReasonEn(agent, taskType, capability),
      quotaReasonEn,
      running >= maxConcurrent ? `${running} task(s) running; will queue` : running > 0 ? `${running} task(s) currently running` : 'idle now',
    ]
    if (agent.model) {
      reasons.push(`配置模型：${agent.model}`)
      reasonsEn.push(`Configured model: ${agent.model}`)
    }
    const history = agent.taskStats || { succeeded: 0, failed: 0, cancelled: 0 }
    const observed = history.succeeded + history.failed
    if (observed > 0) {
      reasons.push(`历史成功 ${history.succeeded}/${observed} 次`)
      reasonsEn.push(`${history.succeeded}/${observed} successful runs`)
    }
    if (typeObserved > 0) {
      reasons.push(`该类型历史成功 ${byType.succeeded}/${typeObserved} 次`)
      reasonsEn.push(`${byType.succeeded}/${typeObserved} successful runs for this task type`)
    }
    if (priority === 'quota' && capability < 0.5) {
      reasons.push('额度权重较高，但能力匹配一般')
      reasonsEn.push('Quota weighted highly, but capability match is modest')
    }

    ranking.push({
      agentId: agent.id,
      agentName: agent.name,
      score,
      eligible: blockedBy.length === 0,
      blockedBy,
      blockedByEn,
      reasons,
      reasonsEn,
      capability: Number(capability.toFixed(3)),
      quotaKnown: hasQuota,
      quotaPercent: hasQuota ? round(quotaNorm * 100) : null,
      quotaRawPercent: agent.primaryQuotaPercent ?? null,
      quotaPace: quotaInfo.pace,
      runningCount: running,
      maxConcurrent,
      model: agent.model || null,
      factors: {
        capability: Number(weighted.capability.toFixed(1)),
        quota: Number(weighted.quota.toFixed(1)),
        load: Number(weighted.load.toFixed(1)),
        reliability: Number(weighted.reliability.toFixed(1)),
      },
    })
  }

  ranking.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1
    if (b.score !== a.score) return b.score - a.score
    if (b.capability !== a.capability) return b.capability - a.capability
    return a.agentName.localeCompare(b.agentName)
  })
  ranking.forEach((item, index) => { item.rank = index + 1 })

  const recommendedId = ranking.find(item => item.eligible)?.agentId ?? null
  for (const item of ranking) item.recommended = item.agentId === recommendedId

  let reasonNoEligible = null
  let reasonNoEligibleEn = null
  if (!recommendedId) {
    if (ranking.length === 0) {
      reasonNoEligible = '还没有配置任何 Agent。'
      reasonNoEligibleEn = 'No agents are configured yet.'
    }
    else {
      const top = ranking[0]
      const typed = ranking.find(item => item.eligible)
      if (!typed) {
        reasonNoEligible = `当前没有可派发的 Agent：${top.agentName} ${top.blockedBy.join('、') || '不可用'}。`
        reasonNoEligibleEn = `No agent can take this task right now: ${top.agentName} — ${top.blockedByEn.join(', ') || 'unavailable'}.`
      }
    }
  }

  const topEligible = ranking.find(item => item.eligible)
  const unconnected = ranking
    .filter(item => !item.eligible && item.blockedBy.some(reason => reason.includes('CLI') || reason.includes('可执行')))
  const tip = topEligible && unconnected.length
    ? `${unconnected.slice(0, 2).map(item => item.agentName).join('、')} 尚未连接 CLI；连接后会自动参与推荐。`
    : null
  const tipEn = topEligible && unconnected.length
    ? `${unconnected.slice(0, 2).map(item => item.agentName).join(', ')} ${unconnected.length > 1 ? 'are' : 'is'} not connected to a CLI yet; routing will include them after connection.`
    : null

  return {
    taskType,
    taskTypeLabel: TYPE_LABELS[taskType]?.zh ?? taskType,
    taskTypeInferred: taskTypeInfo.inferred,
    taskTypeScores: taskTypeInfo.scores,
    priority,
    weights,
    ranking,
    recommendedId,
    eligibleCount: ranking.filter(item => item.eligible).length,
    reasonNoEligible,
    reasonNoEligibleEn,
    tip,
    tipEn,
  }
}

export { WEIGHTS }
