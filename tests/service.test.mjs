import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { addFakeAgent, cleanupDir, createService, selectAgents, sleep, waitFor } from './helpers.mjs'

const taskById = (svc, id) => svc.state.tasks.find(task => task.id === id)

test('adding agents and saving selection filters the snapshot', async () => {
  const { svc, base } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    const b = await addFakeAgent(svc, 's1', 'FakeB')
    await selectAgents(svc, 's1', [a])
    const snapshot = await svc.getSnapshot('s1')
    assert.equal(snapshot.agents.length, 1)
    assert.equal(snapshot.agents[0].id, a)
    assert.equal(snapshot.agents[0].runnable, true)
    assert.equal(snapshot.selection.selectedIds[0], a)
    assert.notEqual(a, b)
  } finally { cleanupDir(base) }
})

test('dispatch queues on a busy agent and drains when the slot frees', async () => {
  const { svc, base, calls, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    await selectAgents(svc, 's1', [a])

    const first = await svc.dispatchTask('s1', { prompt: '任务一', agentId: a })
    assert.equal(first.status, 'running')
    assert.equal(taskById(svc, first.taskId).status, 'running')
    assert.equal(calls.length, 1)

    const second = await svc.dispatchTask('s1', { prompt: '任务二', agentId: a })
    assert.equal(second.status, 'queued')
    assert.equal(taskById(svc, second.taskId).queueReason, 'agent-busy')

    pending[0].finish({ out: '第一件完成\n' })
    assert.ok(await waitFor(() => taskById(svc, first.taskId).status === 'succeeded' && taskById(svc, second.taskId).status === 'running'))
    assert.equal(calls.length, 2)
    assert.match(calls[1].stdin, /任务二/)

    calls[1].finish({ out: '第二件完成\n' })
    assert.ok(await waitFor(() => taskById(svc, second.taskId).status === 'succeeded'))
  } finally { cleanupDir(base) }
})

test('queue=false rejects a busy agent with a clear error', async () => {
  const { svc, base, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    await selectAgents(svc, 's1', [a])
    const first = await svc.dispatchTask('s1', { prompt: '任务一', agentId: a })
    await assert.rejects(
      () => svc.dispatchTask('s1', { prompt: '任务二', agentId: a, queue: false }),
      /正在执行其他任务/,
    )
    pending[0].finish()
    await waitFor(() => taskById(svc, first.taskId).status === 'succeeded')
  } finally { cleanupDir(base) }
})

test('failed task is reassigned to the next candidate automatically', async () => {
  const { svc, base, calls, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    const b = await addFakeAgent(svc, 's1', 'FakeB')
    await selectAgents(svc, 's1', [a, b])
    await svc.saveAgentProfile('s1', { agentId: b, profile: { notes: '我是 FakeB，负责接手' } })

    const result = await svc.dispatchTask('s1', { prompt: '会失败的任务', agentId: a, fallback: true })
    assert.equal(calls.length, 1)
    pending[0].fail('模拟崩溃')
    assert.ok(await waitFor(() => calls.length === 2))
    const task = taskById(svc, result.taskId)
    assert.equal(task.agentId, b)
    assert.equal(task.attempts.length, 2)
    assert.equal(task.attempts[0].agentName, 'FakeA')
    assert.equal(task.attempts[0].status, 'failed')
    assert.match(calls[1].stdin, /我是 FakeB/)

    pending[1].finish({ out: '改派后完成\n' })
    assert.ok(await waitFor(() => taskById(svc, result.taskId).status === 'succeeded'))
    assert.equal(taskById(svc, result.taskId).attempts[1].agentName, 'FakeB')
  } finally { cleanupDir(base) }
})

test('plan creates a dependency DAG and blocks downstream on failure', async () => {
  const { svc, base, calls, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    const b = await addFakeAgent(svc, 's1', 'FakeB')
    await selectAgents(svc, 's1', [a, b])

    const plan = await svc.createPlan('s1', {
      goal: '测试计划',
      tasks: [
        { key: 'impl', prompt: '实现功能', agentId: a, fallback: false },
        { key: 'test', prompt: '补测试', agentId: b, dependsOn: ['impl'], fallback: false },
      ],
    })
    const impl = plan.tasks.find(item => item.key === 'impl')
    const testTask = plan.tasks.find(item => item.key === 'test')
    assert.equal(impl.status, 'running')
    assert.equal(testTask.status, 'queued')
    assert.equal(taskById(svc, testTask.id).queueReason, 'waiting-deps')
    assert.equal(calls.length, 1)

    pending[0].finish({ exitCode: 1, out: '', err: '实现失败' })
    assert.ok(await waitFor(() => taskById(svc, impl.id).status === 'failed' && taskById(svc, testTask.id).status === 'blocked'))
    assert.match(taskById(svc, testTask.id).error, /前置任务未完成/)
  } finally { cleanupDir(base) }
})

