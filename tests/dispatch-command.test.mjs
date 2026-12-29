import test from 'node:test'
import assert from 'node:assert/strict'
import { DISPATCH_USAGE, PRIORITY_VALUES, TASK_TYPE_VALUES, parseDispatchArgs, tokenizeCommandLine } from '../host/dispatch-command.js'

test('tokenizeCommandLine keeps quoted content and strips surrounding quotes', () => {
  assert.deepEqual(tokenizeCommandLine(' --agent "Claude Code" 修复 登录 '), ['--agent', 'Claude Code', '修复', '登录'])
  assert.deepEqual(tokenizeCommandLine(" 'a b' c "), ['a b', 'c'])
  assert.throws(() => tokenizeCommandLine('"unclosed'), /引号没有闭合/)
})

test('parseDispatchArgs maps all options and keeps prompt text intact', () => {
  const parsed = parseDispatchArgs(' -a claude-code -w --cwd D:/repo --type coding --priority quality --timeout 120 --no-fallback --no-queue --no-worktree 实现登录接口并补测试')
  assert.equal(parsed.prompt, '实现登录接口并补测试')
  assert.deepEqual(parsed.options, {
    mode: 'workspace-write', queue: false, fallback: false, isolate: 'none',
    agent: 'claude-code', cwd: 'D:/repo', taskType: 'coding', priority: 'quality', timeoutSeconds: 120,
  })
  const short = parseDispatchArgs('--agent=my-agent --type=office --priority=quota 写周报')
  assert.equal(short.options.agent, 'my-agent')
  assert.equal(short.options.taskType, 'office')
  assert.equal(short.options.priority, 'quota')
})

test('parseDispatchArgs treats everything after the prompt starts or -- as prompt text', () => {
  const parsed = parseDispatchArgs(' 修复 bug: 登录失败 - 正常文本')
  assert.equal(parsed.prompt, '修复 bug: 登录失败 - 正常文本')
  const escaped = parseDispatchArgs(' -- -w 不是选项')
  assert.equal(escaped.prompt, '-w 不是选项')
  assert.equal(escaped.options.mode, 'read-only')
})

test('parseDispatchArgs reports help, missing values and unknown options', () => {
  assert.equal(parseDispatchArgs(' -h').options.help, true)
  assert.equal(parseDispatchArgs(' --help').options.help, true)
  assert.throws(() => parseDispatchArgs(' --agent'), /需要跟一个值/)
  assert.throws(() => parseDispatchArgs(' --bogus 任务'), /未知选项：--bogus/)
  assert.ok(DISPATCH_USAGE.includes('用法：/dispatch'))
  assert.ok(TASK_TYPE_VALUES.includes('coding'))
  assert.ok(PRIORITY_VALUES.includes('balanced'))
})
