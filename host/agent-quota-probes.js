/**
 * Read-only official quota probes for WorkBuddy, Qoder, Zhipu (ZCode / GLM
 * Coding Plan) and Kimi. Each probe reuses credentials or official local
 * interfaces already present on this machine; nothing is written back, and no
 * token / ticket / key is ever logged or persisted by Agent Hub.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import crypto from 'node:crypto'

// ---------------------------------------------------------------------------
// WorkBuddy — official credits via the desktop app's local WBIPC channel.
// This mirrors the read-only requests the WorkBuddy desktop app itself makes:
// it reuses the app's current sign-in through its local IPC broker, never
// reads the encrypted token blob and never calls any write/check-in endpoint.
// ---------------------------------------------------------------------------

const WB_PROTOCOL = 1
const WB_PIPE = 'wb.request'
const WB_METHOD = 'http.fetch'
const WB_SUMMARY_PATH = '/billing/meter/get-user-resource-summary'
const WB_ENTERPRISE_PATH = '/v2/billing/meter/get-enterprise-user-usage'

function wbBase64Url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function wbNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

function workbuddyConfigDirs() {
  const home = os.homedir()
  return [
    process.env.WORKBUDDY_CONFIG_DIR,
    process.env.WORKBUDDY_AI_CONFIG_DIR,
    path.join(home, '.workbuddy'),
    path.join(home, '.workbuddy-ai'),
  ].filter(Boolean)
}

function readWorkBuddyDiscovery() {
  for (const dir of workbuddyConfigDirs()) {
    const file = path.join(dir, 'wbipc', 'endpoint.json')
    if (!fs.existsSync(file)) continue
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
      const endpoint = typeof doc.endpoint === 'string' ? doc.endpoint.trim() : ''
      const ticket = typeof doc.ticket === 'string' ? doc.ticket.trim() : ''
      if (endpoint && ticket) return { endpoint, ticket, dir }
    } catch { /* try the next candidate */ }
  }
  return null
}

function workbuddyIsEnterprise(dir) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'auth', 'workbuddy-desktop.info'), 'utf8'))
    const account = info?.account || {}
    return account.isCurrentOneIdEnterprise === true || account.accountType === 'enterprise' || Boolean(account.enterpriseId)
  } catch {
    return false
  }
}

function wbProof(ticket, server, endpoint, clientNonce, serverNonce) {
  const hmac = crypto.createHmac('sha256', ticket)
  const parts = [server ? 'wbipc-s' : 'wbipc-c', String(WB_PROTOCOL), endpoint, clientNonce, serverNonce]
  for (const part of parts) {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(Buffer.byteLength(part))
    hmac.update(length)
    hmac.update(part)
  }
  return wbBase64Url(hmac.digest())
}

function parseWorkBuddyTime(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = String(value).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text)
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/)
  if (!match) return null
  const [, y, m, d, hh, mm, ss] = match
  return Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh) - 8, Number(mm), Number(ss))
}

function parseWorkBuddySummary(doc) {
  if (!doc || Number(doc.code) !== 0 || !doc.data || typeof doc.data !== 'object') {
    return { ok: false, reason: 'failed', message: 'WorkBuddy 额度接口返回了无法识别的数据。', messageEn: 'WorkBuddy quota endpoint returned an unexpected response.' }
  }
  const data = doc.data
  const packages = Array.isArray(data.Packages) ? data.Packages : []
  let total = 0
  let remaining = 0
  let used = 0
  for (const item of packages) {
    total += wbNumber(item?.CycleTotalCapacity)
    remaining += wbNumber(item?.CycleRemainCapacity)
    used += wbNumber(item?.CycleUsedCapacity)
  }
  const percent = total > 0 ? Math.round(Math.max(0, Math.min(100, (remaining / total) * 100)) * 10) / 10 : (remaining > 0 ? 100 : 0)
  return {
    ok: true,
    kind: 'balance',
    planName: typeof data.SubscriptionPackageName === 'string' && data.SubscriptionPackageName.trim() ? data.SubscriptionPackageName.trim() : null,
    isPaid: data.IsPaidUser === true,
    total,
    remaining,
    used,
    unit: '积分',
    percent,
    exhausted: total > 0 && remaining <= 0,
    unlimited: false,
    updatedAt: Date.now(),
    sourceLabel: 'WorkBuddy 官方只读',
  }
}

