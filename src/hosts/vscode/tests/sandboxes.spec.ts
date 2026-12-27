// The sandbox around the workers' shell commands (../sandboxes.ts), as the owner turns it on (symcc.safety.sandbox).
// With the setting off nothing changes. With it on, a worker's command its guard lets run comes out as its sandbox's
// line, and one the guard refuses stays refused; the lead, scouts and checkers keep their guards as they are; serve
// asks first whether the machine can sandbox, and says so in its ready line and to the owner; a tool that fails later
// is told of once and the commands run as before; a folder that can't have a sandbox refuses them; a plain folder gets
// one too; each agent's own /tmp is removed when its turn ends; and a worker's first prompt says what the sandbox
// means for it.
// A stand-in for bwrap makes these run on any machine. The last test drives real commands through symcc's guard, the
// sandbox and the SDK's shell wrapper under a real bwrap, and is skipped, with a note, where bwrap can't run. Run with
// `npx -y bun test ./tests/` in src/hosts/vscode/.
import { test, expect } from 'bun:test'
import { execFile } from 'node:child_process'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { HostAgentStart } from '../../../engine/host'
import { S, workers } from '../../../engine/app/state'
import { PLAIN_MARKER } from '../../../engine/app/worktree'
import { shellQuote } from '../../../engine/core/text'
import { runCommand } from '../../node/host'
import { sdkAgents, withCursorPrompt } from '../agents'
import { PROTOCOL } from '../contract'
import { cursorGuard } from '../guard'
import { openCursorSession } from '../session'
import type { PanelStep } from '../protocol'
import { providerGuards, type ShellArgs, type ShellCore, type SdkToolGuard } from '../sdk'
import { bwrapArgs, sandboxedCommand, sandboxFor, type Sandbox, type SandboxOptions } from '../sandbox'
import { SDK_KEYS, closedText, noSandboxHere, noSandboxHereText, noSandboxText, noWorkerSandboxText, sandboxSetting, sandboxText, workerSandboxes } from '../sandboxes'
import { SLOW_MS, SLOW_TEST_MS, fakeSdk, until, type Turn } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

type Ran = { code: number | null; stdout: string; stderr: string }

/** Runs `file` with `args` in `cwd`: its exit code (null when it did not end by itself) and what it printed. */
const runFile = (file: string, args: string[], cwd?: string) =>
  new Promise<Ran>(done => execFile(file, args, { cwd, timeout: 60_000 }, (err, stdout, stderr) => done({ code: err ? (typeof err.code === 'number' ? err.code : null) : 0, stdout, stderr })))

const git = async (dir: string, ...args: string[]) => {
  const r = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], dir)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

const exists = (p: string) => lstat(p).then(() => true, () => false)

/** A scratch folder in folder `under` (a real path), removed after `fn`. */
async function withScratch(fn: (base: string) => Promise<void>, under = '/tmp') {
  const base = await realpath(await mkdtemp(join(under, 'symcc-sandbox-')))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

const BRANCH = 'symcc/power-falcon/T-1'

/** A stand-in for bwrap: it drops its options and runs the command after --, so a sandbox is made on any machine. */
const FAKE_BWRAP = '#!/bin/sh\nwhile [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n'

/** A project at <base>/project with a worker's worktree .symcc/worktrees/T-1 on BRANCH, a branch of another worker beside it, and the stand-in bwrap in <base>/bin. */
async function newProject(base: string) {
  const root = join(base, 'project')
  await mkdir(root)
  await git(root, 'init', '-q', '-b', 'main')
  await writeFile(join(root, 'README.md'), 'main\n')
  await writeFile(join(root, '.gitignore'), '.symcc/\n')
  await git(root, 'add', '-A')
  await git(root, 'commit', '--no-verify', '-qm', 'init')
  await git(root, 'worktree', 'add', '-q', '-b', BRANCH, '.symcc/worktrees/T-1')
  await git(root, 'branch', 'symcc/power-falcon/T-2')
  await mkdir(join(base, 'bin'))
  await writeFile(join(base, 'bin/bwrap'), FAKE_BWRAP)
  await chmod(join(base, 'bin/bwrap'), 0o755)
  return { root, worktree: join(root, '.symcc/worktrees/T-1'), bin: join(base, 'bin') }
}

/** A scratch git repo in folder `under`, with symcc's .symcc/ ignored, as the Cursor host's tests make one. */
async function scratchRepo(under: string): Promise<string> {
  const repo = await realpath(await mkdtemp(join(under, 'symcc-sandbox-host-')))
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'README.md'), 'main\n')
  await writeFile(join(repo, '.gitignore'), '.symcc/\n')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  return repo
}

const isWorkerAgent = (a: { tools: Record<string, unknown> }) => 'ask_owner' in a.tools
const isWorker = (t: Turn) => isWorkerAgent(t.agent)

/** The worker the engine records for a task of the project at `repo`, by its agent id. */
const workerIn = (repo: string) => [...workers.entries()].find(([, w]) => w.worktree.startsWith(`${repo}/`))

/** A stand-in for symcc's guard: it refuses a call that names "forbidden", and lets the rest run. */
const standIn: SdkToolGuard = async call => (JSON.stringify(call.toolArgs).includes('forbidden') ? { deny: 'Refused: that is forbidden here.' } : undefined)

/** A guard maker for sdkAgents that keeps each guard it makes in `made`, in the order of the agents. */
const keeping = (made: SdkToolGuard[]) => () => {
  const g: SdkToolGuard = async call => standIn(call)
  made.push(g)
  return g
}

