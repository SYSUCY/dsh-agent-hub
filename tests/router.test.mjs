import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaFactor, routeTask } from '../host/router.js'

const agent = (overrides = {}) => ({
  id: 'a', name: 'Agent A', typeScores: { coding: 0.8, office: 0.4, research: 0.5, writing: 0.5, general: 0.6 },
  enabled: true, runnable: true, quotaKnown: true, primaryQuotaPercent: 60,
  runningCount: 0, maxConcurrent: 1, reliability: 0.8, taskStats: {}, ...overrides,
})

test('quotaFactor discounts fast pace and boosts imminent reset', () => {
  const fast = quotaFactor(agent({ quota: { pace: { status: 'fast' } } }))
  assert.equal(fast.known, true)
  assert.ok(fast.norm < 0.3, `fast pace should reduce factor, got ${fast.norm}`)

  const behind = quotaFactor(agent({ quota: { pace: { status: 'behind' } } }))
  assert.ok(behind.norm > 0.6)

  const resetSoon = quotaFactor(agent({
    primaryQuotaPercent: 20,
    quota: { resetAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() },
  }))
  assert.equal(resetSoon.resetSoon, true)
  assert.ok(resetSoon.norm >= 0.8)

  const unknown = quotaFactor(agent({ quotaKnown: false, primaryQuotaPercent: null }))
  assert.equal(unknown.known, false)
  assert.equal(unknown.norm, 0.45)
})

test('routeTask ranks coding agent higher for coding tasks', () => {
  const coder = agent({ id: 'coder', name: 'Coder', typeScores: { coding: 0.95, general: 0.5 } })
  const writer = agent({ id: 'writer', name: 'Writer', typeScores: { coding: 0.2, general: 0.6 } })
  const result = routeTask([writer, coder], { prompt: '实现一个 TypeScript 登录页面并补单元测试', taskType: 'coding' })
  assert.equal(result.taskType, 'coding')
  assert.equal(result.recommendedId, 'coder')
  assert.equal(result.ranking[0].agentId, 'coder')
  assert.ok(result.ranking[0].score > result.ranking[1].score)
})

test('routeTask handles busy agents with allowQueue', () => {
  const busy = agent({ id: 'busy', name: 'Busy', runningCount: 1, maxConcurrent: 1 })
  const strict = routeTask([busy], { prompt: '写代码', allowQueue: false })
  assert.equal(strict.ranking[0].eligible, false)
  assert.ok(strict.ranking[0].blockedBy.some(text => text.includes('正在执行')))

  const queued = routeTask([busy], { prompt: '写代码', allowQueue: true })
  assert.equal(queued.ranking[0].eligible, true)
  assert.equal(queued.recommendedId, 'busy')
})

test('routeTask blends task-type history into reliability', () => {
  const typed = agent({
    id: 'typed', name: 'Typed',
    taskStats: { succeeded: 0, failed: 3, byType: { coding: { succeeded: 5, failed: 0 } } },
  })
  const result = routeTask([typed], { prompt: '写代码', taskType: 'coding' })
  assert.equal(result.recommendedId, 'typed')
  assert.ok(result.ranking[0].reasons.some(line => line.includes('该类型历史成功 5/5')))
  assert.ok(result.ranking[0].factors.reliability > 10)
})
