/**
 * Local usage statistics, borrowed from CC Switch's idea of reading each
 * agent's own on-disk session logs to show real token / credit consumption
 * without a proxy in the middle. Everything here is read-only and offline:
 * we only aggregate token counters and credits that the agent clients already
 * wrote to their own local transcripts.
 *
 * Supported sources (all optional; missing folders are skipped silently):
 *   Claude Code   ~/.claude/projects/**\/*.jsonl                 message.usage
 *   Codex         ~/.codex/sessions/YYYY/MM/DD/*.jsonl          event_msg token_count
 *   WorkBuddy     ~/.workbuddy/projects/**\/*.jsonl             providerData.rawUsage (+ credit)
 *   Qoder         ~/.qoder/projects/**\/*.jsonl                 message.usage (+ credits)
 *   DSH           ~/.dsh/sessions/<ws>/<session>/session.v4.jsonl(.zstd)  assistant/message usage
 *
 * Results are cached in memory with a short TTL and per-file caching keyed by
 * mtime+size, so repeated snapshot reads do not re-parse unchanged files.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { AGENT_BY_ID } from './catalog.js'

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_FILE_BYTES = 48 * 1024 * 1024
const CACHE_TTL_MS = 60_000
const MAX_FILES_PER_SOURCE = 600
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

let cache = { key: '', at: 0, data: null, files: new Map() }

export function clearUsageCache() {
  cache = { key: '', at: 0, data: null, files: new Map() }
}

const num = value => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function startOfDay(ms) {
  const date = new Date(ms)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function localDayKey(ms) {
  const d = new Date(ms)
  const pad = v => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function emptyBucket() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, requests: 0, credits: 0 }
}

function addEntry(bucket, entry) {
  bucket.input += entry.i
  bucket.output += entry.o
  bucket.cacheRead += entry.cr
  bucket.cacheWrite += entry.cw
  bucket.total += entry.i + entry.o + entry.cr + entry.cw
  bucket.credits += entry.c
  bucket.requests += 1
}

function roundCredits(value) {
  return Math.round(value * 1000) / 1000
}

// ---------------------------------------------------------------------------
// Parsers: each returns [{ t, i, o, cr, cw, c }] (timestamp ms; fresh input,
// output, cache read, cache write tokens; credits/points spent).
// ---------------------------------------------------------------------------

function parseClaudeLike(text) {
  const entries = []
  const seen = new Set()
  for (const line of text.split('\n')) {
    if (!line || !line.includes('"usage"')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type !== 'assistant') continue
    const usage = o.message?.usage
    if (!usage || typeof usage !== 'object') continue
    const key = `${o.message?.id || o.requestId || o.uuid || ''}|${usage.request_id || ''}`
    if (key !== '|') {
      if (seen.has(key)) continue
      seen.add(key)
    }
    const t = Date.parse(o.timestamp) || 0
    if (!t) continue
    entries.push({
      t,
      i: num(usage.input_tokens),
      o: num(usage.output_tokens),
      cr: num(usage.cache_read_input_tokens),
      cw: num(usage.cache_creation_input_tokens),
      c: num(usage.credits ?? usage.original_credits),
    })
  }
  return entries
}

function parseCodex(text) {
  let last = null
  let lastAt = 0
  for (const line of text.split('\n')) {
    if (!line || !line.includes('token_count')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type !== 'event_msg' || o.payload?.type !== 'token_count') continue
    const total = o.payload?.info?.total_token_usage
    if (!total || typeof total !== 'object') continue
    last = total
    lastAt = Date.parse(o.timestamp) || lastAt
  }
  if (!last || !lastAt) return []
  const cached = num(last.cached_input_tokens)
  return [{
    t: lastAt,
    i: Math.max(0, num(last.input_tokens) - cached),
    o: num(last.output_tokens),
    cr: cached,
    cw: num(last.cache_write_input_tokens),
    c: 0,
  }]
}

function parseWorkBuddy(text) {
  const entries = []
  const seen = new Set()
  for (const line of text.split('\n')) {
    if (!line || !line.includes('rawUsage')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    const usage = o.providerData?.rawUsage
    if (!usage || typeof usage !== 'object') continue
    const key = o.id || `${o.conversationRequestId || ''}:${o.timestamp || ''}`
    if (key) {
      if (seen.has(key)) continue
      seen.add(key)
    }
    const t = typeof o.timestamp === 'number' ? o.timestamp : (Date.parse(o.timestamp || o.createdAt) || 0)
    if (!t) continue
    const prompt = num(usage.prompt_tokens)
    const cached = num(usage.prompt_cache_hit_tokens) || num(usage.prompt_tokens_details?.cached_tokens) || num(usage.cached_tokens)
    const cacheWrite = num(usage.cache_creation_input_tokens) || num(usage.prompt_cache_write_tokens)
    entries.push({
      t,
      i: Math.max(0, prompt - cached),
      o: num(usage.completion_tokens),
      cr: cached,
      cw: cacheWrite,
      c: num(usage.credit),
    })
  }
  return entries
}

function decodeDshBuffer(buffer) {
  if (buffer.length >= 4 && buffer[0] === 0x28 && buffer[1] === 0xb5 && buffer[2] === 0x2f && buffer[3] === 0xfd) {
    const frames = []
    let index = 0
    let pos = 0
    while ((pos = buffer.indexOf(ZSTD_MAGIC, index)) !== -1) {
      frames.push(pos)
      index = pos + 4
    }
    const chunks = []
    for (let i = 0; i < frames.length; i++) {
      const end = i + 1 < frames.length ? frames[i + 1] : buffer.length
      try { chunks.push(zlib.zstdDecompressSync(buffer.subarray(frames[i], end))) } catch { /* skip damaged frame */ }
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  return buffer.toString('utf8')
}