const shellCall = (command: unknown, workingDirectory?: string) => ({ toolName: 'shell', toolArgs: { command, ...(workingDirectory ? { workingDirectory } : {}) } })

/** The verdict that runs `command` in sandbox `s`, started in `cwd`: its line, in the folder the line names. */
const lineOf = (s: Sandbox, command: string, cwd?: string) => {
  const c = sandboxedCommand(s, command, cwd)
  return { args: { command: c.line, workingDirectory: c.cwd } }
}

/** The sandbox the wrapper made for `folder` on `branch`, with the one /tmp it keeps in `tmps` (named apart from those in `not`). */
async function madeIn(tmps: string, folder: string, branch: string, o: SandboxOptions, not: readonly string[] = []): Promise<Sandbox> {
  const kept = (await readdir(tmps)).filter(d => d.startsWith('symcc-tmp-') && !not.includes(d))
  expect(kept.length).toBe(1)
  const s = await sandboxFor(folder, branch, { ...o, tmp: join(tmps, kept[0]!) })
  if ('why' in s) throw new Error(s.why)
  return s
}

const WORKER: HostAgentStart = { kind: 'worker', prompt: '# Task T-1: x', name: 'w', description: 'T-1' }

test("with the setting off nothing changes: a worker, a scout and a checker each get the very guard symcc made, so its verdicts and the commands that run are today's, and no prompt speaks of a sandbox", async () => {
  const made: SdkToolGuard[] = []
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'done' }))
  const agents = sdkAgents({ sdk, model: 'm', onEnd: () => undefined, onTool: async () => '', guard: keeping(made) })
  const starts: HostAgentStart[] = [{ ...WORKER, cwd: '/tmp' }, { kind: 'scout', prompt: 'look', name: 's', description: 'scout', cwd: '/tmp' }, { kind: 'checker', prompt: 'check', name: 'c', description: 'T-1', cwd: '/tmp' }]
  for (const a of starts) await agents.spawn(a)
  await until(() => sdk.agents.length === 3 && sdk.agents.every(a => a.turns.length === 1))
  expect(sdk.agents.map((a, i) => a.options.guard === made[i])).toEqual([true, true, true])
  expect(sdk.agents.map(a => a.turns[0]!.text)).toEqual(starts.map(a => withCursorPrompt(a)))
  // the command the SDK runs is the very one it was to run
  const asked: ShellArgs = { command: 'make test', workingDirectory: '/tmp/src' }
  const ran: ShellArgs[] = []
  const core: ShellCore = {
    async *execute(_ctx, args) {
      ran.push(args)
      yield { type: 'exit', code: 0 }
    },
    getCwd: () => '',
    getWorkspacePath: () => '',
  }
  const events: unknown[] = []
  for await (const e of providerGuards(sdk.agents[0]!.options.guard!).shellCoreWrapper(core).execute({}, asked)) events.push(e)
  expect([events, ran.length === 1 && ran[0] === asked]).toEqual([[{ type: 'exit', code: 0 }], true])
  await agents.stopAll()
})

test("a worker's command its guard lets run comes out as its sandbox's line, which starts it in the folder the call names, wherever that is, without the variables it is not to get; the sandbox is made once, at the first command, and what it needs is made again before each one; a command the guard refuses, and every file write, keep the guard's own verdict", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    const tmps = join(base, 'tmps')
    await mkdir(tmps)
    const machine = { os: 'linux', path: bin }
    const boxes = workerSandboxes({ machine, tmpRoot: tmps, unset: SDK_KEYS, worker: id => (id === 'w1' ? { worktree, branch: BRANCH } : undefined), repos: () => [root] })
    const g = boxes.guard(standIn, 'w1', worktree)
    const first = await g(shellCall('make test', 'src'))
    const s = await madeIn(tmps, worktree, BRANCH, { ...machine, repos: [root], unset: SDK_KEYS })
    expect(first).toEqual(lineOf(s, 'make test', join(worktree, 'src')))
    expect((first as { args: ShellArgs }).args).toEqual({ command: `${join(bin, 'bwrap')} ${bwrapArgs(s.places, join(worktree, 'src'), s).join(' ')} -- /bin/bash -c 'make test'`, workingDirectory: worktree })
    for (const key of ['GROK_BUILD_API_KEY', 'CURSOR_API_KEY', 'cursor_api_key']) expect((first as { args: ShellArgs }).args.command).toContain(` --unsetenv ${key} `)
    expect(await g(shellCall('ls'))).toEqual(lineOf(s, 'ls'))
    expect(await g(shellCall('ls', `${worktree}/a/../b`))).toEqual(lineOf(s, 'ls', `${worktree}/b`))
    // a folder outside the worker's own: the command starts there, and the line still runs from the worker's folder
    for (const [named, starts] of [['/usr/lib', '/usr/lib'], ['../../..', root], ['/tmp/build/', '/tmp/build']] as const) {
      const got = (await g(shellCall('ls', named))) as { args: ShellArgs }
      expect(got).toEqual(lineOf(s, 'ls', starts))
      expect([got.args.command.includes(` --chdir ${starts} -- `), got.args.workingDirectory]).toEqual([true, worktree])
    }
    expect(await g(shellCall('echo forbidden > x.txt'))).toEqual({ deny: 'Refused: that is forbidden here.' })
    expect(await g({ toolName: 'edit', toolArgs: { path: `${worktree}/forbidden.txt` } })).toEqual({ deny: 'Refused: that is forbidden here.' })
    expect(await g({ toolName: 'edit', toolArgs: { path: `${worktree}/hello.txt` } })).toBe(undefined)
    expect((await readdir(tmps)).length).toBe(1)
    // git packs its refs and so removes the branch's ref folder: the next command makes it again, or bwrap would not start
    await git(root, 'pack-refs', '--all')
    const refs = join(root, '.git/refs/heads/symcc/power-falcon')
    expect(await exists(refs)).toBe(false)
    expect(await g(shellCall('ls'))).toEqual(lineOf(s, 'ls'))
    expect(await exists(refs)).toBe(true)
    // a guard that changes the call: the changed command runs, in the changed folder, in the same sandbox of the agent
    const changing = boxes.guard(async () => ({ args: { command: 'npm test', workingDirectory: `${worktree}/pkg` } }), 'w1', worktree)
    expect(await changing(shellCall('npm t', worktree))).toEqual(lineOf(s, 'npm test', `${worktree}/pkg`))
    expect((await readdir(tmps)).length).toBe(1)
    // a call with no text to run can't be wrapped
    expect(await g(shellCall(['rm', 'x']))).toEqual({ deny: "Refused: symcc can't read this shell command, so it can't run it in your sandbox." })
    await boxes.close()
  })
}, 60_000)

