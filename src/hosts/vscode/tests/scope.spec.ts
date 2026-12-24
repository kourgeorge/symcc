// The Cursor host's hand-back scope check (../scope.ts) against real git: which files a worker's folder counts as
// changed (in its commits, not committed yet, new), which of them are outside its task (the merge's own rule:
// the task's files, plus .scratch/ where the project keeps nothing there in git), and what the worker is told.
// Each test opens a Cursor session on a scratch repo in /tmp, makes a real worktree on a task branch with
// prepareWorktree (as a try does), and plays the worker by writing and committing files there.
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { nodeClock, runCommand } from '../../node/host'
import type { Host } from '../../../engine/engine'
import { openCursorSession, type CursorSession } from '../session'
import { changedInFolder, handBackNote, outsideTaskText } from '../scope'
import { prepareWorktree } from '../../../engine/app/worktree'
import { load, locked, saveBoard } from '../../../engine/app/store'
import { workers } from '../../../engine/app/state'
import { find, intoOf } from '../../../engine/board'
import { fakeSdk, until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

const git = async (repo: string, ...args: string[]) => {
  const r = await runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

const commitAll = async (dir: string, msg: string) => {
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '--no-verify', '-qm', msg)
}

/** A scratch git repo on branch `branch` holding check.sh and src/a.ts; `extra` files are committed too. */
async function scratchRepo(prefix: string, branch = 'main', extra: Record<string, string> = {}): Promise<string> {
  const repo = await realpath(await mkdtemp(`/tmp/symcc-scope-${prefix}-`))
  await git(repo, 'init', '-q', '-b', branch)
  await mkdir(`${repo}/src`, { recursive: true })
  await writeFile(`${repo}/check.sh`, 'true\n')
  await writeFile(`${repo}/src/a.ts`, 'export const a = 1\n')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  for (const [f, text] of Object.entries(extra)) {
    await mkdir(dirname(`${repo}/${f}`), { recursive: true })
    await writeFile(`${repo}/${f}`, text)
  }
  await commitAll(repo, 'init')
  return repo
}

type Board = { s: CursorSession; repo: string; held: (() => void)[] }

/**
 * T-1941: Node's timers, but the repeating ones of 30 s or more (the lead beat, the 2-minute watchdog, the scouts'
 * status, the redraw) are held in `held` and never run by themselves. These tests' workers are only recorded: their
 * task stays "todo" and no agent runs. The lead beat (lead.ts, "the task was changed on the board") stops a worker
 * whose task is not "doing", and the watchdog's check drops one whose agent the host does not list. On a loaded
 * machine a test ran past the first beat, its worker was gone, and handBackNote gave no note.
 */
function heldClock(): { clock: Host['clock']; held: (() => void)[] } {
  const held: (() => void)[] = []
  const clock: Host['clock'] = {
    ...nodeClock,
    every(ms, fn) {
      if (ms < 30_000) return nodeClock.every(ms, fn)
      held.push(fn)
      return { cancel: () => void (held.includes(fn) && held.splice(held.indexOf(fn), 1)) }
    },
  }
  return { clock, held }
}

/** A paused Cursor session on a fresh scratch repo; `fn` runs with it, and everything is closed and removed after. */
async function withBoard(name: string, fn: (b: Board) => Promise<void>, extra: Record<string, string> = {}, more: string[] = []) {
  const repo = await scratchRepo(name, 'main', extra)
  const { clock, held } = heldClock()
  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: `cursor-scope-${name}`, clock })
  try {
    await s.command('symcc-init')
    await s.mode('paused')
    await fn({ s, repo, held })
  } finally {
    workers.clear()
    await s.close()
    for (const d of [repo, ...more]) await rm(d, { recursive: true, force: true })
  }
}

/** Adds a task with `files` (and `more` fields), makes its worktree as a try does, and records a worker on it. */
async function startTask(b: Board, files: string[], more: Record<string, unknown> = {}): Promise<{ id: string; dir: string; agent: string }> {
  const added = await b.s.tool('add', { title: 'Scope test', details: 'Change things', files, why: 'a test', origin_by: 'owner', request: 'test', ...more })
  const id = /added (T-\d+)/.exec(added)?.[1]
  if (!id) throw new Error(`no task added: ${added}`)
  const t = find(await load(b.s.host), id)!
  const { dir, branch } = await prepareWorktree(b.s.host, t, intoOf(t))
  const agent = `agent-${id}`
  workers.set(agent, { task: id, worktree: dir, branch, since: 0 })
  return { id, dir, agent }
}

/** The files the note to the worker names (the list after "while any of them is left: "); [] when there is no note. */
const named = (note: string | undefined): string[] => {
  if (note === undefined) return []
  const m = /while any of them is left: (.*?)\. This task may change only/.exec(note)
  if (!m) throw new Error(`no file list in: ${note.slice(0, 200)}`)
  return m[1]!.split(', ')
}

