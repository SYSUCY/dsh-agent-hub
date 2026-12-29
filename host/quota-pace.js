/**
 * Quota pace: compare how much of a quota window has been consumed against how
 * much of the window's time has already elapsed. The idea (and the four-level
 * vocabulary) follows CC Switch's quota pace indicator, re-implemented for the
 * window / balance shapes this plugin reads. Pure functions, no I/O, so both the
 * host service and tests can use them directly.
 *
 * status:
 *   behind   – usage clearly below the elapsed timeline (roomy)
 *   on_pace  – usage roughly follows the clock (within ±2 points)
 *   ahead    – usage is running ahead of the clock (+3..+19 points)
 *   fast     – usage far ahead of the clock (>= +20 points)
 */

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const PACE_ON_PACE_TOLERANCE = 2
const PACE_AHEAD_THRESHOLD = 3
const PACE_FAST_THRESHOLD = 20

/** Derive the window length (ms) from a quota window's label or metadata. */
export function windowMsForWindow(window) {
  if (!window || typeof window !== 'object') return null
  const minutes = Number(window.windowDurationMins)
  if (Number.isFinite(minutes) && minutes > 0) return minutes * 60 * 1000
  const label = `${window.label || ''} ${window.labelEn || ''} ${window.key || ''}`.toLowerCase()
  if (!label.trim()) return null
  if (/5\s*[-_]?\s*(小时|hour)/.test(label) || /five[_-]?hour/.test(label)) return 5 * HOUR_MS
  if (/(7\s*[-_]?\s*(天|day)|每周|weekly|week)/.test(label) || /seven[_-]?day/.test(label)) return 7 * DAY_MS
  if (/(30\s*(天|day)|每月|monthly|month)/.test(label)) return 30 * DAY_MS
  if (/(每日|daily|24\s*(小时|hour)|1\s*天)/.test(label) || /day/.test(label)) return DAY_MS
  return null
}

/**
 * Compute the pace for a percentage-based window.
 *
 * @param {object} input
 * @param {number|null} input.remainingPercent  remaining quota, 0..100
 * @param {number|null} [input.utilizationPercent]  consumed quota, 0..100 (optional)
 * @param {string|number|null} input.resetsAt  end of the current window
 * @param {number} [input.windowMs]  explicit window length in ms
 * @param {number} [input.windowDurationMins]  explicit window length in minutes
 * @param {number} [input.nowMs]
 * @param {number|null} [input.queriedAt]  when the snapshot was read; elapsed time stops there
 */
export function computeQuotaPace(input) {
  if (!input || typeof input !== 'object') return null
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  let windowMs = Number.isFinite(input.windowMs) && input.windowMs > 0 ? input.windowMs : null
  if (!windowMs && Number.isFinite(input.windowDurationMins) && input.windowDurationMins > 0) {
    windowMs = input.windowDurationMins * 60 * 1000
  }
  if (!windowMs) windowMs = windowMsForWindow(input)
  if (!windowMs) return null
  const resetMs = input.resetsAt === null || input.resetsAt === undefined ? NaN : new Date(input.resetsAt).getTime()
  if (!Number.isFinite(resetMs)) return null
  const queriedAt = Number.isFinite(input.queriedAt) && input.queriedAt > 0 ? Math.min(nowMs, input.queriedAt) : nowMs
  if (resetMs <= nowMs) return null
  const leftMs = resetMs - nowMs
  if (leftMs > windowMs) return null

  let remaining = Number(input.remainingPercent)
  if (!Number.isFinite(remaining)) {
    const util = Number(input.utilizationPercent)
    if (!Number.isFinite(util)) return null
    remaining = 100 - util
  }
  remaining = Math.max(0, Math.min(100, remaining))
  const used = 100 - remaining

  const elapsedMs = Math.min(windowMs, Math.max(0, windowMs - (resetMs - queriedAt)))
  const elapsedPercent = Math.max(0, Math.min(100, (elapsedMs / windowMs) * 100))
  const elapsedRounded = Math.round(elapsedPercent)
  const usedRounded = Math.round(used)
  const deltaPercent = usedRounded - elapsedRounded

  let status = 'on_pace'
  if (deltaPercent >= PACE_FAST_THRESHOLD) status = 'fast'
  else if (deltaPercent >= PACE_AHEAD_THRESHOLD) status = 'ahead'
  else if (deltaPercent <= -PACE_AHEAD_THRESHOLD) status = 'behind'

  return {
    status,
    windowMs,
    elapsedPercent: Math.round(elapsedPercent * 10) / 10,
    elapsedRounded,
    usedPercent: Math.round(used * 10) / 10,
    deltaPercent,
    markerPercent: Math.round(elapsedPercent * 10) / 10,
    remainingMs: leftMs,
    resetsAt: new Date(resetMs).toISOString(),
  }
}