test("with the setting on, only a worker's guard is wrapped: a scout and a checker keep the very guard symcc made, and the lead's commands run as they are", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    const made: SdkToolGuard[] = []
    const sdk = fakeSdk(async () => ({ status: 'finished', result: 'done' }))
    const boxes = workerSandboxes({ machine: { os: 'linux', path: bin }, tmpRoot: base, worker: () => ({ worktree, branch: BRANCH }), repos: () => [root] })
    const agents = sdkAgents({ sdk, model: 'm', onEnd: () => undefined, onTool: async () => '', sandbox: boxes, guard: keeping(made) })
    await agents.spawn({ ...WORKER, cwd: worktree })
    await agents.spawn({ kind: 'scout', prompt: 'look', name: 's', description: 'scout', cwd: worktree })
    await agents.spawn({ kind: 'checker', prompt: 'check', name: 'c', description: 'T-1', cwd: worktree })
    expect(sdk.agents.map((a, i) => a.options.guard === made[i])).toEqual([false, true, true])
    expect('args' in ((await sdk.agents[0]!.options.guard!(shellCall('ls'))) ?? {})).toBe(true)
    expect(await sdk.agents[1]!.options.guard!(shellCall('ls'))).toBe(undefined)
    await agents.stopAll()
  })
  await withScratch(async base => {
    const repo = await scratchRepo(base)
    const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
    sdk.guard = cursorGuard
    const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-sandbox-lead', sandbox: { tmpRoot: base } })
    try {
      await s.command('symcc-init')
      await s.message('hello')
      await until(() => sdk.agents.some(a => 'add' in a.tools), SLOW_MS, 'the lead')
      const lead = sdk.agents.find(a => 'add' in a.tools)!
      expect(await lead.options.guard!(shellCall(`echo hi > ${repo}/notes.txt`, repo))).toBe(undefined)
    } finally {
      await s.close()
    }
  })
}, SLOW_TEST_MS)

test("with the check before each call off (serve's --check-calls off), no agent gets symcc's guard, but a worker's shell commands still run in its sandbox: a command symcc would refuse comes out as the sandbox's line, and a file write goes as it is; with no sandbox the worker gets no guard at all", async () => {
  await withScratch(async base => {
    await mkdir(join(base, 'bin'))
    await writeFile(join(base, 'bin/bwrap'), FAKE_BWRAP)
    await chmod(join(base, 'bin/bwrap'), 0o755)
    for (const sandboxed of [true, false]) {
      const repo = await scratchRepo(base)
      const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
      sdk.guard = cursorGuard
      const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: `cursor-no-check-${sandboxed}`, checkCalls: false, ...(sandboxed ? { sandbox: { machine: { os: 'linux', path: join(base, 'bin') }, tmpRoot: base } } : {}) })
      try {
        await s.command('symcc-init')
        await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
        await until(() => !!workerIn(repo) && sdk.agents.some(isWorkerAgent), SLOW_MS, 'the worker')
        const worker = sdk.agents.find(isWorkerAgent)!
        await s.message('hello')
        await until(() => sdk.agents.some(a => 'add' in a.tools), SLOW_MS, 'the lead')
        expect(sdk.agents.find(a => 'add' in a.tools)!.options.guard).toBe(undefined)
        if (!sandboxed) {
          expect(worker.options.guard).toBe(undefined)
          continue
        }
        const guard = worker.options.guard!
        const into = await guard(shellCall(`echo true > ${repo}/README.md`, worker.options.cwd))
        expect(into && 'args' in into ? (into.args as ShellArgs).command.startsWith(`${join(base, 'bin/bwrap')} `) : into).toBe(true)
        expect(await guard({ toolName: 'edit', toolArgs: { path: `${repo}/README.md` } })).toBe(undefined)
      } finally {
        await s.close()
      }
    }
  })
}, SLOW_TEST_MS)

