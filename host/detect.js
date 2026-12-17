/**
 * Read-only discovery of local agent CLIs, installed desktop apps and
 * unrecognised AI desktop shortcuts. Nothing here launches an agent in a task
 * mode or reads credentials.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { AGENT_CATALOG } from './catalog.js'

const execFileAsync = promisify(execFile)

/** Shortcut keywords used to surface AI apps that are not in the built-in catalog. */
const EXTRA_AGENT_HINT = /(agent|copilot|claude|codex|cursor|trae|qoder|workbuddy|zcode|claw|openclaw|doubao|豆包|通义|灵码|文心|元宝|kimi|智谱|windsurf|cline|gemini|chatgpt|perplexity|quwork|qworks|fitten|tabby|dify|autogpt|openai|comate|marscode|lingma)/i

function existsFile(candidate) {
  if (!candidate || typeof candidate !== 'string') return false
  try { return fs.statSync(candidate).isFile() } catch { return false }
}

function existsDir(candidate) {
  if (!candidate || typeof candidate !== 'string') return false
  try { return fs.statSync(candidate).isDirectory() } catch { return false }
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

function searchExecutable(dir, exeNames) {
  if (!existsDir(dir)) return ''
  for (const name of exeNames) {
    const direct = path.join(dir, name)
    if (existsFile(direct)) return direct
  }
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return '' }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    for (const name of exeNames) {
      const nested = path.join(dir, entry.name, name)
      if (existsFile(nested)) return nested
    }
  }
  return ''
}

function knownAppPaths(id) {
  const candidates = []
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || ''
    const programs = process.env.ProgramFiles || 'C:\\Program Files'
    const x86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const add = (base, ...parts) => { if (base) candidates.push(path.join(base, ...parts)) }
    if (id === 'workbuddy') {
      add(local, 'Programs', 'WorkBuddy', 'WorkBuddy.exe')
      add(local, 'Programs', 'WorkBuddy', 'WorkBuddy-app.exe')
      add(programs, 'WorkBuddy', 'WorkBuddy.exe')
    } else if (id === 'trae') {
      add(local, 'Programs', 'Trae CN', 'Trae CN.exe')
      add(local, 'Programs', 'Trae', 'Trae.exe')
      add(programs, 'Trae CN', 'Trae CN.exe')
      add(x86, 'Trae CN', 'Trae CN.exe')
    } else if (id === 'qoder') {
      add(local, 'Programs', 'Qoder', 'Qoder.exe')
      add(local, 'Programs', 'Qoder', 'Qoder Launcher', 'Qoder Launcher.exe')
      add(programs, 'Qoder', 'Qoder.exe')
    } else if (id === 'zcode') {
      add(local, 'Programs', 'ZCode', 'ZCode.exe')
      add(local, 'Programs', 'Zcode', 'ZCode.exe')
      add(local, 'Programs', 'ZCode', 'Zcode.exe')
      add(programs, 'ZCode', 'ZCode.exe')
    } else if (id === 'cursor') {
      add(local, 'Programs', 'cursor', 'Cursor.exe')
      add(local, 'Programs', 'Cursor', 'Cursor.exe')
      add(programs, 'Cursor', 'Cursor.exe')
    } else if (id === 'qclaw') {
      add(local, 'Programs', 'QClaw', 'QClaw.exe')
      add(programs, 'QClaw', 'QClaw.exe')
    } else if (id === 'qworks') {
      add(local, 'Programs', 'qworks', 'qworks.exe')
      add(local, 'Programs', 'Qworks', 'qworks.exe')
      add(programs, 'qworks', 'qworks.exe')
      add(programs, 'Qworks', 'qworks.exe')
    } else if (id === 'doubao') {
      add(local, 'Programs', 'Doubao', 'Doubao.exe')
      add(local, 'Doubao', 'Doubao.exe')
      add(programs, 'Doubao', 'Doubao.exe')
    } else if (id === 'claude-code') {
      const roaming = process.env.APPDATA || ''
      const user = process.env.USERPROFILE || ''
      add(roaming, 'npm', 'claude.cmd')
      add(user, '.local', 'bin', 'claude.exe')
    }
  } else if (process.platform === 'darwin') {
    const map = {
      workbuddy: ['/Applications/WorkBuddy.app/Contents/MacOS/WorkBuddy'],
      trae: ['/Applications/Trae CN.app/Contents/MacOS/Trae CN', '/Applications/Trae.app/Contents/MacOS/Trae'],
      qoder: ['/Applications/Qoder.app/Contents/MacOS/Qoder'],
      zcode: ['/Applications/ZCode.app/Contents/MacOS/ZCode'],
      cursor: ['/Applications/Cursor.app/Contents/MacOS/Cursor'],
      qclaw: ['/Applications/QClaw.app/Contents/MacOS/QClaw'],
      doubao: ['/Applications/Doubao.app/Contents/MacOS/Doubao'],
    }
    for (const item of map[id] || []) candidates.push(item)
  }
  return candidates
}

