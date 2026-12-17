/**
 * Read Codex account rate limits through Codex's own documented local
 * app-server protocol (`account/rateLimits/read`). This is a read-only
 * request: it starts no agent turn, does not touch credentials and never
 * claims a reward. When the CLI is not signed in it returns a clear reason.
 */
import { spawn } from 'node:child_process'

function windowLabel(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '额度窗口'
  if (minutes <= 300) return '5 小时窗口'
  if (minutes <= 1440) return '每日窗口'
  if (minutes <= 10080) return '每周窗口'
  return `${Math.round(minutes / 60)} 小时窗口`
}

function normalizeWindow(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.usedPercent !== 'number') return null
  const usedPercent = Math.max(0, Math.min(100, raw.usedPercent))
  return {
    label: windowLabel(raw.windowDurationMins),
    windowDurationMins: Number.isFinite(raw.windowDurationMins) ? raw.windowDurationMins : null,
    usedPercent,
    remainingPercent: Math.max(0, 100 - usedPercent),
    resetsAt: typeof raw.resetsAt === 'number' && raw.resetsAt > 0
      ? new Date(raw.resetsAt * 1000).toISOString()
      : null,
  }
}

export function parseCodexRateLimitResult(result) {
  const root = result && typeof result === 'object' ? result : {}
  const buckets = root.rateLimitsByLimitId && typeof root.rateLimitsByLimitId === 'object'
    ? root.rateLimitsByLimitId
    : null
  const rate = root.rateLimits || (buckets ? buckets.codex || Object.values(buckets)[0] : null)
  if (!rate || typeof rate !== 'object') return { ok: false, reason: 'empty', message: 'Codex 没有返回额度窗口。' }
  const windows = []
  const primary = normalizeWindow(rate.primary)
  const secondary = normalizeWindow(rate.secondary)
  if (primary) windows.push({ key: 'primary', ...primary })
  if (secondary) windows.push({ key: 'secondary', ...secondary })
  if (windows.length === 0) return { ok: false, reason: 'empty', message: 'Codex 账户没有可读取的额度窗口。' }
  return {
    ok: true,
    windows,
    primary: windows[0] || null,
    secondary: windows[1] || null,
    planType: rate.planType ?? null,
    limitName: rate.limitName ?? null,
    credits: rate.credits ?? null,
    rateLimitReachedType: rate.rateLimitReachedType ?? null,
    ordinaryUsageAllowed: root.ordinaryUsageAllowed ?? null,
    source: 'codex-app-server',
    updatedAt: Date.now(),
  }
}

export async function probeCodexRateLimits(executable, options = {}) {
  if (!executable) return { ok: false, reason: 'no_executable', message: '未找到 Codex 可执行文件。' }
  const timeoutMs = options.timeoutMs ?? 9000
  return new Promise(resolve => {
    let settled = false
    let buffer = ''
    let stderrTail = ''
    let child
    let timer
    const finish = value => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try { child?.stdin?.end() } catch {}
      try { child?.kill() } catch {}
      resolve(value)
    }
    try {
      child = spawn(executable, ['app-server', '--stdio'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env },
      })
    } catch (error) {
      resolve({ ok: false, reason: 'spawn_failed', message: `无法启动 Codex 额度查询：${error.message}` })
      return
    }
    timer = setTimeout(() => finish({ ok: false, reason: 'timeout', message: 'Codex 官方额度查询超时。' }), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    child.on('error', error => finish({ ok: false, reason: 'spawn_failed', message: `无法启动 Codex 额度查询：${error.message}` }))
    child.on('exit', () => {
      if (!settled) finish({ ok: false, reason: 'exited', message: stderrTail.trim() || 'Codex 额度查询进程提前退出。' })
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { stderrTail = `${stderrTail}${chunk}`.slice(-2000) })
    child.stdout.setEncoding('utf8')
    const send = message => {
      try { child.stdin.write(`${JSON.stringify(message)}\n`) } catch {}
    }
    const handleLine = line => {
      let message
      try { message = JSON.parse(line) } catch { return }
      if (message.id === 1) {
        if (message.error) {
          finish({ ok: false, reason: 'initialize_failed', message: String(message.error.message || 'Codex app-server 初始化失败。') })
          return
        }
        send({ id: 2, method: 'account/rateLimits/read', params: {} })
      } else if (message.id === 2) {
        if (message.error) {
          const detail = String(message.error.message || '')
          const notAuthenticated = /authentication required|not logged in|unauthenticated/i.test(detail)
          finish({
            ok: false,
            reason: notAuthenticated ? 'not_authenticated' : 'request_failed',
            message: notAuthenticated ? 'Codex CLI 尚未登录；登录后会自动读取官方额度。' : (detail || 'Codex 官方额度查询失败。'),
          })
          return
        }
        finish(parseCodexRateLimitResult(message.result))
      }
    }
    child.stdout.on('data', chunk => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (line) handleLine(line)
      }
      if (buffer.length > 1_000_000) buffer = buffer.slice(-200_000)
    })
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent-hub', version: '0.1.0' } } })
  })
}
