/**
 * Headless CLI adapters.
 *
 * This module only turns provider events into neutral progress/usage signals.
 * It never decides policy, approves anything or stores credentials. The real
 * CLI keeps its own login state; the Hub never asks for or saves an API key.
 */

export const ADAPTERS = {
  codex: {
    name: 'Codex',
    readOnlyArgs: ['--sandbox', 'read-only'],
    writeArgs: ['--sandbox', 'workspace-write'],
    usageMode: 'add',
    buildArgs({ cwd, mode, extraArgs }) {
      return [
        'exec', '--json', '--color', 'never', '--skip-git-repo-check',
        '-C', cwd,
        ...(mode === 'workspace-write' ? ADAPTERS.codex.writeArgs : ADAPTERS.codex.readOnlyArgs),
        ...extraArgs,
        '-',
      ]
    },
  },
  'claude-code': {
    name: 'Claude Code',
    readOnlyArgs: ['--permission-mode', 'plan'],
    writeArgs: ['--permission-mode', 'acceptEdits'],
    usageMode: 'set',
    buildArgs({ mode, extraArgs }) {
      return [
        '-p', '--output-format', 'stream-json', '--verbose',
        ...(mode === 'workspace-write' ? ADAPTERS['claude-code'].writeArgs : ADAPTERS['claude-code'].readOnlyArgs),
        ...extraArgs,
      ]
    },
  },
  workbuddy: {
    name: 'WorkBuddy',
    readOnlyArgs: ['--permission-mode', 'plan'],
    writeArgs: ['--permission-mode', 'acceptEdits'],
    usageMode: 'set',
    buildArgs({ mode, extraArgs }) {
      return [
        '-p', '--output-format', 'stream-json',
        ...(mode === 'workspace-write' ? ADAPTERS.workbuddy.writeArgs : ADAPTERS.workbuddy.readOnlyArgs),
        ...extraArgs,
      ]
    },
  },
  qoder: {
    name: 'Qoder',
    readOnlyArgs: ['--permission-mode', 'plan'],
    writeArgs: ['--permission-mode', 'acceptEdits'],
    usageMode: 'set',
    buildArgs({ mode, extraArgs }) {
      return [
        '-p', '--output-format', 'stream-json',
        ...(mode === 'workspace-write' ? ADAPTERS.qoder.writeArgs : ADAPTERS.qoder.readOnlyArgs),
        ...extraArgs,
      ]
    },
  },
  trae: {
    name: 'Trae CN',
    readOnlyArgs: [],
    writeArgs: [],
    usageMode: 'set',
    buildArgs({ extraArgs }) {
      if (extraArgs.length === 0) {
        throw new Error('Trae 尚未配置启动参数。请在「设置」中填写可执行文件和完整启动参数（提示词经 stdin 传入），或先在 Trae 中手动执行。')
      }
      return [...extraArgs]
    },
  },
}

export function buildArgs(agentId, mode, cwd, extraArgs) {
  const adapter = ADAPTERS[agentId]
  if (!adapter) throw new Error(`不支持的 Agent 适配器：${agentId}`)
  const safeExtra = Array.isArray(extraArgs) ? extraArgs.filter(arg => typeof arg === 'string') : []
  const result = adapter.buildArgs({ mode, cwd, extraArgs: safeExtra })
  if (!Array.isArray(result)) throw new Error(`${adapter.name} 的参数生成器返回了无效结果`)
  return result
}

/**
 * Read a usage object supplied by one of the CLIs. Only dimensions actually
 * reported by the provider are returned.
 */
export function readUsage(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const readNumber = (...names) => {
    for (const name of names) {
      const value = raw[name]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
    }
    return undefined
  }
  const usage = {
    inputTokens: readNumber('input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens'),
    outputTokens: readNumber('output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens'),
    cacheReadTokens: readNumber('cache_read_input_tokens', 'cached_input_tokens', 'cache_read_tokens', 'cacheReadTokens'),
    cacheWriteTokens: readNumber('cache_creation_input_tokens', 'cache_write_tokens', 'cacheWriteTokens'),
  }
  const totalCost = readNumber('total_cost_usd', 'cost_usd', 'totalCostUsd')
  if (totalCost !== undefined) usage.cost = { amount: totalCost, currency: 'USD' }
  else if (raw.cost && typeof raw.cost === 'object' && typeof raw.cost.amount === 'number' && typeof raw.cost.currency === 'string') {
    usage.cost = { amount: raw.cost.amount, currency: raw.cost.currency }
  }
  for (const key of Object.keys(usage)) if (usage[key] === undefined) delete usage[key]
  return Object.keys(usage).length ? usage : undefined
}