test("should the machine have no sandbox tool after all (serve looks before it opens a session, so this is a tool that went away since), the workers' commands run with the guard's own verdicts, as before, and the owner is told why once a session, whichever worker hits it first", async () => {
  await withScratch(async base => {
    const { worktree } = await newProject(base)
    const told: [string, string][] = []
    const boxes = workerSandboxes({ machine: { os: 'win32' }, tmpRoot: base, worker: () => ({ worktree, branch: BRANCH }), onNoSandbox: (id, why) => void told.push([id, why]) })
    for (const id of ['w1', 'w2']) {
      const g = boxes.guard(standIn, id, worktree)
      expect(await g(shellCall('ls'))).toBe(undefined)
      expect(await g(shellCall('make test', 'src'))).toBe(undefined)
      expect(await g(shellCall('echo forbidden'))).toEqual({ deny: 'Refused: that is forbidden here.' })
    }
    expect(told).toEqual([['w1', 'Windows has no sandbox tool symcc can use']])
    // no /tmp is kept for a sandbox that could not be made
    expect((await readdir(base)).filter(d => d.startsWith('symcc-tmp-'))).toEqual([])
    await boxes.close()
  })
  expect(noSandboxText('Windows has no sandbox tool symcc can use')).toBe(
    "not sandboxed: Windows has no sandbox tool symcc can use. So on this machine the workers' shell commands run as before, without the sandbox; symcc's guard still checks each one.",
  )
}, 60_000)

test("in a session, a sandbox tool that went away is told of once, as a step of the worker on the board and as a line in the log, and the worker's commands get symcc's guard's own verdicts", async () => {
  await withScratch(async base => {
    const repo = await scratchRepo(base)
    const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
    sdk.guard = cursorGuard
    const steps: [string, PanelStep][] = []
    const logs: string[] = []
    const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-sandbox-machine', sandbox: { machine: { os: 'win32' }, tmpRoot: base }, onStep: (a, st) => void steps.push([a, st]), log: l => void logs.push(l) })
    try {
      await s.command('symcc-init')
      await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
      await until(() => !!workerIn(repo) && sdk.agents.some(isWorkerAgent), SLOW_MS, 'the worker')
      const worker = sdk.agents.find(isWorkerAgent)!
      const dir = worker.options.cwd
      for (const command of ['cat hello.txt', 'ls']) expect(await worker.options.guard!(shellCall(command, dir))).toBe(undefined)
      const refused = await worker.options.guard!(shellCall(`echo true > ${repo}/README.md`, dir))
      expect(refused && 'deny' in refused ? refused.deny : '').toContain('outside your own folder')
      const notes = steps.filter(([, st]) => st.kind === 'status' && st.text.startsWith('not sandboxed'))
      expect(notes.map(([a, st]) => [a, st.text])).toEqual([[workerIn(repo)![0], noSandboxText('Windows has no sandbox tool symcc can use')]])
      expect(logs.filter(l => l.startsWith('workers are not sandboxed'))).toEqual(['workers are not sandboxed on this machine: Windows has no sandbox tool symcc can use'])
      expect(worker.turns[0]!.text.endsWith(`\n\n${sandboxText('win32')}`)).toBe(true)
      // the Settings page and the Guide say so too
      await until(() => s.view().settings?.safety.sandbox === 'none', SLOW_MS, 'the Safety part to say there is no sandbox')
      expect(s.view().settings!.safety.sandboxWhy).toBe('Windows has no sandbox tool symcc can use')
    } finally {
      await s.close()
    }
  })
}, SLOW_TEST_MS)

test("where the worker's folder can't have a sandbox, it is a worktree of no repository of the board, a folder to write would open the project, or symcc has no record of the worker, its shell commands are refused with the reason, and its file writes keep the guard's verdict", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    await mkdir(join(base, 'loose'))
    const folders: Record<string, { worktree: string; branch: string }> = { main: { worktree: root, branch: BRANCH }, loose: { worktree: join(base, 'loose'), branch: BRANCH }, w1: { worktree, branch: BRANCH } }
    const o = { machine: { os: 'linux', path: bin }, tmpRoot: base, worker: (id: string) => folders[id], repos: () => [root] }
    const boxes = workerSandboxes(o)
    const stray = workerSandboxes({ ...o, repos: () => [join(base, 'loose')] })
    expect(await stray.guard(standIn, 'w1', worktree)(shellCall('ls'))).toEqual({ deny: noWorkerSandboxText(`${worktree}/.git leads to the git folder ${join(root, '.git')}, which is not one of the board's (none found)`) })
    await stray.close()
    expect(await boxes.guard(standIn, 'main', root)(shellCall('ls'))).toEqual({ deny: noWorkerSandboxText(`${root} is a main checkout (its .git is a folder), not a worker's worktree`) })
    expect(await boxes.guard(standIn, 'loose', join(base, 'loose'))(shellCall('ls'))).toEqual({ deny: noWorkerSandboxText(`${join(base, 'loose')} is not a git worktree: it has no .git`) })
    const gone = boxes.guard(standIn, 'gone', base)
    expect(await gone(shellCall('ls'))).toEqual({ deny: noWorkerSandboxText('it has no record of your folder') })
    expect(await gone({ toolName: 'edit', toolArgs: { path: `${base}/a.txt` } })).toBe(undefined)
    const opening = workerSandboxes({ ...o, write: [root] })
    expect(await opening.guard(standIn, 'w1', worktree)(shellCall('ls'))).toEqual({ deny: noWorkerSandboxText(`${root} is to be writable, but it holds the worker's folder, or lies in or holds the project's checkout or git folder`) })
    // a /tmp made for a sandbox that could not be made is removed at once
    expect((await readdir(base)).filter(d => d.startsWith('symcc-tmp-'))).toEqual([])
    await boxes.close()
    await opening.close()
  })
  expect(noWorkerSandboxText('it has no record of your folder')).toBe(
    "Refused: symcc runs your shell commands in a sandbox, and can't make one for you: it has no record of your folder. So no shell command of yours can run; say so to the owner in your report.",
  )
}, 60_000)