function parseWorkBuddyEnterprise(doc) {
  if (!doc || Number(doc.code) !== 0 || !doc.data || typeof doc.data !== 'object') {
    return { ok: false, reason: 'failed', message: 'WorkBuddy 企业额度接口返回了无法识别的数据。', messageEn: 'WorkBuddy enterprise quota endpoint returned an unexpected response.' }
  }
  const data = doc.data
  const rawLimit = data.limitNum ?? data.limit_num
  const limit = Number(rawLimit)
  if (!Number.isFinite(limit)) {
    return { ok: false, reason: 'failed', message: 'WorkBuddy 企业额度接口没有返回限额。', messageEn: 'WorkBuddy enterprise quota endpoint did not return a limit.' }
  }
  const used = wbNumber(data.credit ?? data.used_num)
  const unlimited = limit < 0
  const total = unlimited ? 0 : limit
  const remaining = unlimited ? 0 : Math.max(0, limit - used)
  return {
    ok: true,
    kind: 'balance',
    planName: null,
    isPaid: true,
    total,
    remaining,
    used,
    unit: '积分',
    percent: unlimited ? 100 : (total > 0 ? Math.round(Math.max(0, Math.min(100, (remaining / total) * 100)) * 10) / 10 : 0),
    exhausted: !unlimited && remaining <= 0,
    unlimited,
    resetAt: parseWorkBuddyTime(data.cycleEndTime ?? data.cycle_end_time),
    updatedAt: Date.now(),
    sourceLabel: 'WorkBuddy 企业版只读',
  }
}

/**
 * Read-only WorkBuddy credits via its local WBIPC broker. Requires the
 * WorkBuddy desktop app to be running and signed in. The discovery ticket is
 * only used for the local HMAC handshake and is never logged or returned.
 */