test('a file outside the task changed in a commit is named; the task\'s own file in the same commit is not', async () => {
  await withBoard('commit', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/hello.txt`, 'hi\n')
    await writeFile(`${w.dir}/src/a.ts`, 'export const a = 2\n')
    await commitAll(w.dir, 'work')
    expect(named(await handBackNote(b.s.host, w.agent))).toEqual(['src/a.ts'])
  })
}, 60_000)

test('a file the target branch changed after the worker left it is not blamed on the worker', async () => {
  await withBoard('moved-on', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${b.repo}/check.sh`, 'echo main moved on\n')
    await commitAll(b.repo, 'main moves on')
    await writeFile(`${w.dir}/hello.txt`, 'hi\n')
    await commitAll(w.dir, 'work')
    expect(await handBackNote(b.s.host, w.agent)).toBe(undefined)
  })
}, 60_000)

test('a tracked file changed but not committed is named, and so is a deleted one', async () => {
  await withBoard('dirty', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/check.sh`, 'echo changed\n')
    await rm(`${w.dir}/src/a.ts`)
    expect(named(await handBackNote(b.s.host, w.agent)).sort()).toEqual(['check.sh', 'src/a.ts'])
  })
}, 60_000)

test('a new untracked file is named, also one with a space in its name', async () => {
  await withBoard('untracked', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/try.sh`, 'echo try\n')
    await writeFile(`${w.dir}/my notes.md`, 'notes\n')
    expect(named(await handBackNote(b.s.host, w.agent)).sort()).toEqual(['my notes.md', 'try.sh'])
  })
}, 60_000)

test('a .scratch/ file is allowed where the project keeps nothing in .scratch/ (info/exclude leaves it out)', async () => {
  await withBoard('scratch-free', async b => {
    const w = await startTask(b, ['hello.txt'])
    const exclude = (await git(w.dir, 'rev-parse', '--git-path', 'info/exclude')).trim()
    expect(await readFile(resolve(w.dir, exclude), 'utf8')).toContain('/.scratch/')
    await mkdir(`${w.dir}/.scratch`, { recursive: true })
    await writeFile(`${w.dir}/.scratch/try.sh`, 'echo try\n')
    expect(await handBackNote(b.s.host, w.agent)).toBe(undefined)
  })
}, 60_000)