export function mergeUsage(current, patch, mode = 'set') {
  if (!patch) return current
  const next = current?.reported ? { ...current } : { reported: true }
  if (mode === 'add') {
    for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
      if (typeof patch[key] === 'number') next[key] = (Number(next[key]) || 0) + patch[key]
    }
    if (patch.cost) {
      const currency = patch.cost.currency || 'USD'
      next.cost = { amount: (next.cost?.amount || 0) + patch.cost.amount, currency }
    }
  } else {
    for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'cost']) {
      if (patch[key] !== undefined) next[key] = patch[key]
    }
  }
  delete next.reported
  return { reported: true, ...next }
}

export function usageTotal(usage) {
  if (!usage?.reported) return undefined
  const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0
  const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
  if (typeof usage.inputTokens !== 'number' && typeof usage.outputTokens !== 'number' && !usage.cost) return undefined
  return input + output
}

function commandText(value) {
  if (Array.isArray(value)) return value.map(String).join(' ')
  return typeof value === 'string' ? value : ''
}

function codexItem(event) {
  if (!event || typeof event !== 'object') return null
  const item = event.item
  if (!item || typeof item !== 'object') return null
  if (item.type === 'agent_message' || item.type === 'assistant_message') {
    const text = typeof item.text === 'string' ? item.text : Array.isArray(item.content)
      ? item.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n')
      : ''
    if (!text) return null
    return event.type === 'item.completed'
      ? { signals: [{ type: 'final', text }, { type: 'event', event: { type: 'message', text } }] }
      : { signals: [{ type: 'event', event: { type: 'message', text } }] }
  }
  if (item.type === 'command_execution') {
    const command = commandText(item.command)
    return { signals: [{ type: 'event', event: { type: 'tool', text: command ? `运行命令：${command}` : '正在运行命令' } }] }
  }
  if (item.type === 'file_change') {
    const files = Array.isArray(item.changes) ? item.changes.map(change => change?.path).filter(Boolean) : []
    return { signals: [{ type: 'event', event: { type: 'tool', text: files.length ? `编辑：${files.join(', ')}` : '正在编辑文件' } }] }
  }
  if (item.type === 'todo_list' && Array.isArray(item.items)) {
    const text = item.items.map(todo => typeof todo === 'string' ? todo : todo?.text).filter(Boolean).slice(0, 8).join(' · ')
    return text ? { signals: [{ type: 'event', event: { type: 'plan', text } }] } : null
  }
  if (item.type === 'mcp_tool_call' || item.type === 'web_search_call') {
    return { signals: [{ type: 'event', event: { type: 'tool', text: item.type === 'web_search_call' ? '正在搜索网页' : `调用 ${item.tool ?? item.name ?? '工具'}` } }] }
  }
  if (item.type === 'error' || item.status === 'failed') {
    const message = item.message || event.message || 'Codex 报告了一个错误'
    return { signals: [{ type: 'error', message: String(message) }] }
  }
  return null
}

