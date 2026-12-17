/**
 * Read-only discovery of local agent CLI executables and installed desktop
 * apps. Nothing here launches an agent in a task mode or reads credentials.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { AGENT_CATALOG } from './catalog.js'

const execFileAsync = promisify(execFile)

function existsFile(candidate) {
  if (!candidate || typeof candidate !== 'string') return false
  try { return fs.statSync(candidate).isFile() } catch { return false }
}

function cleanWindowsExecutable(value) {
  if (typeof value !== 'string') return ''
  let cleaned = value.trim()
  if (cleaned.startsWith('"')) {
    const end = cleaned.indexOf('"', 1)
    if (end > 1) cleaned = cleaned.slice(1, end)
  } else {
    cleaned = cleaned.replace(/,\s*-?\d+$/, '')
  }
  return cleaned.trim()
}

function knownAppPaths(id) {
  const candidates = []
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || ''
    const roaming = process.env.APPDATA || ''
    const programs = process.env.ProgramFiles || 'C:\\Program Files'
    const user = process.env.USERPROFILE || ''
    if (id === 'workbuddy') {
      candidates.push(
        path.join(local, 'Programs', 'WorkBuddy', 'WorkBuddy.exe'),
        path.join(local, 'Programs', 'WorkBuddy', 'WorkBuddy-app.exe'),
      )
    } else if (id === 'trae') {
      candidates.push(
        path.join(local, 'Programs', 'Trae CN', 'Trae CN.exe'),
        path.join(programs, 'Trae CN', 'Trae CN.exe'),
        'D:\\develop\\Trae CN\\Trae CN.exe',
      )
    } else if (id === 'qoder') {
      candidates.push(
        path.join(local, 'Programs', 'Qoder', 'Qoder.exe'),
        path.join(programs, 'Qoder', 'Qoder.exe'),
        'D:\\develop\\Qoder\\Qoder.exe',
      )
    } else if (id === 'claude-code') {
      candidates.push(path.join(roaming, 'npm', 'claude.cmd'), path.join(user, '.local', 'bin', 'claude.exe'))
    }
  }
  return candidates
}

async function powershellJson(script) {
  if (process.platform !== 'win32') return null
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 8000,
      windowsHide: true,
      maxBuffer: 512 * 1024,
      encoding: 'utf8',
    })
    const text = String(stdout || '').trim()
    if (!text) return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function discoverWindowsApps() {
  const result = {}
  if (process.platform !== 'win32') return result
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$paths=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
    "$items=Get-ItemProperty $paths | Where-Object { $_.DisplayName -match 'TRAE|WorkBuddy|Qoder' } | Select-Object -First 30 DisplayName,InstallLocation,DisplayIcon",
    "if($items){ $items | ConvertTo-Json -Compress -Depth 3 }",
  ].join('; ')
  const raw = await powershellJson(script)
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
  for (const [id, pattern] of [['workbuddy', /workbuddy/i], ['trae', /trae/i], ['qoder', /qoder/i]]) {
    const row = rows.find(item => pattern.test(String(item?.DisplayName || '')))
    if (!row) continue
    const icon = cleanWindowsExecutable(row.DisplayIcon)
    if (icon && existsFile(icon)) result[id] = { installed: true, path: icon }
    else if (existsFile(row.InstallLocation)) result[id] = { installed: true, path: '' }
    else result[id] = { installed: true, path: '' }
  }
  return result
}

async function discoverCodexExecutable(ctx) {
  if (process.platform !== 'win32') return ''
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$pkg=Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1",
    "if($pkg){ $pkg.InstallLocation | ConvertTo-Json -Compress }",
  ].join('; ')
  const location = await powershellJson(script)
  if (typeof location === 'string' && location) {
    const candidate = path.join(location, 'app', 'resources', 'codex.exe')
    if (existsFile(candidate)) return candidate
  }
  // A standalone Codex install normally has codex.exe next to the app.
  const candidates = [
    process.env.CODEX_CLI_PATH,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Codex', 'codex.exe') : '',
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Codex', 'codex.exe') : '',
    process.env.USERPROFILE ? path.join(process.env.USERPROFILE, '.local', 'bin', 'codex.exe') : '',
  ]
  for (const candidate of candidates) if (existsFile(candidate)) return candidate
  return ''
}

async function resolveOnPath(ctx, command) {
  if (!command) return ''
  if (existsFile(command)) return command
  try {
    const resolved = await ctx.subprocess.resolveExecutable(command)
    return existsFile(resolved) ? resolved : ''
  } catch {
    return ''
  }
}

/**
 * @param {object} ctx - Cordis host context; ctx.subprocess is used for PATH lookup.
 * @param {{overrides?: Record<string, {executable?: string}>}} [options]
 */
export async function detectEnvironment(ctx, options = {}) {
  const overrides = options.overrides || {}
  const windowsApps = await discoverWindowsApps()
  const [codexFromApp, ...resolvedCommands] = await Promise.all([
    discoverCodexExecutable(ctx),
    ...AGENT_CATALOG.map(async agent => {
      for (const command of agent.cliCommands) {
        const resolved = await resolveOnPath(ctx, command)
        if (resolved) return { id: agent.id, path: resolved }
      }
      return { id: agent.id, path: '' }
    }),
  ])
  const executables = {}
  const errors = {}
  for (const item of resolvedCommands) executables[item.id] = item.path
  if (!executables.codex && codexFromApp) executables.codex = codexFromApp

  for (const agent of AGENT_CATALOG) {
    const configured = typeof overrides[agent.id]?.executable === 'string'
      ? overrides[agent.id].executable.trim()
      : ''
    if (configured) {
      if (existsFile(configured)) executables[agent.id] = configured
      else {
        executables[agent.id] = ''
        errors[agent.id] = `指定的可执行文件不存在：${configured}`
      }
    }
  }

  const apps = {}
  for (const agent of AGENT_CATALOG) {
    const candidates = knownAppPaths(agent.id)
    const found = candidates.find(existsFile) || ''
    const fromRegistry = windowsApps[agent.id]
    if (fromRegistry?.installed || found) {
      apps[agent.id] = { installed: true, path: found || fromRegistry?.path || '' }
    } else {
      apps[agent.id] = { installed: false, path: '' }
    }
  }

  return {
    refreshedAt: Date.now(),
    executables,
    cliDetected: Object.fromEntries(AGENT_CATALOG.map(agent => [agent.id, Boolean(executables[agent.id])])),
    errors,
    apps,
  }
}