function parseDsh(text) {
  const entries = []
  const seen = new Set()
  for (const line of text.split('\n')) {
    if (!line || !line.includes('"usage"') || !line.includes('assistant/message')) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type !== 'assistant/message') continue
    const usage = o.data?.usage
    if (!usage || typeof usage !== 'object') continue
    const t = typeof o.time === 'number' ? o.time : (Date.parse(o.time) || 0)
    if (!t) continue
    const key = Number.isFinite(o.seq) ? String(o.seq) : `${t}:${usage.totalTokens ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({
      t,
      i: num(usage.inputTokens),
      o: num(usage.outputTokens),
      cr: num(usage.cacheReadTokens),
      cw: num(usage.cacheWriteTokens),
      c: 0,
    })
  }
  return entries
}

// ---------------------------------------------------------------------------
// File discovery
// ---------------------------------------------------------------------------

function walkFiles(root, { maxDepth, match, out, limit }) {
  if (!root || out.length >= limit) return
  let stat
  try { stat = fs.statSync(root) } catch { return }
  if (!stat.isDirectory()) return
  let entries
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (out.length >= limit) return
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      if (maxDepth > 0) walkFiles(full, { maxDepth: maxDepth - 1, match, out, limit })
    } else if (entry.isFile() && match(entry.name)) {
      out.push(full)
    }
  }
}

function homeDir() {
  return os.homedir()
}

function resolveSources() {
  const home = homeDir()
  const env = process.env
  const join = (...parts) => path.join(...parts)
  return [
    {
      agentId: 'claude-code',
      name: AGENT_BY_ID['claude-code']?.name || 'Claude Code',
      roots: [join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects')],
      maxDepth: 5,
      match: name => name.endsWith('.jsonl'),
      binary: false,
      parse: parseClaudeLike,
    },
    {
      agentId: 'codex',
      name: AGENT_BY_ID.codex?.name || 'Codex',
      roots: [join(env.CODEX_HOME || join(home, '.codex'), 'sessions')],
      maxDepth: 6,
      match: name => name.endsWith('.jsonl'),
      binary: false,
      parse: parseCodex,
    },
    {
      agentId: 'workbuddy',
      name: AGENT_BY_ID.workbuddy?.name || 'WorkBuddy',
      roots: [join(home, '.workbuddy', 'projects'), join(home, '.workbuddy-ai', 'projects')],
      maxDepth: 4,
      match: name => name.endsWith('.jsonl'),
      binary: false,
      parse: parseWorkBuddy,
    },
    {
      agentId: 'qoder',
      name: AGENT_BY_ID.qoder?.name || 'Qoder',
      roots: [join(home, '.qoder', 'projects'), join(home, '.qoder-cn', 'projects')],
      maxDepth: 4,
      match: name => name.endsWith('.jsonl'),
      binary: false,
      parse: parseClaudeLike,
    },
    {
      agentId: 'dsh',
      name: 'DeepSeek Harness',
      roots: [join(env.DSH_HOME || join(home, '.dsh'), 'sessions')],
      maxDepth: 4,
      match: name => name === 'session.v4.jsonl.zstd' || name === 'session.v4.jsonl',
      binary: true,
      parse: parseDsh,
    },
  ]
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * @param {object} [options]
 * @param {number} [options.nowMs]
 * @param {boolean} [options.force]
 * @param {number} [options.ttlMs]
 */
export async function collectUsageStats(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const ttl = Number.isFinite(options.ttlMs) ? options.ttlMs : CACHE_TTL_MS
  const todayStart = startOfDay(nowMs)
  const weekStart = startOfDay(nowMs - 6 * DAY_MS)
  const key = `${localDayKey(todayStart)}:${localDayKey(weekStart)}`
  if (!options.force && cache.data && cache.key === key && nowMs - cache.at < ttl) {
    return { ...cache.data, cached: true, generatedAt: cache.at }
  }

  const sources = options.sources || resolveSources()
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : MAX_FILES_PER_SOURCE
  const scanFrom = weekStart - DAY_MS
  const nextFiles = new Map()
  const perAgent = new Map()
  const scanned = { files: 0, parsed: 0, fromCache: 0, skippedLarge: 0, errors: 0 }

  for (const source of sources) {
    const files = []
    for (const root of source.roots || []) {
      walkFiles(root, { maxDepth: source.maxDepth ?? 4, match: source.match, out: files, limit: maxFiles })
    }
    if (!files.length) continue
    const bucket = perAgent.get(source.agentId) || {
      agentId: source.agentId,
      name: source.name || AGENT_BY_ID[source.agentId]?.name || source.agentId,
      today: emptyBucket(),
      week: emptyBucket(),
      lastAt: null,
      files: 0,
    }
    perAgent.set(source.agentId, bucket)

    let processed = 0
    for (const file of files) {
      processed += 1
      if (processed % 3 === 0) await new Promise(resolve => setImmediate(resolve))
      let stat
      try { stat = fs.statSync(file) } catch { continue }
      if (stat.mtimeMs < scanFrom) continue
      if (stat.size > MAX_FILE_BYTES) {
        scanned.skippedLarge += 1
        continue
      }
      scanned.files += 1
      let entry = cache.files.get(file)
      if (entry && entry.mtimeMs === stat.mtimeMs && entry.size === stat.size) {
        scanned.fromCache += 1
      } else {
        try {
          const raw = fs.readFileSync(file)
          const text = source.binary ? decodeDshBuffer(raw) : raw.toString('utf8')
          const entries = source.parse(text).filter(item => item.t >= scanFrom)
          entry = { mtimeMs: stat.mtimeMs, size: stat.size, entries }
          scanned.parsed += 1
        } catch {
          scanned.errors += 1
          continue
        }
      }
      nextFiles.set(file, entry)
      let touched = false
      for (const item of entry.entries) {
        if (item.t > nowMs + 5 * 60 * 1000) continue
        if (item.t < weekStart) continue
        touched = true
        addEntry(bucket.week, item)
        if (item.t >= todayStart) addEntry(bucket.today, item)
        if (!bucket.lastAt || item.t > bucket.lastAt) bucket.lastAt = item.t
      }
      if (touched) bucket.files += 1
    }
  }

  cache.files = nextFiles

  const agents = [...perAgent.values()]
    .filter(bucket => bucket.week.requests > 0 || bucket.week.credits > 0)
    .map(bucket => ({
      ...bucket,
      today: { ...bucket.today, credits: roundCredits(bucket.today.credits) },
      week: { ...bucket.week, credits: roundCredits(bucket.week.credits) },
    }))
    .sort((a, b) => (b.today.total + b.today.credits * 1000) - (a.today.total + a.today.credits * 1000) || (b.week.total - a.week.total))

  const totals = { today: emptyBucket(), week: emptyBucket() }
  for (const agent of agents) {
    for (const field of Object.keys(totals.today)) {
      totals.today[field] += agent.today[field]
      totals.week[field] += agent.week[field]
    }
  }
  totals.today.credits = roundCredits(totals.today.credits)
  totals.week.credits = roundCredits(totals.week.credits)

  const data = {
    generatedAt: nowMs,
    cached: false,
    today: localDayKey(nowMs),
    weekStart: localDayKey(weekStart),
    agents,
    totals,
    scanned,
    note: '来自本机各 Agent 自己写入的会话日志（只读聚合，不联网）。Codex 使用会话最后累计值；WorkBuddy/Qoder 的积分/credits 取自日志里的对应字段，仅供参考。',
    noteEn: 'Aggregated locally from each agent’s own session logs (read-only, offline). Codex uses the last cumulative total of each session; WorkBuddy/Qoder points are the credit fields recorded in their logs, for reference only.',
  }
  cache = { key, at: nowMs, data, files: nextFiles }
  return data
}

/** Compact form for the DSH tool output. */
export function compactUsageStats(stats) {
  return {
    today: stats.today,
    weekStart: stats.weekStart,
    generatedAt: stats.generatedAt,
    totals: stats.totals,
    agents: (stats.agents || []).map(agent => ({
      agentId: agent.agentId,
      name: agent.name,
      today: agent.today,
      week: agent.week,
      lastAt: agent.lastAt,
    })),
    note: stats.note,
  }
}