test('a worker in a plain folder symcc made (a task with no project) gets the sandbox of that folder', async () => {
  await withScratch(async base => {
    const { bin } = await newProject(base)
    const plain = join(base, 'board/.symcc/worktrees/T-3')
    await mkdir(plain, { recursive: true })
    await writeFile(join(plain, PLAIN_MARKER), 'made by symcc\n')
    const machine = { os: 'linux', path: bin }
    const boxes = workerSandboxes({ machine, tmpRoot: base, worker: () => ({ worktree: plain, branch: 'symcc/power-falcon/T-3' }) })
    const got = await boxes.guard(standIn, 'p', plain)(shellCall('ls'))
    const s = await madeIn(base, plain, 'symcc/power-falcon/T-3', machine)
    expect(s.places).toEqual({ worktree: plain, plain: true })
    expect(got).toEqual(lineOf(s, 'ls'))
    await boxes.close()
  })
}, 60_000)

test("the repositories a worker's folder may be a worktree of are the engine's own: the board's folder, and the projects in its table; a worktree of a repository the board does not know gets no sandbox", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    const o = { machine: { os: 'linux', path: bin }, tmpRoot: base, worker: () => ({ worktree, branch: BRANCH }) }
    /** What the worker's first command gets from sandboxes made now, with the engine's repositories as they are. */
    const first = async () => {
      const boxes = workerSandboxes(o)
      const v = await boxes.guard(standIn, 'w1', worktree)(shellCall('ls'))
      await boxes.close()
      return v && 'deny' in v ? v.deny : 'a sandbox'
    }
    const unknown = (known: string) => noWorkerSandboxText(`${worktree}/.git leads to the git folder ${join(root, '.git')}, which is not one of the board's (${known})`)
    const was = { root: S.root, projects: S.projects }
    try {
      // the board lies in the project itself
      S.root = root
      S.projects = {}
      expect(await first()).toBe('a sandbox')
      // a workspace board, whose folder is no repository, with the project in its table
      S.root = base
      S.projects = { app: root }
      expect(await first()).toBe('a sandbox')
      // a board that does not know the project: with no repository at all, and with another one
      S.projects = {}
      expect(await first()).toBe(unknown('none found'))
      const other = await scratchRepo(base)
      S.projects = { other }
      expect(await first()).toBe(unknown(join(other, '.git')))
    } finally {
      S.root = was.root
      S.projects = was.projects
    }
  })
}, 60_000)

test("each worker's own /tmp is a folder of its user's only, kept from one command to the next and removed when the worker's turn ends; the others' stay until theirs end, or the agents are let go; a command after that is refused", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    const repos = () => [root]
    const tmps = join(base, 'tmps')
    await mkdir(tmps)
    // each worker's turn goes on until it is told to end
    const sdk = fakeSdk(async t => {
      await t.nextSteer()
      return { status: 'finished', result: 'done' }
    })
    const boxes = workerSandboxes({ machine: { os: 'linux', path: bin }, tmpRoot: tmps, worker: () => ({ worktree, branch: BRANCH }), repos })
    const ended: string[] = []
    const agents = sdkAgents({ sdk, model: 'm', onEnd: id => void ended.push(id), onTool: async () => '', sandbox: boxes, guard: () => standIn })
    const first = (await agents.spawn({ ...WORKER, cwd: worktree })).agentId!
    await agents.spawn({ ...WORKER, name: 'w2', description: 'T-2', cwd: worktree })
    await until(() => sdk.agents.length === 2 && sdk.agents.every(a => a.turns.length === 1))
    const tmpOf = (verdict: unknown) => / --bind (\S+) \/tmp /.exec((verdict as { args: ShellArgs }).args.command)![1]!
    const [one, two] = [tmpOf(await sdk.agents[0]!.options.guard!(shellCall('ls'))), tmpOf(await sdk.agents[1]!.options.guard!(shellCall('ls')))]
    expect((await readdir(tmps)).sort()).toEqual([basename(one), basename(two)].sort())
    expect(await Promise.all([one, two].map(async d => ((await stat(d)).mode & 0o777).toString(8)))).toEqual(['700', '700'])
    // the same /tmp at the next command
    expect(tmpOf(await sdk.agents[0]!.options.guard!(shellCall('ls')))).toBe(one)
    // the first worker's turn ends: its /tmp goes, the other's stays
    await agents.send(first, 'end now')
    await until(() => ended.includes(first))
    await until(async () => !(await exists(one)), SLOW_MS, "the ended worker's /tmp to go")
    expect(await readdir(tmps)).toEqual([basename(two)])
    // a command of the ended agent after that (a later turn of its) gets a sandbox with a new /tmp
    const again = tmpOf(await sdk.agents[0]!.options.guard!(shellCall('ls')))
    expect([again === one, (await readdir(tmps)).sort()]).toEqual([false, [basename(again), basename(two)].sort()])
    await agents.stopAll()
    expect(await readdir(tmps)).toEqual([])
    expect(await sdk.agents[0]!.options.guard!(shellCall('ls'))).toEqual({ deny: closedText })
    // a sandbox still being made when symcc lets go of it keeps no /tmp either (bwrap's start-up test is slow here):
    // when the session ends, and when the worker's turn does
    const slow = join(base, 'slow')
    await mkdir(slow)
    await writeFile(join(slow, 'bwrap'), `#!/bin/sh\nsleep 0.5\n${FAKE_BWRAP.slice(10)}`)
    await chmod(join(slow, 'bwrap'), 0o755)
    for (const letGo of ['close', 'release'] as const) {
      const late = workerSandboxes({ machine: { os: 'linux', path: slow }, tmpRoot: tmps, worker: () => ({ worktree, branch: BRANCH }), repos })
      const asked = late.guard(standIn, 'w9', worktree)(shellCall('ls'))
      await until(async () => (await readdir(tmps)).length === 1, SLOW_MS, 'its /tmp to be made')
      await (letGo === 'close' ? late.close() : late.release('w9'))
      expect([letGo, await asked]).toEqual([letGo, { deny: closedText }])
      expect(await readdir(tmps)).toEqual([])
      await late.close()
    }
    // the end of a turn does not wait for its /tmp to go, so the end of the session does: nothing is left half removed
    const last = workerSandboxes({ machine: { os: 'linux', path: bin }, tmpRoot: tmps, worker: () => ({ worktree, branch: BRANCH }), repos })
    const full = tmpOf(await last.guard(standIn, 'w5', worktree)(shellCall('ls')))
    await Promise.all(Array.from({ length: 300 }, (_, i) => writeFile(join(full, `f${i}`), 'x')))
    void last.release('w5')
    await last.close()
    expect(await readdir(tmps)).toEqual([])
  })
  expect(closedText).toBe('Refused: your sandbox is closed (your turn ended, or symcc is stopping), so no shell command runs now.')
}, SLOW_TEST_MS)

