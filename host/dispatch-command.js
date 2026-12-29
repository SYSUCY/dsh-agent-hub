/**
 * Pure parser for the /dispatch composer command. Kept separate from the
 * plugin entry so it can be unit-tested without a DSH runtime.
 */

export const DISPATCH_USAGE = [
  '用法：/dispatch [选项] <任务描述>',
  '  -a, --agent <id或名称>   指定 Agent（省略则按能力/额度/负载自动路由）',
  '  -w, --write             可写模式（默认只读）',
  '  --cwd <目录>            指定工作目录（默认当前会话工作区）',
  '  --type <类型>           coding / office / research / writing / general',
  '  --priority <策略>       balanced / quality / quota',
  '  --no-fallback           失败时不自动改派',
  '  --no-queue              Agent 忙碌时不排队、直接报错',
  '  --no-worktree           可写任务不使用独立 git worktree',
  '  --timeout <秒>          任务超时',
].join('\n')

export function tokenizeCommandLine(input) {
  const tokens = []
  let current = ''
  let quote = null
  let started = false
  for (const ch of String(input)) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue }
    if (/\s/.test(ch)) {
      if (started || current) { tokens.push(current); current = ''; started = false }
      continue
    }
    current += ch
    started = true
  }
  if (quote) throw new Error('引号没有闭合。')
  if (started || current) tokens.push(current)
  return tokens
}

export function parseDispatchArgs(rawInput) {
  const tokens = tokenizeCommandLine(rawInput)
  const options = { mode: 'read-only', queue: true, fallback: true, isolate: 'auto' }
  let promptStarted = false
  const promptParts = []
  const takeValue = (index, name) => {
    if (index + 1 >= tokens.length) throw new Error(`${name} 需要跟一个值。\n${DISPATCH_USAGE}`)
    return tokens[index + 1]
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (promptStarted) { promptParts.push(token); continue }
    if (token === '--') { promptStarted = true; promptParts.push(...tokens.slice(i + 1)); break }
    if (token === '--help' || token === '-h') { options.help = true; continue }
    if (token === '-a' || token === '--agent') { options.agent = takeValue(i, token); i++; continue }
    if (token === '-w' || token === '--write') { options.mode = 'workspace-write'; continue }
    if (token === '--read') { options.mode = 'read-only'; continue }
    if (token === '--cwd') { options.cwd = takeValue(i, token); i++; continue }
    if (token === '--type') { options.taskType = takeValue(i, token); i++; continue }
    if (token === '--priority') { options.priority = takeValue(i, token); i++; continue }
    if (token === '--timeout') { options.timeoutSeconds = Number(takeValue(i, token)); i++; continue }
    if (token === '--no-fallback') { options.fallback = false; continue }
    if (token === '--no-queue') { options.queue = false; continue }
    if (token === '--no-worktree') { options.isolate = 'none'; continue }
    if (token === '--worktree') { options.isolate = 'worktree'; continue }
    if (token.startsWith('--agent=')) { options.agent = token.slice('--agent='.length); continue }
    if (token.startsWith('--cwd=')) { options.cwd = token.slice('--cwd='.length); continue }
    if (token.startsWith('--type=')) { options.taskType = token.slice('--type='.length); continue }
    if (token.startsWith('--priority=')) { options.priority = token.slice('--priority='.length); continue }
    if (token.startsWith('--timeout=')) { options.timeoutSeconds = Number(token.slice('--timeout='.length)); continue }
    if (token.startsWith('-')) throw new Error(`未知选项：${token}\n${DISPATCH_USAGE}`)
    promptStarted = true
    promptParts.push(token)
  }
  return { options, prompt: promptParts.join(' ').trim() }
}


export const TASK_TYPE_VALUES = ['auto', 'coding', 'office', 'research', 'writing', 'general']
export const PRIORITY_VALUES = ['balanced', 'quality', 'quota']