export function probeWorkBuddyQuota(options = {}) {
  return new Promise(resolve => {
    const discovery = readWorkBuddyDiscovery()
    if (!discovery) {
      resolve({
        ok: false,
        reason: 'not_running',
        message: 'WorkBuddy 未在运行（找不到本地 IPC 端点）；打开 WorkBuddy 桌面端并登录后会自动读取官方积分。',
        messageEn: 'WorkBuddy is not running (no local IPC endpoint); launch and sign in to WorkBuddy desktop to read official credits.',
      })
      return
    }
    const { endpoint, ticket } = discovery
    const clientNonce = wbBase64Url(crypto.randomUUID().replace(/-/g, '').match(/../g).map(hex => parseInt(hex, 16)))
    const ticketId = crypto.createHash('sha256').update(ticket).digest().subarray(0, 8).toString('hex')
    const enterprise = workbuddyIsEnterprise(discovery.dir)
    let socket = null
    let settled = false
    let buffer = ''
    const queue = []
    const waiters = []

    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket?.destroy() } catch { /* already closed */ }
      resolve(result)
    }
    const timer = setTimeout(() => finish({
      ok: false, reason: 'timeout',
      message: 'WorkBuddy 本地接口响应超时。',
      messageEn: 'WorkBuddy local IPC timed out.',
    }), options.timeoutMs || 6000)
    timer.unref?.()

    const fail = (message, messageEn, reason = 'failed') => finish({ ok: false, reason, message, messageEn })

    const deliver = frame => {
      if (waiters.length) waiters.shift()(frame)
      else queue.push(frame)
    }
    const nextFrame = () => new Promise((resolveFrame, rejectFrame) => {
      if (queue.length) { resolveFrame(queue.shift()); return }
      waiters.push(resolveFrame)
      setTimeout(() => rejectFrame(new Error('WorkBuddy IPC handshake stalled')), options.timeoutMs || 6000).unref?.()
    })
    const send = frame => { socket.write(`${JSON.stringify(frame)}\n`) }
    const waitResponse = async id => {
      for (;;) {
        const frame = await nextFrame()
        if (frame?.id !== id) continue
        if (frame.error) {
          const code = frame.error.code || ''
          if (code === 'E_NOT_CONNECTED') throw Object.assign(new Error('not_signed_in'), { wbReason: 'not_authenticated' })
          throw new Error(`WBIPC rejected request (${code || 'unknown'})`)
        }
        return frame.result
      }
    }

    try {
      socket = net.connect(endpoint)
    } catch (error) {
      fail(`无法连接 WorkBuddy 本地接口：${error.message ?? error}`, `Cannot connect to WorkBuddy local IPC: ${error.message ?? error}`)
      return
    }
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (!line) continue
        try { deliver(JSON.parse(line)) } catch { /* ignore malformed frames */ }
      }
    })
    socket.on('error', error => {
      const notRunning = error?.code === 'ENOENT' || error?.code === 'ECONNREFUSED' || error?.code === 'EPIPE'
      if (notRunning) fail('WorkBuddy 未在运行；打开 WorkBuddy 桌面端并登录后会自动读取官方积分。', 'WorkBuddy is not running; launch and sign in to WorkBuddy desktop.', 'not_running')
      else fail(`WorkBuddy 本地接口连接失败：${error.message ?? error}`, `WorkBuddy local IPC connection failed: ${error.message ?? error}`)
    })
    socket.on('close', () => {
      if (!settled) fail('WorkBuddy 本地接口已断开。', 'WorkBuddy local IPC closed the connection.')
    })

    ;(async () => {
      try {
        send({
          type: 'session_hello', protocol_min: WB_PROTOCOL, protocol_max: WB_PROTOCOL,
          client_nonce: clientNonce, ticket_id: ticketId,
          client: { kind: 'external', id: 'agent-hub', version: '0.4.0' },
        })
        const challenge = await nextFrame()
        if (challenge?.type === 'session_hello_error') {
          fail(`WorkBuddy 本地接口拒绝了握手（${challenge.code || 'rejected'}）。`, `WorkBuddy local IPC rejected the handshake (${challenge.code || 'rejected'}).`)
          return
        }
        if (challenge?.type !== 'session_challenge' || typeof challenge.server_nonce !== 'string' || !challenge.server_nonce) {
          fail('WorkBuddy 本地接口握手异常。', 'Unexpected WorkBuddy local IPC challenge.')
          return
        }
        if (wbProof(ticket, true, endpoint, clientNonce, challenge.server_nonce) !== challenge.server_proof) {
          fail('WorkBuddy 本地接口未能证明自己，已停止请求。', 'WorkBuddy local IPC failed to prove itself; aborted.')
          return
        }
        send({ type: 'session_prove', client_proof: wbProof(ticket, false, endpoint, clientNonce, challenge.server_nonce) })
        const ack = await nextFrame()
        if (ack?.type !== 'session_hello_ack') {
          fail('WorkBuddy 本地接口握手被拒绝。', 'WorkBuddy local IPC handshake was rejected.')
          return
        }
        send({ jsonrpc: '2.0', id: 1, method: 'broker/GetPipe', params: { pipe: WB_PIPE } })
        const pipe = await waitResponse(1)
        const channel = typeof pipe?.channel === 'string' ? pipe.channel : ''
        const methods = Array.isArray(pipe?.methods) ? pipe.methods : []
        if (!channel || !methods.includes(WB_METHOD)) {
          fail('WorkBuddy 桌面端当前未登录，无法读取积分。', 'WorkBuddy desktop is not signed in, so credits cannot be read.', 'not_authenticated')
          return
        }
        const pathName = enterprise ? WB_ENTERPRISE_PATH : WB_SUMMARY_PATH
        send({
          jsonrpc: '2.0', id: 2, method: `${channel}/${WB_METHOD}`, mode: 'call',
          params: {
            method: 'POST', path: pathName,
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body_b64: Buffer.from('{}').toString('base64'),
          },
        })
        const response = await waitResponse(2)
        const status = Number(response?.status) || 0
        if (status === 401 || status === 403) {
          fail('WorkBuddy 登录已失效，请重新登录桌面端。', 'WorkBuddy sign-in expired; sign in again in the desktop app.', 'not_authenticated')
          return
        }
        if (status < 200 || status >= 300) {
          fail(`WorkBuddy 额度接口返回 HTTP ${status}。`, `WorkBuddy quota endpoint returned HTTP ${status}.`)
          return
        }
        let doc = null
        try { doc = JSON.parse(Buffer.from(String(response?.body_b64 || ''), 'base64').toString('utf8')) } catch { doc = null }
        if (!doc) {
          fail('WorkBuddy 额度接口返回了空响应。', 'WorkBuddy quota endpoint returned an empty response.')
          return
        }
        if (Number(doc.code) === 401 || Number(doc.code) === 403) {
          fail('WorkBuddy 登录已失效，请重新登录桌面端。', 'WorkBuddy sign-in expired; sign in again in the desktop app.', 'not_authenticated')
          return
        }
        finish(enterprise ? parseWorkBuddyEnterprise(doc) : parseWorkBuddySummary(doc))
      } catch (error) {
        if (error?.wbReason === 'not_authenticated') fail('WorkBuddy 桌面端当前未登录，无法读取积分。', 'WorkBuddy desktop is not signed in, so credits cannot be read.', 'not_authenticated')
        else fail(`WorkBuddy 额度读取失败：${error.message ?? error}`, `WorkBuddy quota probe failed: ${error.message ?? error}`)
      }
    })()
  })
}