export function createParser(adapter) {
  const product = ADAPTERS[adapter]
  const isCustom = !product && typeof adapter === 'string' && adapter.startsWith('custom-')
  if (!product && !isCustom) throw new Error(`不支持的 Agent 适配器：${adapter}`)
  const usageMode = product?.usageMode || 'set'
  if (isCustom) {
    // Custom CLI agents have no agreed JSON protocol; surface each non-empty
    // output line as progress instead of guessing at a schema.
    return {
      generic: true,
      feed(line) {
        const text = String(line ?? '').trim()
        return text ? [{ type: 'event', event: { type: 'log', text: text.length > 400 ? `${text.slice(0, 399)}…` : text } }] : []
      },
    }
  }
  return {
    feed(line) {
      let value
      try { value = JSON.parse(line) } catch { return [] }
      if (!value || typeof value !== 'object') return []
      const signals = []
      const add = signal => signals.push(signal)

      if (adapter === 'codex') {
        const type = value.type
        if (type === 'thread.started' && typeof value.thread_id === 'string') add({ type: 'session', id: value.thread_id })
        if (type === 'turn.completed') {
          const usage = readUsage(value.usage)
          if (usage) add({ type: 'usage', mode: 'add', usage })
          add({ type: 'event', event: { type: 'result', text: '本轮执行完成' } })
        }
        if (type === 'turn.failed' || type === 'error') {
          const message = value.message || value.error?.message || value.error || 'Codex 执行失败'
          add({ type: 'error', message: typeof message === 'string' ? message : JSON.stringify(message) })
        }
        if (type === 'item.started' || type === 'item.updated' || type === 'item.completed' || type === 'item.failed') {
          const itemResult = codexItem(value)
          if (itemResult) for (const signal of itemResult.signals) add(signal)
        }
        return signals
      }

      // CodeBuddy/WorkBuddy, Qoder and Claude Code all offer a JSON stream
      // whose core events are message/tool/result frames. Unknown frames are
      // ignored rather than interpreted as a completed run.
      const type = value.type
      if (type === 'system' && (value.subtype === 'init' || value.session_id)) {
        if (typeof value.session_id === 'string') add({ type: 'session', id: value.session_id })
        if (typeof value.model === 'string') add({ type: 'model', model: value.model })
      }
      if (typeof value.session_id === 'string' && type !== 'system') add({ type: 'session', id: value.session_id })
      const message = value.message && typeof value.message === 'object' ? value.message : null
      if (type === 'assistant' && message) {
        const content = Array.isArray(message.content) ? message.content : []
        for (const block of content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            add({ type: 'event', event: { type: 'message', text: block.text } })
            add({ type: 'assistant', text: block.text })
          } else if (block?.type === 'tool_use') {
            add({ type: 'event', event: { type: 'tool', text: `调用 ${block.name ?? '工具'}` } })
          }
        }
        const usage = readUsage(message.usage) ?? readUsage(value.usage)
        if (usage) add({ type: 'usage', mode: usageMode, usage })
        if (typeof message.model === 'string') add({ type: 'model', model: message.model })
      }
      if (type === 'user' && message) {
        const content = Array.isArray(message.content) ? message.content : []
        for (const block of content) {
          if (block?.type === 'tool_result') add({ type: 'event', event: { type: 'tool-result', text: block.is_error ? '工具返回错误' : '工具调用完成' } })
        }
      }
      if (type === 'result') {
        if (typeof value.result === 'string') add({ type: 'final', text: value.result })
        const usage = readUsage(value.usage) ?? readUsage(value.message?.usage)
        if (usage && typeof value.total_cost_usd === 'number' && Number.isFinite(value.total_cost_usd)) {
          usage.cost = { amount: value.total_cost_usd, currency: 'USD' }
        }
        if (usage) add({ type: 'usage', mode: 'set', usage })
        if (value.is_error === true || value.subtype === 'error') add({ type: 'error', message: String(value.error || value.result || 'Agent 执行失败') })
        else add({ type: 'event', event: { type: 'result', text: 'Agent 执行完成' } })
        if (typeof value.session_id === 'string') add({ type: 'session', id: value.session_id })
      }
      if (type === 'usage' || type === 'turn.usage' || type === 'usage_update' || /usage/i.test(String(type))) {
        const usage = readUsage(value.usage) ?? readUsage(value)
        if (usage) add({ type: 'usage', mode: usageMode, usage })
      }
      if (type && /tool/i.test(type) && !['user', 'assistant', 'result'].includes(type)) {
        const name = value.name || value.tool_name || value.toolName
        add({ type: 'event', event: { type: 'tool', text: name ? `调用 ${name}` : '工具调用活动' } })
      }
      if (type === 'error' || value.is_error === true) {
        if (!(type === 'result' && value.is_error !== true)) {
          const messageText = value.message || value.error || value.result || 'Agent 执行失败'
          add({ type: 'error', message: typeof messageText === 'string' ? messageText : JSON.stringify(messageText) })
        }
      }
      const tailUsage = readUsage(value.usage)
      if (tailUsage && type !== 'assistant' && type !== 'result') add({ type: 'usage', mode: usageMode, usage: tailUsage })
      if (typeof value.total_cost_usd === 'number' && type !== 'result' && type !== 'usage') {
        add({ type: 'usage', mode: 'add', usage: { cost: { amount: value.total_cost_usd, currency: 'USD' } } })
      }
      return signals
    },
  }
}