test('task completion wakes dependent tasks and session dispatch stays isolated', async () => {
  const { svc, base, calls, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 'sess-A', 'FakeA')
    const b = await addFakeAgent(svc, 'sess-B', 'FakeB')
    await selectAgents(svc, 'sess-A', [a])
    await selectAgents(svc, 'sess-B', [a, b])

    const running = await svc.dispatchTask('sess-A', { prompt: 'A 运行中的任务', agentId: a })
    const other = await svc.dispatchTask('sess-B', { prompt: 'B 的任务', agentId: b })
    const queued = await svc.dispatchTask('sess-A', { prompt: 'A 排队的任务', agentId: a })

    let statusA = svc.getSessionDispatch('sess-A')
    assert.deepEqual(statusA.counts, { total: 2, running: 1, queued: 1, succeeded: 0, failed: 0, cancelled: 0 })
    assert.deepEqual(statusA.tasks.map(task => task.title), ['A 运行中的任务', 'A 排队的任务'])
    assert.equal(statusA.tasks[1].queueReason, 'agent-busy')
    const statusB = svc.getSessionDispatch('sess-B')
    assert.equal(statusB.counts.total, 1)
    assert.equal(statusB.tasks[0].title, 'B 的任务')
    assert.equal(svc.getSessionDispatch('sess-unknown').counts.total, 0)

    pending[0].finish()
    pending[1].finish()
    assert.ok(await waitFor(() => taskById(svc, running.taskId).status === 'succeeded' && taskById(svc, queued.taskId).status === 'running' && taskById(svc, other.taskId).status === 'succeeded'))
    pending[2].finish()
    assert.ok(await waitFor(() => taskById(svc, queued.taskId).status === 'succeeded'))
    statusA = svc.getSessionDispatch('sess-A')
    assert.equal(statusA.counts.succeeded, 2)
    assert.equal(statusA.activeCount, 0)
  } finally { cleanupDir(base) }
})

test('cancelTask accepts both { taskId } payload and plain string ids', async () => {
  const { svc, base, pending } = await createService()
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    await selectAgents(svc, 's1', [a])
    const first = await svc.dispatchTask('s1', { prompt: '任务一', agentId: a })
    const second = await svc.dispatchTask('s1', { prompt: '任务二', agentId: a })

    await svc.cancelTask('s1', { taskId: first.taskId })
    assert.equal(taskById(svc, first.taskId).status, 'cancelled')
    assert.equal(taskById(svc, first.taskId).error, '用户取消')

    assert.ok(await waitFor(() => taskById(svc, second.taskId).status === 'running'))
    await svc.cancelTask('s1', second.taskId)
    assert.equal(taskById(svc, second.taskId).status, 'cancelled')

    await assert.rejects(() => svc.cancelTask('s1', { taskId: first.taskId }), /这个任务已经结束/)
    await assert.rejects(() => svc.cancelTask('s1', { taskId: 'missing' }), /找不到这个任务/)
  } finally { cleanupDir(base) }
})

test('workspace-write tasks run in an isolated git worktree', async (t) => {
  const gitVersion = spawnSync('git', ['--version'], { encoding: 'utf8' })
  if (gitVersion.status !== 0) { t.skip('git is not available'); return }
  const { svc, base, calls, pending } = await createService({
    onSpawn(call) {
      if (call.cwd !== base) fs.writeFileSync(path.join(call.cwd, 'feature.txt'), 'from fake agent\n')
    },
  })
  try {
    const a = await addFakeAgent(svc, 's1', 'FakeA')
    await selectAgents(svc, 's1', [a])
    const repo = path.join(base, 'repo')
    fs.mkdirSync(repo, { recursive: true })
    const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
    assert.equal(git('init', '-b', 'main').status, 0)
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Tester')
    fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n')
    git('add', '.')
    assert.equal(git('commit', '-m', 'init').status, 0)

    const result = await svc.dispatchTask('s1', { prompt: '修改仓库并新增文件', agentId: a, mode: 'workspace-write', cwd: repo })
    const task = taskById(svc, result.taskId)
    assert.ok(task.worktree && task.worktree.branch.startsWith('agent-hub/'))
    assert.equal(task.cwd, task.worktree.path)
    assert.equal(pending.length, 1)
    assert.equal(fs.existsSync(path.join(repo, 'feature.txt')), false)

    pending[0].finish({ out: '实现了改动\n' })
    assert.ok(await waitFor(() => taskById(svc, result.taskId).status === 'succeeded'))
    assert.ok(taskById(svc, result.taskId).result.filesModified.includes('feature.txt'))

    const diff = await svc.worktreeAction('s1', { taskId: result.taskId, action: 'diff' })
    assert.match(diff.diff, /feature\.txt/)
    await assert.rejects(() => svc.worktreeAction('s1', { taskId: result.taskId, action: 'remove' }), /未提交的改动/)
    const removed = await svc.worktreeAction('s1', { taskId: result.taskId, action: 'remove', force: true })
    assert.equal(removed.removed, true)
    assert.equal(fs.existsSync(task.worktree.path), false)
    assert.match(git('branch', '--list', task.worktree.branch).stdout, new RegExp(task.worktree.branch))
  } finally { cleanupDir(base) }
})