// ---------------------------------------------------------------------------
// Zhipu / BigModel coding plan (used by ZCode / GLM Coding Plan accounts)
// ---------------------------------------------------------------------------

export function normalizeZhipuUsage(doc) {
  if (!doc || typeof doc !== 'object') return { ok: false, reason: 'failed', message: '智谱额度接口返回了无法识别的数据。', messageEn: 'Zhipu quota endpoint returned an unexpected response.' }
  if (doc.success === false) {
    const msg = String(doc.msg || '未知错误')
    return { ok: false, reason: 'no_plan', message: `智谱额度查询失败：${msg}`, messageEn: `Zhipu quota error: ${msg}` }
  }
  const data = doc.data
  if (!data || typeof data !== 'object') return { ok: false, reason: 'failed', message: '智谱额度接口缺少 data 字段。', messageEn: 'Zhipu quota response is missing data.' }
  const limits = Array.isArray(data.limits) ? data.limits : []
  const windows = []
  for (const item of limits) {
    const type = String(item?.type || '').toUpperCase()
    if (type !== 'TOKENS_LIMIT' && type !== 'CREDIT_LIMIT') continue
    const percentage = Number(item.percentage)
    if (!Number.isFinite(percentage)) continue
    const unit = Number(item.unit)
    const label = unit === 3 ? '5 小时' : unit === 6 ? '每周' : (windows.length === 0 ? '5 小时' : '每周')
    const labelEn = unit === 3 ? '5-hour' : unit === 6 ? 'Weekly' : (windows.length === 0 ? '5-hour' : 'Weekly')
    const resetMs = Number(item.nextResetTime)
    windows.push({
      label, labelEn,
      remainingPercent: Math.max(0, Math.min(100, Math.round((100 - percentage) * 10) / 10)),
      utilizationPercent: Math.max(0, Math.min(100, Math.round(percentage * 10) / 10)),
      resetsAt: Number.isFinite(resetMs) && resetMs > 0 ? new Date(resetMs).toISOString() : null,
    })
  }
  if (!windows.length) return { ok: false, reason: 'no_plan', message: '智谱账号当前没有可用的 Coding Plan 额度窗口。', messageEn: 'No Zhipu Coding Plan quota windows are available for this account.' }
  return { ok: true, windows, primary: windows[0], planType: typeof data.level === 'string' ? data.level : null, updatedAt: Date.now() }
}