test("with the setting on, a worker's first prompt ends with what the sandbox means for it, an errand's with the folders outside the project it may write, which its sandbox opens; a scout's prompt says nothing of it", async () => {
  await withScratch(async base => {
    const { root, worktree, bin } = await newProject(base)
    const out = join(base, 'out')
    await mkdir(out)
    const machine = { os: 'linux', path: bin }
    const sdk = fakeSdk(async () => ({ status: 'finished', result: 'done' }))
    const boxes = workerSandboxes({ machine, tmpRoot: base, worker: () => ({ worktree, branch: BRANCH }), repos: () => [root] })
    const agents = sdkAgents({ sdk, model: 'm', onEnd: () => undefined, onTool: async () => '', sandbox: boxes, guard: () => standIn })
    const starts: HostAgentStart[] = [
      { ...WORKER, cwd: worktree, files: ['hello.txt'] },
      { ...WORKER, name: 'e', description: 'T-2', cwd: worktree, files: [out] },
      { kind: 'scout', prompt: 'look', name: 's', description: 'scout', cwd: worktree },
    ]
    for (const a of starts) await agents.spawn(a)
    await until(() => sdk.agents.length === 3 && sdk.agents.every(a => a.turns.length === 1))
    expect(sdk.agents.map(a => a.turns[0]!.text)).toEqual([
      `${withCursorPrompt(starts[0]!)}\n\n${sandboxText('linux')}`,
      `${withCursorPrompt(starts[1]!)}\n\n${sandboxText('linux', [out])}`,
      withCursorPrompt(starts[2]!),
    ])
    const errand = (await sdk.agents[1]!.options.guard!(shellCall('ls'))) as { args: { command: string } }
    expect(errand.args.command).toContain(` --bind ${shellQuote(out)} ${shellQuote(out)} `)
    await agents.stopAll()
  })
  // under bwrap: a /tmp of its own, and nothing left running after a command
  expect(sandboxText('linux')).toBe(
    "Your shell commands run in a sandbox: they can write only in your folder and in /tmp, and the rest of the disk is read-only to them. That /tmp is your own: it starts empty, and what other programs keep in the machine's /tmp is not in it. Each command starts fresh, in your folder unless the call names another one, so a cd, a variable and a program left running in the background are gone in the next command: chain the steps that belong together with && in one command. If a tool must write somewhere else, don't work around it: say so to the owner.",
  )
  expect(sandboxText('linux', ['/home/u/out', '/srv/data'])).toContain(' they can write only in your folder, in /tmp and in /home/u/out, /srv/data, and the rest of the disk is read-only to them. That /tmp is your own')
  // on macOS: the machine's /tmp, closed, and $TMPDIR to write in
  expect(sandboxText('darwin', ['/Users/u/Desktop/out'])).toBe(
    "Your shell commands run in a sandbox: they can write only in your folder, in the temp folder $TMPDIR (not in /tmp) and in /Users/u/Desktop/out, and the rest of the disk is read-only to them. Each command starts fresh, in your folder unless the call names another one, so a cd or a variable is gone in the next command: chain the steps that belong together with && in one command. If a tool must write somewhere else, don't work around it: say so to the owner.",
  )
}, 60_000)

/** A stand-in for bwrap that fails the way bwrap does where AppArmor keeps it from setting up. */
const BLOCKED_BWRAP = '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n'
const BLOCKED = 'bwrap could not start a sandbox here (exit 1: bwrap: setting up uid map: Permission denied). On Ubuntu 24.04 and later this is most likely AppArmor, which keeps bwrap from setting up its sandbox: give bwrap an AppArmor profile, or run sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0.'

