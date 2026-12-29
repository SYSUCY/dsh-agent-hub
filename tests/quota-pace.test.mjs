import test from 'node:test'
import assert from 'node:assert/strict'
import { computeQuotaPace, computeQuotaTrend, resetCountdown, windowMsForWindow } from '../host/quota-pace.js'

const HOUR = 3600 * 1000
const DAY = 24 * HOUR

test('window length is inferred from labels', () => {
  assert.equal(windowMsForWindow({ label: '5 小时' }), 5 * HOUR)
  assert.equal(windowMsForWindow({ label: '7 天' }), 7 * DAY)
  assert.equal(windowMsForWindow({ label: 'Weekly' }), 7 * DAY)
  assert.equal(windowMsForWindow({ labelEn: '5-hour' }), 5 * HOUR)
  assert.equal(windowMsForWindow({ label: 'unknown' }), null)
})

test('computeQuotaPace classifies behind / on_pace / ahead / fast', () => {
  const now = Date.now()
  const base = { resetsAt: new Date(now + 2.5 * HOUR).toISOString(), windowMs: 5 * HOUR, nowMs: now }
  assert.equal(computeQuotaPace({ ...base, remainingPercent: 80 }).status, 'behind')
  assert.equal(computeQuotaPace({ ...base, remainingPercent: 50 }).status, 'on_pace')
  assert.equal(computeQuotaPace({ ...base, remainingPercent: 40 }).status, 'ahead')
  assert.equal(computeQuotaPace({ ...base, remainingPercent: 10 }).status, 'fast')
  assert.equal(computeQuotaPace({ ...base, remainingPercent: Number.NaN, utilizationPercent: 75 }).status, 'fast')
  assert.equal(computeQuotaPace({ resetsAt: null, remainingPercent: 50 }), null)
})

test('resetCountdown formats near and far resets', () => {
  const now = Date.now()
  const soon = resetCountdown(now + 2.5 * HOUR, now)
  assert.equal(soon.expired, false)
  assert.match(soon.zh, /小时后重置/)
  assert.match(soon.en, /resets in/)
  const days = resetCountdown(now + 3 * DAY, now)
  assert.match(days.zh, /天后重置/)
  const expired = resetCountdown(now - 1000, now)
  assert.equal(expired.expired, true)
  assert.equal(resetCountdown(null, now), null)
})

test('computeQuotaTrend computes drop, rate and ETA and resets baseline after refill', () => {
  const now = Date.now()
  const drop = computeQuotaTrend([{ t: now - HOUR, value: 500 }, { t: now - 30 * 60 * 1000, value: 440 }], { nowMs: now, unit: '积分' })
  assert.ok(drop)
  assert.equal(drop.drop, 60)
  assert.equal(drop.hours, 0.5)
  assert.equal(drop.perHour, 120)
  assert.ok(drop.etaHours > 0)

  const refill = computeQuotaTrend([
    { t: now - HOUR, value: 100 },
    { t: now - 20 * 60 * 1000, value: 300 },
    { t: now - 10 * 60 * 1000, value: 280 },
  ], { nowMs: now })
  assert.ok(refill)
  assert.equal(refill.drop, 20)

  assert.equal(computeQuotaTrend([{ t: now, value: 1 }], { nowMs: now }), null)
})