export async function probeZhipuQuota(options = {}) {
  const key = options.apiKey || process.env.ZHIPUAI_API_KEY || process.env.ZHIPU_API_KEY || process.env.BIGMODEL_API_KEY || process.env.Z_AI_API_KEY || ''
  if (!key.trim()) {
    return {
      ok: false, reason: 'not_authenticated',
      message: '未找到智谱 API Key（可设置环境变量 ZHIPUAI_API_KEY 或 BIGMODEL_API_KEY 读取 Coding Plan 额度）；ZCode 客户端凭据为系统加密，本插件不读取，也可手动校准。',
      messageEn: 'No Zhipu API key found (set ZHIPUAI_API_KEY or BIGMODEL_API_KEY to read Coding Plan quota). ZCode desktop credentials are OS-encrypted and are not read by this plugin; you can also calibrate manually.',
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 8000)
  timer.unref?.()
  try {
    const response = await fetch('https://open.bigmodel.cn/api/monitor/usage/quota/limit', {
      headers: { authorization: key.trim(), 'content-type': 'application/json', 'accept-language': 'en-US,en', accept: 'application/json', 'user-agent': 'agent-hub/0.4' },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'not_authenticated', message: '智谱 API Key 无效或无权限。', messageEn: 'Zhipu API key is invalid or unauthorized.' }
    if (!response.ok) return { ok: false, reason: 'http_error', message: `智谱额度接口返回 HTTP ${response.status}。`, messageEn: `Zhipu quota endpoint returned HTTP ${response.status}.` }
    const doc = await response.json().catch(() => null)
    return normalizeZhipuUsage(doc)
  } catch (error) {
    const aborted = error?.name === 'AbortError'
    return { ok: false, reason: aborted ? 'timeout' : 'network_error', message: aborted ? '智谱额度接口请求超时。' : `无法连接智谱额度接口：${error.message ?? error}`, messageEn: aborted ? 'Zhipu quota request timed out.' : 'Could not reach the Zhipu quota endpoint.' }
  } finally { clearTimeout(timer) }
}

// ---------------------------------------------------------------------------
// Kimi Code coding plan
// ---------------------------------------------------------------------------

export function normalizeKimiUsage(doc) {
  const readReset = value => {
    const ms = Number(value)
    if (!Number.isFinite(ms) || ms <= 0) return null
    return new Date(ms < 1e12 ? ms * 1000 : ms).toISOString()
  }
  const windows = []
  const addWindow = (label, labelEn, utilization, resetTime) => {
    if (!Number.isFinite(utilization)) return
    windows.push({ label, labelEn, remainingPercent: Math.max(0, Math.min(100, Math.round((100 - utilization) * 10) / 10)), utilizationPercent: Math.max(0, Math.min(100, Math.round(utilization * 10) / 10)), resetsAt: readReset(resetTime) })
  }
  if (Array.isArray(doc?.limits)) {
    for (const item of doc.limits) {
      const detail = item?.detail
      if (!detail) continue
      const limit = Number(detail.limit) || 0
      const remaining = Number(detail.remaining) || 0
      if (limit > 0) addWindow('5 小时', '5-hour', ((limit - remaining) / limit) * 100, detail.resetTime)
    }
  }
  if (doc?.usage && typeof doc.usage === 'object') {
    const limit = Number(doc.usage.limit) || 0
    const remaining = Number(doc.usage.remaining) || 0
    if (limit > 0) addWindow('每周', 'Weekly', ((limit - remaining) / limit) * 100, doc.usage.resetTime)
  }
  if (doc?.usages && typeof doc.usages === 'object') {
    const map = [['limit_5h', '5 小时', '5-hour'], ['limit_7d', '每周', 'Weekly'], ['limit_month_total', '每月总额', 'Monthly total'], ['limit_month_code', '每月编程', 'Monthly code']]
    for (const [field, label, labelEn] of map) {
      if (windows.some(item => item.label === label)) continue
      const ratio = Number(doc.usages[field]?.used_ratio)
      if (!Number.isFinite(ratio) || ratio < 0) continue
      addWindow(label, labelEn, ratio * 100, doc.usages[field]?.reset_time)
    }
  }
  if (!windows.length) return { ok: false, reason: 'no_plan', message: 'Kimi 账号当前没有可用的 Coding Plan 额度窗口。', messageEn: 'No Kimi coding plan quota windows are available.' }
  return { ok: true, windows, primary: windows[0], updatedAt: Date.now() }
}

export async function probeKimiQuota(options = {}) {
  const key = options.apiKey || process.env.KIMI_API_KEY || process.env.KIMI_CODE_API_KEY || ''
  if (!key.trim()) {
    return { ok: false, reason: 'not_authenticated', message: '未找到 Kimi API Key（可设置环境变量 KIMI_API_KEY 读取 Kimi Coding Plan 额度），也可手动校准。', messageEn: 'No Kimi API key found (set KIMI_API_KEY to read Kimi coding plan quota); you can also calibrate manually.' }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 8000)
  timer.unref?.()
  try {
    const response = await fetch('https://api.kimi.com/coding/v1/usages', {
      headers: { authorization: `Bearer ${key.trim()}`, accept: 'application/json', 'user-agent': 'agent-hub/0.4' },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'not_authenticated', message: 'Kimi API Key 无效或无权限。', messageEn: 'Kimi API key is invalid or unauthorized.' }
    if (!response.ok) return { ok: false, reason: 'http_error', message: `Kimi 额度接口返回 HTTP ${response.status}。`, messageEn: `Kimi quota endpoint returned HTTP ${response.status}.` }
    const doc = await response.json().catch(() => null)
    return normalizeKimiUsage(doc)
  } catch (error) {
    const aborted = error?.name === 'AbortError'
    return { ok: false, reason: aborted ? 'timeout' : 'network_error', message: aborted ? 'Kimi 额度接口请求超时。' : `无法连接 Kimi 额度接口：${error.message ?? error}`, messageEn: aborted ? 'Kimi quota request timed out.' : 'Could not reach the Kimi quota endpoint.' }
  } finally { clearTimeout(timer) }
}

// ---------------------------------------------------------------------------
// Qoder — official account usage, or the latest desktop-app usage snapshot.
// Qoder desktop stores its login in an OS-encrypted file, so unless the user
// provides QODER_ACCESS_TOKEN we fall back to the desktop app's own most
// recent usage response written to its main.log (read-only local cache).
// ---------------------------------------------------------------------------

export function normalizeQoderUsage(payload, updatedAt = Date.now()) {
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'failed', message: 'Qoder 用量接口返回了无法识别的数据。', messageEn: 'Qoder usage returned an unexpected response.' }
  const root = payload.data && typeof payload.data === 'object' ? payload.data : payload
  const usage = root.qoderUsage && typeof root.qoderUsage === 'object' ? root.qoderUsage : root
  const quota = usage.userQuota && typeof usage.userQuota === 'object' ? usage.userQuota : null
  const num = value => { const n = Number(value); return Number.isFinite(n) ? n : null }
  const total = num(quota?.total) ?? num(quota?.cap) ?? 0
  const remaining = num(quota?.remaining) ?? 0
  const used = num(quota?.used) ?? 0
  const exhausted = usage.isQuotaExceeded === true || (total > 0 && remaining <= 0)
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((remaining / total) * 1000) / 10)) : (exhausted ? 0 : 100)
  const expires = num(usage.expiresAt)
  const resetAt = expires && expires > 0 && expires < Date.now() + 10 * 365 * 24 * 3600 * 1000
    ? new Date(expires > 1e12 ? expires : expires * 1000).toISOString()
    : null
  const planName = typeof usage.userType === 'string' && usage.userType !== 'invalid' ? usage.userType : null
  return {
    ok: true,
    kind: 'balance',
    planName,
    isPaid: Boolean(planName && !/free|trial|invalid/i.test(planName)),
    total,
    remaining,
    used,
    unit: 'Credits',
    percent,
    exhausted,
    unlimited: false,
    resetAt,
    updatedAt,
    sourceLabel: 'Qoder 官方只读',
  }
}