test("whether this machine can sandbox the workers is asked before a session opens: nothing where its tool starts, else why not (no tool, or one that can't start), which the owner is told with what it means", async () => {
  await withScratch(async base => {
    const { bin } = await newProject(base)
    await mkdir(join(base, 'blocked'))
    await writeFile(join(base, 'blocked/bwrap'), BLOCKED_BWRAP)
    await chmod(join(base, 'blocked/bwrap'), 0o755)
    expect(await noSandboxHere({ os: 'linux', path: bin })).toBe(undefined)
    expect(await noSandboxHere({ os: 'linux', path: join(base, 'blocked') })).toBe(BLOCKED)
    expect(await noSandboxHere({ os: 'linux', path: join(base, 'no-such-folder') })).toBe('bwrap (bubblewrap) is not installed; install the bubblewrap package to sandbox workers')
    expect(await noSandboxHere({ os: 'win32' })).toBe('Windows has no sandbox tool symcc can use')
  })
  expect(noSandboxHereText('Windows has no sandbox tool symcc can use')).toBe(
    "symcc.safety.sandbox is on, but this machine can't sandbox the workers: Windows has no sandbox tool symcc can use. Their shell commands run as before, without the sandbox; symcc's guard still checks each one.",
  )
}, 60_000)

test("serve's ready line says what became of --sandbox on, and a notice tells the owner when the workers' commands run without the sandbox: with GitHub Copilot's agents, and on a machine whose tool can't start; with the setting off, the ready line has no sandbox field", async () => {
  await withScratch(async base => {
    const repo = await scratchRepo(base)
    const version = (JSON.parse(await readFile(`${PLUGIN_ROOT}/.claude-plugin/plugin.json`, 'utf8')) as { version: string }).version
    type Line = { event?: string; action?: { do?: string } }
    /** serve started with `args` (bwrap looked for in `path` first): its ready line and the notices it sent. stdin is empty, so it ends right after it is ready. */
    const serve = async (args: string[], path?: string) => {
      const r = await runCommand([process.execPath, `${PLUGIN_ROOT}/src/hosts/vscode/main.ts`, '--root', repo, ...args], { cwd: repo, timeoutMs: 30_000, ...(path ? { env: { PATH: `${path}:${process.env.PATH ?? ''}` } } : {}) })
      const lines = r.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l) as Line)
      return { ready: lines[0], notices: lines.filter(l => l.event === 'editor' && l.action?.do === 'notify').map(l => l.action) }
    }
    const ready = { event: 'ready', version, protocol: PROTOCOL, safety: { toolList: true, checkCalls: true, undoCheck: true }, models: true, notes: true }
    expect(await serve([])).toEqual({ ready, notices: [] })
    expect(await serve(['--sandbox', 'off'])).toEqual({ ready, notices: [] })
    expect(await serve(['--agents', 'copilot', '--sandbox', 'on'])).toEqual({
      ready: { ...ready, sandbox: false },
      notices: [{ do: 'notify', level: 'warning', text: "symcc.safety.sandbox is on, but symcc's sandbox is for Cursor's agents only: Copilot's workers run their shell commands without it." }],
    })
    // Linux looks for bwrap on the PATH: a stand-in that works, then one that fails as under AppArmor
    if (process.platform !== 'linux') return
    for (const [dir, script] of [['works', FAKE_BWRAP], ['blocked', BLOCKED_BWRAP]] as const) {
      await mkdir(join(base, dir))
      await writeFile(join(base, dir, 'bwrap'), script)
      await chmod(join(base, dir, 'bwrap'), 0o755)
    }
    expect(await serve(['--sandbox', 'on'], join(base, 'works'))).toEqual({ ready: { ...ready, sandbox: true }, notices: [] })
    expect(await serve(['--sandbox', 'on'], join(base, 'blocked'))).toEqual({ ready: { ...ready, sandbox: false }, notices: [{ do: 'notify', level: 'warning', text: noSandboxHereText(BLOCKED) }] })
  })
}, 120_000)

test("serve's command line: --sandbox on turns the sandbox on, off or nothing leaves it off, and any other word is refused; --sandbox-writable lists folders joined as in PATH, a leading ~ being the home folder", () => {
  expect([sandboxSetting(undefined, '/a', '/h'), sandboxSetting('off', '/a', '/h')]).toEqual([undefined, undefined])
  expect(sandboxSetting('on', undefined, '/h')).toEqual({ write: [] })
  expect(sandboxSetting('on', ' ~/.npm : /opt/cache::~:~other/x ', '/home/u')).toEqual({ write: ['/home/u/.npm', '/opt/cache', '/home/u', '~other/x'] })
  let said = ''
  try {
    sandboxSetting('yes', undefined, '/h')
  } catch (err) {
    said = (err as Error).message
  }
  expect(said).toBe('--sandbox is on or off, not yes')
})

// The real run under bwrap.

/** A real folder outside /tmp for the live run: /var/tmp, else (where that leads to /tmp, as on some machines) the home folder. */
async function outsideTmp(): Promise<string> {
  for (const d of ['/var/tmp', homedir()]) {
    const at = await realpath(d).catch(() => undefined)
    if (at && at !== '/tmp' && !at.startsWith('/tmp/')) return at
  }
  return '/tmp'
}

const UNDER = await outsideTmp()

