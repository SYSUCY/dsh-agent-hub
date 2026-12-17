/**
 * Read-only official usage/limit probes.
 *
 * Like other local agent managers (e.g. CC Switch), these probes reuse the
 * login credentials that the official CLI already stored on this machine and
 * call the provider's official usage endpoint with a short timeout. Tokens are
 * only read from disk/env in memory for the request and are never logged,
 * returned, or persisted by Agent Hub.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const CLAUDE_BETA = 'oauth-2025-04-20'

function clampPercent(value) {
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10))
}

export function parseClaudeCredentials(text) {
  let root
  try { root = JSON.parse(String(text ?? '')) } catch { return '' }
  if (!root || typeof root !== 'object') return ''
  const oauth = root.claudeAiOauth || root.claude_ai_oauth || root.claudeAiOAuth || root
  const token = oauth?.accessToken || oauth?.access_token || root.accessToken || root.access_token
  if (typeof token !== 'string' || !token.trim()) return ''
  const expiresAt = Number(oauth?.expiresAt ?? oauth?.expires_at ?? 0)
  if (expiresAt > 0 && expiresAt < Date.now()) return ''
  return token.trim()
}

/**
 * Candidate locations for the Claude Code OAuth token. We only read them; we
 * never write back or refresh them (the CLI owns the credential lifecycle).
 */
function claudeTokenSources() {
  const home = os.homedir()
  const sources = []
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) sources.push({ kind: 'env', value: process.env.CLAUDE_CODE_OAUTH_TOKEN })
  const candidates = [
    path.join(home, '.claude', '.credentials.json'),
    path.join(home, '.config', 'claude', '.credentials.json'),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'Claude', '.credentials.json') : '',
  ].filter(Boolean)
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue
    try {
      const token = parseClaudeCredentials(fs.readFileSync(file, 'utf8'))
      if (token) sources.push({ kind: 'file', value: token, file })
    } catch { /* ignore unreadable credential files */ }
  }
  return sources
}

export function normalizeClaudeUsage(json) {
  if (!json || typeof json !== 'object') return []
  const readWindow = (data, label, labelEn) => {
    if (!data || typeof data !== 'object') return null
    const util = Number(data.utilization ?? data.used_percent ?? data.percent)
    if (!Number.isFinite(util)) return null
    const used = Math.max(0, Math.min(100, util))
    return {
      label,
      labelEn,
      remainingPercent: clampPercent(100 - used),
      utilizationPercent: clampPercent(used),
      resetsAt: data.resets_at || data.resetsAt || null,
    }
  }
  return [
    readWindow(json.five_hour, '5 小时', '5-hour'),
    readWindow(json.seven_day, '7 天', '7-day'),
    readWindow(json.seven_day_opus, '7 天 Opus', '7-day Opus'),
    readWindow(json.seven_day_sonnet, '7 天 Sonnet', '7-day Sonnet'),
    readWindow(json.extra_usage, '额外用量', 'Extra usage'),
  ].filter(Boolean)
}

/**
 * Query the official Claude Code OAuth usage endpoint (read-only).
 * Returns the same neutral shape as probeCodexRateLimits.
 */
export async function probeClaudeUsage(options = {}) {
  const sources = options.token ? [{ kind: 'option', value: options.token }] : claudeTokenSources()
  if (sources.length === 0) {
    return {
      ok: false,
      reason: 'not_authenticated',
      message: '未找到 Claude Code 登录凭据（~/.claude/.credentials.json 或 CLAUDE_CODE_OAUTH_TOKEN）；登录 Claude CLI 后会自动读取官方额度。',
    }
  }
  const token = sources[0].value
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 8000)
  timer.unref?.()
  try {
    const response = await fetch(CLAUDE_USAGE_URL, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'anthropic-beta': CLAUDE_BETA,
        accept: 'application/json',
        'user-agent': 'agent-hub/0.4',
      },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: 'not_authenticated', message: 'Claude Code 凭据已失效或无权限（请重新登录 Claude CLI）。' }
    }
    if (!response.ok) {
      return { ok: false, reason: 'http_error', message: `Claude 官方用量接口返回 HTTP ${response.status}。` }
    }
    const json = await response.json().catch(() => null)
    const windows = normalizeClaudeUsage(json)
    if (!windows.length) {
      return { ok: false, reason: 'empty_response', message: 'Claude 官方用量接口没有返回可识别的额度窗口。' }
    }
    return {
      ok: true,
      windows,
      primary: windows[0],
      updatedAt: Date.now(),
    }
  } catch (error) {
    const aborted = error?.name === 'AbortError'
    return {
      ok: false,
      reason: aborted ? 'timeout' : 'network_error',
      message: aborted ? 'Claude 官方用量接口请求超时。' : `无法连接 Claude 官方用量接口：${error.message ?? error}`,
    }
  } finally {
    clearTimeout(timer)
  }
}