function latestQoderLogUsage() {
  const home = os.homedir()
  const bases = [
    process.env.APPDATA ? path.join(process.env.APPDATA, 'com.qoder.app.stable', 'logs') : '',
    path.join(home, 'Library', 'Application Support', 'com.qoder.app.stable', 'logs'),
    path.join(home, '.config', 'com.qoder.app.stable', 'logs'),
  ].filter(Boolean)
  let best = null
  for (const base of bases) {
    if (!fs.existsSync(base)) continue
    let dirs = []
    try { dirs = fs.readdirSync(base) } catch { continue }
    for (const dir of dirs) {
      const file = path.join(base, dir, 'main.log')
      try {
        const stat = fs.statSync(file)
        if (stat.isFile() && (!best || stat.mtimeMs > best.mtimeMs)) best = { file, mtimeMs: stat.mtimeMs }
      } catch { /* skip */ }
    }
  }
  if (!best) return null
  try {
    const stat = fs.statSync(best.file)
    const fd = fs.openSync(best.file, 'r')
    const size = Math.min(stat.size, 512 * 1024)
    const buffer = Buffer.alloc(size)
    fs.readSync(fd, buffer, 0, size, Math.max(0, stat.size - size))
    fs.closeSync(fd)
    const lines = buffer.toString('utf8').split(/\r?\n/)
    for (let index = lines.length - 1; index >= 0; index--) {
      const line = lines[index]
      if (!line.includes('用量响应摘要')) continue
      const start = line.indexOf('{')
      const end = line.lastIndexOf('}')
      if (start < 0 || end <= start) continue
      let payload
      try { payload = JSON.parse(line.slice(start, end + 1)) } catch { continue }
      const stamp = line.match(/^\[([^\]]+)\]/)?.[1]
      const updatedAt = stamp ? Date.parse(stamp) || best.mtimeMs : best.mtimeMs
      return { payload, updatedAt }
    }
  } catch { /* ignore */ }
  return null
}

