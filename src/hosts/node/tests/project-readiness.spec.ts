// T-1154: on a board over several repos, git readiness, the task page's facts and the housekeeping look at each task's
// own repo: a client task's Changes and Branch facts come from client; the doctor lists and cleans a merged task branch in
// server; a project whose repo has no commit holds back only its own tasks.
import { test, expect } from 'bun:test'
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises'
import { runCommand, PLUGIN_ROOT } from '../host'
import { registerProjects } from './register-projects'
import { openSession, closeSession, leadTool } from '../session'
import { claudeRunner } from '../../../engine/process/claude-runner'
import { nodeProcessSystem } from '../system'
import { gitReady, taskGitReady, recheckGit, allGitReady, noProjectText } from '../../../engine/app/git'
import { prepareWorktree, cleanupMerged } from '../../../engine/app/worktree'
import { changedFiles } from '../../../engine/app/changes'
import { readTaskBranch } from '../../../engine/app/branches'
import { change, load, now } from '../../../engine/app/store'
import { pump } from '../../../engine/app/workers'
import { runNowTool } from '../../../engine/app/tools'
import { markMerged } from '../../../engine/app/merged'
import { S } from '../../../engine/app/state'
import { find, intoOf, patchTask, addTask } from '../../../engine/board'
import type { Host } from '../../../engine/host'

const FAKE = `${PLUGIN_ROOT}/src/hosts/node/tests/fake-claude.sh`
// T-1182: a change task with no project is refused on a workspace board now; an old one (made before) is put on the board directly
const oldLoose = (h: Host, title: string) => change(h, b => addTask(b, { origin: { why: 'a test' }, title, details: 'Do it', files: ['x.txt'] }, now()))
const msg = (p: Promise<string>) => p.then(x => x, (e: Error) => `ERR ${e.message}`)

