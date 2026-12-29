import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('plugin entry registers tools, /dispatch command and routes with lossless output', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-entry-'))
  process.env.DSH_HOME = base
  const pluginUrl = new URL(`../index.js?test=${Date.now()}`, import.meta.url)
  const plugin = await import(pluginUrl.href)
  const tools = {}
  const commands = {}
  const cleanups = []
  const ctx = {
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
    logger: { warn() {} },
    tools: { register(definition) { tools[definition.name] = definition; return () => { delete tools[definition.name] } } },
    commands: { register(definition) { commands[definition.name] = definition; return () => { delete commands[definition.name] } } },
    webServer: { register() { return () => {} } },
    subprocess: { resolveExecutable: async () => { throw new Error('not found') }, spawn() { throw new Error('not used') } },
    agents: { get: () => null },
    workingDirectory: { get: () => base },
  }
  await plugin.apply(ctx)
  try {
    for (const name of [
      'agent_hub_status', 'agent_hub_usage', 'agent_hub_select_agents', 'agent_hub_route', 'agent_hub_dispatch',
      'agent_hub_plan', 'agent_hub_followup', 'agent_hub_retry', 'agent_hub_worktree', 'agent_hub_cancel',
      'agent_hub_set_quota', 'agent_hub_save_agent_profile', 'agent_hub_benefits',
    ]) {
      assert.ok(tools[name], `missing tool ${name}`)
    }
    assert.ok(commands.dispatch, 'missing /dispatch command')
    assert.equal(commands.dispatch.name, 'dispatch')
    assert.ok(commands.dispatch.input.hint.length > 0)
    assert.ok(tools.agent_hub_dispatch.description.includes('最终执行者'))

    const help = await commands.dispatch.handler({ agent: { id: 's1' }, rawInput: ' -h', signal: new AbortController().signal })
    assert.equal(help.kind, 'success')
    assert.match(help.text, /用法：\/dispatch/)
    const empty = await commands.dispatch.handler({ agent: { id: 's1' }, rawInput: '   ', signal: new AbortController().signal })
    assert.equal(empty.kind, 'error')
    assert.match(empty.text, /请补上任务描述/)
    const bad = await commands.dispatch.handler({ agent: { id: 's1' }, rawInput: ' --bogus 任务', signal: new AbortController().signal })
    assert.equal(bad.kind, 'error')
    assert.match(bad.text, /未知选项/)
  } finally {
    for (const cleanup of cleanups.reverse()) { try { await cleanup() } catch { /* ignore */ } }
    try { fs.rmSync(base, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})
