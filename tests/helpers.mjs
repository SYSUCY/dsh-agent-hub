import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { AgentHubService } from '../host/service.js'

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function waitFor(check, timeoutMs = 4000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      if (await check()) return true
    } catch { /* keep polling */ }
    await sleep(15)
  }
  return false
}

/**
 * Create an isolated AgentHubService with deterministic environment detection
 * and a controllable fake subprocess implementation.
 */
export async function createService(options = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-test-'))
  const statePath = path.join(base, 'state.json')
  const calls = []
  const pending = []
  const ctx = {
    logger: { warn: (...args) => { if (process.env.DEBUG_TESTS) console.warn(...args) } },
    subprocess: {
      resolveExecutable: async () => { throw new Error('not found') },
      spawn(spawnOptions) {
        const stdout = new EventEmitter()
        const stderr = new EventEmitter()
        let resolveDone
        const done = new Promise(resolve => { resolveDone = resolve })
        let finished = false
        const call = {
          argv: spawnOptions.argv,
          cwd: spawnOptions.cwd,
          stdin: spawnOptions.stdio?.stdin?.data || '',
          stdout,
          stderr,
          done,
          finish(result = {}) {
            if (finished) return
            finished = true
            const { exitCode = 0, out = '任务完成\n', err = '' } = result
            if (out) stdout.emit('data', Buffer.from(out))
            if (err) stderr.emit('data', Buffer.from(err))
            setImmediate(() => {
              stdout.emit('end')
              stderr.emit('end')
              resolveDone({ exitCode })
            })
          },
          fail(message = 'boom') {
            call.finish({ exitCode: 1, out: '', err: message })
          },
        }
        calls.push(call)
        if (options.onSpawn) options.onSpawn(call)
        if (options.autoFinish) setImmediate(() => call.finish())
        else pending.push(call)
        call.terminate = () => call.finish({ exitCode: 1, out: '', err: '' })
        return { stdout, stderr, done, terminate: call.terminate }
      },
    },
    agents: { get: () => null },
    workingDirectory: { get: () => base },
  }
  const svc = new AgentHubService(ctx, { statePath })
  await svc.init()
  svc._ensureDetection = async () => ({
    refreshedAt: Date.now(), executables: {}, errors: {}, apps: {}, extraApps: [], configDetected: {}, configDirPaths: {},
  })
  svc._refreshAutoQuotas = async () => {}
  svc._ensureUsage = async () => null
  return { svc, ctx, base, statePath, calls, pending }
}

export async function addFakeAgent(svc, sessionId, name, profile = 'coding') {
  const result = await svc.addCustomAgent(sessionId, {
    name,
    executable: process.execPath,
    extraArgs: [],
    profile,
  })
  return result.agentId
}

export async function selectAgents(svc, sessionId, ids) {
  await svc.saveSelection(sessionId, { selectedIds: ids })
}

export function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}