test('a .scratch/ file is named where the project tracks .scratch/ in git', async () => {
  await withBoard('scratch-tracked', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/.scratch/try.sh`, 'echo try\n')
    expect(named(await handBackNote(b.s.host, w.agent))).toEqual(['.scratch/try.sh'])
  }, { '.scratch/notes.md': 'kept in git\n' })
}, 60_000)

test('changes only inside the task\'s files (a file and a folder) give no note', async () => {
  await withBoard('inside', async b => {
    const w = await startTask(b, ['hello.txt', 'src/'])
    await writeFile(`${w.dir}/hello.txt`, 'hi\n')
    await writeFile(`${w.dir}/src/a.ts`, 'export const a = 2\n')
    await commitAll(w.dir, 'work')
    await mkdir(`${w.dir}/src/deep`, { recursive: true })
    await writeFile(`${w.dir}/src/deep/b.ts`, 'export const b = 1\n')
    expect(await handBackNote(b.s.host, w.agent)).toBe(undefined)
  })
}, 60_000)

test('an investigation, a task with no files, and an agent that is no worker get no note', async () => {
  await withBoard('no-note', async b => {
    const inv = await startTask(b, ['hello.txt'], { kind: 'investigation' })
    await writeFile(`${inv.dir}/check.sh`, 'echo changed\n')
    expect(await handBackNote(b.s.host, inv.agent)).toBe(undefined)
    const any = await startTask(b, [])
    await writeFile(`${any.dir}/check.sh`, 'echo changed\n')
    expect(await handBackNote(b.s.host, any.agent)).toBe(undefined)
    expect(await handBackNote(b.s.host, 'agent-nobody')).toBe(undefined)
  })
}, 60_000)

// T-1941: this test does more git work than the others (a second repo, commits in both), and on a loaded merge run
// each git process takes seconds to start: with 12 copies at once (load ~210 on 10 cores) every run timed out at 60 s
// while still in its serial git setup. So the client repo is made while the board opens, the two repos' commits run
// side by side, and the test gets more time (with more load it ran past the first lead beat: see heldClock).
test("a task in a project repo outside the board folder is checked against the project's own branch", async () => {
  const making = scratchRepo('client', 'dev')
  making.catch(() => undefined)
  try {
    await withBoard('project', async b => {
      const client = await making
      // T-1686: the project goes in under the board lock with the store's own save (temp file, then rename). A plain
      // writeFile empties board.json and then fills it, so the session's own board reads and saves (its timers run
      // meanwhile) could see a half-written board ("unreadable board.json") or save over the new project table.
      await locked(b.s.host, async () => {
        const board = await load(b.s.host)
        await saveBoard(b.s.host, { ...board, projects: { client: { path: client } } })
      })
      expect(JSON.parse(await readFile(`${b.repo}/.symcc/board.json`, 'utf8')).projects).toEqual({ client: { path: client } })
      // the add tool checks the project table this window read last
      await load(b.s.host)
      const w = await startTask(b, ['hello.txt'], { project: 'client' })
      const t = find(await load(b.s.host), w.id)!
      expect(intoOf(t)).toBe('dev')
      // the project's dev moves on (base is where it was); the board's own repo has no dev branch at all
      const [base] = await Promise.all([
        (async () => {
          const at = (await git(client, 'rev-parse', 'dev')).trim()
          await writeFile(`${client}/check.sh`, 'echo dev moved on\n')
          await commitAll(client, 'dev moves on')
          return at
        })(),
        (async () => {
          await writeFile(`${w.dir}/hello.txt`, 'hi\n')
          await writeFile(`${w.dir}/src/a.ts`, 'export const a = 2\n')
          await commitAll(w.dir, 'work')
        })(),
      ])
      expect(await changedInFolder(b.s.host, w.dir, 'dev')).toEqual({ base, files: ['hello.txt', 'src/a.ts'] })
      const note = await handBackNote(b.s.host, w.agent)
      expect(named(note)).toEqual(['src/a.ts'])
      expect(note).toContain(`git checkout ${base.slice(0, 12)} -- <file>`)
    })
  } finally {
    const client = await making.catch(() => '')
    if (client) await rm(client, { recursive: true, force: true })
  }
}, 180_000)

test('the timers withBoard holds are what drop a recorded worker: run, they take it away from handBackNote', async () => {
  await withBoard('held', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/check.sh`, 'echo changed\n')
    expect(named(await handBackNote(b.s.host, w.agent))).toEqual(['check.sh'])
    expect(b.held.length).toBeGreaterThan(0)
    // the lead beat stops the worker of a task that is not "doing" (the watchdog would drop it a check later too)
    await until(async () => {
      for (const f of [...b.held]) f()
      await new Promise(r => setTimeout(r, 500))
      return !workers.has(w.agent)
    }, 60_000, 'the watchdog to drop the recorded worker')
    expect(await handBackNote(b.s.host, w.agent)).toBe(undefined)
  })
}, 120_000)

test('with no target branch, only what is not committed yet counts, from HEAD', async () => {
  await withBoard('no-target', async b => {
    const w = await startTask(b, ['hello.txt'])
    await writeFile(`${w.dir}/committed.txt`, 'one\n')
    await commitAll(w.dir, 'work')
    await writeFile(`${w.dir}/new.txt`, 'two\n')
    expect(await changedInFolder(b.s.host, w.dir, 'no-such-branch')).toEqual({ base: 'HEAD', files: ['new.txt'] })
  })
}, 60_000)

test('a folder that is not a git checkout makes changedInFolder throw, naming the git command', async () => {
  const plain = await realpath(await mkdtemp('/tmp/symcc-scope-plain-'))
  await withBoard('plain', async b => {
    const err = await changedInFolder(b.s.host, plain, 'main').then(() => '', (e: Error) => e.message)
    expect(err).toMatch(/^git diff: /)
  }, {}, [plain])
}, 60_000)

test('the note names at most 10 files, then "and N more"', () => {
  const files = Array.from({ length: 12 }, (_, i) => `f${i + 1}.txt`)
  const note = outsideTaskText(files, ['hello.txt'], 'HEAD')
  expect(note).toContain(`left: ${files.slice(0, 10).join(', ')} and 2 more.`)
  expect(note).not.toContain('f11.txt')
})

test('the note with exactly 10 files names them all, with no "more"', () => {
  const files = Array.from({ length: 10 }, (_, i) => `f${i + 1}.txt`)
  const note = outsideTaskText(files, ['a.txt', 'b/'], 'HEAD')
  expect(named(note)).toEqual(files)
  expect(note).not.toContain('more.')
  expect(note).toContain('This task may change only a.txt, b/.')
})

test('the note\'s undo command uses HEAD, or the first 12 characters of the merge-base', () => {
  expect(outsideTaskText(['x'], ['y'], 'HEAD')).toContain('`git checkout HEAD -- <file>`')
  expect(outsideTaskText(['x'], ['y'], '0123456789abcdef0123')).toContain('`git checkout 0123456789ab -- <file>`')
})