/**
 * Pace for a balance-style quota (remaining / total with a known cycle end).
 * Used by WorkBuddy-style monthly cycles where only the cycle end is known.
 */
export function computeBalancePace({ remaining, total, resetsAt, windowMs = 30 * DAY_MS, nowMs, queriedAt }) {
  const totalNumber = Number(total)
  const remainingNumber = Number(remaining)
  if (!Number.isFinite(totalNumber) || totalNumber <= 0 || !Number.isFinite(remainingNumber)) return null
  const remainingPercent = Math.max(0, Math.min(100, (remainingNumber / totalNumber) * 100))
  return computeQuotaPace({ remainingPercent, resetsAt, windowMs, nowMs, queriedAt })
}

/**
 * Human-friendly "resets in ..." parts. Returns null when the reset time is
 * missing or already past.
 */
export function resetCountdown(resetsAt, nowMs = Date.now()) {
  if (!resetsAt) return null
  const time = new Date(resetsAt).getTime()
  if (!Number.isFinite(time)) return null
  const diff = time - nowMs
  if (diff <= 0) return { expired: true, ms: 0, zh: '即将重置', en: 'resets soon' }
  if (diff < HOUR_MS) {
    const minutes = Math.max(1, Math.round(diff / 60_000))
    return { expired: false, ms: diff, zh: `${minutes} 分钟后重置`, en: `resets in ${minutes}m` }
  }
  if (diff < DAY_MS) {
    const hours = diff / HOUR_MS
    const text = hours >= 10 ? String(Math.round(hours)) : hours.toFixed(1)
    return { expired: false, ms: diff, zh: `${text} 小时后重置`, en: `resets in ${text}h` }
  }
  const days = diff / DAY_MS
  const text = days >= 10 ? String(Math.round(days)) : days.toFixed(1)
  return { expired: false, ms: diff, zh: `${text} 天后重置`, en: `resets in ${text}d` }
}

/**
 * Summarise quota samples into a burn-rate trend.
 * Each sample is `{ t, value }` where value is remaining credits (balance) or
 * remaining percent (window). Only positive consumption within `lookbackMs`
 * produces an ETA; refills (value went up) reset the baseline.
 */
export function computeQuotaTrend(samples, { lookbackMs = DAY_MS, nowMs = Date.now(), unit = '' } = {}) {
  if (!Array.isArray(samples) || samples.length < 2) return null
  const recent = samples
    .filter(sample => sample && Number.isFinite(sample.t) && Number.isFinite(sample.value) && nowMs - sample.t <= lookbackMs)
    .sort((a, b) => a.t - b.t)
  if (recent.length < 2) return null
  const latest = recent[recent.length - 1]
  // Walk back to the most recent refill: if the value jumped up between two
  // samples, the later sample is the new baseline so the refill itself does
  // not look like a gain.
  let base = recent[0]
  for (let i = recent.length - 1; i > 0; i--) {
    if (recent[i].value > recent[i - 1].value + 1e-9) {
      base = recent[i]
      break
    }
    base = recent[i - 1]
  }
  const hours = (latest.t - base.t) / HOUR_MS
  if (!(hours > 0.02)) return null
  const drop = base.value - latest.value
  if (!(drop > 0)) return null
  const perHour = drop / hours
  const etaHours = latest.value > 0 && perHour > 0 ? latest.value / perHour : null
  const clampedEta = etaHours !== null ? Math.min(etaHours, 24 * 30) : null
  return {
    baseAt: base.t,
    latestAt: latest.t,
    hours: Math.round(hours * 100) / 100,
    drop: Math.round(drop * 100) / 100,
    perHour: Math.round(perHour * 100) / 100,
    etaHours: clampedEta !== null ? Math.round(clampedEta * 100) / 100 : null,
    unit,
    samples: recent.length,
  }
}