export async function probeQoderUsage(options = {}) {
  const token = options.token || process.env.QODER_ACCESS_TOKEN || process.env.QODER_PERSONAL_ACCESS_TOKEN || ''
  if (token.trim()) {
    const base = (options.baseUrl || process.env.QODER_OPENAPI_BASE || 'https://openapi.qoder.sh').replace(/\/$/, '')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 8000)
    timer.unref?.()
    try {
      const response = await fetch(`${base}/sash/api/v2/me/usage`, {
        headers: { authorization: `Bearer ${token.trim()}`, accept: 'application/json', 'user-agent': 'agent-hub/0.4' },
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) return { ok: false, reason: 'not_authenticated', message: 'Qoder 访问令牌无效或已过期。', messageEn: 'Qoder access token is invalid or expired.' }
      if (!response.ok) return { ok: false, reason: 'http_error', message: `Qoder 用量接口返回 HTTP ${response.status}。`, messageEn: `Qoder usage endpoint returned HTTP ${response.status}.` }
      const doc = await response.json().catch(() => null)
      return normalizeQoderUsage(doc)
    } catch (error) {
      const aborted = error?.name === 'AbortError'
      const cached = latestQoderLogUsage()
      if (cached) return { ...normalizeQoderUsage(cached.payload, cached.updatedAt), sourceLabel: 'Qoder 桌面端缓存（最近一次用量查询）', fromCache: true }
      return { ok: false, reason: aborted ? 'timeout' : 'network_error', message: aborted ? 'Qoder 用量接口请求超时。' : `无法连接 Qoder 用量接口：${error.message ?? error}`, messageEn: aborted ? 'Qoder usage request timed out.' : 'Could not reach the Qoder usage endpoint.' }
    } finally { clearTimeout(timer) }
  }
  const cached = latestQoderLogUsage()
  if (cached) {
    return { ...normalizeQoderUsage(cached.payload, cached.updatedAt), sourceLabel: 'Qoder 桌面端缓存（最近一次用量查询）', fromCache: true }
  }
  return {
    ok: false, reason: 'not_authenticated',
    message: '未找到 Qoder 用量信息（可设置 QODER_ACCESS_TOKEN，或打开 Qoder 桌面端触发一次用量查询），也可手动校准。',
    messageEn: 'No Qoder usage found (set QODER_ACCESS_TOKEN or open Qoder desktop once to trigger a usage query); you can also calibrate manually.',
  }
}