async function powershellJson(script, timeout = 9000) {
  if (process.platform !== 'win32') return null
  try {
    const wrapped = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='SilentlyContinue'; ${script}`
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', wrapped], {
      timeout,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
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
    "$paths=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
    "$items=Get-ItemProperty $paths | Where-Object { $_.DisplayName -match 'TRAE|WorkBuddy|Qoder|QClaw|ZCode|Zcode|豆包|Doubao|Qworks|Cursor|Codex|Claude|OpenClaw|Windsurf|Comate|Lingma' } | Select-Object -First 60 DisplayName,InstallLocation,DisplayIcon",
    "if($items){ $items | ConvertTo-Json -Compress -Depth 3 }",
  ].join('; ')
  const raw = await powershellJson(script)
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
  for (const agent of AGENT_CATALOG) {
    const pattern = agent.appNames
    const exeNames = agent.appExeNames || []
    const row = rows.find(item => {
      const display = String(item?.DisplayName || '')
      if (pattern && pattern.test(display)) return true
      const icon = path.basename(cleanWindowsExecutable(item?.DisplayIcon))
      return exeNames.some(name => name.toLowerCase() === icon.toLowerCase())
    })
    if (!row) continue
    const icon = cleanWindowsExecutable(row.DisplayIcon)
    const found = [
      icon && /\.exe$/i.test(icon) ? icon : '',
      row.InstallLocation ? searchExecutable(row.InstallLocation, exeNames) : '',
      icon ? searchExecutable(path.dirname(icon), exeNames) : '',
    ].find(existsFile)
    result[agent.id] = { installed: true, path: found || '' }
  }
  return result
}

async function discoverShortcuts() {
  if (process.platform !== 'win32') return []
  const script = [
    "$ws=New-Object -ComObject WScript.Shell",
    "$dirs=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('CommonDesktopDirectory'),[Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))",
    "$out=@()",
    "foreach($d in $dirs){ if(Test-Path -LiteralPath $d){ Get-ChildItem -LiteralPath $d -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | Select-Object -First 160 | ForEach-Object { $sc=$ws.CreateShortcut($_.FullName); if($sc.TargetPath -and $sc.TargetPath -match '\\.exe$'){ $out += [pscustomobject]@{ name=$_.BaseName; target=$sc.TargetPath } } } } }",
    "if($out.Count -gt 0){ $out | Select-Object -Unique name,target | ConvertTo-Json -Compress -Depth 3 }",
  ].join('; ')
  const raw = await powershellJson(script, 12000)
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
  return rows
    .filter(item => item && typeof item.target === 'string' && typeof item.name === 'string')
    .map(item => ({ name: item.name, target: item.target }))
}

async function discoverCodexExecutable() {
  if (process.platform !== 'win32') return ''
  const script = [
    "$pkg=Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1",
    "if($pkg){ $pkg.InstallLocation | ConvertTo-Json -Compress }",
  ].join('; ')
  const location = await powershellJson(script)
  if (typeof location === 'string' && location) {
    const candidate = path.join(location, 'app', 'resources', 'codex.exe')
    if (existsFile(candidate)) return candidate
  }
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

function shortcutBasename(target) {
  return path.basename(target).toLowerCase()
}

function extraAgentId(target) {
  return `extra-${createHash('sha1').update(target.toLowerCase()).digest('hex').slice(0, 8)}`
}

/**
 * @param {object} ctx - Cordis host context; ctx.subprocess is used for PATH lookup.
 * @param {{overrides?: Record<string, {executable?: string}>}} [options]
 */
export async function detectEnvironment(ctx, options = {}) {
  const overrides = options.overrides || {}
  // Resolve every distinct CLI command once, in parallel: the catalog has 40+
  // agents and some share or list several aliases, so resolving per-agent
  // sequentially made first detection needlessly slow.
  const uniqueCommands = [...new Set(AGENT_CATALOG.flatMap(agent => agent.cliCommands || []))]
  const [windowsApps, shortcuts, codexFromApp, ...commandResults] = await Promise.all([
    discoverWindowsApps(),
    discoverShortcuts(),
    discoverCodexExecutable(),
    ...uniqueCommands.map(async command => ({ command, path: await resolveOnPath(ctx, command) })),
  ])
  const resolvedByCommand = Object.fromEntries(commandResults.map(item => [item.command, item.path]))
  const executables = {}
  const errors = {}
  for (const agent of AGENT_CATALOG) {
    executables[agent.id] = (agent.cliCommands || []).map(command => resolvedByCommand[command]).find(Boolean) || ''
  }
  if (!executables.codex && codexFromApp) executables.codex = codexFromApp

  const apps = {}
  for (const agent of AGENT_CATALOG) {
    const candidates = knownAppPaths(agent.id)
    const foundPath = candidates.find(existsFile) || ''
    const exeNames = (agent.appExeNames || []).map(name => name.toLowerCase())
    const fromShortcut = shortcuts.find(item => exeNames.includes(shortcutBasename(item.target)))?.target || ''
    const fromRegistry = windowsApps[agent.id]
    const pathValue = foundPath || fromRegistry?.path || (existsFile(fromShortcut) ? fromShortcut : '')
    const installed = Boolean(pathValue) || Boolean(fromRegistry?.installed)
    apps[agent.id] = { installed, path: pathValue || '' }
  }

  // Any other AI-looking desktop shortcut becomes a generic, open-only
  // candidate so users can still see and manage apps the catalog does not
  // know about yet.
  const catalogPaths = new Set(
    Object.values(apps).map(item => item.path).filter(Boolean).map(item => path.resolve(item).toLowerCase()),
  )
  const catalogBasenames = new Set(AGENT_CATALOG.flatMap(agent => (agent.appExeNames || []).map(name => name.toLowerCase())))
  const extraSeen = new Map()
  for (const shortcut of shortcuts) {
    const target = shortcut.target
    const lowerTarget = path.resolve(target).toLowerCase()
    const base = shortcutBasename(target)
    if (catalogPaths.has(lowerTarget) || catalogBasenames.has(base)) continue
    const label = `${shortcut.name} ${base}`
    if (!EXTRA_AGENT_HINT.test(label)) continue
    if (!existsFile(target)) continue
    const id = extraAgentId(target)
    if (!extraSeen.has(id)) {
      extraSeen.set(id, { id, name: shortcut.name.replace(/\s*(浏览器|browser)\s*$/i, '').trim() || shortcut.name, path: target })
    }
  }
  const extraApps = [...extraSeen.values()]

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

  const configDetected = {}
  const configDirPaths = {}
  for (const agent of AGENT_CATALOG) {
    const hit = (agent.configDirs || []).find(dir => {
      try { return fs.existsSync(path.join(os.homedir(), dir)) } catch { return false }
    })
    configDetected[agent.id] = Boolean(hit)
    if (hit) configDirPaths[agent.id] = path.join(os.homedir(), hit)
  }

  return {
    refreshedAt: Date.now(),
    executables,
    configDetected,
    configDirPaths,
    cliDetected: Object.fromEntries(AGENT_CATALOG.map(agent => [agent.id, Boolean(executables[agent.id])])),
    errors,
    apps,
    extraApps,
  }
}