/** Why the real bwrap run can't be made here, from the start-up test on a scratch project; nothing when it can. */
async function noBwrapHere(): Promise<string | undefined> {
  if (process.platform !== 'linux') return `this is ${process.platform}, not Linux`
  let why: string | undefined
  await withScratch(async base => {
    const p = await newProject(base)
    const s = await sandboxFor(p.worktree, BRANCH, { repos: [p.root] })
    if ('why' in s) why = s.why
  }, UNDER)
  return why
}

const NO_BWRAP = await noBwrapHere()
if (NO_BWRAP) console.log(`sandboxes.spec.ts: the real bwrap run is skipped: ${NO_BWRAP}`)
const live = test.skipIf(!!NO_BWRAP)

/** The Cursor SDK's inner shell, as a stand-in: it runs each command with the user's shell (zsh where there is one, as here) in the folder the call names. */
const userShell = async (): Promise<string> => ((await exists('/bin/zsh')) ? '/bin/zsh' : '/bin/sh')

/** Runs `command` in `workingDirectory` the way the Cursor SDK runs an agent's shell call: through providerGuards' wrapper of its shell, with the agent's guard `guard`. */
async function runAsSdk(guard: SdkToolGuard, command: string, workingDirectory: string): Promise<Ran> {
  const shell = await userShell()
  const core: ShellCore = {
    async *execute(_ctx, args) {
      const r = await runFile(shell, ['-c', args.command], args.workingDirectory)
      if (r.stdout) yield { type: 'stdout', data: r.stdout }
      if (r.stderr) yield { type: 'stderr', data: r.stderr }
      yield { type: 'exit', code: r.code }
    },
    getCwd: () => '',
    getWorkspacePath: () => '',
  }
  const out: Ran = { code: null, stdout: '', stderr: '' }
  for await (const e of providerGuards(guard).shellCoreWrapper(core).execute({}, { command, workingDirectory })) {
    if (e.type === 'stdout') out.stdout += String(e.data)
    else if (e.type === 'stderr') out.stderr += String(e.data)
    else if (e.type === 'exit') out.code = typeof e.code === 'number' ? e.code : null
  }
  return out
}

live("a worker's real commands through symcc's guard, its sandbox and the SDK's shell wrapper, under a real bwrap: a write in its folder works, a write into the owner's copy that the guard can't read is refused, a command told to start in another folder starts there and can't write there, a commit lands on its branch, its /tmp carries over from one command to the next, a hidden folder shows empty, the service's key is not in its environment, and its /tmp is gone at the end", async () => {
  process.env.SYMCC_TEST_SERVICE_KEY = 'a key'
  try {
    await withScratch(async base => {
      const repo = await scratchRepo(base)
      // the worker's plain git commit takes its name from the project's own config
      await git(repo, 'config', 'user.name', 't')
      await git(repo, 'config', 'user.email', 't@t')
      const login = join(base, 'login')
      await mkdir(login)
      await writeFile(join(login, 'auth.json'), '{"token":"t"}\n')
      const tmps = join(base, 'tmps')
      await mkdir(tmps)
      const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
      sdk.guard = cursorGuard
      const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-sandbox-live', sandbox: { hide: [login], unset: ['SYMCC_TEST_SERVICE_KEY'], tmpRoot: tmps } })
      try {
        await s.command('symcc-init')
        await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
        await until(() => !!workerIn(repo) && sdk.agents.some(isWorkerAgent), SLOW_MS, 'the worker')
        const guard = sdk.agents.find(isWorkerAgent)!.options.guard!
        const w = workerIn(repo)![1]
        const run = (command: string) => runAsSdk(guard, command, w.worktree)
        expect(await run('echo hello > hello.txt && cat hello.txt && pwd')).toEqual({ code: 0, stdout: `hello\n${await realpath(w.worktree)}\n`, stderr: '' })
        const into = join(repo, 'b.txt')
        const out = await run(`echo x > "$(echo ${Buffer.from(into).toString('base64')} | base64 -d)"`)
        expect([out.code === 0, /read-only file system/i.test(out.stderr)]).toEqual([false, true])
        // the guard lets a command run in a folder that is none of symcc's; the sandbox starts it there, read-only
        const usr = await runAsSdk(guard, 'pwd && echo x > symcc-test.txt', '/usr')
        expect([usr.code === 0, usr.stdout, /read-only file system/i.test(usr.stderr)]).toEqual([false, '/usr\n', true])
        const c = await run('git add hello.txt && git commit -qm hello && git rev-parse HEAD')
        expect(c.code).toBe(0)
        expect(await git(repo, 'rev-parse', w.branch)).toBe(c.stdout.trim())
        expect((await run('echo kept > /tmp/note.txt')).code).toBe(0)
        expect(await run('cat /tmp/note.txt')).toEqual({ code: 0, stdout: 'kept\n', stderr: '' })
        expect(await run(`ls -A ${shellQuote(login)}`)).toEqual({ code: 0, stdout: '', stderr: '' })
        expect(await run('echo "${SYMCC_TEST_SERVICE_KEY-none}"')).toEqual({ code: 0, stdout: 'none\n', stderr: '' })
        expect((await readdir(tmps)).length).toBe(1)
      } finally {
        await s.close()
      }
      expect(await readdir(tmps)).toEqual([])
      expect([await exists(join(repo, 'b.txt')), await readFile(join(repo, 'README.md'), 'utf8'), await readFile(join(login, 'auth.json'), 'utf8')]).toEqual([false, 'main\n', '{"token":"t"}\n'])
    }, UNDER)
  } finally {
    delete process.env.SYMCC_TEST_SERVICE_KEY
  }
}, SLOW_TEST_MS)