test('T-1154: readiness, Changes, Branch facts and the doctor look at each task\'s own repo', async () => {
  const board = await realpath(await mkdtemp('/tmp/symcc-node-wsr-'))
  const git = (cwd: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  try {
    for (const [name, branch] of [['client', 'dev'], ['server', 'main']] as [string, string][]) {
      const d = `${board}/${name}`
      await mkdir(d, { recursive: true })
      await git(d, 'init', '-q', '-b', 'main')
      await writeFile(`${d}/${name}.txt`, name)
      await git(d, 'add', '.')
      await git(d, 'commit', '--no-verify', '-qm', 'init')
      if (branch !== 'main') await git(d, 'checkout', '-q', '-b', branch)
    }
    // a project whose repo has no commit yet
    await mkdir(`${board}/empty`, { recursive: true })
    await git(`${board}/empty`, 'init', '-q', '-b', 'main')
    const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    await runCommand(['bun', MAIN, '--root', board, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: board, timeoutMs: 120_000 })
    await registerProjects(board)
    const s = await openSession({ root: board, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1154' })
    try {
      const add = (title: string, project?: string) => leadTool(s, 'add', { title, details: 'Do it', files: ['x.txt'], ...(project ? { project } : {}), why: 'test', origin_by: 'owner', request: 'test' })
      expect(await add('Client work', 'client')).toContain('T-1')
      expect(await add('Server work', 'server')).toContain('T-2')
      expect(await add('Empty work', 'empty')).toContain('T-3')

      // readiness is per repo: the board folder has no .git, yet client and server tasks are ready; empty's is not
      await gitReady(s.host)
      expect(S.gitState).toBe('ok')
      const b0 = await load(s.host)
      expect(await taskGitReady(s.host, b0, find(b0, 'T-1'))).toBe(true)
      expect(await taskGitReady(s.host, b0, find(b0, 'T-2'))).toBe(true)
      expect(await taskGitReady(s.host, b0, find(b0, 'T-3'))).toBe(false)
      expect(await gitReady(s.host, b0, `${board}/empty`)).toBe(false)
      expect(await leadTool(s, 'run', { task: 'T-3' })).toContain("didn't start: git isn't set up in empty")
      expect((find(await load(s.host), 'T-3') as { status: string }).status).toBe('todo')

      // a client task's Changes and Branch facts come from client
      const t1 = find(await load(s.host), 'T-1')!
      const m1 = await prepareWorktree(s.host, t1, intoOf(t1))
      await writeFile(`${m1.dir}/new.txt`, 'hello\n')
      await git(m1.dir, 'add', '.')
      await git(m1.dir, 'commit', '--no-verify', '-qm', 'client change')
      const files = await changedFiles(s.host, intoOf(t1), t1)
      expect(files.map(f => f.file)).toEqual(['new.txt'])
      const facts = await readTaskBranch(s.host, { ...t1, branch: m1.branch }, intoOf(t1), Date.now())
      expect(facts?.branch).toBe(S.N.branch('T-1'))
      expect(facts?.into).toBe('dev')
      expect(facts?.ahead).toBe(1)

      // a merged server task: its branch is listed and cleaned by the doctor, in server
      const t2 = find(await load(s.host), 'T-2')!
      const m2 = await prepareWorktree(s.host, t2, intoOf(t2))
      await writeFile(`${m2.dir}/s.txt`, 's\n')
      await git(m2.dir, 'add', '.')
      await git(m2.dir, 'commit', '--no-verify', '-qm', 'server change')
      await git(`${board}/server`, 'merge', '-q', '--ff-only', S.N.branch('T-2'))
      await git(`${board}/server`, 'worktree', 'remove', '--force', m2.dir)
      await change(s.host, b => patchTask(b, 'T-2', { status: 'done' }, now()))
      expect(await leadTool(s, 'doctor', {})).toContain(S.N.branch('T-2'))
      expect(await leadTool(s, 'doctor', { fix: 'all' })).not.toContain('could not')
      expect((await git(`${board}/server`, 'branch', '--list', S.N.branch('T-2'))).stdout.trim()).toBe('')
      // the client branch is untouched
      expect((await git(`${board}/client`, 'branch', '--list', S.N.branch('T-1'))).stdout).toContain(S.N.branch('T-1'))

      // a project change: refused while a copy exists; with none yet, merge_into follows the new repo's branch
      expect(await msg(leadTool(s, 'change', { task: 'T-1', project: 'server' }))).toContain('already has a copy in client; drop and re-add it, or finish it first')
      await oldLoose(s.host, 'Loose')
      expect(intoOf(find(await load(s.host), 'T-4')!)).toBe('main')
      await leadTool(s, 'change', { task: 'T-4', project: 'client' })
      expect(intoOf(find(await load(s.host), 'T-4')!)).toBe('dev')
      // a project that is not text is refused, not turned into "no project"
      expect(await msg(leadTool(s, 'change', { task: 'T-4', project: 5 as never }))).toContain('project must be a project folder name (text)')
      expect((find(await load(s.host), 'T-4') as { project?: string }).project).toBe('client')
    } finally {
      await closeSession(s).catch(() => undefined)
    }
  } finally {
    await rm(board, { recursive: true, force: true })
  }
}, 180_000)

// T-1165: only open tasks count: a dropped task's broken repo is forgotten, a backlog task without a project holds nothing
// back, and housekeeping never runs git in a board folder that is not its own repo.
test('T-1165: workspace git checks count only open, real tasks and never touch the board folder', async () => {
  const board = await realpath(await mkdtemp('/tmp/symcc-node-wsc-'))
  const git = (cwd: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  try {
    await mkdir(`${board}/client`, { recursive: true })
    await git(`${board}/client`, 'init', '-q', '-b', 'main')
    await writeFile(`${board}/client/c.txt`, 'c')
    await git(`${board}/client`, 'add', '.')
    await git(`${board}/client`, 'commit', '--no-verify', '-qm', 'init')
    await mkdir(`${board}/empty`, { recursive: true })
    await git(`${board}/empty`, 'init', '-q', '-b', 'main')
    const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    await runCommand(['bun', MAIN, '--root', board, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: board, timeoutMs: 120_000 })
    await registerProjects(board)
    const s = await openSession({ root: board, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1165' })
    try {
      // T-1586: paused, so the pump each add fires (not waited for) never probes empty's repo while the calls below are
      // counted: on a busy machine one still running gave a stray "empty git --version" after T-2 was dropped
      await change(s.host, b => ({ ...b, mode: 'paused' }))
      const add = (title: string, project?: string) => leadTool(s, 'add', { title, details: 'Do it', files: ['x.txt'], ...(project ? { project } : {}), why: 'test', origin_by: 'owner', request: 'test' })
      expect(await add('Client work', 'client')).toContain('T-1')
      expect(await add('Empty work', 'empty')).toContain('T-2')
      await change(s.host, b => addTask(b, { origin: { why: 'a test' }, title: 'Scout idea', details: 'Do it', files: ['x.txt'] }, now()))
      await change(s.host, b => patchTask(b, 'T-3', { status: 'backlog' }, now()))

      // (b) a backlog task without a project does not make the workspace board "no-repo"
      await gitReady(s.host)
      expect(S.gitState).toBe('ok')

      // (a) the broken repo counts while its task is open, and is forgotten after the task is dropped
      await recheckGit(s.host)
      expect(allGitReady()).toBe(false)
      await change(s.host, b => patchTask(b, 'T-2', { status: 'dropped' }, now()))
      const calls: string[] = []
      const host = s.host as { run: (cmd: string[], o?: { cwd?: string }) => Promise<unknown> }
      const run = host.run.bind(s.host)
      host.run = (cmd, o) => { calls.push(`${o?.cwd ?? ''} ${cmd.join(' ')}`); return run(cmd, o) }
      expect(await recheckGit(s.host)).toContain('git is ready')
      expect(allGitReady()).toBe(true)
      expect(calls.filter(c => c.includes('/empty'))).toEqual([])

      // (c) housekeeping runs no git in the board folder
      calls.length = 0
      await cleanupMerged(s.host, await load(s.host))
      expect(calls.filter(c => c.startsWith(`${board} `))).toEqual([])
      host.run = run
    } finally {
      await closeSession(s).catch(() => undefined)
    }
  } finally {
    await rm(board, { recursive: true, force: true })
  }
}, 180_000)

// T-1165: only open tasks count: a dropped task's broken repo is forgotten, a backlog task without a project holds nothing
// back, and housekeeping never runs git in a board folder that is not its own repo.
test('T-1168: a backlog task keeps no project repo checked', async () => {
  const board = await realpath(await mkdtemp('/tmp/symcc-node-wsc-'))
  const git = (cwd: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  try {
    await mkdir(`${board}/client`, { recursive: true })
    await git(`${board}/client`, 'init', '-q', '-b', 'main')
    await writeFile(`${board}/client/c.txt`, 'c')
    await git(`${board}/client`, 'add', '.')
    await git(`${board}/client`, 'commit', '--no-verify', '-qm', 'init')
    await mkdir(`${board}/empty`, { recursive: true })
    await git(`${board}/empty`, 'init', '-q', '-b', 'main')
    const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    await runCommand(['bun', MAIN, '--root', board, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: board, timeoutMs: 120_000 })
    await registerProjects(board)
    const s = await openSession({ root: board, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1168' })
    try {
      const add = (title: string, project?: string) => leadTool(s, 'add', { title, details: 'Do it', files: ['x.txt'], ...(project ? { project } : {}), why: 'test', origin_by: 'owner', request: 'test' })
      expect(await add('Client work', 'client')).toContain('T-1')
      expect(await add('Empty work', 'empty')).toContain('T-2')

      await change(s.host, b => patchTask(b, 'T-2', { status: 'backlog' }, now()))
      await gitReady(s.host)
      // T-1403: recheckGit gets its own host copy that records its commands; background work (a panel refresh, a timer)
      // goes through s.host and is not recorded, so only what recheckGit (and what it starts) runs counts.
      const calls: string[] = []
      let recording = true
      const recorder: Host = { ...s.host, run: (cmd, o) => { if (recording) calls.push(`${o?.cwd ?? ''} ${cmd.join(' ')}`); return s.host.run(cmd, o) } }
      const answer = await recheckGit(recorder)
      recording = false
      expect(calls.filter(c => c.includes('/empty'))).toEqual([])
      expect(calls.some(c => c.includes('/client'))).toBe(true) // it did look at the open task's repo
      expect(answer).toContain('git is ready')
      expect(allGitReady()).toBe(true)

      // T-1403: a repo with no open task is not checked by recheckGit, but a refusal that asks about it still says why
      await change(s.host, b => patchTask(b, 'T-2', { status: 'dropped' }, now()))
      await recheckGit(s.host)
      expect(await msg(markMerged(s.host, 'T-2', 'the owner'))).toBe('ERR T-2 was not marked as merged: no commits yet; set up git (g)')
    } finally {
      await closeSession(s).catch(() => undefined)
    }
  } finally {
    await rm(board, { recursive: true, force: true })
  }
}, 180_000)

// T-1178: a task with no project on a workspace board holds back only itself.
test('T-1178: a no-project todo task does not stop a project task from starting', async () => {
  const board = await realpath(await mkdtemp('/tmp/symcc-node-wsl-'))
  const git = (cwd: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  try {
    await mkdir(`${board}/client`, { recursive: true })
    await git(`${board}/client`, 'init', '-q', '-b', 'main')
    await writeFile(`${board}/client/c.txt`, 'c')
    await git(`${board}/client`, 'add', '.')
    await git(`${board}/client`, 'commit', '--no-verify', '-qm', 'init')
    const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    await runCommand(['bun', MAIN, '--root', board, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: board, timeoutMs: 120_000 })
    await registerProjects(board)
    process.env.FAKE_SLEEP = '600' // the fake worker waits, so the task stays doing
    const s = await openSession({ root: board, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1178' })
    try {
      const add = (title: string, project?: string) => leadTool(s, 'add', { title, details: 'Do it', files: ['x.txt'], ...(project ? { project } : {}), why: 'test', origin_by: 'owner', request: 'test' })
      await oldLoose(s.host, 'Loose')
      expect(await add('Client work', 'client')).toContain('T-2')
      s.working = true
      void pump(s.host).catch(() => undefined)
      for (const end = Date.now() + 60_000; find(await load(s.host), 'T-2')?.status === 'todo' && Date.now() < end; ) await new Promise<void>(r => void setTimeout(r, 20))
      const b = await load(s.host)
      expect(find(b, 'T-1')?.status).toBe('todo')
      expect(find(b, 'T-2')?.status).toBe('doing')
      expect(S.gitState).toBe('ok')
      expect(noProjectText(b)).toContain('T-1 has no project')
      expect(noProjectText(b)).not.toContain('T-2')
      expect(await msg(runNowTool(s.host, 'T-1', false))).toContain('T-1 has no project')
      expect(find(await load(s.host), 'T-1')?.status).toBe('todo')
    } finally {
      delete process.env.FAKE_SLEEP
      await closeSession(s).catch(() => undefined)
    }
  } finally {
    await rm(board, { recursive: true, force: true })
  }
}, 180_000)

// T-1179: no git in the board folder of a workspace board (it may sit in an unrelated repo); run now names only its task.
test('T-1179: cleanupMerged leaves an outer repo alone; run now names only its own task', async () => {
  const outer = await realpath(await mkdtemp('/tmp/symcc-node-wso-'))
  const board = `${outer}/ws`
  const git = (cwd: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  try {
    await mkdir(`${board}/client`, { recursive: true })
    await git(`${board}/client`, 'init', '-q', '-b', 'main')
    await writeFile(`${board}/client/c.txt`, 'c')
    await git(`${board}/client`, 'add', '.')
    await git(`${board}/client`, 'commit', '--no-verify', '-qm', 'init')
    await git(outer, 'init', '-q', '-b', 'main')
    await writeFile(`${outer}/o.txt`, 'o')
    await git(outer, 'add', 'o.txt')
    await git(outer, 'commit', '--no-verify', '-qm', 'init')
    // a stale worktree entry in the outer repo: a prune there would remove it
    await git(outer, 'worktree', 'add', '-q', `${outer}/gone`, '-b', 'gone')
    await rm(`${outer}/gone`, { recursive: true, force: true })
    const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    await runCommand(['bun', MAIN, '--root', board, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: board, timeoutMs: 120_000 })
    await registerProjects(board)
    const s = await openSession({ root: board, runner: claudeRunner(nodeProcessSystem, { bin: FAKE }), say: () => undefined, sessionId: 'node-t1179' })
    try {
      await oldLoose(s.host, 'Loose')
      await oldLoose(s.host, 'Loose two')
      await recheckGit(s.host)
      expect(S.gitRoot).toBe('no-repo')
      await cleanupMerged(s.host, await load(s.host))
      const wt = (await git(outer, 'worktree', 'list', '--porcelain')).stdout
      expect(wt).toContain('gone')
      const text = await msg(runNowTool(s.host, 'T-1', false))
      expect(text).toContain('T-1 has no project')
      expect(text).not.toContain('T-2')
    } finally {
      await closeSession(s).catch(() => undefined)
    }
  } finally {
    await rm(outer, { recursive: true, force: true })
  }
}, 180_000)
