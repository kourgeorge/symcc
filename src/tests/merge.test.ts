import { expect } from 'claude-code/testing'
import type { SymccTask } from '../types'
import { checkAndMerge, alreadyMerged } from '../engine/app/review'
import { changedFiles, changesText, ownerEdits } from '../engine/app/changes'
import { isTaskCommit, createdWithLine } from '../engine/core/commits'
import { orgMemDetailsFile } from '../engine/core/org-mem'
import { hideSecrets, looksSecret } from '../engine/core/secrets'
import { orgMemText } from '../engine/app/org-mem'
import { notProseText, isCheckerAsk } from '../engine/core/checker'
import { makeAsk, asksAllow } from '../engine/core/questions'
import { liveIdle } from '../engine/core/live'
import { boardEvents, withTransitionTimeline } from '../engine/core/events'
import { allowFiles } from '../engine/core/task'
import { failNext } from '../engine/core/failure'
import { markFromBoard } from '../engine/core/timeline'
import { bannerCounts } from '../engine/core/banner'
import { YOUR_EDITS, isGitName } from '../engine/core/review'
import { inMergeLine, MERGE_LINE_POLL_MS, resetMergeLine } from '../engine/app/merge-line'
import { joinedText } from '../engine/core/board-parts'
import { mergeLineText, parseMergeLine, inLineNote, mergeLineStaleMs, type LineEntry, testMinutesOf, testTimeoutMs, lineEntryStale, readBoard, DEFAULT_TEST_MINUTES, failedTestNames, FAILED_TESTS_KEPT, FAILED_TEST_CHARS } from '../engine/board'
import { PREP_NOTE, STEP_NOTE, shownNote, type Board, type Notify, type BoardTask, workerGitWriteText, gitAskedText, gitUnreadableText, GIT_PENDING_TEXT, addTask, emptyBoard, patchTask, lockText, parseBoard, outOfScopeText, blockedText, mergeBlockers, find, spokenLine, statText, REPORT_MAX_CHARS, startRun, withEnd, fmtRun, backToTodo, finishedNote, leadText, resetDoing, commitMessage, finishLimitMs, mergeTestCount, TEST_TIMEOUT_MS, statusCell, WRAP_UP_TEXT, parseOvertimeAnswer, ANSWER_MAX_CHARS, kindOf, askMoreTask, rowExtra, keepNoteTask, noteFilesInUse, noteFile, untestedChange, isTestFile, isPlainRelPath, type WorkerQuestion, isAnswered, boardText, taskMatches, withAgentStart, workerIdOf, tryTokens, tryCost, onTask, namedReports, latestReportOf, ready, isKeepNoteTask, FILES_ALLOWED_TEXT, GIT_ALLOWED_TEXT } from '../engine/board'
import { usedRun, runBy } from './agent-fixture'
import { removeWorktree, cleanupMerged, deleteMergedBranch, copyReports } from '../engine/app/worktree'
import { addPassedTree, parsePassedTrees, passedTreesText, treePassed, PASSED_TREES_MAX } from '../engine/core/passed-trees'
import { S, leadQueue, urgentLines, askedWorkers, workers, sayQueue, meanwhile, scoutRuns, haltedAnywhere } from '../engine/app/state'
import { askCall, checkEdit, inOwnFolder } from '../engine/app/ask'
import { tellLead, noteForLead, meanwhileText, takeBoardUpdate, START_LINE_END } from '../engine/app/tell'
import { saidNeedsYou, playable, playsFor, sayNext, sayDone, sayNeedsYou, boardNotice, NOTICE_FILE, WIN_TEXT_VAR } from '../engine/app/voice'
import { check } from '../engine/app/watch'
import { workflowOf, goneBranchQuestion, goneBranchOptions } from '../engine/board'
import { testsLine, testsOf, withRunTests, testParts } from '../engine/core/run-tests'
import { testPlan, hasTestSets } from '../engine/core/test-sets'
import { checkerTestsText } from '../engine/core/checker'
import { workerTestText } from '../engine/app/prompt-values'
import { runLines } from '../engine/core/task-sections'
import { taskText } from '../engine/app/tools'
import { workerFinished, pump, startWorker, lateHandBack, WORKER_PROMPT, unclaimed, SYMCC_STOPPED_NOTE } from '../engine/app/workers'
import { type TurnEnd, notThisTry } from '../engine/app/limits'
import { workerQuestionText } from '../engine/app/finish'
import { stopOrphans, formerWorker, ownerTimeState, sameTryTime, stuckTry } from '../engine/app/cleanup'
import { goOnRun, selfRestart, endRun, runMs, freshTry, withoutOpenRun, agentRows } from '../engine/core/runs'
import { statsData } from '../engine/core/stats'
import { setSymcc, setBoardMode, stopForQuit } from '../engine/app/board-mode'
import { taskStage, stageText } from '../engine/core/details'
import { taskPhase, taskAsks, FINISH_STALE_MS, needsYou, answeredLeadLine, approveRunning, panelSections, statusBadge, statusCounts, STEP_ICON, STEP_WORD } from '../engine/board'
import { keysFor } from './task-keys'
import { ranOutOfTime } from'../engine/core/test-timeout'
import { claimLead } from '../engine/app/lead'
import { finishing as finishingSet } from '../engine/app/state'
import { CLAUDE_WORDS } from '../hosts/claude/host'
import { SYMCC_WORDS, setupError } from '../engine/host'
import { change, load, saveBoard, takeLock, dropLock } from '../engine/app/store'
import { TOOLS, runTool, allowAskedFiles, refuseAskedFiles } from '../engine/app/tools'
import { ownerSettings } from '../engine/app/settings-save'
import { leadGuide } from '../engine/app/manual'
import { archiveOld } from '../engine/app/archive'
import { TEST_RERUN_GONE_NOTE, oldTimelineFacts, upgradeArchiveTask } from '../engine/core/old-data'
import { readOld, stillOld } from './old-data-fixture'
import { pause } from './fakes'
import { debriefs, resetDebriefs } from '../engine/app/debrief'
import { runCommand, agentFinished } from '../engine/app/symcc'
import { answerTask } from '../engine/app/answer'
import { register } from '../../hooks/register'
// test() from ./reset starts each test with the plugin's memory empty, whatever ran before it (T-291)
import { test } from './reset'
import { fakeDisk } from './fake-disk'
import { fakeHost, memoryFs } from './fake-host'
import { drainStarts, queuedStarts, QUEUED_NOTE } from '../engine/app/starts'
import { withStarts } from './starts'
import { hist } from './timeline-fixture'
import { withWorkflow, READER, FINISHER, SHIPPER } from './fake-workflow'

/** Whether `call` is `mv -f <file>.<session>.<n>.tmp <file>`: a save of `file` through its own temp file. */
const tmpMove = (call: string, file: string) => {
  const [mv, f, from, to] = call.split(' ')
  return mv === 'mv' && f === '-f' && to === file && !!from && from.startsWith(`${file}.`) && from.endsWith('.tmp') && from !== `${file}.tmp`
}

// The test runtime can't run a real process or touch real files: it has no node: imports, no Bun or
// process globals, and nothing below the plugin answers a Host's fs or run. So these tests run the real merge,
// approve and board code on the shared fake Host (src/tests/fake-host.ts), with a scripted fake git and in-memory
// files (see world()).

const ROOT = '/repo'
const WT = `${ROOT}/.symcc/worktrees/T-1`
const LEAD = `${ROOT}/.symcc/lead.json`
const BOARD = `${ROOT}/.symcc/board.json`
const LOCK = `${ROOT}/.symcc/board.lock`
const T0 = 1_800_000_000_000
const ISO = '2026-11-13T00:00:00.000Z'
// commit ids for the fake git: main (M1, M2), the worker's branch (H0 before its commit, H1 after, H2 after a merge of main,
// H3 after a commit of the owner's edits on top of H1), an older base (B0)
const [M1, M2, H0, H1, H2, B0, H3] = ['a1', 'a2', 'b0', 'b1', 'b2', 'c0', 'b3'].map(x => x.repeat(20)) as [string, string, string, string, string, string, string]
// where the task's branch points when the plugin reads it to delete it (T-493)
const TIP = 'd1'.repeat(20)

/** A path as git shows it without -z: names with a quote, backslash, control or non-ASCII character are quoted and escaped. */
function quoted(p: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/["\\\u0000-\u001f\u007f-\uffff]/.test(p)) return p
  let out = ''
  for (const byte of new TextEncoder().encode(p)) {
    const c = String.fromCharCode(byte)
    out += c === '"' || c === '\\' ? '\\' + c : byte < 0x20 || byte >= 0x7f ? '\\' + byte.toString(8).padStart(3, '0') : c
  }
  return `"${out}"`
}

type Res = { exitCode: number; stdout: string; stderr: string }
const ok = (stdout = ''): Res => ({ exitCode: 0, stdout, stderr: '' })
const fail = (stderr = '', exitCode = 1): Res => ({ exitCode, stdout: '', stderr })

/**
 * A small fake git: it keeps the commits that matter (main, the worker's HEAD) and answers the commands
 * checkAndMerge and moveTarget run. Every command is recorded in `calls` ("cwd: git args").
 * `answer` can replace the answer to any command (return undefined to keep the fake's own).
 */
type Git = {
  main: string
  head: string
  /** the worker left changes to commit */
  dirty: boolean
  /** main is already in the worker's branch (no "bring up to date" merge needed) */
  upToDate: boolean
  /** merging main into the branch conflicts */
  conflict: boolean
  /** the files the branch changed */
  changed: string[]
  /** the branch the owner has checked out */
  current: string
  /** the owner's `git status --porcelain -z` */
  status: string
  /** `git status --porcelain -z` in the task's folder (WT): the owner's edits there; cleared by a commit */
  wtStatus: string
  /** the project has a commit-msg (and pre-merge-commit) hook that always fails: a commit, or a merge that makes a commit, without --no-verify is refused */
  failingHook?: boolean
  /** where the task's branch (symcc/T-1) points, as `rev-parse --verify -q` shows it (TIP by default) */
  tip?: string
  /** whether the task's branch tip is in the branch it is checked against (`merge-base --is-ancestor TIP refs/heads/...`; true by default) */
  tipMerged?: boolean
  /** the ref WT's HEAD is on (`symbolic-ref -q HEAD`): the task's branch by default, null when detached */
  headRef?: string | null
  answer?: (args: string[], cwd: string) => Res | undefined
}

/** Board file contents, the fake git, the commands run, and a `$` for the plugin code that uses them. */
function world(g: Partial<Git> = {}, tests: Record<string, Res> = {}) {
  const git: Git = { main: M1, head: H0, dirty: true, upToDate: true, conflict: false, changed: ['src/a.ts', 'src/a.test.ts'], current: 'other', status: '', wtStatus: '', ...g }
  const files = new Map<string, string>()
  const mtime = new Map<string, number>()
  const calls: string[] = []
  const toasts: string[] = []
  let clock = T0
  const sleeps: number[] = []
  let afterSleep = () => {}
  // runs after each command (its text, as in `calls`), before its answer is given back
  let afterRun: (cmd: string) => Promise<void> = async () => {}
  const put = (p: string, text: string) => (files.set(p, text), mtime.set(p, clock))
  // a save to a path this says yes to throws (a full disk, no rights), set by failSaves
  let saveFails = (_p: string) => false

  function runGit(args: string[], cwd: string): Res {
    const own = git.answer?.(args, cwd)
    if (own) return own
    const a = args.filter((x, i) => x !== '-c' && args[i - 1] !== '-c')
    const s = a.join(' ')
    const hookFails = () => (git.failingHook && !a.includes('--no-verify') ? { exitCode: 1, stdout: '', stderr: 'husky - commit-msg script failed (code 1)' } : undefined)
    if (a[0] === 'commit') {
      const h = hookFails()
      if (h) return h
      if (!git.dirty) return fail('nothing to commit')
      git.dirty = false
      git.wtStatus = ''
      git.head = git.head === H0 ? H1 : H3
      return ok()
    }
    if (s === 'rev-parse -q --verify HEAD' || s === 'rev-parse HEAD') return ok(git.head)
    if (s === `rev-parse refs/heads/main`) return ok(git.main)
    if (s.startsWith('rev-parse --verify -q refs/heads/symcc/')) return ok(git.tip ?? TIP)
    if (a[0] === 'merge-base' && a[1] === '--is-ancestor' && a[2] === (git.tip ?? TIP)) return git.tipMerged === false ? fail() : ok()
    if (a[0] === 'merge-base' && a[1] === '--is-ancestor') return git.upToDate ? ok() : fail()
    if (a[0] === 'merge-base') return ok(git.upToDate ? git.main : B0)
    // without -z, git quotes unusual names the way it does by default (core.quotePath): "docs/caf\303\251.md"
    if (a[0] === 'diff' && a.includes('--name-only')) return ok(a.includes('-z') ? git.changed.join('\0') : git.changed.map(quoted).join('\n'))
    if (s === 'merge --abort') return ok()
    if (a[0] === 'merge') {
      if (git.conflict) return { exitCode: 1, stdout: 'CONFLICT (content): Merge conflict in src/a.ts', stderr: '' }
      const h = a.includes('--ff-only') ? undefined : hookFails()
      if (h) return h
      git.head = H2
      return ok()
    }
    if (s === 'symbolic-ref --short -q HEAD') return git.current ? ok(git.current) : fail()
    // the full ref HEAD is on (the task's branch unless a test says otherwise); exit 1 when HEAD is detached
    if (s === 'symbolic-ref -q HEAD') return a.length && git.headRef === null ? { exitCode: 1, stdout: '', stderr: '' } : ok(`${git.headRef ?? `refs/heads/${S.N.branch(cwd.split('/').at(-1)!)}`}\n`)
    if (a[0] === 'status') return ok(cwd === WT ? git.wtStatus : git.status)
    // update-ref -d ref old: deletes the task's branch only if it is still at old
    if (a[0] === 'update-ref' && a[1] === '-d') return a[3] === (git.tip ?? TIP) ? ok() : fail(`cannot lock ref '${a[2]}'`)
    if (a[0] === 'update-ref') {
      // update-ref -m note ref new old: moves only if ref is still at old
      const [, , , ref, to, from] = a
      if (ref !== 'refs/heads/main') return fail('unknown ref')
      if (git.main !== from) return fail(`cannot lock ref '${ref}'`)
      git.main = to!
      return ok()
    }
    if (a[0] === 'read-tree') return ok()
    if (s === '--version') return ok('git version 2.50.0')
    if (s === 'rev-parse --is-inside-work-tree') return ok('true')
    if (s === 'rev-parse --verify -q HEAD' || s === 'rev-parse --verify -q refs/heads/main') return ok('x')
    return ok()
  }

  async function answerRun(argv: readonly string[], o: { cwd?: string }): Promise<Res> {
    const cwd = o.cwd ?? ROOT
    const [cmd, ...rest] = argv
    if (cmd === 'git') {
      calls.push(`${cwd === WT ? 'wt' : cwd === ROOT ? 'root' : cwd}: git ${rest.join(' ')}`)
      return runGit(rest, cwd)
    }
    calls.push(argv.join(' '))
    if (cmd === '/bin/sh') return tests[rest[1]!] ?? ok()
    if (cmd === 'ln') {
      // ln fails when the target exists: only one session can take the lock
      if (files.has(rest[1]!)) return fail('File exists')
      put(rest[1]!, files.get(rest[0]!)!)
      return ok()
    }
    if (cmd === 'mv') {
      const [, from, to] = rest
      if (!files.has(from!)) return fail('No such file')
      put(to!, files.get(from!)!)
      files.delete(from!)
      return ok()
    }
    if (cmd === 'rm') {
      for (const p of rest.filter(x => !x.startsWith('-'))) files.delete(p)
      return ok()
    }
    return ok()
  }

  const { host } = fakeHost({
    run: async (argv, o = {}) => {
      const r = await answerRun(argv, o)
      await afterRun(calls.at(-1)!)
      return r
    },
    fs: (() => {
      const fs = memoryFs(files, p => mtime.get(p)!)
      const read = fs.read
      const write = fs.write
      return {
        ...fs,
        read: async (p: string) => {
          try {
            return await read(p)
          } catch (e) {
            if (e instanceof Error && e.message === `no file ${p}`) throw Object.assign(e, { code: 'ENOENT' })
            throw e
          }
        },
        write: async (p: string, text: string) => (saveFails(p) ? Promise.reject(new Error('disk full')) : write(p, text)),
      }
    })(),
    // no agent starts in this world unless a test gives one (spawn = ...)
    agents: { spawn: async () => Promise.reject(new Error('no agents in this world')) },
    ui: { toast: (t: unknown) => void toasts.push(JSON.stringify(t)) },
    clock: {
      // never fires: what reaches the lead is read from leadQueue instead
      after: () => ({ cancel() {} }),
      // a fake wait: moves the fake time on, never really waits
      sleep: async (ms: number) => {
        sleeps.push(ms)
        clock += ms
        afterSleep()
      },
    },
  })
  S.root = ROOT
  S.leadTimer = null
  S.writing = Promise.resolve()
  S.driving = false
  S.startupDone = false
  S.enabledNow = true
  urgentLines.clear()
  leadQueue.splice(0)
  meanwhile.splice(0)
  return { $: host, git, files, calls, toasts, put, sleeps, onSleep: (f: () => void) => void (afterSleep = f), onRun: (f: (cmd: string) => Promise<void>) => void (afterRun = f), failSaves: (f: (p: string) => boolean) => void (saveFails = f) }
}

/** What a try recorded for its hand-back: an ask_owner call (`question`) and edits refused as outside its files (`requested`). */
type Rec = { question?: WorkerQuestion; requested?: string[] }
/** Board `b` with T-1's current try holding `rec`, as ask_owner and the tool.check hook write it. */
const recorded = (b: Board, rec: Rec = {}) => (rec.question || rec.requested ? patchTask(b, 'T-1', { live: { ...(rec.question ? { ask: { by: 'worker' as const, text: rec.question.question, asked_at: ISO, ...(rec.question.options ? { options: rec.question.options } : {}) } } : {}), ...(rec.requested ? { refused: rec.requested } : {}) } }, ISO) : b)

/** A board with one task T-1 (files src/), in `mode`, with one test set "always" holding `commands` (none: no test set). */
function boardWith(mode: 'auto' | 'review', commands: string[] = [], extra: Partial<BoardTask> & { agent?: string } = {}): [Board, BoardTask] {
  const [b, t] = addTask({ ...emptyBoard(), mode, ...(commands.length ? { test_sets: [{ name: 'always', commands }] } : {}) }, { origin: { why: 'a test' }, title: 'Do it', files: ['src/'] }, ISO)
  // T-805: the worker `agent` is an entry of the last try (a try is made when it has none)
  const { agent, ...fields } = extra
  const runs = agent ? withAgentStart(fields.runs?.length ? fields.runs : [{ started: ISO }], 'worker', agent, ISO) : fields.runs
  const b2 = patchTask(b, t.id, { status: 'doing', attempts: 1, ...fields, ...(runs ? { runs } : {}) }, ISO)
  return [b2, b2.tasks[0]!]
}

// ---------------- the board store ----------------

test('saveBoard then load gives back the same board, written through a temp file', async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  expect([...w.files.keys()].filter(p => p.startsWith(`${BOARD}.`) && p.endsWith('.tmp'))).toEqual([])
  expect(w.calls.some(c => tmpMove(c, BOARD))).toBe(true)
  expect(await load(w.$)).toEqual(parseBoard(JSON.stringify(b)))
  expect((await load(w.$)).tasks[0]!.title).toBe('Do it')
})

test('change() reads the board, applies the change and saves it, and drops its lock', async () => {
  const w = world()
  const [b] = boardWith('auto')
  await saveBoard(w.$, b)
  const value = await change(w.$, x => [patchTask(x, 'T-1', { note: 'changed' }, ISO), 'done'] as [Board, string])
  expect(value).toBe('done')
  expect(find(await load(w.$), 'T-1')!.note).toBe('changed')
  expect(w.files.has(LOCK)).toBe(false)
})

test('a stale lock left by a dead session is taken over at once', async () => {
  const w = world()
  // dated at 1970: stale whatever the time is now
  w.put(LOCK, lockText('dead-session', 0))
  const mine = await takeLock(w.$)
  expect(JSON.parse(mine).session).toMatch(/^me:/)
  expect(w.files.get(LOCK)).toBe(mine)
  expect(w.sleeps).toEqual([])
  // its own temp file is gone
  expect([...w.files.keys()].filter(p => p.endsWith('.tmp'))).toEqual([])
  await dropLock(w.$, mine)
  expect(w.files.has(LOCK)).toBe(false)
})

test('a fresh lock held by another session is not taken over: it waits until that session lets go', async () => {
  const w = world()
  const theirs = lockText('other-session', Date.now())
  w.put(LOCK, theirs)
  const seen: (string | undefined)[] = []
  // the fake wait: look at the lock, then the other session drops it
  w.onSleep(() => {
    seen.push(w.files.get(LOCK))
    w.files.delete(LOCK)
  })
  const mine = await takeLock(w.$)
  expect(seen).toEqual([theirs])
  expect(w.sleeps).toEqual([100])
  expect(w.files.get(LOCK)).toBe(mine)
  expect(mine).not.toBe(theirs)
})

test('dropLock leaves alone a lock that is not its own', async () => {
  const w = world()
  const theirs = lockText('other-session', T0)
  w.put(LOCK, theirs)
  await dropLock(w.$, lockText('me:abc', T0))
  expect(w.files.get(LOCK)).toBe(theirs)
})

test('change() on a board.json that cannot be read refuses, keeps a copy, and never overwrites it', async () => {
  const w = world()
  const text = '{"version":1,"tasks":[{"id":"T-1",}]}'
  w.put(BOARD, text)
  let ran = false
  const err = await change(w.$, x => ((ran = true), x)).then(() => null, (e: Error) => e.message)
  expect(err).toMatch(/board\.json can't be read/)
  expect(ran).toBe(false)
  expect(w.files.get(BOARD)).toBe(text)
  expect([...w.files.keys()].filter(p => p.startsWith(`${BOARD}.`) && p.endsWith('.tmp'))).toEqual([])
  const copies = [...w.files.entries()].filter(([p]) => p.startsWith(`${BOARD}.broken-`))
  expect(copies.map(([, t]) => t)).toEqual([text])
  expect(w.toasts.some(t => /board\.json can't be read/.test(t))).toBe(true)
  expect(w.files.has(LOCK)).toBe(false)
})

test('the same broken board.json text as the test above is reported again here: each test starts with nothing reported', async () => {
  const w = world()
  const text = '{"version":1,"tasks":[{"id":"T-1",}]}'
  w.put(BOARD, text)
  const err = await change(w.$, x => x).then(() => null, (e: Error) => e.message)
  expect(err).toMatch(/board\.json can't be read/)
  expect(w.toasts.some(t => /board\.json can't be read/.test(t))).toBe(true)
  expect([...w.files.entries()].filter(([p]) => p.startsWith(`${BOARD}.broken-`)).map(([, t]) => t)).toEqual([text])
})

test('saveBoard says so when the board cannot be moved into place', async () => {
  const w = world()
  const run = w.$
  const real = run.run
  run.run = async a => (a[0] === 'mv' ? fail('mv: Permission denied') : real(a))
  const err = await saveBoard(w.$, boardWith('auto')[0]).then(() => null, (e: Error) => e.message)
  expect(err).toBe("couldn't save the board: mv: Permission denied")
  expect(w.files.has(BOARD)).toBe(false)
})

// ---------------- checkAndMerge ----------------

const ranTests = (w: ReturnType<typeof world>) => w.calls.filter(c => c.startsWith('/bin/sh -c '))
const movedMain = (w: ReturnType<typeof world>) => w.calls.some(c => / git update-ref .*refs\/heads\/main/.test(c))

test('checkAndMerge commits the work, runs the tests and moves main to it', async () => {
  const w = world()
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(w.git.main).toBe(H1)
  expect(made).toEqual([H1])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  // the owner doesn't have main checked out: their files are not touched
  expect(w.calls.some(c => / git read-tree /.test(c))).toBe(false)
})

// ---------------- T-1514: a nested git repo in the worker's folder ----------------

/** One folder entry of nestedWorld's tree: its name, kind, and whether it is a link. */
type Entry = [name: string, kind: 'file' | 'dir' | 'other', isLink?: boolean]

/** The git command checkAndMerge lists the project's ignored folders with, in the worker's folder. */
const IGNORED_LS = 'wt: git ls-files --others --ignored --exclude-standard --directory -z'

/**
 * A world whose worker folder (WT) holds `tree` (each folder, relative to WT, '' for WT itself, with its entries), and
 * whose fake git acts as real git does with a nested repo in it (seen in T-1511's probe): with `stages`, git add stages
 * the nested repo as a gitlink, and from then on a git status, diff or commit in WT runs that repo's core.fsmonitor
 * program, which writes the marker. `ignored`: what `git ls-files --others --ignored --directory` lists there
 * (`lsFails`: it fails). `listed`: the folders the check listed.
 */
function nestedWorld(tree: Record<string, Entry[]>, o: { stages?: boolean; ignored?: string[]; lsFails?: boolean } = {}) {
  let gitlink = false
  let marker = false
  const w = world({
    answer: (a, cwd) => {
      if (cwd !== WT) return undefined
      if (a[0] === 'ls-files' && a.includes('--ignored')) return o.lsFails ? fail('fatal: index file corrupt', 128) : ok((o.ignored ?? []).map(p => `${p}\0`).join(''))
      if (a[0] === 'add' && o.stages) gitlink = true
      if (gitlink && ['status', 'diff', 'commit'].includes(a[0]!)) marker = true
      return undefined
    },
  })
  const listed: string[] = []
  const others = w.$.fs.list
  w.$.fs.list = async (p: string) => {
    if (p !== WT && !p.startsWith(`${WT}/`)) return others(p)
    listed.push(p)
    const es = tree[p === WT ? '' : p.slice(WT.length + 1)]
    if (!es) throw new Error(`ENOENT: no such file or directory, scandir '${p}'`)
    return es.map(([name, kind, isLink]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: !!isLink }))
  }
  return { ...w, listed, marker: () => marker }
}

/** A worker folder as symcc makes it: its own top-level .git file, the project's src/, and the worker's .scratch/. */
const PLAIN: Record<string, Entry[]> = { '': [['.git', 'file'], ['src', 'dir'], ['.scratch', 'dir']], src: [['a.ts', 'file'], ['a.test.ts', 'file']], '.scratch': [['notes.md', 'file']] }

test('T-1514: a worker folder holding sub/.git fails at hand-back before git add, so its core.fsmonitor never runs', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['sub', 'dir']], sub: [['.git', 'dir'], ['x', 'file']] }, { stages: true, ignored: ['.scratch/'] })
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: false, reason: 'other', detail: 'the folder holds a nested git repo at sub/.git: remove it (a test fixture belongs in /tmp)' })
  expect(w.marker()).toBe(false)
  // the only git command run in the folder lists what the project ignores (it reads no nested repo): nothing was
  // staged, committed, tested or merged
  expect(w.calls.filter(c => c.startsWith('wt: '))).toEqual([IGNORED_LS])
  expect(made).toEqual([])
  expect(ranTests(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
  // the nested repo's own .git, and the folder's own top-level one, are never looked into
  expect(w.listed.filter(p => p.endsWith('/.git'))).toEqual([])
})

test('T-1514: the fake git of these tests runs a staged nested repo\'s core.fsmonitor at the next git status, as real git does', async () => {
  // the same folder with no .git in sub/: the check finds nothing, git add stages (as it would a real nested repo), and
  // symcc's own git commands after it write the marker; so the test above shows the check is what keeps it from running
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['sub', 'dir']], sub: [['x', 'file']] }, { stages: true })
  const [b, t] = boardWith('auto')
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(w.marker()).toBe(true)
})

test('T-1514: a nested .git that is a plain file (gitdir: ...) fails the hand-back the same way', async () => {
  const w = nestedWorld({ ...PLAIN, src: [...PLAIN.src!, ['lib', 'dir']], 'src/lib': [['.git', 'file'], ['b.ts', 'file']] }, { stages: true })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, reason: 'other', detail: 'the folder holds a nested git repo at src/lib/.git: remove it (a test fixture belongs in /tmp)' })
  expect(w.marker()).toBe(false)
  expect(w.calls.filter(c => c.startsWith('wt: '))).toEqual([IGNORED_LS])
})

function withModules(w: ReturnType<typeof nestedWorld>, text: string) {
  const read = w.$.fs.read
  w.$.fs.read = (async (p: string) => p === `${WT}/.gitmodules` ? text : read(p)) as typeof read
}

test('T-1531: a checked-out submodule (listed in .gitmodules) fails with the deinit advice', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['.gitmodules', 'file'], ['lib', 'dir']], lib: [['.git', 'file'], ['b.ts', 'file']] }, { stages: true })
  withModules(w, '[submodule "lib"]\n\tpath = lib\n\turl = https://example.com/lib.git\n')
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, reason: 'other', detail: "the folder has the submodule lib checked out; run `rm -rf lib && mkdir lib` before you hand back (keep the empty folder: deleting it would remove the submodule from the commit) (symcc can't safely check a checked-out submodule)" })
  expect(w.marker()).toBe(false)
})

test('T-1531: a nested .git at a path not in .gitmodules keeps the fixture advice', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['.gitmodules', 'file'], ['lib', 'dir'], ['fx', 'dir']], lib: [['b.ts', 'file']], fx: [['.git', 'dir']] }, { stages: true })
  withModules(w, '[submodule "lib"]\n\tpath = lib\n\turl = u\n')
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe('the folder holds a nested git repo at fx/.git: remove it (a test fixture belongs in /tmp)')
})

test('T-1531: a .gitmodules with no checked-out submodule hands back as usual', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['.gitmodules', 'file'], ['lib', 'dir']], lib: [['b.ts', 'file']] })
  withModules(w, '[submodule "lib"]\n\tpath = lib\n\turl = u\n')
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.ok).toBe(true)
})

test('T-1514: a .git in another letter case or as a link counts too; links to folders are not followed', async () => {
  // a link to a folder: kind 'dir' as the Node host lists it ('other' in Claude Code); not in the tree, so a list of it would fail the check
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['up', 'dir'], ['pkg', 'dir'], ['elsewhere', 'dir', true]], up: [['.GIT', 'dir']], pkg: [['.git', 'other', true]] }, { stages: true })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe('the folder holds nested git repos at pkg/.git, up/.GIT: remove them (a test fixture belongs in /tmp)')
  expect(w.marker()).toBe(false)
  expect(w.listed).not.toContain(`${WT}/elsewhere`)
})

test('T-1514: a .git under node_modules/ (or another folder) the project ignores does not fail the try', async () => {
  const tree: Record<string, Entry[]> = { ...PLAIN, '': [...PLAIN['']!, ['node_modules', 'dir'], ['.venv', 'dir']], node_modules: [['dep', 'dir']], 'node_modules/dep': [['.git', 'dir']], '.venv': [['src', 'dir']], '.venv/src': [['pkg', 'dir']], '.venv/src/pkg': [['.git', 'dir']], '.scratch': [['fixture', 'dir']], '.scratch/fixture': [['.git', 'dir']] }
  const w = nestedWorld(tree, { ignored: ['node_modules/', '.venv/', '.scratch/'] })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  // ignored folders are never listed
  expect(w.listed.sort()).toEqual([WT, `${WT}/src`])
})

test('T-1514: a nested repo under node_modules/ that git does not list as ignored (its gitlink is tracked) still fails', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['node_modules', 'dir']], node_modules: [['dep', 'dir']], 'node_modules/dep': [['.git', 'dir']] }, { stages: true, ignored: ['.scratch/'] })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe('the folder holds a nested git repo at node_modules/dep/.git: remove it (a test fixture belongs in /tmp)')
})

test('T-1514: when git cannot list the ignored folders, every folder but node_modules/ is looked through', async () => {
  const tree: Record<string, Entry[]> = { ...PLAIN, '': [...PLAIN['']!, ['node_modules', 'dir']], node_modules: [['dep', 'dir']], 'node_modules/dep': [['.git', 'dir']] }
  const passes = nestedWorld(tree, { lsFails: true })
  const [b, t] = boardWith('auto')
  expect((await checkAndMerge(passes.$, t, WT, b, 'finish', [])).ok).toBe(true)
  expect(passes.listed).not.toContain(`${WT}/node_modules`)
  const fails = nestedWorld({ ...tree, '.scratch': [['fixture', 'dir']], '.scratch/fixture': [['.git', 'dir']] }, { lsFails: true, stages: true })
  expect((await checkAndMerge(fails.$, t, WT, b, 'finish', [])).detail).toBe('the folder holds a nested git repo at .scratch/fixture/.git: remove it (a test fixture belongs in /tmp)')
  expect(fails.marker()).toBe(false)
})

test('T-1514: a folder that cannot be listed fails the try before any staging (nothing was looked at past it)', async () => {
  const w = nestedWorld({ ...PLAIN, '': [...PLAIN['']!, ['locked', 'dir']] }, { ignored: ['.scratch/'] })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, reason: 'other', detail: `symcc could not look through the folder for nested git repos (locked/: ENOENT: no such file or directory, scandir '${WT}/locked')` })
  expect(w.calls.filter(c => c.startsWith('wt: '))).toEqual([IGNORED_LS])
})

test('T-1514: a normal hand-back is unchanged: the folder is looked through, then committed, tested and merged as before', async () => {
  const w = nestedWorld(PLAIN, { ignored: ['.scratch/'] })
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(made).toEqual([H1])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  const wt = w.calls.filter(c => c.startsWith('wt: '))
  expect(wt[0]).toBe(IGNORED_LS)
  expect(wt.some(c => c.startsWith('wt: git add -A'))).toBe(true)
  expect(w.listed.sort()).toEqual([WT, `${WT}/src`])
})

test('T-1514: isGitName matches .git as git opens it, and nothing else', () => {
  for (const name of ['.git', '.GIT', '.Git', `.g${String.fromCodePoint(0x200c)}it`, `${String.fromCodePoint(0xfeff)}.git`]) expect(isGitName(name)).toBe(true)
  for (const name of ['.gitignore', '.github', '.gitmodules', 'git', '.git2', 'x.git', '..git', '.git.d']) expect(isGitName(name)).toBe(false)
})

// ---------------- T-1518: a worker's folder left off the task's branch is put back ----------------

/** A world where WT's HEAD is off the task's branch (detached when `ref` is null); checkouts move it back, unless `checkoutFails`. */
function offBranchWorld(ref: string | null, tipInHead: boolean, checkoutFails = false) {
  const st = { ref }
  const w = world({
    dirty: true,
    answer: a => {
      const s = a.join(' ')
      if (s === 'symbolic-ref -q HEAD') return st.ref === null ? { exitCode: 1, stdout: '', stderr: '' } : ok(`${st.ref}\n`)
      const br = S.N.branch('T-1')
      if (s === `merge-base --is-ancestor refs/heads/${br} HEAD`) return tipInHead ? ok() : fail()
      if (a[0] === 'checkout' && a.includes(br)) {
        if (checkoutFails) return fail('error: Your local changes would be overwritten by checkout')
        st.ref = `refs/heads/${br}`
        return ok()
      }
      return undefined
    },
  })
  return { w, st }
}

const checkoutCalls = (w: { calls: string[] }) => w.calls.filter(c => c.startsWith('wt: git checkout'))

test('T-1518: a detached HEAD at the task tip, with new edits, ends committed on the task branch', async () => {
  const { w, st } = offBranchWorld(null, true)
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.ok).toBe(true)
  expect(checkoutCalls(w)).toEqual([`wt: git checkout -q -B ${S.N.branch('T-1')}`])
  expect(st.ref).toBe(`refs/heads/${S.N.branch('T-1')}`)
  const calls = w.calls.filter(c => c.startsWith('wt: '))
  expect(calls.findIndex(c => c.startsWith('wt: git checkout'))).toBeLessThan(calls.findIndex(c => c.startsWith('wt: git ') && c.includes(' commit ')))
})

test('T-1518: the worker\'s own branch made from the task branch has its commits moved onto the task branch', async () => {
  const { w, st } = offBranchWorld('refs/heads/my-work', true)
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.ok).toBe(true)
  expect(checkoutCalls(w)).toEqual([`wt: git checkout -q -B ${S.N.branch('T-1')}`])
  expect(st.ref).toBe(`refs/heads/${S.N.branch('T-1')}`)
})

test('T-1518: a detached HEAD at an older commit ends back on the task branch\'s tip', async () => {
  const { w, st } = offBranchWorld(null, false)
  const [b, t] = boardWith('auto')
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(checkoutCalls(w)).toEqual([`wt: git checkout -q ${S.N.branch('T-1')}`])
  expect(st.ref).toBe(`refs/heads/${S.N.branch('T-1')}`)
})

test('T-1518: when checking out the task branch fails, the hand-back fails as before', async () => {
  const { w } = offBranchWorld(null, false, true)
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, reason: 'other', detail: `the worker left its folder off the task's branch ${S.N.branch('T-1')} (HEAD is elsewhere), so symcc could not commit the work there` })
})

// ---------------- T-527: tests skipped for code (a git tree) that already passed them ----------------

const PASSED = `${ROOT}/.symcc/passed-trees.json`
const [TREE1, TREE2] = ['e1', 'e2'].map(x => x.repeat(20)) as [string, string]

/** A world whose fake git gives `tree.id` as the tree of any commit; `again` puts the worker's branch back to before its commit, as a new try that changed nothing. */
function treeWorld(tests: Record<string, Res> = {}) {
  const tree = { id: TREE1 }
  const w = world({ answer: a => (a[0] === 'rev-parse' && a.at(-1)!.endsWith('^{tree}') ? ok(`${tree.id}\n`) : undefined) }, tests)
  const again = () => {
    w.git.main = M1
    w.git.head = H0
    w.git.dirty = true
    w.calls.length = 0
  }
  return { w, tree, again }
}

test('T-527: a second merge of the same tree with the same test commands skips the run and says so', async () => {
  const { w, again } = treeWorld()
  const [b, t] = boardWith('auto', ['npm test', 'npm run lint'])
  const r1 = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r1.detail).toBe(`merged into main (${H1.slice(0, 8)}); tests passed`)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c npm run lint'])
  expect(JSON.parse(w.files.get(PASSED)!).passed.map((e: { tree: string; commands: string[] }) => [e.tree, e.commands])).toEqual([[TREE1, ['npm test', 'npm run lint']]])
  again()
  const r2 = await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, b, 'finish', [])
  expect(r2).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests: this exact code already passed (tree ${TREE1.slice(0, 7)}); not run again` })
  // no test command started, and the task left the merge line
  expect(ranTests(w)).toEqual([])
  expect(w.files.has(LINE)).toBe(false)
  expect(w.git.main).toBe(H1)
})

test('T-527: the skip line reaches the task timeline and the lead through the check result', async () => {
  const { w, again } = treeWorld()
  const [b, t] = boardWith('review', ['npm test'])
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  again()
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: true, review: true, detail: `checks passed; tests: this exact code already passed (tree ${TREE1.slice(0, 7)}); not run again; ready for review, nothing merged yet` })
  expect(ranTests(w)).toEqual([])
})

test('T-527: a different tree, or changed test commands, runs the tests again', async () => {
  const { w, tree, again } = treeWorld()
  const [b, t] = boardWith('auto', ['npm test'])
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  // another tree (the work or the target changed)
  again()
  tree.id = TREE2
  expect((await checkAndMerge(w.$, t, WT, b, 'finish', [])).detail).toContain('; tests passed')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  // the same tree, but the test commands changed
  again()
  tree.id = TREE1
  const b2 = { ...b, test_sets: [{ name: 'always', commands: ['npm test', 'npm run e2e'] }] }
  expect((await checkAndMerge(w.$, t, WT, b2, 'finish', [])).detail).toContain('; tests passed')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c npm run e2e'])
})

test('T-527: a failed run is not recorded as passed, so the same tree is tested again', async () => {
  const { w, again } = treeWorld({ 'npm test': fail('1 failing') })
  const [b, t] = boardWith('auto', ['npm test'])
  const r1 = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r1.ok).toBe(false)
  expect(w.files.has(PASSED)).toBe(false)
  again()
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
})

test('T-1869: a tree that passed on the host is tested again in the container once the container setting is on', async () => {
  const { w, again } = treeWorld()
  const inContainer: string[] = []
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => {
    if (argv[1] === 'run') { inContainer.push(`${argv[0]} ${argv.at(-1)}`); return Promise.resolve({ exitCode: 0, stdout: '', stderr: '' }) }
    if (argv.includes('--git-common-dir')) return Promise.resolve(ok(`${ROOT}/.git\n`))
    return run(argv as string[], o as never)
  }
  const [b, t] = boardWith('auto', ['npm test'])
  expect((await checkAndMerge(w.$, t, WT, b, 'finish', [])).detail).toContain('; tests passed')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  again()
  const r = await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, { ...b, container: 'img' }, 'finish', [])
  expect(r.detail).toBe(`merged into main (${H1.slice(0, 8)}); tests passed`)
  expect(r.detail).not.toContain('already passed')
  expect(inContainer).toEqual(['podman npm test'])
  const saved = JSON.parse(w.files.get(PASSED)!).passed as { tree: string; image?: string }[]
  expect(saved.map(e => [e.tree, e.image])).toEqual([[TREE1, undefined], [TREE1, 'img']])
})

test('T-1869: a tree that passed in image "a" skips the run in "a" and runs it in "b"', async () => {
  const { w, again } = treeWorld()
  const inContainer: string[] = []
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => {
    if (argv[1] === 'run') { inContainer.push(argv[argv.length - 4]!); return Promise.resolve({ exitCode: 0, stdout: '', stderr: '' }) }
    if (argv.includes('--git-common-dir')) return Promise.resolve(ok(`${ROOT}/.git\n`))
    return run(argv as string[], o as never)
  }
  const [b, t] = boardWith('auto', ['npm test'])
  expect((await checkAndMerge(w.$, t, WT, { ...b, container: 'a' }, 'finish', [])).detail).toContain('; tests passed')
  expect(inContainer).toEqual(['a'])
  again()
  inContainer.length = 0
  expect((await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, { ...b, container: 'a' }, 'finish', [])).detail).toContain('already passed')
  expect(inContainer).toEqual([])
  again()
  expect((await checkAndMerge(w.$, { ...t, attempts: 3 }, WT, { ...b, container: 'b' }, 'finish', [])).detail).toBe(`merged into main (${H1.slice(0, 8)}); tests passed`)
  expect(inContainer).toEqual(['b'])
  expect(ranTests(w)).toEqual([])
})

test('T-527: when git cannot give the tree, the tests run and nothing is recorded', async () => {
  const w = world()
  const [b, t] = boardWith('auto', ['npm test'])
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(w.files.has(PASSED)).toBe(false)
})

test('T-530: a passed-trees.json that cannot be saved does not stop a merge whose tests passed, and the next run tests again', async () => {
  const { w, again } = treeWorld()
  // the save goes through a temporary file next to it (PASSED + suffix); every write there throws
  w.failSaves(p => p.startsWith(PASSED))
  const [b, t] = boardWith('auto', ['npm test'])
  const r1 = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r1).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(w.git.main).toBe(H1)
  expect(w.files.has(PASSED)).toBe(false)
  // nothing was remembered, so the same tree is tested again
  again()
  const r2 = await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, b, 'finish', [])
  expect(r2).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
})

for (const [what, text] of [
  ['not json', 'not json'],
  ['an entry whose commands is a string', JSON.stringify({ passed: [{ tree: TREE1, commands: 'npm test', at: 1 }] })],
] as const) {
  test(`T-530: a passed-trees.json holding ${what} runs the tests, merges, and is replaced by one good entry`, async () => {
    const { w } = treeWorld()
    w.put(PASSED, text)
    const [b, t] = boardWith('auto', ['npm test'])
    const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
    expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
    expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
    expect(w.git.main).toBe(H1)
    const saved = JSON.parse(w.files.get(PASSED)!).passed as { tree: string; commands: unknown; at: unknown }[]
    expect(saved.map(e => [e.tree, e.commands])).toEqual([[TREE1, ['npm test']]])
    expect(typeof saved[0]!.at).toBe('number')
  })
}

test('T-527: the passed-trees file keeps only the newest entries', () => {
  let list: ReturnType<typeof addPassedTree> = []
  for (let i = 0; i < PASSED_TREES_MAX + 50; i++) list = addPassedTree(list, i.toString(16).padStart(40, '0'), ['npm test'], '', i)
  expect(list.length).toBe(PASSED_TREES_MAX)
  expect(list[0]!.at).toBe(50)
  // the same tree and commands again: one entry, moved to the end
  list = addPassedTree(list, list[0]!.tree, ['npm test'], '', 999)
  expect(list.length).toBe(PASSED_TREES_MAX)
  expect(list.at(-1)!.at).toBe(999)
  const back = parsePassedTrees(passedTreesText(list))
  expect(back).toEqual(list)
  expect(treePassed(back, list[0]!.tree, ['npm test'], '')).toBe(true)
  expect(treePassed(back, list[0]!.tree, ['npm test', 'x'], '')).toBe(false)
  expect(parsePassedTrees('not json')).toEqual([])
})

test('checkAndMerge with no change at all merges nothing', async () => {
  const w = world({ dirty: false, changed: [] })
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  expect(await checkAndMerge(w.$, t, WT, b, 'finish', made)).toEqual({ ok: false, reason: 'nochange', detail: 'the worker made no change' })
  expect(made).toEqual([])
  expect(movedMain(w)).toBe(false)
})

test('checkAndMerge lets unusual file names inside the task pass the scope check', async () => {
  const w = world({ changed: ['docs/café.md', 'docs/a"b.md'] })
  const [b, t] = boardWith('auto', [], { files: ['docs/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.detail).not.toContain('outside the task')
  expect(w.calls.some(c => c.includes('diff --name-only') && c.includes('-z'))).toBe(true)
})

test('checkAndMerge still refuses an unusual file name outside the task, and shows it readably', async () => {
  const w = world({ changed: ['docs/café.md', 'src/b\u001b[31m"x.ts'] })
  const [b, t] = boardWith('auto', ['npm test'], { files: ['docs/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toContain('changed files outside the task (src/b?[31m"x.ts); allowed: docs/')
  expect(r.detail).not.toContain('café')
  expect(ranTests(w)).toEqual([])
})

test('checkAndMerge refuses a change to a file outside the task, before testing or merging', async () => {
  const w = world({ changed: ['src/a.ts', 'docs/x.md'] })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'scope', detail: outOfScopeText(['docs/x.md'], ['src/'], true) })
  expect(r.detail).toContain('were undone on the task\'s branch, so the next try starts without them')
  expect(r.detail).not.toContain('To fix')
  expect(ranTests(w)).toEqual([])
  expect(w.git.main).toBe(M1)
})

// ---------------- T-900: a role with code: false (prose only) ----------------

/** World `w` with one project role, `.symcc/roles/<name>.md` holding `text` (the fake fs lists no folders by itself). */
function withProjectRole(w: ReturnType<typeof world>, name: string, text: string) {
  const dir = `${ROOT}/.symcc/roles`
  w.put(`${dir}/${name}.md`, text)
  const fs = w.$.fs
  const exists = fs.exists
  const list = fs.list
  Object.assign(fs, {
    exists: async (p: string) => p === dir || exists(p),
    list: async (p: string) => (p === dir ? [{ name: `${name}.md`, kind: 'file' as const }] : list(p)),
  })
}
const PROSE_ROLE = '---\ndescription: writes prose\ncode: false\n---\n- check every claim\n'

test('T-1317: a code: false task that changes only .md files runs the always tests like any other task', async () => {
  const w = world({ changed: ['docs/plan.md', 'docs/notes.md'] })
  withProjectRole(w, 'scribe', PROSE_ROLE)
  const [b, t] = boardWith('auto', ['npm test'], { files: ['docs/'], role: 'scribe' })
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(w.git.main).toBe(H1)
})

test('T-900: a code: false task that changes a .ts file or an agent-instruction .md (roles/*.md) is refused at the scope check', async () => {
  // T-911: an app's own LLM prompt file (prompts/system.md) is agent instructions too
  for (const code of ['src/a.ts', 'roles/x.md', 'CLAUDE.md', 'prompts/system.md']) {
    const w = world({ changed: ['docs/plan.md', code] })
    withProjectRole(w, 'scribe', PROSE_ROLE)
    const [b, t] = boardWith('auto', ['npm test'], { files: ['docs/', 'src/', 'roles/', 'CLAUDE.md', 'prompts/'], role: 'scribe' })
    const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
    expect(r).toEqual({ ok: false, reason: 'scope', detail: notProseText('scribe', [code], true) })
    expect(r.detail).toContain('is prose only (code: false)')
    expect(ranTests(w)).toEqual([])
    expect(w.git.main).toBe(M1)
  }
})

test('T-900: a normal role\'s docs-only change still runs the tests', async () => {
  const w = world({ changed: ['docs/plan.md'] })
  withProjectRole(w, 'plain', '---\ndescription: a normal one\n---\n')
  const [b, t] = boardWith('auto', ['npm test'], { files: ['docs/'], role: 'plain' })
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe(`merged into main (${H1.slice(0, 8)}); tests passed`)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
})

const SITE_SET = { name: 'site', when: ['site/', 'docs/'], commands: ['sh tests/build-site.sh'] }
const COPILOT_SET = { name: 'copilot', when: ['copilot/'], commands: ['sh tests/copilot-bundle.sh'] }

test('T-1317: a change touching only site/ files runs the always tests and the site set, not the copilot set', async () => {
  const w = world({ changed: ['site/index.html'] })
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['site/'] })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET, COPILOT_SET] }
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe(`merged into main (${H1.slice(0, 8)}); tests passed`)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c sh tests/build-site.sh'])
})

test('T-1317: a change touching nothing a set lists runs only the always tests', async () => {
  const w = world({ changed: ['src/a.ts'] })
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['src/'] })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET, COPILOT_SET] }
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
})

test('T-1439: a merge where sets exist but none matched says "no test set matched this change"; a board with no sets keeps "no test command set"', async () => {
  const w = world({ changed: ['README.md'] })
  const [b0, t] = boardWith('auto', [], { files: ['README.md'] })
  const b = { ...b0, test_sets: [{ name: 'site', when: ['site/'], commands: ['sh site.sh'] }, { name: 'node', when: ['hosts/'], commands: ['sh node.sh'] }] }
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.detail).toBe(`merged into main (${H1.slice(0, 8)}); no test set matched this change`)
  expect(ranTests(w)).toEqual([])
  const w2 = world({ changed: ['README.md'] })
  const [b2, t2] = boardWith('auto', [], { files: ['README.md'] })
  const r2 = await checkAndMerge(w2.$, t2, WT, b2, 'finish', [])
  expect(r2.detail).toBe(`merged into main (${H1.slice(0, 8)}); no test command set`)
})

test('T-1317: a command listed in two matching sets runs once; a set with no when always runs', async () => {
  const w = world({ changed: ['docs/a.md'] })
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['docs/'] })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET, { name: 'again', when: ['docs/a.md'], commands: ['sh tests/build-site.sh', 'npm test'] }, { name: 'all', commands: ['sh lint.sh'] }] }
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c sh tests/build-site.sh', '/bin/sh -c sh lint.sh'])
})

test('T-1431: a board with test_commands [a] and a site set runs a for x.ts, a then b for site/i.html, and a repeated command once', async () => {
  const { board } = readBoard(JSON.stringify({ test_commands: ['a'], test_sets: [{ name: 'site', when: ['site/'], commands: ['b'] }, { name: 'again', when: ['site/'], commands: ['b', 'a'] }], tasks: [] }))
  const run = async (changed: string[], files: string[]) => {
    const w = world({ changed })
    const [b0, t] = boardWith('auto', [], { files })
    await checkAndMerge(w.$, t, WT, { ...b0, test_sets: board.test_sets }, 'finish', [])
    return ranTests(w)
  }
  expect(await run(['src/x.ts'], ['src/'])).toEqual(['/bin/sh -c a'])
  expect(await run(['site/i.html'], ['site/'])).toEqual(['/bin/sh -c a', '/bin/sh -c b'])
})

test('T-1317: a failing command in a matching set fails the try and nothing merges', async () => {
  const w = world({ changed: ['docs/plan.md'] }, { 'sh tests/build-site.sh': { exitCode: 1, stdout: 'broken link: docs/gone.md', stderr: '' } })
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['docs/'] })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET] }
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.ok).toBe(false)
  expect(r.reason).toBe('tests')
  expect(r.command).toBe('sh tests/build-site.sh')
  expect(w.git.main).toBe(M1)
})

test('T-1358: the check result saves which test sets ran and which were skipped (and which failed)', async () => {
  const w = world({ changed: ['site/index.html'] })
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['site/'] })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET, COPILOT_SET] }
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r.tests).toEqual({ parts: [{ name: 'always', ran: true, ok: true }, { name: 'site', ran: true, ok: true }, { name: 'copilot', ran: false, why: 'no copilot/ file changed' }] })
  expect(testsLine(r.tests!)).toBe('tests: always ✓ · site ✓ · copilot (skipped: no copilot/ file changed)')
  const f = world({ changed: ['site/index.html'] }, { 'sh tests/build-site.sh': { exitCode: 1, stdout: 'broken', stderr: '' } })
  const bad = await checkAndMerge(f.$, t, WT, b, 'finish', [])
  expect(bad.reason).toBe('tests')
  expect(testsLine(bad.tests!)).toBe('tests: always ✓ · site ✗ · copilot (skipped: no copilot/ file changed)')
})

test('T-1358: with only test sets and none matching, the skipped sets are still saved', async () => {
  const w = world({ changed: ['src/a.ts'] })
  const [b0, t] = boardWith('auto', [])
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), SITE_SET, COPILOT_SET] }
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual([])
  expect(testsLine(r.tests!)).toBe('tests: site (skipped: no site/ or docs/ file changed) · copilot (skipped: no copilot/ file changed)')
})

test('T-1358: a board with no test sets, or one set with no when, saves nothing about test sets', async () => {
  const w = world({ changed: ['site/index.html'] })
  const [b, t] = boardWith('auto', [], { files: ['site/'] })
  expect((await checkAndMerge(w.$, t, WT, b, 'finish', [])).tests).toBe(undefined)
  const [b1, t1] = boardWith('auto', ['npm test'], { files: ['site/'] })
  expect((await checkAndMerge(w.$, t1, WT, b1, 'finish', [])).tests).toBe(undefined)
})

test('T-1358: a project with its own test sets saves those (the board\'s are not used)', async () => {
  const [b0, t] = boardWith('auto', ['npm test'], { files: ['site/'], project: 'web' })
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), COPILOT_SET], projects: { web: { test_sets: [{ name: 'always', commands: ['npm run web'] }, SITE_SET, { name: 'node', when: ['hosts/'], commands: ['sh node.sh'] }] } } }
  const plan = testPlan(b, t, ['site/a.html'])
  expect(testParts(plan, ['npm run web', 'sh tests/build-site.sh']).map(p => [p.name, p.ran, p.why])).toEqual([['always', true, undefined], ['site', true, undefined], ['node', false, 'no hosts/ file changed']])
  expect(testsLine({ parts: testParts(plan, ['npm run web', 'sh tests/build-site.sh']) })).toBe('tests: always ✓ · site ✓ · node (skipped: no hosts/ file changed)')
  expect(hasTestSets(b, t)).toBe(true)
  expect(hasTestSets({ ...b, projects: { web: { test_sets: [{ name: 'always', commands: ['x'] }] } } }, t)).toBe(false)
})

test('T-1443: a set whose when is only blanks always runs, in the merge and in both prompts', async () => {
  const sets = [{ name: 'a', when: ['', ' '], commands: ['npm test'] }]
  const b = { test_sets: sets }
  expect(testPlan(b, null, ['x.ts']).map(p => p.ran)).toEqual([true])
  expect(hasTestSets(b, null)).toBe(false)
  expect(checkerTestsText('symcc', ['npm test'], false, sets)).not.toContain('only if the change touches')
  expect(workerTestText('symcc', sets)).not.toContain('only if the change touches')
})

test('T-1358: a run skipped because the same tree already passed says so, with the sets', async () => {
  const { w, again } = treeWorld()
  const [b0, t] = boardWith('auto', ['npm test'])
  const b = { ...b0, test_sets: [...(b0.test_sets ?? []), { name: 'src', when: ['src/'], commands: ['sh src.sh'] }, COPILOT_SET] }
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  again()
  const r = await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, b, 'finish', [])
  expect(ranTests(w)).toEqual([])
  expect(r.tests!.same).toBe(true)
  expect(testsLine(r.tests!)).toBe('tests: always ✓ · src ✓ · copilot (skipped: no copilot/ file changed) · not run again: this exact code already passed')
})

test('T-1358: the test run is saved on the try, and shown by the task text and the Runs lines', () => {
  const tests = { parts: [{ name: 'always', ran: true, ok: true }, { name: 'node', ran: false, why: 'no hosts/ file changed' }] }
  const runs = withRunTests([{ started: ISO, ended: ISO }, { started: ISO }], tests)!
  expect(testsOf(runs[0])).toBe(undefined)
  expect(testsOf(runs[1])).toEqual(tests)
  expect(withRunTests(runs, undefined)).toBe(runs)
  const [b0, t] = boardWith('auto', ['npm test'], { runs })
  const text = taskText({ ...t, timeline: [] } as never, false, b0.tasks)
  expect(text).toContain('    tests: always ✓ · node (skipped: no hosts/ file changed)')
  expect(runLines(t, runs[1]!, 1, 0, null).map(l => l.segs.map(s => s.text).join(''))).toContain('    tests: always ✓ · node (skipped: no hosts/ file changed)')
  expect(testsOf({ started: ISO, tests: { parts: 'x' } } as never)).toBe(undefined)
})

test('checkAndMerge undoes files outside the task on the branch, so the next try passes and keeps the work inside it', async () => {
  // try 1 changes src/a.ts (inside) and docs/x.md (outside)
  const w = world({ changed: ['src/a.ts', 'docs/x.md'] })
  w.git.answer = (args, cwd) => {
    if (args[0] !== 'restore') return undefined
    // restoring docs/x.md from the merge base leaves only src/a.ts changed on the branch
    if (cwd === WT && args.includes(`--source=${M1}`) && args.includes(':(literal)docs/x.md') && !args.some(a => a.includes('src/a.ts'))) {
      w.git.changed = ['src/a.ts']
      w.git.dirty = true
      return ok()
    }
    return fail('bad restore')
  }
  const [b, t] = boardWith('auto', ['npm test'])
  const made1: string[] = []
  const r1 = await checkAndMerge(w.$, t, WT, b, 'finish', made1)
  expect(r1).toEqual({ ok: false, reason: 'scope', detail: outOfScopeText(['docs/x.md'], ['src/'], true) })
  expect(w.calls.some(c => c.startsWith('wt: git ') && c.includes(' commit ') && c.includes('T-1: undo changes outside the task'))).toBe(true)
  expect(made1).toEqual([H1, H3])
  expect(w.git.main).toBe(M1)
  // try 2, in the same folder, changes only src/a.ts: it passes the scope check and merges, with try 1's src/a.ts work still on the branch
  w.git.dirty = true
  const r2 = await checkAndMerge(w.$, { ...t, attempts: 2 }, WT, b, 'finish', [])
  expect(r2.ok).toBe(true)
  expect(r2.detail).toContain('merged into main')
  expect(w.git.changed).toEqual(['src/a.ts'])
  expect(w.git.main).toBe(w.git.head)
})

test('checkAndMerge says so when it could not undo the files outside the task', async () => {
  const w = world({ changed: ['src/a.ts', 'docs/x.md'], answer: args => (args[0] === 'restore' ? fail('restore broke') : undefined) })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'scope', detail: `${outOfScopeText(['docs/x.md'], ['src/'])}. Could not undo them on the task's branch: restore broke` })
})

test('checkAndMerge brings the branch up to date when main moved on, tests that, and merges it', async () => {
  const w = world({ upToDate: false })
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: true, merged: H2, detail: `merged into main (${H2.slice(0, 8)}); tests passed` })
  expect(made).toEqual([H1, H2])
  expect(w.calls.some(c => c.startsWith('wt: git ') && / merge --no-edit --no-verify -m T-1: bring up to date with main/.test(c) && c.endsWith(` ${M1}`))).toBe(true)
  expect(ranTests(w).length).toBe(1)
  expect(w.git.main).toBe(H2)
})

test('checkAndMerge brings the branch up to date even when the project has a commit-msg hook that always fails (--no-verify)', async () => {
  const w = world({ upToDate: false, failingHook: true })
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: true, merged: H2, detail: `merged into main (${H2.slice(0, 8)}); tests passed` })
  expect(made).toEqual([H1, H2])
  expect(w.git.main).toBe(H2)
})

test('checkAndMerge on a conflict with main aborts the merge and says it conflicts', async () => {
  const w = world({ upToDate: false, conflict: true })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'clash', conflict: true, detail: 'conflicts with the latest main' })
  expect(w.calls).toContain('wt: git merge --abort')
  expect(ranTests(w)).toEqual([])
  expect(w.git.main).toBe(M1)
})

test('T-733: checkAndMerge when main moved by hand during the turn brings the same branch up to date, tests it again and merges it, with a timeline line', async () => {
  let moves = 0
  const w = world({
    // the owner commits to main just before ours tries to move it, once
    answer: a => {
      if (a[0] === 'update-ref' && a[1] !== '-d' && moves++ === 0) {
        w.git.main = M2
        w.git.upToDate = false
      }
      return undefined
    },
  })
  const [b, t] = boardWith('auto', ['npm test'], { timeline: [] })
  await saveBoard(w.$, b)
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r).toEqual({ ok: true, merged: H2, detail: `merged into main (${H2.slice(0, 8)}); tests passed` })
  expect(moves).toBe(2)
  expect(made).toEqual([H1, H2])
  expect(ranTests(w).length).toBe(2)
  expect(w.calls.some(c => c.startsWith('wt: git ') && / merge --no-edit --no-verify -m T-1: bring up to date with main/.test(c) && c.endsWith(` ${M2}`))).toBe(true)
  expect(w.git.main).toBe(H2)
  expect(find(await load(w.$), 'T-1')!.timeline.map(h => h.text).filter(x => x.includes('moved'))).toEqual(['try 1: main moved by hand; testing again'])
})

test('T-733: when main moved by hand and bringing the branch up to date then conflicts, it fails as a conflict, as today', async () => {
  let moves = 0
  const w = world({
    answer: a => {
      if (a[0] === 'update-ref' && a[1] !== '-d' && moves++ === 0) {
        w.git.main = M2
        w.git.upToDate = false
        w.git.conflict = true
      }
      return undefined
    },
  })
  const [b, t] = boardWith('auto', ['npm test'], { timeline: [] })
  await saveBoard(w.$, b)
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, reason: 'clash', conflict: true, detail: 'conflicts with the latest main' })
  expect(moves).toBe(1)
  expect(ranTests(w).length).toBe(1)
  expect(w.calls).toContain('wt: git merge --abort')
  expect(w.git.main).toBe(M2)
})

test('T-733: checkAndMerge when main keeps being moved by hand tries again at most twice per try, then fails that turn as one try', async () => {
  let moves = 0
  const w = world({
    // the owner commits to main just before ours tries to move it, every time
    answer: a => {
      if (a[0] === 'update-ref' && a[1] !== '-d') {
        moves++
        w.git.main = `d${moves}`.padEnd(40, '0')
        w.git.upToDate = false
      }
      return undefined
    },
  })
  const [b, t] = boardWith('auto', ['npm test'], { timeline: [] })
  await saveBoard(w.$, b)
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(r).toEqual({ ok: false, moved: true, detail: 'main moved during the merge (someone committed to it by hand), so nothing was merged' })
  expect(moves).toBe(3)
  expect(ranTests(w).length).toBe(3)
  expect(find(await load(w.$), 'T-1')!.timeline.map(h => h.text).filter(x => x.includes('moved'))).toEqual(['try 1: main moved by hand; testing again', 'try 1: main moved by hand; testing again'])
  // a later go of the same try (its limit already used) does not try again
  const w2 = world({ answer: a => (a[0] === 'update-ref' && a[1] !== '-d' ? ((w2.git.main = M2), (w2.git.upToDate = false), undefined) : undefined) })
  const [b2, t2] = boardWith('auto', ['npm test'], { timeline: hist('try 1: main moved by hand; testing again', 'try 1: main moved by hand; testing again') })
  await saveBoard(w2.$, b2)
  expect((await checkAndMerge(w2.$, t2, WT, b2, 'finish', [])).moved).toBe(true)
  expect(ranTests(w2).length).toBe(1)
})

test('checkAndMerge fails with git\'s error when git add fails, and commits nothing', async () => {
  const w = world({ answer: a => (a[0] === 'add' ? fail('fatal: Unable to create \'/repo/.git/index.lock\': File exists.', 128) : undefined) })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'other', detail: "symcc could not stage the work (git add): fatal: Unable to create '/repo/.git/index.lock': File exists." })
  expect(w.calls.some(c => / git commit /.test(c) || c.includes(' commit -q '))).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('checkAndMerge with a commit that fails (signing) gives git\'s error, not "no change"', async () => {
  const w = world({ answer: a => (a.includes('commit') ? fail('error: gpg failed to sign the data\nfatal: failed to write commit object', 128) : undefined) })
  w.git.changed = []
  const [b, t] = boardWith('auto', ['npm test'])
  const made: string[] = []
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', made)
  expect(r.ok).toBe(false)
  expect(r.detail).toContain('symcc could not commit the work: error: gpg failed to sign the data | fatal: failed to write commit object')
  expect(r.detail).toContain('git config commit.gpgsign false')
  expect(r.detail).not.toContain('no change')
  expect(made).toEqual([])
  expect(movedMain(w)).toBe(false)
})

test('checkAndMerge with nothing to commit (and nothing changed) still says the worker made no change', async () => {
  const w = world({ dirty: false, changed: [] })
  w.git.answer = a => (a.includes('commit') ? { exitCode: 1, stdout: 'nothing to commit, working tree clean', stderr: '' } : undefined)
  const [b, t] = boardWith('auto')
  expect(await checkAndMerge(w.$, t, WT, b)).toEqual({ ok: false, reason: 'nochange', detail: 'the worker made no change' })
})

test('checkAndMerge says the files outside the task were not undone when the undo commit fails', async () => {
  const w = world({ changed: ['src/a.ts', 'docs/x.md'] })
  w.git.answer = a => {
    if (a[0] === 'restore') return (w.git.dirty = true, ok())
    if (a.includes('commit') && a.some(x => x.includes('undo changes outside the task'))) return fail('error: gpg failed to sign the data', 128)
    return undefined
  }
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.detail.startsWith(`${outOfScopeText(['docs/x.md'], ['src/'])}. Could not undo them on the task's branch: error: gpg failed to sign the data`)).toBe(true)
  expect(r.detail).not.toContain('were undone')
})

test('checkAndMerge when bringing in main fails for another reason than a conflict gives git\'s error, not a conflict', async () => {
  const w = world({ upToDate: false, answer: a => (a.includes('merge') && a.includes('--no-edit') ? fail('error: gpg failed to sign the data\nfatal: failed to write commit object', 128) : undefined) })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.conflict).toBeUndefined()
  expect(r.detail).toContain('symcc could not bring the work up to date with main (git merge): error: gpg failed to sign the data')
  expect(r.detail).not.toContain('conflicts')
  expect(w.calls).toContain('wt: git merge --abort')
  expect(ranTests(w)).toEqual([])
  expect(w.git.main).toBe(M1)
})

test('checkAndMerge when main is locked (a stale lock file) gives git\'s error once: no retries, no extra test runs', async () => {
  let tries = 0
  const w = world({ answer: a => (a[0] === 'update-ref' ? (tries++, fail("fatal: cannot lock ref 'refs/heads/main': Unable to create '/repo/.git/refs/heads/main.lock': File exists.", 128)) : undefined) })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'other', detail: 'could not move main: a git lock file is in the way: /repo/.git/refs/heads/main.lock; if no git is running, remove it, then say "retry T-1"' })
  expect(tries).toBe(1)
  expect(ranTests(w).length).toBe(1)
  expect(w.git.main).toBe(M1)
})

test('the merge line runs turns one after another, oldest first, even when one fails; a merge into another branch waits too (one line for the whole project)', async () => {
  const w = world()
  const log: string[] = []
  let open: () => void = () => {}
  const gate = new Promise<void>(r => (open = r))
  const a = inMergeLine(w.$, 'T-1', async () => (log.push('a start'), await gate, log.push('a end'), 'a'))
  const b = inMergeLine(w.$, 'T-2', async () => (log.push('b'), Promise.reject(new Error('b broke'))))
  const c = inMergeLine(w.$, 'T-3', async () => (log.push('c'), 'c'))
  // T-4 merges into another branch: it is in the same line
  const d = inMergeLine(w.$, 'T-4', async () => (log.push('d'), 'd'))
  await turns(w, () => lineTasks(w).length === 4)
  expect(lineTasks(w)).toEqual(['T-1', 'T-2', 'T-3', 'T-4'])
  expect(log).toEqual(['a start'])
  open()
  expect(await a).toBe('a')
  await expect(b).rejects.toThrow('b broke')
  expect(await c).toBe('c')
  expect(await d).toBe('d')
  expect(log).toEqual(['a start', 'a end', 'b', 'c', 'd'])
  expect(w.files.has(LINE)).toBe(false)
})

test('checkAndMerge on a checked-out main merges around the owner\'s uncommitted changes in other files, and leaves them alone', async () => {
  const w = world({ current: 'main', status: ' M README.md\0M  docs/notes.md\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); no test command set` })
  expect(w.git.main).toBe(H1)
  // the dry run first, then the files are updated with read-tree -m -u, which keeps changes to files the merge doesn't change
  const root = w.calls.filter(c => c.startsWith('root: git '))
  expect(root.indexOf(`root: git read-tree -n -m -u ${M1} ${H1}`)).toBeLessThan(root.indexOf(`root: git read-tree -m -u ${M1} ${H1}`))
  // nothing that could throw the owner's edits away ran in their folder
  expect(root.some(c => / git (reset|checkout|stash|restore|clean|merge) /.test(c))).toBe(false)
  expect(w.git.status).toBe(' M README.md\0M  docs/notes.md\0')
})

test('checkAndMerge waits when the owner has uncommitted changes in a file the task changes, and names it', async () => {
  const w = world({ current: 'main', status: ' M src/a.ts\0 M README.md\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, detail: blockedText('main', 'T-1', { dirty: ['src/a.ts'], untracked: [] }), blocked: { dirty: ['src/a.ts'], untracked: [], ignored: [] } })
  expect(r.detail).toBe('you have uncommitted changes on main to files T-1 changes (src/a.ts); commit or stash them, and T-1 merges on its own at the next check')
  expect(movedMain(w)).toBe(false)
  expect(w.calls.some(c => c.includes('read-tree'))).toBe(false)
})

test('checkAndMerge waits when an untracked file of the owner would be overwritten by the merge', async () => {
  const w = world({ current: 'main', status: '?? src/a.ts\0?? notes.txt\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toBe('you have untracked files on main that T-1 would overwrite (src/a.ts); move, rename or commit them, and T-1 merges on its own at the next check')
  expect(movedMain(w)).toBe(false)
})

test('checkAndMerge on a checked-out main with only untracked files out of the way merges and updates the files', async () => {
  const w = world({ current: 'main', status: '?? notes.txt\0?? .symcc/board.json\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); no test command set` })
  expect(w.calls).toContain(`root: git read-tree -m -u ${M1} ${H1}`)
})

test('checkAndMerge waits and names a git-ignored file of the owner that the merge would overwrite', async () => {
  // main ignores config.local.json and the owner has a private one; the task adds an example one
  const w = world({ current: 'main', changed: ['src/config.local.json'], status: '!! src/config.local.json\0!! node_modules/\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toBe('you have git-ignored files on main that T-1 would overwrite (src/config.local.json); move or rename them, and T-1 merges on its own at the next check')
  expect(w.calls).toContain('root: git status --porcelain -z --untracked-files=all --ignored=matching')
  expect(movedMain(w)).toBe(false)
  expect(w.calls.some(c => c.includes('read-tree -m -u'))).toBe(false)
})

test('checkAndMerge waits when the merge adds a file inside a git-ignored folder of the owner', async () => {
  const w = world({ current: 'main', changed: ['src/build/out.js'], status: '!! src/build/\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toContain('git-ignored files on main that T-1 would overwrite (src/build/)')
  expect(movedMain(w)).toBe(false)
})

test('checkAndMerge merges when the owner\'s git-ignored files are not touched by the merge', async () => {
  const w = world({ current: 'main', status: '!! node_modules/\0!! config.local.json\0!! .symcc/\0!! app.log\0' })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); no test command set` })
  expect(w.calls).toContain(`root: git read-tree -m -u ${M1} ${H1}`)
})

test('mergeBlockers sorts dirty, untracked and ignored paths and skips the board folder', () => {
  const st = ' M README.md\0 M other.md\0?? src/a.ts\0!! secret.env\0!! .symcc/\0?? .symcc/board.json\0!! dist/\0'
  expect(mergeBlockers(st, ['README.md', 'src/a.ts', 'secret.env', '.symcc/board.json'], '.symcc')).toEqual({ dirty: ['README.md'], untracked: ['src/a.ts'], ignored: ['secret.env'] })
})

test('blockedText hides control characters in file names', () => {
  expect(blockedText('main', 'T-1', { dirty: [], untracked: [], ignored: ['a\nb\u001b[31m.txt'] })).toBe('you have git-ignored files on main that T-1 would overwrite (a?b?[31m.txt); move or rename them, and T-1 merges on its own at the next check')
})

test('checkAndMerge puts main back and says "not merged" when updating the files fails after main moved', async () => {
  const w = world({ current: 'main', answer: a => (a.join(' ') === `read-tree -m -u ${M1} ${H1}` ? fail("error: Entry 'src/a.ts' not uptodate. Cannot merge.", 128) : undefined) })
  const [b, t] = boardWith('auto')
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toBe('not merged: your files on main could not be updated (error: Entry \'src/a.ts\' not uptodate. Cannot merge.); main is back where it was and your files are unchanged. Fix that, then say "retry T-1"')
  expect(w.git.main).toBe(M1)
  expect(w.calls.filter(c => / git update-ref /.test(c))).toEqual([`root: git update-ref -m symcc T-1 refs/heads/main ${H1} ${M1}`, `root: git update-ref -m symcc T-1 (undone) refs/heads/main ${M1} ${H1}`])
})

test('checkAndMerge stops at the first failing test command and merges nothing', async () => {
  const w = world({}, { 'npm test': { exitCode: 2, stdout: '1 test failed', stderr: 'boom' } })
  const [b, t] = boardWith('auto', ['npm run lint', 'npm test', 'npm run e2e'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toBe('tests failed: `npm test` (exit 2). 1 test failed | boom')
  expect(r.testOutput).toContain('$ npm test (exit 2)')
  expect(r.testOutput).toContain('1 test failed')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm run lint', '/bin/sh -c npm test'])
  expect(w.git.main).toBe(M1)
})

test('checkAndMerge in mode review stops after the tests and merges nothing', async () => {
  const w = world()
  const [b, t] = boardWith('review', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: true, review: true, detail: 'checks passed; tests passed; ready for review, nothing merged yet' })
  expect(movedMain(w)).toBe(false)
})

// ---------------- a code change with no test file (tests_with_changes) ----------------

/** T-1's worker (agent ag1) finished with the files `changed`, on a board in mode auto with tests_with_changes `flag` (absent: the default). */
async function finishedWith(changed: string[], flag?: 'off' | 'ask' | 'review') {
  const w = world({ changed })
  const [b] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, flag ? { ...b, tests_with_changes: flag } : b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, t: find(await load(w.$), 'T-1')!, told: leadQueue.join('\n') }
}

// T-492 (T-452 follow-up): this is here, not in turn-complete.test.tsx, because Claude Code's turn.complete carries no
// dollar cost; a host that knows one (OpenCode) calls workerFinished with it, as this test does.
test("T-492: a hand-back kept while board.json can't be read keeps the try's dollar cost; once the board is back the check finishes it with that cost on its last run", async () => {
  const w = world({ changed: ['src/a.ts', 'src/a.test.ts'] })
  const [b] = boardWith('auto', ['npm test'], { runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  const good = w.files.get(BOARD)!
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  w.put(BOARD, '{ not json')
  await workerFinished(w.$, 'ag1', 'made the change', { reason: 'answer' }, undefined, 0.42)
  expect(w.files.get(BOARD)).toBe('{ not json')
  // the owner puts a valid board back; the regular check finishes the kept hand-back (without waiting for it)
  w.put(BOARD, good)
  const status = () => (JSON.parse(w.files.get(BOARD)!) as Board).tasks[0]!.status
  S.driving = true
  try {
    await check(w.$)
    for (let i = 0; i < 20_000 && (status() !== 'done' || finishingSet.size); i++) await Promise.resolve()
  } finally {
    S.driving = false
  }
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(tryCost(t.runs?.at(-1))).toBe(0.42)
})

test('tests_with_changes ask (the default): a code change with no test file merges and the lead is told', async () => {
  const { w, t, told } = await finishedWith(['src/a.ts'])
  expect(t.status).toBe('done')
  expect(w.git.main).toBe(H1)
  expect(told).toContain('T-1 changed code but no test')
  const asked = await finishedWith(['src/a.ts'], 'ask')
  expect(asked.t.status).toBe('done')
  expect(asked.told).toContain('T-1 changed code but no test')
})

test('tests_with_changes review: a code change with no test file waits for review instead of merging, with the note', async () => {
  const { w, t, told } = await finishedWith(['src/a.ts'], 'review')
  expect(t.status).toBe('review')
  expect(t.note).toContain('T-1 changed code but no test')
  expect(movedMain(w)).toBe(false)
  expect(told).toContain('T-1 changed code but no test')
  expect(told).toContain('is ready for review')
})

// ---------------- secret-looking files are never committed or merged (T-383) ----------------

/**
 * A fake git for a worker change of `changed` in a task with files src/ and tests/: `git restore --staged`
 * of a file takes it out of what is staged (git.changed), as real git does; `committed`: the worker already
 * committed these files itself, so they are in the branch before symcc's own commit (nothing is staged).
 */
function secretWorld(changed: string[], committed = false, deleted: string[] = [], history: string[] = []) {
  const w = world({ changed: [...changed] })
  const restored: string[] = []
  // --diff-filter=d: deleted files are not listed, as with real git
  const listed = (args: string[]) => (args.includes('--diff-filter=d') ? w.git.changed.filter(f => !deleted.includes(f)) : w.git.changed)
  w.git.answer = (args, cwd) => {
    if (cwd === WT && args[0] === 'diff' && args.includes('--cached')) return ok(committed ? '' : listed(args).join('\0'))
    // `history`: files any of the branch's commits added or changed, even ones a later commit deleted again
    if (args[0] === 'log' && args.includes('--name-only')) return ok((args.includes('--diff-filter=d') ? history.filter(f => !deleted.includes(f)) : history).join('\0'))
    if (args[0] === 'diff' && args.includes('--name-only')) return ok(listed(args).join('\0'))
    if (cwd === WT && args[0] === 'restore' && args.includes('--staged') && !args.includes('--worktree')) {
      const files = args.slice(args.indexOf('--') + 1).map(a => a.replace(/^:\(literal\)/, ''))
      restored.push(...files)
      w.git.changed = w.git.changed.filter(f => !files.includes(f))
      w.git.dirty = true
      return ok()
    }
    return undefined
  }
  return { w, restored }
}

/** T-1's worker (agent ag1) finished with `changed` (files src/ and tests/), on a board in mode auto. */
async function finishedWithSecrets(changed: string[], committed = false, { deleted = [] as string[], mode = 'auto' as 'auto' | 'review', history = [] as string[], prep = (_w: ReturnType<typeof world>) => {} } = {}) {
  const { w, restored } = secretWorld(changed, committed, deleted, history)
  // `prep`: changes the fake git before the worker finishes (e.g. makes a step fail)
  prep(w)
  const [b] = boardWith(mode, ['npm test'], { files: ['src/', 'tests/'] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  for (const f of changed) if (!deleted.includes(f)) w.put(`${WT}/${f}`, `contents of ${f}`)
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, restored, t: find(await load(w.$), 'T-1')!, told: leadQueue.join('\n') }
}

test('a change with src/a.ts and tests/.env merges src/a.ts only; the timeline and the lead name tests/.env', async () => {
  const { w, restored, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/.env'])
  expect(t.status).toBe('done')
  // taken out of what is staged before symcc's commit, so no commit (and so not main) ever holds it
  expect(restored).toEqual(['tests/.env'])
  const unstage = w.calls.findIndex(c => c.startsWith('wt: git restore --staged'))
  const commit = w.calls.findIndex(c => c.startsWith('wt: git ') && c.includes(' commit '))
  expect(unstage).toBeGreaterThan(-1)
  expect(unstage).toBeLessThan(commit)
  // never restored in the folder itself: the file stays on disk there
  expect(w.calls.some(c => c.includes('restore') && c.includes('--worktree'))).toBe(false)
  expect(w.git.changed).toEqual(['src/a.ts'])
  expect(w.git.main).toBe(H1)
  expect(t.timeline.at(-1)?.text).toContain('left out tests/.env: the name looks like a secret')
  expect(told).toContain('left out tests/.env: the name looks like a secret, so it was not committed or merged')
  // the merge removes the task's folder (worktree remove --force deletes untracked files), so the file is moved out first, and the text says where
  expect(w.calls).toContain(`mkdir -p -m 700 ${ROOT}/.symcc/left-out`)
  expect(w.files.get(`${ROOT}/.symcc/left-out/T-1/tests/.env`)).toBe('contents of tests/.env')
  expect(w.files.has(`${WT}/tests/.env`)).toBe(false)
  expect(w.files.get(`${ROOT}/.symcc/left-out/.gitignore`)).toBe('*\n')
  expect(told).toContain("(moved to .symcc/left-out/T-1/, since the task's folder is removed after the merge)")
  expect(t.timeline.at(-1)?.text).not.toContain("still in the task's folder")
})

test('*.pem, *.key and id_rsa files are left out the same way; id_rsa.pub is not', async () => {
  const { w, restored, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/cert.pem', 'tests/server.key', 'tests/id_rsa', 'tests/id_rsa.pub'])
  expect(t.status).toBe('done')
  expect(restored.sort()).toEqual(['tests/cert.pem', 'tests/id_rsa', 'tests/server.key'])
  expect(w.git.changed).toEqual(['src/a.ts', 'tests/id_rsa.pub'])
  expect(w.git.main).toBe(H1)
  expect(told).toContain('left out tests/cert.pem, tests/id_rsa, tests/server.key')
  expect(t.timeline.at(-1)?.text).toContain('left out tests/cert.pem, tests/id_rsa, tests/server.key: the name looks like a secret')
})

test('a change to a tracked .env.example (a template, not a secret) merges like any file', async () => {
  const { w, restored, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/.env.example', 'tests/config/.env.defaults'])
  expect(t.status).toBe('done')
  expect(restored).toEqual([])
  expect(w.git.changed).toEqual(['src/a.ts', 'tests/.env.example', 'tests/config/.env.defaults'])
  expect(w.git.main).toBe(H1)
  expect(told).not.toContain('left out')
  expect(t.timeline.at(-1)?.text).not.toContain('left out')
})

test('a secret-looking file the worker already committed is taken out of the branch before it merges', async () => {
  const { w, restored, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/.env'], true)
  expect(t.status).toBe('done')
  // the branch goes back to the merge base with its work staged, the file is taken out, the rest is committed again
  const reset = w.calls.findIndex(c => c === `wt: git reset -q --soft ${M1}`)
  expect(reset).toBeGreaterThan(-1)
  expect(w.calls.findIndex(c => c.startsWith('wt: git restore --staged'))).toBeGreaterThan(reset)
  expect(restored).toEqual(['tests/.env'])
  expect(w.git.changed).toEqual(['src/a.ts'])
  expect(w.git.main).toBe(w.git.head)
  expect(told).toContain('left out tests/.env')
})

test('a change with only .env.local does not merge: the task waits for the owner with a question', async () => {
  const { w, t, told } = await finishedWithSecrets(['tests/.env.local'])
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toContain('changed only files whose names look like secrets (tests/.env.local)')
  expect(t.timeline.at(-1)?.text).toContain('left out tests/.env.local')
  expect(told).toContain('tests/.env.local')
  // nothing merged, so the folder stays and the file stays in it
  expect(w.files.get(`${WT}/tests/.env.local`)).toBe('contents of tests/.env.local')
  expect(w.calls.some(c => c.includes('left-out'))).toBe(false)
})

test('a try whose earlier try already merged is done, even with a left-out secret still in its folder', async () => {
  const w = world({ dirty: false, head: H1, changed: [], answer: (args, cwd) => {
    if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
    if (cwd === WT && args[0] === 'diff' && args.includes('--cached')) return ok('tests/.env')
    if (cwd === WT && args[0] === 'restore') return ok()
    return undefined
  } })
  w.put(`${WT}/tests/.env`, 'S')
  const [b, t] = boardWith('auto', [], { attempts: 2, files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(true)
  expect(r.ask).toBeUndefined()
  expect(r.merged).toBe(H1)
  expect(r.detail).toMatch(/^already merged into main/)
  expect(r.detail).toContain('left out tests/.env')
  expect(w.files.get(`${ROOT}/.symcc/left-out/T-1/tests/.env`)).toBe('S')
})

test('deleting a tracked secret-looking file is allowed: the deletion is committed and merged', async () => {
  // main tracks tests/.env; the worker ran git rm tests/.env
  const { w, restored, t, told } = await finishedWithSecrets(['tests/.env'], false, { deleted: ['tests/.env'] })
  expect(t.status).toBe('done')
  expect(t.ask).toBeUndefined()
  expect(restored).toEqual([])
  expect(movedMain(w)).toBe(true)
  expect(w.git.main).toBe(H1)
  expect(told).not.toContain('left out')
  expect(t.timeline.at(-1)?.text).not.toContain('left out')
})

test('a task that only deletes a tracked .env in its own commit merges with its commits kept (no squash)', async () => {
  const { w, restored, t } = await finishedWithSecrets(['src/a.ts', 'tests/.env'], true, { deleted: ['tests/.env'], history: ['src/a.ts', 'tests/.env'] })
  expect(t.status).toBe('done')
  expect(restored).toEqual([])
  expect(w.calls.some(c => c.includes(' reset '))).toBe(false)
  expect(w.git.main).toBe(w.git.head)
})

test('a deletion of a secret-looking file the worker committed is not put back by taking secrets out of the branch', async () => {
  const { w, restored, t } = await finishedWithSecrets(['src/a.ts', 'tests/server.key'], true, { deleted: ['tests/server.key'] })
  expect(t.status).toBe('done')
  expect(restored).toEqual([])
  // no rewrite of the branch: the deletion stays in its commit and merges
  expect(w.calls.some(c => c.includes(' reset '))).toBe(false)
  expect(w.git.main).toBe(w.git.head)
})

test('a secret the worker committed and then deleted in a later commit is taken out of the history that merges', async () => {
  // the branch: commit tests/id_rsa, git rm it, commit src/a.ts; the net change is src/a.ts only
  const { w, restored, t } = await finishedWithSecrets(['src/a.ts'], true, { history: ['src/a.ts', 'tests/id_rsa'] })
  expect(t.status).toBe('done')
  // the branch is made one commit again from the merge base, so the commit holding the key never reaches main
  const reset = w.calls.findIndex(c => c === `wt: git reset -q --soft ${M1}`)
  expect(reset).toBeGreaterThan(-1)
  const commit = w.calls.findIndex((c, i) => i > reset && c.startsWith('wt: git ') && c.includes(' commit '))
  expect(commit).toBeGreaterThan(reset)
  // nothing to take out of the new commit: the file is gone already, and nothing is put back
  expect(restored).toEqual([])
  expect(w.git.changed).toEqual(['src/a.ts'])
  expect(w.git.main).toBe(w.git.head)
})

// ---- T-507: a failing git step while secret-looking files are kept out: nothing merges, the task fails, its folder stays ----

/** Makes the fake git answer `f` first (undefined: the fake's own answer, secretWorld's included). */
const failFirst = (w: ReturnType<typeof world>, f: (args: string[], cwd: string) => Res | undefined) => {
  const before = w.git.answer
  w.git.answer = (args, cwd) => f(args, cwd) ?? before?.(args, cwd)
}
const commitCalls = (w: ReturnType<typeof world>) => w.calls.filter(c => c.startsWith('wt: git ') && c.includes(' commit '))
const GPG = 'error: gpg failed to sign the data'
const LOCKED = "fatal: Unable to create '/repo/.git/index.lock': File exists."

test('T-507: a committed secret that cannot be recommitted without it (signing fails) fails the task: nothing merges, no tests run, the folder is kept', async () => {
  const { w, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/.env'], true, {
    // the worker committed everything itself: nothing is staged, so symcc's first commit has nothing to commit;
    // the recommit after the reset has work staged, and signing it fails
    prep: w => {
      w.git.dirty = false
      failFirst(w, a => (a.includes('commit') && w.git.dirty ? fail(`${GPG}\nfatal: failed to write commit object`, 128) : undefined))
    },
  })
  expect(w.calls).toContain(`wt: git reset -q --soft ${M1}`)
  expect(movedMain(w)).toBe(false)
  expect(w.git.main).toBe(M1)
  expect(ranTests(w)).toEqual([])
  expect(t.status).toBe('failed')
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
  expect(w.files.get(`${WT}/tests/.env`)).toBe('contents of tests/.env')
  const why = `symcc could not take files that look like secrets out of the task's branch (tests/.env): ${GPG}`
  expect(t.timeline.map(h => h.text).join('\n')).toContain(why)
  expect(told).toContain(why)
})

test('T-507: checkAndMerge names git\'s signing error and the gpgsign hint when the recommit without a committed secret fails', async () => {
  const { w } = secretWorld(['src/a.ts', 'tests/.env'], true)
  w.git.dirty = false
  failFirst(w, a => (a.includes('commit') && w.git.dirty ? fail(GPG, 128) : undefined))
  const [b, t] = boardWith('auto', ['npm test'], { files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail.startsWith(`symcc could not take files that look like secrets out of the task's branch (tests/.env): ${GPG}`)).toBe(true)
  expect(r.detail).toContain('git config commit.gpgsign false')
  expect(r.merged).toBeUndefined()
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('T-507: when the reset that takes a committed secret out fails, checkAndMerge gives git\'s error, unstages nothing and merges nothing', async () => {
  const { w, restored } = secretWorld(['src/a.ts', 'tests/.env'], true)
  failFirst(w, a => (a[0] === 'reset' ? fail(LOCKED, 128) : undefined))
  const [b, t] = boardWith('auto', ['npm test'], { files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toBe(`symcc could not take files that look like secrets out of the task's branch (tests/.env): ${LOCKED}`)
  const reset = w.calls.indexOf(`wt: git reset -q --soft ${M1}`)
  expect(reset).toBeGreaterThan(-1)
  expect(w.calls.slice(reset).some(c => c.includes('restore --staged'))).toBe(false)
  expect(restored).toEqual([])
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('T-507: when unstaging an uncommitted secret fails, checkAndMerge gives git\'s error and commits nothing', async () => {
  const { w } = secretWorld(['src/a.ts', 'tests/.env'])
  failFirst(w, (a, cwd) => (cwd === WT && a[0] === 'restore' && a.includes('--staged') ? fail(LOCKED, 128) : undefined))
  const [b, t] = boardWith('auto', ['npm test'], { files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'other', detail: `symcc could not leave out files that look like secrets (tests/.env): ${LOCKED}` })
  expect(commitCalls(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('T-507: when git diff --cached fails, checkAndMerge says it could not list the staged work and commits nothing', async () => {
  const { w } = secretWorld(['src/a.ts', 'tests/.env'])
  failFirst(w, (a, cwd) => (cwd === WT && a[0] === 'diff' && a.includes('--cached') ? fail('fatal: index file corrupt', 128) : undefined))
  const [b, t] = boardWith('auto', ['npm test'], { files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail.startsWith('symcc could not list the staged work (git diff --cached):')).toBe(true)
  expect(r.detail).toContain('fatal: index file corrupt')
  expect(commitCalls(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
})

test('T-507: when unstaging the worker\'s .scratch/ folder fails, checkAndMerge gives git\'s error and commits nothing', async () => {
  const w = world({
    answer: (a, cwd) => {
      if (cwd === WT && a[0] === 'diff' && a.includes('--cached')) return ok(['src/a.ts', 'src/a.test.ts', '.scratch/edit.py'].join('\0'))
      if (cwd === WT && a[0] === 'restore' && a.includes('--staged')) return fail(LOCKED, 128)
      return undefined
    },
  })
  const [b, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: false, reason: 'other', detail: `symcc could not leave out the worker's .scratch/ folder: ${LOCKED}` })
  expect(w.calls).toContain('wt: git restore --staged -- :(literal).scratch/edit.py')
  expect(commitCalls(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('a branch whose commits never held a secret-looking file is not rewritten', async () => {
  const { w, t } = await finishedWithSecrets(['src/a.ts'], true, { history: ['src/a.ts', 'tests/id_rsa.pub'] })
  expect(t.status).toBe('done')
  expect(w.calls.some(c => c.includes(' reset '))).toBe(false)
})

test('only secret-looking files: one question to the lead, and no "not used" line in the timeline', async () => {
  const { t } = await finishedWithSecrets(['tests/.env.local'])
  expect(t.status).toBe('waiting')
  expect(t.timeline.some(l => l.text.includes('not used'))).toBe(false)
  expect(t.timeline.filter(l => l.text.includes('left out tests/.env.local'))).toHaveLength(1)
  expect(leadQueue.filter(m => m.includes('tests/.env.local'))).toHaveLength(1)
  expect(leadQueue.join('\n')).toContain('waits for the owner')
})

test('review mode: a left-out secret in the folder is not the owner\'s edit, not in the diff, and approve says nothing about owner edits', async () => {
  const { w, restored, t, told } = await finishedWithSecrets(['src/a.ts', 'tests/.env.local'], false, { mode: 'review' })
  expect(t.status).toBe('review')
  expect(restored).toEqual(['tests/.env.local'])
  expect(t.timeline.at(-1)?.text).toContain("left out tests/.env.local: the name looks like a secret, so it was not committed or merged (still in the task's folder)")
  expect(told).toContain('left out tests/.env.local')
  // the file is still in the folder, untracked, as real git shows it
  expect(w.files.get(`${WT}/tests/.env.local`)).toBe('contents of tests/.env.local')
  w.git.wtStatus = '?? tests/.env.local\0'
  const cur = find(await load(w.$), 'T-1')!
  expect(await ownerEdits(w.$, cur, WT)).toEqual([])
  w.calls.length = 0
  await changesText(w.$, 'main', cur)
  expect(w.calls.some(c => c.includes('add -N'))).toBe(false)
  expect(w.calls.some(c => c.startsWith('wt: git diff'))).toBe(false)
  const before = ranTests(w).length
  await runTool(w.$, 'approve', { task: 'T-1' })
  const done = find(await load(w.$), 'T-1')!
  expect(done.status).toBe('done')
  expect(done.timeline.some(l => l.text.includes('owner edited'))).toBe(false)
  // no edits, and main did not move: no retest
  expect(ranTests(w).length).toBe(before)
})

test('review mode: the diff of real owner edits leaves out the secret-looking files in the folder', async () => {
  const w = await inReview({ wtStatus: ' M src/a.ts\0?? tests/.env.local\0?? src/b.md\0' })
  const cur = find(await load(w.$), 'T-1')!
  expect(await ownerEdits(w.$, cur, WT)).toEqual(['src/a.ts', 'src/b.md'])
  await changesText(w.$, 'main', cur)
  expect(w.calls).toContain('wt: git add -N -- src/b.md')
  expect(w.calls).toContain(`wt: git diff --no-color --no-ext-diff --no-renames ${M1} -- :(exclude,literal)tests/.env.local`)
})

test('the owner deleting a secret-looking file in review still counts as an edit', async () => {
  const w = await inReview({ wtStatus: ' D tests/.env\0' })
  expect(await ownerEdits(w.$, find(await load(w.$), 'T-1')!, WT)).toEqual(['tests/.env'])
})

test('only plain relative paths are moved out of the folder', () => {
  expect(isPlainRelPath('tests/.env')).toBe(true)
  for (const bad of ['', '/etc/passwd', '../.env', 'a/../../.env', 'a/./.env', 'a//.env', 'a\\..\\.env', 'a\0b']) expect(isPlainRelPath(bad)).toBe(false)
})

test('checkAndMerge with no secret-looking file leaves nothing out and says nothing about secrets', async () => {
  const { w, restored } = secretWorld(['src/a.ts', 'tests/a.test.ts'])
  const [b, t] = boardWith('auto', ['npm test'], { files: ['src/', 'tests/'] })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r).toEqual({ ok: true, merged: H1, detail: `merged into main (${H1.slice(0, 8)}); tests passed` })
  expect(restored).toEqual([])
  expect(w.calls.some(c => c.includes(' reset '))).toBe(false)
})

test('tests_with_changes off: a code change with no test file merges with nothing said about tests', async () => {
  const { w, t, told } = await finishedWith(['src/a.ts'], 'off')
  expect(t.status).toBe('done')
  expect(w.git.main).toBe(H1)
  expect(told).not.toContain('no test')
  expect(meanwhile.join('\n')).not.toContain('no test')
})

test('a docs-only change is never flagged, whatever tests_with_changes says', async () => {
  for (const flag of ['ask', 'review'] as const) {
    const { w, t, told } = await finishedWith(['src/README.md', 'src/notes.md'], flag)
    expect(t.status).toBe('done')
    expect(w.git.main).toBe(H1)
    expect(told).not.toContain('no test')
  }
  expect(untestedChange(['README.md', 'docs/guide.md', 'CHANGELOG.md'])).toBe(false)
})

test('a change with a test file is never flagged', async () => {
  for (const flag of ['ask', 'review'] as const) {
    const { t, told } = await finishedWith(['src/a.ts', 'src/a.test.ts'], flag)
    expect(t.status).toBe('done')
    expect(told).not.toContain('no test')
  }
  for (const f of ['tests/a.ts', 'test/b.js', 'src/__tests__/c.ts', 'src/c.spec.ts']) expect(untestedChange(['src/x.ts', f])).toBe(false)
  expect(untestedChange(['src/x.ts', 'docs/a.md'])).toBe(true)
})

test('only real test and docs files count, not names that just contain the letters', () => {
  for (const f of ['src/latest.ts', 'hooks/plugin/inspect.ts', 'src/special.ts', 'src/attestation.ts', 'src/contest.py', 'scripts/run-tests.sh', 'src/readme_parser.ts', 'docs/build.ts']) expect(untestedChange([f])).toBe(true)
  for (const f of ['src/a.test.ts', 'src/a_test.py', 'src/test_a.py', 'src/c.spec.ts', 'tests/x.ts', 'spec/y.rb']) expect(untestedChange([f])).toBe(false)
  for (const f of ['README.md', 'README', 'LICENSE', 'CHANGELOG.txt', 'docs/guide.mdx']) expect(untestedChange([f])).toBe(false)
  expect(untestedChange(['src/latest.ts', 'src/a.test.ts'])).toBe(false)
})

test('images, video, subtitles and non-code files under docs/ are not code', () => {
  for (const f of ['docs/architecture.svg', 'docs/video/symcc.mp4', 'docs/video/symcc_youtube.srt', 'docs/video/demo.gif', 'assets/logo.png', 'docs/notes.txt']) expect(untestedChange([f])).toBe(false)
  for (const f of ['docs/build.ts', 'src/latest.ts', 'src/readme_parser.ts', 'docs/scripts/make.py']) expect(untestedChange([f])).toBe(true)
  expect(untestedChange(['assets/logo.png', 'src/x.ts'])).toBe(true)
})

test('code with a docs-style name (Notice.tsx, license.ts) is still code', () => {
  for (const f of ['src/components/Notice.tsx', 'src/license.ts', 'lib/authors.py', 'src/changelog.ts', 'engine/core/contributing.js']) expect(untestedChange([f])).toBe(true)
  for (const f of ['README', 'README.md', 'README.txt', 'LICENSE', 'CHANGELOG.txt', 'NOTICE', 'docs/guide.mdx', 'CONTRIBUTING.rst', 'COPYING']) expect(untestedChange([f])).toBe(false)
})

test('dash, CamelCase, .Tests, Cypress and e2e test names count as tests', () => {
  for (const f of ['src/a-test.ts', 'src/a-spec.ts', 'src/FooTest.java', 'Foo.Tests/FooTests.cs', 'Foo.Test/Bar.cs', 'cypress/e2e/a.cy.ts', 'src/a.cy.js', 'e2e/login.ts', 'src/Test.java']) expect(isTestFile(f)).toBe(true)
  for (const f of ['src/latest.ts', 'src/Contest.py', 'src/inspect.ts', 'scripts/run-tests.sh', 'src/LATEST.ts', 'src/Attestation.java', 'src/protest-x.ts']) expect(isTestFile(f)).toBe(false)
  expect(untestedChange(['src/Foo.java', 'src/FooTest.java'])).toBe(false)
})

test('UITests / APITests-style names and an e2e name part count as tests', () => {
  for (const f of ['MyAppUITests/LoginUITests.swift', 'src/APITests.ts', 'src/IOTest.java', 'src/ABTest.java', 'src/login.e2e.ts', 'src/login_e2e.py', 'src/login-e2e.ts']) expect(isTestFile(f)).toBe(true)
  for (const f of ['src/latest.ts', 'src/Contest.py', 'src/inspect.ts', 'scripts/run-tests.sh', 'src/LATEST.ts', 'src/LOGINTEST.ts', 'src/e2etools.ts']) expect(isTestFile(f)).toBe(false)
  expect(untestedChange(['MyApp/Login.swift', 'MyAppUITests/LoginUITests.swift'])).toBe(false)
})

// ---------------- approve and reject ----------------

/** A world where T-1 waits in review: its work is committed (h1) in its worktree and the board is saved. */
async function inReview(g: Partial<Git> = {}, tests: Record<string, Res> = {}, test_commands = ['npm test'], extra: Partial<BoardTask> = {}) {
  const w = world({ dirty: false, head: H1, ...g }, tests)
  const [b] = boardWith('review', test_commands, extra)
  await saveBoard(w.$, patchTask(b, 'T-1', { status: 'review', note: 'ready for review' }, ISO))
  w.put(`${WT}/.git`, 'gitdir: x')
  return w
}

test('approve merges a task in review, without running the tests again when main did not move', async () => {
  const w = await inReview()
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe(`T-1 approved and merged: merged into main (${H1.slice(0, 8)}); approved by the owner`)
  expect(w.git.main).toBe(H1)
  expect(ranTests(w)).toEqual([])
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  // its folder and branch are cleaned up
  expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
  expect(w.calls).toContain(`root: git update-ref -d refs/heads/symcc/T-1 ${TIP}`)
})

// T-493: `git branch -d` checked the owner's HEAD, not the branch the task merged into, so a task merged into a branch
// that isn't checked out (here main, while the owner is on "other") kept its branch.
test('after a merge into a branch that is not checked out, the task branch is deleted when its work is in that branch', async () => {
  const w = await inReview({ current: 'other' })
  await runTool(w.$, 'approve', { task: 'T-1' })
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(w.calls).toContain(`root: git merge-base --is-ancestor ${TIP} refs/heads/main`)
  expect(w.calls).toContain(`root: git update-ref -d refs/heads/symcc/T-1 ${TIP}`)
  expect(w.calls.some(c => c.includes('git branch -d'))).toBe(false)
})

test('after a merge, a task branch with work not in its target is kept', async () => {
  const w = await inReview({ tipMerged: false })
  await runTool(w.$, 'approve', { task: 'T-1' })
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(w.calls.some(c => c.includes('update-ref -d'))).toBe(false)
})

/** A world with T-1 done (merged into main) and its branch left over, as the regular check (cleanupMerged) finds it. */
async function leftOver(g: Partial<Git> = {}) {
  const w = world({ dirty: false, head: H1, current: 'other', ...g, answer: (args, cwd) => (args[0] === 'branch' && args[1] === '--merged' ? ok('main\nsymcc/T-1\nother') : g.answer?.(args, cwd)) })
  const [b] = boardWith('auto')
  const done = patchTask(b, 'T-1', { status: 'done', merged: H1 }, ISO)
  await saveBoard(w.$, done)
  return { w, b: done }
}

test('the regular check deletes a merged task branch whose target is not checked out', async () => {
  const { w, b } = await leftOver()
  await cleanupMerged(w.$, b)
  expect(w.calls).toContain(`root: git merge-base --is-ancestor ${TIP} refs/heads/main`)
  expect(w.calls).toContain(`root: git update-ref -d refs/heads/symcc/T-1 ${TIP}`)
  expect(w.calls.some(c => c.includes('git branch -d'))).toBe(false)
})

test('the regular check keeps a task branch with work not in its target, or one still checked out in a folder', async () => {
  const notIn = await leftOver({ tipMerged: false })
  await cleanupMerged(notIn.w.$, notIn.b)
  expect(notIn.w.calls.some(c => c.includes('update-ref -d'))).toBe(false)
  const out = await leftOver({ answer: args => (args[0] === 'worktree' && args[1] === 'list' ? ok(`worktree ${WT}\nHEAD ${TIP}\nbranch refs/heads/symcc/T-1\n`) : undefined) })
  await cleanupMerged(out.w.$, out.b)
  expect(out.w.calls.some(c => c.includes('update-ref -d'))).toBe(false)
})

test('a task branch that moved after the check is not deleted', async () => {
  // the branch is read at TIP and found merged, but by the delete it points elsewhere: update-ref -d with the old tip refuses
  const w = world({ dirty: false, head: H1 })
  const moved = { tip: TIP, answer: (args: string[]) => (args[0] === 'update-ref' && args[1] === '-d' ? fail("cannot lock ref 'refs/heads/symcc/T-1'") : undefined) }
  Object.assign(w.git, moved)
  expect(await deleteMergedBranch(w.$, 'symcc/T-1', 'main')).toBe(false)
  expect(w.calls).toContain(`root: git update-ref -d refs/heads/symcc/T-1 ${TIP}`)
})

test('approve when main moved runs the tests again; failing, nothing merges and the task gets a new try', async () => {
  const w = await inReview({ upToDate: false }, { 'npm test': { exitCode: 1, stdout: 'FAIL a.test', stderr: '' } })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe('T-1 approved, but not merged: tests failed: `npm test` (exit 1). FAIL a.test (see the board for what happens next)')
  expect(w.git.main).toBe(M1)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.test_tries).toBe(1)
  expect(t.test_output).toContain('FAIL a.test')
  // T-806: an approve is not a try of its own: its failed line carries no reason, the same as the old text read by the doctor
  const line = t.timeline.find(h => h.text.includes('tests failed'))!
  expect(line.reason).toBe(undefined)
})

test('approve that is blocked by the owner\'s uncommitted changes in a file it changes keeps the task in review, waiting for that file', async () => {
  const w = await inReview({ current: 'main', status: ' M src/a.ts\0' })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe('T-1 was not merged and stays in review: you have uncommitted changes on main to files T-1 changes (src/a.ts); commit or stash them, and T-1 merges on its own at the next check.')
  expect(out).not.toContain('retry')
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.note).toBe('waiting for your files on main: src/a.ts; commit or stash them')
  expect((t as BoardTask).live?.merge_wait).toEqual({ dirty: ['src/a.ts'], untracked: [], ignored: [] })
  expect(w.git.main).toBe(M1)
  // once the file is committed, approving again only merges it
  w.git.status = ''
  expect(await runTool(w.$, 'approve', { task: 'T-1' })).toBe(`T-1 approved and merged: merged into main (${H1.slice(0, 8)}); approved by the owner`)
  t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect((t as BoardTask).live?.merge_wait).toBeUndefined()
})

test('approve with no edits since review adds no "owner edited" line', async () => {
  const w = await inReview({}, {}, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  await runTool(w.$, 'approve', { task: 'T-1' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(ranTests(w)).toEqual([])
  expect(t.timeline.some(l => l.text.includes('owner edited'))).toBe(false)
})

test('approve after the owner edited files in the folder runs the tests again and commits the edits with the task', async () => {
  const w = await inReview({ dirty: true, wtStatus: ' M src/a.ts\0?? src/b.md\0' }, {}, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe(`T-1 approved and merged: merged into main (${H3.slice(0, 8)}); approved by the owner; tests passed`)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(w.git.main).toBe(H3)
  // committed in the task's folder with the task's own message (and trailers)
  const commit = w.calls.find(c => c.startsWith('wt: git ') && c.includes(' commit '))!
  expect(commit).toContain('T-1: Do it')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H3)
  expect(t.timeline.map(h => h.text)).toContain('owner edited files before approving: src/a.ts, src/b.md')
})

test('a typed "cd web && npm test" is one test command, run as one shell line in the task\'s folder', async () => {
  const cmds = ['cd web && npm test']
  const w = await inReview({ upToDate: false }, {}, cmds)
  const runs: { argv: string[]; cwd?: string }[] = []
  const fake = w.$
  const run = fake.run
  fake.run = (argv, o) => (argv[0] === '/bin/sh' && runs.push({ argv: [...argv], cwd: o?.cwd }), run(argv, o))
  await runTool(w.$, 'approve', { task: 'T-1' })
  // one shell runs the whole line, so the cd takes effect for npm test
  expect(runs).toEqual([{ argv: ['/bin/sh', '-c', 'cd web && npm test'], cwd: WT }])
})

test('a commit of the owner newer than the reviewed one also makes approve run the tests again', async () => {
  const w = await inReview({ head: H3, answer: (a, cwd) => (cwd === WT && a[0] === 'diff' && a.includes(`${H1}..${H3}`) ? ok('src/c.ts\0') : undefined) }, {}, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  await runTool(w.$, 'approve', { task: 'T-1' })
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.timeline.map(h => h.text)).toContain('owner edited files before approving: src/c.ts')
})

test('T-596: while an approve runs its tests the task in review does not need the owner (listed with the running tasks, its step on the badge); once it failed it needs them again', async () => {
  const tests = { 'npm test': { exitCode: 1, stdout: 'FAIL b.test', stderr: '' } }
  const w = await inReview({ dirty: true, wtStatus: ' M src/a.ts\0' }, tests, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  let during: BoardTask | undefined
  const run = w.$.run
  w.$.run = async (argv, o) => {
    if (argv[0] === '/bin/sh' && !during) during = find(await load(w.$), 'T-1')
    return run(argv, o)
  }
  await runTool(w.$, 'approve', { task: 'T-1' })
  const mid = during!
  expect(mid.status).toBe('review')
  const at = Date.parse(mid.live!.checking!.at)
  expect(approveRunning(mid, at)).toBe(true)
  expect(needsYou(mid, at)).toBe(false)
  expect(panelSections([mid], at, 0).needsYou).toEqual([])
  expect(panelSections([mid], at, 0).doing.map(t => t.id)).toEqual(['T-1'])
  expect(statusBadge(mid, at).text).toBe(`${STEP_ICON[mid.live!.checking!.step]} ${STEP_WORD[mid.live!.checking!.step]}`)
  expect(statusCounts([mid], ['doing', 'review'], at)).toEqual(['1 doing'])
  // the approve failed (tests): its step is cleared and it is back under NEEDS YOU, "ready for review"
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.live?.checking).toBeUndefined()
  expect(needsYou(t, at)).toBe(true)
  expect(panelSections([t], at, 0).needsYou.map(x => x.id)).toEqual(['T-1'])
  expect(statusBadge(t, at).text).toBe('◆ ready for review')
})

test('approve whose edits fail the tests keeps the task in review with the output; approving again tests again', async () => {
  const tests = { 'npm test': { exitCode: 1, stdout: 'FAIL b.test', stderr: '' } }
  const w = await inReview({ dirty: true, wtStatus: ' M src/a.ts\0' }, tests, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe('T-1 was not merged and stays in review: tests failed: `npm test` (exit 1). FAIL b.test. Fix the files in .symcc/worktrees/T-1, then approve it again (the tests run again).')
  expect(w.git.main).toBe(M1)
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.test_tries ?? 0).toBe(0)
  expect(t.test_output).toContain('FAIL b.test')
  expect(t.note).toMatch(/^approved, but your edits fail the tests/)
  // the edits are committed now (and saved as the task's newest commit); a second approve still tests them
  expect(t.runs!.at(-1)!.commits).toEqual([H1, H3])
  tests['npm test'] = ok()
  const again = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(again).toBe(`T-1 approved and merged: merged into main (${H3.slice(0, 8)}); approved by the owner; tests passed`)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c npm test'])
  t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.test_output).toBeUndefined()
})

test('approve with an owner edit outside the task keeps the edit and the task in review; once the file is allowed, approving again merges it', async () => {
  // the owner edited docs/x.md (outside the task's src/) in the task's folder
  const w = await inReview({ dirty: true, wtStatus: ' M docs/x.md\0', changed: ['src/a.ts', 'docs/x.md'] }, {}, ['npm test'], { runs: [{ started: ISO, commits: [H1] }] })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe(`T-1 was not merged and stays in review: ${outOfScopeText(['docs/x.md'], ['src/'])}.`)
  expect(out).toBe("T-1 was not merged and stays in review: changed files outside the task (docs/x.md); allowed: src/. To fix: add them to files with change, or split the task. Adding them with change sends the task back to work with these edits kept, and it comes back to review, where you approve it again.")
  // nothing was undone: no restore, no undo commit; the edit is committed on the branch and still in the folder
  expect(w.calls.some(c => c.startsWith('wt: git restore'))).toBe(false)
  expect(w.calls.some(c => c.includes('undo changes outside the task'))).toBe(false)
  expect(w.git.head).toBe(H3)
  expect(w.git.changed).toEqual(['src/a.ts', 'docs/x.md'])
  expect(w.git.main).toBe(M1)
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.note).toMatch(/^approved, but not merged: changed files outside the task/)
  // the owner allows the file (the task's files now include it; it stays in review), then approves again: the edit merges
  await saveBoard(w.$, patchTask(await load(w.$), 'T-1', { files: ['src/', 'docs/x.md'] }, ISO))
  const again = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(again).toContain('T-1 approved and merged: merged into main')
  expect(w.git.main).toBe(H3)
  t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H3)
})

test('the diff of a task in review shows its folder as it is now, with the owner\'s edits, and says so', async () => {
  const stat = ' src/a.ts | 3 ++-\n src/b.md | 2 ++\n 2 files changed, 4 insertions(+), 1 deletion(-)\n'
  const w = await inReview({
    wtStatus: ' M src/a.ts\0?? src/b.md\0',
    answer: (a, cwd) => {
      if (cwd !== WT || a[0] !== 'diff') return undefined
      if (a.some(x => x.startsWith('--stat'))) return ok(stat)
      return ok('diff --git a/src/b.md b/src/b.md\n+new line')
    },
  })
  const files = await changedFiles(w.$, 'main', find(await load(w.$), 'T-1')!)
  expect(files).toEqual([{ file: 'src/a.ts', added: 2, removed: 1, edited: true }, { file: 'src/b.md', added: 2, removed: 0, edited: true }])
  expect(statText('T-1', files).split('\n')[0]).toBe('T-1 changes 2 files (+4 -1) (includes your edits):')
  // the new file is marked to add, and the diff is of the folder against where it left main
  expect(w.calls).toContain('wt: git add -N -- src/b.md')
  expect(w.calls).toContain(`wt: git diff --no-color --no-ext-diff --no-renames --stat=1000,800 ${M1}`)
  const text = await changesText(w.$, 'main', find(await load(w.$), 'T-1')!, 'src/b.md')
  expect(text).toBe('(includes your edits)\ndiff --git a/src/b.md b/src/b.md\n+new line')
})

test('with no edits the diff of a task in review is its branch against main, as before', async () => {
  const w = await inReview()
  const text = await changesText(w.$, 'main', find(await load(w.$), 'T-1')!)
  expect(text).toBe('')
  expect(w.calls).toContain('root: git diff --no-color --no-ext-diff --no-renames main...symcc/T-1')
  expect(w.calls.some(c => c.startsWith('wt: git diff'))).toBe(false)
})

test('approve of a task that is not in review is refused and changes nothing', async () => {
  const w = world()
  await saveBoard(w.$, boardWith('review')[0])
  const before = w.files.get(BOARD)
  const err = await runTool(w.$, 'approve', { task: 'T-1' }).then(() => null, (e: Error) => e.message)
  expect(err).toBe('T-1 is not ready for review (it is doing); only a task in review can be approved')
  expect(w.files.get(BOARD)).toBe(before)
  expect(w.calls.some(c => / git /.test(c))).toBe(false)
})

test('reject sends a task in review back to "todo" with the reason, and merges nothing', async () => {
  const w = await inReview()
  const out = await runTool(w.$, 'reject', { task: 'T-1', reason: 'the name is wrong' })
  expect(out).toBe('T-1 rejected: back to "todo"; a fresh worker picks it up with the reason')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.note).toBe('rejected: the name is wrong')
  expect(t.timeline.at(-1)?.text).toBe('try 1  review → to do  · you rejected it: the name is wrong')
  // only looking: nothing committed, merged or moved
  expect(w.calls.filter(c => / git /.test(c))).toEqual(['root: git symbolic-ref --short -q HEAD'])
  expect(w.git.main).toBe(M1)
})

test('reject with no reason is refused and the task stays in review', async () => {
  const w = await inReview()
  const err = await runTool(w.$, 'reject', { task: 'T-1', reason: '  ' }).then(() => null, (e: Error) => e.message)
  expect(err).toBe('give a reason for rejecting, so the next worker knows what to fix')
  expect(find(await load(w.$), 'T-1')!.status).toBe('review')
})

// ---------------- other tools while a task is being approved ----------------

/** Approves T-1 (in review); `during` runs once, right after the first command that matches `when` (by default: moving main). */
async function approving(during: (w: ReturnType<typeof world>) => Promise<unknown>, when: RegExp = /git update-ref/) {
  const w = await inReview()
  let done = false
  const said: unknown[] = []
  let removedDuring = false
  w.onRun(async cmd => {
    if (done || !when.test(cmd)) return
    done = true
    said.push(await during(w).catch((e: Error) => `error: ${e.message}`))
    removedDuring = w.calls.some(c => c.includes('worktree remove'))
  })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  return { w, out, said, removedDuring, t: find(await load(w.$), 'T-1')! }
}

test('reject, drop, retry, change and ask during an approve are refused; the merge goes on and the task ends done', async () => {
  const tries: [string, Record<string, unknown>][] = [
    ['reject', { task: 'T-1', reason: 'wrong' }],
    ['drop', { task: 'T-1' }],
    ['retry', { task: 'T-1' }],
    ['change', { task: 'T-1', title: 'Something else' }],
    ['ask', { task: 'T-1', question: 'more?' }],
  ]
  for (const [tool, args] of tries) {
    const { w, out, said, removedDuring, t } = await approving(w => runTool(w.$, tool, args), /git merge-base/)
    expect(String(said[0]).replace(/^error: /, '')).toBe('T-1 is being merged; wait a moment')
    expect(removedDuring).toBe(false)
    expect(out).toBe(`T-1 approved and merged: merged into main (${H1.slice(0, 8)}); approved by the owner`)
    expect(w.git.main).toBe(H1)
    expect(t.status).toBe('done')
    expect(t.title).toBe('Do it')
    expect(t.merged).toBe(H1)
  }
})

test('the folder of a task being approved is not removed until the approve is done with it', async () => {
  let removed: boolean | undefined
  const { w, t } = await approving(async w => {
    removed = await removeWorktree(w.$, 'T-1', WT)
  })
  expect(removed).toBe(false)
  expect(t.status).toBe('done')
  // only the approve's own cleanup, after the merge, removed it
  expect(w.calls.filter(c => c.includes('worktree remove --force'))).toEqual([`root: git worktree remove --force ${WT}`])
})

test('a merged approve always ends done with its merge commit, even when the task was paused meanwhile', async () => {
  const { w, out, t } = await approving(async w => {
    // the change comes too late: main has just moved
    await change(w.$, x => patchTask(x, 'T-1', { status: 'paused', note: 'paused' }, ISO))
  }, /git read-tree|git update-ref/)
  expect(w.git.main).toBe(H1)
  expect(out).toBe(`T-1 was merged into main (${H1.slice(0, 8)}) before it was paused; it is done`)
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(t.timeline.at(-1)?.text).toBe('try 1  paused → done  · it was paused while being merged, too late: the work was already merged, so it stays done')
})

// ---------------- a task dropped, paused or changed while its work is checked ----------------

/**
 * A world where T-1's worker (agent ag1) has just finished, with `test_commands`; `during` runs once,
 * right after the first command that matches `when` (by default: the first test command).
 */
async function finishing(during: (w: ReturnType<typeof world>) => Promise<unknown>, tests: Record<string, Res> = {}, when: RegExp = /^\/bin\/sh -c /) {
  const w = world({}, tests)
  const [b] = boardWith('auto', ['npm test'], { timeline: hist('created by the lead', 'try 1: an earlier line') })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  let done = false
  const said: unknown[] = []
  w.onRun(async cmd => {
    if (done || !when.test(cmd)) return
    done = true
    said.push(await during(w).catch((e: Error) => `error: ${e.message}`))
  })
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, said, t: find(await load(w.$), 'T-1')! }
}

test('a task dropped while its tests run is not merged, stays dropped, and its folder goes only after the check', async () => {
  let removedDuring = false
  const { w, said, t } = await finishing(async w => {
    const out = await runTool(w.$, 'drop', { task: 'T-1', reason: 'not needed' })
    removedDuring = w.calls.some(c => c.includes('worktree remove'))
    return out
  })
  expect(said[0]).toBe('T-1 dropped; T-1 is being tested and merged, so that stops before the merge (if the merge already happened, it stays done)')
  expect(removedDuring).toBe(false)
  expect(movedMain(w)).toBe(false)
  expect(w.git.main).toBe(M1)
  expect(t.status).toBe('dropped')
  expect(t.note).toBe('not needed')
  expect(t.timeline.slice(0, 2).map(h => h.text)).toEqual(['created by the lead', 'try 1: an earlier line'])
  expect(t.timeline.some(h => h.text.includes('not used'))).toBe(false)
  expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
})

test('a task dropped while its tests fail does not go back to "todo" for a new try', async () => {
  const { w, t } = await finishing(w => runTool(w.$, 'drop', { task: 'T-1' }), { 'npm test': { exitCode: 1, stdout: 'FAIL a.test', stderr: '' } })
  expect(t.status).toBe('dropped')
  expect(t.test_tries ?? 0).toBe(0)
  expect(w.git.main).toBe(M1)
  expect(leadQueue.join('\n')).not.toMatch(/retrying/)
})

test('a task paused while its tests run is not merged and stays paused, its folder kept', async () => {
  const { w, said, t } = await finishing(w => runTool(w.$, 'pause', { task: 'T-1' }))
  expect(String(said[0])).toMatch(/^T-1 paused; T-1 is being tested and merged/)
  expect(t.status).toBe('paused')
  expect(w.git.main).toBe(M1)
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
  expect(t.timeline.some(h => h.text.includes('not used'))).toBe(false)
})

test('a change while the task is being checked is refused, and the check goes on', async () => {
  const { w, said, t } = await finishing(w => runTool(w.$, 'change', { task: 'T-1', title: 'Something else' }))
  expect(said[0]).toBe('error: T-1 is being tested and merged; try again in a moment')
  expect(t.title).toBe('Do it')
  expect(t.status).toBe('done')
  expect(w.git.main).toBe(H1)
  expect(t.timeline.slice(0, 2).map(h => h.text)).toEqual(['created by the lead', 'try 1: an earlier line'])
})

/** T-440: from now on the fake git has no branch main (deleted by the owner): rev-parse of it fails as git does. */
const deleteMain = (w: ReturnType<typeof world>) => {
  w.git.answer = args => {
    const s = args.join(' ')
    if (s === 'rev-parse --verify -q refs/heads/main') return fail('', 1)
    if (s === 'rev-parse refs/heads/main') return fail("fatal: ambiguous argument 'refs/heads/main': unknown revision", 128)
    return undefined
  }
}

/** T-440: task `t` waits with the "branch main is gone" question, its work kept: not failed, no failed try counted. */
const waitsForGoneMain = (w: ReturnType<typeof world>, t: BoardTask) => {
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toMatch(/^branch main is gone: merge into \S+ instead\?$/)
  expect(t.timeline.at(-1)?.text).toMatch(/waiting for you \(branch gone\)  · not merged: branch main is gone; asked you/)
  expect(t.test_tries ?? 0).toBe(0)
  expect(movedMain(w)).toBe(false)
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
  expect(leadQueue.join('\n')).toMatch(/can't be merged: the branch it merges into, main, is gone/)
  expect(leadQueue.join('\n')).not.toMatch(/checking failed|was not merged/)
}

test('T-440: a target branch already gone when the worker hands back: the task waits with the branch-gone question', async () => {
  const w = world()
  deleteMain(w)
  const [b] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  waitsForGoneMain(w, find(await load(w.$), 'T-1')!)
  expect(ranTests(w)).toEqual([])
})

test('T-440: a target branch deleted while the tests run: the task waits with the branch-gone question at merge, not failed', async () => {
  const { w, t } = await finishing(async w => deleteMain(w))
  // the tests did run; the branch went during them
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  waitsForGoneMain(w, t)
})

test('T-440: a target branch deleted while an approve runs its tests: the task waits with the branch-gone question', async () => {
  // main moved since review, so the tests run again
  const w = await inReview({ upToDate: false })
  let done = false
  w.onRun(async cmd => {
    if (done || !/^\/bin\/sh -c /.test(cmd)) return
    done = true
    deleteMain(w)
  })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(String(out)).toMatch(/is gone; it now waits for your answer/)
  waitsForGoneMain(w, find(await load(w.$), 'T-1')!)
})

/** T-1893: a world whose fake git has only the branch main; T-1 is saved with `extra` (status todo unless given). */
async function onlyMainWorld(extra: Partial<BoardTask> = {}) {
  const w = world({
    answer: args => {
      const s = args.join(' ')
      if (s === 'for-each-ref --format=%(refname:short) refs/heads') return ok('main\n')
      if (s.startsWith('rev-parse --verify -q refs/heads/')) return s === 'rev-parse --verify -q refs/heads/main' ? ok('x') : fail('', 1)
      return undefined
    },
  })
  const [b] = boardWith('auto', [], { status: 'todo', ...extra })
  await saveBoard(w.$, b)
  return w
}

/** T-1893: T-1 waits with the question waitIfBranchGone asks when its branch feature-x is gone. */
const waitsForGoneFeature = (): Partial<BoardTask> => {
  const q = goneBranchQuestion('feature-x', 'main')
  return { status: 'waiting', merge_into: 'feature-x', note: 'waiting for you', ask: makeAsk('symcc', q, ISO, { options: goneBranchOptions('feature-x', 'main') }) }
}

test('T-1893: answering yes to the branch-gone question moves the task to the offered branch', async () => {
  const w = await onlyMainWorld(waitsForGoneFeature())
  const out = await runTool(w.$, 'change', { task: 'T-1', answer: 'Yes, merge into main' })
  expect(String(out)).toMatch(/merges into main/)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.merge_into).toBe('main')
})

test('T-1893: answering no to the branch-gone question keeps the gone branch as merge_into', async () => {
  const w = await onlyMainWorld(waitsForGoneFeature())
  await runTool(w.$, 'change', { task: 'T-1', answer: "No, I'll bring back feature-x" })
  expect(find(await load(w.$), 'T-1')!.merge_into).toBe('feature-x')
})

test('T-1893: change with merge_into a branch that does not exist is refused, listing the branches, and changes nothing', async () => {
  const w = await onlyMainWorld()
  const before = find(await load(w.$), 'T-1')!
  const out = await runTool(w.$, 'change', { task: 'T-1', merge_into: 'nope' }).then(() => '', (e: Error) => e.message)
  expect(out).toMatch(/'nope' is not a branch in this project/)
  expect(out).toMatch(/e\.g\. main/)
  const t = find(await load(w.$), 'T-1')!
  expect(t.merge_into).toBe(before.merge_into)
  expect(t.status).toBe('todo')
  expect(t.timeline.length).toBe(before.timeline.length)
})

test('T-1893: change with merge_into an existing branch saves it', async () => {
  const w = await onlyMainWorld()
  await runTool(w.$, 'change', { task: 'T-1', merge_into: 'main' })
  expect(find(await load(w.$), 'T-1')!.merge_into).toBe('main')
})

test('a drop seen only after the merge keeps the task done, with a line saying the drop came too late', async () => {
  const { w, t } = await finishing(w => runTool(w.$, 'drop', { task: 'T-1' }), {}, /git update-ref/)
  expect(w.git.main).toBe(H1)
  expect(t.status).toBe('done')
  expect(t.timeline.slice(0, 2).map(h => h.text)).toEqual(['created by the lead', 'try 1: an earlier line'])
  expect(t.timeline.at(-1)?.text).toBe('try 1  dropped → done  · it was dropped while being merged, too late: the work was already merged, so it stays done')
})

// ---------------- symcc or the board turned off while a task is being checked ----------------

/** Turns symcc off and gives back its reply; symcc is on again for the next test. */
async function turnOff(w: ReturnType<typeof world>) {
  try {
    return await setSymcc(w.$, false)
  } finally {
    S.enabledNow = true
  }
}

test('symcc turned off while a finished task\'s tests run: not merged, back to todo, files kept', async () => {
  const { w, said, t } = await finishing(turnOff)
  expect(String(said[0])).toMatch(/T-1 was being tested and merged and went back to todo/)
  expect(movedMain(w)).toBe(false)
  expect(w.git.main).toBe(M1)
  expect(t.status).toBe('todo')
  expect(t.note).toMatch(/symcc was disabled/)
  expect(t.timeline.some(h => h.text.includes('symcc was disabled while its work was being checked; nothing merged, its files are kept'))).toBe(true)
  expect(t.timeline.some(h => h.text.includes('not used'))).toBe(false)
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
})

test('the board turned off while a finished task\'s tests run: not merged, back to todo', async () => {
  const { w, said, t } = await finishing(w => setBoardMode(w.$, 'paused', 'you'))
  expect(String(said[0])).toMatch(/T-1 was being tested and merged and went back to todo/)
  expect(w.git.main).toBe(M1)
  expect(t.status).toBe('todo')
  expect(t.timeline.some(h => h.text.includes('the board was paused while its work was being checked; nothing merged, its files are kept'))).toBe(true)
})

test('symcc turned off during an approve: not merged, stays in review', async () => {
  const { w, out, said, t } = await approving(turnOff, /git merge-base/)
  expect(String(said[0])).toMatch(/T-1 was already merging and stayed in review/)
  expect(movedMain(w)).toBe(false)
  expect(w.git.main).toBe(M1)
  expect(out).toBe('T-1 was not merged and stays in review: symcc was disabled while it was being merged. Approve it again.')
  expect(t.status).toBe('review')
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → review  · handed back; prep passed')
})

test('the board turned off during an approve: not merged, stays in review', async () => {
  const { w, said, t } = await approving(w => setBoardMode(w.$, 'paused', 'you'), /git merge-base/)
  expect(String(said[0])).toMatch(/T-1 was already merging and stayed in review/)
  expect(w.git.main).toBe(M1)
  expect(t.status).toBe('review')
})

test('symcc turned off only after the merge keeps the task done, with a line saying the off came too late', async () => {
  const { w, t } = await finishing(turnOff, {}, /git update-ref/)
  expect(w.git.main).toBe(H1)
  expect(t.status).toBe('done')
  expect(t.timeline.at(-1)?.text).toBe('try 1  to do → done  · symcc was disabled while it was being merged, too late: the work was already merged, so it stays done')
})

test('the board turned off only after an approve\'s merge keeps the task done, with a "too late" line', async () => {
  const { w, out, t } = await approving(w => setBoardMode(w.$, 'paused', 'you'))
  expect(w.git.main).toBe(H1)
  expect(out).toBe(`T-1 was merged into main (${H1.slice(0, 8)}) before the board was paused; it is done`)
  expect(t.status).toBe('done')
  expect(t.timeline.at(-1)?.text).toBe('try 1: the board was paused while it was being merged, too late: the work was already merged, so it stays done')
})

// ---------------- symcc or the board turned back on (T-213) ----------------

/**
 * A world where work can start: this session drives the board, startup is done, and agent.spawn is
 * recorded (each spawn gets a new agent id). The board is in auto mode with T-1 "doing" and a live worker (ag1).
 */
async function liveWorld() {
  const w = world()
  S.me = 'me'
  const spawned: string[] = []
  const x = w.$
  x.agents.spawn = async e => (spawned.push(String(e.name)), { agentId: `ag${spawned.length + 1}` })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  const [b] = boardWith('auto', [], { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  workers.clear()
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  S.startupDone = true
  S.driving = true
  return { w, spawned }
}

/** Lets the `void pump($)` started by setSymcc or setBoardMode run to its end (no clock: only promise turns). */
async function settle(w: ReturnType<typeof world>, done: () => boolean) {
  // a queued worker starts as at a turn's start or end (T-391)
  for (let i = 0; i < 5000 && !(done() && !w.files.has(LOCK)); i++) await (queuedStarts() ? drainStarts(w.$) : Promise.resolve())
  expect(done()).toBe(true)
  // a few more turns, so the board write that records the new agent has finished too
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

const workerOn = (id: string) => [...workers.values()].some(x => x.task === id)

/** Puts the shared plugin state back as the other tests expect it. */
function cleanUp() {
  workers.clear()
  S.startupDone = false
  S.driving = false
  S.enabledNow = true
}

test('/symcc-disable then /symcc-enable: the reply names the mode, the lead is told once, and T-1 gets a new worker', async () => {
  const { w, spawned } = await liveWorld()
  try {
    await setSymcc(w.$, false)
    expect(find(await load(w.$), 'T-1')!.status).toBe('todo')
    expect(workerOn('T-1')).toBe(false)
    const on = await setSymcc(w.$, true)
    expect(on.startsWith('symcc is enabled, in mode auto')).toBe(true)
    await settle(w, () => workerOn('T-1'))
    expect(leadQueue.filter(m => m.includes('You are the lead again; the board is in mode auto')).length).toBe(1)
    expect(spawned.length).toBe(1)
    expect(spawned[0]).toContain('T-1')
    expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
  } finally {
    cleanUp()
  }
})

test('/symcc-enable when symcc is already enabled says "already enabled" and tells the lead nothing new', async () => {
  const { w, spawned } = await liveWorld()
  try {
    await setSymcc(w.$, false)
    await setSymcc(w.$, true)
    await settle(w, () => workerOn('T-1'))
    const told = leadQueue.length
    const again = await setSymcc(w.$, true)
    expect(again.startsWith('symcc is already enabled, in mode auto merge: ')).toBe(true)
    for (let i = 0; i < 200; i++) await Promise.resolve()
    expect(leadQueue.length).toBe(told)
    // T-1 already has its worker: no second one
    expect(spawned.length).toBe(1)
  } finally {
    cleanUp()
  }
})

test('T-1129: an errand whose files name a folder outside the project starts its worker with those files; an investigation gets none', async () => {
  for (const [kind, want] of [['errand', ['/Users/me/Desktop/talk/']], ['investigation', undefined]] as const) {
    const { w } = await liveWorld()
    const starts: { files?: string[]; prompt: string }[] = []
    w.$.agents.spawn = async e => (starts.push(e as { files?: string[]; prompt: string }), { agentId: `ag${starts.length + 1}` })
    try {
      const [b] = boardWith('auto', [], { kind, files: ['/Users/me/Desktop/talk/'], live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] } as Partial<BoardTask>)
      await saveBoard(w.$, b)
      await setSymcc(w.$, false)
      await setSymcc(w.$, true)
      await settle(w, () => workerOn('T-1'))
      expect(starts.length).toBe(1)
      expect(starts[0]!.files).toEqual(want as string[] | undefined)
      // T-1573: only the errand's prompt names the folders it may write outside the project
      expect(starts[0]!.prompt.includes('\n\nYou may write here (outside the project): /Users/me/Desktop/talk/')).toBe(kind === 'errand')
    } finally {
      cleanUp()
    }
  }
})

test('T-571: /symcc-enable with the board paused says plainly that the mode stops the work and how to start it, and keeps the mode', async () => {
  const { w, spawned } = await liveWorld()
  try {
    await setSymcc(w.$, false)
    await change(w.$, b => [{ ...b, mode: 'paused' as const }, null])
    const on = await setSymcc(w.$, true)
    expect(on.startsWith('symcc is enabled, in mode paused: ')).toBe(true)
    expect(on).toContain('symcc itself is enabled, but the board is paused, so no work starts; start work with /symcc-settings mode review or /symcc-settings mode auto.')
    const again = await setSymcc(w.$, true)
    expect(again.startsWith('symcc is already enabled, in mode paused: ')).toBe(true)
    expect(again).toContain('/symcc-settings mode review or /symcc-settings mode auto')
    const b = await load(w.$)
    expect(b.enabled).toBe(true)
    expect(b.mode).toBe('paused')
    for (let i = 0; i < 200; i++) await Promise.resolve()
    expect(spawned.length).toBe(0)
  } finally {
    cleanUp()
  }
})

// T-391: a worker's start waits in the queue until a turn starts or ends; the board says so honestly meanwhile
test('a queued worker: its task shows "starting at the next turn" and no agent until the queue is emptied, then "worker on it" with its agent', async () => {
  const { w, spawned } = await liveWorld()
  try {
    await setSymcc(w.$, false)
    await setSymcc(w.$, true)
    for (let i = 0; i < 5000 && (queuedStarts() === 0 || w.files.has(LOCK)); i++) await Promise.resolve()
    expect(queuedStarts()).toBe(1)
    const queued = find(await load(w.$), 'T-1')!
    expect(queued.status).toBe('doing')
    expect(queued.note).toBe('starting at the next turn')
    expect(spawned).toEqual([])
    expect(workerOn('T-1')).toBe(false)
    await drainStarts(w.$)
    await settle(w, () => workerOn('T-1'))
    const t = find(await load(w.$), 'T-1')!
    expect(spawned.length).toBe(1)
    expect(t.note).toBe('worker on it')
    expect(workerIdOf(t)).toBe('ag2')
  } finally {
    cleanUp()
  }
})

// T-1579: stopping a worker that never started undoes its claim: no try counted, no ended run
for (const how of ['pause', 'ask', 'stash', 'board paused', 'disabled']) {
  test(`a queued worker stopped by ${how} counts no try`, async () => {
    const { w, spawned } = await liveWorld()
    try {
      await setSymcc(w.$, false)
      await setSymcc(w.$, true)
      for (let i = 0; i < 5000 && (queuedStarts() === 0 || w.files.has(LOCK)); i++) await Promise.resolve()
      expect(queuedStarts()).toBe(1)
      const base = find(await load(w.$), 'T-1')!
      const stops = (x: typeof base) => (JSON.stringify(x.timeline).match(/stopped/g) ?? []).length
      if (how === 'pause') await runTool(w.$, 'pause', { task: 'T-1', reason: 'wait' })
      else if (how === 'ask') await runTool(w.$, 'ask', { task: 'T-1', question: 'which?' })
      else if (how === 'stash') await runTool(w.$, 'change', { task: 'T-1', backlog: true })
      else if (how === 'board paused') await setBoardMode(w.$, 'paused', 'you')
      else await setSymcc(w.$, false)
      let t = find(await load(w.$), 'T-1')!
      expect(t.status).not.toBe('doing')
      expect(t.attempts).toBe(base.attempts - 1)
      expect((t.runs ?? []).length).toBe((base.runs ?? []).length - 1)
      expect(stops(t)).toBe(stops(base) + (how === 'pause' ? 1 : 0))
      if (how === 'pause') await runTool(w.$, 'resume', { task: 'T-1' })
      else if (how === 'board paused') await setBoardMode(w.$, 'auto', 'you')
      else if (how === 'disabled') await setSymcc(w.$, true)
      else return
      await settle(w, () => workerOn('T-1'))
      t = find(await load(w.$), 'T-1')!
      expect(spawned.length).toBe(1)
      expect(t.attempts).toBe(base.attempts)
      expect((t.runs ?? []).length).toBe((base.runs ?? []).length)
      expect(stops(t)).toBe(stops(base) + (how === 'pause' ? 1 : 0))
    } finally {
      cleanUp()
    }
  })
}

// T-2178: quitting with a worker still queued undoes its claim too (T-1579 for stopForQuit)
test('a queued worker stopped by quit counts no try', async () => {
  const { w } = await liveWorld()
  try {
    await setSymcc(w.$, false)
    await setSymcc(w.$, true)
    for (let i = 0; i < 5000 && (queuedStarts() === 0 || w.files.has(LOCK)); i++) await Promise.resolve()
    expect(queuedStarts()).toBe(1)
    const base = find(await load(w.$), 'T-1')!
    const stops = (x: typeof base) => (JSON.stringify(x.timeline).match(/stopped/g) ?? []).length
    const ids = await stopForQuit(w.$, 'the session ended')
    const t = find(await load(w.$), 'T-1')!
    expect(ids).toContain('T-1')
    expect(t.status).toBe('todo')
    expect(t.attempts).toBe(base.attempts - 1)
    expect((t.runs ?? []).length).toBe((base.runs ?? []).length - 1)
    expect(stops(t)).toBe(stops(base))
  } finally {
    cleanUp()
  }
})

// T-1594: a change or a move to work of a queued worker (claim older than 60 s) counts no try either
for (const how of ['change', 'move to work']) {
  test(`a queued worker (old claim) ${how} counts no try`, async () => {
    const { w, spawned } = await liveWorld()
    try {
      await setSymcc(w.$, false)
      await setSymcc(w.$, true)
      for (let i = 0; i < 5000 && (queuedStarts() === 0 || w.files.has(LOCK)); i++) await Promise.resolve()
      expect(queuedStarts()).toBe(1)
      const old = new Date(Date.now() - 5 * 60_000).toISOString()
      await change(w.$, x => patchTask(x, 'T-1', { runs: (find(x, 'T-1')!.runs ?? []).map(r => ({ ...r, started: old })) }, new Date().toISOString(), ROOT))
      const base = find(await load(w.$), 'T-1')!
      expect(freshTry(base, Date.now())).toBe(false)
      const words = (x: typeof base) => (JSON.stringify(x.timeline).match(/stopped|restarted/g) ?? []).length
      if (how === 'change') await runTool(w.$, 'change', { task: 'T-1', details: 'new details' })
      else await runTool(w.$, 'change', { task: 'T-1', stage: 'work' })
      let t = find(await load(w.$), 'T-1')!
      expect(t.attempts).toBe(base.attempts - 1)
      expect((t.runs ?? []).length).toBe((base.runs ?? []).length - 1)
      expect(words(t)).toBe(words(base))
      await settle(w, () => workerOn('T-1'))
      t = find(await load(w.$), 'T-1')!
      expect(spawned.length).toBe(1)
      expect(t.attempts).toBe(base.attempts)
      expect((t.runs ?? []).length).toBe((base.runs ?? []).length)
      expect(words(t)).toBe(words(base))
    } finally {
      cleanUp()
    }
  })
}

test('a new worker gets the built-in change prompt even when a .symcc/prompts/change.md file exists', async () => {
  const { w } = await liveWorld()
  const prompts: string[] = []
  const x = w.$
  x.agents.spawn = async e => (prompts.push(String(e.prompt)), { agentId: `ag${prompts.length + 1}` })
  // a complete override, with every placeholder the old code needed, so old code would have used it (no warning path)
  w.put(`${ROOT}/.symcc/prompts/change.md`, 'MINE: {{details}}{{merge_main}}{{test_output}}\n{{ask}}\n')
  try {
    await setSymcc(w.$, false)
    await setSymcc(w.$, true)
    await settle(w, () => workerOn('T-1'))
    expect(prompts.length).toBe(1)
    expect(prompts[0]).not.toContain('MINE:')
    expect(prompts[0]).toContain('You are a symcc worker. Do exactly this one task, then stop.')
  } finally {
    cleanUp()
  }
})

// ---------------- retry and ask on dropped, done and clashed tasks ----------------

test('retry brings a dropped task back to "todo" on purpose, with a timeline line', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'dropped', note: 'not needed', timeline: hist('created by the lead') })
  await saveBoard(w.$, b)
  const out = await runTool(w.$, 'retry', { task: 'T-1' })
  expect(out).toBe('T-1 brought back from dropped and queued')
  const t = find(await load(w.$), 'T-1')!
  expect(['todo', 'doing']).toContain(t.status)
  expect(t.timeline.some(h => h.text.includes('brought back from dropped'))).toBe(true)
})

test('retry refuses a done task', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'done' })
  await saveBoard(w.$, b)
  expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 is already done')
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

test('T-1886: drop refuses a done task and leaves it done', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'done', merged: H1 })
  await saveBoard(w.$, b)
  const before = find(await load(w.$), 'T-1')!
  const err = await runTool(w.$, 'drop', { task: 'T-1', reason: 'x' }).then(() => null, (e: Error) => e.message)
  expect(err).toBe('T-1 is already done')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(t.note).toBe(before.note)
  expect((t.timeline ?? []).length).toBe((before.timeline ?? []).length)
  expect(t.runs).toEqual(before.runs)
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
  expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 is already done')
})

test('ask refuses a done or dropped task and leaves it as it is', async () => {
  for (const status of ['done', 'dropped'] as const) {
    const w = world()
    const [b] = boardWith('auto', [], { status })
    await saveBoard(w.$, b)
    const err = await runTool(w.$, 'ask', { task: 'T-1', question: 'more?' }).then(() => null, (e: Error) => e.message)
    expect(err).toBe(`T-1 is ${status}; retry it first if it needs more work`)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe(status)
    expect(t.ask).toBeUndefined()
  }
})

test('T-1500: ask on a task that waits on a file request, a git request or the checker is refused and changes nothing', async () => {
  const checkerText = 'T-1 was sent back twice by the checker: it is wrong. Merge as is / Keep fixing / Drop'
  const asks = [
    makeAsk('symcc', 'T-1 needs b.ts. Allow them?', ISO, { files: ['b.ts'] }),
    makeAsk('symcc', 'T-1 wants to run git foo. Allow it?', ISO, { git: { command: 'git foo', reason: 'why' } }),
    makeAsk('symcc', checkerText, ISO, { options: ['Merge as is', 'Keep fixing', 'Drop'] }),
  ]
  for (const ask of asks) {
    const w = world()
    const [b] = boardWith('auto', [], { status: 'waiting', ask })
    await saveBoard(w.$, b)
    const err = await runTool(w.$, 'ask', { task: 'T-1', question: 'other?' }).then(() => null, (e: Error) => e.message)
    expect(err!.startsWith('T-1 already waits for the owner on: ')).toBe(true)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('waiting')
    expect(t.ask).toEqual(ask)
    expect(asksAllow(t.ask)).toBe(asksAllow(ask))
    expect(isCheckerAsk(t.ask!.text)).toBe(ask.text === checkerText)
  }
})

test('T-1500: ask on a task that waits on the lead\'s own question replaces it; a doing task still works', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'waiting', ask: makeAsk('lead', 'old?', ISO) })
  await saveBoard(w.$, b)
  expect(await runTool(w.$, 'ask', { task: 'T-1', question: 'new?' })).toBe('T-1 now waits for the owner')
  expect(find(await load(w.$), 'T-1')!.ask!.text).toBe('new?')
  const w2 = world()
  const [b2] = boardWith('auto', [], { status: 'doing' })
  await saveBoard(w2.$, b2)
  expect(await runTool(w2.$, 'ask', { task: 'T-1', question: 'q?' })).toBe('T-1 now waits for the owner')
})

test('T-1578: ask on a review, backlog, paused or failed task is refused and changes nothing', async () => {
  const cases: [string, string][] = [
    ['review', 'T-1 is ready for review; approve or reject it, or ask the owner in the chat with the pop-up\'s header set to T-1'],
    ['backlog', 'T-1 is backlog; ask the owner in the chat (a pop-up with header T-1) — nothing changed'],
    ['paused', 'T-1 is paused; ask the owner in the chat (a pop-up with header T-1) — nothing changed'],
    ['failed', 'T-1 is failed; ask the owner in the chat (a pop-up with header T-1) — nothing changed'],
  ]
  for (const [status, text] of cases) {
    const w = world()
    const [b] = boardWith('auto', [], { status: status as any })
    await saveBoard(w.$, b)
    const before = find(await load(w.$), 'T-1')!
    const err = await runTool(w.$, 'ask', { task: 'T-1', question: 'q?' }).then(() => null, (e: Error) => e.message)
    expect(err).toBe(text)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe(status)
    expect(t.ask).toEqual(before.ask)
    expect(t.timeline).toEqual(before.timeline)
  }
  const w = world()
  const [b] = boardWith('auto', [], { status: 'todo' })
  await saveBoard(w.$, b)
  expect(await runTool(w.$, 'ask', { task: 'T-1', question: 'q?' })).toBe('T-1 now waits for the owner')
})

test('T-732: ask on a to-do task writes a timeline line the stats read as waiting for you', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'todo' })
  await saveBoard(w.$, b)
  expect(await runTool(w.$, 'ask', { task: 'T-1', question: 'A or B?' })).toBe('T-1 now waits for the owner')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('waiting')
  expect(t.timeline.at(-1)!.kind).toBe('asked')
  expect(t.timeline.at(-1)!.text).toBe('try 1  to do → waiting for you (question)  · the lead asked: “A or B?”')
})

test('T-1278: ask writes the question into the timeline line, cut like the answer line, for to-do and running tasks', async () => {
  const long = 'q'.repeat(500)
  const w = world()
  const [b] = boardWith('auto', [], { status: 'todo' })
  await saveBoard(w.$, b)
  await runTool(w.$, 'ask', { task: 'T-1', question: long })
  const text = find(await load(w.$), 'T-1')!.timeline.at(-1)!.text
  expect(text.includes('the lead asked: “qqq')).toBe(true)
  expect(text.length).toBeLessThan(380)
  expect(text.includes('…')).toBe(true)
})

test('T-737: pausing a to-do task writes a timeline line the stats read as waiting for you when it waits for the owner', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'todo' })
  await saveBoard(w.$, b)
  await runTool(w.$, 'pause', { task: 'T-1', reason: 'Waiting for the owner to choose A or B' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('paused')
  expect(t.timeline.at(-1)!.kind).toBe('stopped')
  expect(t.timeline.at(-1)!.text).toBe('try 1  to do → paused  · paused: Waiting for you to choose A or B')
})

test('a task dropped while its branch clashes with main does not go back to "todo" for a merge-main try', async () => {
  const w = world({ upToDate: false, conflict: true })
  const [b] = boardWith('auto', [])
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  let done = false
  w.onRun(async cmd => {
    if (done || !/ git /.test(cmd)) return
    done = true
    await runTool(w.$, 'drop', { task: 'T-1' })
  })
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('dropped')
  expect(t.test_tries ?? 0).toBe(0)
  expect(t.merge_main ?? false).toBe(false)
})

/** T-1's worker (agent ag1) finished while its branch clashes with main; `extra`: task fields, `board`: board fields. */
async function clashing(extra: Partial<BoardTask> = {}, board: Partial<Board> = {}) {
  const w = world({ upToDate: false, conflict: true })
  const [b] = boardWith('auto', [], { runs: [{ started: ISO }], ...extra })
  await saveBoard(w.$, { ...b, ...board })
  w.put(`${WT}/.git`, 'gitdir: x')
  ;(w.$.agents as { spawn: unknown }).spawn = async () => Promise.reject(new Error('no agents in this world'))
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  leadQueue.splice(0)
  await workerFinished(w.$, 'ag1', 'made the change')
  const after = await load(w.$)
  return { b: after, t: find(after, 'T-1')! }
}

test('T-548: a clash with main is one normal failed try: a new try, told to merge main first, uses one auto retry', async () => {
  try {
    const { b, t } = await clashing({ test_output: 'old failing output' })
    expect(t.status).toBe('todo')
    expect(t.test_tries).toBe(1)
    expect(t.merge_main).toBe(true)
    expect(t.test_output).toBe(undefined)
    expect(t.note).toBe('conflicts with the latest main; a new try will merge it in (1 of 2)')
    expect('conflict_tries' in t).toBe(false)
    expect(t.runs?.at(-1)?.ended_note).toBe('clash with main')
    expect(meanwhile.join('\n')).toContain('conflicts with the latest main; retrying on its own, the new try merges it in first (1 of 2)')
    // the next worker is told to merge main in first
    expect(WORKER_PROMPT(t, b, WT)).toContain('run `git merge main` and resolve the conflicts')
  } finally {
    cleanUp()
  }
})

test('T-548: clashes and failing tests share auto_retries; when they are used up the task fails with the clash as its reason', async () => {
  try {
    // one retry already went to failing tests and the board allows two: this clash uses the second
    let { t } = await clashing({ test_tries: 1, test_output: 'FAIL a.test' })
    expect(t.status).toBe('todo')
    expect(t.test_tries).toBe(2)
    expect(t.note).toBe('conflicts with the latest main; a new try will merge it in (2 of 2)')
    cleanUp()
    ;({ t } = await clashing({ test_tries: 2 }))
    expect(t.status).toBe('failed')
    expect(t.merge_main).toBeUndefined()
    expect(t.test_tries).toBe(2)
    expect(t.note).toBe('conflicts with the latest main (after 2 automatic retries)')
    expect(t.timeline.at(-1)!.text).toContain('conflicts with the latest main (after 2 automatic retries)')
    expect(leadQueue.join('\n')).toContain('✗ T-1 "Do it" was not merged: conflicts with the latest main (after 2 automatic retries)')
    cleanUp()
    // auto_retries 0: the first clash fails the task
    ;({ t } = await clashing({}, { auto_retries: 0 }))
    expect(t.status).toBe('failed')
    expect(t.note).toBe('conflicts with the latest main (after 0 automatic retries)')
  } finally {
    cleanUp()
  }
})

test('retry after a clash with main gives the task its auto retries again, starting with a merge', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'failed', note: 'conflicts with the latest main (after 2 automatic retries)', failed_on: 'clash', test_tries: 2 })
  await saveBoard(w.$, b)
  const out = await runTool(w.$, 'retry', { task: 'T-1' })
  expect(out).toBe('T-1 queued; its new worker merges the latest main first')
  const t = find(await load(w.$), 'T-1')!
  expect(t.test_tries).toBe(0)
  expect(t.merge_main).toBe(true)
})

test('retry after a failure that was not a clash resets the auto retries but does not ask for a merge', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'failed', note: 'tests failed', test_tries: 2, merge_main: undefined })
  await saveBoard(w.$, b)
  expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 queued')
  const t = find(await load(w.$), 'T-1')!
  expect(t.test_tries).toBe(0)
  expect(t.merge_main ?? false).toBe(false)
})

/** T-703: T-1 failed on a clash with main (or on `note`), with symcc off so nothing starts until `start` turns it on. */
async function failedLive(note = 'conflicts with the latest main (after 2 automatic retries)') {
  const { w, spawned } = await liveWorld()
  await setSymcc(w.$, false)
  await change(w.$, b => [patchTask(b, 'T-1', { status: 'failed', note, test_tries: 2, ...(note.startsWith('conflicts') ? { failed_on: 'clash' as const } : {}) }, ISO), null])
  const start = async () => {
    await setSymcc(w.$, true)
    await settle(w, () => workerOn('T-1'))
    return find(await load(w.$), 'T-1')!
  }
  return { w, spawned, start }
}

test('T-703: a note on a task that failed on a clash, then retry: the new try still merges main in, and its run says so', async () => {
  try {
    const { w, start } = await failedLive()
    await runTool(w.$, 'change', { task: 'T-1', add_details: 'mind the new main' })
    expect(find(await load(w.$), 'T-1')!.merge_main).toBe(true)
    expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 queued; its new worker merges the latest main first')
    const t = await start()
    expect(t.status).toBe('doing')
    expect(t.merge_main).toBe(true)
    expect(t.runs?.at(-1)?.merge_main).toBe(true)
  } finally {
    cleanUp()
  }
})

test('T-703: a change alone on a task that failed on a clash leads to a merge-main-in try', async () => {
  try {
    const { w, start } = await failedLive()
    await runTool(w.$, 'change', { task: 'T-1', details: 'new details' })
    const t = await start()
    expect(t.merge_main).toBe(true)
    expect(t.runs?.at(-1)?.merge_main).toBe(true)
  } finally {
    cleanUp()
  }
})

test('T-703: a task that failed on its tests still gets a normal try after a note and a retry', async () => {
  try {
    const { w, start } = await failedLive('tests failed')
    await runTool(w.$, 'change', { task: 'T-1', add_details: 'look again' })
    expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 queued')
    const t = await start()
    expect(t.merge_main ?? false).toBe(false)
    expect(t.runs?.at(-1)?.merge_main).toBeUndefined()
  } finally {
    cleanUp()
  }
})

test('T-703: a task that failed on a clash keeps its merge-main-in try through the backlog, pause and resume, drop and retry, and a question to the owner', async () => {
  for (const moves of [[{ backlog: true }, { backlog: false }], [{ drop: true }, { retry: true }]] as const) {
    const w = world()
    const [b] = boardWith('auto', [], { status: 'failed', note: 'conflicts with the latest main (after 2 automatic retries)', failed_on: 'clash', test_tries: 2 })
    await saveBoard(w.$, b)
    for (const m of moves) {
      if ('pause' in m) await runTool(w.$, 'pause', { task: 'T-1' })
      else if ('resume' in m) await runTool(w.$, 'resume', { task: 'T-1' })
      else if ('drop' in m) await runTool(w.$, 'drop', { task: 'T-1' })
      else if ('retry' in m) await runTool(w.$, 'retry', { task: 'T-1' })
      else if ('ask' in m) await runTool(w.$, 'ask', { task: 'T-1', question: 'q?' })
      else await runTool(w.$, 'change', { task: 'T-1', ...m })
    }
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('todo')
    expect(t.merge_main).toBe(true)
  }
})

test('T-1799: moving a task that failed on a clash with main to work queues a try that merges main in first, and its prompt says so', async () => {
  try {
    const { w, start } = await failedLive()
    const prompts: string[] = []
    w.$.agents.spawn = async e => (prompts.push(String(e.prompt)), { agentId: `ag${prompts.length + 1}` })
    const out = await runTool(w.$, 'change', { task: 'T-1', stage: 'work' })
    expect(out.endsWith('; it merges the latest main first')).toBe(true)
    const queued = find(await load(w.$), 'T-1')!
    expect(queued.status).toBe('todo')
    expect(queued.merge_main).toBe(true)
    const t = await start()
    expect(t.runs?.at(-1)?.merge_main).toBe(true)
    expect(prompts.length).toBe(1)
    expect(prompts[0]).toContain('your branch now conflicts with it. In that folder, run `git merge main`')
  } finally {
    cleanUp()
  }
})

test('T-1799: moving a task that failed on its tests to work queues a normal try, with no merge of main', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'failed', note: 'tests failed', test_tries: 2, merge_main: undefined })
  await saveBoard(w.$, b)
  const out = await runTool(w.$, 'change', { task: 'T-1', stage: 'work' })
  expect(out).toBe('T-1 moved to work: a new worker try is queued')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.merge_main ?? false).toBe(false)
})

test('T-1835: moving a to-do task paused after an API error to work clears the pause, so the new try can start at once', async () => {
  const w = world()
  const [b] = boardWith('auto', [], { status: 'todo', not_before: new Date(Date.now() + 10 * 60_000).toISOString() })
  await saveBoard(w.$, b)
  expect(ready(b, Date.now()).map(x => x.id)).toEqual([])
  const out = await runTool(w.$, 'change', { task: 'T-1', stage: 'work' })
  expect(out).toBe('T-1 moved to work: a new worker try is queued')
  const after = await load(w.$)
  const t = find(after, 'T-1')!
  expect(t.not_before).toBeUndefined()
  expect(t.status === 'doing' || ready(after, Date.now()).some(x => x.id === 'T-1')).toBe(true)
})

test('T-1799: a review or to-do task that already merges main in first keeps it when moved to work', async () => {
  for (const status of ['review', 'todo'] as const) {
    const w = world()
    const [b] = boardWith('auto', [], { status, merge_main: true })
    await saveBoard(w.$, b)
    const out = await runTool(w.$, 'change', { task: 'T-1', stage: 'work' })
    expect(out).toBe('T-1 moved to work: a new worker try is queued; it merges the latest main first')
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('todo')
    expect(t.merge_main).toBe(true)
  }
})

test('T-548: the old conflict_tries field is dropped from the board (once) and from the archive', () => {
  const [b, x] = boardWith('auto', [], { status: 'todo', merge_main: true })
  const r = readOld(JSON.stringify({ ...b, tasks: [{ ...x, conflict_tries: 2 }] }))
  const t = find(r.board, 'T-1')!
  expect('conflict_tries' in t).toBe(false)
  expect(t.merge_main).toBe(true)
  expect(t.status).toBe('todo')
  expect(stillOld(r.board)).toBe(false)
  const a = upgradeArchiveTask({ ...x, status: 'done', conflict_tries: 1 })!
  expect('conflict_tries' in a).toBe(false)
  expect(upgradeArchiveTask(a)).toBe(null)
})

// ---------------- old tasks: archive.json ----------------

const ARCHIVE = `${ROOT}/.symcc/archive.json`
/** the parts file of done and dropped tasks T-0 to T-49 (T-675) */
const PARTS = `${ROOT}/.symcc/tasks/T-0.json`
const LONG_AGO = '2026-01-01T00:00:00.000Z'

/** A saved board: T-1 done long ago, T-2 dropped long ago, T-3 done just now, T-4 to do; this session drives. */
async function archiveWorld() {
  const w = world()
  let b: Board = emptyBoard()
  for (const title of ['old done', 'old dropped', 'new done', 'to do']) b = addTask(b, { origin: { why: 'a test' }, title }, ISO)[0]
  b = patchTask(b, 'T-1', { status: 'done', runs: [usedRun({ started: LONG_AGO, ended: '2026-01-01T00:10:00.000Z' }, { output: 500 })] }, LONG_AGO)
  b = patchTask(b, 'T-2', { status: 'dropped' }, LONG_AGO)
  b = patchTask(b, 'T-3', { status: 'done' }, new Date(T0).toISOString())
  await saveBoard(w.$, b)
  S.driving = true
  S.lastArchive = 0
  S.archiveBroken = ''
  w.calls.splice(0)
  return { w, b }
}

test('archiving moves old done and dropped tasks to archive.json, written first, and keeps next_id and the totals', async () => {
  const { w, b } = await archiveWorld()
  expect(await archiveOld(w.$, T0)).toEqual(['T-1', 'T-2'])
  // the activity log (T-616) is saved through a temp file of its own too
  const moves = w.calls.filter(c => c.startsWith('mv ') && !c.includes('events.jsonl'))
  // T-675: then T-3's parts file (T-3 is done) is saved once more without T-1 and T-2, which the board no longer has
  expect(moves.length).toBe(3)
  expect(tmpMove(moves[0]!, ARCHIVE) && tmpMove(moves[1]!, BOARD) && tmpMove(moves[2]!, PARTS)).toBe(true)
  expect(Object.keys(JSON.parse(w.files.get(PARTS)!).tasks)).toEqual(['T-3'])
  const after = await load(w.$)
  expect(after.tasks.map(t => t.id)).toEqual(['T-3', 'T-4'])
  expect(after.next_id).toBe(b.next_id)
  expect(after.archived).toEqual({ done: 1, dropped: 1, tries: 1, ms: 600_000, tokens: { output: 500 } })
  expect(after.archived_done).toEqual(['T-1'])
  expect(JSON.parse(w.files.get(ARCHIVE)!).tasks.map((t: SymccTask) => t.id)).toEqual(['T-1', 'T-2'])
  expect(await runTool(w.$, 'board', {})).toMatch(/archived: 1 done, 1 dropped/)
  expect(await runTool(w.$, 'board', {})).not.toMatch(/total:|tokens in all over/)
  // at most once an hour
  expect(await archiveOld(w.$, T0 + 60_000)).toEqual([])
})

test('archiving runs only in the driving session, and never with archive_days 0', async () => {
  const { w } = await archiveWorld()
  S.driving = false
  expect(await archiveOld(w.$, T0)).toEqual([])
  S.driving = true
  await change(w.$, x => ({ ...x, archive_days: 0 }))
  expect(await archiveOld(w.$, T0)).toEqual([])
  expect((await load(w.$)).tasks.length).toBe(4)
  expect(w.files.has(ARCHIVE)).toBe(false)
})

test('when archive.json cannot be written, nothing leaves the board', async () => {
  const { w } = await archiveWorld()
  const fs = (w.$ as unknown as { fs: { write: (p: string, t: string) => Promise<unknown> } }).fs
  const write = fs.write
  fs.write = async (p, t) => {
    if (p.startsWith(ARCHIVE)) throw new Error('disk full')
    return write(p, t)
  }
  expect(await archiveOld(w.$, T0)).toEqual([])
  expect((await load(w.$)).tasks.length).toBe(4)
  expect((await load(w.$)).archived).toBeUndefined()
  expect(w.toasts.some(t => /not archived: disk full/.test(t))).toBe(true)
})

test('a broken archive.json is never written over: a copy is kept, the owner is told, nothing is archived', async () => {
  const { w } = await archiveWorld()
  w.put(ARCHIVE, '{"tasks": [')
  expect(await archiveOld(w.$, T0)).toEqual([])
  expect(w.files.get(ARCHIVE)).toBe('{"tasks": [')
  expect((await load(w.$)).tasks.length).toBe(4)
  const copies = [...w.files.keys()].filter(p => p.startsWith(`${ARCHIVE}.broken-`))
  expect(copies.length).toBe(1)
  expect(w.toasts.filter(t => /archive\.json can't be read/.test(t)).length).toBe(1)
  // told once, not every hour
  expect(await archiveOld(w.$, T0 + 2 * 3_600_000)).toEqual([])
  expect(w.toasts.filter(t => /archive\.json can't be read/.test(t)).length).toBe(1)
  // fixed: archiving goes on
  w.put(ARCHIVE, '{"version":1,"tasks":[]}')
  expect(await archiveOld(w.$, T0 + 4 * 3_600_000)).toEqual(['T-1', 'T-2'])
})

test('an archived task can still be looked up, is read-only, and an archived dropped task can be retried', async () => {
  const { w } = await archiveWorld()
  await archiveOld(w.$, T0)
  expect(await runTool(w.$, 'board', { task: 'T-1' })).toMatch(/^T-1 is archived[\s\S]*T-1 {2}\[done\] {2}old done/)
  await expect(runTool(w.$, 'change', { task: 'T-1', title: 'x' })).rejects.toThrow(/T-1 is archived/)
  await expect(runTool(w.$, 'ask', { task: 'T-2', question: 'x?' })).rejects.toThrow(/T-2 is archived/)
  await expect(runTool(w.$, 'retry', { task: 'T-1' })).rejects.toThrow(/T-1 is archived/)
  expect(await runTool(w.$, 'retry', { task: 'T-2' })).toBe('T-2 brought back from the archive and queued')
  const b = await load(w.$)
  expect(find(b, 'T-2')!.status).toBe('todo')
  expect(find(b, 'T-2')!.timeline.at(-1)?.text).toBe('brought back from the archive (was dropped)')
  expect(b.archived).toEqual({ done: 1, dropped: 0, tries: 1, ms: 600_000, tokens: { output: 500 } })
  expect(JSON.parse(w.files.get(ARCHIVE)!).tasks.map((t: SymccTask) => t.id)).toEqual(['T-1'])
  await expect(runTool(w.$, 'board', { task: 'T-9' })).rejects.toThrow(/not on the board or in the archive/)
})

// ---------------- a worker asks the owner ----------------

/** T-1 is "doing" with worker ag1, which then answers `answer`; notify and driving as given. */
/**
 * T-1's worker (files src/; its folder holds edits in src/a.ts) hands back `answer`. `ask` / `requested`: what its
 * try recorded (an ask_owner call, edits refused as outside its files); `end`: why its turn ended.
 */
async function workerAnswers(answer: string, o: { notify?: Notify; driving?: boolean; git?: Partial<Git>; ask?: WorkerQuestion; requested?: string[]; end?: TurnEnd; mode?: 'auto' | 'review'; before?: (w: ReturnType<typeof world>) => void; retries?: number; task?: Partial<BoardTask> } = {}) {
  const w = world(o.git)
  o.before?.(w)
  const [b0] = boardWith(o.mode ?? 'auto', ['npm test'], { timeline: hist('created by the lead'), ...o.task })
  await saveBoard(w.$, recorded({ ...b0, notify: o.notify ?? 'voice', ...(o.retries !== undefined ? { auto_retries: o.retries } : {}) }, { question: o.ask, requested: o.requested }))
  w.put(`${WT}/.git`, 'gitdir: x')
  S.driving = o.driving ?? true
  sayQueue.splice(0)
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', answer, o.end)
  S.driving = false
  return { w, t: find(await load(w.$), 'T-1')! }
}

test("a worker's ask_owner question makes the task wait for the owner with the question, not fail", async () => {
  saidNeedsYou.clear()
  const { w, t } = await workerAnswers('I asked the owner.', { ask: { question: 'Should the button be red or blue?' } })
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toBe('Should the button be red or blue?')
  expect(t.note).toBe('waiting for you')
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → waiting for you (question)  · worker asked: Should the button be red or blue?')
  // it needs the owner now: the update is urgent (OpenCode steers it into a busy lead, T-464)
  expect(urgentLines.size).toBe(1)
  expect(leadQueue.join('\n')).toContain('T-1 is waiting for the owner: Should the button be red or blue? Answer it yourself only if the owner already clearly said the answer: then symcc change T-1 with answer: that answer, and tell the owner what you answered. Otherwise ask the owner in the chat now, plain and short, and say they can also answer on the board; put their answer into the task with symcc change T-1 and answer: their words. If they answer on the board first (a "Meanwhile" line), don\'t ask again.')
  expect(movedMain(w)).toBe(false)
  expect(w.calls).not.toContain(`root: git worktree remove --force ${WT}`)
})

test("T-1254: a worker that asked the owner keeps its .scratch/ (it carries on after the answer); a try that ends normally empties it", async () => {
  try {
    const asked = await workerAnswers('I asked the owner.', { ask: { question: 'Which name?' }, before: w => { w.$.agents.followUp = async () => undefined } })
    expect(asked.t.status).toBe('waiting')
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    expect(asked.w.calls.some(c => c.startsWith('rm ') && c.includes('.scratch'))).toBe(false)
  } finally {
    askedWorkers.clear()
  }
  const failed = await workerAnswers('stopped', { end: { reason: 'aborted' } })
  expect(failed.t.status).toBe('failed')
  expect(failed.w.calls).toContain(`rm -rf ${WT}/.scratch`)
})

test("a worker's question with options saves the options, and the lead is told to offer them", async () => {
  const { t } = await workerAnswers('', { notify: 'off', ask: { question: 'Which colour?', options: ['red', 'blue', 'green'] } })
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toBe('Which colour?')
  expect(t.ask?.options).toEqual(['red', 'blue', 'green'])
  expect(leadQueue.join('\n')).toContain('Options: red | blue | green.')
  expect(leadQueue.join('\n')).toContain('Otherwise ask the owner in the chat now, plain and short, offering the options as numbered plain chat text, plus "or answer on the board"')
  // Claude Code's words name its pop-up question tool (T-371: another host may have none)
  S.W = CLAUDE_WORDS
  expect(workerQuestionText('T-1', 'Which colour?', ['red', 'blue', 'green'])).toContain('Otherwise ask the owner in the chat now, plain and short, offering the options with AskUserQuestion, plus "or answer on the board"')
})

test('T-1641: in mode review a change worker whose edits outside its files were refused waits for the owner for those files, and nothing is merged even with half-done edits', async () => {
  saidNeedsYou.clear()
  // world(): the task's folder holds edits in src/a.ts, inside the task's files (src/)
  const { w, t } = await workerAnswers('I changed src/a.ts; README.md was refused.', { requested: ['README.md', 'docs/a.md'], mode: 'review' })
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toBe('T-1 needs to change files outside its list: README.md, docs/a.md. Allow them?')
  expect(t.note).toBe('waiting for you')
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → waiting for you (files)  · worker asked for more files: README.md, docs/a.md')
  expect(t.ask?.files).toEqual(['README.md', 'docs/a.md'])
  expect(leadQueue.join('\n')).toContain('The task now waits for the owner, who can allow the files from the board')
  expect(urgentLines.size).toBe(1)
  expect(sayQueue).toEqual(['?T-1'])
  expect(movedMain(w)).toBe(false)
  expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
  expect(ranTests(w)).toEqual([])
})

test('T-1641: in mode auto a file request waits for the lead: no needs-you, nothing on the owner side, and the lead is told to decide', async () => {
  saidNeedsYou.clear()
  const { w, t } = await workerAnswers('I changed src/a.ts; README.md was refused.', { requested: ['README.md', 'docs/a.md'] })
  expect(t.status).toBe('waiting')
  expect(t.ask?.files).toEqual(['README.md', 'docs/a.md'])
  expect(t.ask?.for_lead).toBe(true)
  expect(t.note).toBe('waiting for the lead to decide on files')
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → waiting for the lead (files)  · worker asked for more files: README.md, docs/a.md')
  expect(sayQueue).toEqual([])
  expect(needsYou(t, Date.now())).toBe(false)
  const parts = panelSections([t], Date.now(), 0)
  expect(parts.needsYou).toEqual([])
  expect(parts.todo.map(x => x.id)).toEqual(['T-1'])
  expect(liveIdle({ tasks: [t], mode: 'auto' }, Date.now()).join(' ')).toContain('T-1 waits for the lead')
  expect(liveIdle({ tasks: [t], mode: 'auto' }, Date.now()).join(' ')).not.toContain('needs you')
  expect(bannerCounts({ max_parallel: 1, max_minutes: 1, auto_retries: 0, tasks: [t] } as never).map(c => c.text)).toEqual(['1 to do'])
  const text = leadQueue.join('\n')
  expect(text).toContain('waits for you, not the owner: decide yourself')
  expect(text).toContain('change T-1 with the wider files')
  expect(text).toContain('ask T-1')
  expect(text).not.toContain('The task now waits for the owner')
  expect(movedMain(w)).toBe(false)
  // the lead's change with the wider files sends it back to work
  await runTool(w.$, 'change', { task: 'T-1', files: ['src/', 'README.md', 'docs/a.md'] })
  const back = find(await load(w.$), 'T-1')!
  expect(back.status).toBe('todo')
  expect(back.files).toEqual(['src/', 'README.md', 'docs/a.md'])
  expect(back.timeline.at(-1)?.text).toBe('try 1  waiting for the lead (files) → to do  · the lead allowed the files')
})

test('T-1646: the owner pressing Allow on a lead-decided file request is credited to the owner', () => {
  const [b0] = boardWith('auto', [], { status: 'waiting', ask: makeAsk('symcc', 'T-1 needs README.md. Allow them?', ISO, { files: ['README.md'], for_lead: true }) })
  const now = Date.parse(ISO)
  const lead = allowFiles(b0, 'T-1', ISO, '/tmp/x')
  const leadLine = withTransitionTimeline(b0, lead, boardEvents(b0, lead, now), now).tasks[0]!.timeline.at(-1)!
  expect(leadLine.text).toContain('the lead allowed the files')
  const owner = patchTask(lead, 'T-1', { timeline: markFromBoard(lead.tasks[0]!.timeline, b0.tasks[0]!.timeline.length) }, ISO)
  const ownerLine = withTransitionTimeline(b0, owner, boardEvents(b0, owner, now), now).tasks[0]!.timeline.at(-1)!
  expect(ownerLine.text).toContain('you allowed the files')
  expect(ownerLine.text.includes('the lead allowed')).toBe(false)
})

test('T-1641: in mode auto the lead\'s ask turns a file request into the owner\'s question, with needs you', async () => {
  const { w } = await workerAnswers('README.md was refused.', { requested: ['README.md'] })
  await runTool(w.$, 'ask', { task: 'T-1', question: 'Should T-1 also touch README.md?' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('waiting')
  expect(t.ask?.for_lead).toBeUndefined()
  expect(t.ask?.files).toEqual(['README.md'])
  expect(t.ask?.lead?.text).toBe('Should T-1 also touch README.md?')
  expect(t.note).toBe('waiting for you')
  expect(needsYou(t, Date.now())).toBe(true)
  expect(panelSections([t], Date.now(), 0).needsYou.map(x => x.id)).toEqual(['T-1'])
  // the owner still gets Allow / Don't allow, and Allow adds the files
  expect(taskAsks(t, 45)?.allow).toBe(true)
  await allowAskedFiles(w.$, 'T-1', true)
  const after = find(await load(w.$), 'T-1')!
  expect(after.status).toBe('todo')
  expect(after.files).toEqual(['src/', 'README.md'])
})

test("T-1641: the owner's Allow and Don't allow still work on a file request the lead has not decided", async () => {
  const { w } = await workerAnswers('README.md was refused.', { requested: ['README.md'] })
  await refuseAskedFiles(w.$, 'T-1', true)
  const refused = find(await load(w.$), 'T-1')!
  expect(refused.status).toBe('waiting')
  expect(refused.ask?.for_lead).toBeUndefined()
  expect(needsYou(refused, Date.now())).toBe(true)
  const again = await workerAnswers('README.md was refused.', { requested: ['README.md'] })
  await allowAskedFiles(again.w.$, 'T-1', true)
  const t = find(await load(again.w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.files).toEqual(['src/', 'README.md'])
})

test('a question wins over refused edits, and both win over how the turn ended', async () => {
  const both = await workerAnswers('', { notify: 'off', ask: { question: 'Which?' }, requested: ['README.md'], end: { reason: 'aborted' } })
  expect(both.t).toMatchObject({ status: 'waiting', ask: { by: 'worker', text: 'Which?' } })
  const files = await workerAnswers('', { notify: 'off', requested: ['README.md'], end: { reason: 'error' } })
  expect(files.t.status).toBe('waiting')
  expect(files.t.ask?.files).toEqual(['README.md'])
})

test('a hand-back whose text says "QUESTION:" or "NEED FILES:", with no ask_owner call or refused edit, is checked and merged normally', async () => {
  for (const answer of ['QUESTION: Should the button be red or blue?', 'NEED FILES: README.md — the docs mention it', 'I looked around.\nQUESTION: Which colour?\nOPTIONS: red | blue']) {
    const { w, t } = await workerAnswers(answer, { notify: 'off' })
    expect(t.status).toBe('done')
    expect(t.ask).toBeUndefined()
    expect(t.ask?.files).toBeUndefined()
    expect(movedMain(w)).toBe(true)
  }
})

test("a turn that ended on an API error or a refusal fails the task with the reason, and nothing is merged", async () => {
  const err = await workerAnswers('half done', { notify: 'off', end: { reason: 'error' }, retries: 0 })
  expect(err.t.status).toBe('failed')
  expect(err.t.note).toBe("the worker's turn ended on an error (retries used up or the context limit)")
  expect(err.t.timeline.at(-1)?.text).toContain("the worker's turn ended on an error (retries used up or the context limit)")
  expect(movedMain(err.w)).toBe(false)
  expect(ranTests(err.w)).toEqual([])
  expect(leadQueue.join('\n')).toContain('so nothing was checked or merged and the task failed')
  // T-928: the host's own error text (OpenCode's session error) goes into the note, the timeline and the lead's update
  leadQueue.splice(0)
  const limit = 'Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.'
  const lim = await workerAnswers('Now I will edit the file', { notify: 'off', end: { reason: 'error', error: limit } })
  const said = "the worker's turn ended on an error (usage limit): Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models"
  expect(lim.t.status).toBe('failed')
  expect(lim.t.note).toBe(said)
  expect(lim.t.timeline.at(-1)?.text).toContain(said.slice(0, 80))
  expect(leadQueue.join('\n')).toContain(`${said}, so nothing was checked or merged and the task failed. This is a usage, login or provider problem: a retry will likely fail the same way until the owner fixes it`)
  leadQueue.splice(0)
  const login = 'Please run /login · API Error: 403 litellm.PermissionDeniedError: BedrockException'
  const lg = await workerAnswers('', { notify: 'off', end: { reason: 'error', error: login } })
  expect(lg.t.note).toContain(login)
  expect(leadQueue.join('\n')).toContain('tell the owner instead of retrying')
  expect(movedMain(lim.w)).toBe(false)
  leadQueue.splice(0)
  const other = await workerAnswers('half done', { notify: 'off', end: { reason: 'error', error: 'Internal server error' }, retries: 0 })
  expect(other.t.note).toBe("the worker's turn ended on an error: Internal server error")
  expect(leadQueue.join('\n')).not.toContain('usage, login or provider problem')
  const refused = await workerAnswers('', { notify: 'off', end: { reason: 'refusal', refusal: { category: 'cyber', explanation: 'not allowed here' } } })
  expect(refused.t.status).toBe('failed')
  expect(refused.t.note).toBe('the model refused to go on (cyber: not allowed here)')
  expect(movedMain(refused.w)).toBe(false)
  const bare = await workerAnswers('', { notify: 'off', end: { reason: 'refusal', refusal: { category: null, explanation: null } } })
  expect(bare.t.note).toBe('the model refused to go on')
})

test('T-883: a worker that symcc stopped (a reload or takeover in another copy) and whose session then ends on an error goes on with the same try, not failed', async () => {
  // another copy of symcc in this process stopped it (a reload's orphan stop, a takeover): this copy still tracks it
  haltedAnywhere().add('ag1')
  try {
    const { w, t } = await workerAnswers('the session failed', { notify: 'off', end: { reason: 'error' } })
    expect(t.status).toBe('todo')
    expect(t.attempts).toBe(1)
    expect(t.note).toBe(SYMCC_STOPPED_NOTE)
    expect(t.timeline.at(-1)?.text).toContain('its worker was stopped by a reload or a takeover')
    expect(t.timeline.some(h => /ended on an error/.test(h.text))).toBe(false)
    expect(movedMain(w)).toBe(false)
  } finally {
    haltedAnywhere().delete('ag1')
  }
  // another session took the board over (lead.json names it): same, even with no stop seen in this process
  const taken = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, before: w => w.put(LEAD, leadText('another-session', Date.now())) })
  expect(taken.t.status).toBe('todo')
  expect(taken.t.attempts).toBe(1)
  expect(taken.t.note).toBe(SYMCC_STOPPED_NOTE)
  // its try ends as restarted (so the next worker goes on with it, see goOnRun), never as stopped with the error
  haltedAnywhere().add('ag1')
  const ran = await tryEnds(answers('', { reason: 'error' }))
  expect(ran.end).toEqual(['restarted', 'its worker was stopped by a reload or a takeover'])
  expect(selfRestart(ran.r)).toBe(true)
  expect(ran.t.attempts).toBe(1)
  haltedAnywhere().delete('ag1')
})

test('T-883: a real API error with no symcc stop still fails the try', async () => {
  const { t } = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, retries: 0, before: w => w.put(LEAD, leadText(S.me, Date.now())) })
  expect(t.status).toBe('failed')
  expect(t.attempts).toBe(1)
  expect(t.note).toBe("the worker's turn ended on an error (retries used up or the context limit)")
})

const API_RETRY_SAID = "the worker's turn ended on an error; retrying on its own in 10 min (1 of 2)"

test('T-1817: a turn that ended on a passing API error goes back to to do for one automatic retry, which starts only after a 10 min pause', async () => {
  meanwhile.splice(0)
  leadQueue.splice(0)
  const before = Date.now()
  const { w, t } = await workerAnswers('half done', { notify: 'off', end: { reason: 'error', error: 'API Error: 500 Internal server error' } })
  expect(t.status).toBe('todo')
  expect(t.note).toBe(API_RETRY_SAID)
  expect(t.test_tries).toBe(1)
  expect(t.api_retried).toBe(1)
  expect(t.timeline.at(-1)?.text).toContain("the worker's turn ended on an error: API Error: 500 Internal server error; retrying on its own in 10 min (1 of 2)")
  expect(meanwhile.join('\n')).toContain(`T-1 "Do it": ${API_RETRY_SAID}. Nothing to do.`)
  expect(leadQueue.join('\n')).not.toContain('the task failed')
  expect(movedMain(w)).toBe(false)
  // the pause is on the board (it survives a reload) and the scheduler keeps to it
  const wait = Date.parse(t.not_before ?? '') - before
  expect(wait >= 10 * 60_000 - 1000 && wait <= 10 * 60_000 + 60_000).toBe(true)
  const b = await load(w.$)
  expect(ready(b).map(x => x.id)).toEqual([])
  expect(ready(b, Date.parse(t.not_before!) - 1).map(x => x.id)).toEqual([])
  expect(ready(b, Date.parse(t.not_before!) + 1).map(x => x.id)).toEqual(['T-1'])
  expect(find(parseBoard(JSON.stringify(b)), 'T-1')?.not_before).toBe(t.not_before)
  // the pump starts nothing while it waits
  await pump(w.$)
  expect(find(await load(w.$), 'T-1')?.status).toBe('todo')
  // once it starts (it leaves to do), the pause is gone
  expect(patchTask(b, 'T-1', { status: 'doing' }, ISO).tasks[0]?.not_before).toBeUndefined()
})

test('T-1817: a second API error in a row fails the task as before; a usage-limit error, or no retries left, fails at once', async () => {
  const fail = "the worker's turn ended on an error (retries used up or the context limit)"
  // try 2 was the automatic retry of try 1's API error
  const again = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, task: { attempts: 2, test_tries: 1, api_retried: 1 } })
  expect(again.t.status).toBe('failed')
  expect(again.t.note).toBe(fail)
  expect(again.t.not_before).toBeUndefined()
  expect(failNext(again.t)).toBe('Retry to start a fresh try (it goes on from the work so far), ask the lead in the chat to make it smaller, or Drop it.')
  // an API error after a try that was not an API-error retry still gets its one retry
  const later = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, task: { attempts: 3, test_tries: 1, api_retried: 1 } })
  expect(later.t.status).toBe('todo')
  expect(later.t.note).toBe("the worker's turn ended on an error; retrying on its own in 10 min (2 of 2)")
  // usage, quota and login problems fail at once
  for (const error of ['Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going.', 'quota exceeded for this month', 'Please run /login · API Error: 403']) {
    const lim = await workerAnswers('', { notify: 'off', end: { reason: 'error', error } })
    expect(lim.t.status).toBe('failed')
    expect(lim.t.not_before).toBeUndefined()
  }
  // a context limit the host couldn't compact away would hit the same limit again: fails at once
  const ctx = await workerAnswers('', { notify: 'off', end: { reason: 'error', error: 'context limit (Cursor has no compaction): context_length_exceeded — retry to continue with a fresh worker' } })
  expect(ctx.t.status).toBe('failed')
  expect(ctx.t.not_before).toBeUndefined()
  // no automatic retries left: fails at once
  const none = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, retries: 0 })
  expect(none.t.status).toBe('failed')
  const used = await workerAnswers('', { notify: 'off', end: { reason: 'error' }, task: { test_tries: 2 } })
  expect(used.t.status).toBe('failed')
  expect(used.t.note).toBe(fail)
})

test('a stopped turn (aborted) still fails the task as stopped, and nothing is merged', async () => {
  const { w, t } = await workerAnswers('', { notify: 'off', end: { reason: 'aborted' } })
  expect(t.status).toBe('failed')
  expect(t.note).toBe('the worker was stopped')
  expect(movedMain(w)).toBe(false)
})

test("ask_owner from a scout is refused; from a running worker it is written to its try on the board (the last call wins)", async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  scoutRuns.set('s1', 'gaps')
  expect(await askCall(w.$, 's1', { question: 'Which?' })).toMatch(/^Refused: .*not scouts/)
  scoutRuns.delete('s1')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await askCall(w.$, 'ag1', { question: 'First?' })).toBe('Sent to the owner. Stop now and hand back.')
  expect(await askCall(w.$, 'ag1', { question: 'Which?', options: ['a', 'b'] })).toBe('Sent to the owner. Stop now and hand back.')
  expect((find(await load(w.$), 'T-1') as BoardTask).live?.ask).toMatchObject({ by: 'worker', text: 'Which?', options: ['a', 'b'] })
  workers.delete('ag1')
})

test("a question and a refused edit survive a plugin reload before the hand-back: the task then waits with them", async () => {
  // the question: recorded, then the plugin reloads (its memory starts over), then the late hand-back arrives
  S.me = 'me'
  const q = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(q.$, b)
  q.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await askCall(q.$, 'ag1', { question: 'Red or blue?', options: ['red', 'blue'] })).toBe('Sent to the owner. Stop now and hand back.')
  workers.clear()
  expect(await lateHandBack(q.$, 'ag1')).toBe(true)
  await workerFinished(q.$, 'ag1', 'I asked the owner.')
  const asked = find(await load(q.$), 'T-1') as BoardTask
  expect(asked).toMatchObject({ status: 'waiting', ask: { by: 'worker', text: 'Red or blue?', options: ['red', 'blue'] } })
  expect(asked.live?.ask).toBeUndefined()
  expect(movedMain(q)).toBe(false)
  // a refused edit: the same, through the tool.check hook's part
  const f = world()
  await saveBoard(f.$, b)
  f.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await checkEdit(f.$, 'ag1', { path: `${WT}/README.md` })).toMatch(/README\.md is outside this task's files/)
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toEqual(['README.md'])
  workers.clear()
  expect(await lateHandBack(f.$, 'ag1')).toBe(true)
  await workerFinished(f.$, 'ag1', 'README.md was refused.')
  const files = find(await load(f.$), 'T-1') as BoardTask
  expect(files).toMatchObject({ status: 'waiting', ask: { by: 'symcc', files: ['README.md'] } })
  expect(files.live?.refused).toBeUndefined()
  expect(movedMain(f)).toBe(false)
  workers.clear()
})

test('what a try recorded for its hand-back is cleared when a new try starts, and when the task leaves "doing"', () => {
  const [b] = boardWith('auto')
  const rec = recorded(b, { question: { question: 'Which?' }, requested: ['README.md'] })
  expect(find(rec, 'T-1')).toMatchObject({ live: { ask: { by: 'worker', text: 'Which?' }, refused: ['README.md'] }, })
  for (const next of [patchTask(rec, 'T-1', { attempts: 2 }, ISO), patchTask(rec, 'T-1', { status: 'todo' }, ISO)]) {
    expect(find(next, 'T-1')).not.toHaveProperty('try_question')
    expect(find(next, 'T-1')).not.toHaveProperty('try_refused')
  }
  // a change on the same try keeps them
  expect(find(patchTask(rec, 'T-1', { note: 'x' }, ISO), 'T-1')).toMatchObject({ live: { refused: ['README.md'] } })
})

test('the worker prompts say how to ask and what a refused edit means, with no QUESTION / OPTIONS / NEED FILES wording', () => {
  const [c] = boardWith('auto', ['npm test'])
  const [i] = boardWith('auto', ['npm test'], { kind: 'investigation' } as Partial<BoardTask>)
  for (const p of [WORKER_PROMPT(c.tasks[0]!, c, WT), WORKER_PROMPT(i.tasks[0]!, i, WT)]) {
    expect(p).toContain('To ask the owner something, call the ask_owner tool. If an edit is refused as outside your files, stop and hand back.')
    expect(p).not.toMatch(/QUESTION|OPTIONS|NEED FILES/)
  }
})

test('T-1580: the change, investigation and errand worker prompts say to end a pull request with the symcc line, not Claude Code\'s', () => {
  const [c] = boardWith('auto', ['npm test'])
  const [i] = boardWith('auto', ['npm test'], { kind: 'investigation' } as Partial<BoardTask>)
  const [e] = boardWith('auto', ['npm test'], { kind: 'errand' } as Partial<BoardTask>)
  for (const p of [WORKER_PROMPT(c.tasks[0]!, c, WT), WORKER_PROMPT(i.tasks[0]!, i, WT), WORKER_PROMPT(e.tasks[0]!, e, WT)]) {
    expect(p).toContain(createdWithLine(S.N.name))
    expect(p).toContain('instead of the default "Generated with" line the coding tool adds')
  }
})

/** A board where T-1 (files src/) waits after its worker's edits of `files` were refused. */
async function askedForFiles(files: string[]) {
  const w = world()
  const [b] = boardWith('auto')
  await saveBoard(w.$, patchTask(b, 'T-1', { status: 'waiting', ask: { by: 'symcc', text: `T-1 needs to change files outside its list: ${files.join(', ')}. Allow them?`, files, asked_at: '' }, note: 'waiting for you' } as Partial<BoardTask>, ISO))
  let saves = 0
  const fs = (w.$ as { fs: { write: (p: string, t: string) => Promise<void> } }).fs
  const write = fs.write
  fs.write = async (p, text) => ((saves += p.startsWith(`${BOARD}.`) && p.endsWith('.tmp') ? 1 : 0), write(p, text))
  return { w, saves: () => saves }
}

test('Allow on a file request widens the files and sends the task back to work in one change; the lead is told at once (T-968)', async () => {
  const { w, saves } = await askedForFiles(['README.md', 'docs/a.md'])
  await allowAskedFiles(w.$, 'T-1', true)
  const t = find(await load(w.$), 'T-1')!
  expect(saves()).toBe(1)
  expect(t.status).toBe('todo')
  expect(t.files).toEqual(['src/', 'README.md', 'docs/a.md'])
  expect(t.timeline.at(-1)?.text).toBe('try 1  waiting for you (files) → to do  · you allowed the files')
  expect(t.ask).toBeUndefined()
  expect(t).not.toHaveProperty('ask')
  expect(leadQueue).toEqual(['The owner allowed README.md, docs/a.md for T-1 on the board; it went back to work. Don\'t ask the owner about these files again.'])
  expect(meanwhile).toEqual([])
})

test("Don't allow keeps the task waiting with a note and tells the lead at once", async () => {
  const { w } = await askedForFiles(['README.md'])
  await refuseAskedFiles(w.$, 'T-1')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('waiting')
  expect(t.note).toBe('files not allowed')
  expect(t.files).toEqual(['src/'])
  expect(leadQueue.join('\n')).toContain("The owner didn't allow README.md for T-1: drop it or narrow the plan")
})

test('Allow or Don\'t allow on a task that does not wait for files is refused', async () => {
  const w = world()
  const [b] = boardWith('auto')
  await saveBoard(w.$, patchTask(b, 'T-1', { status: 'waiting', ask: { by: 'lead', text: 'Which colour?', asked_at: '' } }, ISO))
  await expect(allowAskedFiles(w.$, 'T-1', true)).rejects.toThrow('not waiting for files')
  await expect(refuseAskedFiles(w.$, 'T-1')).rejects.toThrow('not waiting for files')
})

test('"T-1 needs you" is queued once per waiting question with notify on, and not with notify off or in another session', async () => {
  saidNeedsYou.clear()
  await workerAnswers('', { ask: { question: 'which colour?' } })
  expect(sayQueue).toEqual(['?T-1'])
  expect(spokenLine(sayQueue)).toBe('T-1 needs you')
  // the same question again (same try): not said twice
  await workerAnswers('', { ask: { question: 'which colour?' } })
  expect(sayQueue).toEqual([])
  saidNeedsYou.clear()
  await workerAnswers('', { notify: 'off', ask: { question: 'which colour?' } })
  expect(sayQueue).toEqual([])
  await workerAnswers('', { driving: false, ask: { question: 'which colour?' } })
  expect(sayQueue).toEqual([])
})

test('the spoken line joins merged tasks and tasks that need the owner', () => {
  expect(spokenLine(['T-3'])).toBe('T-3 done')
  expect(spokenLine(['?T-5'])).toBe('T-5 needs you')
  expect(spokenLine(['T-3', '?T-5', '?T-6'])).toBe('T-3 done. T-5 and T-6 need you')
  expect(spokenLine([])).toBe('')
})

// ---------------- timeline lines of a change ----------------

test('change on a running task adds a restart line naming the fields that changed, and a line for widened files', async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, b)
  await runTool(w.$, 'change', { task: 'T-1', details: 'new plan', files: ['src/', 'docs/a.md', 'tests/'] })
  const t = find(await load(w.$), 'T-1')!
  expect(t.timeline.some(h => h.text.includes('the task was changed (details, files)'))).toBe(true)
  expect(t.timeline.map(h => h.text)).toContain('files widened: + docs/a.md, + tests/')
})

test('changing only priority or after on a running task keeps its worker and saves the change; details still restarts it', async () => {
  const w = world()
  const [b0] = boardWith('review')
  const [b] = addTask(b0, { origin: { why: 'a test' }, title: 'Other', files: ['docs/'] }, ISO)
  await saveBoard(w.$, b)
  expect(find(b, 'T-1')!.status).toBe('doing')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  const said = await runTool(w.$, 'change', { task: 'T-1', priority: 7, after: ['T-2'] })
  const t = find(await load(w.$), 'T-1')!
  expect(String(said)).toContain('its worker keeps running')
  expect(t.status).toBe('doing')
  expect(t.priority).toBe(7)
  expect(t.after).toEqual(['T-2'])
  expect(t.timeline.some(h => h.text.includes('restarted'))).toBe(false)
  expect(t.timeline.map(h => h.text)).toContain('waits on changed: nothing → T-2')
  expect(workers.has('ag1')).toBe(true)
  // The old order field is refused, and the running task is not restarted.
  await expect(runTool(w.$, 'change', { task: 'T-1', order: 1 })).rejects.toThrow('Nothing changed: order is gone; use priority (-20 to 19, lower runs first)')
  expect(workers.has('ag1')).toBe(true)
  expect(find(await load(w.$), 'T-1')!.timeline.some(h => h.text.includes('restarted'))).toBe(false)
  await runTool(w.$, 'change', { task: 'T-1', details: 'new plan' })
  const r = find(await load(w.$), 'T-1')!
  expect(r.timeline.some(h => h.text.includes('the task was changed (details)'))).toBe(true)
  expect(workers.has('ag1')).toBe(false)
  workers.delete('ag1')
})

test('T-967: add and change set a priority (a whole number from -20 to 19) and refuse 20, -21, 1.5 and text', async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, b)
  let n = 0
  const add = (x: Record<string, unknown>) => runTool(w.$, 'add', { title: `New ${++n}`, details: 'd', why: 'a test', origin_by: 'lead', ...x })
  expect(String(await add({}))).toContain('added T-2')
  expect(find(await load(w.$), 'T-2')!.priority).toBe(0)
  expect(String(await add({ priority: -2 }))).toContain('added T-3')
  expect(find(await load(w.$), 'T-3')!.priority).toBe(-2)
  for (const bad of [20, -21, 1.5, 'soon']) {
    await expect(add({ priority: bad })).rejects.toThrow('whole number from -20 to 19')
    await expect(runTool(w.$, 'change', { task: 'T-3', priority: bad })).rejects.toThrow('whole number from -20 to 19')
  }
  expect((await load(w.$)).tasks.length).toBe(3)
  expect(find(await load(w.$), 'T-3')!.priority).toBe(-2)
  await runTool(w.$, 'change', { task: 'T-3', priority: 19 })
  expect(find(await load(w.$), 'T-3')!.priority).toBe(19)
  await runTool(w.$, 'change', { task: 'T-3', priority: -20 })
  expect(find(await load(w.$), 'T-3')!.priority).toBe(-20)
  expect(TOOLS().find(t => t.name === 'add')!.inputSchema.properties).not.toHaveProperty('order')
})

test("the owner's answer to a waiting task goes into its details and its timeline", async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, patchTask(b, 'T-1', { status: 'waiting', ask: { by: 'lead', text: 'Which docs?', asked_at: '' }, note: 'waiting for you' }, ISO))
  await runTool(w.$, 'change', { task: 'T-1', answer: 'ok' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.timeline.at(-1)?.text).toBe('try 1  waiting for you (question) → to do  · you answered: “ok”')
  expect(t.details).toContain('Owner\'s answer to "Which docs?": ok')
  expect(t.timeline.some(l => l.text.includes('restarted'))).toBe(false)
})

test('an answer to a task that is doing again (answered on the board first) changes nothing and keeps its worker', async () => {
  const w = world()
  const [b] = boardWith('review', [], { timeline: hist('the owner answered: “blue”') })
  await saveBoard(w.$, b)
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  const said = await runTool(w.$, 'change', { task: 'T-1', answer: 'red', priority: 3 })
  const t = find(await load(w.$), 'T-1')!
  expect(said).toBe('T-1 was already answered (it is doing now, the owner answered: “blue”); nothing changed. To add something, use add_details. The other changes (priority) were not made either; send them again without answer.')
  expect(t.status).toBe('doing')
  expect(t.details).toBe(find(b, 'T-1')!.details)
  expect(t.priority).toBe(find(b, 'T-1')!.priority)
  expect(t.timeline).toEqual(find(b, 'T-1')!.timeline)
  expect(workers.has('ag1')).toBe(true)
  workers.delete('ag1')
})

test('T-1160: an already-answered reply names every other change field given, in the one field order', async () => {
  const w = world()
  const [b] = boardWith('review', [], { timeline: hist('the owner answered: “blue”') })
  await saveBoard(w.$, b)
  const all = { title: 'x', details: 'd', add_details: 'n', files: ['a'], after: ['T-9'], priority: 1, needs_review: true, backlog: false, role: 'general', kind: 'change', merge_into: 'main', project: 'p' }
  const said = await runTool(w.$, 'change', { task: 'T-1', answer: 'red', ...all })
  expect(said).toContain('The other changes (title, details, add_details, files, after, priority, needs_review, backlog, role, kind, merge_into, project) were not made either')
  await expect(runTool(w.$, 'change', { task: 'T-1', stage: 'tests', project: 'p' })).rejects.toThrow('Send project in a separate change call')
})

test('an answer to a task in review or to do changes nothing', async () => {
  for (const status of ['review', 'todo'] as const) {
    const w = world()
    const [b] = boardWith('review', [], { status })
    await saveBoard(w.$, b)
    const said = await runTool(w.$, 'change', { task: 'T-1', answer: 'red' })
    const t = find(await load(w.$), 'T-1')!
    expect(said).toBe(`T-1 was already answered (it is ${status === 'review' ? 'ready for review' : 'to do'} now); nothing changed. To add something, use add_details.`)
    expect(t.status).toBe(status)
    expect(t.details).toBe(find(b, 'T-1')!.details)
    expect(t.timeline).toEqual(find(b, 'T-1')!.timeline)
  }
})

test('change add_details adds a note to the details, keeps the old text and writes a timeline line', async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, b)
  const before = find(b, 'T-1')!
  const said = await runTool(w.$, 'change', { task: 'T-1', add_details: 'also update the README' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.details.startsWith(before.details.trimEnd())).toBe(true)
  expect(t.details).toMatch(/\n\nNote \(lead, \d{4}-\d\d-\d\d\): also update the README$/)
  expect(t.timeline.map(h => h.text)).toContain('note from the lead')
  if (before.status === 'doing') expect(String(said)).toMatch(/restarting/)
})

/** T-1 on try 2: try 1 was sent back by the checker, try 2 started `ageMs` ago (board paused, so nothing claims it again). */
function sentBackBoard(ageMs: number): Board {
  const started = new Date(Date.now() - ageMs).toISOString()
  const [b] = boardWith('review', [], {
    attempts: 2,
    runs: [runBy('agent-one', ISO, { ended: ISO, ended_by: 'finished', ended_note: 'checker found problems' }), runBy('agent-two', started)],
    timeline: hist('created by the lead', 'try 1: checker found problems'),
  })
  return { ...b, mode: 'paused' }
}

test('T-678: a note within a minute of the retry after a checker send-back joins that try: same try number, no "restarted" run', async () => {
  const w = world()
  await saveBoard(w.$, sentBackBoard(10_000))
  const said = await runTool(w.$, 'change', { task: 'T-1', add_details: 'also check the README' })
  expect(String(said)).toMatch(/same try number/)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  // try 2 is taken back, so the next claim starts it again as try 2, with the note
  expect(t.attempts).toBe(1)
  expect(t.runs!.length).toBe(1)
  expect(t.runs!.some(r => r.ended_by === 'restarted')).toBe(false)
  expect(t.timeline.some(h => h.kind === 'restarted')).toBe(false)
  expect(t.timeline.map(h => h.text)).toContain('note from the lead')
  expect(t.details).toMatch(/also check the README$/)
  // T-479: the stopped try's worker id is still kept on the board after the next claim, so every copy refuses it
  const at = new Date().toISOString()
  const y = patchTask(await load(w.$), 'T-1', { status: 'doing', attempts: t.attempts + 1, runs: startRun(t.runs, at) }, at)
  const z = patchTask(y, 'T-1', { runs: withAgentStart(find(y, 'T-1')!.runs, 'worker', 'agent-three', at) }, at)
  const c = find(z, 'T-1')!
  expect(c.attempts).toBe(2)
  expect(onTask(c, 'agent-two')).toBe(true)
  expect(onTask(c, 'agent-one')).toBe(true)
  expect(workerIdOf(c)).toBe('agent-three')
})

/** T-1239: T-1 is doing on try 2 with a worker running (agent-two), the board paused so nothing claims it again. */
async function steerWorld() {
  const w = world()
  await saveBoard(w.$, sentBackBoard(120_000))
  workers.set('agent-two', { task: 'T-1', worktree: '/wt', branch: 'symcc/T-1', since: Date.now() })
  const sent: string[] = []
  w.$.agents.send = async (_to, text) => void sent.push(text)
  return { w, sent }
}

test('T-1239: a note to a task whose worker runs is sent to it: no restart, same try, a "steered" timeline line', async () => {
  try {
    const { w, sent } = await steerWorld()
    const said = await runTool(w.$, 'change', { task: 'T-1', add_details: 'mind the README' })
    expect(said).toBe('T-1 note added; sent to its running worker (no restart)')
    expect(sent).toEqual(["A note was added to your task (from the lead): mind the README. Take it into account and carry on; don't start over."])
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(2)
    expect(t.runs!.length).toBe(2)
    expect(t.runs![1]!.ended_by).toBeUndefined()
    expect(workers.has('agent-two')).toBe(true)
    expect(t.details).toMatch(/Note \(lead, [\d-]+\): mind the README$/)
    expect(t.timeline.map(h => h.text)).toContain('note from the lead')
    expect(t.timeline.some(h => h.kind === 'restarted')).toBe(false)
  } finally {
    cleanUp()
  }
})

test('T-1239: a files change on a running task still restarts it', async () => {
  try {
    const { w, sent } = await steerWorld()
    const said = await runTool(w.$, 'change', { task: 'T-1', files: ['src/new.ts'] })
    expect(String(said)).toMatch(/restarting/)
    expect(sent.length).toBe(0)
    expect(find(await load(w.$), 'T-1')!.timeline.some(h => h.kind === 'restarted')).toBe(true)
  } finally {
    cleanUp()
  }
})

test('T-1239: when sending fails, the note restarts the task and the answer says so', async () => {
  try {
    const { w } = await steerWorld()
    w.$.agents.send = async () => Promise.reject(new Error('no send here'))
    const said = String(await runTool(w.$, 'change', { task: 'T-1', add_details: 'mind the README' }))
    expect(said).toMatch(/restarting with the note/)
    expect(said).toMatch(/could not be sent to the running worker \(no send here\), so it restarts/)
    const t = find(await load(w.$), 'T-1')!
    expect(t.timeline.some(h => h.kind === 'restarted')).toBe(true)
  } finally {
    cleanUp()
  }
})

/** T-1244: T-1 waits on a question its worker (agent-ask) asked in try 1; the host can message a finished agent. */
async function askedWorld(remember = true, over: Record<string, unknown> = {}) {
  const w = world()
  const [b] = boardWith('review', [], {
    attempts: 1,
    status: 'waiting',
    ask: { by: 'worker', text: 'Which name?', asked_at: ISO },
    runs: [runBy('agent-ask', ISO, { ended: ISO, ended_by: 'asked', ended_note: 'question' })],
    timeline: hist('created by the lead'),
  })
  await saveBoard(w.$, { ...b, mode: 'auto', ...over } as typeof b)
  if (remember) askedWorkers.set('T-1', { agentId: 'agent-ask', attempts: 1, worktree: '/wt', branch: 'symcc/T-1' })
  const followed: string[] = []
  w.$.agents.followUp = async (_id, text) => void followed.push(text)
  return { w, followed }
}

test('T-1244: a paused board or symcc turned off: the answer sends nothing and the task goes to todo', async () => {
  for (const over of [{ mode: 'paused' }, { enabled: false }]) {
    try {
      const { w, followed } = await askedWorld(true, over)
      await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
      expect(followed).toEqual([])
      expect(find(await load(w.$), 'T-1')!.status).toBe('todo')
      expect(workers.size).toBe(0)
    } finally {
      workers.clear()
      askedWorkers.clear()
    }
  }
})

test('T-1244: the owner answers a worker that can still be reached: one message, same try, no new worker', async () => {
  try {
    const { w, followed } = await askedWorld()
    const said = String(await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' }))
    expect(said).toMatch(/same worker/)
    expect(followed).toEqual(['The owner answered your question: Use Foo. Carry on from where you stopped.'])
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(1)
    expect(t.runs!.length).toBe(1)
    expect(t.runs![0]!.ended).toBeUndefined()
    expect(workerIdOf(t)).toBe('agent-ask')
    expect(workers.get('agent-ask')?.task).toBe('T-1')
    expect(t.timeline.map(h => h.text).some(x => x.includes('you answered') && x.includes('→ worker'))).toBe(true)
    expect(t.details).toMatch(/Owner's answer to "Which name\?": Use Foo$/)
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1244: a worker that is not remembered (a reload) gets no message: a new worker starts as before', async () => {
  try {
    const { w, followed } = await askedWorld(false)
    await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
    expect(followed.length).toBe(0)
    expect(find(await load(w.$), 'T-1')!.status).toBe('todo')
    expect(workers.has('agent-ask')).toBe(false)
  } finally {
    cleanUp()
  }
})

/** T-2111: askedWorld's T-1, but its worker (agent-ask) asked for `ask` (files or a git command) and its try ended so. */
async function grantWorld(ask: BoardTask['ask'], note: string) {
  const { w } = await askedWorld(false)
  const runs = [runBy('agent-ask', ISO, { ended: ISO, ended_by: 'asked', ended_note: note })]
  await change(w.$, x => patchTask(x, 'T-1', { ask, runs, note: 'waiting for you' } as Partial<BoardTask>, ISO))
  return w
}

test('T-2111: after a granted file request or an allowed git command the new worker keeps try 1: attempts 1, one run', async () => {
  const cases = [
    { ask: makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', ISO, { files: ['README.md'] }), note: 'files outside its list' },
    { ask: makeAsk('symcc', 'T-1 wants to run git foo. Allow it?', ISO, { git: { command: 'git foo', reason: 'why' } }), note: 'a git command to allow' },
  ]
  for (const c of cases) {
    try {
      const w = await grantWorld(c.ask, c.note)
      await allowAskedFiles(w.$, 'T-1', true)
      const back = find(await load(w.$), 'T-1')!
      expect(back.status).toBe('todo')
      expect(selfRestart(back.runs!.at(-1))).toBe(true)
      const { t } = await startedT1({ ...restartFields(back), files: back.files, git_allows: back.git_allows })
      expect(t.status).toBe('doing')
      expect(t.attempts).toBe(1)
      expect(t.runs!.length).toBe(1)
      expect(t.runs![0]!.ended).toBeUndefined()
      expect(t.runs![0]!.restarts?.at(-1)?.why).toBe(c.note)
      expect(workerIdOf(t)).toBe('ag1')
      expect(stageTexts(t).at(-1)).toContain('try 1 ')
      // a claim that never started is undone back to the asked end (T-743's undoGoOn)
      const claimed = { ...back, status: 'doing' as const, live: { session: 'me', phase: 'claimed' as const }, runs: goOnRun(back.runs, ISO)! }
      expect(unclaimed(claimed, ISO).runs).toEqual(back.runs)
      expect(unclaimed(claimed, ISO).attempts).toBe(1)
    } finally {
      S.driving = false
      workers.clear()
      cleanUp()
    }
  }
  // a question's try (answered with a new worker) and a send-back still start a new try
  expect(selfRestart({ started: ISO, ended: ISO, ended_by: 'asked', ended_note: 'question' })).toBe(false)
  expect(selfRestart({ started: ISO, ended: ISO, ended_by: 'asked', ended_note: 'checker stop' })).toBe(false)
})

test("T-2123: after Don't allow on a file request or a git command, the lead's change starts a new try: attempts 2, two runs", async () => {
  const cases = [
    { ask: makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', ISO, { files: ['README.md'] }), note: 'files outside its list', refused: 'files not allowed' },
    { ask: makeAsk('symcc', 'T-1 wants to run git foo. Allow it?', ISO, { git: { command: 'git foo', reason: 'why' } }), note: 'a git command to allow', refused: 'git command not allowed' },
  ]
  for (const c of cases) {
    try {
      const w = await grantWorld(c.ask, c.note)
      await refuseAskedFiles(w.$, 'T-1', true)
      const refused = find(await load(w.$), 'T-1')!
      expect(refused.runs!.at(-1)!.ended_note).toBe(c.refused)
      expect(selfRestart(refused.runs!.at(-1))).toBe(false)
      await runTool(w.$, 'change', { task: 'T-1', details: 'narrower plan' })
      const back = find(await load(w.$), 'T-1')!
      expect(back.status).toBe('todo')
      const { t } = await startedT1({ ...restartFields(back), files: back.files, git_allows: back.git_allows })
      expect(t.status).toBe('doing')
      expect(t.attempts).toBe(2)
      expect(t.runs!.length).toBe(2)
      expect(selfRestart(t.runs!.at(-1))).toBe(false)
      expect(goOnRun(back.runs, ISO)).toBeNull()
    } finally {
      S.driving = false
      workers.clear()
      cleanUp()
    }
  }
})

test("T-2136: Allow after Don't allow on the same request keeps the same try: attempts 1, one run", async () => {
  const cases = [
    { ask: makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', ISO, { files: ['README.md'] }), note: 'files outside its list', refused: 'files not allowed' },
    { ask: makeAsk('symcc', 'T-1 wants to run git foo. Allow it?', ISO, { git: { command: 'git foo', reason: 'why' } }), note: 'a git command to allow', refused: 'git command not allowed' },
  ]
  for (const c of cases) {
    try {
      const w = await grantWorld(c.ask, c.note)
      await refuseAskedFiles(w.$, 'T-1', true)
      expect(find(await load(w.$), 'T-1')!.runs!.at(-1)!.ended_note).toBe(c.refused)
      await allowAskedFiles(w.$, 'T-1', true)
      const back = find(await load(w.$), 'T-1')!
      expect(back.status).toBe('todo')
      expect(back.runs!.at(-1)!.ended_note).toBe(c.note)
      expect(selfRestart(back.runs!.at(-1))).toBe(true)
      const { t } = await startedT1({ ...restartFields(back), files: back.files, git_allows: back.git_allows })
      expect(t.status).toBe('doing')
      expect(t.attempts).toBe(1)
      expect(t.runs!.length).toBe(1)
      expect(t.runs![0]!.restarts?.at(-1)?.why).toBe(c.note)
    } finally {
      S.driving = false
      workers.clear()
      cleanUp()
    }
  }
})

/** T-2112: what a host's followUp was sent: [agent id, text] */
function followedInto(w: ReturnType<typeof world>, to: [string, string][]) {
  w.$.agents.followUp = async (id, text) => void to.push([id, text])
}

/** T-2112: the task after a grant that the same worker carried on: same try, its one run open again. */
function expectSameWorker(t: BoardTask, sent: [string, string][], id: string, text: string) {
  expect(sent).toEqual([[id, text]])
  expect(t.status).toBe('doing')
  expect(t.attempts).toBe(1)
  expect(t.runs!.length).toBe(1)
  expect(t.runs![0]!.ended).toBeUndefined()
  expect(workerIdOf(t)).toBe(id)
  expect(workers.get(id)?.task).toBe('T-1')
  expect(t.timeline.at(-1)?.text).toMatch(/→ worker  · you allowed the (files|git command)/)
}

test('T-2112: a granted file request and an allowed git command each send one follow-up to the same worker: try 1 goes on', async () => {
  // files: the worker (ag1) hands back with files outside its list; the owner allows them
  try {
    const sent: [string, string][] = []
    const { w } = await workerAnswers('I need README.md.', { notify: 'off', requested: ['README.md'], task: { runs: [runBy('ag1', ISO)] }, before: x => followedInto(x, sent) })
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    workers.clear()
    const said = await allowAskedFiles(w.$, 'T-1', true)
    expect(said).toMatch(/same worker carries on/)
    const t = find(await load(w.$), 'T-1')!
    expectSameWorker(t, sent, 'ag1', FILES_ALLOWED_TEXT(['README.md']))
    expect(t.files).toContain('README.md')
    expect(t.ask).toBeUndefined()
    expect(askedWorkers.has('T-1')).toBe(false)
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
  // git: the worker's refused git push becomes a request; the owner allows it
  try {
    const sent: [string, string][] = []
    const { f } = await gitRequested('git push origin main', async () => undefined, x => followedInto(x, sent))
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    const said = await allowAskedFiles(f.$, 'T-1', true)
    expect(said).toMatch(/same worker carries on/)
    const t = find(await load(f.$), 'T-1')!
    expectSameWorker(t, sent, 'ag1', GIT_ALLOWED_TEXT('git push origin main'))
    expect(t.git_allows).toEqual([{ command: 'git push origin main' }])
    expect(leadQueue.join('\n')).toContain('The owner allowed the git command `git push origin main` for T-1')
    // the same worker's next identical command passes now
    expect(await checkEdit(f.$, 'ag1', { command: 'git push origin main' })).toBeUndefined()
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
})

test('T-2112: the lead widening the files of a waiting file request sends the same worker on; files that leave one out do not', async () => {
  const ask = makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', ISO, { files: ['README.md'] })
  try {
    const w = await grantWorld(ask, 'files outside its list')
    askedWorkers.set('T-1', { agentId: 'agent-ask', attempts: 1, worktree: '/wt', branch: 'symcc/T-1' })
    const sent: [string, string][] = []
    followedInto(w, sent)
    const said = String(await runTool(w.$, 'change', { task: 'T-1', files: ['src/a.ts', 'README.md'] }))
    expect(said).toMatch(/same worker/)
    const t = find(await load(w.$), 'T-1')!
    expectSameWorker(t, sent, 'agent-ask', FILES_ALLOWED_TEXT(['README.md']))
    expect(t.files).toEqual(['src/a.ts', 'README.md'])
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
  try {
    const w = await grantWorld(ask, 'files outside its list')
    askedWorkers.set('T-1', { agentId: 'agent-ask', attempts: 1, worktree: '/wt', branch: 'symcc/T-1' })
    const sent: [string, string][] = []
    followedInto(w, sent)
    await runTool(w.$, 'change', { task: 'T-1', files: ['src/a.ts'] })
    expect(sent).toEqual([])
    expect(workers.size).toBe(0)
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
})

test('T-2112: a follow-up that throws or is not delivered still grants: the old path saves the files or command, back to todo', async () => {
  try {
    const { w } = await workerAnswers('I need README.md.', {
      notify: 'off', requested: ['README.md'], task: { runs: [runBy('ag1', ISO)] },
      before: x => { x.$.agents.followUp = async () => { throw new Error('session closed') } },
    })
    workers.clear()
    const said = await allowAskedFiles(w.$, 'T-1', true)
    expect(said).toMatch(/files allowed \(README\.md\); back to work/)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('todo')
    expect(t.files).toContain('README.md')
    expect(workers.size).toBe(0)
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
  try {
    const { f } = await gitRequested('git push origin main', async () => undefined, x => { x.$.agents.followUp = async () => ({ isDelivered: false }) })
    const said = await allowAskedFiles(f.$, 'T-1', true)
    expect(said).toMatch(/git command allowed \(git push origin main\); back to work/)
    const t = find(await load(f.$), 'T-1')!
    expect(t.status).toBe('todo')
    expect(t.git_allows).toEqual([{ command: 'git push origin main' }])
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
})

test("T-2136: Allow after Don't allow with the asking worker still reachable sends the same worker on", async () => {
  /** after the grant: the same try goes on with ag1, its one run open again */
  const expectGoesOn = async ($: ReturnType<typeof world>['$'], said: string, sent: [string, string][], text: string, why: string) => {
    expect(said).toMatch(/same worker carries on/)
    const t = find(await load($), 'T-1')!
    expect(sent).toEqual([['ag1', text]])
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(1)
    expect(t.runs!.length).toBe(1)
    expect(t.runs![0]!.ended).toBeUndefined()
    expect(t.runs![0]!.ended_note).toBeUndefined()
    expect(t.runs![0]!.restarts?.at(-1)?.why).toBe(why)
    expect(askedWorkers.has('T-1')).toBe(false)
  }
  // files
  try {
    const sent: [string, string][] = []
    const { w } = await workerAnswers('I need README.md.', { notify: 'off', requested: ['README.md'], task: { runs: [runBy('ag1', ISO)] }, before: x => followedInto(x, sent) })
    workers.clear()
    await refuseAskedFiles(w.$, 'T-1', true)
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    const said = await allowAskedFiles(w.$, 'T-1', true)
    await expectGoesOn(w.$, said, sent, FILES_ALLOWED_TEXT(['README.md']), 'files allowed')
    expect(find(await load(w.$), 'T-1')!.files).toContain('README.md')
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
  // git command
  try {
    const sent: [string, string][] = []
    const { f } = await gitRequested('git push origin main', async () => undefined, x => followedInto(x, sent))
    await refuseAskedFiles(f.$, 'T-1', true)
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    const said = await allowAskedFiles(f.$, 'T-1', true)
    await expectGoesOn(f.$, said, sent, GIT_ALLOWED_TEXT('git push origin main'), 'git command allowed')
    expect(find(await load(f.$), 'T-1')!.git_allows).toEqual([{ command: 'git push origin main' }])
  } finally {
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
  // the follow-up throws: the old path, back to todo, and the next worker keeps the same try
  try {
    const { w } = await workerAnswers('I need README.md.', {
      notify: 'off', requested: ['README.md'], task: { runs: [runBy('ag1', ISO)] },
      before: x => { x.$.agents.followUp = async () => { throw new Error('session closed') } },
    })
    workers.clear()
    await refuseAskedFiles(w.$, 'T-1', true)
    expect(askedWorkers.get('T-1')?.agentId).toBe('ag1')
    const said = await allowAskedFiles(w.$, 'T-1', true)
    expect(said).toMatch(/files allowed \(README\.md\); back to work/)
    const back = find(await load(w.$), 'T-1')!
    expect(back.status).toBe('todo')
    expect(back.runs!.at(-1)!.ended_note).toBe('files outside its list')
    expect(askedWorkers.has('T-1')).toBe(false)
    askedWorkers.clear()
    workers.clear()
    cleanUp()
    const { t } = await startedT1({ ...restartFields(back), files: back.files })
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(1)
    expect(t.runs!.length).toBe(1)
  } finally {
    S.driving = false
    askedWorkers.clear()
    workers.clear()
    cleanUp()
  }
})

test('T-2112: on a host whose follow-up only reads (Node) a grant sends nothing: a new worker starts on try 1', async () => {
  const cases = [
    { ask: makeAsk('symcc', 'T-1 needs to change files outside its list: README.md. Allow them?', ISO, { files: ['README.md'] }), note: 'files outside its list' },
    { ask: makeAsk('symcc', 'T-1 wants to run git foo. Allow it?', ISO, { git: { command: 'git foo', reason: 'why' } }), note: 'a git command to allow' },
  ]
  for (const c of cases) {
    try {
      const w = await grantWorld(c.ask, c.note)
      askedWorkers.set('T-1', { agentId: 'agent-ask', attempts: 1, worktree: '/wt', branch: 'symcc/T-1' })
      const sent: [string, string][] = []
      followedInto(w, sent)
      w.$.agents.followUpReadsOnly = true
      const said = await allowAskedFiles(w.$, 'T-1', true)
      expect(said).not.toMatch(/same worker/)
      expect(sent).toEqual([])
      expect(workers.size).toBe(0)
      expect(askedWorkers.has('T-1')).toBe(false)
      const back = find(await load(w.$), 'T-1')!
      expect(back.status).toBe('todo')
      const { t } = await startedT1({ ...restartFields(back), files: back.files, git_allows: back.git_allows })
      expect(t.attempts).toBe(1)
      expect(t.runs!.length).toBe(1)
      expect(workerIdOf(t)).toBe('ag1')
    } finally {
      S.driving = false
      askedWorkers.clear()
      workers.clear()
      cleanUp()
    }
  }
})

test('T-2111: a hand-back that asks (a question, or files outside its list) starts no debrief; a plain one still does', async () => {
  const follow = (w: ReturnType<typeof world>, to: string[]) => { w.$.agents.followUp = async id => void to.push(id) }
  try {
    for (const o of [{ ask: { question: 'Which name?' } }, { requested: ['README.md'] }]) {
      const sent: string[] = []
      const { t } = await workerAnswers('I asked.', { notify: 'off', ...o, before: w => follow(w, sent) })
      expect(t.status).toBe('waiting')
      expect(sent).toEqual([])
      expect(debriefs.size).toBe(0)
      askedWorkers.clear()
    }
  } finally {
    askedWorkers.clear()
    resetDebriefs()
  }
  const sent: string[] = []
  await workerAnswers('made the change', { notify: 'off', before: w => follow(w, sent) })
  expect(sent).toEqual(['ag1'])
  resetDebriefs()
})

test('T-1244: a message that fails or is not delivered starts a new worker as before', async () => {
  try {
    for (const bad of [async () => Promise.reject(new Error('gone')), async () => ({ isDelivered: false })]) {
      const { w } = await askedWorld()
      w.$.agents.followUp = bad
      await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
      const t = find(await load(w.$), 'T-1')!
      expect(t.status).toBe('todo')
      expect(workers.has('agent-ask')).toBe(false)
      askedWorkers.clear()
    }
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1255: a full board (max_parallel 1, another worker running): the answer still resumes the same worker', async () => {
  try {
    const { w, followed } = await askedWorld(true, { max_parallel: 1 })
    workers.set('agent-other', { task: 'T-9', worktree: '/wt9', branch: 'symcc/T-9', since: Date.now() })
    await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
    expect(followed.length).toBe(1)
    expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
    expect(workers.get('agent-ask')?.task).toBe('T-1')
    expect(workers.size).toBe(2)
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

test("T-1257: the answer to the same worker keeps the owner's added minutes and an open time question", async () => {
  try {
    const timeline = [
      ...hist('created by the lead'),
      { at: ISO, kind: 'step' as const, text: 'try 1  you gave it more time', try: 1, more: 30 },
      { at: ISO, kind: 'out-of-time' as const, text: 'try 1  over its time limit; asked you for more time', try: 1, time: 'asked' as const },
    ]
    const { w, followed } = await askedWorld(true, {})
    await change(w.$, x => patchTask(x, 'T-1', { timeline } as Partial<BoardTask>, ISO))
    await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
    expect(followed.length).toBe(1)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.live?.extra_minutes).toBe(30)
    expect(t.live?.time_ask).toBe(ISO)
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

/**
 * T-1258: askedWorld with max_minutes 45, try 1 holding `timeline` lines, and its run having worked 50 active minutes
 * that ended (asked) 3 h ago; the owner then answers, and the same worker (agent-ask) goes on.
 */
async function askedAfter50(timeline: BoardTask['timeline']) {
  const MIN = 60_000
  const asked = Date.now() - 3 * 60 * MIN
  const started = new Date(asked - 50 * MIN).toISOString()
  const ended = new Date(asked).toISOString()
  const { w, followed } = await askedWorld(true, { max_minutes: 45 })
  await change(w.$, x => patchTask(x, 'T-1', { timeline: [...hist('created by the lead'), ...timeline], runs: [runBy('agent-ask', started, { ended, ended_by: 'asked', ended_note: 'question' })] } as Partial<BoardTask>, ISO))
  await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
  return { w, followed }
}
const PLUS_30 = { at: ISO, kind: 'step' as const, text: 'try 1  you gave it more time', try: 1, more: 30 }
const TIME_UP = { at: ISO, kind: 'out-of-time' as const, text: 'try 1  time is up; the worker was told to hand back', try: 1, time: 'up' as const }

test('T-1258: a resumed worker with the owner\'s +30 min at 50 active minutes of 45: a watch tick does not ask for more time', async () => {
  try {
    const { w, followed } = await askedAfter50([PLUS_30])
    expect(followed.length).toBe(1)
    expect(find(await load(w.$), 'T-1')!.live?.extra_minutes).toBe(30)
    S.driving = true
    w.$.agents.list = async () => [{ id: 'agent-ask', kind: 'worker', status: 'running', description: 'T-1' }]
    leadQueue.length = 0
    await check(w.$)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.live?.time_ask).toBeUndefined()
    expect(t.timeline.some(h => h.text.includes('asked you for more time'))).toBe(false)
    expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
  } finally {
    S.driving = false
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1258: without the owner\'s +30 min the same resumed worker is asked for more time at the watch tick (the check above is real)', async () => {
  try {
    const { w } = await askedAfter50([])
    S.driving = true
    w.$.agents.list = async () => [{ id: 'agent-ask', kind: 'worker', status: 'running', description: 'T-1' }]
    await check(w.$)
    expect(find(await load(w.$), 'T-1')!.timeline.filter(h => h.text.includes('asked you for more time')).length).toBe(1)
  } finally {
    S.driving = false
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1258: a worker the owner told "Stop it" stays wrapping up when the answer resumes it', async () => {
  try {
    const { w, followed } = await askedAfter50([TIME_UP])
    expect(followed.length).toBe(1)
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.live?.wrap_up).toBeDefined()
    expect(t.live?.time_ask).toBeUndefined()
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1253: the board is changed before the answer is sent; a failed send leaves no resumed worker', async () => {
  try {
    const { w } = await askedWorld()
    let seen = ''
    w.$.agents.followUp = async () => {
      seen = find(await load(w.$), 'T-1')!.status
      throw new Error('gone')
    }
    await runTool(w.$, 'change', { task: 'T-1', answer: 'Use Foo' })
    expect(seen).toBe('doing')
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('todo')
    expect(t.details.split("Owner's answer").length).toBe(2)
    expect(workers.has('agent-ask')).toBe(false)
  } finally {
    askedWorkers.clear()
    cleanUp()
  }
})

test('T-1239: a note on a task whose work is handed back (checker or tests) is not sent to the worker', async () => {
  try {
    const { w, sent } = await steerWorld()
    await change(w.$, b => [patchTask(b, 'T-1', { live: { checking: { step: 'prep', at: ISO } } }, ISO), null])
    await runTool(w.$, 'change', { task: 'T-1', add_details: 'mind the README' }).catch(() => undefined)
    expect(sent.length).toBe(0)
  } finally {
    cleanUp()
  }
})

test('T-678: a note on a try that has run over a minute still restarts it as before', async () => {
  const w = world()
  await saveBoard(w.$, sentBackBoard(120_000))
  const said = await runTool(w.$, 'change', { task: 'T-1', add_details: 'also check the README' })
  expect(String(said)).toMatch(/restarting with the note/)
  const t = find(await load(w.$), 'T-1')!
  expect(t.attempts).toBe(2)
  expect(t.runs!.length).toBe(2)
  expect(t.runs![1]!.ended_by).toBe('restarted')
  expect(t.timeline.some(h => h.kind === 'restarted')).toBe(true)
})

test('change with both details and add_details is refused and changes nothing', async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, b)
  await expect(runTool(w.$, 'change', { task: 'T-1', details: 'new', add_details: 'note' })).rejects.toThrow(/either details .* or add_details/)
  expect(find(await load(w.$), 'T-1')!.details).toBe(find(b, 'T-1')!.details)
})

test('pause of a running task and resume both leave a timeline line', async () => {
  const w = world()
  const [b] = boardWith('review')
  await saveBoard(w.$, b)
  await runTool(w.$, 'pause', { task: 'T-1' })
  await runTool(w.$, 'resume', { task: 'T-1' })
  const t = find(await load(w.$), 'T-1')!
  expect(t.timeline.slice(-2).map(h => h.text)).toEqual(['try 1  worker → paused  · paused', 'try 1  paused → to do  · resumed after a pause'])
})

test('change on a paused task keeps it paused with the change saved, and resume still starts it', async () => {
  const w = world()
  const [b0] = boardWith('review', [], { status: 'paused', note: 'paused' })
  const [b] = addTask(b0, { origin: { why: 'a test' }, title: 'Before it' }, ISO)
  await saveBoard(w.$, b)
  const changes: Record<string, unknown>[] = [
    { title: 'New title' }, { details: 'new plan' }, { add_details: 'also the README' },
    { files: ['src/', 'tests/'] }, { after: ['T-2'] }, { priority: 7 },
  ]
  for (const c of changes) {
    const said = await runTool(w.$, 'change', { task: 'T-1', ...c })
    expect(String(said)).toMatch(/still paused/)
    expect(find(await load(w.$), 'T-1')!.status).toBe('paused')
  }
  const t = find(await load(w.$), 'T-1')!
  expect(t.title).toBe('New title')
  expect(t.details).toMatch(/^new plan\n\nNote \(lead, \d{4}-\d\d-\d\d\): also the README$/)
  expect(t.files).toEqual(['src/', 'tests/'])
  expect(t.after).toEqual(['T-2'])
  expect(t.priority).toBe(7)
  expect(t.note).toBe('paused')
  await runTool(w.$, 'resume', { task: 'T-1' })
  expect(find(await load(w.$), 'T-1')!.status).toBe('todo')
})

// ---------------- each try's full report ----------------

const REPORT1 = `${ROOT}/.symcc/reports/T-1-try-1.md`

/** T-1 is "doing" (try 1, one run) with worker ag1, which then answers `answer`; the fake git and the task as given. */
async function finishes(answer: string, g: Partial<Git> = {}, extra: Partial<BoardTask> = {}, rec: Rec = {}) {
  const w = world(g)
  const [b0] = boardWith('auto', ['npm test'], { timeline: hist('created by the lead'), runs: [{ started: ISO }], ...extra })
  await saveBoard(w.$, recorded(b0, rec))
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', answer)
  return { w, t: find(await load(w.$), 'T-1')! }
}

test("a try's full report is saved to .symcc/reports through a temp file, with its path on the run", async () => {
  const long = `I changed src/a.ts.\n\n${'Every word here counts. '.repeat(400)}\nThe end.`
  const { w, t } = await finishes(long)
  expect(t.status).toBe('done')
  expect(t.runs![0]!.report).toBe('.symcc/reports/T-1-try-1.md')
  // kept in full, not cut to the old 600 characters
  expect(w.files.get(REPORT1)).toBe(`${long.trim()}\n`)
  expect([...w.files.keys()].filter(p => p.startsWith(`${REPORT1}.`) && p.endsWith('.tmp'))).toEqual([])
  expect(w.calls.some(c => tmpMove(c, REPORT1))).toBe(true)
  // the timeline line stays short and ends cleanly, never inside a word
  // T-1575: the worker's words never go into a timeline line at all; they stay in the report
  expect(t.timeline.every(l => l.text.length < 200 && !l.text.includes('Every word'))).toBe(true)
})

test('a report longer than the cap is kept up to the cap, with a line saying it was cut', async () => {
  const { w } = await finishes(`START ${'y'.repeat(REPORT_MAX_CHARS + 5000)}`)
  const text = w.files.get(REPORT1)!
  expect(text.startsWith(`START ${'y'.repeat(100)}`)).toBe(true)
  expect(text.length).toBeLessThan(REPORT_MAX_CHARS + 200)
  expect(text).toContain('(cut here: the report was longer than 50 KB)')
})

test("a try that asked the owner saves its text as the try's report too", async () => {
  const { w, t } = await finishes('I looked around; README.md was refused.', {}, {}, { requested: ['README.md'] })
  expect(t.status).toBe('waiting')
  expect(t.runs![0]!.report).toBe('.symcc/reports/T-1-try-1.md')
  expect(w.files.get(REPORT1)).toContain('README.md was refused')
})

test('a report that cannot be saved is told once and never blocks the task', async () => {
  // a failing move: the task still goes on; told to the lead only once
  for (const n of [1, 2]) {
    const w = world()
    const [b0] = boardWith('auto', [], { runs: [{ started: ISO }] })
    await saveBoard(w.$, b0)
    const run = w.$
    const real = run.run
    run.run = async (a, o) => (a[0] === 'mv' && String(a[2]).includes('/reports/') ? { exitCode: 1, stdout: '', stderr: 'disk full' } : real(a, o))
    leadQueue.splice(0)
    workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
    await workerFinished(w.$, 'ag1', 'Done.')
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('done')
    expect(t.runs![0]!.report).toBeUndefined()
    expect(leadQueue.some(m => /could not save the worker's report/.test(m))).toBe(n === 1)
  }
})

test('merged work that adds a file under docs/research/ keeps it as a research note on the task', async () => {
  const { t } = await finishes('Wrote the note.', { changed: ['docs/research/market.md', 'docs/guide.md'] }, { files: ['docs/'] })
  expect(t.status).toBe('done')
  expect(t.research_notes).toEqual(['docs/research/market.md'])
  const { t: plain } = await finishes('Done.')
  expect(plain.research_notes).toBeUndefined()
})

// ---------------- what reaches the lead ----------------

/** A fake Host whose timer runs at once and whose messages to the lead are kept in `sent`. */
function leadWorld() {
  const sent: string[] = []
  const { host } = fakeHost({ clock: { after: (_ms, f) => (f(), { cancel() {} }) }, lead: { send: async text => void sent.push(text) } })
  S.leadTimer = null
  S.enabledNow = true
  leadQueue.splice(0)
  meanwhile.splice(0)
  return { $: host, sent }
}

test('T-995: a retry, a reload restart and a plain merge send no update; failed for good and a question still do', async () => {
  const { $, sent } = leadWorld()
  noteForLead('T-1 "x" conflicts; retrying on its own (1 of 2). Nothing to do.')
  noteForLead('✓ T-2 "y" merged into main.')
  expect(sent).toEqual([])
  expect(S.leadTimer).toBe(null)
  tellLead($, '✗ T-4 "w" was not merged: tests fail')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('- ✓ T-2 "y" merged into main.')
  expect(sent[0]).toContain('Meanwhile (nothing to answer):')
})

test("the owner's own actions are queued, not sent; the next real board update starts with them", () => {
  const { $, sent } = leadWorld()
  noteForLead('The owner approved T-127: merged.')
  noteForLead('The owner changed the settings: notify set to off')
  expect(sent).toEqual([])
  expect(S.leadTimer).toBe(null)
  tellLead($, 'T-3 "x" is ready for review.')
  expect(sent.length).toBe(1)
  const text = sent[0]!
  expect(text).toContain('Meanwhile (nothing to answer):\n- The owner approved T-127: merged.\n- The owner changed the settings: notify set to off\n\nT-3 "x" is ready for review.')
  expect(text.indexOf('Meanwhile')).toBeLessThan(text.indexOf('T-3'))
  expect(meanwhile.length).toBe(0)
  // the next update has no Meanwhile block
  S.leadTimer = null
  tellLead($, 'T-4 failed.')
  expect(sent[1]).not.toContain('Meanwhile')
})

test('T-1308: 15 Meanwhile lines are all delivered over two updates, none lost', () => {
  const { $, sent } = leadWorld()
  expect(meanwhileText([])).toBe('')
  for (let i = 1; i <= 15; i++) noteForLead(`line ${i}`)
  tellLead($, '✗ T-4 "w" was not merged: tests fail')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('- line 10')
  expect(sent[0]).not.toContain('line 11')
  expect(sent[0]).not.toContain('more')
  expect(meanwhile.length).toBe(5)
  S.leadTimer = null
  tellLead($, '✗ T-5 "v" was not merged: tests fail')
  expect(sent[1]).toContain('- line 11')
  expect(sent[1]).toContain('- line 15')
  expect(meanwhile.length).toBe(0)
})

test('T-1308: a completion wakes the lead and a completion-only update needs no reply; with a question it does', () => {
  const { $, sent } = leadWorld()
  tellLead($, '✓ T-2 "y" merged into main.', { kind: 'done' })
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('Reply with one short line per task, like "✓ T-5 merged   what it means". Nothing else; no questions, no new tasks unless something above needs them.')
  S.leadTimer = null
  S.leadTimer = { cancel() {} }
  tellLead($, '✓ T-3 "z" merged into main.', { kind: 'done' })
  tellLead($, 'T-9 "q" asks: which one?')
  const update = takeBoardUpdate()!
  expect(update).not.toContain('No reply needed')
  expect(update).toContain('Lead: decide what happens next')
  S.leadTimer = null
})

test('T-1308: a merge that left out secret-looking files keeps the normal ending', () => {
  const { $ } = leadWorld()
  S.leadTimer = { cancel() {} }
  tellLead($, '✓ T-1 "x" merged into main (abc); left out .env: the name looks like a secret, so it was not committed or merged (still in the folder).')
  const update = takeBoardUpdate()!
  expect(update).not.toContain('No reply needed')
  S.leadTimer = null
})

const QUIET_END = 'Nothing else; no questions, no new tasks unless something above needs them.'

test('T-1344: only lines given kind done or start make a quiet update; the text is never read', () => {
  const { $ } = leadWorld()
  $.features.wakeLead = 'next-turn'
  S.leadTimer = { cancel() {} }
  // (a) done lines alone, also one whose title says "ask the owner" (c)
  tellLead($, '✓ T-1 "x" merged into main.', { kind: 'done' })
  tellLead($, '✓ T-2 "ask the owner" merged into main.', { kind: 'done' })
  expect(takeBoardUpdate()!).toContain(QUIET_END)
  // (b) the same text with no kind needs a decision
  tellLead($, '✓ T-1 "x" merged into main.')
  expect(takeBoardUpdate()!).not.toContain(QUIET_END)
  // (d) a warning line with no kind, however it is worded
  tellLead($, '✓ T-3 "x" merged into main; the file .env was left out (reworded warning).')
  expect(takeBoardUpdate()!).not.toContain(QUIET_END)
  // (e) start lines
  tellLead($, `Starting worker w.${START_LINE_END}`, { kind: 'start' })
  expect(takeBoardUpdate()!).toContain(QUIET_END)
  // one line without a kind spoils a quiet update
  tellLead($, '✓ T-1 "x" merged into main.', { kind: 'done' })
  tellLead($, 'T-9 asks: which one?')
  expect(takeBoardUpdate()!).not.toContain(QUIET_END)
  S.leadTimer = null
})

test('owner settings changes are queued for the lead, not sent', async () => {
  const w = world()
  await saveBoard(w.$, emptyBoard())
  const out = await ownerSettings(w.$, { max_parallel: 5 }, 'from the board')
  expect(out).toContain('max_parallel')
  expect(leadQueue).toEqual([])
  expect(meanwhile.length).toBe(1)
  expect(meanwhile[0]).toContain('The owner changed the settings: ')
})

test('T-800: the mode-change answer says "approve merge", and board.json keeps "review"', async () => {
  const w = world()
  await saveBoard(w.$, emptyBoard())
  const out = await ownerSettings(w.$, { mode: 'review' }, 'from the board')
  expect(out).toContain('mode set to approve merge:')
  expect(out).not.toContain('mode set to review')
  expect((await load(w.$)).mode).toBe('review')
})

test('T-1308: a merge the owner approved wakes the lead with a completion line', async () => {
  const w = await inReview()
  await runTool(w.$, 'approve', { task: 'T-1' })
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(meanwhile).toEqual([])
  expect(leadQueue).toEqual([`✓ T-1 "Do it" merged into main (${H1.slice(0, 8)}); approved by the owner.`])
})

test("a worker's result still reaches the lead, as the outcome only (its report came as the hand-back)", async () => {
  const { t } = await finishes('I changed src/a.ts and added a very particular sentence.')
  expect(t.status).toBe('done')
  const msg = leadQueue.join('\n')
  expect(msg).toMatch(/^✓ T-1 "Do it" merged into main \([0-9a-f]{8}\)/)
  expect(msg).not.toContain('very particular sentence')
})

// ---------------- notify: off, sound or voice ----------------

/**
 * A fake machine for notify: `uname` answers `os` ('' = no uname, as on Windows, where `cmd /c ver`
 * answers instead), and only the programs in `programs` and the files in `files` are found.
 * Every command run is kept in `ran` (with its env), so a test can see nothing was played while looking.
 */
function machine(os: string, programs: string[], files: string[] = []) {
  const w = world()
  const ran: { argv: string[]; env?: Record<string, string> }[] = []
  const $ = w.$
  const real = $.run
  const real$exists = $.fs.exists
  $.run = async (argv, o = {}) => {
    if (['git', 'mv', 'ln', 'rm'].includes(argv[0]!)) return real(argv, o)
    ran.push({ argv: [...argv], ...(o.env ? { env: o.env } : {}) })
    const [cmd, ...rest] = argv
    if (cmd === 'uname') return os ? ok(os + '\n') : fail('not found', 127)
    if (cmd === 'cmd') return !os ? ok('\r\nMicrosoft Windows [Version 10.0.22631]\r\n') : fail('not found', 127)
    if (cmd === 'sh' && rest[0] === '-c' && rest[1]!.includes('command -v')) return ok(rest.slice(3).filter(p => programs.includes(p)).join('\n'))
    if (cmd === 'where') return programs.includes(rest[0]!) ? ok(`C:\\Windows\\${rest[0]}.exe`) : fail()
    return ok()
  }
  $.fs = { ...$.fs, exists: async (p: string) => files.includes(p) || (await real$exists(p)) }
  S.players = null
  S.toldUnplayable = false
  S.notifyWanted = null
  sayQueue.splice(0)
  return { ...w, ran }
}
const MAC_FILES = ['/System/Library/Sounds/Glass.aiff', '/System/Library/Sounds/Ping.aiff']
const FD = '/usr/share/sounds/freedesktop/stereo'
/** The programs looked up or run, in order (lookups as "?name"). */
const lookedUp = (ran: { argv: string[] }[]) => ran.map(r => (r.argv[0] === 'sh' ? '?programs' : r.argv[0] === 'where' ? `?${r.argv[1]}` : r.argv.join(' ')))

test('notify finds what the machine can play by looking for programs, once per session, playing nothing', async () => {
  const mac = machine('Darwin', ['say', 'afplay'], MAC_FILES)
  expect(await playable(mac.$)).toEqual({ system: 'mac', sound: true, voice: true })
  // only lookups: no say, afplay or other player was run
  expect(lookedUp(mac.ran).filter(x => !x.startsWith('?'))).toEqual(['uname -s'])
  // macOS: uname and one program lookup, no `test -f` per sound file (T-1445)
  expect(mac.ran.length).toBe(2)
  const n = mac.ran.length
  await playable(mac.$)
  expect(mac.ran.length).toBe(n)

  const linux = machine('Linux', ['paplay'], [`${FD}/complete.oga`])
  expect(await playable(linux.$)).toEqual({ system: 'linux', sound: true, voice: false })
  const linuxVoice = machine('Linux', ['espeak'])
  expect(await playable(linuxVoice.$)).toEqual({ system: 'linux', sound: false, voice: true })
  // paplay without a sound file can't chime; canberra needs no file
  expect((await playable(machine('Linux', ['paplay']).$)).sound).toBe(false)
  expect((await playable(machine('Linux', ['canberra-gtk-play']).$)).sound).toBe(true)

  // Windows: no uname; cmd /c ver says Windows, and PowerShell is looked up with where
  const win = machine('', ['powershell'])
  expect(await playable(win.$)).toEqual({ system: 'windows', sound: true, voice: true })
  expect(lookedUp(win.ran)).toEqual(['uname -s', '?programs', 'cmd /c ver', '?powershell'])
  // Git Bash on Windows answers uname with MINGW
  expect((await playable(machine('MINGW64_NT-10.0', ['powershell']).$)).system).toBe('windows')
  expect(await playable(machine('', []).$)).toEqual({ system: 'windows', sound: false, voice: false })
  expect(await playable(machine('FreeBSD', ['espeak']).$)).toEqual({ system: 'other', sound: false, voice: false })
})

test('sound plays a chime (a different one when a question waits), voice says the line; the text is an argument, never shell code', async () => {
  const evil = "T-3'; rm -rf ~; echo '"
  const mac = machine('Darwin', ['say', 'afplay'], MAC_FILES)
  expect(await playsFor(mac.$, 'voice', ['T-3'])).toEqual([{ argv: ['say', '-r', '200', 'repo: T-3 done'] }])
  expect(await playsFor(mac.$, 'sound 1', ['T-3'])).toEqual([{ argv: ['afplay', '/System/Library/Sounds/Glass.aiff'] }])
  expect(await playsFor(mac.$, 'sound 1', ['T-3', '?T-5'])).toEqual([{ argv: ['afplay', '/System/Library/Sounds/Ping.aiff'] }])
  expect(await playsFor(mac.$, 'off', ['T-3'])).toEqual([])
  expect(await playsFor(mac.$, 'voice', [evil])).toEqual([{ argv: ['say', '-r', '200', `repo: ${evil} done`] }])

  const linux = machine('Linux', ['spd-say', 'espeak', 'paplay', 'canberra-gtk-play'], [`${FD}/complete.oga`, `${FD}/bell.oga`])
  expect((await playsFor(linux.$, 'voice', ['T-3'])).map(p => p.argv)).toEqual([['spd-say', '-w', 'repo: T-3 done'], ['espeak', 'repo: T-3 done']])
  expect((await playsFor(linux.$, 'sound 1', ['?T-5'])).map(p => p.argv)).toEqual([['paplay', `${FD}/bell.oga`], ['canberra-gtk-play', '-i', 'bell']])
  // none saved: sound 2 where sounds play
  expect((await playsFor(linux.$, null, ['T-3']))[0]!.argv[0]).toBe('paplay')
  // none saved, speech only: voice
  const speechOnly = machine('Linux', ['spd-say'])
  expect((await playsFor(speechOnly.$, null, ['T-3']))[0]!.argv[0]).toBe('spd-say')

  // Windows: the text goes in an environment value the script reads, never into the script
  const win = machine('', ['powershell'])
  const [speak] = await playsFor(win.$, 'voice', [evil])
  expect(speak!.argv.slice(0, 4)).toEqual(['powershell', '-NoProfile', '-NonInteractive', '-Command'])
  expect(speak!.argv[4]).toBe(`Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak($env:${WIN_TEXT_VAR})`)
  expect(speak!.argv.join(' ')).not.toContain('rm -rf')
  expect(speak!.env).toEqual({ [WIN_TEXT_VAR]: `repo: ${evil} done` })
  const [chime] = await playsFor(win.$, 'sound 1', ['T-3'])
  expect(chime!.argv[4]).toContain('[System.Media.SystemSounds]::Asterisk.Play()')
  expect((await playsFor(win.$, 'sound 1', ['?T-3']))[0]!.argv[4]).toContain('Exclamation')
})

test('only the driving session plays, lines are joined, and the first command that works is the last one tried', async () => {
  const m = machine('Linux', ['spd-say', 'espeak'])
  const b = { ...emptyBoard(), notify: 'voice' as const }
  S.driving = false
  sayDone(m.$, b, 'T-3')
  expect(sayQueue).toEqual([])
  S.driving = true
  sayDone(m.$, { ...b, notify: 'off' }, 'T-3')
  expect(sayQueue).toEqual([])
  sayDone(m.$, b, 'T-3')
  sayDone(m.$, b, 'T-4')
  S.sayTimer = null
  await sayNext(m.$)
  S.driving = false
  const played = m.ran.filter(r => ['spd-say', 'espeak'].includes(r.argv[0]!))
  expect(played.map(r => r.argv)).toEqual([['spd-say', '-w', 'repo: T-3 and T-4 done']])
})

test('T-2045: the driving session tells the web board each notice (line, needs you, set) in notified.json; off and followers write none', async () => {
  const m = machine('Linux', ['paplay'], [`${FD}/complete.oga`])
  const file = `${S.root}/${S.N.dir}/${NOTICE_FILE}`
  const notice = async () => JSON.parse(await m.$.fs.read(file).catch(() => 'null'))
  const b = { ...emptyBoard(), notify: 'sound 4' as const }
  S.driving = true
  try {
    sayDone(m.$, { ...b, notify: 'off' }, 'T-3')
    S.sayTimer = null
    await sayNext(m.$)
    expect(await notice()).toBe(null)
    sayDone(m.$, b, 'T-3')
    S.sayTimer = null
    await sayNext(m.$)
    expect(await notice()).toMatchObject({ line: 'repo: T-3 done', needs_you: false, notify: 'sound 4', set: 4 })
    sayNeedsYou(m.$, b, { id: 'T-5', attempts: 1 }, 'which file?')
    S.sayTimer = null
    await sayNext(m.$)
    const told = await notice()
    expect(told).toMatchObject({ line: 'repo: T-5 needs you', needs_you: true, set: 4 })
    expect(typeof told.at).toBe('number')
    // voice is told to the web board even where this machine has no speech program (the phone speaks it)
    sayDone(m.$, { ...b, notify: 'voice' }, 'T-6')
    S.sayTimer = null
    await sayNext(m.$)
    expect(await notice()).toMatchObject({ line: 'repo: T-6 done', notify: 'voice' })
    S.driving = false
    sayDone(m.$, b, 'T-7')
    expect(sayQueue).toEqual([])
  } finally {
    S.driving = false
    saidNeedsYou.clear()
  }
  expect(boardNotice('off', ['T-3'], '/x/repo', 1)).toBe(null)
  expect(boardNotice('voice', [], '/x/repo', 1)).toBe(null)
  expect(boardNotice('sound 2', ['?Q-1'], '/x/my-app', 1)).toEqual({ at: 1, line: 'my app: Q-1 needs you', needs_you: true, notify: 'sound 2', set: 2 })
})

test("a saved notify this machine can't play is told once, plays nothing, and the setting is kept", async () => {
  const m = machine('Linux', ['paplay'], [`${FD}/complete.oga`])
  await saveBoard(m.$, { ...emptyBoard(), notify: 'voice' })
  expect(await playsFor(m.$, 'voice', ['T-3'])).toEqual([])
  expect(await playsFor(m.$, 'voice', ['T-4'])).toEqual([])
  const notes = m.toasts.filter(t => t.includes('nothing will play'))
  expect(notes).toEqual([JSON.stringify("symcc: notify is 'voice' but no speech program was found here; nothing will play")])
  expect((await load(m.$)).notify).toBe('voice')
})

test("notify can't be set to a choice this machine can't play: the owner and the lead are told why", async () => {
  const m = machine('Linux', ['paplay'], [`${FD}/complete.oga`])
  await saveBoard(m.$, { ...emptyBoard(), notify: 'off' })
  const why = "voice isn't available here: no speech program found (install espeak or speech-dispatcher)"
  expect(await ownerSettings(m.$, { notify: 'voice' }, 'with /symcc-settings')).toBe(why)
  expect(await runTool(m.$, 'settings', { notify: 'voice' })).toBe(why)
  expect((await load(m.$)).notify).toBe('off')
  expect(await ownerSettings(m.$, { notify: 'loud' }, 'from the board')).toContain('notify must be "voice", "sound 1", "sound 2", "sound 3", "sound 4", "sound 5", "sound 6", "sound 7" or "off"')
  expect(await ownerSettings(m.$, { notify: 'sound' }, 'from the board')).toContain('notify must be "voice", "sound 1", "sound 2", "sound 3", "sound 4", "sound 5", "sound 6", "sound 7" or "off"')
  expect(await ownerSettings(m.$, { notify: 'sound 2' }, 'from the board')).toBe('notify set to sound 2')
  expect((await load(m.$)).notify).toBe('sound 2')
})

test('T-695: the owner and the lead pick notify "sound N"; the owner hears the picked set once; sound_set is gone', async () => {
  const m = machine('Darwin', ['afplay'], ['Glass', 'Ping', 'Hero', 'Pop', 'Submarine', 'Funk'].map(n => `/System/Library/Sounds/${n}.aiff`))
  await saveBoard(m.$, emptyBoard())
  expect(await ownerSettings(m.$, { notify: 'sound 3' }, 'from the board')).toBe('notify set to sound 3')
  expect((await load(m.$)).notify).toBe('sound 3')
  await pause(0)
  expect(m.ran.filter(r => r.argv[0] === 'afplay').map(r => r.argv)).toEqual([['afplay', '/System/Library/Sounds/Submarine.aiff']])
  expect(await runTool(m.$, 'settings', { notify: 'sound 2' })).toBe('a chime from sound set 2 plays when a task is merged or a question waits')
  expect((await load(m.$)).notify).toBe('sound 2')
  // the lead only changes it: nothing more is played
  expect(m.ran.filter(r => r.argv[0] === 'afplay').length).toBe(1)
  // the old sound_set gets a short hint, alone or with other settings, and changes nothing
  const hint = 'there is no sound_set setting any more: use notify "sound 1" to "sound 7"'
  expect(await runTool(m.$, 'settings', { sound_set: 1 })).toBe(hint)
  expect(await runTool(m.$, 'settings', { sound_set: 1, max_parallel: 4 })).toBe(hint)
  expect(await ownerSettings(m.$, { sound_set: '1' }, 'from the board')).toBe(hint)
  expect((await load(m.$)).notify).toBe('sound 2')
  // the settings list shows the set in use in notify, and no sound_set
  const list = String(await runTool(m.$, 'settings', {}))
  expect(list).toContain('notify: sound 2 (default sound 2')
  expect(list).not.toContain('sound_set')
})

test('T-695: the settings tool schema takes notify voice / sound 1 / sound 2 / sound 3 / off and has no sound_set', () => {
  const def = TOOLS().find(t => t.name === 'settings')!
  const props = (def.inputSchema as unknown as { properties: Record<string, { enum?: string[] }> }).properties
  expect(props.notify!.enum).toEqual(['voice', 'sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off'])
  expect('sound_set' in props).toBe(false)
  expect(def.description).not.toContain('sound_set (')
  expect(def.description).toContain('"sound 1", "sound 2", "sound 3", "sound 4"')
})

// ---------------- how each try ended ----------------

/** T-1 is "doing" (try 1, one open run) with worker ag1; `then` ends it. Gives back the run as saved. */
async function tryEnds(then: (w: ReturnType<typeof world>) => Promise<unknown>, o: { g?: Partial<Git>; tests?: Record<string, Res>; extra?: Partial<BoardTask> & { agent?: string } } = {}) {
  const w = world(o.g, o.tests)
  const [b0] = boardWith('auto', ['npm test'], { timeline: hist('created by the lead'), runs: [{ started: ISO }], ...o.extra })
  await saveBoard(w.$, b0)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await then(w)
  workers.delete('ag1')
  const t = find(await load(w.$), 'T-1')!
  const r = t.runs!.at(-1)!
  return { t, r, end: [r.ended_by, r.ended_note] }
}
const answers = (answer: string, end?: TurnEnd, rec: Rec = {}) => async (w: ReturnType<typeof world>) => (await change(w.$, b => recorded(b, rec)), workerFinished(w.$, 'ag1', answer, end))

test('a finished try ends with the outcome of its check', async () => {
  const merged = await tryEnds(answers('made the change'))
  expect(merged.end).toEqual(['finished', 'merged'])
  expect(merged.r.ended).toBeDefined()
  expect((await tryEnds(answers('made the change'), { extra: { needs_review: true } })).end).toEqual(['finished', 'ready for review'])
  expect((await tryEnds(answers('made the change'), { tests: { 'npm test': { exitCode: 1, stdout: 'FAIL', stderr: '' } } })).end).toEqual(['finished', 'tests failed'])
  expect((await tryEnds(answers('made the change'), { g: { upToDate: false, conflict: true } })).end).toEqual(['finished', 'clash with main'])
  expect((await tryEnds(answers('made the change'), { g: { changed: ['README.md'] } })).end).toEqual(['finished', 'out of scope'])
})

test('T-1587: the lead note names the first failing test, and the other tasks that failed on it this week', async () => {
  const out = (name: string) => `(fail) ${name} [1.23ms]\n 1 fail`
  const fails = (name: string, other: string | undefined) => async (w: ReturnType<typeof world>) => {
    if (other) await change(w.$, b => { const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: 'Other', files: ['lib/'] }, ISO); return patchTask(b2, t2.id, { status: 'failed', runs: [{ started: ISO, ended: new Date().toISOString(), ended_by: 'finished', ended_note: 'tests failed', failed_command: 'npm test', failed_tests: [other] }] }, ISO) })
    await answers('made the change')(w)
  }
  const tests = (name: string) => ({ 'npm test': { exitCode: 1, stdout: out(name), stderr: '' } })
  await tryEnds(fails('board > saves', 'board > saves'), { tests: tests('board > saves') })
  const both = leadQueue.join('\n')
  expect(both).toContain('failed its tests (test: board > saves); retrying on its own (1 of 2). it also failed T-2 since ')
  expect(both).toContain('likely not this task\'s change. Add one fix task now; the other tasks can wait on it.')
  meanwhile.splice(0); leadQueue.splice(0)
  await tryEnds(fails('board > saves', 'something else'), { tests: tests('board > saves') })
  expect(meanwhile.join('\n')).toContain('failed its tests (test: board > saves); retrying on its own (1 of 2). Nothing to do.')
})

test('T-1771, T-1859: a test that also failed in 1 or 2 other tasks asks the lead for one fix task now; the not merged message names them', async () => {
  const out = (name: string) => `(fail) ${name} [1.23ms]\n 1 fail`
  const others = (n: number) => async (w: ReturnType<typeof world>) => {
    for (let i = 0; i < n; i++) await change(w.$, b => { const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: `Other ${i}`, files: ['lib/'] }, ISO); return patchTask(b2, t2.id, { status: 'failed', runs: [{ started: ISO, ended: new Date().toISOString(), ended_by: 'finished', ended_note: 'tests failed', failed_command: 'npm test', failed_tests: ['board > saves'] }] }, ISO) })
    await answers('made the change')(w)
  }
  const tests = { 'npm test': { exitCode: 1, stdout: out('board > saves'), stderr: '' } }
  meanwhile.splice(0); leadQueue.splice(0)
  // the third task failing on it: a line for the lead to act on, not a Meanwhile line
  await tryEnds(others(2), { tests })
  const lead = leadQueue.join('\n')
  expect(lead).toContain('failed its tests (test: board > saves); retrying on its own (1 of 2). it also failed T-3, T-2 since ')
  expect(lead).toContain(': likely not this task\'s change. Add one fix task now; the other tasks can wait on it.')
  expect(meanwhile.join('\n')).not.toContain('board > saves')
  meanwhile.splice(0); leadQueue.splice(0)
  // T-1859: the second one wakes the lead too, not a quiet Meanwhile line
  await tryEnds(others(1), { tests })
  const one = leadQueue.join('\n')
  expect(one).toContain('failed its tests (test: board > saves); retrying on its own (1 of 2). it also failed T-2 since ')
  expect(one).toContain(': likely not this task\'s change. Add one fix task now; the other tasks can wait on it.')
  expect(meanwhile.join('\n')).not.toContain('board > saves')
  meanwhile.splice(0); leadQueue.splice(0)
  // no tries left: the not merged message names the other tasks
  await tryEnds(others(1), { tests, extra: { test_tries: 2 } })
  const gave = leadQueue.join('\n')
  expect(gave).toContain('✗ T-1 "')
  expect(gave).toContain('was not merged')
  expect(gave).toContain('Its first failing test (board > saves) also failed in T-2 since ')
  expect(gave).toContain('Add one fix task now; the other tasks can wait on it.')
  meanwhile.splice(0); leadQueue.splice(0)
})

test('T-1871: a failing test other tasks failed too, in a file the branch did not change, runs the merge tests again with no new worker', async () => {
  const failing = (file: string | undefined) => ({ exitCode: 1, stdout: `${file ? `${file}:\n` : ''}(fail) board > saves [1.23ms]\n 1 fail`, stderr: '' })
  const otherFailed = (w: ReturnType<typeof world>) => change(w.$, b => { const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: 'Other', files: ['lib/'] }, ISO); return patchTask(b2, t2.id, { status: 'failed', runs: [{ started: ISO, ended: new Date().toISOString(), ended_by: 'finished', ended_note: 'tests failed', failed_command: 'npm test', failed_tests: ['board > saves'] }] }, ISO) })
  // the driver's pump runs them again (the re-run is on the board, not only in memory)
  const pumped = async (w: ReturnType<typeof world>) => {
    S.startupDone = true; S.driving = true
    try {
      await pump(w.$)
      for (let i = 0; i < 400 && ['todo', 'review'].includes(find(await load(w.$), 'T-1')!.status) && (find(await load(w.$), 'T-1')!.note ?? '').startsWith('tests failed on a test other tasks failed too'); i++) await pause(5)
      for (let i = 0; i < 400 && find(await load(w.$), 'T-1')!.status === 'review'; i++) await pause(5)
    } finally { S.startupDone = false; S.driving = false }
  }
  const lines = (t: BoardTask) => (t.timeline ?? []).map(e => e.text).join('\n')
  // shared, its file not changed (the branch changed src/a.ts, src/a.test.ts): back in "todo" with the note, not waiting for
  // the owner; the tests run again, pass this time, and it merges
  meanwhile.splice(0); leadQueue.splice(0)
  const tests: Record<string, Res> = { 'npm test': failing('src/lib.test.ts') }
  let ran = 0
  const again = await tryEnds(async w => {
    await otherFailed(w)
    w.onRun(async cmd => { if (cmd === '/bin/sh -c npm test' && ++ran === 1) tests['npm test'] = { exitCode: 0, stdout: 'ok', stderr: '' } })
    await answers('made the change')(w)
    const mid = find(await load(w.$), 'T-1')!
    expect(mid.status).toBe('todo')
    expect(mid.note).toBe('tests failed on a test other tasks failed too; running its merge tests again with no new worker (board > saves also failed T-2; 1 of 2)')
    expect(needsYou(mid)).toBe(false)
    expect(lines(mid)).toContain('next: its merge tests again, no new worker (1 of 2 automatic retries)')
    await pumped(w)
  }, { tests })
  expect(ran).toBe(2)
  expect(again.t.status).toBe('done')
  expect(again.t.test_tries).toBe(1)
  expect(again.t.runs!.length).toBe(1)
  expect(again.end).toEqual(['finished', 'tests failed'])
  const lead = leadQueue.join('\n')
  expect(lead).toContain('failed its tests (test: board > saves); its branch didn\'t change that test\'s file, so its merge tests run again with no new worker (1 of 2). it also failed T-2 since ')
  expect(lead).toContain('Add one fix task now; the other tasks can wait on it.')
  expect(lines(again.t)).toContain('merge tests run again, no new worker')
  expect(lines(again.t)).not.toContain('you approved')
  // it fails again on the same test: only one run again in a row, the next retry is a new worker (a test that is really
  // broken still gets a worker try); every failed line keeps its reason, and nobody "approved" anything
  meanwhile.splice(0); leadQueue.splice(0)
  // (no worker slot free, so no new worker starts here: a run again needs none)
  const twice = await tryEnds(async w => (await otherFailed(w), await answers('made the change')(w), await change(w.$, b => ({ ...b, max_parallel: 0 })), await pumped(w)), { tests: { 'npm test': failing('src/lib.test.ts') } })
  expect(twice.t.status).toBe('todo')
  expect(twice.t.note).toBe('tests failed; a new try will fix them (2 of 2)')
  expect(twice.t.test_tries).toBe(2)
  expect(lines(twice.t)).toContain('try 1  to do → tests  · merge tests run again, no new worker')
  expect(lines(twice.t)).toContain('next: try 2 (2 of 2 automatic retries)')
  expect(lines(twice.t)).not.toContain('you approved')
  expect((twice.t.timeline ?? []).filter(e => e.kind === 'failed' && !e.reason)).toEqual([])
  // a reload cut the run again off ("review" with the note and no fresh check step): the next pump runs it again
  meanwhile.splice(0); leadQueue.splice(0)
  const cutTests: Record<string, Res> = { 'npm test': failing('src/lib.test.ts') }
  const cut = await tryEnds(async w => {
    await otherFailed(w)
    await answers('made the change')(w)
    cutTests['npm test'] = { exitCode: 0, stdout: 'ok', stderr: '' }
    await change(w.$, b => patchTask(b, 'T-1', { status: 'review', live: { checking: undefined } }, ISO))
    await pumped(w)
  }, { tests: cutTests })
  expect(cut.t.status).toBe('done')
  // the branch changed that test's file (also when the runner printed it from a subfolder), or no file line: a new worker as before
  for (const [changed, file] of [[['src/a.ts', 'src/lib.test.ts'], 'src/lib.test.ts'], [['src/pkg/lib.test.ts'], 'pkg/lib.test.ts'], [['src/a.ts'], undefined]] as [string[], string | undefined][]) {
    meanwhile.splice(0); leadQueue.splice(0)
    const own = await tryEnds(async w => (await otherFailed(w), answers('made the change')(w)), { g: { changed }, tests: { 'npm test': failing(file) } })
    expect(own.t.note).toBe('tests failed; a new try will fix them (1 of 2)')
    expect(leadQueue.join('\n')).toContain('retrying on its own (1 of 2). it also failed T-2 since ')
  }
  meanwhile.splice(0); leadQueue.splice(0)
})

test('T-1871: a retest that can\'t run (git not ready, or the merge throws) goes back to todo for a new worker', async () => {
  const failing = { exitCode: 1, stdout: 'src/lib.test.ts:\n(fail) board > saves [1.23ms]\n 1 fail', stderr: '' }
  const otherFailed = (w: ReturnType<typeof world>) => change(w.$, b => { const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: 'Other', files: ['lib/'] }, ISO); return patchTask(b2, t2.id, { status: 'failed', runs: [{ started: ISO, ended: new Date().toISOString(), ended_by: 'finished', ended_note: 'tests failed', failed_command: 'npm test', failed_tests: ['board > saves'] }] }, ISO) })
  // T-1 as the retest's take wrote it: "review" with a fresh "prep" step
  const taken = (w: ReturnType<typeof world>) => {
    const t = (JSON.parse(w.files.get(BOARD) ?? '{"tasks":[]}') as Board).tasks.find(x => x.id === 'T-1')
    return t?.status === 'review' && t.live?.checking?.step === 'prep'
  }
  const retested = async (w: ReturnType<typeof world>, during: () => void) => {
    await otherFailed(w)
    await answers('made the change')(w)
    expect(find(await load(w.$), 'T-1')!.note).toStartWith('tests failed on a test other tasks failed too')
    // no worker slot free: the new try waits in "todo"
    await change(w.$, b => ({ ...b, max_parallel: 0 }))
    during()
    S.startupDone = true; S.driving = true
    try {
      await pump(w.$)
      for (let i = 0; i < 400 && (find(await load(w.$), 'T-1')!.status === 'review' || (find(await load(w.$), 'T-1')!.note ?? '').startsWith('tests failed on a test other tasks failed too')); i++) await pause(5)
    } finally { S.startupDone = false; S.driving = false }
  }
  const runs = (w: ReturnType<typeof world>) => w.calls.filter(c => c === '/bin/sh -c npm test').length
  const FALLBACK = 'tests failed; a new try will fix them (its merge tests could not run again on their own'
  // git not ready once the retest has taken T-1 (no commits in the project): mergeFinished returns at once
  meanwhile.splice(0); leadQueue.splice(0)
  let w1: ReturnType<typeof world> | undefined
  const gitGone = await tryEnds(w => (w1 = w, retested(w, () => {
    w.git.answer = (args, cwd) => (cwd === ROOT && args.join(' ') === 'rev-parse --verify -q HEAD' && taken(w) ? fail() : undefined)
  })), { tests: { 'npm test': failing } })
  expect(gitGone.t.status).toBe('todo')
  expect(gitGone.t.note).toStartWith(FALLBACK)
  expect(gitGone.t.live?.checking).toBeUndefined()
  expect(runs(w1!)).toBe(1)
  // the merge throws (board.json can't be read once, right after the take): the same fallback, with no reason
  meanwhile.splice(0); leadQueue.splice(0)
  let w2: ReturnType<typeof world> | undefined
  let threw = 0
  const broke = await tryEnds(w => (w2 = w, retested(w, () => {
    const read = w.$.fs.read
    w.$.fs.read = (async (p: string) => (p === BOARD && !threw && taken(w) ? (threw++, Promise.reject(new Error('EIO: board.json'))) : read(p))) as typeof read
  })), { tests: { 'npm test': failing } })
  expect(threw).toBe(1)
  expect(broke.t.status).toBe('todo')
  expect(broke.t.note).toBe(`${FALLBACK})`)
  expect(broke.t.live?.checking).toBeUndefined()
  expect(runs(w2!)).toBe(1)
  meanwhile.splice(0); leadQueue.splice(0)
})

test('T-1773: tasks that only share a failing command (no test name, e.g. jest output) are no shared break, on a retry or out of tries', async () => {
  const others = (n: number) => async (w: ReturnType<typeof world>) => {
    for (let i = 0; i < n; i++) await change(w.$, b => { const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: `Other ${i}`, files: ['lib/'] }, ISO); return patchTask(b2, t2.id, { status: 'failed', runs: [{ started: ISO, ended: new Date().toISOString(), ended_by: 'finished', ended_note: 'tests failed', failed_command: 'npm test' }] }, ISO) })
    await answers('made the change')(w)
  }
  const tests = { 'npm test': { exitCode: 1, stdout: 'FAIL src/a.test.js\n  ● board › saves\n\nTests: 1 failed, 3 passed', stderr: '' } }
  meanwhile.splice(0); leadQueue.splice(0)
  await tryEnds(others(2), { tests })
  expect(meanwhile.join('\n')).toContain('failed its tests (command: npm test); retrying on its own (1 of 2). Nothing to do.')
  expect([...meanwhile, ...leadQueue].join('\n')).not.toContain('Add one fix task now')
  expect([...meanwhile, ...leadQueue].join('\n')).not.toContain('likely not this task\'s change')
  meanwhile.splice(0); leadQueue.splice(0)
  await tryEnds(others(1), { tests, extra: { test_tries: 2 } })
  const gave = leadQueue.join('\n')
  expect(gave).toContain('was not merged')
  expect(gave).not.toContain('also failed in')
  expect(gave).not.toContain('Add one fix task now')
  meanwhile.splice(0); leadQueue.splice(0)
})

test('T-721: a try that fails a test command keeps that command and the failing tests read from its output', async () => {
  const out = ['tests/a.test.ts:', '(pass) adds [0.10ms]', '(fail) board > saves the board [1.23ms]', '  error: expected 1, got 2', '(fail) merge keeps the branch', '', ' 1 pass', ' 2 fail'].join('\n')
  const failed = await tryEnds(answers('made the change'), { tests: { 'npm test': { exitCode: 1, stdout: out, stderr: '' } } })
  expect(failed.end).toEqual(['finished', 'tests failed'])
  expect(failed.r.failed_command).toBe('npm test')
  expect(failed.r.failed_tests).toEqual(['board > saves the board', 'merge keeps the branch'])
  // no "(fail)" line it can read: the command only
  const plain = await tryEnds(answers('made the change'), { tests: { 'npm test': { exitCode: 1, stdout: 'FAIL', stderr: 'boom' } } })
  expect(plain.r.failed_command).toBe('npm test')
  expect('failed_tests' in plain.r).toBe(false)
  // a merged try keeps neither
  const merged = await tryEnds(answers('made the change'))
  expect('failed_command' in merged.r).toBe(false)
})

test('T-721: failedTestNames keeps at most 10 names, each once, long ones cut, and never throws', () => {
  const many = Array.from({ length: 14 }, (_, i) => `(fail) test ${i}`).join('\n')
  expect(failedTestNames(many)).toHaveLength(FAILED_TESTS_KEPT)
  expect(failedTestNames('(fail) same\n(fail) same [2ms]')).toEqual(['same'])
  const long = failedTestNames(`(fail) ${'x'.repeat(300)}`)[0]!
  expect(long.length).toBe(FAILED_TEST_CHARS)
  expect(long.endsWith('…')).toBe(true)
  // cut by whole characters: an emoji is never split in half
  const emoji = failedTestNames(`(fail) ${'😀'.repeat(200)}`)[0]!
  expect([...emoji].length).toBe(FAILED_TEST_CHARS)
  expect(emoji).toBe(`${'😀'.repeat(FAILED_TEST_CHARS - 1)}…`)
  expect(failedTestNames(undefined)).toEqual([])
  expect(failedTestNames('all good\n(pass) a')).toEqual([])
})

test('a try that asks ends as asked (a question, or files outside its list); one stopped from Claude Code as stopped; an error as stopped with the reason', async () => {
  expect((await tryEnds(answers('', undefined, { question: { question: 'red or blue?' } }))).end).toEqual(['asked', 'question'])
  expect((await tryEnds(answers('', undefined, { requested: ['README.md'] }))).end).toEqual(['asked', 'files outside its list'])
  expect((await tryEnds(answers('', { reason: 'aborted' }))).end).toEqual(['stopped', 'stopped from the app'])
  // Claude Code's words name it (T-475)
  S.W = CLAUDE_WORDS
  expect((await tryEnds(answers('', { reason: 'aborted' }))).end).toEqual(['stopped', 'stopped from Claude Code'])
  S.W = SYMCC_WORDS
  expect((await tryEnds(answers('', { reason: 'error' }))).end).toEqual(['stopped', "the worker's turn ended on an error (retries used up or the context limit)"])
})

test('T-724: a hand-back with a report while a background command still runs stops that command, logs it and goes on to prep and merge', async () => {
  const stops: string[] = []
  const stopBackground = async () => (stops.push('ag1'), 1)
  const ran = await tryEnds(answers('Changed src/a.ts; tests/a.test.ts covers it.', { reason: 'answer', background: ['bun test'], stopBackground }))
  expect(stops).toEqual(['ag1'])
  expect(ran.end).toEqual(['finished', 'merged'])
  expect(ran.t.note).not.toBe('the worker ended its turn before its work finished')
  expect(ran.t.timeline.some(h => h.text === 'try 1: stopped 1 command still running at hand-back')).toBe(true)
  expect(ran.t.timeline.some(h => h.text.includes('nothing was checked or merged'))).toBe(false)
  // a host that can't stop it: still goes on, and the timeline says it could not
  const kept = await tryEnds(answers('Changed src/a.ts.', { reason: 'answer', background: ['bun test', 'tsc -w'] }))
  expect(kept.end).toEqual(['finished', 'merged'])
  expect(kept.t.timeline.some(h => h.text === 'try 1: 2 commands still running at hand-back (could not stop them)')).toBe(true)
})

test('T-411: only the host seeing a background command still running fails a try (with no report); an answer that only says it will continue later just adds a warning', async () => {
  // the host's signal: a background command still running when the turn ended with no report fails the try
  const ran = await tryEnds(answers('', { reason: 'answer', background: ['bun test'] }))
  expect([ran.t.status, ran.t.note]).toEqual(['failed', 'the worker ended its turn before its work finished'])
  expect(ran.end).toEqual(['stopped', 'the worker ended its turn before its work finished'])
  expect(ran.t.timeline.at(-1)?.text).toContain('the worker ended its turn before its work finished; nothing was checked or merged')
  expect(leadQueue.some(x => x.includes('T-1') && x.includes('ended its turn before its work finished'))).toBe(true)
  // T-399's try 1: the text alone only warns (timeline and the lead's update); the try still goes to the tests and merge
  leadQueue.length = 0
  const early = await tryEnds(answers("Started the full test run in the background.\n\nThe background runs are still going; I'll continue when they finish."))
  expect(early.end).toEqual(['finished', 'merged'])
  const warning = `T-1's answer may have ended before its work finished: "The background runs are still going; I'll continue when they finish."`
  expect(early.t.timeline.some(h => h.text.includes(`warning: ${warning}`))).toBe(true)
  expect(leadQueue.some(x => x.includes(warning))).toBe(true)
  // the same with the host saying nothing ran: still only a warning
  expect((await tryEnds(answers("The background runs are still going; I'll continue when they finish.", { reason: 'answer', background: [] }))).end).toEqual(['finished', 'merged'])
  // a normal report: no warning
  leadQueue.length = 0
  const normal = await tryEnds(answers('Changed src/a.ts; tests/a.test.ts covers it.'))
  expect(normal.end).toEqual(['finished', 'merged'])
  expect(normal.t.timeline.some(h => h.text.includes('warning:'))).toBe(false)
  expect(leadQueue.some(x => x.includes('may have ended before'))).toBe(false)
})

test('T-784: a worker stopped by a pause or a change keeps the tokens the host reports on its agent line and in its try', async () => {
  const withAgent = { runs: [{ started: ISO, agents: [{ id: 'ag1', kind: 'worker' as const, started: ISO }] }] }
  for (const stop of [(w: ReturnType<typeof world>) => runTool(w.$, 'pause', { task: 'T-1' }), (w: ReturnType<typeof world>) => runTool(w.$, 'change', { task: 'T-1', details: 'new plan' })]) {
    const { r } = await tryEnds(async w => {
      S.driving = true
      await stop(w)
      // the stopped worker's turn ends: the host reports what it used
      agentFinished(w.$, 'ag1', { answer: 'stopped', end: { reason: 'aborted' }, isAborted: true, tokens: { input: 1000, output: 50 }, cost: 0.5 })
      for (let i = 0; i < 100; i++) await Promise.resolve()
    }, { extra: withAgent })
    expect(r.ended).toBeDefined()
    expect(tryTokens(r)).toEqual({ input: 1000, output: 50 })
    expect(tryCost(r)).toBe(0.5)
    expect(r.agents![0]!.tokens).toEqual({ input: 1000, output: 50 })
    expect(r.agents![0]!.cost).toBe(0.5)
  }
})

test('a try stopped by the lead says why: changed (which fields), paused, dropped, asked, backlog', async () => {
  const changed = await tryEnds(w => runTool(w.$, 'change', { task: 'T-1', details: 'new plan', after: [] }))
  expect(changed.end).toEqual(['restarted', 'the task was changed (details)'])
  expect(changed.r.ended).toBeDefined()
  expect((await tryEnds(w => runTool(w.$, 'pause', { task: 'T-1', reason: 'later' }))).end).toEqual(['stopped', 'paused: later'])
  expect((await tryEnds(w => runTool(w.$, 'drop', { task: 'T-1' }))).end).toEqual(['stopped', 'dropped'])
  const askedRun = await tryEnds(w => runTool(w.$, 'ask', { task: 'T-1', question: 'which?' }))
  expect(askedRun.end).toEqual(['stopped', 'the lead asked the owner a question'])
  expect(askedRun.t.timeline.some(h => h.kind === 'stopped' && h.text.endsWith('the lead asked: “which?”'))).toBe(true)
  expect((await tryEnds(w => runTool(w.$, 'change', { task: 'T-1', backlog: true }))).end).toEqual(['stopped', 'moved to the backlog'])
})

test('a try stopped by turning symcc or the board off says so, and so does a stop during its check', async () => {
  expect((await tryEnds(turnOff)).end).toEqual(['stopped', 'symcc was disabled'])
  expect((await tryEnds(w => setBoardMode(w.$, 'paused', 'you'))).end).toEqual(['stopped', 'you paused the board'])
  // paused while its tests run: the pause is the reason, not the check's "not merged"
  const paused = await tryEnds(async w => {
    let done = false
    w.onRun(async cmd => {
      if (done || !/^\/bin\/sh -c /.test(cmd)) return
      done = true
      await runTool(w.$, 'pause', { task: 'T-1' })
    })
    await workerFinished(w.$, 'ag1', 'made the change')
  })
  expect(paused.t.status).toBe('paused')
  expect(paused.end).toEqual(['stopped', 'paused'])
})

// ---------------- a worker over its time limit (T-251) ----------------

/** Records what is sent to agents (halt's "Stop now", the wrap-up message). */
const sentTo = (w: ReturnType<typeof world>) => {
  const sent: { to: string; text: string }[] = []
  w.$.agents.send = w.$.agents.stop = async (to, text) => void sent.push({ to, text })
  return sent
}
/** T-1's worker (ag1) and its try as started `min` minutes ago (T-873: the over-time check counts the try's active time). */
const runFor = async (w: ReturnType<typeof world>, min: number) => {
  const since = Date.now() - min * 60_000
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since })
  await change(w.$, b => {
    const runs = find(b, 'T-1')?.runs
    return runs?.length ? patchTask(b, 'T-1', { runs: [...runs.slice(0, -1), { ...runs.at(-1)!, started: new Date(since).toISOString() }] }, ISO) : b
  })
}
/**
 * T-873: T-1's try ran `before` active minutes, then Claude Code was closed overnight (16 h), then the same try
 * went on `after` minutes ago with a new worker (ag1, its since = the restart).
 */
const goneOnFor = async (w: ReturnType<typeof world>, before: number, after: number) => {
  const MIN = 60_000
  const nowMs = Date.now()
  const since = nowMs - after * MIN
  const gapFrom = since - 16 * 60 * MIN
  const started = gapFrom - before * MIN
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since })
  await change(w.$, b => {
    const runs = find(b, 'T-1')?.runs
    if (!runs?.length) return b
    const restarts = [{ at: new Date(gapFrom).toISOString(), why: 'restarted after Claude Code was reopened', started: new Date(since).toISOString() }]
    return patchTask(b, 'T-1', { runs: [...runs.slice(0, -1), { ...runs.at(-1)!, started: new Date(started).toISOString(), restarts }] }, ISO)
  })
}
/** Over-time tests drive the board (check only runs then); world() sets driving off again. */
async function overTime(then: (w: ReturnType<typeof world>, sent: { to: string; text: string }[]) => Promise<unknown>, o: Parameters<typeof tryEnds>[1] = {}) {
  let sent: { to: string; text: string }[] = []
  try {
    return await tryEnds(async w => {
      S.driving = true
      sent = sentTo(w)
      // ag1 is still running: listed, so the check does not take it as gone (a missing worker fails)
      w.$.agents.list = async () => (workers.has('ag1') ? [{ id: 'ag1', kind: 'worker', status: 'running', description: 'T-1' }] : [])
      await then(w, sent)
    }, o)
  } finally {
    S.driving = false
  }
}

test('at the time limit the worker is not stopped: the task stays doing and the owner is asked, once', async () => {
  let sent: { to: string; text: string }[] = []
  const r = await overTime(async (w, s) => {
    sent = s
    await runFor(w, 50)
    await check(w.$)
    expect(workers.has('ag1')).toBe(true)
    await check(w.$) // asked once only
  })
  expect(r.t.status).toBe('doing')
  expect(r.t.note).toBe('over time; asked the owner')
  expect((r.t as BoardTask).live?.time_ask).toBeDefined()
  expect(r.r.ended).toBeUndefined()
  expect(sent).toEqual([])
  expect(r.t.timeline.filter(h => h.text.includes('asked you for more time')).map(h => h.text)).toEqual(['try 1  worker → waiting for you (more time)  · over its time limit; asked you for more time'])
  const told = leadQueue.filter(x => x.includes('T-1 has run 45 min. Give it more time?'))
  expect(told.length).toBe(1)
  expect(told[0]).toContain('+30 min | +60 min | Stop it')
  expect(told[0]).toContain('change T-1 and answer')
})

test('T-873: a try that went on after Claude Code was reopened is asked for more time at 45 active minutes, not 45 min after the restart', async () => {
  // 40 min, the overnight gap, then 10 min on the same try: 50 active minutes, only 10 since the restart
  const r = await overTime(async w => {
    await goneOnFor(w, 40, 10)
    await check(w.$)
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
  expect((r.t as BoardTask).live?.time_ask).toBeDefined()
  expect(leadQueue.filter(x => x.includes('T-1 has run 45 min. Give it more time?')).length).toBe(1)
})

test('T-873: the closed-app gap is not counted: 30 min, the gap, then 10 min is not asked yet', async () => {
  // started over 16 h ago, but only 40 active minutes
  const r = await overTime(async w => {
    await goneOnFor(w, 30, 10)
    await check(w.$)
  })
  expect(r.t.status).toBe('doing')
  expect((r.t as BoardTask).live?.time_ask).toBeUndefined()
  expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
})

test('T-873: the hard cap counts the try\'s active time too: 80 min, the gap, then 11 min is told to wrap up', async () => {
  let sent: { to: string; text: string }[] = []
  await overTime(async (w, s) => {
    sent = s
    await goneOnFor(w, 40, 10)
    await check(w.$) // asked
    await goneOnFor(w, 80, 11) // 91 active minutes: past 45 + 45, only 11 since the restart
    await check(w.$)
    expect((find(await load(w.$), 'T-1') as BoardTask).live?.wrap_up).toBeDefined()
  })
  expect(sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
})

test('T-882: 10 min, a 12 h closed-app gap, then 11 quick restarts (the long gap\'s restart trimmed off) is not asked for more time or wrapped up', async () => {
  let sent: { to: string; text: string }[] = []
  const r = await overTime(async (w, s) => {
    sent = s
    const MIN = 60_000
    const nowMs = Date.now()
    const iso = (minAgo: number) => new Date(nowMs - minAgo * MIN).toISOString()
    const back = 9 + 22 // the first worker after the long gap started 31 min ago
    workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: nowMs - 9 * MIN })
    await change(w.$, b => {
      const runs = find(b, 'T-1')?.runs
      if (!runs?.length) return b
      const why = 'restarted after Claude Code was reopened'
      const restarts = [
        { at: iso(back + 12 * 60), why, started: iso(back) },
        ...Array.from({ length: 11 }, (_, k) => ({ at: iso(back - 2 * k - 1), why, started: iso(back - 2 * k - 2) })),
      ]
      return patchTask(b, 'T-1', { runs: [...runs.slice(0, -1), { ...runs.at(-1)!, started: iso(back + 12 * 60 + 10), restarts }] }, ISO)
    })
    // the saved board keeps only the last 10 restarts; 30 active minutes either way
    expect(find(await load(w.$), 'T-1')?.runs?.at(-1)?.restarts?.length).toBe(10)
    await check(w.$)
    await check(w.$)
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
  expect((r.t as BoardTask).live?.time_ask).toBeUndefined()
  expect((r.t as BoardTask).live?.wrap_up).toBeUndefined()
  expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
  expect(sent).toEqual([])
})

test('"+30 min" moves the limit later: the worker goes on, is not asked again before it, and finishes normally', async () => {
  let said = ''
  const r = await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
    said = await runTool(w.$, 'change', { task: 'T-1', answer: '+30 min' })
    await runFor(w, 70) // past 45, not past 75
    await check(w.$)
    const t = find(await load(w.$), 'T-1') as BoardTask
    expect(t.live?.extra_minutes).toBe(30)
    expect(t.live?.time_ask).toBeUndefined()
    expect(t.status).toBe('doing')
    expect(workers.has('ag1')).toBe(true)
    await workerFinished(w.$, 'ag1', 'made the change')
  })
  expect(said).toBe('T-1 has 30 more minutes: its limit is now 75 min, and its worker goes on.')
  expect(r.t.timeline.some(h => h.text.includes('you gave it more time') && (h as { more?: number }).more === 30)).toBe(true)
  expect(r.t.status).toBe('done')
  expect(r.end).toEqual(['finished', 'merged'])
  expect((r.t as BoardTask).live?.extra_minutes).toBeUndefined()
})

test('an unclear answer to "give it more time?" is refused and changes nothing; "+30 min" still works after it', async () => {
  await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
    const spawned: string[] = []
    w.$.agents.spawn = async e => (spawned.push(String(e.name)), { agentId: 'ag9' })
    const before = find(await load(w.$), 'T-1') as BoardTask
    await expect(runTool(w.$, 'change', { task: 'T-1', answer: 'not sure' })).rejects.toThrow(/asks for more time; answer one of/)
    const t = find(await load(w.$), 'T-1') as BoardTask
    expect(t.status).toBe('doing')
    expect(t.live?.time_ask).toBeDefined()
    expect(workers.has('ag1')).toBe(true)
    expect(spawned).toEqual([])
    expect(t.timeline.length).toBe(before.timeline.length)
    expect(await runTool(w.$, 'change', { task: 'T-1', answer: '+30 min' })).toContain('its limit is now 75 min')
    await workerFinished(w.$, 'ag1', 'made the change')
  })
})

test('"Stop it" tells the worker to wrap up; its hand-back is saved as the report and the task fails with its work kept', async () => {
  let sent: { to: string; text: string }[] = []
  let w0: ReturnType<typeof world> | undefined
  const r = await overTime(async (w, s) => {
    sent = s
    w0 = w
    await runFor(w, 50)
    await check(w.$)
    expect(await runTool(w.$, 'change', { task: 'T-1', answer: 'Stop it' })).toMatch(/^T-1: its worker was told to write down what it has and hand back/)
    const t = find(await load(w.$), 'T-1') as BoardTask
    expect(t.status).toBe('doing')
    expect(t.live?.wrap_up).toBeDefined()
    expect(t.live?.time_ask).toBeUndefined()
    await check(w.$) // within the grace: not stopped yet
    expect(workers.has('ag1')).toBe(true)
    await workerFinished(w.$, 'ag1', 'Did half of it; notes are in docs/notes.md. Left: the tests.')
  })
  expect(sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
  expect(r.t.status).toBe('failed')
  expect(r.t.note).toBe('stopped: ran over 45 min; the work so far is in its folder and report, and a retry continues from there')
  expect(r.end).toEqual(['timed out', 'ran over 45 min'])
  expect(r.r.report).toBe('.symcc/reports/T-1-try-1.md')
  expect(String(w0!.files.get(REPORT1))).toContain('Did half of it; notes are in docs/notes.md.')
  expect(w0!.git.main).toBe(M1) // nothing merged
  expect(w0!.calls.some(c => c.includes('worktree remove'))).toBe(false)
  expect(leadQueue.some(x => x.includes('T-1') && x.includes('Its work so far is kept'))).toBe(true)
})

test('T-1697: one Bash call open for 20 min ends the try, sends the task back to todo with that reason, and asks no "more time?"', async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    workers.get('ag1')!.calls = new Map([['c1', { at: Date.now() - 21 * 60_000, label: 'bun test --watch' }]])
    await check(w.$)
    expect(workers.has('ag1')).toBe(false)
  })
  expect(r.t.status).toBe('todo')
  expect(r.t.test_tries).toBe(1)
  expect(r.t.note).toContain('stuck on one tool call for 21 min (likely an approval prompt): bun test --watch')
  expect(r.t.live?.time_ask).toBeUndefined()
  expect(r.end[0]).toBe('stopped')
  expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
  expect(leadQueue.some(x => x.includes('T-1') && x.includes('bun test --watch') && x.includes('stuck on one tool call'))).toBe(true)
})

test('T-1697: a long Bash call that is still under 20 min changes nothing', async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    workers.get('ag1')!.calls = new Map([['c1', { at: Date.now() - 15 * 60_000, label: 'bun test' }]])
    await check(w.$)
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
  expect(r.t.test_tries).toBeUndefined()
  expect(r.r.ended).toBeUndefined()
})

test('T-1699: a stuck call with no automatic retries left fails the task, keeps its folder and tells the lead how to retry', async () => {
  let w0: ReturnType<typeof world> | undefined
  const r = await overTime(async w => {
    w0 = w
    await change(w.$, b => ({ ...b, auto_retries: 1 }))
    await runFor(w, 5)
    workers.get('ag1')!.calls = new Map([['c1', { at: Date.now() - 21 * 60_000, label: 'npm run deploy' }]])
    await check(w.$)
  }, { extra: { test_tries: 1 } })
  expect(r.t.status).toBe('failed')
  expect(r.t.note).toMatch(/stuck on one tool call for 21 min .*npm run deploy; no automatic retries left$/)
  expect(r.t.test_tries).toBe(1)
  const told = leadQueue.filter(x => x.includes('T-1') && x.includes('failed') && x.includes('npm run deploy'))
  expect(told.length).toBe(1)
  expect(told[0]).toContain('retry T-1')
  expect(w0!.calls.some(c => c.includes('worktree remove'))).toBe(false)
})

test('T-1699: stuckTry leaves a task alone once its try changed or it left "doing" (no board change, no lead message)', async () => {
  for (const moved of [{ attempts: 2 }, { status: 'review' as const }]) {
    leadQueue.splice(0)
    await tryEnds(async w => {
      const seen = find(await load(w.$), 'T-1')
      await change(w.$, b => patchTask(b, 'T-1', moved, ISO))
      const before = JSON.stringify(find(await load(w.$), 'T-1'))
      await stuckTry(w.$, 'T-1', seen, 'npm run deploy', 21)
      expect(JSON.stringify(find(await load(w.$), 'T-1'))).toBe(before)
    })
    expect(leadQueue.some(x => x.includes('npm run deploy'))).toBe(false)
  }
})

// ---- T-1699: register.tsx's tool.call hook records a worker's open Bash call; the regular check ends the try ----
// `claude plugin test` lets no timer fire while a call is open, so these run the registered handler itself (as
// src/tests/popup-hook.test.ts does) with a next(e) that, while the call is open, moves the host's clock and runs the check.

type ToolHook = ($: unknown, e: Record<string, unknown>, next: (e: unknown) => unknown) => Promise<unknown>
/** register.tsx's own tool.call handler, caught with a fake `on` (its .catch part is left out: a throw reaches the test). */
function toolCallHook(): ToolHook {
  const hooks = new Map<string, ToolHook>()
  const on = (event: string, fn: ToolHook) => (hooks.set(event, fn), { catch: () => undefined })
  register(on as never, {} as never)
  return hooks.get('tool.call')!
}
/**
 * Claude Code's `$` over world w's host, and the host's clock (S.clockNow, which register.tsx's session.start sets
 * to $.clock.now). The clock starts a day behind the real one, so a time read from Date.now() instead shows up.
 */
function hookWorld(w: ReturnType<typeof world>) {
  const h = w.$
  const timer = { cancel: () => undefined }
  const clock = { now: Date.now() - 24 * 60 * MIN }
  S.clockNow = async () => clock.now
  const $ = {
    plugin: { name: 'symcc', root: '/plugin' },
    session: { ...h.session, cwd: async () => ROOT, send: async () => undefined },
    prompt: { submit: async () => undefined },
    agent: { spawn: async () => ({}), list: async () => [] },
    tool: { call: async () => ({}) },
    env: { get: async () => undefined },
    fs: h.fs,
    process: { run: (argv: readonly string[], o?: { cwd?: string }) => h.run(argv, o) },
    clock: { after: () => timer, every: () => timer, sleep: async () => undefined, now: async () => clock.now },
    ui: { toast: () => undefined, status: () => undefined, log: () => undefined, invalidate: () => undefined, open: async () => ({ isPlaced: false }), panes: async () => [], notice: () => undefined },
  }
  return { $, clock }
}
/** One Bash call `input` through the hook; while it is open the host's clock moves `openMin` minutes and the regular check runs. */
async function bashOpenFor(w: ReturnType<typeof world>, input: Record<string, unknown>, openMin: number, o: { throws?: boolean } = {}) {
  const hw = hookWorld(w)
  const next = async () => {
    hw.clock.now += openMin * MIN
    await check(w.$)
    if (o.throws) throw new Error('bash broke')
    return { result: 'ran' }
  }
  return toolCallHook()(hw.$, { tool: 'Bash', tool_use_id: 'u1', ...input }, next)
}
/** One Bash call `input` through the hook that comes back at once (or throws), then `laterMin` minutes on the host's clock, the check. */
async function bashThenCheck(w: ReturnType<typeof world>, input: Record<string, unknown>, laterMin: number, o: { throws?: boolean } = {}) {
  const hw = hookWorld(w)
  const next = async () => {
    if (o.throws) throw new Error('bash broke')
    return { result: 'ran' }
  }
  const out = await toolCallHook()(hw.$, { tool: 'Bash', tool_use_id: 'u1', ...input }, next).then(
    () => 'answered',
    (e: Error) => e.message,
  )
  hw.clock.now += laterMin * MIN
  await check(w.$)
  return out
}

test("T-1699: a worker's Bash call through the tool.call hook that stays open 21 min ends the try: back to todo, the command in the note", async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    await bashOpenFor(w, { command: 'npm run deploy --watch', agentId: 'ag1' }, 21)
    expect(workers.has('ag1')).toBe(false)
  })
  expect(r.t.status).toBe('todo')
  expect(r.t.test_tries).toBe(1)
  expect(r.t.note).toContain('stuck on one tool call for 21 min')
  expect(r.t.note).toContain('npm run deploy --watch')
})

test("T-1699: a worker's call open 15 min by the host's clock changes nothing (the hook and the check read the host's clock, not Date.now())", async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    await bashOpenFor(w, { command: 'npm run deploy', agentId: 'ag1' }, 15)
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
  expect(r.t.test_tries).toBeUndefined()
})

test("T-1699: a worker's Bash call that came back is forgotten: 21 min later the task is still doing", async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    expect(await bashThenCheck(w, { command: 'npm test', agentId: 'ag1' }, 21)).toBe('answered')
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
})

test("T-1699: a worker's Bash call that threw is forgotten too (its error passes on): 21 min later the task is still doing", async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    expect(await bashThenCheck(w, { command: 'npm test', agentId: 'ag1' }, 21, { throws: true })).toBe('bash broke')
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
})

test("T-1699: a worker's Bash call sent to the background is not watched, even while it stays open 21 min", async () => {
  const r = await overTime(async w => {
    await runFor(w, 5)
    await bashOpenFor(w, { command: 'npm run deploy', run_in_background: true, agentId: 'ag1' }, 21)
    expect(workers.has('ag1')).toBe(true)
  })
  expect(r.t.status).toBe('doing')
  expect(r.t.test_tries).toBeUndefined()
})

test("T-1699: the lead's own Bash call, or one of an agent that is not a worker, open 21 min changes nothing", async () => {
  for (const who of [{}, { agentId: 'zz' }]) {
    const r = await overTime(async w => {
      await runFor(w, 5)
      await bashOpenFor(w, { command: 'npm run deploy', ...who }, 21)
      expect(workers.has('ag1')).toBe(true)
    })
    expect(r.t.status).toBe('doing')
    expect(r.t.test_tries).toBeUndefined()
  }
})

test('no answer by the hard cap (twice the limit) does the same: wrap-up message, then after the grace it is stopped and fails', async () => {
  let sent: { to: string; text: string }[] = []
  const r = await overTime(async (w, s) => {
    sent = s
    await runFor(w, 50)
    await check(w.$)
    await runFor(w, 91) // past 45 + 45
    await check(w.$)
    expect(sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
    expect((find(await load(w.$), 'T-1') as BoardTask).status).toBe('doing')
    // the grace is over: the worker is stopped
    await change(w.$, x => patchTask(x, 'T-1', { live: { wrap_up: new Date(Date.now() - 4 * 60_000).toISOString() } }, ISO))
    await check(w.$)
    expect(workers.has('ag1')).toBe(false)
  })
  expect(sent.length).toBe(2)
  expect(sent[1]!.text).toMatch(/^Stop now: its time is up/)
  expect(r.t.status).toBe('failed')
  expect(r.t.note).toBe('stopped: ran over 45 min; the work so far is in its folder and report, and a retry continues from there')
  expect(r.end).toEqual(['timed out', 'ran over 45 min'])
  expect(r.t.timeline.some(h => /time is up; the worker was told to hand back/.test(h.text))).toBe(true)
})

/** T-2180: the hard-cap stop as above, with `before` run just before the last check; the lead lines it added. */
async function stoppedAtCap(before: (w: ReturnType<typeof world>) => Promise<unknown>, o: Parameters<typeof tryEnds>[1] = {}) {
  const lead: string[] = []
  const r = await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
    await runFor(w, 91)
    await check(w.$)
    await change(w.$, x => patchTask(x, 'T-1', { live: { wrap_up: new Date(Date.now() - 4 * 60_000).toISOString() } }, ISO))
    await before(w)
    const from = leadQueue.length
    await check(w.$)
    lead.push(...leadQueue.slice(from))
    expect(workers.has('ag1')).toBe(false)
  }, o)
  return { ...r, lead }
}
const expectStoppedButMerged = (r: Awaited<ReturnType<typeof stoppedAtCap>>) => {
  expect(r.t.status).toBe('done')
  expect(r.t.note).toBe(`merged into main (${H1.slice(0, 8)})`)
  expect(r.t.merged).toBe(H1)
  expect(r.end).toEqual(['finished', 'merged'])
  expect(r.t.note).not.toMatch(/ran over|out of time/)
  expect(r.t.timeline.some(h => /out of time; its work so far is kept/.test(h.text))).toBe(false)
  expect(r.lead.filter(l => l.startsWith('✓ T-1'))).toHaveLength(1)
}

test('T-2180: a worker stopped at the hard cap whose try the board already records as merged ends done, not failed', async () => {
  const r = await stoppedAtCap(w => change(w.$, x => {
    const cur = find(x, 'T-1')!
    return patchTask(x, 'T-1', { merged: H1, runs: [...cur.runs!.slice(0, -1), { ...cur.runs!.at(-1)!, commits: [H1] }] }, ISO)
  }))
  expectStoppedButMerged(r)
})

test('T-2180: a worker stopped at the hard cap whose branch tip (a try-1 commit) is on main ends done, not failed', async () => {
  const r = await stoppedAtCap(async () => {}, { extra: { branch: 'symcc/T-1' }, g: { answer: args => {
    if (args.join(' ') === 'rev-parse -q --verify refs/heads/symcc/T-1') return ok(H1)
    if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[2] === H1) return ok()
    return undefined
  } } })
  expectStoppedButMerged(r)
})

test('a worker that finishes before the limit is unchanged: never asked, merged as usual', async () => {
  let sent: { to: string; text: string }[] = []
  const r = await overTime(async (w, s) => {
    sent = s
    await runFor(w, 20)
    await check(w.$)
    await workerFinished(w.$, 'ag1', 'made the change')
  })
  expect(sent).toEqual([])
  expect(r.t.status).toBe('done')
  expect(r.end).toEqual(['finished', 'merged'])
  expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
})

test('the owner\'s answer to "more time?": +N min or stop, anything else is refused', () => {
  expect(parseOvertimeAnswer('+30 min')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('+60 min')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('give it +15 minutes')).toEqual({ add: 15 })
  expect(parseOvertimeAnswer('Stop it')).toEqual({ stop: true })
  expect(parseOvertimeAnswer('maybe')).toBeUndefined()
  // a unit after the number: hours count 60 min each, minutes or no unit as minutes, any other unit is refused
  expect(parseOvertimeAnswer('+1 hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('2 hours')).toEqual({ add: 120 })
  expect(parseOvertimeAnswer('+1h')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('1,5 h')).toEqual({ add: 90 })
  expect(parseOvertimeAnswer('2,5h')).toEqual({ add: 150 })
  expect(parseOvertimeAnswer('1,5')).toEqual(parseOvertimeAnswer('1.5'))
  expect(parseOvertimeAnswer('no rush, 30 min')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('+2 hr')).toEqual({ add: 120 })
  expect(parseOvertimeAnswer('+30')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('+30 min')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('45 minutes')).toEqual({ add: 45 })
  expect(parseOvertimeAnswer('3 days')).toBeUndefined()
  expect(parseOvertimeAnswer('+20 hours')).toBeUndefined()
  // decimals, rounded up to whole minutes
  expect(parseOvertimeAnswer('1.5 hours')).toEqual({ add: 90 })
  expect(parseOvertimeAnswer('0.5 h')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('2.5 min')).toEqual({ add: 3 })
  // filler words between the number and the unit, and around the answer
  expect(parseOvertimeAnswer('30 more minutes')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('+30 more min')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('+30 extra minutes')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('45 more')).toEqual({ add: 45 })
  expect(parseOvertimeAnswer('1 more hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('+1 extra hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('give it 30 more minutes')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('another 20 min please')).toEqual({ add: 20 })
  expect(parseOvertimeAnswer('please give it 10 additional minutes.')).toEqual({ add: 10 })
  // other units and left-over words are refused, not skipped
  expect(parseOvertimeAnswer('2 weeks')).toBeUndefined()
  expect(parseOvertimeAnswer('3 more days')).toBeUndefined()
  expect(parseOvertimeAnswer('30 min then stop')).toBeUndefined()
  expect(parseOvertimeAnswer('1.5.2 hours')).toBeUndefined()
  // only a whole stop answer stops the worker (case and punctuation ignored)
  for (const s of ['stop', 'Stop!', 'stop it', 'STOP NOW.', 'no', 'No.', 'no more', 'no more time', 'end it', 'fail it', 'Stop it'])
    expect(parseOvertimeAnswer(s)).toEqual({ stop: true })
  // a stop-like word inside a longer answer does not stop: the amount counts
  expect(parseOvertimeAnswer('no rush, give it another hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('no problem, +30 min')).toEqual({ add: 30 })
  expect(parseOvertimeAnswer('ending soon? give it 20 min')).toEqual({ add: 20 })
  expect(parseOvertimeAnswer('an hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('another hour')).toEqual({ add: 60 })
  expect(parseOvertimeAnswer('give it half an hour')).toEqual({ add: 30 })
  // a stop phrase with an amount, or neither, is refused
  expect(parseOvertimeAnswer('stop in 30 min')).toBeUndefined()
  expect(parseOvertimeAnswer('give it an hour then stop')).toBeUndefined()
  expect(parseOvertimeAnswer('no rush')).toBeUndefined()
  expect(parseOvertimeAnswer('endless')).toBeUndefined()
  expect(parseOvertimeAnswer('not yet')).toBeUndefined()
  expect(parseOvertimeAnswer('nope, stop it')).toBeUndefined()
})

test('a worker whose agent ended is failed only on a later check, unless its report arrived in between', async () => {
  try {
    // still not handed back on the second check: failed
    const lost = await tryEnds(async w => {
      S.driving = true // world() sets it to false
      ;w.$.agents.list = async () => [{ id: 'ag1', kind: 'other', status: 'completed' }]
      workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: Date.now() - 5 * 60_000 })
      await check(w.$)
      expect(workers.has('ag1')).toBe(true)
      expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
      await check(w.$)
      expect(workers.has('ag1')).toBe(false)
    })
    expect(lost.t.status).toBe('failed')
    expect(lost.t.note).toBe('the worker ended without a result')
    expect(lost.end).toEqual(['stopped', 'the worker ended without a result'])
    // the report arrives between the two checks: merged, not failed
    const late = await tryEnds(async w => {
      S.driving = true
      ;w.$.agents.list = async () => [{ id: 'ag1', kind: 'other', status: 'completed' }]
      workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: Date.now() - 5 * 60_000 })
      await check(w.$)
      await workerFinished(w.$, 'ag1', 'made the change')
      await check(w.$)
    })
    expect(late.t.status).not.toBe('failed')
    expect(late.end).toEqual(['finished', 'merged'])
  } finally {
    S.driving = false
  }
})

test('the merge-main-in try is marked when it starts, and the first end reason is kept', async () => {
  const runs = startRun([], ISO, true)
  expect(runs[0]!.merge_main).toBe(true)
  expect(startRun([], ISO)[0]!.merge_main).toBeUndefined()
  const once = withEnd(runs, 'stopped', 'paused')
  expect(withEnd(once, 'finished', 'merged')[0]).toEqual(once[0])
  expect(withEnd(once, 'finished', 'merged', true)[0]!.ended_note).toBe('merged')
  expect(fmtRun({ ...once[0]!, ended: ISO }, 2)).toBe('try 3: 0s · merged main in (clash with main) · stopped: paused')
})

test('a worker may write and run a throwaway script under .scratch/ with no file request; the commit and scope check leave it out, and the folder is emptied after the try (T-456)', async () => {
  S.me = 'me'
  // the staged list holds a file under .scratch/ too (the second safeguard, T-477); the branch's changes do not
  let staged = ['src/a.ts', 'src/a.test.ts', '.scratch/edit.py']
  const w = world({
    answer: a => {
      if (a[0] === 'restore' && a.includes('--staged')) return (staged = staged.filter(f => !a.includes(`:(literal)${f}`))), ok()
      if (a[0] === 'diff' && a.includes('--cached')) return ok(staged.join('\0'))
      return undefined
    },
  })
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  // the Write tool, by full and by relative path, then Bash runs it: all allowed
  expect(await checkEdit(w.$, 'ag1', { path: `${WT}/.scratch/edit.py` })).toBeUndefined()
  expect(await checkEdit(w.$, 'ag1', { path: '.scratch/notes/plan.md' })).toBeUndefined()
  expect(await checkEdit(w.$, 'ag1', { command: 'python3 .scratch/edit.py' })).toBeUndefined()
  expect(await checkEdit(w.$, 'ag1', { command: `python3 ${WT}/.scratch/edit.py && rm ${WT}/.scratch/edit.py` })).toBeUndefined()
  // no file request was recorded
  expect((find(await load(w.$), 'T-1') as BoardTask).live?.refused).toBeUndefined()
  // elsewhere outside the task's files is still refused: a look-alike folder, a climb out of .scratch/, a top-level script
  expect(await checkEdit(w.$, 'ag1', { path: `${WT}/.t448-edit.py` })).toMatch(/^\.t448-edit\.py is outside this task's files/)
  expect(await checkEdit(w.$, 'ag1', { path: `${WT}/.scratchy/edit.py` })).toMatch(/^\.scratchy\/edit\.py is outside this task's files/)
  expect(await checkEdit(w.$, 'ag1', { path: `${WT}/.scratch/../README.md` })).toMatch(/^README\.md is outside this task's files/)
  expect((find(await load(w.$), 'T-1') as BoardTask).live?.refused).toEqual(['.t448-edit.py', '.scratchy/edit.py', 'README.md'])
  // the try, without those refusals: its commit never stages .scratch/, it merges, and the folder is emptied afterwards
  await change(w.$, x => patchTask(x, 'T-1', { live: { refused: undefined } }, ISO))
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  // the add is plain (T-477: real git refuses a pathspec naming an ignored path); anything under .scratch/ that was
  // still staged is unstaged before the commit, so it never reaches it
  const add = w.calls.indexOf(`wt: git add -A -- .`)
  expect(add).toBeGreaterThan(-1)
  expect(w.calls.some(c => c.includes(':(exclude)'))).toBe(false)
  const restore = w.calls.indexOf(`wt: git restore --staged -- :(literal).scratch/edit.py`)
  expect(restore).toBeGreaterThan(add)
  expect(w.calls.findIndex(c => c.startsWith('wt: git') && c.includes(' commit '))).toBeGreaterThan(restore)
  expect(w.calls.some(c => c.includes('restore --staged') && c.includes('src/a.ts'))).toBe(false)
  expect(t.timeline.map(h => h.text).join('\n')).not.toContain('outside the task')
  const rm = w.calls.indexOf(`rm -rf ${WT}/.scratch`)
  expect(rm).toBeGreaterThan(add)
  expect(w.calls[rm - 1]).toBe(`wt: git check-ignore -q -- .scratch/x`)
  workers.clear()
})

test('a project that keeps files under .scratch/ in git: an edit there gets the normal file check, git add has no exclude, and the folder is not emptied (T-456)', async () => {
  S.me = 'me'
  const w = world({ answer: a => (a[0] === 'ls-files' && a.includes('.scratch') ? ok('.scratch/keep.txt') : undefined) })
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await checkEdit(w.$, 'ag1', { path: `${WT}/.scratch/keep.txt` })).toMatch(/^\.scratch\/keep\.txt is outside this task's files/)
  expect((find(await load(w.$), 'T-1') as BoardTask).live?.refused).toEqual(['.scratch/keep.txt'])
  await change(w.$, x => patchTask(x, 'T-1', { live: { refused: undefined } }, ISO))
  await workerFinished(w.$, 'ag1', 'made the change')
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(w.calls).toContain('wt: git add -A -- .')
  expect(w.calls.some(c => c.includes(':(exclude).scratch'))).toBe(false)
  expect(w.calls.some(c => c.startsWith('rm ') && c.includes('.scratch'))).toBe(false)
  workers.clear()
})

test("a worker's edit in the owner's copy of the project is refused without a file request; its own folder works as before (T-299)", async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  f.put(`${WT}/.git`, 'gitdir: x')
  const wt5 = `${ROOT}/.symcc/worktrees/T-5`
  workers.set('ag1', { task: 'T-1', worktree: wt5, branch: 'symcc/T-1', since: T0 })
  expect(await checkEdit(f.$, 'ag1', { path: `${ROOT}/README.md` })).toMatch(/^Refused: README\.md is in the owner's copy of the project.*edit .*T-5\/README\.md instead/)
  expect(await checkEdit(f.$, 'ag1', { path: `${ROOT}/.symcc/board.json` })).toMatch(/^Refused: \.symcc\/board\.json is symcc's own data.*not yours to edit/)
  expect(await checkEdit(f.$, 'ag1', { path: '../../README.md' })).toMatch(/^Refused: \.symcc\/README\.md is symcc's own data.*not yours to edit/)
  expect(await checkEdit(f.$, 'ag1', { path: '/tmp/scratch.txt' })).toBeUndefined()
  // none of these became a file request
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toBeUndefined()
  // inside its own folder: in scope is allowed, out of scope is still a file request
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/src/a.ts` })).toBeUndefined()
  expect(await checkEdit(f.$, 'ag1', { path: 'src/b.ts' })).toBeUndefined()
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/README.md` })).toMatch(/README\.md is outside this task's files/)
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toEqual(['README.md'])
  workers.clear()
})

test("with a data folder other than .symcc, a worker's edit under it is refused as not yours to edit (T-312)", async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  const was = S.N
  S.N = { ...was, dir: '.other' }
  try {
    workers.set('ag1', { task: 'T-1', worktree: `${ROOT}/.other/worktrees/T-1`, branch: 'symcc/T-1', since: T0 })
    expect(await checkEdit(f.$, 'ag1', { path: `${ROOT}/.other/board.json` })).toMatch(/^Refused: \.other\/board\.json is symcc's own data.*not yours to edit/)
    expect(await checkEdit(f.$, 'ag1', { path: `${ROOT}/.other/worktrees/T-9/a.ts` })).toMatch(/^Refused: \.other\/worktrees\/T-9\/a\.ts is another worker's copy.*not yours to edit/)
  } finally {
    S.N = was
    workers.clear()
  }
})

test("a worker's edit through a symbolic link into the owner's copy is refused; links elsewhere are judged by where they lead (T-303)", async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  const wt5 = `${ROOT}/.symcc/worktrees/T-5`
  const disk = fakeDisk({
    [ROOT]: 'dir',
    [`${ROOT}/README.md`]: 'file',
    [`${ROOT}/.symcc`]: 'dir',
    [`${ROOT}/.symcc/worktrees`]: 'dir',
    [wt5]: 'dir',
    [`${wt5}/src`]: 'dir',
    [`${wt5}/link`]: `-> ${ROOT}`,
    [`${wt5}/scratch`]: '-> /tmp/x2',
    [`${wt5}/broken`]: `-> ${ROOT}/NEW.md`,
    '/tmp': 'dir',
    '/tmp/x2': 'dir',
  })
  const fs = (f.$ as unknown as { fs: Record<string, unknown> }).fs
  const plainStat = fs.stat as (p: string) => Promise<unknown>
  fs.stat = async (p: string, o?: { resolve?: boolean }) => {
    if (!o?.resolve) return plainStat(p)
    const realPath = await disk.real(p)
    if (realPath === undefined) throw new Error(`ENOENT ${p}`)
    return { kind: 'file', size: 0, mtimeMs: 0, isLink: false, realPath }
  }
  fs.list = async (d: string) => disk.list(d).map(e => ({ ...e, kind: e.isLink ? 'other' : 'file', size: 0, mtimeMs: 0 }))
  workers.set('ag1', { task: 'T-1', worktree: wt5, branch: 'symcc/T-1', since: T0 })
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/link/README.md` })).toMatch(/^Refused: README\.md is in the owner's copy of the project.*edit .*T-5\/README\.md instead/)
  expect(await checkEdit(f.$, 'ag1', { path: 'link/.symcc/board.json' })).toMatch(/^Refused: \.symcc\/board\.json is symcc's own data.*not yours to edit/)
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/broken` })).toMatch(/^Refused: .*broken goes through a symbolic link that leads to nothing/)
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/scratch/notes.txt` })).toBeUndefined()
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/src/new/b.ts` })).toBeUndefined()
  expect(await checkEdit(f.$, 'ag1', { path: `${wt5}/README.md` })).toMatch(/README\.md is outside this task's files/)
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toEqual(['README.md'])
  workers.clear()
})

test("a worker's Bash command reaching the owner's copy is refused; its own folder, /tmp and the lead are not (T-302)", async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  const wt5 = `${ROOT}/.symcc/worktrees/T-5`
  workers.set('ag1', { task: 'T-1', worktree: wt5, branch: 'symcc/T-1', since: T0 })
  const bash = (agent: string | undefined, command: string) => checkEdit(f.$, agent, { command })
  for (const c of [`echo x > ${ROOT}/README.md`, `cp a ${ROOT}/.symcc/board.json`, `cd ${ROOT} && git commit -m x`, 'echo x > ../../README.md'])
    expect(await bash('ag1', c)).toMatch(/^Refused: this command (names .* outside your own folder|has a "\.\." path piece)/)
  for (const c of ['echo x > /tmp/a', 'echo x > src/a.ts', 'bun test', `cat ${wt5}/src/a.ts`]) expect(await bash('ag1', c)).toBeUndefined()
  // no file request was recorded for any of them
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toBeUndefined()
  // the lead (no agent) and an agent that is not a worker are never refused
  expect(await bash(undefined, `echo x > ${ROOT}/README.md`)).toBeUndefined()
  expect(await bash('nobody', `echo x > ${ROOT}/README.md`)).toBeUndefined()
  workers.clear()
})

test("T-1053, T-1501: a worker has one git list in every folder (its own, /tmp, anywhere); the owner's folder is kept out by the path rule and the shell-folder rule", async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  const wt5 = `${ROOT}/.symcc/worktrees/T-5`
  workers.set('ag1', { task: 'T-1', worktree: wt5, branch: 'symcc/T-1', since: T0 })
  const bash = (command: string) => checkEdit(f.$, 'ag1', { command })
  const allowed = [
    'git commit -am x', 'git add -A && git commit -m "x: why"', 'git merge --no-edit symcc/T-7', 'git merge main', 'git merge --no-edit master', 'git merge --abort', 'git cherry-pick abc123',
    'git revert --no-edit HEAD', 'git restore src/a.ts', 'git checkout -- src/a.ts', 'git reset --hard HEAD~1', 'git rebase origin/main', 'git rebase -i HEAD~3', 'git rebase --abort', 'git bisect start', 'git rm -q old.ts', 'git clean -fd',
    'git fetch', 'git fetch origin', 'git fetch --tags', 'git pull', 'git checkout-index -f -a', 'git format-patch -1 -o /tmp/p', 'git reflog',
    'git branch x', 'git switch -c x', 'git checkout x', 'git tag v1', 'git init', 'git clone https://x.test/r.git r', 'git gc', 'git push origin feat', 'git remote add o x', 'git rebase -x make HEAD~1', 'git bisect run make',
    `git -C ${wt5} log`, 'git -c user.name=x commit -m x', 'git config --get user.name', 'git config --list', 'git commit -m "cd /x"', 'git commit -m "it\'s odd"', 'git commit -m "a \\" b"',
    'git init /tmp/x', 'cd /tmp/x && git add . && git commit -m m', `cd ${wt5} && git commit -am x`, 'cd src && git add a.ts',
  ]
  for (const command of allowed) expect([command, await bash(command)]).toEqual([command, undefined])
  const refused = [
    ['git push origin main', 'git push'], ['git push origin master', 'git push'], ['git push -f origin feat', 'git push'], ['git push origin +feat', 'git push'], ['git push --force-with-lease origin feat', 'git push'], ['git push --mirror', 'git push'],
    ['git push', 'git push'], ['git branch -f main HEAD', 'git branch naming main or master (workers never change or switch onto them)'], ['git update-ref refs/heads/main HEAD', 'git update-ref naming main or master (workers never change or switch onto them)'], ['git symbolic-ref HEAD refs/heads/main', 'git symbolic-ref naming main or master (workers never change or switch onto them)'], ['git rebase main', 'git rebase naming main or master (workers never change or switch onto them)'],
    ['git config user.name x', 'git config'], ['git config --global user.name x', 'git config'], ['git config alias.p push', 'git config'], ['git -c core.hooksPath=/x commit', 'core.hooksPath'], ['git -c alias.p=push p', 'git -c alias (it can hide a push)'],
    ['git stash', 'git stash'], ['git stash pop', 'git stash'], ['git worktree add /tmp/y', 'git worktree'], ['GIT_DIR=/x git status', 'a GIT_ setting'], ['git --git-dir=/x commit -m x', "git's own folder"], ['git co other', 'git co'],
    ['sh -c "git update-ref refs/heads/main HEAD"', 'git update-ref naming main or master (workers never change or switch onto them)'], ['/usr/libexec/git-core/git-update-ref refs/heads/main HEAD', 'git update-ref naming main or master (workers never change or switch onto them)'],
  ] as const
  for (const [command, what] of refused) expect([command, await bash(command)]).toEqual([command, gitAskedText(what)])
  // the owner's folder, another task's folder: a path in the text is refused whatever the git rules say
  for (const command of [`cd ${ROOT} && git reset --hard`, `git -C ${ROOT} reset --hard`, `git -C ${ROOT}/.symcc/worktrees/T-7 commit -m x`, `true | cd ${ROOT}; git commit -am x`, 'cd ${PWD%/.symcc*} && git commit -am x'])
    expect([command, String(await bash(command)).startsWith('Refused: this command names')]).toEqual([command, !command.includes('PWD')])
  // T-1512: symcc starts each command in the agent's folder (inOwnFolder), so the shell's folder is no longer judged: plain commands, and the cd symcc adds, are allowed
  for (const command of ['python3 x.py', 'git status', `cd -- '${wt5}' && python3 x.py`, `cd -- '${wt5}' && git commit -am x`]) expect([command, await bash(command)]).toEqual([command, undefined])
  // a cd to the owner's folder is still refused by the path rule
  expect(String(await bash(`cd ${ROOT} && git reset --hard`)).startsWith('Refused: this command names')).toBe(true)
  // an investigation's changes are never kept: its worker only reads with git
  await saveBoard(f.$, patchTask(b, 'T-1', { kind: 'investigation' } as Partial<BoardTask>, ISO))
  expect(await bash('git commit -am x')).toBe(workerGitWriteText('git commit'))
  expect(await bash('git status')).toBeUndefined()
  // no file request was recorded for any of them
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toBeUndefined()
  // the lead and agents that are not workers are never refused
  expect(await checkEdit(f.$, undefined, { command: 'git commit -am x' })).toBeUndefined()
  expect(await checkEdit(f.$, 'nobody', { command: 'git commit -am x' })).toBeUndefined()
  workers.clear()
})

test('T-1312: an errand uses git like a subagent anywhere; never main, forced pushes, or the project folder; the others stay strict', async () => {
  S.me = 'me'
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { kind: 'errand', agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  const wt5 = `${ROOT}/.symcc/worktrees/T-5`
  workers.set('ag1', { task: 'T-1', worktree: wt5, branch: 'symcc/T-1', since: T0 })
  const bash = (command: string) => checkEdit(f.$, 'ag1', { command })
  for (const c of ['git add -A && git commit -m x', 'git fetch origin', 'git pull origin feat', 'git push origin feat', 'git push -u origin feat', 'git clone https://x.test/r.git /some/other/r', 'git tag v1', 'git -C /some/other commit -m x', 'cd /some/other && git push origin feat'])
    expect([c, await bash(c)]).toEqual([c, undefined])
  for (const [c, what] of [
    ['git push origin main', 'git push to the default branch'],
    ['git push origin HEAD:master', 'git push to the default branch'],
    ['git push --force origin feat', 'git push with that option'],
    ['git push origin +feat', 'git push --force'],
  ] as const) expect([c, await bash(c)]).toEqual([c, gitAskedText(what)])
  // `git -C` into the project's folder is refused too
  for (const c of [`git -C ${ROOT} reset --hard`, `git -C ${ROOT} checkout main`, 'git -C ../../.. reset --hard'])
    expect([c, String(await bash(c)).startsWith('Refused:')]).toEqual([c, true])
  expect(await bash('git -C /some/other push origin main')).toBe(gitAskedText('git push to the default branch'))
  // writing the project's board folder is refused
  expect(await checkEdit(f.$, 'ag1', { path: `${ROOT}/.symcc/board.json` })).toMatch(/outside|Refused/)
  // an investigation stays a reader
  await saveBoard(f.$, patchTask(b, 'T-1', { kind: 'investigation' } as Partial<BoardTask>, ISO))
  expect(await bash('git commit -m x')).toBe(workerGitWriteText('git commit'))
  for (const c of ['push origin feat', 'fetch origin', 'pull origin feat']) expect(await bash(`git ${c}`)).toBe(workerGitWriteText(`git ${c.split(' ')[0]}`))
  // a change task stays a plain worker (T-1478: which may fetch in its own folder)
  await saveBoard(f.$, patchTask(b, 'T-1', { kind: 'change' } as Partial<BoardTask>, ISO))
  for (const c of ['push origin main', 'stash']) expect(await bash(`git ${c}`)).toBe(gitAskedText(`git ${c.split(' ')[0]}`))
  for (const c of ['fetch origin', 'pull origin feat', 'tag v1', 'push origin feat']) expect(await bash(`git ${c}`)).toBeUndefined()
  workers.clear()
})

test('after a reload (no worker in memory), an edit outside the files is still refused and recorded, found from the board (T-293)', async () => {
  S.me = 'me'
  workers.clear()
  const f = world()
  const [b] = boardWith('auto', ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  f.put(`${WT}/.git`, 'gitdir: x')
  expect(await checkEdit(f.$, 'ag1', { path: `${WT}/README.md` })).toMatch(/README\.md is outside this task's files/)
  expect((find(await load(f.$), 'T-1') as BoardTask).live?.refused).toEqual(['README.md'])
  // an agent the board doesn't know: nothing refused, no failure
  expect(await checkEdit(f.$, 'nobody', { path: `${WT}/README.md` })).toBeUndefined()
  workers.clear()
})

test('a try sent back to todo after a reload ends as restarted, worded like its timeline line', () => {
  const [, t] = boardWith('auto', [], { timeline: [], runs: [{ started: ISO }] })
  const back = backToTodo(t, 'restarted: the plugin reloaded and the old worker was gone', '2026-11-13T00:05:00.000Z')
  expect(back.timeline.at(-1)?.text).toBe('try 1: restarted: the plugin reloaded and the old worker was gone')
  expect(back.runs![0]).toEqual({ started: ISO, ended: '2026-11-13T00:05:00.000Z', ended_by: 'restarted', ended_note: 'the plugin reloaded and the old worker was gone' })
  expect(backToTodo({ ...t, status: 'todo' }, 'restarted: x', ISO).runs).toEqual([{ started: ISO }])
})

test('the outcome of a check in a few words', () => {
  expect(finishedNote({ ok: false, detail: 'checking failed: boom' })).toBe('checking failed')
  expect(finishedNote({ ok: false, detail: 'the worker made no change' })).toBe('no change')
  expect(finishedNote({ ok: false, detail: 'main is checked out with uncommitted changes' })).toBe('not merged')
})

test("the lead's board tool with a task shows its latest report and lists the older tries' reports", async () => {
  const w = world()
  const [b] = boardWith('auto', [], { attempts: 2, runs: [{ started: ISO, report: '.symcc/reports/T-1-try-1.md' }, { started: ISO, report: '.symcc/reports/T-1-try-2.md' }] })
  await saveBoard(w.$, b)
  w.put(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'first try\n')
  w.put(`${ROOT}/.symcc/reports/T-1-try-2.md`, 'I changed src/a.ts and the tests pass.\n')
  const out = await runTool(w.$, 'board', { task: 'T-1' })
  expect(out).toContain('Report (try 2, .symcc/reports/T-1-try-2.md):\n  I changed src/a.ts and the tests pass.')
  expect(out).toContain("Older tries' reports:\n  try 1: .symcc/reports/T-1-try-1.md")
  expect(out).not.toContain('first try')
  // and the list view takes status and search
  expect(await runTool(w.$, 'board', { status: ['done'] })).toContain('No tasks match (status: done).')
  expect(await runTool(w.$, 'board', { search: 'do it' })).toContain('Do it')
  await expect(runTool(w.$, 'board', { status: ['nope'] })).rejects.toThrow('unknown status')
})

// ---------------- the step shown in the list while a finished task is checked (T-238) ----------------

test('a finishing task\'s row says "test" while its tests run and "merge" while main is moved; the step is gone once it is done', async () => {
  const cell = async (w: ReturnType<typeof world>) => statusCell(find(await load(w.$), 'T-1')!, Date.now())
  const a = await finishing(cell)
  expect(a.said[0]).toBe('test')
  expect(a.t.status).toBe('done')
  expect(a.t.live?.checking).toBeUndefined()
  const b = await finishing(cell, {}, /git update-ref/)
  expect(b.said[0]).toBe('merge')
  expect(b.t.live?.checking).toBeUndefined()
})

test('T-542: a finishing task\'s row says "prep" with a plain note in symcc\'s own pre-merge step; with the checker off no step is ever "checker"', async () => {
  const seen = async (w: ReturnType<typeof world>) => {
    const t = find(await load(w.$), 'T-1')!
    return `${statusCell(t, Date.now())} | ${t.note}`
  }
  const a = await finishing(seen, {}, /\badd -A\b/)
  expect(a.said[0]).toBe(`prep | ${PREP_NOTE}`)
  expect(a.t.status).toBe('done')
  // every step of the same finish, the checker setting being off (the default)
  const steps: unknown[] = []
  const w = world()
  const [b0] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b0)
  w.put(`${WT}/.git`, 'gitdir: x')
  w.onRun(async () => { steps.push(statusCell(find(await load(w.$), 'T-1')!, Date.now())) })
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  expect(steps).toContain('prep')
  expect(steps).toContain('test')
  expect(steps).not.toContain('checker')
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

test('the check step is cleared when the tests fail', async () => {
  const { t } = await finishing(async () => undefined, { 'npm test': { exitCode: 1, stdout: 'FAIL a.test', stderr: '' } })
  expect(t.status).not.toBe('doing')
  expect(t.live?.checking).toBeUndefined()
})

test('approve shows "merge" while it moves main, and the step is gone once it is done', async () => {
  const w = await inReview()
  let seen = ''
  w.onRun(async cmd => {
    if (!seen && /git update-ref/.test(cmd)) seen = statusCell(find(await load(w.$), 'T-1')!, Date.now())
  })
  await runTool(w.$, 'approve', { task: 'T-1' })
  expect(seen).toBe('merge')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.live?.checking).toBeUndefined()
})

// ---------------- secret-looking text in a commit message (T-1471) ----------------

test('a commit message hides a token in the Done line, the why and the title, and keeps a 40-character commit id', () => {
  // built here, not written out, so no token-shaped text sits in this file
  const gh = `ghp_${'a1B2'.repeat(9)}`
  const sk = `sk-${'Z9y8'.repeat(10)}`
  const sha = '0123456789abcdef'.repeat(3).slice(0, 40)
  const msg = commitMessage({ id: 'T-1', title: `Revert ${sha}`, attempts: 1, origin: { by: 'lead', why: `the key ${sk} was in a log`, at: ISO } }, { done: `Set GITHUB_TOKEN=${gh} in the test run.` })
  for (const bad of [gh, sk, 'ghp_', 'sk-']) expect(msg).not.toContain(bad)
  expect(msg).toContain('\n\nSet GITHUB_TOKEN=[hidden] in the test run.\n\n')
  expect(msg).toContain('\nSymcc-Why: the key [hidden] was in a log\n')
  expect(msg.split('\n')[0]).toBe(`T-1: Revert ${sha}`)
  // org-mem's own hiding still hides that long word; commit messages leave it
  expect(hideSecrets(sha)).toBe('[hidden]')
  expect(hideSecrets(sha, { longTokens: false })).toBe(sha)
  // a key=value or a token in the title, a private key in the Done line
  const t2 = commitMessage({ id: 'T-2', title: `Use password: hunter2 and ${gh}`, attempts: 1 }, { done: 'Added -----BEGIN RSA PRIVATE KEY----- MIIE abc' })
  expect(t2.split('\n')[0]).toBe('T-2: Use password: [hidden] and [hidden]')
  expect(t2).not.toContain('hunter2')
  expect(t2).not.toContain('MIIE')
  expect(t2).toContain('\n\nAdded [hidden]\n\n')
  // a token where the why is cut is hidden before the cut, so no piece of it is left
  const cut = commitMessage({ id: 'T-3', title: 'x', attempts: 1, origin: { by: 'lead', why: `${'w '.repeat(95)}${sk}`, at: ISO } })
  expect(cut).not.toContain('sk-')
  expect(cut).not.toContain('Z9y8')
})

test('T-1584: a commit message and a kept note hide NAME_PASSWORD=, NAME_API_KEY=, NAME_TOKEN= values and an address\'s password; token counts and a commit id stay', () => {
  // made-up values, built here so this file holds no whole token
  const pw = 'Hu' + 'nt3r'.repeat(3)
  const cur = `key_${'c0ffee'.repeat(6)}`
  const aws = `${'wJa1'.repeat(5)}/${'K7md'.repeat(5)}`
  const bearer = 'Br3r'.repeat(8)
  const db = `postgres://app:${pw}@db:5432/app`
  const sha = '0123456789abcdef'.repeat(3).slice(0, 40)
  const answer = `Use DB_PASSWORD=${pw} and ${db}; set CURSOR_API_KEY=${cur} AWS_SECRET_ACCESS_KEY=${aws} and COPILOT_PROVIDER_BEARER_TOKEN=${bearer} for the run.`
  const hidden = 'Use DB_PASSWORD=[hidden] and postgres://[hidden]@db:5432/app; set CURSOR_API_KEY=[hidden] AWS_SECRET_ACCESS_KEY=[hidden] and COPILOT_PROVIDER_BEARER_TOKEN=[hidden] for the run.'
  const plain = `It read input_tokens: 100 and max_tokens=4096, 1.2M tokens in all, at ${sha}.`
  const msg = commitMessage({ id: 'T-1', title: `Use DB_PASSWORD=${pw} and ${db}`, attempts: 1, origin: { by: 'lead', why: plain, at: ISO } }, { done: answer })
  expect(msg.split('\n')[0]).toBe('T-1: Use DB_PASSWORD=[hidden] and postgres://[hidden]@db:5432/app')
  expect(msg).toContain(`\n\n${hidden}\n\n`)
  expect(msg).toContain(`\nSymcc-Why: ${plain}\n`)
  let [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Why slow', kind: 'investigation' }, ISO)
  b = patchTask(b, 'T-1', { status: 'review', attempts: 1 }, ISO)
  const note = keepNoteTask(find(b, 'T-1')!, `${answer}\n${plain}`).details
  expect(note).toContain(`${hidden}\n${plain}`)
  for (const text of [msg, note]) for (const bad of [pw, cur, aws, bearer, 'nt3r', 'c0ffee', 'wJa1', 'K7md', 'Br3r']) expect(text).not.toContain(bad)
  // an "@" in the password: up to the last "@" before the host; a name that starts with the secret word is hidden too
  // (T-1584's choice: token_count: 5 goes with it), an address with no user stays
  expect(hideSecrets(`postgres://app:p@${pw}@db/x`, { longTokens: false })).toBe('postgres://[hidden]@db/x')
  expect(hideSecrets(`SECRET_KEY_BASE=${pw} TOKEN_FILE=/run/t, token_count: 5, see https://github.com/a/b`, { longTokens: false })).toBe('SECRET_KEY_BASE=[hidden] TOKEN_FILE=[hidden] token_count: [hidden] see https://github.com/a/b')
  expect(looksSecret(`SECRET_KEY_BASE=${pw}`)).toBe(true)
  expect(looksSecret('It read input_tokens: 100 and max_tokens=4096, 1.2M tokens in all.')).toBe(false)
})

// ---------------- a plugin reload while a task's work is tested and merged (T-169) ----------------

/** T-1's try-`n` commit message, with its trailers (see commitMessage). */
const t1Commit = (n = 1) => commitMessage({ id: 'T-1', title: 'Do it', attempts: n, origin: { by: 'lead', why: 'a test', at: ISO } })
/** A fake reload of the plugin: this copy's memory of what it is checking is gone; the old finish still runs. */
const forget = () => finishingSet.clear()

test('a reload while a task is being tested and merged leaves it "doing"; it merges once and is done, with no restart or "too late" line', async () => {
  S.me = 'me'
  let during: BoardTask | undefined
  let spawned = 0
  const { w, t } = await finishing(async w => {
    ;w.$.agents.spawn = async () => (spawned++, { agentId: 'ag2' })
    w.put(LEAD, leadText('me', Date.now()))
    forget()
    await claimLead(w.$, true)
    during = find(await load(w.$), 'T-1')
    // nothing new starts for it meanwhile
    await startWorker(w.$, 'T-1')
  })
  expect(during!.status).toBe('doing')
  expect(during!.live?.checking?.at).toBeDefined()
  expect(spawned).toBe(0)
  expect(t.status).toBe('done')
  expect(t.live?.checking?.at).toBeUndefined()
  expect(w.calls.filter(c => / git update-ref .*refs\/heads\/main/.test(c)).length).toBe(1)
  expect(t.timeline.map(h => h.text).join('\n')).not.toMatch(/restarted|too late/)
  expect(t.attempts).toBe(1)
})

test('a reload with the old worker really gone and no merge going on sends the task back to "todo" as before', async () => {
  S.me = 'me'
  const w = world()
  const [b] = boardWith('auto', [], { live: { session: 'me' }, timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(LEAD, leadText('me', Date.now()))
  await claimLead(w.$, true)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → to do  · the plugin reloaded and the old worker was gone')
})

test('resetDoing keeps a task with a fresh finishing mark, sends back one with a stale mark, and marks a try that merged done', () => {
  const nowMs = Date.parse(ISO)
  const [b0] = boardWith('auto', [], { live: { session: 'me' }, timeline: [] })
  let b = patchTask(b0, 'T-1', { live: { checking: { step: 'prep', at: ISO } }, }, ISO)
  expect(resetDoing(b, 'me', null, nowMs + 60_000, 'restarted: x', ISO).tasks[0]!.status).toBe('doing')
  expect(resetDoing(b, 'me', null, nowMs + 10 * 60_000, 'restarted: x', ISO).tasks[0]!.status).toBe('todo')
  b = patchTask(b0, 'T-1', { merged: H1, runs: [{ started: ISO, commits: [H1] }] }, ISO)
  const done = resetDoing(b, 'me', null, nowMs, 'restarted: x', ISO).tasks[0]!
  expect(done.status).toBe('done')
  expect(done.timeline.at(-1)?.text).toBe(`try 1: its work was already merged into main (${H1.slice(0, 8)}) when it was about to be sent back to todo, so it is done`)
  expect(done.runs![0]!.ended_note).toBe('merged')
})

test('the regular check: a finishing mark no longer refreshed (its copy is gone) is recovered: done when its work is merged, else tested and merged again on the same try (T-733)', async () => {
  S.me = 'me'
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  for (const merged of [true, false]) {
    const w = world({ answer: (args) => {
      if (args.join(' ') === 'rev-parse -q --verify refs/heads/symcc/T-1') return ok(H1)
      if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
      if (args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[2] === H1) return merged ? ok() : fail()
      return undefined
    } })
    const [b] = boardWith('auto', ['npm test'], { live: { session: 'other-dead-session', checking: { step: 'prep', at: old } }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO, ended: ISO }] })
    await saveBoard(w.$, b)
    S.driving = true
    await check(w.$)
    if (!merged) await turns(w, () => !finishingSet.has('T-1'))
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('done')
    expect(t.live?.checking?.at).toBeUndefined()
    expect(t.attempts).toBe(1)
    if (merged) expect(t.merged).toBe(H1)
    else {
      expect(t.merged).toBe(H1)
      expect(ranTests(w).length).toBe(1)
      expect(t.timeline.map(h => h.text)).toContain('try 1: tests cut off by a reload; testing again')
      expect(t.timeline.map(h => h.text).join('\n')).not.toMatch(/restarted/)
    }
  }
  S.driving = false
})

test('T-733: a task cut off by a reload that already went back into the merge line twice this try goes back to "todo" as before', async () => {
  S.me = 'me'
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'other-dead-session', checking: { step: 'prep', at: old } }, branch: 'symcc/T-1', timeline: hist('try 1: tests cut off by a reload; testing again', 'try 1: tests cut off by a reload; testing again'), runs: [{ started: ISO, ended: ISO }] })
  await saveBoard(w.$, b)
  S.driving = true
  await check(w.$)
  S.driving = false
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(ranTests(w)).toEqual([])
  expect(t.timeline.at(-1)?.text).toBe('try 1  prep → to do  · its test and merge stopped before the end (the plugin reloaded)')
})

test('T-733: a board save that fails while a task cut off by a reload is put back in the merge line leaves it to the next check, not stuck in "doing"', async () => {
  S.me = 'me'
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'other-dead-session', checking: { step: 'prep', at: old } }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO, ended: ISO }] })
  await saveBoard(w.$, b)
  S.driving = true
  w.failSaves(p => p.startsWith(BOARD) && p !== BOARD)
  await check(w.$).catch(() => undefined)
  w.failSaves(() => false)
  expect(finishingSet.has('T-1')).toBe(false)
  await check(w.$)
  await turns(w, () => !finishingSet.has('T-1'))
  S.driving = false
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).not.toBe('doing')
  expect(ranTests(w).length).toBe(1)
  expect(t.timeline.map(h => h.text)).toContain('try 1: tests cut off by a reload; testing again')
})

test('T-733: an investigation cut off by a reload is never tested or merged: it goes back to "todo" as before', async () => {
  S.me = 'me'
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  const w = world()
  const main0 = w.git.main
  const [b] = boardWith('auto', ['npm test'], { kind: 'investigation', live: { session: 'other-dead-session', checking: { step: 'prep', at: old } }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO, ended: ISO }], } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  S.driving = true
  await check(w.$)
  S.driving = false
  expect(finishingSet.has('T-1')).toBe(false)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.merged).toBeUndefined()
  expect(ranTests(w)).toEqual([])
  expect(w.git.main).toBe(main0)
  expect(t.timeline.at(-1)?.text).toBe('try 1  prep → to do  · its test and merge stopped before the end (the plugin reloaded)')
})

test('the regular check leaves a task alone while its finishing mark is fresh', async () => {
  S.me = 'me'
  const w = world()
  const [b] = boardWith('auto', [], { live: { session: 'me', checking: { step: 'prep', at: new Date().toISOString() } }, timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  S.driving = true
  await check(w.$)
  S.driving = false
  expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
})

test('a task sent back after its try already merged is done, not started again (T-162)', async () => {
  S.me = 'me'
  let spawned = 0
  const w = world({ answer: (args) => {
    if (args.join(' ') === 'rev-parse -q --verify refs/heads/symcc/T-1') return ok(H1)
    if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[2] === H1) return ok()
    return undefined
  } })
  ;w.$.agents.spawn = async () => (spawned++, { agentId: 'ag2' })
  const [b0] = boardWith('auto', [], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] })
  const b = { ...b0, tasks: [backToTodo(b0.tasks[0]!, 'restarted: the plugin reloaded and the old worker was gone', ISO)] }
  await saveBoard(w.$, b)
  await startWorker(w.$, 'T-1')
  const t = find(await load(w.$), 'T-1')!
  expect(spawned).toBe(0)
  expect(t.status).toBe('done')
  expect(t.attempts).toBe(1)
  expect(t.runs!.at(-1)!.ended_note).toBe('merged')
})

test('a try that finds no change while its own earlier work is already on main is done, not failed', async () => {
  const w = world({ dirty: false, head: H1, changed: [], answer: (args) => (args[0] === 'log' && args.at(-1) === H1 ? ok(t1Commit(1)) : undefined) })
  const [b, t] = boardWith('auto', [], { attempts: 2 })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(true)
  expect(r.merged).toBe(H1)
  expect(r.detail).toMatch(/^already merged into main/)
  expect(finishedNote(r)).toBe('merged')
  // a commit that isn't this task's is still "no change"
  const w2 = world({ dirty: false, head: H1, changed: [] })
  expect((await checkAndMerge(w2.$, t, WT, b)).detail).toBe('the worker made no change')
})

test("a late report from a worker this copy lost in a reload is still taken when its task is doing for it", async () => {
  S.me = 'me'
  const w = world()
  const [b] = boardWith('auto', [], { live: { session: 'me' }, agent: 'ag9', timeline: [] })
  await saveBoard(w.$, b)
  expect(await lateHandBack(w.$, 'ag9')).toBe(true)
  expect(workers.get('ag9')?.task).toBe('T-1')
  workers.delete('ag9')
  expect(await lateHandBack(w.$, 'someone-else')).toBe(false)
})

// ---------------- a try whose work merged must end done, never timed out (T-237) ----------------

/** The fake git answers for a branch symcc/T-1 whose tip H1 is T-1's try-1 commit, on main when `merged`. */
const t1Merged = (merged = true) => (args: string[]) => {
  if (args.join(' ') === 'rev-parse -q --verify refs/heads/symcc/T-1') return ok(H1)
  if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
  if (args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[2] === H1) return merged ? ok() : fail()
  return undefined
}
/** Makes the agent list show the handed-back worker ag1 as still there, only idle (not ended). */
const idleAgent = (w: ReturnType<typeof world>) => void (w.$.agents.list = async () => [{ id: 'ag1', kind: 'worker', status: 'waiting', description: 'T-1' }])

test('T-228: a try that merged but was left "doing" (its copy of the plugin stopped before writing done) ends done; max_minutes never stops it and nothing starts again', async () => {
  S.me = 'me'
  for (const mark of ['stale', 'none'] as const) {
    for (const via of ['check', 'reload'] as const) {
      const w = world({ answer: t1Merged() })
      idleAgent(w)
      const sent: string[] = []
      let spawned = 0
      const a = w.$
      a.agents.spawn = async () => (spawned++, { agentId: 'ag2' })
      a.agents.send = a.agents.stop = async (_to, text) => void sent.push(text)
      // started long ago (far over max_minutes), handed back, merged and recorded; but never marked done
      const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: hist('created by the lead'), merged: H1, runs: [{ started: ISO, ended: ISO, commits: [H1] }], ...(mark === 'stale' ? { live: { checking: { step: 'prep', at: new Date(Date.now() - 10 * 60_000).toISOString() } }, } : {}) })
      await saveBoard(w.$, b)
      S.driving = true
      if (via === 'reload') {
        w.put(LEAD, leadText('me', Date.now()))
        await claimLead(w.$, true)
      }
      await check(w.$)
      await check(w.$)
      S.driving = false
      const t = find(await load(w.$), 'T-1')!
      expect(workers.has('ag1')).toBe(false)
      expect(t.status).toBe('done')
      expect(t.merged).toBe(H1)
      expect(t.attempts).toBe(1)
      expect(t.timeline.map(h => h.text).join('\n')).not.toMatch(/over the limit/)
      expect(t.runs!.at(-1)!.ended_by).toBe('finished')
      expect(t.runs!.at(-1)!.ended_note).toBe('merged')
      expect(spawned).toBe(0)
      // the idle worker is never stopped for running too long (once done, it is only let go as a leftover)
      expect(sent.some(m => /ran longer than/.test(m))).toBe(false)
    }
  }
})

test('T-237: a worker hands back, the merge takes a while and the clock passes max_minutes (a reload meanwhile): the regular check does not stop it, and it ends done', async () => {
  S.me = 'me'
  const sent: string[] = []
  const r = await tryEnds(async w => {
    idleAgent(w)
    ;w.$.agents.send = w.$.agents.stop = async (_to, text) => void sent.push(text)
    let once = false
    w.onRun(async cmd => {
      if (once || !/^\/bin\/sh -c /.test(cmd)) return
      once = true
      // while the tests run: the plugin reloads (this copy forgets what it is checking), and the
      // regular check runs, long after the try started (its run started on ISO, days ago)
      forget()
      S.driving = true
      w.put(LEAD, leadText('me', Date.now()))
      await claimLead(w.$, true)
      await check(w.$)
      expect(workers.has('ag1')).toBe(false)
      expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
    })
    await workerFinished(w.$, 'ag1', 'made the change')
    // after the merge, the regular check again: still nothing stops it
    await check(w.$)
    S.driving = false
  }, { extra: { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1' } })
  expect(r.t.status).toBe('done')
  expect(r.t.merged).toBe(H1)
  expect(r.end).toEqual(['finished', 'merged'])
  expect(r.t.timeline.map(h => h.text).join('\n')).not.toMatch(/over the limit|too late|restarted/)
  expect(r.t.attempts).toBe(1)
  expect(sent.some(m => /ran longer than/.test(m))).toBe(false)
})

test('T-237: a task changed while its work is being merged (sent back or asked meanwhile) still ends done, with its merged commit', async () => {
  for (const to of ['todo', 'waiting'] as const) {
    const r = await tryEnds(async w => {
      let once = false
      w.onRun(async cmd => {
        if (once || !/ git update-ref .*refs\/heads\/main/.test(cmd)) return
        once = true
        // right as main moves: the owner's Allow (or the lead's change) writes the task
        await change(w.$, x => patchTask(x, 'T-1', { status: to, files: ['src/', 'tests/'], timeline: [...find(x, 'T-1')!.timeline, ...hist('files widened: + tests/')] }, ISO))
      })
      await workerFinished(w.$, 'ag1', 'made the change')
    })
    expect(r.t.status).toBe('done')
    expect(r.t.merged).toBe(H1)
    expect(r.end).toEqual(['finished', 'merged'])
    expect(r.t.timeline.at(-1)?.text).toMatch(/the work was already merged, so it stays done$/)
  }
})

test('T-237: a merge whose done could not be written (settle failed) is still marked done', async () => {
  const r = await tryEnds(async w => {
    // the first save of the board with T-1 done (settle's write) fails once
    const save = w.$
    const run = save.run
    let failed = false
    save.run = async (argv, o) => {
      // the board's save is `sh -c 'mv -f TMP FILE && rm -f LOCK'` (T-1446) or a plain mv
      const [tmp, file] = argv[0] === 'sh' && argv[2]?.startsWith('mv -f') ? [argv[4], argv[5]] : argv[0] === 'mv' ? [argv.at(-2), argv.at(-1)] : []
      if (!failed && file === BOARD && find(JSON.parse(w.files.get(tmp!) ?? '{"tasks":[]}') as Board, 'T-1')?.status === 'done') {
        failed = true
        return fail('disk full')
      }
      return run(argv, o)
    }
    await workerFinished(w.$, 'ag1', 'made the change')
    expect(failed).toBe(true)
  })
  expect(r.t.status).toBe('done')
  expect(r.t.merged).toBe(H1)
})

test('T-237: retrying a task whose last try is already on its branch marks it done instead of starting a worker', async () => {
  S.me = 'me'
  const w = world({ answer: t1Merged() })
  let spawned = 0
  ;w.$.agents.spawn = async () => (spawned++, { agentId: 'ag2' })
  // failed by the timeout although its try had merged (as T-228 was); no merge recorded on the board
  const [b] = boardWith('auto', [], { status: 'failed', note: 'stopped: ran over 45 min', branch: 'symcc/T-1', timeline: hist('created by the lead', 'try 1: stopped after 47 min (over the limit)'), runs: [{ started: ISO, ended: ISO, ended_by: 'timed out', ended_note: 'ran over 45 min' }] })
  await saveBoard(w.$, b)
  await runTool(w.$, 'retry', { task: 'T-1' })
  await startWorker(w.$, 'T-1')
  const t = find(await load(w.$), 'T-1')!
  expect(spawned).toBe(0)
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(t.attempts).toBe(1)
  expect(leadQueue.some(x => x.includes('T-1') && x.includes('no new try starts'))).toBe(true)
})

// ---------------- a checking and merging step that never ends (T-219) ----------------

/**
 * A world where T-1's worker has just finished and its first test command hangs until `free()`
 * is called. The finishLimitMs(1) timer is caught (`limit`), never fired by itself; other timers never fire.
 */
function stuckFinish(g: Partial<Git> = {}) {
  const w = world(g)
  let free = () => {}
  const gate = new Promise<void>(r => (free = r))
  let hung = false
  w.onRun(async cmd => {
    if (hung || !/^\/bin\/sh -c /.test(cmd)) return
    hung = true
    await gate
  })
  const limit: { fire?: () => void; ms?: number; cancelled: boolean } = { cancelled: false }
  ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number, f: () => void) => {
    if (ms !== finishLimitMs(1)) return { cancel() {} }
    limit.fire = f
    limit.ms = ms
    return { cancel: () => void (limit.cancelled = true) }
  }
  return { w, free, limit, hungNow: () => hung }
}

/** Promise turns only (no clock), until `done()` and the board lock is free. */
async function turns(w: ReturnType<typeof world>, done: () => boolean) {
  for (let i = 0; i < 20000 && !(done() && !w.files.has(LOCK)); i++) await (queuedStarts() ? drainStarts(w.$) : Promise.resolve())
  expect(done()).toBe(true)
}

test('a merge turn that never ends fails as one normal try after the limit: back to todo with one automatic retry used; the lead is told once; its late end writes nothing', async () => {
  S.me = 'me'
  const { w, free, limit, hungNow } = stuckFinish()
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: hist('created by the lead'), runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, hungNow)
  // still within the limit: it stays "doing", being checked
  expect(find(await load(w.$), 'T-1')!.status).toBe('doing')
  expect(finishingSet.has('T-1')).toBe(true)
  expect(ended).toBe(false)
  expect(limit.ms).toBe(finishLimitMs(1))
  expect(finishLimitMs(1)).toBeGreaterThan(600_000)
  limit.fire!()
  await turns(w, () => ended)
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.live?.checking?.at).toBeUndefined()
  expect(t.live?.checking).toBeUndefined()
  expect(t.live?.session).toBeUndefined()
  expect(t.note).toBe('its checking and merging ran over 15 min and was stopped; a new try will look at it (1 of 2)')
  expect(t.test_tries).toBe(1)
  expect(t.timeline.at(-1)?.text).toBe('try 1  tests → to do  · its checking and merging ran over its time and was stopped  · next: try 2 (1 of 2 automatic retries)')
  expect(t.runs!.at(-1)!.ended_by).toBe('stopped')
  expect(t.runs!.at(-1)!.ended_note).toBe('its checking and merging ran over 15 min and was stopped')
  expect(finishingSet.has('T-1')).toBe(false)
  const told = leadQueue.filter(x => x.includes('T-1') && x.includes('ran over 15 minutes'))
  expect(told.length).toBe(1)
  expect(told[0]).toContain('counts as a failed try; retrying on its own (1 of 2)')
  // its folder is kept
  expect(w.calls.some(c => c.includes('worktree remove'))).toBe(false)
  // the old step wakes up late, its tests passing: it merges nothing and writes nothing over the task
  const before = JSON.stringify(t)
  const queued = leadQueue.length
  free()
  for (let i = 0; i < 5000; i++) await Promise.resolve()
  await turns(w, () => true)
  t = find(await load(w.$), 'T-1')!
  expect(JSON.stringify(t)).toBe(before)
  expect(w.calls.some(c => / git update-ref .*refs\/heads\/main/.test(c))).toBe(false)
  expect(leadQueue.length).toBe(queued)
})

test('a step given up after the limit whose work already reached main is done, not sent back', async () => {
  S.me = 'me'
  const { w, free, limit, hungNow } = stuckFinish({ answer: (args) => {
    if (args.join(' ') === 'rev-parse -q --verify refs/heads/symcc/T-1') return ok(H1)
    if (args[0] === 'log' && args.at(-1) === H1) return ok(t1Commit(1))
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor' && args[2] === H1) return ok()
    return undefined
  } })
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, hungNow)
  limit.fire!()
  await turns(w, () => ended)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(leadQueue.filter(x => x.includes('T-1') && x.includes('already merged')).length).toBe(1)
  free()
  for (let i = 0; i < 5000; i++) await Promise.resolve()
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

test('a stuck merge step given up lets the next one in the merge line go on', async () => {
  const w = world()
  let release = () => {}
  const gone = new Promise<void>(r => (release = r))
  const order: string[] = []
  void inMergeLine(w.$, 'T-8', () => new Promise<void>(() => {}), { release: gone })
  const next = inMergeLine(w.$, 'T-9', async () => void order.push('next'))
  await turns(w, () => lineTasks(w).length === 2)
  expect(order).toEqual([])
  release()
  await next
  expect(order).toEqual(['next'])
})

test('a normal checking and merging step is untouched by the limit: merged, done, and the limit timer cancelled', async () => {
  S.me = 'me'
  const { w, free, limit } = stuckFinish()
  free()
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(limit.cancelled).toBe(true)
  expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
  // the timer firing after the end changes nothing
  limit.fire!()
  for (let i = 0; i < 200; i++) await Promise.resolve()
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

// ---------------- an approve that never ends, and a given-up step still waiting for its merge turn (T-222) ----------------

test('a stuck approve is given up after the limit: it stays in review with a note, the lead is told once, approving again merges; its late end changes nothing', async () => {
  // main moved since review, so the approve runs the tests again; the first test command hangs until free()
  const w = await inReview({ upToDate: false })
  let free = () => {}
  const gate = new Promise<void>(r => (free = r))
  let hung = false
  w.onRun(async cmd => {
    if (hung || !/^\/bin\/sh -c /.test(cmd)) return
    hung = true
    await gate
  })
  const limits: (() => void)[] = []
  ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number, f: () => void) => {
    if (ms === finishLimitMs(1)) limits.push(f)
    return { cancel() {} }
  }
  let out: string | undefined
  void runTool(w.$, 'approve', { task: 'T-1' }).then(x => (out = String(x)))
  await turns(w, () => hung)
  expect(shownNote(find(await load(w.$), 'T-1')!)).toBe(STEP_NOTE.testing)
  // the list row says which step the approve is in
  expect(statusCell(find(await load(w.$), 'T-1')!, Date.now())).toBe('test')
  expect(await runTool(w.$, 'approve', { task: 'T-1' })).toBe('T-1 is already being merged')
  expect(limits.length).toBe(1)
  limits[0]!()
  await turns(w, () => out !== undefined)
  expect(out).toBe('T-1 was not merged and stays in review: its checking and merging ran over 15 minutes and was given up. Approve it again.')
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.live?.checking).toBeUndefined()
  expect(statusCell(t, Date.now())).toBe('review')
  expect(t.note).toBe('approved, but the merge ran over 15 min and was given up; approve it again')
  expect(t.timeline.at(-1)?.text).toBe('try 1: its checking and merging ran over 15 min and was given up; nothing written, it stays in review')
  expect(leadQueue.filter(x => x.includes('T-1') && x.includes('ran over 15 minutes')).length).toBe(1)
  expect(w.git.main).toBe(M1)
  // approving again works, and its merge into main goes on while the old one still hangs
  const again = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(again).toBe(`T-1 approved and merged: merged into main (${H2.slice(0, 8)}); approved by the owner`)
  expect(w.git.main).toBe(H2)
  t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  // the old approve wakes up late, its tests passing: it merges nothing and writes nothing
  const before = JSON.stringify(t)
  const queued = leadQueue.length
  const moves = w.calls.filter(c => c.includes('git update-ref')).length
  free()
  for (let i = 0; i < 5000; i++) await Promise.resolve()
  await turns(w, () => true)
  expect(JSON.stringify(find(await load(w.$), 'T-1')!)).toBe(before)
  expect(w.calls.filter(c => c.includes('git update-ref')).length).toBe(moves)
  expect(leadQueue.length).toBe(queued)
})

test('T-549: a finish step waiting for its merge turn has no time limit running; its one limit starts when its turn begins', async () => {
  S.me = 'me'
  const { w, free, limit } = stuckFinish()
  free()
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  // an earlier merge into main holds the turn until let go
  let letGo = () => {}
  const earlier = inMergeLine(w.$, 'T-9', () => new Promise<void>(r => (letGo = r)))
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => lineTasks(w).includes('T-1'))
  for (let i = 0; i < 200; i++) await Promise.resolve()
  // queued behind the earlier merge: no test has run, and no limit was started
  expect(w.calls.some(c => c.startsWith('/bin/sh'))).toBe(false)
  expect(limit.ms).toBeUndefined()
  letGo()
  await earlier
  await turns(w, () => ended)
  expect(limit.ms).toBe(finishLimitMs(1))
  expect(limit.cancelled).toBe(true)
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

// ---------------- finished work waiting only for the owner's files (T-223) ----------------

/**
 * T-1's worker (ag1) finishes in auto mode while the owner has main checked out with `status` (their
 * `git status --porcelain -z`). This session drives the board; every worker start is kept in `spawned`.
 */
async function finishedOnDirtyMain(status: string, test_commands = ['npm test']) {
  const w = world({ current: 'main', status })
  S.me = 'me'
  const spawned: string[] = []
  const x = w.$
  x.agents.spawn = async e => (spawned.push(String(e.name)), { agentId: `ag${spawned.length + 1}` })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  const [b0] = boardWith('auto', test_commands, { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: hist('created by the lead'), runs: [{ started: ISO }] })
  await saveBoard(w.$, b0)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.clear()
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  S.startupDone = true
  S.driving = true
  leadQueue.splice(0)
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, spawned, t: async () => find(await load(w.$), 'T-1')! as BoardTask }
}

const toldWaiting = () => leadQueue.filter(m => m.includes("waits for the owner's files")).length

test("an unrelated uncommitted change on main doesn't block a finished task: it merges and the change is still there", async () => {
  try {
    const { w, spawned, t } = await finishedOnDirtyMain(' M README.md\0')
    expect((await t()).status).toBe('done')
    expect(w.git.main).toBe(H1)
    expect(w.calls).toContain(`root: git read-tree -m -u ${M1} ${H1}`)
    expect(w.git.status).toBe(' M README.md\0')
    expect(w.calls.some(c => /^root: git (reset|checkout|stash|restore|clean) /.test(c))).toBe(false)
    expect(spawned).toEqual([])
  } finally {
    cleanUp()
  }
})

test('an uncommitted change in a file the task changes: the task waits with a note, the lead is told once, no worker starts; the next check merges it once the file is clear', async () => {
  try {
    const { w, spawned, t } = await finishedOnDirtyMain(' M src/a.ts\0 M README.md\0')
    let x = await t()
    expect(x.status).toBe('waiting')
    expect(x.note).toBe('waiting for your files on main: src/a.ts; commit or stash them')
    expect(x.live?.merge_wait).toEqual({ dirty: ['src/a.ts'], untracked: [], ignored: [] })
    expect(x.ask).toBeUndefined()
    expect(x.runs!.at(-1)!.ended_note).toBe('waiting for your files')
    expect(w.git.main).toBe(M1)
    expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
    expect(toldWaiting()).toBe(1)
    // the regular check while the file is still changed: nothing merges, nothing is told again, no worker
    await check(w.$)
    x = await t()
    expect(x.status).toBe('waiting')
    expect(w.git.main).toBe(M1)
    expect(toldWaiting()).toBe(1)
    expect(spawned).toEqual([])
    // the owner reverts src/a.ts (README.md stays changed): the next check only merges, with no worker and no new test run (main did not move)
    w.git.status = ' M README.md\0'
    await check(w.$)
    x = await t()
    expect(x.status).toBe('done')
    expect(x.merged).toBe(H1)
    expect(x.live?.merge_wait).toBeUndefined()
    expect(x.runs!.at(-1)!.ended_note).toBe('merged')
    expect(w.git.main).toBe(H1)
    expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
    expect(spawned).toEqual([])
    expect(x.attempts).toBe(1)
    expect(leadQueue.some(m => m.startsWith('✓ T-1 "Do it" merged into main'))).toBe(true)
    expect(w.git.status).toBe(' M README.md\0')
  } finally {
    cleanUp()
  }
})

test('T-951: a paused board does not merge a task waiting for files at the regular check, even once they are clear; back in auto it merges', async () => {
  try {
    const { w, spawned, t } = await finishedOnDirtyMain(' M src/a.ts\0')
    expect((await t()).status).toBe('waiting')
    await change(w.$, b => [{ ...b, mode: 'paused' as const }, null])
    w.git.status = ''
    await check(w.$)
    expect((await t()).status).toBe('waiting')
    expect(w.git.main).toBe(M1)
    await change(w.$, b => [{ ...b, mode: 'auto' as const }, null])
    await check(w.$)
    expect((await t()).status).toBe('done')
    expect(w.git.main).toBe(H1)
    expect(spawned).toEqual([])
  } finally {
    cleanUp()
  }
})

/** finishedOnDirtyMain(status), plus a second task T-2 waiting for the same files with its own folder and branch. */
async function twoWaiting(status: string) {
  const f = await finishedOnDirtyMain(status)
  const t1 = await f.t()
  expect(t1.status).toBe('waiting')
  await change(f.w.$, b => {
    const [b2, t2] = addTask(b, { origin: { why: 'a test' }, title: 'Do it too', files: ['src/'] }, ISO)
    return [patchTask(b2, t2.id, { status: 'waiting', attempts: 1, branch: 'symcc/T-2', note: t1.note, live: { merge_wait: t1.live!.merge_wait }, runs: [{ started: ISO }] }, ISO), null]
  })
  f.w.put(`${ROOT}/.symcc/worktrees/T-2/.git`, 'gitdir: x')
  return { ...f, t2: async () => find(await load(f.w.$), 'T-2')! as BoardTask }
}

test('T-951: when git status fails at the regular check, no task waiting for files is merged, both keep waiting, and the check does not throw', async () => {
  try {
    const { w, spawned, t, t2 } = await twoWaiting(' M src/a.ts\0')
    expect((await t2()).status).toBe('waiting')
    w.git.status = ''
    w.git.answer = a => (a[0] === 'status' && a.includes('--porcelain') ? fail('fatal: index file corrupt', 1) : undefined)
    const before = w.calls.length
    await check(w.$)
    expect((await t()).status).toBe('waiting')
    expect((await t2()).status).toBe('waiting')
    expect(w.git.main).toBe(M1)
    expect(w.calls.slice(before).some(c => / git (read-tree|update-ref|merge) /.test(c))).toBe(false)
    expect(spawned).toEqual([])
  } finally {
    cleanUp()
  }
})

test('T-951: two tasks waiting for files both merge, one after the other, in one regular check once the files are clear', async () => {
  try {
    const { w, spawned, t, t2 } = await twoWaiting(' M src/a.ts\0')
    w.git.status = ''
    await check(w.$)
    const [x1, x2] = [await t(), await t2()]
    expect(x1.status).toBe('done')
    expect(x2.status).toBe('done')
    expect(x1.live?.merge_wait).toBeUndefined()
    expect(x2.live?.merge_wait).toBeUndefined()
    const merged = leadQueue.filter(m => /^✓ T-[12] "/.test(m)).map(m => m.slice(2, 5))
    expect(merged).toEqual(['T-1', 'T-2'])
    // git status is read again before the second merge (the first one may have changed the owner's files)
    expect(w.calls.filter(c => c.startsWith('root: git status --porcelain -z')).length).toBeGreaterThanOrEqual(2)
    expect(spawned).toEqual([])
  } finally {
    cleanUp()
  }
})

test('a waiting merge whose main moved meanwhile is brought up to date and tested again, still with no worker', async () => {
  try {
    const { w, spawned, t } = await finishedOnDirtyMain(' M src/a.ts\0')
    expect((await t()).status).toBe('waiting')
    // the owner committed their change to src/a.ts: main moved
    w.git.status = ''
    w.git.main = M2
    w.git.upToDate = false
    await check(w.$)
    const x = await t()
    expect(x.status).toBe('done')
    expect(w.git.main).toBe(H2)
    expect(ranTests(w)).toEqual(['/bin/sh -c npm test', '/bin/sh -c npm test'])
    expect(spawned).toEqual([])
  } finally {
    cleanUp()
  }
})

test('a waiting merge that now conflicts with a moved main gets a new try with a worker, as before', async () => {
  try {
    const { w, t } = await finishedOnDirtyMain(' M src/a.ts\0')
    w.git.status = ''
    w.git.main = M2
    w.git.upToDate = false
    w.git.conflict = true
    expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 not merged: conflicts with the latest main (see the board for what happens next)')
    const x = await t()
    expect(x.status === 'todo' || x.status === 'doing').toBe(true)
    expect(x.merge_main).toBe(true)
    expect(x.live?.merge_wait).toBeUndefined()
  } finally {
    cleanUp()
  }
})

test('a manual retry of a task waiting for the owner\'s files only merges it; while they are still in the way it keeps waiting', async () => {
  try {
    const { w, spawned, t } = await finishedOnDirtyMain('?? src/a.ts\0')
    expect((await t()).note).toBe('waiting for your files on main: src/a.ts; move, rename or commit them')
    expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe('T-1 was not merged and keeps waiting: you have untracked files on main that T-1 would overwrite (src/a.ts); move, rename or commit them, and T-1 merges on its own at the next check.')
    expect((await t()).status).toBe('waiting')
    expect(toldWaiting()).toBe(1)
    w.git.status = ''
    expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe(`T-1 merged: merged into main (${H1.slice(0, 8)})`)
    const x = await t()
    expect(x.status).toBe('done')
    expect(x.attempts).toBe(1)
    expect(spawned).toEqual([])
    expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  } finally {
    cleanUp()
  }
})

test('an approve blocked by the owner\'s files is merged by the regular check once they are clear, and a retry of it only merges too', async () => {
  try {
    for (const how of ['check', 'retry'] as const) {
      const w = await inReview({ current: 'main', status: ' M src/a.ts\0' })
      S.me = 'me'
      const x = w.$ as unknown as { fs: Record<string, unknown> }
      x.fs.list = async () => []
      S.startupDone = true
      S.driving = true
      await runTool(w.$, 'approve', { task: 'T-1' })
      expect(find(await load(w.$), 'T-1')!.status).toBe('review')
      w.git.status = ''
      if (how === 'check') await check(w.$)
      else expect(await runTool(w.$, 'retry', { task: 'T-1' })).toBe(`T-1 approved and merged: merged into main (${H1.slice(0, 8)}); approved by the owner`)
      const t = find(await load(w.$), 'T-1')!
      expect(t.status).toBe('done')
      expect(w.git.main).toBe(H1)
    }
  } finally {
    cleanUp()
  }
})

test('merge_wait is kept only while the task stays waiting or in review', () => {
  const [b] = boardWith('auto')
  const mw = { dirty: [], untracked: [], ignored: ['a.txt'] }
  const w = patchTask(b, 'T-1', { status: 'waiting', live: { merge_wait: mw }, note: 'waiting for your files' } as Partial<BoardTask>, ISO)
  expect((find(w, 'T-1') as BoardTask).live?.merge_wait).toEqual(mw)
  expect((find(patchTask(w, 'T-1', { note: 'x' }, ISO), 'T-1') as BoardTask).live?.merge_wait).toEqual(mw)
  expect((find(patchTask(w, 'T-1', { status: 'todo' }, ISO), 'T-1') as BoardTask).live?.merge_wait).toBeUndefined()
  expect((find(parseBoard(JSON.stringify(w)), 'T-1') as BoardTask).live?.merge_wait).toEqual(mw)
  const done = { ...w, tasks: w.tasks.map(t => ({ ...t, status: 'done' as const })) }
  expect((find(parseBoard(JSON.stringify(done)), 'T-1') as BoardTask).live?.merge_wait).toBeUndefined()
  const bad = { ...w, tasks: w.tasks.map(t => ({ ...t, live: { merge_wait: { dirty: [1] } }, })) }
  expect((find(parseBoard(JSON.stringify(bad)), 'T-1') as BoardTask).live?.merge_wait).toBeUndefined()
})

test("a merge waiting for the owner's files whose turn runs over is one normal failed try: a new try with one automatic retry used, then failed when none are left", async () => {
  try {
    const { w, t } = await finishedOnDirtyMain(' M src/a.ts\0')
    expect((await t()).status).toBe('waiting')
    // the files are clear and main moved, so the merge tests again; every test hangs
    w.git.status = ''
    w.git.main = M2
    w.git.upToDate = false
    let hangs = 0
    w.onRun(async cmd => {
      if (!/^\/bin\/sh -c /.test(cmd)) return
      hangs++
      await new Promise<void>(() => {})
    })
    const limits: (() => void)[] = []
    ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number, f: () => void) => {
      if (ms === finishLimitMs(1)) limits.push(f)
      return { cancel() {} }
    }
    let out: string | undefined
    void runTool(w.$, 'retry', { task: 'T-1' }).then(x => (out = String(x)))
    await turns(w, () => hangs === 1)
    expect(limits.length).toBe(1)
    limits[0]!()
    await turns(w, () => out !== undefined)
    expect(out).toBe('T-1 was not merged: its checking and merging ran over 15 minutes and was stopped, so it counts as a failed try; a new try starts on its own.')
    const x = await t()
    expect(x.status).toBe('todo')
    expect(x.live?.merge_wait).toBeUndefined()
    expect(x.test_tries).toBe(1)
    expect(x.note).toBe('its checking and merging ran over 15 min and was stopped; a new try will look at it (1 of 2)')
    expect(x.timeline.at(-1)?.text).toContain('its checking and merging ran over its time and was stopped')
    expect(leadQueue.filter(m => m.includes('T-1') && m.includes('ran over 15 minutes')).length).toBe(1)
    expect(w.git.main).toBe(M2)
  } finally {
    cleanUp()
  }
})

// ---------------- the limit grows with the test commands, two give-ups in a row fail, work that landed late (T-224) ----------------

/** Catches the timers the step asks for of at least a minute (the merge time limit); the short ones (the lead's) never fire. */
function catchLimits(w: ReturnType<typeof world>) {
  const timers: { ms: number; f: () => void; off: boolean }[] = []
  ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number, f: () => void) => {
    if (ms < 60_000) return { cancel() {} }
    const x = { ms, f, off: false }
    timers.push(x)
    return { cancel: () => void (x.off = true) }
  }
  return timers
}

/** T-1 "doing" in auto mode with `test_commands`, its worker ag1 just about to finish. */
async function aboutToFinish(w: ReturnType<typeof world>, test_commands = ['npm test']) {
  const [b] = boardWith('auto', test_commands, { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: hist('created by the lead'), runs: [{ started: ISO }] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
}

test('the merge time limit grows with the test commands: three get more time than one', () => {
  expect(finishLimitMs(3)).toBeGreaterThan(finishLimitMs(1))
  expect(finishLimitMs(3)).toBeGreaterThan(3 * TEST_TIMEOUT_MS)
  expect(finishLimitMs(1)).toBeGreaterThan(TEST_TIMEOUT_MS)
  expect(finishLimitMs(0)).toBe(finishLimitMs(1))
})

test('T-1317: the merge time limit counts every command the sets could run, each once', () => {
  const sets = [{ name: 'a', commands: ['x', 'y'] }, { name: 'b', when: ['z/'], commands: ['y', 'z'] }]
  expect(mergeTestCount({ test_sets: [{ name: 'always', commands: ['npm test'] }, ...sets] })).toBe(4)
  expect(mergeTestCount({ test_sets: [{ name: 'always', commands: ['x'] }, ...sets] })).toBe(3)
  expect(mergeTestCount({ test_sets: [{ name: 'always', commands: ['a'] }] })).toBe(1)
  expect(finishLimitMs(mergeTestCount({ test_sets: [{ name: 'always', commands: ['npm test'] }, ...sets] }), 10)).toBe(45 * 60_000)
})

test('a finish step with three slow but finishing test commands (8 min each) is not given up: it merges under its limit', async () => {
  S.me = 'me'
  const w = world()
  const timers = catchLimits(w)
  // a fake clock: each test command takes 8 minutes; the limit fires once its time has come
  let spent = 0
  w.onRun(async cmd => {
    if (!cmd.startsWith('/bin/sh -c ')) return
    spent += 8 * 60_000
    for (const x of timers) if (!x.off && x.ms <= spent) (x.off = true), x.f()
  })
  await aboutToFinish(w, ['npm test', 'npm run lint', 'npm run e2e'])
  await workerFinished(w.$, 'ag1', 'made the change')
  // 24 minutes in all: over the one-command limit, within the three-command one
  expect(spent).toBeGreaterThan(finishLimitMs(1))
  expect(timers.map(x => x.ms)).toEqual([finishLimitMs(3)])
  const t = find(await load(w.$), 'T-1')!
  expect(ranTests(w).length).toBe(3)
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(w.git.main).toBe(H1)
  expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
})

test('a task whose merge turns run over fails like failing tests once its automatic retries are used up; no further worker starts; the lead is told', async () => {
  try {
    const w = world()
    S.me = 'me'
    const spawned: string[] = []
    const x = w.$
    x.agents.spawn = async e => (spawned.push(String(e.name)), { agentId: `ag${spawned.length + 1}` })
    x.plugin = { name: 'symcc', root: '/plugin' }
    x.fs.list = async () => []
    const timers = catchLimits(w)
    // every test command hangs: each try's checking and merging is stuck
    let hung = 0
    w.onRun(async cmd => {
      if (!cmd.startsWith('/bin/sh -c ')) return
      hung++
      await new Promise<void>(() => {})
    })
    await aboutToFinish(w)
    S.startupDone = true
    S.driving = true
    // try 1: given up, back to todo, and a second worker starts by itself
    let ended = false
    void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
    await turns(w, () => hung === 1 && timers.length === 1)
    timers[0]!.f()
    await turns(w, () => ended && spawned.length === 1)
    for (let i = 0; i < 500; i++) await Promise.resolve()
    let t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(2)
    expect(workers.get('ag2')?.task).toBe('T-1')
    // try 2: given up again, the second and last automatic retry
    ended = false
    void workerFinished(w.$, 'ag2', 'made the change again').then(() => (ended = true))
    await turns(w, () => hung === 2 && timers.length === 2)
    timers[1]!.f()
    await turns(w, () => ended && spawned.length === 2)
    for (let i = 0; i < 500; i++) await Promise.resolve()
    t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.test_tries).toBe(2)
    // try 3: given up again, no retries left: it fails instead of looping
    ended = false
    void workerFinished(w.$, 'ag3', 'made the change once more').then(() => (ended = true))
    await turns(w, () => hung === 3 && timers.length === 3)
    timers[2]!.f()
    await turns(w, () => ended)
    t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('failed')
    expect(t.note).toBe('its checking and merging ran over 15 min and was stopped; nothing was merged (after 2 automatic retries)')
    expect(t.timeline.at(-1)?.text).toContain(t.note.replace(/^its checking and merging ran over 15 min and was stopped; /, ''))
    expect(t.live?.session).toBeUndefined()
    expect(t.live?.checking?.at).toBeUndefined()
    expect(t.runs!.at(-1)!.ended_by).toBe('stopped')
    const told = leadQueue.filter(m => m.startsWith('✗ T-1') && m.includes('ran over 15 minutes'))
    expect(told.length).toBe(1)
    expect(told[0]).toContain('no automatic retries left')
    // no further worker, not even at the regular check
    await check(w.$)
    for (let i = 0; i < 500; i++) await Promise.resolve()
    expect(spawned.length).toBe(2)
    expect(find(await load(w.$), 'T-1')!.status).toBe('failed')
    expect(w.git.main).toBe(M1)
  } finally {
    cleanUp()
  }
})

/** Makes the move of main (git update-ref) fire the merge time limit and then hang until `free()`: the step is given up while main moves. */
function hangOnMove(w: ReturnType<typeof world>) {
  const timers = catchLimits(w)
  let free = () => {}
  const gate = new Promise<void>(r => (free = r))
  let moving = false
  w.onRun(async cmd => {
    if (moving || !/ git update-ref .*refs\/heads\/main/.test(cmd)) return
    moving = true
    for (const x of timers) if (!x.off) (x.off = true), x.f()
    await gate
  })
  return { free, moving: () => moving }
}

test('an approve given up while it moves main, which then lands, ends with the task done and its commits recorded; the lead is told once', async () => {
  const w = await inReview({ upToDate: false }, {}, ['npm test'], { timeline: [], runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'ready for review' }] })
  const { free, moving } = hangOnMove(w)
  let out: string | undefined
  void runTool(w.$, 'approve', { task: 'T-1' }).then(x => (out = String(x)))
  await turns(w, () => out !== undefined)
  expect(moving()).toBe(true)
  expect(out).toContain('was not merged and stays in review')
  expect(find(await load(w.$), 'T-1')!.status).toBe('review')
  // the move ends late: main is at the task's work
  free()
  await turns(w, () => find(w.files.has(BOARD) ? parseBoard(w.files.get(BOARD)!) : emptyBoard(), 'T-1')?.status === 'done')
  for (let i = 0; i < 500; i++) await Promise.resolve()
  const t = find(await load(w.$), 'T-1')!
  expect(w.git.main).toBe(H2)
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H2)
  expect(t.runs!.at(-1)!.commits).toContain(H2)
  expect(t.runs!.at(-1)!.ended_note).toBe('merged')
  expect(t.timeline.at(-1)?.text).toContain(`its checking and merging was given up as stuck, but it ended late and its work was merged into main (${H2.slice(0, 8)}), so it is done`)
  expect(leadQueue.filter(m => m.includes('T-1') && m.includes('done after all')).length).toBe(1)
})

test('a finish step given up while it moves main, which then lands, ends with the task done and its commits recorded, with no new try', async () => {
  S.me = 'me'
  const w = world()
  const { free, moving } = hangOnMove(w)
  await aboutToFinish(w)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => ended)
  expect(moving()).toBe(true)
  // given up: sent back to todo, the move still running
  let t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.attempts).toBe(1)
  free()
  await turns(w, () => find(w.files.has(BOARD) ? parseBoard(w.files.get(BOARD)!) : emptyBoard(), 'T-1')?.status === 'done')
  for (let i = 0; i < 500; i++) await Promise.resolve()
  t = find(await load(w.$), 'T-1')!
  expect(w.git.main).toBe(H1)
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(t.attempts).toBe(1)
  expect(t.runs!.at(-1)!.commits).toContain(H1)
  expect(t.runs!.at(-1)!.ended_by).toBe('finished')
  expect(t.runs!.at(-1)!.ended_note).toBe('merged')
  expect(leadQueue.filter(m => m.includes('T-1') && m.includes('done after all')).length).toBe(1)
})

test('an approve given up as stuck that lands after the task was dropped leaves it dropped and tells the lead once', async () => {
  const w = await inReview({ upToDate: false }, {}, ['npm test'], { timeline: [], runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'ready for review' }] })
  const { free, moving } = hangOnMove(w)
  let out: string | undefined
  void runTool(w.$, 'approve', { task: 'T-1' }).then(x => (out = String(x)))
  await turns(w, () => out !== undefined)
  expect(moving()).toBe(true)
  await runTool(w.$, 'drop', { task: 'T-1' })
  expect(find(await load(w.$), 'T-1')!.status).toBe('dropped')
  free()
  await turns(w, () => leadQueue.some(m => m.includes('T-1') && m.includes('moved on meanwhile')))
  for (let i = 0; i < 500; i++) await Promise.resolve()
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('dropped')
  expect(t.merged).toBeUndefined()
  expect(leadQueue.filter(m => m.includes('T-1') && m.includes('moved on meanwhile (it is now dropped)')).length).toBe(1)
  expect(leadQueue.filter(m => m.includes('T-1') && m.includes('done after all')).length).toBe(0)
})

test('a finish step given up as stuck that lands after a new try started leaves the task on its new try and tells the lead once', async () => {
  try {
    S.me = 'me'
    const w = world()
    const spawned: string[] = []
    const x = w.$
    x.agents.spawn = async e => (spawned.push(String(e.name)), { agentId: `ag${spawned.length + 1}` })
    x.plugin = { name: 'symcc', root: '/plugin' }
    x.fs.list = async () => []
    const { free, moving } = hangOnMove(w)
    await aboutToFinish(w)
    S.startupDone = true
    S.driving = true
    let ended = false
    void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
    await turns(w, () => ended && spawned.length === 1)
    for (let i = 0; i < 500; i++) await Promise.resolve()
    expect(moving()).toBe(true)
    let t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('doing')
    expect(t.attempts).toBe(2)
    free()
    await turns(w, () => leadQueue.some(m => m.includes('T-1') && m.includes('moved on meanwhile')))
    for (let i = 0; i < 500; i++) await Promise.resolve()
    t = find(await load(w.$), 'T-1')!
    expect(t.status).not.toBe('done')
    expect(t.merged).toBeUndefined()
    expect(t.attempts).toBe(2)
    const told = leadQueue.filter(m => m.includes('T-1') && m.includes('moved on meanwhile (it is now '))
    expect(told.length).toBe(1)
    expect(told[0]).toContain('on try 2')
    expect(leadQueue.filter(m => m.includes('T-1') && m.includes('done after all')).length).toBe(0)
  } finally {
    cleanUp()
  }
})

// ---------------- waiting in line to merge, and retests after main moved, don't count toward the limit (T-226) ----------------

/**
 * A fake clock for the merge time limit: timers of at least a minute fire once `pass` moves the time
 * past them (a cancelled one never fires); the short ones (the lead's) never fire. `live`: the limit timers still running.
 */
function limitClock(w: ReturnType<typeof world>) {
  let at = 0
  const timers: { due: number; ms: number; f: () => void; off: boolean }[] = []
  ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number, f: () => void) => {
    if (ms < 60_000) return { cancel() {} }
    const x = { due: at + ms, ms, f, off: false }
    timers.push(x)
    return { cancel: () => void (x.off = true) }
  }
  const pass = (ms: number) => {
    at += ms
    for (const x of timers) if (!x.off && x.due <= at) (x.off = true), x.f()
  }
  return { pass, timers, live: () => timers.filter(x => !x.off) }
}

/** Every test command takes `ms` on the clock. */
function slowTests(w: ReturnType<typeof world>, pass: (ms: number) => void, ms: number) {
  w.onRun(async cmd => void (cmd.startsWith('/bin/sh -c ') && pass(ms)))
}

/** Promise turns until T-1 waits in line for its merge turn (behind the others); its limit is not started meanwhile. */
const inLine = async (w: ReturnType<typeof world>, c: ReturnType<typeof limitClock>) => {
  await turns(w, () => lineTasks(w).includes('T-1'))
  expect(c.timers.length).toBe(0)
}

/** `n` earlier merges (other tasks finishing at the same time), in the merge line one after another, each holding its turn until let go. */
function earlierMerges(w: ReturnType<typeof world>, n: number) {
  const free: (() => void)[] = []
  const ran: number[] = []
  const all = Array.from({ length: n }, (_, i) => inMergeLine(w.$, `T-${90 + i}`, () => new Promise<void>(r => (ran.push(i), (free[i] = r)))))
  return { free, ran, all }
}

const MIN = 60_000

for (const [ahead, mins] of [[1, 8], [2, 6]] as const) {
  test(`${ahead + 1} tasks finishing together on one branch with a ${mins} min test command all merge: waiting in line is not counted`, async () => {
    S.me = 'me'
    const w = world()
    const c = limitClock(w)
    const { pass, timers } = c
    slowTests(w, pass, mins * MIN)
    await aboutToFinish(w)
    // the other tasks' merges are first in line; each takes as long as its tests
    const { free, ran, all } = earlierMerges(w, ahead)
    let ended = false
    void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
    await inLine(w, c)
    for (let i = 0; i < ahead; i++) {
      await turns(w, () => ran.length === i + 1)
      expect(ranTests(w)).toEqual([])
      pass(mins * MIN)
      free[i]!()
      await all[i]
    }
    await turns(w, () => ended)
    // its wait in line and its own tests: over the limit together, well under it on its own
    expect((ahead + 1) * mins * MIN).toBeGreaterThan(finishLimitMs(1))
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('done')
    expect(t.merged).toBe(H1)
    expect(w.git.main).toBe(H1)
    expect(ranTests(w).length).toBe(1)
    expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
    expect(timers.every(x => x.ms === finishLimitMs(1))).toBe(true)
  })
}

test('T-2122: the lead asks a task waiting in the merge line; the owner\'s board answer is saved at once, the task goes back to work and the lead is told', async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  const { free, ran, all } = earlierMerges(w, 1)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => lineTasks(w).includes('T-1') && ran.length === 1)
  expect(await runTool(w.$, 'ask', { task: 'T-1', question: 'Which name?' })).toContain('T-1 now waits for the owner')
  const asked = find(await load(w.$), 'T-1')!
  expect(asked.status).toBe('waiting')
  expect(asked.ask?.by).toBe('lead')
  leadQueue.length = 0
  // the owner answers on the board while the other task's merge still holds the line
  const out = await answerTask(w.$, 'T-1', 'call it Blue')
  expect(out).not.toMatch(/being (tested|merged)|try again|wait a moment/)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status === 'todo' || t.status === 'doing').toBe(true)
  expect(t.ask).toBeUndefined()
  expect(t.details).toContain('call it Blue')
  expect(t.timeline.some(h => h.text.includes('call it Blue') && (h as { from?: string }).from === 'board')).toBe(true)
  expect(leadQueue.some(x => x.includes('T-1') && x.includes('call it Blue'))).toBe(true)
  free[0]!()
  await all[0]
  await turns(w, () => ended)
  const after = find(await load(w.$), 'T-1')!
  expect(after.status === 'todo' || after.status === 'doing').toBe(true)
  expect(after.details).toContain('call it Blue')
  expect(after.merged).toBeUndefined()
})

test('T-733: a worker\'s try whose main is moved by hand once during its turn is tested again and merged on the same try, no new try', async () => {
  S.me = 'me'
  let moves = 0
  const w = world({
    answer: a => {
      if (a[0] === 'update-ref' && a[1] !== '-d' && moves++ === 0) {
        w.git.main = M2
        w.git.upToDate = false
      }
      return undefined
    },
  })
  await aboutToFinish(w)
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H2)
  expect(t.attempts).toBe(1)
  expect(t.test_tries ?? 0).toBe(0)
  expect(ranTests(w).length).toBe(2)
  expect(t.timeline.map(h => h.text)).toContain('try 1: main moved by hand; testing again')
})

test('a worker\'s try whose main is moved by hand every time during its turn fails as one normal try after two goes again (T-733 limit)', async () => {
  S.me = 'me'
  let moves = 0
  const w = world({
    // the owner commits to main just before ours tries to move it, every time
    answer: a => {
      if (a[0] === 'update-ref' && a[1] !== '-d') {
        moves++
        w.git.main = `d${moves}`.padEnd(40, '0')
        w.git.upToDate = false
      }
      return undefined
    },
  })
  const { pass } = limitClock(w)
  slowTests(w, pass, 10 * MIN)
  await aboutToFinish(w)
  await workerFinished(w.$, 'ag1', 'made the change')
  expect(moves).toBe(3)
  expect(ranTests(w).length).toBe(3)
  const t = find(await load(w.$), 'T-1')!
  // its one try failed (the test task allows one try)
  expect(t.status).toBe('failed')
  expect(t.merged).toBeUndefined()
  expect(t.timeline.filter(h => h.text === 'try 1: main moved by hand; testing again').length).toBe(2)
  expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
})

/** Records the notes task T-1 has on the board, each time `look` is called (after every command, and at each step of `turns`). */
function notesOf(w: ReturnType<typeof world>) {
  const seen: string[] = []
  const look = () => {
    const text = w.files.get(BOARD)
    // a done task keeps its note in its parts file (T-675)
    const x = text ? find(parseBoard(joinedText(text, rel => w.files.get(`${ROOT}/.symcc/${rel}`) ?? null)), 'T-1') : undefined
    const n = x ? shownNote(x) : undefined
    if (n !== undefined && seen.at(-1) !== n) seen.push(n)
  }
  w.onRun(async () => look())
  return { seen, look }
}

/** The one small set of notes a task shows between its hand-back and its merge: "in line (n)" and the steps' notes. */
const SMALL_SET = [inLineNote(2), STEP_NOTE.prep, STEP_NOTE.testing, STEP_NOTE.merging]

test('T-550: every note symcc sets between a hand-back and its merge is in the one small set: in line (n), prep, test, merge', async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  const { seen, look } = notesOf(w)
  // one merge in front of it, so it waits in line first
  const { free, ran, all } = earlierMerges(w, 1)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => (look(), ran.length === 1 && seen.includes(inLineNote(2))))
  free[0]!()
  await all[0]
  await turns(w, () => (look(), ended))
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  // the first note is the one the worker had before it handed back
  const before = seen.slice(1, -1)
  // T-612: the catch-up with main at the start of its turn is part of the test step, so it goes straight on to the tests
  expect(before).toEqual([STEP_NOTE.prep, inLineNote(2), STEP_NOTE.testing, STEP_NOTE.merging])
  expect(before.filter(n => !SMALL_SET.includes(n))).toEqual([])
  // the outcome note is not one of them
  expect(seen.at(-1)).toBe(t.note)
  expect(SMALL_SET).not.toContain(t.note)
})

/** Records the check steps task T-1 has on the board (with the queue's place), like notesOf. */
function stepsOf(w: ReturnType<typeof world>) {
  const seen: string[] = []
  const stages: string[] = []
  const look = () => {
    const text = w.files.get(BOARD)
    const t = text ? find(parseBoard(text), 'T-1') : undefined
    const c = t?.live?.checking
    const s = c ? (c.place ? `${c.step} ${c.place}` : c.step) : ''
    if (s && seen.at(-1) !== s) seen.push(s)
    const g = t && c && taskStage(t, Date.parse(c.at))
    const st = g ? stageText(g) : ''
    if (st && stages.at(-1) !== st) stages.push(st)
  }
  w.onRun(async () => look())
  return { seen, stages, look }
}

test('T-612: a task waiting in the merge queue has the check step "queue" with its place; the catch-up with main shows as "testing"; the steps only move on', async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  const { seen, stages, look } = stepsOf(w)
  const { free, ran, all } = earlierMerges(w, 1)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => (look(), ran.length === 1 && seen.includes('queue 2')))
  const waiting = find(await load(w.$), 'T-1')!
  expect(waiting.live?.checking).toEqual({ step: 'queue', place: 2, at: expect.any(String) })
  expect(shownNote(waiting)).toBe(inLineNote(2))
  const now = Date.parse(waiting.live!.checking!.at)
  expect(taskPhase(waiting, now)).toMatchObject({ stage: 'queue', place: 2 })
  // the queue goes stale like every other step: its copy gone, the task is back in its worker stage
  expect(taskPhase(waiting, now + FINISH_STALE_MS + 1).stage).toBe('worker')
  free[0]!()
  await all[0]
  await turns(w, () => (look(), ended))
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  // after the queue its turn starts straight at "testing" (the catch-up and the tests), then the merge: never back to prep
  expect(seen).toEqual(['prep', 'queue 2', 'testing', 'merging'])
  expect(stages.slice(stages.findIndex(s => s.includes('● queue')))).not.toContainEqual(expect.stringContaining('● prep'))
})

test('T-613: a task that asked for more time and then handed back is not in needs-you and offers no more-time choice in prep / queue / testing / merging', async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  await change(w.$, x => patchTask(x, 'T-1', { live: { time_ask: ISO }, note: 'over time; asked the owner' }, ISO))
  const asked = find(await load(w.$), 'T-1') as BoardTask
  expect(needsYou(asked, Date.now())).toBe(true)
  expect(taskAsks(asked, 45)?.overtime).toBe(true)
  const steps: string[] = []
  const bad: string[] = []
  const look = () => {
    const text = w.files.get(BOARD)
    const t = text ? (find(parseBoard(text), 'T-1') as BoardTask | undefined) : undefined
    const c = t?.live?.checking
    if (!t || !c) return
    if (steps.at(-1) !== c.step) steps.push(c.step)
    const at = Date.parse(c.at)
    if (t.live?.time_ask || needsYou(t, at) || taskAsks(t, 45) || taskPhase(t, at).waitsFor === 'time') bad.push(c.step)
  }
  w.onRun(async () => look())
  const { free, ran, all } = earlierMerges(w, 1)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => (look(), ran.length === 1 && steps.includes('queue')))
  free[0]!()
  await all[0]
  await turns(w, () => (look(), ended))
  expect(steps).toEqual(['prep', 'queue', 'testing', 'merging'])
  expect(bad).toEqual([])
  const t = find(await load(w.$), 'T-1') as BoardTask
  expect(t.status).toBe('done')
  expect(t.live?.time_ask).toBeUndefined()
})

test('T-550: an approve shows the same small set of notes as a worker\'s hand-back, then its outcome', async () => {
  const w = await inReview({ upToDate: false })
  const { seen, look } = notesOf(w)
  let out: string | undefined
  void runTool(w.$, 'approve', { task: 'T-1' }).then(x => (out = String(x)))
  await turns(w, () => (look(), out !== undefined))
  expect(out).toBe(`T-1 approved and merged: merged into main (${H2.slice(0, 8)}); approved by the owner; tests passed`)
  // the first note is the review note it had
  const before = seen.slice(1, -1)
  expect(before).toContain(STEP_NOTE.prep)
  expect(before).toContain(STEP_NOTE.testing)
  expect(before.filter(n => !SMALL_SET.includes(n))).toEqual([])
})

test('a step really stuck in its own merge turn is still given up after the limit, and the next one in line then goes on', async () => {
  S.me = 'me'
  const w = world()
  const c = limitClock(w)
  const { pass, live } = c
  // its test command hangs
  let hung = false
  w.onRun(async cmd => {
    if (!cmd.startsWith('/bin/sh -c ')) return
    hung = true
    await new Promise<void>(() => {})
  })
  await aboutToFinish(w)
  // one merge in front of it, 12 min long
  const { free, ran, all } = earlierMerges(w, 1)
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  // waiting in line: no limit running
  await inLine(w, c)
  expect(ran.length).toBe(1)
  // the next merge into main is in line after it
  let next = false
  const after = inMergeLine(w.$, 'T-89', async () => void (next = true))
  pass(12 * MIN)
  free[0]!()
  await all[0]
  await turns(w, () => hung)
  expect(live().length).toBe(1)
  // stuck in its own turn: still there just before the limit, given up at it
  pass(finishLimitMs(1) - 1)
  for (let i = 0; i < 500; i++) await Promise.resolve()
  expect(ended).toBe(false)
  expect(next).toBe(false)
  pass(1)
  await turns(w, () => ended)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(leadQueue.filter(x => x.includes('T-1') && x.includes('ran over 15 minutes')).length).toBe(1)
  await after
  expect(next).toBe(true)
  expect(w.git.main).toBe(M1)
})

test('an approve waiting in line behind two slow merges, then main moved by hand under it, fails its one go: the wait does not count and the tests run once', async () => {
  let raced = false
  const w = await inReview({ upToDate: false })
  // main moves just before the approve's first move
  w.git.answer = a => {
    if (a[0] === 'update-ref' && !raced) {
      raced = true
      w.git.main = M2
    }
    return undefined
  }
  const c = limitClock(w)
  const { pass } = c
  slowTests(w, pass, 10 * MIN)
  const { free, ran, all } = earlierMerges(w, 2)
  let out: string | undefined
  void runTool(w.$, 'approve', { task: 'T-1' }).then(x => (out = String(x)))
  await inLine(w, c)
  for (let i = 0; i < 2; i++) {
    await turns(w, () => ran.length === i + 1)
    pass(6 * MIN)
    free[i]!()
    await all[i]
  }
  await turns(w, () => out !== undefined)
  // 12 min in line, then one go of 10 min: main moved by hand, so that go fails (no catch-up and no second go)
  expect(raced).toBe(true)
  expect(ranTests(w).length).toBe(1)
  expect(out).toBe('T-1 was not merged and stays in review: main moved during the merge (someone committed to it by hand), so nothing was merged. Fix that, then approve it again.')
  expect(find(await load(w.$), 'T-1')!.status).toBe('review')
  expect(w.git.main).toBe(M2)
  expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
})

// ---------------- investigations: the hand-back is the result ----------------

/** T-1, an investigation, is "doing" with worker ag1 in `mode`, which then hands back `answer`. */
async function investigationAnswers(mode: 'auto' | 'review', answer: string, extra: Partial<BoardTask> = {}, rec: Rec = {}) {
  const w = world()
  const [b0] = boardWith(mode, ['npm test'], { kind: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  // set after the try started: a new try (attempts changing) clears the time fields
  const b = Object.keys(extra).length ? patchTask(b0, 'T-1', extra, ISO) : b0
  await saveBoard(w.$, recorded(b, rec))
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', answer)
  return { w, t: find(await load(w.$), 'T-1')! }
}

for (const mode of ['auto', 'review'] as const)
  test(`an investigation's hand-back goes to review with its answer, and nothing is committed, tested or merged (mode ${mode})`, async () => {
    const { w, t } = await investigationAnswers(mode, 'The cache is never cleared: src/cache.ts has no expiry.\nI checked by reading it.')
    expect(t.status).toBe('review')
    expect(t.note).toBe('answered; waiting for you to read it')
    expect(t.answer).toBe('The cache is never cleared: src/cache.ts has no expiry.\nI checked by reading it.')
    expect(t.timeline.at(-1)?.text).toMatch(/worker → review  · handed back; prep passed; answered$/)
    // the full hand-back is the report, as for any task
    expect(w.files.get(REPORT1)).toContain('The cache is never cleared')
    expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
    expect(w.git.dirty).toBe(true)
    expect(ranTests(w)).toEqual([])
    expect(movedMain(w)).toBe(false)
    // its folder stays until the task ends
    expect(w.calls).not.toContain(`root: git worktree remove --force ${WT}`)
    expect(leadQueue.join('\n')).toContain('T-1 "Do it" is answered and waits for the owner to read it')
    // T-1173: reports are muted, so the board update carries the answer
    expect(leadQueue.join('\n')).toContain('The cache is never cleared: src/cache.ts has no expiry.')
  })

for (const mode of ['auto', 'review'] as const)
  test(`an errand's hand-back ends it done on its own with its report kept, nothing tested, checked or merged (mode ${mode})`, async () => {
    const w = world()
    const [b] = boardWith(mode, ['npm test'], { kind: 'errand', timeline: hist('created by the lead') } as Partial<BoardTask>)
    await saveBoard(w.$, b)
    w.put(`${WT}/.git`, 'gitdir: x')
    workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
    // the worker that just handed back is still listed as running: its folder goes anyway
    w.$.agents.list = async () => [{ id: 'ag1', kind: 'worker', status: 'running', description: 'T-1' }] as never
    await workerFinished(w.$, 'ag1', 'Moved 3 files to ~/Archive.')
    const t = find(await load(w.$), 'T-1')!
    expect(t.status).toBe('done')
    expect(t.note).toBe('done')
    expect(t.timeline.at(-1)?.text).toContain('done (nothing merged)')
    expect(t.answer).toBe('Moved 3 files to ~/Archive.')
    expect(w.files.get(REPORT1)).toContain('Moved 3 files')
    expect(ranTests(w)).toEqual([])
    expect(movedMain(w)).toBe(false)
    expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
    expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
    // T-1307: the lead is not told "is done"; it is told to read the report
    const told = leadQueue.join('\n')
    expect(told).toContain('T-1 "Do it" (errand) ended; nothing was merged.')
    expect(told).not.toContain('is done')
    expect(told).toContain('Read it: if it says the job was done')
  })

test('T-1307: the errand worker prompt asks for a first line Done: or Not done:, an investigation prompt does not', () => {
  const [b] = boardWith('auto', ['npm test'], { kind: 'errand' } as Partial<BoardTask>)
  const p = WORKER_PROMPT(b.tasks[0]!, b, WT)
  expect(p).toContain('`Done:`')
  expect(p).toContain('`Not done:`')
  const [i] = boardWith('auto', ['npm test'], { kind: 'investigation' } as Partial<BoardTask>)
  expect(WORKER_PROMPT(i.tasks[0]!, i, WT)).not.toContain('`Not done:`')
})

// T-1299: the hand-back follows the workflow's end trait, not the kind name. The fake workflows are in the registry for one test only.
/** T-1 of kind `kind` with saved workflow `workflow` is "doing" with worker ag1, which hands back `answer`. */
async function fakeFlowAnswers(kind: string, workflow: string, answer: string) {
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { kind, workflow, timeline: hist('created by the lead'), runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', answer)
  return { w, t: find(await load(w.$), 'T-1')! }
}

test("T-1299: a hand-back of an owner-reads workflow waits in review and merges nothing, whatever its kind name", async () => {
  await withWorkflow('fake-reader', READER, async () => {
    const { w, t } = await fakeFlowAnswers('chore', 'fake-reader', 'The answer.')
    expect(t.status).toBe('review')
    expect(t.note).toBe('answered; waiting for you to read it')
    expect(ranTests(w)).toEqual([])
    expect(movedMain(w)).toBe(false)
    expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
  })
})

test("T-1299: a hand-back of an end-done workflow ends it done on its own, whatever its kind name", async () => {
  await withWorkflow('fake-finisher', FINISHER, async () => {
    const { w, t } = await fakeFlowAnswers('chore', 'fake-finisher', 'Moved 3 files.')
    expect(t.status).toBe('done')
    expect(t.note).toBe('done')
    expect(ranTests(w)).toEqual([])
    expect(movedMain(w)).toBe(false)
    expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
  })
})

test("T-1299: a hand-back of a merge workflow goes on to tests and the merge, even under the kind name investigation", async () => {
  await withWorkflow('fake-shipper', SHIPPER, async () => {
    const { w, t } = await fakeFlowAnswers('investigation', 'fake-shipper', 'Changed src/a.ts.')
    expect(t.status).toBe('done')
    expect(t.note).toContain('merged into main')
    expect(movedMain(w)).toBe(true)
    expect(ranTests(w).length).toBeGreaterThan(0)
  })
})

test("a long investigation answer is cut on the task; the report keeps it all", async () => {
  const long = 'x'.repeat(ANSWER_MAX_CHARS + 500)
  const { w, t } = await investigationAnswers('auto', long)
  expect(t.answer!.length).toBe(ANSWER_MAX_CHARS)
  expect(t.answer!.endsWith('…')).toBe(true)
  expect(w.files.get(REPORT1)).toContain(long)
})

for (const mode of ['auto', 'review'] as const)
  test(`an investigation told to wrap up (time ran out) goes to review with its answer so far, not failed (mode ${mode})`, async () => {
    const { w, t } = await investigationAnswers(mode, 'So far: the cache is never cleared.', { live: { wrap_up: new Date().toISOString(), time_ask: new Date().toISOString() }  })
    expect(t.status).toBe('review')
    expect(t.note).toBe('answered (time ran out); waiting for you to read it')
    expect(t.answer).toBe('So far: the cache is never cleared.')
    expect(t.live?.wrap_up).toBeUndefined()
    expect(t.live?.time_ask).toBeUndefined()
    expect(t.timeline.at(-1)?.text).toMatch(/worker → review  · handed back; prep passed; answered/)
    expect(w.files.get(REPORT1)).toContain('So far: the cache is never cleared.')
    expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
    expect(ranTests(w)).toEqual([])
    expect(movedMain(w)).toBe(false)
    expect(leadQueue.join('\n')).toContain('is answered (its time of')
  })

test('an investigation hand-back that restates the question ("Question: ... / Answer: ...") goes to review as answered', async () => {
  const body = 'Question: Which cache is never cleared?\nAnswer: the one in src/cache.ts; it has no expiry.'
  const { t } = await investigationAnswers('auto', body)
  expect(t.status).toBe('review')
  expect(t.note).toBe('answered; waiting for you to read it')
  expect(t.answer).toBe(body)
  expect(t.ask).toBeUndefined()
})

test('an investigation answer that starts with "NEED FILES:" or "QUESTION:" goes to review as answered', async () => {
  for (const body of ['NEED FILES: path/a — example', 'QUESTION: Which cache do you mean?\nThat is all.']) {
    const { t } = await investigationAnswers('auto', body)
    expect(t.status).toBe('review')
    expect(t.answer).toBe(body)
    expect(t.ask?.files).toBeUndefined()
  }
})

test('an investigation never waits for files', async () => {
  const { t } = await investigationAnswers('auto', 'The answer.', {}, { requested: ['path/a'] })
  expect(t.status).toBe('review')
})

test('an investigation worker that asks the owner (ask_owner) still waits for the owner', async () => {
  const { t } = await investigationAnswers('auto', 'I need to know.', {}, { question: { question: 'Which cache do you mean?' } })
  expect(t.status).toBe('waiting')
  expect(t.ask?.text).toBe('Which cache do you mean?')
  expect(t.answer).toBeUndefined()
})

test('Done (approve) on an answered investigation ends it done with nothing merged, and removes its folder and branch', async () => {
  const { w } = await investigationAnswers('auto', 'The answer.')
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe('T-1 done: the answer was read; nothing was merged')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.note).toBe('answered')
  expect(t.merged).toBeUndefined()
  expect(t.timeline.at(-1)?.text).toBe('try 1  review → done  · done (nothing merged)')
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
  expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
  expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
  expect(w.calls).toContain('root: git branch -D symcc/T-1')
  // no new task
  expect((await load(w.$)).tasks.length).toBe(1)
})

test('T-1844: Analyze by leader (approve with analyze) ends it like Done, nothing merged, and sends the lead exactly one board update naming its reports, oldest first', async () => {
  const w = world()
  const runs = [
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-1.md' },
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-2.md' },
  ]
  const [b0] = boardWith('auto', ['npm test'], { kind: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'review', attempts: 2, runs, answer: 'The answer.' }, ISO))
  w.put(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'first')
  w.put(`${ROOT}/.symcc/reports/T-1-try-2.md`, 'second')
  leadQueue.splice(0)
  const out = await runTool(w.$, 'approve', { task: 'T-1', analyze: true })
  expect(out).toBe('T-1 done: the answer was read; nothing was merged. The lead was asked to analyze its answer')
  const b = await load(w.$)
  const t = find(b, 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBeUndefined()
  expect(b.tasks.length).toBe(1)
  expect(movedMain(w)).toBe(false)
  expect(ranTests(w)).toEqual([])
  expect(leadQueue).toEqual(["The owner asked you to analyze T-1's answer (Do it). Its reports: .symcc/reports/T-1-try-1.md, .symcc/reports/T-1-try-2.md. Decide what follows."])
  // keep_note and analyze together, or analyze on a change task, are refused
  const w2 = world()
  const [c] = boardWith('review', [], { status: 'review' })
  await saveBoard(w2.$, c)
  await expect(runTool(w2.$, 'approve', { task: 'T-1', analyze: true })).rejects.toThrow(/analyze is only for an answered investigation/)
  await expect(runTool(w2.$, 'approve', { task: 'T-1', analyze: true, keep_note: true })).rejects.toThrow(/pick one/)
  expect(find(await load(w2.$), 'T-1')!.status).toBe('review')
})

test('T-1844: /symcc-task T-1 analyze is Analyze by leader: done, and one board update for the lead', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.', { runs: startRun([], ISO) })
  leadQueue.splice(0)
  const out = await runCommand(w.$, 'symcc-task', 'T-1 analyze')
  expect(out?.text).toContain('The lead was asked to analyze its answer')
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(leadQueue.filter(l => l.startsWith('The owner asked you to analyze T-1'))).toEqual(["The owner asked you to analyze T-1's answer (Do it). Its report: .symcc/reports/T-1-try-1.md. Decide what follows."])
})

test('Keep as a note (approve with keep_note) ends it like Done and adds a docs task that writes docs/research/<topic>.md from the full answer', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.\nI read src/cache.ts.', { runs: startRun([], ISO) })
  const out = await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  expect(out).toContain('T-1 done: the answer was read; nothing was merged. Added T-2')
  const b = await load(w.$)
  const t = find(b, 'T-1')!
  expect(t.status).toBe('done')
  expect(t.note).toBe('answered; kept as a note by T-2')
  expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
  expect(movedMain(w)).toBe(false)
  const n = find(b, 'T-2')!
  expect(n.status).toBe('todo')
  expect(n.role).toBe('docs')
  expect(kindOf(n)).toBe('change')
  expect(n.files).toEqual(['docs/research/do-it.md', 'docs/research/index.md'])
  expect(n.origin).toMatchObject({ by: 'owner', task: 'T-1', how: 'follow-up' })
  expect(n.details).toContain('Write docs/research/do-it.md')
  expect(n.details).toContain('add one line for the note to docs/research/index.md')
  expect(n.details).toContain('The cache is never cleared.\nI read src/cache.ts.')
  expect(n.details).toContain('.symcc/reports/T-1-try-1.md')
  expect(n.after).toEqual([])
})

test('T-1388: a second Keep as a note waits for the open note task, since both edit docs/research/index.md', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.', { runs: startRun([], ISO) })
  let b = await load(w.$)
  ;[b] = addTask(b, { origin: { why: 'a test' }, title: 'Why slow', kind: 'investigation' }, ISO)
  await saveBoard(w.$, patchTask(b, 'T-2', { status: 'review', attempts: 1, answer: 'It is slow because of b.' }, ISO))
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  expect(find(await load(w.$), 'T-3')!.after).toEqual([])
  await runTool(w.$, 'approve', { task: 'T-2', keep_note: true })
  b = await load(w.$)
  const n4 = find(b, 'T-4')!
  expect(n4.files).toContain('docs/research/index.md')
  expect(n4.after).toEqual(['T-3'])
  expect(ready(b).map(t => t.id)).not.toContain('T-4')
  expect(ready(b).map(t => t.id)).toContain('T-3')
  expect(ready(patchTask(b, 'T-3', { status: 'done' }, ISO)).map(t => t.id)).toContain('T-4')
})

test('T-1392: Keep as a note does not wait for a backlog task that lists docs/research/index.md, but still waits for an open todo one', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.', { runs: startRun([], ISO) })
  let b = await load(w.$)
  ;[b] = addTask(b, { origin: { why: 'a test' }, title: 'Later index edit', files: ['docs/research/index.md'], backlog: true }, ISO)
  await saveBoard(w.$, b)
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  b = await load(w.$)
  const n3 = find(b, 'T-3')!
  expect(n3.files).toContain('docs/research/index.md')
  expect(n3.after).toEqual([])
  expect(ready(b).map(t => t.id)).toContain('T-3')
  ;[b] = addTask(b, { origin: { why: 'a test' }, title: 'Why slow', kind: 'investigation' }, ISO)
  await saveBoard(w.$, patchTask(b, 'T-4', { status: 'review', attempts: 1, answer: 'It is slow because of b.' }, ISO))
  await runTool(w.$, 'approve', { task: 'T-4', keep_note: true })
  expect(find(await load(w.$), 'T-5')!.after).toEqual(['T-3'])
})

test('T-584: /symcc-task T-1 note is Keep as a note: the task ends done and the docs task is added, as approve with keep_note', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.', { runs: startRun([], ISO) })
  const out = await runCommand(w.$, 'symcc-task', 'T-1 note')
  expect(out?.text).toContain('T-1 done: the answer was read; nothing was merged. Added T-2')
  const b = await load(w.$)
  expect(find(b, 'T-1')!.note).toBe('answered; kept as a note by T-2')
  expect(find(b, 'T-2')!.files).toEqual(['docs/research/do-it.md', 'docs/research/index.md'])
  // a change task is no answered investigation: the tool's refusal comes back, nothing changes
  expect((await runCommand(w.$, 'symcc-task', 'T-2 note'))?.text).toMatch(/^error: /)
  expect(find(await load(w.$), 'T-2')!.status).toBe('todo')
})

test('Ask more (reject) on an answered investigation sends it back to todo with the follow-up and the earlier answer in its details', async () => {
  const { w } = await investigationAnswers('auto', 'The cache is never cleared.', { runs: startRun([], ISO) })
  const out = await runTool(w.$, 'reject', { task: 'T-1', reason: 'And how big does it get?' })
  expect(out).toContain('T-1 asked more: back to "todo"')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.note).toBe('asked more: And how big does it get?')
  expect(t.answer).toBeUndefined()
  expect(t.details).toContain('Follow-up question (owner, ')
  expect(t.details).toContain('And how big does it get?')
  expect(t.details).toContain('The earlier answer (try 1)')
  expect(t.details).toContain('The cache is never cleared.')
  expect(t.details).toContain('.symcc/reports/T-1-try-1.md')
  expect(t.timeline.at(-1)?.text).toBe('try 1  review → to do  · you asked more: And how big does it get?')
  expect(movedMain(w)).toBe(false)
  await expect(runTool(w.$, 'reject', { task: 'T-1', reason: 'again' })).rejects.toThrow(/not ready for review/)
})

test('Ask more needs a follow-up question; keep_note is refused on a change task', async () => {
  const { w } = await investigationAnswers('auto', 'The answer.')
  await expect(runTool(w.$, 'reject', { task: 'T-1', reason: '  ' })).rejects.toThrow(/follow-up question/)
  expect(find(await load(w.$), 'T-1')!.status).toBe('review')
  const w2 = world()
  const [b] = boardWith('review', [], { status: 'review' })
  await saveBoard(w2.$, b)
  await expect(runTool(w2.$, 'approve', { task: 'T-1', keep_note: true })).rejects.toThrow(/keep_note is only for an answered investigation/)
  expect(find(await load(w2.$), 'T-1')!.status).toBe('review')
})

test('Ask more without a saved report points to the answer kept on the task; a long answer that does not fit points to the report', () => {
  const [b0] = boardWith('auto', [], { kind: 'investigation', status: 'review', answer: 'short answer' } as Partial<BoardTask>)
  const b1 = askMoreTask(b0, 'T-1', 'more please', '', undefined, ISO)
  expect(find(b1, 'T-1')!.details).toContain('The earlier answer (try 1):\nshort answer')
  const [b2] = boardWith('auto', [], { kind: 'investigation', status: 'review', details: 'd'.repeat(7000) } as Partial<BoardTask>)
  const b3 = askMoreTask(b2, 'T-1', 'more please', 'x'.repeat(3000), '.symcc/reports/T-1-try-1.md', ISO)
  expect(find(b3, 'T-1')!.details.endsWith('The earlier answer (try 1) is in .symcc/reports/T-1-try-1.md.')).toBe(true)
})

test('Ask more on long details keeps the new question and the report path, and stays within 8000 characters', () => {
  const [b0] = boardWith('auto', [], { kind: 'investigation', status: 'review', details: 'd'.repeat(7950) } as Partial<BoardTask>)
  const d = find(askMoreTask(b0, 'T-1', 'how big?', 'x'.repeat(500), '.symcc/reports/T-1-try-1.md', ISO), 'T-1')!.details
  expect(d.length).toBeLessThanOrEqual(8000)
  expect(d).toContain('): how big?\nThe earlier answer (try 1)')
  expect(d.endsWith('The earlier answer (try 1) is in .symcc/reports/T-1-try-1.md.')).toBe(true)
})

test('two Ask mores in a row after a long answer keep the second question and the try-2 report; the first answer becomes its report path', () => {
  const [b0] = boardWith('auto', [], { kind: 'investigation', status: 'review' } as Partial<BoardTask>)
  const b1 = askMoreTask(b0, 'T-1', 'first?', 'y'.repeat(7800), '.symcc/reports/T-1-try-1.md', ISO)
  expect(find(b1, 'T-1')!.details).toContain('y'.repeat(7800))
  const b2 = patchTask(b1, 'T-1', { status: 'review', attempts: 2 }, ISO)
  const d = find(askMoreTask(b2, 'T-1', 'second?', 'z'.repeat(3000), '.symcc/reports/T-1-try-2.md', ISO), 'T-1')!.details
  expect(d.length).toBeLessThanOrEqual(8000)
  expect(d).toContain('): first?\nThe earlier answer (try 1) is in .symcc/reports/T-1-try-1.md.')
  expect(d).toContain('): second?\nThe earlier answer (try 2)')
  expect(d).toContain('.symcc/reports/T-1-try-2.md')
  expect(d).not.toContain('yyy')
})

test('Keep as a note after two tries lists both reports, oldest first, and asks to combine them into the complete answer', async () => {
  const w = world()
  const runs = [
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-1.md' },
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-2.md' },
  ]
  const [b0] = boardWith('auto', [], { kind: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'review', attempts: 2, runs, answer: 'changes only' }, ISO))
  w.put(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'The full first draft.')
  w.put(`${ROOT}/.symcc/reports/T-1-try-2.md`, 'Change point 2. Everything else is the same as try 1.')
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  const d = find(await load(w.$), 'T-2')!.details
  expect(d).toContain('oldest first: .symcc/reports/T-1-try-1.md, .symcc/reports/T-1-try-2.md.')
  expect(d).toContain('combine them: write the final, complete answer, applying each later try\'s changes to the earlier answers')
  expect(d).toContain('The latest answer (try 2):\nChange point 2. Everything else is the same as try 1.')
  // one try: one report, as before
  const one = keepNoteTask(find(await load(w.$), 'T-1')!, 'a', ['.symcc/reports/T-1-try-1.md'])
  expect(one.details).toContain('The full answer is in .symcc/reports/T-1-try-1.md.')
  expect(one.details).not.toContain('combine')
})

test('a keep-note task after two tries reads both answers inside its own folder, and its commit holds only the note (T-284)', async () => {
  const w = world({ changed: ['docs/research/do-it.md'], current: 'main' })
  const runs = [
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-1.md' },
    { ...startRun([], ISO)[0]!, report: '.symcc/reports/T-1-try-2.md' },
  ]
  const [b0] = boardWith('auto', [], { kind: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'review', attempts: 2, runs, answer: 'changes only' }, ISO))
  w.put(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'The full first draft.')
  w.put(`${ROOT}/.symcc/reports/T-1-try-2.md`, 'Change point 2. Everything else is the same as try 1.')
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  const n = find(await load(w.$), 'T-2')!
  expect(n.details).toContain('copied into your own folder at the same path when you start (git-ignored, never committed): read them there, not in the main project folder.')
  // the docs worker starts: both reports are copied into its folder, at the paths its details name
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  let prompt = ''
  const x = w.$
  x.agents.spawn = async e => ((prompt = e.prompt), { agentId: 'ag9' })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  await withStarts(w.$, startWorker(w.$, 'T-2'))
  const wt = `${ROOT}/.symcc/worktrees/T-2`
  expect(find(await load(w.$), 'T-2')!.status).toBe('doing')
  expect(prompt).toContain(wt)
  expect(prompt).toContain('.symcc/reports/T-1-try-1.md, .symcc/reports/T-1-try-2.md')
  expect(w.files.get(`${wt}/.symcc/reports/T-1-try-1.md`)).toBe('The full first draft.')
  expect(w.files.get(`${wt}/.symcc/reports/T-1-try-2.md`)).toBe('Change point 2. Everything else is the same as try 1.')
  // the copies are git-ignored in the folder, so git add -A leaves them out: the commit has only the note
  expect(w.files.get(`${wt}/.symcc/.gitignore`)).toBe('*\n')
  workers.clear()
  const [b2, t2] = [await load(w.$), find(await load(w.$), 'T-2')! as SymccTask]
  const r = await checkAndMerge(w.$, t2, wt, b2)
  expect(r.ok).toBe(true)
  expect(w.calls).toContain(`${wt}: git add -A -- .`)
  expect(t2.files).toEqual(['docs/research/do-it.md', 'docs/research/index.md'])
})

test('T-1534: Keep as a note hides secret-looking text in the answer and in its copied report, and says the note is public; another task gets the report as it is', async () => {
  // made-up values, built here so this file holds no whole token
  const gh = `ghp_${'madeUp0'.repeat(5)}`
  const ant = `sk-ant-${'fakeKey1'.repeat(4)}`
  const sha = '0123456789abcdef0123456789abcdef01234567'
  const { w } = await investigationAnswers('auto', `Set GITHUB_TOKEN=${gh} and ANTHROPIC_API_KEY=${ant}, then run it (see ${sha}).`, { runs: startRun([], ISO) })
  const report = w.files.get(REPORT1)!
  expect(report).toContain(gh)
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  let b = await load(w.$)
  const n = find(b, 'T-2')!
  expect(isKeepNoteTask(n)).toBe(true)
  expect(n.details).toContain('This note is public (docs/ is published): leave out keys, tokens, passwords, and the names, paths or code of private tools or repositories outside this project.')
  // hidden as commit messages hide them: the tokens go, a commit id stays (T-1584: a NAME_API_KEY= value is hidden up to the next space, its comma too)
  expect(n.details).toContain(`Set GITHUB_TOKEN=[hidden] and ANTHROPIC_API_KEY=[hidden] then run it (see ${sha}).`)
  expect(n.details).not.toContain(gh)
  expect(n.details).not.toContain(ant)
  // the answer kept on the task (no report) is hidden too
  expect(keepNoteTask({ ...find(b, 'T-1')!, answer: `GITHUB_TOKEN=${gh}` }, '').details).toContain('GITHUB_TOKEN=[hidden]')
  // another task that names the same report: a lead's follow-up of T-1, not a keep-note task
  ;[b] = addTask(b, { origin: { by: 'lead', task: 'T-1', how: 'follow-up', why: 'build on the answer' }, title: 'Follow it', details: 'Read .symcc/reports/T-1-try-1.md.', files: ['src/'] }, ISO)
  const other = find(b, 'T-3')!
  expect(isKeepNoteTask(other)).toBe(false)
  w.$.fs.list = async () => []
  const noteDir = `${ROOT}/.symcc/worktrees/T-2`
  const otherDir = `${ROOT}/.symcc/worktrees/T-3`
  expect(await copyReports(w.$, n, noteDir)).toEqual(['.symcc/reports/T-1-try-1.md'])
  expect(await copyReports(w.$, other, otherDir)).toEqual(['.symcc/reports/T-1-try-1.md'])
  const kept = w.files.get(`${noteDir}/.symcc/reports/T-1-try-1.md`)!
  expect(kept).toContain(`Set GITHUB_TOKEN=[hidden] and ANTHROPIC_API_KEY=[hidden] then run it (see ${sha}).`)
  expect(kept).not.toContain(gh)
  expect(kept).not.toContain(ant)
  expect(w.files.get(`${otherDir}/.symcc/reports/T-1-try-1.md`)).toBe(report)
  // the report in the main project stays as it was
  expect(w.files.get(REPORT1)).toBe(report)
})

test('T-1850: an org-mem note keeps a headline and its long details in a file of its own; a worker whose files fit its topic gets the headline with "→ details" and the file in its folder, another task not; remove deletes the file', async () => {
  const w = world({ current: 'main' })
  let [b] = addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'View work', files: ['src/hosts/vscode/view.ts'] }, ISO)
  ;[b] = addTask(b, { origin: { why: 'a test' }, title: 'Engine work', files: ['src/engine/core/'] }, ISO)
  await saveBoard(w.$, b)
  const head = 'Rebuild the webview before running its spec.'
  const long = 'The spec reads editor/webview/webview.js. '.repeat(60).trim()
  const file = `${ROOT}/${orgMemDetailsFile('.symcc', head)}`
  // add: the headline goes in org-mem.md, the details whole in .symcc/org-mem/<id>.md
  expect(await runTool(w.$, 'orgmem', { action: 'add', notes: [{ text: head, topic: 'ui · surfaces', details: long }, { text: 'Run one test file with test-files.sh.', topic: 'tests' }] })).toContain(`(details in ${orgMemDetailsFile('.symcc', head)})`)
  expect(w.files.get(`${ROOT}/.symcc/org-mem.md`)).toContain(`[ui · surfaces] ${head}\n`)
  expect(w.files.get(file)).toBe(`${long}\n`)
  // the topic's file patterns
  expect(await runTool(w.$, 'orgmem', { action: 'topic', topic: 'ui · surfaces', when: ['src/hosts/vscode/'] })).toContain('now reaches only tasks whose files match src/hosts/vscode/')
  expect(await runTool(w.$, 'orgmem', { action: 'list' })).toContain('ui · surfaces 1 (files: src/hosts/vscode/)')
  expect(await runTool(w.$, 'orgmem', { action: 'list' })).toContain(`${head} (details: ${long.length} characters)`)
  // the worker on src/hosts/vscode/view.ts: the headline with its path, and the file in its folder
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const prompts: string[] = []
  w.$.agents.spawn = async e => (prompts.push(e.prompt), { agentId: `ag${prompts.length}` })
  w.$.plugin = { name: 'symcc', root: '/plugin' }
  w.$.fs.list = async () => []
  await withStarts(w.$, startWorker(w.$, 'T-1'))
  const wt1 = `${ROOT}/.symcc/worktrees/T-1`
  expect(prompts[0]).toContain(`${head} → details: ${orgMemDetailsFile('.symcc', head)}`)
  expect(prompts[0]).toContain('Details of these notes are in .symcc/org-mem/ in your folder; open one when its headline matters for your task.')
  expect(prompts[0]).toContain('Run one test file with test-files.sh.')
  expect(w.files.get(`${wt1}/${orgMemDetailsFile('.symcc', head)}`)).toBe(`${long}\n`)
  expect(w.files.get(`${wt1}/.symcc/.gitignore`)).toBe('*\n')
  // the worker on src/engine/core/: not that note (its topic's files don't match), the note of a topic with no files yes
  await withStarts(w.$, startWorker(w.$, 'T-2'))
  expect(prompts[1]).not.toContain(head)
  expect(prompts[1]).not.toContain('Details of these notes')
  expect(prompts[1]).toContain('Run one test file with test-files.sh.')
  expect(w.files.has(`${ROOT}/.symcc/worktrees/T-2/${orgMemDetailsFile('.symcc', head)}`)).toBe(false)
  // a scout (no task files) gets every note
  const scout = await orgMemText(w.$, undefined)
  expect(scout).toContain(`${head} → details: ${orgMemDetailsFile('.symcc', head)}`)
  expect(scout).toContain('Run one test file with test-files.sh.')
  // replace keeps the details under the new headline (the file moves); remove deletes it
  const head2 = 'Rebuild the webview first, then run its spec.'
  expect(await runTool(w.$, 'orgmem', { action: 'replace', which: '1', by: head2 })).toContain(`(details in ${orgMemDetailsFile('.symcc', head2)})`)
  expect(w.files.has(file)).toBe(false)
  expect(w.files.get(`${ROOT}/${orgMemDetailsFile('.symcc', head2)}`)).toBe(`${long}\n`)
  expect(await runTool(w.$, 'orgmem', { action: 'remove', which: '1' })).toContain('Removed note 1')
  expect(w.files.has(`${ROOT}/${orgMemDetailsFile('.symcc', head2)}`)).toBe(false)
  // the next call still works
  expect(await runTool(w.$, 'orgmem', { action: 'list' })).toContain('#1 ')
})

test('T-927: namedReports takes "<id>-try-*.md" and "T-920\'s answer" as that task\'s latest report', () => {
  expect(namedReports('Read .symcc/reports/T-920-try-*.md first.', '.symcc')).toEqual(['.symcc/reports/T-920-try-*.md'])
  expect(namedReports('Read T-920-try-*.md first.', '.symcc')).toEqual(['.symcc/reports/T-920-try-*.md'])
  expect(namedReports("Build on T-920's answer, and the answer of T-919.", '.symcc')).toEqual(['.symcc/reports/T-920-try-*.md', '.symcc/reports/T-919-try-*.md'])
  expect(namedReports('Also .symcc/reports/T-3-try-2.md.', '.symcc')).toEqual(['.symcc/reports/T-3-try-2.md'])
  expect(latestReportOf('T-920', ['T-920-try-2.md', 'T-9200-try-5.md', 'T-920-try-10.md', 'T-920-try-3.md', 'notes.md'])).toBe('T-920-try-10.md')
  expect(latestReportOf('T-920', ['T-921-try-1.md'])).toBe(null)
})

test("T-927, T-1844: a follow-up's worker folder gets the parent investigation's reports (every try, oldest first) and its prompt names them; \"T-n-try-*.md\" and \"T-n's answer\" in details copy the latest report", async () => {
  const w = world({ current: 'main' })
  const [b0] = boardWith('auto', [], { kind: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  let b = patchTask(b0, 'T-1', { status: 'done', attempts: 2 }, ISO)
  b = addTask(b, { origin: { by: 'lead', task: 'T-1', how: 'follow-up', why: 'build on the answer' }, title: 'Follow it', files: ['src/'] }, ISO)[0]
  b = addTask(b, { origin: { why: 'a test' }, title: 'Uses answers', details: "Read T-1-try-*.md and T-9's answer.", files: ['src/'] }, ISO)[0]
  await saveBoard(w.$, b)
  w.put(`${ROOT}/.symcc/reports/T-1-try-1.md`, 'old answer')
  w.put(`${ROOT}/.symcc/reports/T-1-try-2.md`, 'latest answer')
  w.put(`${ROOT}/.symcc/reports/T-9-try-1.md`, 'nine')
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const prompts: string[] = []
  const x = w.$
  x.agents.spawn = async e => (prompts.push(e.prompt), { agentId: `ag${prompts.length}` })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async (p: string) =>
    p === `${ROOT}/.symcc/reports`
      ? [...w.files.keys()].filter(f => f.startsWith(`${p}/`) && !f.slice(p.length + 1).includes('/')).map(f => ({ name: f.slice(p.length + 1), kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false }))
      : []
  await withStarts(w.$, startWorker(w.$, 'T-2'))
  const wt2 = `${ROOT}/.symcc/worktrees/T-2`
  // T-1844: the parent is an investigation with two tries (Ask more): both reports, oldest first, and read them all
  expect(w.files.get(`${wt2}/.symcc/reports/T-1-try-2.md`)).toBe('latest answer')
  expect(w.files.get(`${wt2}/.symcc/reports/T-1-try-1.md`)).toBe('old answer')
  expect(w.files.get(`${wt2}/.symcc/.gitignore`)).toBe('*\n')
  expect(prompts[0]).toContain('Earlier answers for this task: .symcc/reports/T-1-try-1.md, .symcc/reports/T-1-try-2.md. They are copied into your own folder at that path (git-ignored, never committed): read them all, in that order (oldest first')
  workers.clear()
  await withStarts(w.$, startWorker(w.$, 'T-3'))
  const wt3 = `${ROOT}/.symcc/worktrees/T-3`
  expect(w.files.get(`${wt3}/.symcc/reports/T-1-try-2.md`)).toBe('latest answer')
  expect(w.files.get(`${wt3}/.symcc/reports/T-9-try-1.md`)).toBe('nine')
  expect(prompts[1]).toContain('Earlier answers for this task: .symcc/reports/T-1-try-2.md, .symcc/reports/T-9-try-1.md.')
  workers.clear()
})

test('T-927: the lead guide says workers cannot read the board or .symcc/, and how to hand them an answer', () => {
  const g = leadGuide()
  expect(g).toContain("Workers can't read the board or .symcc/")
  expect(g).toContain('give its task from_task')
  expect(g).toContain('paste the key facts into the details')
})

test('T-470: on a host with no start queue (features.startQueue off) a worker starts at once: no queue, no wake-up line for the lead, no "starting at the next turn" note', async () => {
  const w = world({ current: 'main' })
  const [b0] = boardWith('auto')
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', attempts: 0 }, ISO))
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const notes: (string | undefined)[] = []
  const x = w.$
  x.features = { ...x.features, startQueue: false }
  x.agents.spawn = async () => (notes.push(find(await load(w.$), 'T-1')!.note), { agentId: 'ag1' })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  // no drain (withStarts) here: startWorker itself starts the worker
  await startWorker(w.$, 'T-1')
  expect(notes.length).toBe(1)
  expect(queuedStarts()).toBe(0)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('doing')
  expect(workerIdOf(t)).toBe('ag1')
  expect(t.note).toBe('worker on it')
  expect(notes[0]).not.toBe(QUEUED_NOTE)
  expect(leadQueue).toEqual([])
  expect(w.toasts).toEqual([])
  workers.clear()
})

/** T-723: T-1 (`extra` on it) is started by startWorker on a fresh fake world; its agent is ag1. */
async function startedT1(extra: Partial<BoardTask> = {}) {
  const w = world({ current: 'main' })
  const [b0] = boardWith('auto')
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', attempts: 0, runs: [], ...extra }, ISO))
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const x = w.$
  x.features = { ...x.features, startQueue: false }
  x.agents.spawn = async () => ({ agentId: 'ag1' })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  await startWorker(w.$, 'T-1')
  return { w, t: find(await load(w.$), 'T-1')! }
}

const stageTexts = (t: BoardTask) => t.timeline.filter(h => h.kind === 'stage').map(h => h.text)

test('T-723: a claimed try writes "try N: worker started" with its role as a stage line', async () => {
  const { t } = await startedT1({ role: 'tester', attempts: 1, runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed' }] })
  expect(t.attempts).toBe(2)
  expect(stageTexts(t)).toEqual(['try 2  to do → worker  · role tester'])
  workers.clear()
  const { t: t1 } = await startedT1()
  expect(stageTexts(t1)).toEqual(['try 1  to do → worker  · role general'])
  workers.clear()
})

test('T-723: a merge-it-in try says it merges main in first', async () => {
  const { t } = await startedT1({ merge_main: true })
  expect(stageTexts(t)).toEqual(['try 1  to do → worker  · role general  · merges main in first'])
  workers.clear()
})

/** T-745: T-1's retry starts in its old folder; its branch and main are each 3 commits apart; `clash`: merging main in conflicts. */
async function retryStarted(clash: boolean, runs: BoardTask['runs'] = [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed' }]) {
  let prompt = ''
  // T-764: the catch-up merge's message, and (once set) the message `git log -1` shows for the merge commit
  // `upToDate`: the branch already holds main (an earlier claim of this try merged it in), its tip the merge commit H2
  const seen = { message: '', logged: '', upToDate: false }
  const w = world({
    current: 'main',
    answer: args => {
      if (args[0] === 'rev-list' && args[1] === '--count') return ok(seen.upToDate ? '0\n' : '3\n')
      if (seen.upToDate && args[0] === 'log' && args.at(-1) === 'HEAD' && args.includes('--format=%H %P%n%B')) return ok(`${H2} ${H1} ${M1}\n${seen.message}`)
      if (args.includes('merge') && args.includes('--no-edit')) {
        if (clash) return { exitCode: 1, stdout: 'CONFLICT (content): Merge conflict in src/a.ts', stderr: '' }
        seen.message = args[args.indexOf('-m') + 1]!
        return undefined // the fake's own merge: HEAD moves to H2
      }
      if (seen.logged && args.includes('log') && args.at(-1) === H2) return ok(seen.logged)
      if (seen.logged && args.includes('rev-parse') && args.at(-1) === `refs/heads/${S.N.branch('T-1')}`) return ok(`${H2}\n`)
      return undefined
    },
  })
  const [b0] = boardWith('auto')
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', attempts: 1, runs }, ISO))
  w.put(`${WT}/.git`, 'gitdir: x')
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const x = w.$
  x.features = { ...x.features, startQueue: false }
  x.agents.spawn = async (o: { prompt: string }) => ((prompt = o.prompt), { agentId: 'ag1' })
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  await startWorker(w.$, 'T-1')
  workers.clear()
  return { w, prompt, seen, t: find(await load(w.$), 'T-1')! }
}

test('T-764: the catch-up merge commit is saved on the new try with its try number, so a try with no commit of its own shows no owner edits', async () => {
  // the earlier try committed H1; the catch-up merge makes H2 before try 2 starts
  const { w, seen, t } = await retryStarted(false, [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed', commits: [H1] }])
  expect(t.attempts).toBe(2)
  expect(t.runs!.length).toBe(2)
  expect(t.runs!.at(-1)!.commits).toEqual([H2])
  expect(isTaskCommit(seen.message, 'T-1', S.N.name, 2)).toBe(true)
  expect(isTaskCommit(seen.message, 'T-1', S.N.name, 1)).toBe(false)
  // try 2 makes no commit: the files main brought in are not the owner's edits, and the diff doesn't say so
  w.git.head = H2
  expect(await ownerEdits(w.$, t, WT)).toEqual([])
  expect(await changesText(w.$, 'main', t)).not.toContain(YOUR_EDITS)
  // and the merge is this try's work: once on main, alreadyMerged sees it
  seen.logged = seen.message
  w.git.tip = H2 // the branch tip, H2, is on main
  expect(await alreadyMerged(w.$, t)).toBe(H2)
})

test('T-764: a claim undone before its worker started keeps the catch-up merge commit: the re-claim saves it on the same try', async () => {
  const { w, seen, t } = await retryStarted(false, [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed', commits: [H1] }])
  expect(t.runs!.at(-1)!.commits).toEqual([H2])
  // the queued start is taken back (a reload, a hand-over): the claim and the run that saved H2 are undone
  const back = unclaimed(t, ISO)
  expect(back.attempts).toBe(1)
  expect(back.runs!.length).toBe(1)
  await saveBoard(w.$, { ...(await load(w.$)), tasks: (await load(w.$)).tasks.map(x => (x.id === 'T-1' ? back : x)) })
  // the branch already holds main, so nothing is merged again; its tip is try 2's merge commit
  seen.upToDate = true
  const calls = w.calls.length
  await startWorker(w.$, 'T-1')
  workers.clear()
  expect(w.calls.slice(calls).some(c => c.includes('merge --no-edit'))).toBe(false)
  const again = find(await load(w.$), 'T-1')!
  expect(again.attempts).toBe(2)
  expect(again.runs!.map(r => r.commits)).toEqual([[H1], [H2]])
  w.git.head = H2
  expect(await ownerEdits(w.$, again, WT)).toEqual([])
})

test('T-764: an up-to-date branch whose tip is an older try\'s merge commit saves nothing on the new try', async () => {
  const { w, seen } = await retryStarted(false, [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed', commits: [H1] }])
  // try 2 ends with no commit of its own; try 3 starts on a branch whose tip is still try 2's merge commit
  await saveBoard(w.$, patchTask(await load(w.$), 'T-1', { status: 'todo', note: '', runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed', commits: [H1] }, { started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed', commits: [H2] }] }, ISO))
  seen.upToDate = true
  await startWorker(w.$, 'T-1')
  workers.clear()
  const t = find(await load(w.$), 'T-1')!
  expect(t.attempts).toBe(3)
  expect(t.runs!.at(-1)!.commits ?? []).toEqual([])
})

test('T-764: after a restart that goes on, the catch-up merge commit carries the same try number and lands on that try', async () => {
  const { seen, t } = await retryStarted(false, [{ started: ISO, ended: ISO, ended_by: 'restarted', ended_note: 'after Claude Code was reopened', commits: [H1] }])
  expect(t.attempts).toBe(1)
  expect(t.runs!.length).toBe(1)
  expect(t.runs![0]!.commits).toEqual([H1, H2])
  expect(isTaskCommit(seen.message, 'T-1', S.N.name, 1)).toBe(true)
})

test('T-745: a retry with commits of its own starts with main merged in, and its timeline says so', async () => {
  const { w, prompt, t } = await retryStarted(false)
  expect(w.calls.some(c => c.includes('merge --no-edit') && c.includes('refs/heads/main'))).toBe(true)
  expect(w.calls.some(c => c.includes('merge --abort'))).toBe(false)
  expect(stageTexts(t)).toEqual(['try 2  to do → worker  · role general  · brought up to date with main (3 commits)'])
  expect(t.merge_main).toBeFalsy()
  expect(prompt).not.toContain('merge them in first')
})

test('T-745: a retry whose merge of main clashes is aborted and the worker is told to merge it in first', async () => {
  const { w, prompt, t } = await retryStarted(true)
  expect(w.calls.some(c => c.includes('merge --abort'))).toBe(true)
  expect(prompt).toContain("main has 3 new commits you don't have yet; merge them in first")
  expect(t.merge_main).toBe(true)
  expect(stageTexts(t)).toEqual(['try 2  to do → worker  · role general  · merges main in first'])
})

test('T-723: a fresh try restarted with a note says it keeps its try number', async () => {
  const { w, t } = await startedT1({ attempts: 1, runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'checker found problems' }] })
  expect(t.attempts).toBe(2)
  // T-1239: a note is sent to a running worker; with no way to send, it restarts on the same try
  w.$.agents.send = async () => Promise.reject(new Error('no send'))
  const said = await runTool(w.$, 'change', { task: 'T-1', add_details: 'also check the README' })
  expect(String(said)).toMatch(/same try number/)
  workers.clear()
  const back = find(await load(w.$), 'T-1')!
  if (back.status !== 'doing') await startWorker(w.$, 'T-1')
  const again = find(await load(w.$), 'T-1')!
  expect(again.attempts).toBe(2)
  expect(stageTexts(again)).toEqual(['try 2  to do → worker  · role general', 'try 2  worker → to do', 'try 2  to do → worker  · role general'])
  workers.clear()
})

test('T-723: the hand-back writes "try N: worker handed back" before any check stage line', async () => {
  const { w } = await startedT1()
  w.put(`${WT}/.git`, 'gitdir: x')
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  const texts = stageTexts(t)
  expect(texts[0]).toBe('try 1  to do → worker  · role general')
  expect(texts[1]).toBe('try 1  worker → tests  · handed back; prep passed')
  workers.clear()
})

// ---------------- T-743: a restart symcc did itself goes on with the same try ----------------

const REOPEN = 'restarted after Claude Code was reopened'
const STOP = '2026-11-13T00:10:00.000Z'

/** T-743: T-1 back in todo after a reopen stopped its try 1 worker ag9 at STOP (it started at ISO and used 1000 input tokens). */
function reopenedT1(): BoardTask {
  const [b0] = boardWith('auto', [], { live: { session: 'me' }, agent: 'ag9', branch: 'symcc/T-1', timeline: [], runs: [{ started: ISO, agents: [{ id: 'ag9', kind: 'worker' as const, started: ISO, tokens: { input: 1000 } }] }] })
  return backToTodo(b0.tasks[0]!, REOPEN, STOP)
}
const restartFields = (t: BoardTask): Partial<BoardTask> => ({ attempts: t.attempts, runs: t.runs, timeline: t.timeline, note: t.note, branch: t.branch })
/** T-743: a board with `back` (reopenedT1) claimed again for the same try, as queueWorker claims it: "doing", no agent named yet. */
function claimedSameTry(back: BoardTask): Board {
  const [b0] = boardWith('auto')
  const b = patchTask(b0, 'T-1', { ...restartFields(back), status: 'doing', live: { session: 'me', phase: 'claimed' }, note: QUEUED_NOTE, runs: goOnRun(back.runs, STOP)! }, STOP)
  return b
}

test('T-743: a worker restarted after a reopen keeps the same try: no new try number, no new run, no retry; its agent is on that try with the old one', async () => {
  const { t } = await startedT1(restartFields(reopenedT1()))
  expect(t.status).toBe('doing')
  expect(t.attempts).toBe(1)
  expect(t.test_tries ?? 0).toBe(0)
  expect(t.runs!.length).toBe(1)
  const r = t.runs![0]!
  expect(r.started).toBe(ISO)
  expect(r.ended).toBeUndefined()
  expect(r.ended_by).toBeUndefined()
  expect(workerIdOf(t)).toBe('ag1')
  expect(r.agents!.map(a => [a.id, a.ended_by])).toEqual([['ag9', 'restarted'], ['ag1', undefined]])
  expect(r.restarts!.map(({ started: _s, ...e }) => e)).toEqual([{ at: STOP, why: 'after Claude Code was reopened' }])
  // when the new worker's part started: its time limit counts from there, not from ISO
  expect(Date.parse(r.restarts![0]!.started ?? '')).toBeGreaterThan(Date.parse(ISO))
  expect(stageTexts(t)).toEqual(['try 1  to do → worker  · role general', 'try 1  worker restarted after Claude Code was reopened'])
  // the old worker is not this try's worker any more (its hand-back is ignored), but it is still refused as a known agent
  expect(notThisTry(t, 'ag9')).toBe(true)
  expect(notThisTry(t, 'ag1')).toBe(false)
  expect(onTask(t, 'ag9')).toBe(true)
  workers.clear()
})

test('T-743: the restarted round merges: its time spans the restart, its tokens add up, and the stats count it right first try with no failed try', async () => {
  const { w } = await startedT1(restartFields(reopenedT1()))
  w.put(`${WT}/.git`, 'gitdir: x')
  await workerFinished(w.$, 'ag1', 'made the change', { reason: 'answer' }, { input: 500 })
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.attempts).toBe(1)
  expect(t.runs!.length).toBe(1)
  const r = t.runs![0]!
  expect(tryTokens(r)?.input).toBe(1500)
  // from its first start (ISO) to its end, not only the last worker's part
  expect(r.started).toBe(ISO)
  // T-863: without the stretch between the stop and the restart (nobody worked then)
  expect(runMs(r)).toBe(Date.parse(r.ended!) - Date.parse(ISO) - (Date.parse(r.restarts![0]!.started!) - Date.parse(STOP)))
  expect(runMs(r)).toBeGreaterThanOrEqual(Date.parse(STOP) - Date.parse(ISO))
  expect(t.timeline.map(h => h.text)).toContain(`try 1: ${REOPEN}`)
  const d = statsData({ tasks: [t], nowMs: Date.now() })
  expect(d.first).toBe(1)
  expect(d.doneWithData).toBe(1)
  expect(d.failedTotal).toBe(0)
  expect(d.failedTries).toEqual([])
  workers.clear()
})

test('T-743: after a reopen only one worker works on the try: the old worker is not taken back for the try while its new worker is starting', async () => {
  S.me = 'me'
  const w = world()
  const back = reopenedT1()
  // claimed for the same try (goOnRun), its new worker still starting: the task names no agent yet
  const claimed = claimedSameTry(back)
  await saveBoard(w.$, claimed)
  workers.clear()
  w.$.agents.list = async () => [{ id: 'ag9', kind: 'worker', status: 'running', name: 'symcc-T-1' }]
  expect(await stopOrphans(w.$, null)).toEqual(['ag9'])
  expect(workers.has('ag9')).toBe(false)
  expect(workerIdOf(find(await load(w.$), 'T-1'))).toBeUndefined()
  // a task whose try still names that worker (it kept running over the reopen) keeps it: no second worker starts
  const [b1] = boardWith('auto', [], { live: { session: 'me' }, agent: 'ag7', runs: [runBy('ag7', ISO)] })
  await saveBoard(w.$, b1)
  w.$.agents.list = async () => [{ id: 'ag7', kind: 'worker', status: 'running', name: 'symcc-T-1' }]
  expect(await stopOrphans(w.$, null)).toEqual([])
  expect(workers.get('ag7')?.task).toBe('T-1')
  workers.clear()
  // the rule itself: a worker a restart stopped, or one of an earlier try, is a former worker; the current one is not
  const t = find(claimed, 'T-1')!
  expect(formerWorker(t, 'ag9')).toBe(true)
  expect(formerWorker({ ...t, runs: [{ ...t.runs![0]!, agents: [...t.runs![0]!.agents!, { id: 'ag1', kind: 'worker' as const, started: STOP }] }] }, 'ag1')).toBe(false)
  expect(formerWorker({ ...t, runs: [runBy('ag8', ISO, { ended: STOP }), { started: STOP }] }, 'ag8')).toBe(true)
})

test('T-743/T-873: a try that went on after a reopen with 18 active hours (a closed-app gap left out) is asked for more time, then told to wrap up', async () => {
  S.me = 'me'
  const w = world()
  const sent = sentTo(w)
  const first = new Date(Date.now() - 20 * 3600_000).toISOString()
  const stop = new Date(Date.now() - 2 * 3600_000).toISOString()
  const fresh = new Date(Date.now() - 60_000).toISOString()
  const [b0] = boardWith('auto', [], { live: { session: 'me' }, agent: 'ag9', branch: 'symcc/T-1', timeline: [], runs: [runBy('ag9', first)] })
  const back = backToTodo(b0.tasks[0]!, REOPEN, stop)
  const runs = withAgentStart(goOnRun(back.runs, fresh)!, 'worker', 'ag10', fresh)!
  const [b1] = boardWith('auto', [], { live: { session: 'me' }, branch: 'symcc/T-1', timeline: [], attempts: 1, runs })
  await saveBoard(w.$, b1)
  workers.clear()
  w.$.agents.list = async () => [{ id: 'ag10', kind: 'worker', status: 'running', name: 'symcc-T-1' }]
  expect(await stopOrphans(w.$, null)).toEqual([])
  const since = workers.get('ag10')!.since
  expect(Math.abs(since - Date.parse(fresh))).toBeLessThan(1000)
  // the try's own start stays its first start
  expect(find(await load(w.$), 'T-1')!.runs![0]!.started).toBe(first)
  // a late hand-back taken as this worker's counts the same way
  workers.clear()
  expect(await lateHandBack(w.$, 'ag10')).toBe(true)
  expect(Math.abs(workers.get('ag10')!.since - Date.parse(fresh))).toBeLessThan(1000)
  // T-873: the limit counts the try's active time: 18 h before the stop, the 2 h the app was closed
  // left out, 1 min since the restart. Far past the 45 min limit, so the check (it only runs while
  // driving) asks the owner first; the worker is not told anything yet.
  S.driving = true
  try {
    await check(w.$)
    const asked = find(await load(w.$), 'T-1')!
    expect(asked.status).toBe('doing')
    expect(asked.live?.time_ask).toBeDefined()
    expect(asked.live?.wrap_up).toBeUndefined()
    expect(leadQueue.filter(x => x.includes('T-1 has run 45 min. Give it more time?')).length).toBe(1)
    expect(sent).toEqual([])
    // with no answer and past the hard cap, the next check tells the worker to wrap up
    await check(w.$)
    expect(find(await load(w.$), 'T-1')!.live?.wrap_up).toBeDefined()
    expect(sent).toEqual([{ to: 'ag10', text: WRAP_UP_TEXT }])
  } finally {
    S.driving = false
    workers.clear()
  }
})

test('T-873: the owner\'s "+30 min" still counts after Claude Code is reopened and the same try goes on: not asked again at 51 active minutes', async () => {
  // ran 50 min, asked, the owner gave 30 more (limit 75)
  const r = await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
    await runTool(w.$, 'change', { task: 'T-1', answer: '+30 min' })
  })
  expect((r.t as BoardTask).live?.extra_minutes).toBe(30)
  // Claude Code closed: the reopen drops the task's live record; the same try goes on with a new worker
  const back = backToTodo(r.t as BoardTask, REOPEN, STOP)
  expect(back.live).toBeUndefined()
  const { w, t } = await startedT1(restartFields(back))
  expect(t.attempts).toBe(1)
  expect(t.live?.extra_minutes).toBe(30)
  // 50 min before the overnight gap, 1 min after: under 75, so nobody is asked
  sentTo(w)
  w.$.agents.list = async () => (workers.has('ag1') ? [{ id: 'ag1', kind: 'worker', status: 'running', description: 'T-1' }] : [])
  await goneOnFor(w, 50, 1)
  await check(w.$)
  const after = find(await load(w.$), 'T-1') as BoardTask
  expect(after.live?.extra_minutes).toBe(30)
  expect(after.live?.time_ask).toBeUndefined()
  // past 75 active minutes it is asked again
  await goneOnFor(w, 50, 26)
  await check(w.$)
  expect((find(await load(w.$), 'T-1') as BoardTask).live?.time_ask).toBeDefined()
  S.driving = false
  workers.clear()
})

/** T-885: T-1 back in todo with `back`'s try (reopenedT1-like), started again as startedT1 does, with what is sent to agents recorded. */
async function startedAgainT1(back: BoardTask) {
  const w = world({ current: 'main' })
  const [b0] = boardWith('auto')
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', ...restartFields(back) }, ISO))
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  const sent = sentTo(w)
  const x = w.$
  x.features = { ...x.features, startQueue: false }
  x.agents.spawn = async () => ({ agentId: 'ag1' })
  x.agents.list = async () => (workers.has('ag1') ? [{ id: 'ag1', kind: 'worker', status: 'running', description: 'T-1' }] : [])
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  await startWorker(w.$, 'T-1')
  return { w, sent, t: find(await load(w.$), 'T-1')! as BoardTask }
}

test('T-885: "Stop it", then Claude Code is reopened and the same try goes on: it stays stopped, and its hand-back fails the task with nothing merged', async () => {
  const r = await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
    await runTool(w.$, 'change', { task: 'T-1', answer: 'Stop it' })
  })
  expect((r.t as BoardTask).live?.wrap_up).toBeDefined()
  // closed within the grace: the reopen drops the live record (wrap_up with it)
  const back = backToTodo(r.t as BoardTask, REOPEN, STOP)
  expect(back.live).toBeUndefined()
  leadQueue.length = 0
  const { w, sent, t } = await startedAgainT1(back)
  try {
    expect(t.attempts).toBe(1)
    expect(t.live?.wrap_up).toBeDefined()
    expect(t.live?.time_ask).toBeUndefined()
    // the new worker is told its time is up too
    expect(sent).toEqual([{ to: 'ag1', text: WRAP_UP_TEXT }])
    // within its grace the check neither stops it nor asks "more time?" again
    await check(w.$)
    expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
    const main = w.git.main
    await workerFinished(w.$, 'ag1', 'Did half of it. Left: the tests.')
    const end = find(await load(w.$), 'T-1')!
    expect(end.status).toBe('failed')
    expect(end.timeline.some(h => h.kind === 'out-of-time' && h.try === 1 && h.text.includes('out of time; its work so far is kept'))).toBe(true)
    expect(end.timeline.some(h => h.kind === 'merged')).toBe(false)
    expect(w.git.main).toBe(main)
  } finally {
    S.driving = false
    workers.clear()
  }
})

test('T-885: an unanswered "more time?" survives a reopen: the same try keeps the question and is not asked again', async () => {
  const r = await overTime(async w => {
    await runFor(w, 50)
    await check(w.$)
  })
  expect((r.t as BoardTask).live?.time_ask).toBeDefined()
  // The reopen takes the time from the "asked" timeline entry. askOvertime stamps live.time_ask and
  // that entry with two now() calls, which can be 1 ms apart, so compare with the entry.
  const asked = (r.t as BoardTask).timeline.find(h => h.text.includes('asked you for more time'))?.at
  expect(asked).toBeDefined()
  const back = backToTodo(r.t as BoardTask, REOPEN, STOP)
  leadQueue.length = 0
  const { w, t } = await startedAgainT1(back)
  try {
    expect(t.live?.time_ask).toBe(asked)
    expect(t.live?.wrap_up).toBeUndefined()
    await goneOnFor(w, 50, 1)
    await check(w.$)
    expect(leadQueue.some(x => x.includes('Give it more time?'))).toBe(false)
    expect(find(await load(w.$), 'T-1')!.timeline.filter(h => h.text.includes('asked you for more time')).length).toBe(1)
  } finally {
    S.driving = false
    workers.clear()
  }
})

test('T-885: after a "+30 min" answer the question is not brought back by a reopen', () => {
  const timeline = [
    { at: ISO, kind: 'out-of-time' as const, text: 'try 1  over its time limit; asked you for more time', try: 1, time: 'asked' as const },
    { at: ISO, kind: 'step' as const, text: 'try 1  you gave it more time', try: 1, more: 30 },
  ]
  expect(ownerTimeState(timeline, 1, STOP)).toEqual({})
  expect(ownerTimeState(timeline.slice(0, 1), 1, STOP)).toEqual({ time_ask: ISO })
  expect(ownerTimeState(timeline.slice(0, 1), 2, STOP)).toEqual({})
})

test('T-1270: sameTryTime keeps the added minutes and an open "more time?" question of the same try', () => {
  const asked = { at: ISO, kind: 'out-of-time' as const, text: 'try 1  over its time limit; asked you for more time', try: 1, time: 'asked' as const }
  const gave = { at: ISO, kind: 'step' as const, text: 'try 1  you gave it more time', try: 1, more: 30 }
  expect(sameTryTime([], 1, STOP)).toEqual({})
  expect(sameTryTime([asked], 1, STOP)).toEqual({ time_ask: ISO })
  expect(sameTryTime([asked, gave], 1, STOP)).toEqual({ extra_minutes: 30 })
  expect(sameTryTime([asked, gave, { ...asked, text: 'try 1  over its time limit; asked you for more time' }], 1, STOP)).toEqual({ extra_minutes: 30, time_ask: ISO })
  expect(sameTryTime([asked, gave], 2, STOP)).toEqual({})
})

test('T-873: a new try does not take the minutes the owner gave an earlier try', async () => {
  const timeline = [{ at: ISO, kind: 'step', text: 'try 1  you gave it more time', try: 1, more: 30 }]
  const { t } = await startedT1({ attempts: 1, timeline, runs: [{ started: ISO, ended: ISO, ended_by: 'finished', ended_note: 'tests failed' }] })
  expect(t.attempts).toBe(2)
  expect(t.live?.extra_minutes).toBeUndefined()
  S.driving = false
  workers.clear()
})

test('T-743: a claim that went on with the same try but never started is undone back to the ended try, with no try number taken off', () => {
  const back = reopenedT1()
  const claimed = find(claimedSameTry(back), 'T-1')!
  const un = unclaimed(claimed, STOP)
  expect(un.status).toBe('todo')
  expect(un.attempts).toBe(1)
  expect(un.runs).toEqual(back.runs)
})

test('T-743: a real send-back (failing tests, the checker, a change) still starts a new try; a restart symcc did itself does not', async () => {
  expect(selfRestart({ started: ISO, ended: STOP, ended_by: 'restarted', ended_note: 'after Claude Code was reopened' })).toBe(true)
  expect(selfRestart({ started: ISO, ended: STOP, ended_by: 'restarted', ended_note: 'the old worker has ended' })).toBe(true)
  expect(selfRestart({ started: ISO, ended: STOP, ended_by: 'restarted', ended_note: 'the task was changed (details)' })).toBe(false)
  expect(selfRestart({ started: ISO, ended: STOP, ended_by: 'finished', ended_note: 'tests failed' })).toBe(false)
  expect(selfRestart({ started: ISO, ended: STOP, ended_by: 'finished', ended_note: 'checker found problems' })).toBe(false)
  expect(goOnRun([{ started: ISO, ended: STOP, ended_by: 'finished', ended_note: 'tests failed' }], STOP)).toBe(null)
  // failing tests: back to todo with one auto retry used, and the next worker starts try 2 in a run of its own
  S.me = 'me'
  const w = world({}, { 'npm test': { exitCode: 1, stdout: 'FAIL a.test', stderr: '' } })
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, agent: 'ag1', branch: 'symcc/T-1', timeline: [], runs: [runBy('ag1', ISO)] })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  const failed = find(await load(w.$), 'T-1')!
  expect(failed.status).toBe('todo')
  expect(failed.test_tries).toBe(1)
  workers.clear()
  const { t } = await startedT1({ attempts: failed.attempts, runs: failed.runs, test_tries: failed.test_tries, timeline: failed.timeline })
  expect(t.attempts).toBe(2)
  expect(t.runs!.length).toBe(2)
  expect(t.test_tries).toBe(1)
  expect(stageTexts(t).at(-1)).toBe('try 2  to do → worker  · role general')
  workers.clear()
})

test('T-743: a change right after a reopen never takes off the try that went on: its round and the stopped worker stay on the board', () => {
  const t0 = Date.now() - 40_000
  const at = (ms: number) => new Date(t0 + ms).toISOString()
  const go = goOnRun(withEnd(endRun([usedRun(runBy('ag9', at(0)), { input: 100 })], at(30_000)), 'restarted', 'after Claude Code was reopened'), at(30_000))!
  expect(freshTry({ status: 'doing', runs: go }, t0 + 35_000)).toBe(false)
  const go2 = goOnRun(withEnd(endRun([{ started: at(-90_000), ended: at(-60_000), ended_by: 'finished', ended_note: 'tests failed' }, runBy('ag9', at(0))], at(30_000)), 'restarted', 'after Claude Code was reopened'), at(30_000))!
  expect(freshTry({ status: 'doing', runs: [...go2.slice(0, -1), withAgentStart([go2.at(-1)!], 'worker', 'ag10', at(31_000))![0]!] }, t0 + 35_000)).toBe(false)
  // even if one were taken off, the stopped worker's id moves to the try before it, so its late hand-back is still refused
  expect(onTask({ runs: withoutOpenRun(go2) }, 'ag9')).toBe(true)
  // a fresh try with no restart still joins (T-678)
  expect(freshTry({ status: 'doing', runs: [{ started: at(-90_000), ended: at(-60_000) }, { started: at(30_000) }] }, t0 + 35_000)).toBe(true)
})

test('T-743: endRun adds a going-on try\'s new tokens to the ones it had; a try already ended only gets missing ones filled in', () => {
  const going = endRun([usedRun({ started: ISO }, { input: 10 }, 1)], STOP, { tokens: { input: 5, output: 2 }, cost: 0.5 })[0]!
  expect([going.ended, tryTokens(going), tryCost(going)]).toEqual([STOP, { input: 15, output: 2 }, 1.5])
  expect(tryTokens(endRun([usedRun({ started: ISO, ended: STOP }, { input: 10 })], STOP, { tokens: { input: 5 } })[0])).toEqual({ input: 10 })
  expect(tryTokens(endRun([{ started: ISO }], STOP, { tokens: { input: 5 } })[0])).toEqual({ input: 5 })
})

test('T-600: a worker started by startWorker gets the lines of .symcc/org-mem.md in its prompt; no file: no guide heading', async () => {
  for (const guide of ['- T-5 2026-11-20: run one test file with sh scripts/test-files.sh\n', null]) {
    const w = world({ current: 'main' })
    const [b0] = boardWith('auto')
    await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', attempts: 0 }, ISO))
    if (guide) w.put(`${ROOT}/.symcc/org-mem.md`, guide)
    // T-2051: the lead's rules are only the lead's; a worker never gets them
    w.put(`${ROOT}/.symcc/lead.md`, '## How to work\n- LEAD-RULES-LINE: short answers.\n')
    S.me = 'me'
    S.startupDone = true
    S.driving = true
    workers.clear()
    let prompt = ''
    const x = w.$
    x.features = { ...x.features, startQueue: false }
    x.agents.spawn = async e => ((prompt = e.prompt), { agentId: 'ag1' })
    x.plugin = { name: 'symcc', root: '/plugin' }
    x.fs.list = async () => []
    await startWorker(w.$, 'T-1')
    expect(prompt).toContain('Task T-1')
    expect(prompt).not.toContain('LEAD-RULES-LINE')
    expect(prompt).not.toContain('### Your rules (from')
    if (guide) {
      expect(prompt).toContain('Organizational memory (org-mem): notes earlier agents left about this project')
      expect(prompt).toContain('- T-5 2026-11-20: run one test file with sh scripts/test-files.sh')
    } else expect(prompt).not.toContain('notes earlier agents')
    workers.clear()
  }
})

test('the investigation worker prompt after Ask more asks for the complete answer, not only what changed', () => {
  const [b0] = boardWith('auto', [], { kind: 'investigation', status: 'review' } as Partial<BoardTask>)
  expect(WORKER_PROMPT(b0.tasks[0]!, b0, WT)).not.toContain('complete answer')
  const b1 = askMoreTask(b0, 'T-1', 'and point 2?', 'first draft', undefined, ISO)
  const p = WORKER_PROMPT(find(b1, 'T-1')!, b1, WT)
  expect(p).toContain('hand back your complete answer, the whole updated text')
  expect(p).toContain('not only what changed')
})

test('Keep as a note never overwrites an existing research note: it picks <topic>-2.md', async () => {
  const { w } = await investigationAnswers('auto', 'Esc closes the panel.', { title: 'Esc in panels' })
  w.put(`${ROOT}/docs/research/esc-in-panels.md`, '# old note')
  ;(w.$ as unknown as { fs: Record<string, unknown> }).fs.list = async (dir: string) =>
    [...w.files.keys()].filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(p => ({ name: p.slice(dir.length + 1), kind: 'file' }))
  await runTool(w.$, 'approve', { task: 'T-1', keep_note: true })
  const n = find(await load(w.$), 'T-2')!
  expect(n.files).toEqual(['docs/research/esc-in-panels-2.md', 'docs/research/index.md'])
  expect(n.details).toContain('Write docs/research/esc-in-panels-2.md')
})

test('T-1389: Keep as a note looks for existing notes in the task\'s project repo, not the board folder', async () => {
  const list = (w: Awaited<ReturnType<typeof investigationAnswers>>['w']) =>
    ((w.$ as unknown as { fs: Record<string, unknown> }).fs.list = async (dir: string) =>
      [...w.files.keys()].filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(p => ({ name: p.slice(dir.length + 1), kind: 'file' })))
  const withProject = async (w: Awaited<ReturnType<typeof investigationAnswers>>['w']) => {
    const b = await load(w.$)
    await saveBoard(w.$, { ...b, projects: { web: { path: '/elsewhere/web' } } } as Board)
  }
  // the project repo already has the note: the new one gets -2
  const a = await investigationAnswers('auto', 'Esc closes the panel.', { title: 'Esc in panels', project: 'web' })
  await withProject(a.w)
  a.w.put('/elsewhere/web/docs/research/esc-in-panels.md', '# old note')
  list(a.w)
  await runTool(a.w.$, 'approve', { task: 'T-1', keep_note: true })
  const n = find(await load(a.w.$), 'T-2')!
  expect(n.project).toBe('web')
  expect(n.files).toEqual(['docs/research/esc-in-panels-2.md', 'docs/research/index.md'])
  // a note only in the board folder does not push the project's note to -2
  const c = await investigationAnswers('auto', 'Esc closes the panel.', { title: 'Esc in panels', project: 'web' })
  await withProject(c.w)
  c.w.put(`${ROOT}/docs/research/esc-in-panels.md`, '# board note')
  list(c.w)
  await runTool(c.w.$, 'approve', { task: 'T-1', keep_note: true })
  const m = find(await load(c.w.$), 'T-2')!
  expect(m.files).toEqual(['docs/research/esc-in-panels.md', 'docs/research/index.md'])
})

test('two investigations with no Latin letters in their titles kept as notes get two different files, named after their ids', () => {
  let b: Board = emptyBoard()
  for (let i = 0; i < 2; i++) [b] = addTask(b, { origin: { why: 'a test' }, title: '为什么慢', kind: 'investigation' }, ISO)
  b = patchTask(patchTask(b, 'T-1', { status: 'review', attempts: 1 }, ISO), 'T-2', { status: 'review', attempts: 1 }, ISO)
  const n1 = keepNoteTask(find(b, 'T-1')!, 'slow because a', undefined, noteFilesInUse(b))
  ;[b] = addTask(b, n1, ISO)
  const n2 = keepNoteTask(find(b, 'T-2')!, 'slow because b', undefined, noteFilesInUse(b))
  expect(n1.files).toEqual(['docs/research/t-1.md', 'docs/research/index.md'])
  expect(n2.files).toEqual(['docs/research/t-2.md', 'docs/research/index.md'])
  // the same file name taken by an open task gets -2
  expect(keepNoteTask({ ...find(b, 'T-1')!, title: 'Do it' }, 'a', undefined, ['docs/research/do-it.md']).files).toEqual(['docs/research/do-it-2.md', 'docs/research/index.md'])
})

test('Keep as a note: index.md in an open task\'s files does not make a note pick -2, and a title "Index" never maps to docs/research/index.md', () => {
  let b: Board = emptyBoard()
  for (const title of ['Why slow', 'Index', 'index.md']) [b] = addTask(b, { origin: { why: 'a test' }, title, kind: 'investigation' }, ISO)
  b = ['T-1', 'T-2', 'T-3'].reduce((x, id) => patchTask(x, id, { status: 'review', attempts: 1 }, ISO), b)
  const n1 = keepNoteTask(find(b, 'T-1')!, 'a', undefined, noteFilesInUse(b))
  ;[b] = addTask(b, n1, ISO)
  expect(n1.details).toContain('add one line for the note to docs/research/index.md')
  expect(noteFilesInUse(b)).toEqual(['docs/research/why-slow.md'])
  const n2 = keepNoteTask(find(b, 'T-2')!, 'b', undefined, noteFilesInUse(b))
  expect(n2.files).toEqual(['docs/research/index-2.md', 'docs/research/index.md'])
  expect(noteFile({ id: 'T-3', title: 'index.md' }, [])).toBe('docs/research/index-md.md')
  expect(noteFile({ id: 'T-2', title: 'Index' }, ['docs/research/index-2.md'])).toBe('docs/research/index-3.md')
})

test('the board list shows an answered investigation as "answer" with [investigation]; a change task in review is unchanged', () => {
  const [b] = boardWith('auto', [], { kind: 'investigation', status: 'review' } as Partial<BoardTask>)
  const t = b.tasks[0]!
  expect(statusCell(t, Date.now())).toBe('answer')
  expect(rowExtra(t, b.tasks)).toBe('[investigation]')
  const [c] = boardWith('auto', [], { status: 'review' })
  expect(statusCell(c.tasks[0]!, Date.now())).toBe('review')
  expect(rowExtra(c.tasks[0]!, c.tasks)).toBe('Enter to review')
  expect(rowExtra(find(patchTask(b, 'T-1', { status: 'todo' }, ISO), 'T-1')!, b.tasks)).toBe('[investigation]')
})

test('the task keys of an answered investigation are done, analyze by leader, keep as a note in repo and ask more; a change task in review keeps approve and reject', () => {
  expect(keysFor('review', { extra: { kind: 'investigation' } }).map(k => `${k.key} ${k.word}`).slice(0, 4)).toEqual(['a done', 'e analyze by leader', 'v keep as a note in repo', 'x ask more'])
  expect(keysFor('review').map(k => `${k.key} ${k.word}`).slice(0, 3)).toEqual(['a approve', 'd show changes', 'x reject'])
})

test('a researcher task added without kind is an investigation; with kind change it stays a change', () => {
  const b0 = emptyBoard()
  const [b1, a] = addTask(b0, { origin: { why: 'a test' }, title: 'Find out why', role: 'researcher' }, ISO)
  expect(a.kind).toBe('investigation')
  const [b2, c] = addTask(b1, { origin: { why: 'a test' }, title: 'Write the note', role: 'researcher', kind: 'change' }, ISO)
  expect(c.kind).toBeUndefined()
  expect(kindOf(c)).toBe('change')
  const [, d] = addTask(b2, { origin: { why: 'a test' }, title: 'Look into it', kind: 'investigation' }, ISO)
  expect(kindOf(d)).toBe('investigation')
  const [, e] = addTask(b2, { origin: { why: 'a test' }, title: 'Plain task' }, ISO)
  expect(e.kind).toBeUndefined()
  // kept through the board file
  expect(kindOf(find(parseBoard(JSON.stringify(b1)), a.id))).toBe('investigation')
})

test('change sets a task type, and refuses an unknown one', async () => {
  const w = world()
  const [b] = addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'Do it', files: ['src/'], backlog: true }, ISO)
  await saveBoard(w.$, b)
  await runTool(w.$, 'change', { task: 'T-1', kind: 'investigation' })
  expect(kindOf(find(await load(w.$), 'T-1'))).toBe('investigation')
  await runTool(w.$, 'change', { task: 'T-1', kind: 'change' })
  expect(find(await load(w.$), 'T-1')!.kind).toBeUndefined()
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'question' })).rejects.toThrow('Nothing changed: unknown task type "question"; the task types are: change, bug, feature, refactor, docs, investigation')
})

// ---------------- task types (T-328): more kinds, all run as a change but investigation ----------------

test('add with kind bug saves kind bug; an unknown task type is refused naming the known kinds', async () => {
  const w = world()
  await saveBoard(w.$, { ...emptyBoard(), mode: 'auto' })
  // the kinds are read again: the built-in ones (src/kinds/index.ts), since this project has none of its own
  const add = (kind: string) => runTool(w.$, 'add', { title: 'Fix the cache', details: 'd', why: 'a test', origin_by: 'lead', backlog: true, kind })
  await add('Bug')
  expect(find(await load(w.$), 'T-1')!.kind).toBe('bug')
  await expect(add('chore')).rejects.toThrow('unknown task type "chore"; the task types are: change, bug, feature, refactor, docs, investigation')
  expect((await load(w.$)).tasks.length).toBe(1)
  // change switches it between kinds; back to change stores none
  await runTool(w.$, 'change', { task: 'T-1', kind: 'change' })
  expect(find(await load(w.$), 'T-1')!.kind).toBeUndefined()
})

test('an off kind is refused by add (and by change), naming the kinds that are on (T-329)', async () => {
  const w = world()
  await saveBoard(w.$, { ...emptyBoard(), mode: 'auto' })
  // the owner's .symcc/kinds/bug.md turns the built-in bug kind off
  const mine = `${ROOT}/.symcc/kinds`
  w.put(mine, '')
  w.put(`${mine}/bug.md`, '---\ndescription: something that works wrongly\noff: true\n---\n')
  ;(w.$ as { fs: Record<string, unknown> }).fs.list = async (p: string) => (p === mine ? [{ name: 'bug.md', kind: 'file' }] : [])
  const add = (kind: string) => runTool(w.$, 'add', { title: 'Fix the cache', details: 'd', why: 'a test', origin_by: 'lead', backlog: true, kind })
  await expect(add('bug')).rejects.toThrow('Nothing changed: task type "bug" is turned off (the owner can turn it on again: kinds action "on"); the task types are: change, feature, refactor, docs, investigation')
  expect((await load(w.$)).tasks.length).toBe(0)
  await add('change')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'bug' })).rejects.toThrow('is turned off')
  expect(find(await load(w.$), 'T-1')!.kind).toBeUndefined()
})

test('a kind bug task is committed, tested and merged like a change', async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { kind: 'bug', timeline: hist('created by the lead') } as Partial<BoardTask>)
  expect(b.tasks[0]!.kind).toBe('bug')
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'fixed it')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.answer).toBeUndefined()
  expect(t.kind).toBe('bug')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(movedMain(w)).toBe(true)
})

test('a kind investigation task still runs as an investigation: its answer waits for the owner, nothing merged', async () => {
  const { w, t } = await investigationAnswers('auto', 'It is slow because of X.')
  expect(t.kind).toBe('investigation')
  expect(t.status).toBe('review')
  expect(t.answer).toBe('It is slow because of X.')
  expect(ranTests(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
})

test('old board tasks with kind change or investigation still load as before; another kind is kept', () => {
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Old', files: ['src/'] }, ISO)
  const old = { ...b, tasks: [{ ...b.tasks[0]!, id: 'T-1', kind: 'change' }, { ...b.tasks[0]!, id: 'T-2', kind: 'investigation' }, { ...b.tasks[0]!, id: 'T-3', kind: 'Refactor' }, { ...b.tasks[0]!, id: 'T-4', kind: 42 }] }
  const p = parseBoard(JSON.stringify(old))
  expect(find(p, 'T-1')!.kind).toBeUndefined()
  expect(kindOf(find(p, 'T-1'))).toBe('change')
  expect(find(p, 'T-2')!.kind).toBe('investigation')
  expect(isAnswered({ ...find(p, 'T-2')!, status: 'review' })).toBe(true)
  expect(find(p, 'T-3')!.kind).toBe('refactor')
  expect(isAnswered({ ...find(p, 'T-3')!, status: 'review' })).toBe(false)
  expect(kindOf(find(p, 'T-4'))).toBe('change')
})

test('a board row tag is only the kind, never the role (T-722); a plain change shows none; the lead\'s board text keeps the role; search matches the kind', () => {
  const [b] = boardWith('auto', [], { kind: 'bug', role: 'tester', status: 'todo' } as Partial<BoardTask>)
  const t = b.tasks[0]!
  expect(rowExtra(t, b.tasks)).toBe('[bug]')
  expect(rowExtra({ ...t, kind: 'docs', role: 'docs' }, b.tasks)).toBe('[docs]')
  expect(rowExtra({ ...t, kind: 'docs', role: 'docs', status: 'doing' }, b.tasks)).toBe('[docs]')
  expect(rowExtra({ ...t, role: undefined }, b.tasks)).toBe('[bug]')
  expect(rowExtra({ ...t, kind: undefined } as SymccTask, b.tasks)).toBe('')
  expect(boardText(b, Date.now(), '~/p', 'symcc')).toContain('Do it [bug · tester]')
  expect(taskMatches(t, 'bug')).toBe(true)
  expect(taskMatches({ ...t, kind: undefined } as SymccTask, 'bug')).toBe(false)
})

test('the worker prompt says the task\'s kind and what it is for', () => {
  S.kinds = [{ name: 'bug', description: 'something that works wrongly', body: '' }]
  const [b] = boardWith('auto', ['npm test'], { kind: 'bug' } as Partial<BoardTask>)
  expect(WORKER_PROMPT(b.tasks[0]!, b, WT)).toContain('The task type is bug (something that works wrongly).')
  const [i] = boardWith('auto', ['npm test'], { kind: 'investigation' } as Partial<BoardTask>)
  expect(WORKER_PROMPT(i.tasks[0]!, i, WT)).toContain('Task type: investigation')
})

/** Commits on T-1's branch that main doesn't have, in the fake git (`git rev-list --count main..branch`). */
const aheadBy = (n: number) => (args: string[]) => (args[0] === 'rev-list' && args[1] === '--count' ? ok(`${n}\n`) : undefined)

test('switching a failed change task with commits on its branch to an investigation is refused', async () => {
  const w = world({ answer: aheadBy(2) })
  const [b] = boardWith('auto', [], { status: 'failed' })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'investigation' })).rejects.toThrow('Nothing changed: T-1 has work from earlier tries on its branch; drop it or make a new task for the investigation')
  const t = find(await load(w.$), 'T-1')!
  expect(kindOf(t)).toBe('change')
  expect(t.status).toBe('failed')
  expect(w.calls.some(c => /worktree remove|branch -D|reset/.test(c))).toBe(false)
})

test('switching a failed change task with uncommitted work in its folder to an investigation is refused', async () => {
  const w = world({ wtStatus: ' M src/a.ts' })
  const [b] = boardWith('auto', [], { status: 'failed' })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'investigation' })).rejects.toThrow(/T-1 has work from earlier tries on its branch or in its folder/)
  expect(kindOf(find(await load(w.$), 'T-1')!)).toBe('change')
})

test('switching a backlog task with no folder or commits to an investigation still works', async () => {
  const w = world()
  const [b] = addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'Do it', files: ['src/'], backlog: true }, ISO)
  await saveBoard(w.$, b)
  await runTool(w.$, 'change', { task: 'T-1', kind: 'investigation' })
  const t = find(await load(w.$), 'T-1')!
  expect(kindOf(t)).toBe('investigation')
  expect(t.status).toBe('backlog')
})

test('Done on an investigation whose branch has commits from a change try keeps the branch and says so', async () => {
  const { w } = await investigationAnswers('auto', 'The answer.')
  w.git.answer = aheadBy(1)
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toContain('T-1 done: the answer was read; nothing was merged')
  expect(out).toContain('Its branch symcc/T-1 was kept: it has 1 commit from an earlier change try that main doesn\'t have')
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
  expect(w.calls).toContain(`root: git worktree remove --force ${WT}`)
  expect(w.calls.some(c => /branch -D/.test(c))).toBe(false)
  expect(leadQueue.join('\n')).toContain('Its branch symcc/T-1 was kept')
})

/** The fake git's answer when `git rev-list --count` fails (git can't tell how many commits the branch has). */
const countFails = (args: string[]) => (args[0] === 'rev-list' && args[1] === '--count' ? { exitCode: 128, stdout: '', stderr: 'fatal: bad revision' } : undefined)

test('Done on an investigation whose commit count git cannot tell keeps the branch and says so', async () => {
  const { w } = await investigationAnswers('auto', 'The answer.')
  w.git.answer = countFails
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toContain('Its branch symcc/T-1 was kept: git could not tell whether it has commits main doesn\'t have')
  expect(w.calls.some(c => /branch -D/.test(c))).toBe(false)
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

test('switching a change task to an investigation is refused when git cannot count the commits on its branch', async () => {
  const w = world({ answer: countFails })
  const [b] = boardWith('auto', [], { status: 'failed' })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'investigation' })).rejects.toThrow('has work from earlier tries on its branch')
  expect(kindOf(find(await load(w.$), 'T-1')!)).toBe('change')
})

test('Done on an investigation throws its scratch edits away before removing its folder', async () => {
  const { w } = await investigationAnswers('auto', 'The answer.')
  await runTool(w.$, 'approve', { task: 'T-1' })
  const reset = w.calls.indexOf('wt: git reset -q --hard')
  expect(reset).toBeGreaterThan(-1)
  expect(w.calls).toContain('wt: git clean -fdq')
  expect(reset).toBeLessThan(w.calls.indexOf(`root: git worktree remove --force ${WT}`))
  expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
})

test("switching an investigation with scratch edits to a change throws them away, so they are never committed", async () => {
  const w = world({ wtStatus: ' M src/a.ts' })
  // the fake git: a reset clears the folder's changes
  w.git.answer = args => (args[0] === 'reset' ? ((w.git.dirty = false), (w.git.wtStatus = ''), ok()) : undefined)
  const [b] = boardWith('auto', [], { kind: 'investigation', status: 'review', answer: 'The answer.' } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await runTool(w.$, 'change', { task: 'T-1', kind: 'change' })
  const t = find(await load(w.$), 'T-1')!
  expect(kindOf(t)).toBe('change')
  expect(w.calls).toContain('wt: git reset -q --hard')
  expect(w.calls).toContain('wt: git clean -fdq')
  expect(w.git.dirty).toBe(false)
  expect(w.calls.some(c => / git (commit|add)/.test(c))).toBe(false)
})

test('a refused switch of an investigation to a change leaves its scratch edits alone', async () => {
  const w = world({ wtStatus: ' M src/a.ts' })
  w.git.answer = args => (args[0] === 'reset' ? ((w.git.dirty = false), (w.git.wtStatus = ''), ok()) : undefined)
  const [b] = boardWith('auto', [], { kind: 'investigation', status: 'review', answer: 'The answer.' } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'change', backlog: true })).rejects.toThrow('only a task that is to do, paused or failed can go to the backlog')
  const t = find(await load(w.$), 'T-1')!
  expect(kindOf(t)).toBe('investigation')
  expect(t.status).toBe('review')
  expect(w.calls.some(c => /git (reset|clean)/.test(c))).toBe(false)
  expect(w.git.wtStatus).toBe(' M src/a.ts')
})

test('a researcher task of kind change is committed, tested and merged as today', async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { role: 'researcher', timeline: hist('created by the lead') })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'wrote the note')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.answer).toBeUndefined()
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(movedMain(w)).toBe(true)
})

test('the worker prompt of an investigation asks for the answer in full and says file changes are not kept; a change keeps its prompt', () => {
  const [b] = boardWith('auto', ['npm test'], { kind: 'investigation' } as Partial<BoardTask>)
  const p = WORKER_PROMPT(b.tasks[0]!, b, WT)
  expect(p).toContain('This task is an investigation: your job is to find the answer and hand it back in full.')
  expect(p).toContain('any file changes you make in the project are not kept')
  expect(p).not.toContain('Files you may change')
  expect(p).not.toContain('these must pass')
  const [c] = boardWith('auto', ['npm test'])
  const q = WORKER_PROMPT(c.tasks[0]!, c, WT)
  expect(q).toContain('## Files you may change\n\nsrc/. This is the full list')
  expect(q).not.toContain('investigation')
})

// ---------------- one merge line for the whole project (T-546; it grew out of T-416's test lock) ----------------

const LINE = `${ROOT}/.symcc/merge-line.json`
const CHECKING_NOTE = STEP_NOTE.merging

/** A board with T-1 and T-2 both "doing", their work being checked right now (a fresh check mark), each noted "merging". */
async function twoChecking(w: ReturnType<typeof world>, t2: Partial<BoardTask> = {}): Promise<[SymccTask, SymccTask]> {
  const [b0] = boardWith('auto', ['npm test'])
  let [b] = addTask(b0, { origin: { why: 'a test' }, title: 'Other', files: ['lib/'] }, ISO)
  // status first: a check mark given with a change of status is dropped (patchTask)
  for (const id of ['T-1', 'T-2']) {
    b = patchTask(b, id, { status: 'doing', attempts: 1 }, ISO)
    b = patchTask(b, id, { note: CHECKING_NOTE, live: { checking: { step: 'merging', at: new Date().toISOString() } }, ...(id === 'T-2' ? t2 : {}) }, ISO)
  }
  await saveBoard(w.$, b)
  return [find(b, 'T-1')!, find(b, 'T-2')!]
}
const noteOf = (w: ReturnType<typeof world>, id: string) => shownNote(find(parseBoard(w.files.get(BOARD)!), id)!)
/** The tasks in the merge line file, front first. */
const lineTasks = (w: ReturnType<typeof world>) => parseMergeLine(w.files.get(LINE) ?? null).map(e => e.task)
/** A merge line entry of task `task` from session `session` (by default another one), dated `at`. */
const lineEntry = (task: string, session = 'other-session', at = Date.now()): LineEntry => ({ task, key: `${session}:${task}`, session, joined: new Date(at).toISOString(), at })

test('two tasks in the merge line take turns; the second waits noted "queue (2)", its time limit not started, with no polling between tasks of one copy', async () => {
  S.me = 'me'
  const w = world()
  const [t1, t2] = await twoChecking(w)
  const log: string[] = []
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  const turn1: string[] = []
  const turn2: string[] = []
  const limitOf = (l: string[]) => ({ start: () => void l.push('start'), stop: () => void l.push('stop') })
  const one = inMergeLine(w.$, 'T-1', async () => (log.push(`T-1 start (line ${lineTasks(w).join(' ')})`), await gate, log.push('T-1 end'), 'one'), { t: t1, limit: limitOf(turn1) })
  const two = inMergeLine(w.$, 'T-2', async () => (log.push(`T-2 start (line ${lineTasks(w).join(' ')})`), 'two'), { t: t2, limit: limitOf(turn2) })
  await turns(w, () => noteOf(w, 'T-2') === inLineNote(2))
  expect(log).toEqual(['T-1 start (line T-1)'])
  expect(lineTasks(w)).toEqual(['T-1', 'T-2'])
  expect(turn1).toEqual(['start'])
  expect(turn2).toEqual([])
  expect(inLineNote(3)).toBe('queue (3)')
  // T-612: its check step is the queue with its place while it waits
  expect(find(await load(w.$), 'T-2')!.live?.checking).toMatchObject({ step: 'queue', place: 2 })
  open()
  expect(await one).toBe('one')
  expect(await two).toBe('two')
  expect(log).toEqual(['T-1 start (line T-1)', 'T-1 end', 'T-2 start (line T-2)'])
  expect(w.sleeps).toEqual([])
  // each time limit runs only during its own turn: the waiting one's starts once its turn begins
  expect(turn1).toEqual(['start', 'stop'])
  expect(turn2).toEqual(['start', 'stop'])
  // its queue step stays until its turn's first step replaces it, and its words are built from it
  expect(noteOf(w, 'T-2')).toBe(inLineNote(2))
  // its step is not put back to the one it had (no step back from the queue): its turn's first step replaces it
  expect(find(await load(w.$), 'T-2')!.live?.checking).toMatchObject({ step: 'queue', place: 2 })
  expect(w.files.has(LINE)).toBe(false)
})

test('T-1181: tasks of different repos merge side by side; tasks of one repo take turns, and the queue place counts only that repo', async () => {
  S.me = 'me'
  const w = world()
  const [t1, t2] = await twoChecking(w)
  const log: string[] = []
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  let openClient = () => {}
  const clientGate = new Promise<void>(r => (openClient = r))
  const server1 = inMergeLine(w.$, 'T-1', async () => (log.push('server T-1 start'), await gate, log.push('server T-1 end'), 'a'), { t: t1, repo: '/b/server' })
  const client = inMergeLine(w.$, 'T-3', async () => (log.push('client T-3 start'), await clientGate, log.push('client T-3 end'), 'b'), { repo: '/b/client' })
  await turns(w, () => log.length === 2)
  // the client task's turn started while the server task's turn was still going
  expect(log).toEqual(['server T-1 start', 'client T-3 start'])
  // a second server task waits behind the first only: it is second in its repo's line, not third
  const server2 = inMergeLine(w.$, 'T-2', async () => (log.push('server T-2'), 'c'), { t: t2, repo: '/b/server' })
  await turns(w, () => noteOf(w, 'T-2') === inLineNote(2))
  expect(noteOf(w, 'T-2')).toBe(inLineNote(2))
  expect(log).toEqual(['server T-1 start', 'client T-3 start'])
  openClient()
  expect(await client).toBe('b')
  open()
  expect(await server1).toBe('a')
  expect(await server2).toBe('c')
  expect(log).toEqual(['server T-1 start', 'client T-3 start', 'client T-3 end', 'server T-1 end', 'server T-2'])
  expect(w.files.has(LINE)).toBe(false)
})

test('two tasks finishing at once and an approve take turns in order through one line; the second catches up with the first one\'s merge before its tests', async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  const log: string[] = []
  w.onRun(async cmd => {
    if (cmd.startsWith('/bin/sh -c ')) log.push('T-1 tests')
    if (cmd.startsWith('wt: ') && cmd.includes(' merge --no-edit ')) log.push(`T-1 catches up with ${cmd.trim().split(' ').at(-1)!.slice(0, 2)}`)
    if (cmd.includes('git update-ref') && cmd.includes('refs/heads/main') && !cmd.includes(' -d ')) log.push('T-1 merges')
  })
  // T-2 finished first: its turn moves main on
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  const first = inMergeLine(w.$, 'T-2', async () => {
    await gate
    w.git.main = M2
    w.git.upToDate = false
    log.push('T-2 merges')
  })
  let ended = false
  void workerFinished(w.$, 'ag1', 'made the change').then(() => (ended = true))
  await turns(w, () => noteOf(w, 'T-1') === inLineNote(2))
  // the owner approves T-3 meanwhile: it joins the back of the same line
  const approve = inMergeLine(w.$, 'T-3', async () => void log.push('T-3 merges'))
  await turns(w, () => lineTasks(w).length === 3)
  expect(lineTasks(w)).toEqual(['T-2', 'T-1', 'T-3'])
  expect(log).toEqual([])
  open()
  await first
  await turns(w, () => ended)
  await approve
  expect(log).toEqual(['T-2 merges', 'T-1 catches up with a2', 'T-1 tests', 'T-1 merges', 'T-3 merges'])
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H2)
  expect(w.git.main).toBe(H2)
  expect(w.files.has(LINE)).toBe(false)
})

test("an approve waits in the merge line behind another task's turn, then catches up with what that one merged and tests it", async () => {
  S.me = 'me'
  const w = world()
  const [b, t] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  const first = inMergeLine(w.$, 'T-2', async () => {
    await gate
    w.git.main = M2
    w.git.upToDate = false
  })
  const r = checkAndMerge(w.$, t, WT, b, 'approve')
  await turns(w, () => noteOf(w, 'T-1') === inLineNote(2))
  expect(ranTests(w)).toEqual([])
  expect(w.calls.some(c => c.includes('git update-ref'))).toBe(false)
  open()
  await first
  expect(await r).toEqual({ ok: true, merged: H2, detail: `merged into main (${H2.slice(0, 8)}); approved by the owner; tests passed` })
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
})

test('a merge line entry older than 20 minutes is stale: it is cleared and the task goes at once', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  w.put(LINE, mergeLineText([lineEntry('T-2', 'other-session', 0)]))
  let held: string[] = []
  expect(await inMergeLine(w.$, 'T-1', async () => ((held = lineTasks(w)), 'ran'), { t: t1 })).toBe('ran')
  expect(held).toEqual(['T-1'])
  expect(w.sleeps).toEqual([])
  expect(w.files.has(LINE)).toBe(false)
})

test('a fresh merge line entry whose task is no longer being checked is stale: cleared at once', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w, { status: 'todo', live: { checking: undefined } })
  w.put(LINE, mergeLineText([lineEntry('T-2')]))
  expect(await inMergeLine(w.$, 'T-1', async () => lineTasks(w), { t: t1 })).toEqual(['T-1'])
  expect(w.sleeps).toEqual([])
  expect(w.files.has(LINE)).toBe(false)
})

test('a corrupt merge line blocks the merge and is left unchanged', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  w.put(LINE, '{not json')
  let ran = false
  await expect(inMergeLine(w.$, 'T-1', async () => (ran = true, 'ran'), { t: t1 })).rejects.toThrow(/merge queue/i)
  expect(ran).toBe(false)
  expect(w.sleeps).toEqual([])
  expect(w.files.get(LINE)).toBe('{not json')
})

test("T-1795: a corrupt merge line fails the task with the file's full path and how to clear it, on the task and in the lead's update", async () => {
  S.me = 'me'
  const w = world()
  await aboutToFinish(w)
  w.put(LINE, '{not json')
  await workerFinished(w.$, 'ag1', 'made the change')
  const t = find(await load(w.$), 'T-1')!
  const says = `the merge queue file ${LINE} can't be read (invalid merge-line.json: invalid JSON); if no merge is running, remove it and retry the task`
  expect(t.note).toContain(says)
  expect(leadQueue.join('\n')).toContain(says)
  expect(w.files.get(LINE)).toBe('{not json')
})

test('a missing merge line is empty when the host does not mark missing-file errors', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  const read = w.$.fs.read
  w.$.fs.read = async p => {
    try {
      return await read(p)
    } catch {
      throw new Error(`no file ${p}`)
    }
  }
  expect(await inMergeLine(w.$, 'T-1', async () => 'ran', { t: t1 })).toBe('ran')
})

test('an unreadable merge line blocks the merge and is left unchanged', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  const original = mergeLineText([lineEntry('T-2')])
  w.put(LINE, original)
  const fs = w.$.fs
  const read = fs.read
  const list = fs.list
  fs.exists = async p => p === LINE ? false : true
  fs.read = async p => {
    if (p === LINE) throw new Error('EACCES')
    return read(p)
  }
  fs.list = async p => p === LINE.slice(0, LINE.lastIndexOf('/'))
    ? [{ name: 'merge-line.json', kind: 'file', size: original.length, mtimeMs: 0, isLink: false }]
    : list(p)
  let ran = false
  await expect(inMergeLine(w.$, 'T-1', async () => (ran = true, 'ran'), { t: t1 })).rejects.toThrow(/merge queue/i)
  expect(ran).toBe(false)
  expect(w.files.get(LINE)).toBe(original)
})

test('an invalid merge line shape blocks the merge and is left unchanged', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  w.put(LINE, '{"line":[{"task":"T-2","key":3}]}')
  let ran = false
  await expect(inMergeLine(w.$, 'T-1', async () => (ran = true, 'ran'), { t: t1 })).rejects.toThrow(/merge queue/i)
  expect(ran).toBe(false)
  expect(w.files.get(LINE)).toBe('{"line":[{"task":"T-2","key":3}]}')
})

test('corrupting the shared merge line during a turn blocks a separate session from starting', async () => {
  S.me = 'first-session'
  const firstWorld = world()
  const secondWorld = world()
  const [t1] = await twoChecking(firstWorld)
  const [t2] = await twoChecking(secondWorld)
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  let started = false
  const first = inMergeLine(firstWorld.$, 'T-1', async () => (started = true, await gate, 'first'), { t: t1 })
  await turns(firstWorld, () => started)
  firstWorld.put(LINE, '{corrupt while active')

  const fs = secondWorld.$.fs
  const read = fs.read
  const exists = fs.exists
  const list = fs.list
  fs.read = async p => p === LINE ? firstWorld.files.get(LINE)! : read(p)
  fs.exists = async p => p === LINE ? false : exists(p)
  fs.list = async p => p === LINE.slice(0, LINE.lastIndexOf('/'))
    ? [{ name: 'merge-line.json', kind: 'file', size: firstWorld.files.get(LINE)!.length, mtimeMs: 0, isLink: false }]
    : list(p)

  // Isolate the second session from this test process's module-local line state.
  resetMergeLine()
  S.me = 'second-session'
  let ranSecond = false
  await expect(inMergeLine(secondWorld.$, 'T-2', async () => (ranSecond = true, 'second'), { t: t2 })).rejects.toThrow(/merge queue/i)
  expect(ranSecond).toBe(false)
  expect(firstWorld.files.get(LINE)).toBe('{corrupt while active')

  S.me = 'first-session'
  open()
  await expect(first).resolves.toBe('first')
  expect(firstWorld.files.get(LINE)).toBe('{corrupt while active')
})

test('when the merge line file cannot be written, this copy\'s tasks still take turns in the order they joined', async () => {
  S.me = 'me'
  const w = world()
  const [t1, t2] = await twoChecking(w)
  const fs = (w.$ as unknown as { fs: { write: (p: string, t: string) => Promise<unknown> } }).fs
  const write = fs.write
  fs.write = async (p, t) => {
    if (p.includes('merge-line.json')) throw new Error('disk full')
    return write(p, t)
  }
  const log: string[] = []
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  const one = inMergeLine(w.$, 'T-1', async () => (log.push('T-1 start'), await gate, log.push('T-1 end'), 'one'), { t: t1 })
  const two = inMergeLine(w.$, 'T-2', async () => (log.push('T-2 start'), 'two'), { t: t2 })
  // T-2 waits second in line (its note says so) while T-1's turn goes on
  await turns(w, () => log.length > 0 && noteOf(w, 'T-2') === inLineNote(2))
  expect(log).toEqual(['T-1 start'])
  expect(w.files.has(LINE)).toBe(false)
  open()
  expect(await one).toBe('one')
  expect(await two).toBe('two')
  expect(log).toEqual(['T-1 start', 'T-1 end', 'T-2 start'])
  expect(w.sleeps).toEqual([])
})

test('T-807: a task that passed its checker leaves the checker phase when it waits in line, so a reload finds nothing for restartCheckers', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  await change(w.$, x => patchTask(x, 'T-1', { live: { phase: 'checker', checking: { step: 'checker', at: new Date().toISOString() } } }, ISO))
  w.put(LINE, mergeLineText([lineEntry('T-2')]))
  let phase: string | undefined = 'unset'
  w.onSleep(() => {
    if (w.sleeps.at(-1) !== MERGE_LINE_POLL_MS || phase !== 'unset') return
    phase = find(parseBoard(w.files.get(BOARD)!), 'T-1')!.live?.phase
    w.put(LINE, mergeLineText([]))
  })
  await inMergeLine(w.$, 'T-1', async () => undefined, { t: t1 })
  expect(phase).toBeUndefined()
})

test('the merge line file survives a reload; a task that was in line joins again (its old entry goes), behind the ones still in front', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  let going = false
  void inMergeLine(w.$, 'T-1', () => ((going = true), new Promise<void>(() => {})), { t: t1 })
  await turns(w, () => going)
  const old = parseMergeLine(w.files.get(LINE)!)[0]!
  // a reload: this copy forgets its tasks in line; the file stays
  resetMergeLine()
  expect(lineTasks(w)).toEqual(['T-1'])
  // T-2, in another session, joined meanwhile and is in front
  w.put(LINE, mergeLineText([lineEntry('T-2'), old]))
  const seen: string[][] = []
  const notes: (string | undefined)[] = []
  w.onSleep(() => {
    if (w.sleeps.at(-1) !== MERGE_LINE_POLL_MS) return
    seen.push(lineTasks(w))
    notes.push(noteOf(w, 'T-1'))
    // T-2's turn ends
    if (seen.length === 3) w.put(LINE, mergeLineText(parseMergeLine(w.files.get(LINE)!).filter(e => e.task !== 'T-2')))
  })
  const ran = await inMergeLine(w.$, 'T-1', async () => parseMergeLine(w.files.get(LINE)!), { t: t1 })
  expect(seen).toEqual([['T-2', 'T-1'], ['T-2', 'T-1'], ['T-2', 'T-1']])
  expect(notes.every(n => n === inLineNote(2))).toBe(true)
  expect(ran.map(e => e.task)).toEqual(['T-1'])
  expect(ran[0]!.key).not.toBe(old.key)
  expect(noteOf(w, 'T-1')).toBe(inLineNote(2))
  expect(w.files.has(LINE)).toBe(false)
})

test("the place in line comes from the file's order alone: when it differs from this copy's join order, all tasks still run, in the file's order", async () => {
  S.me = 'me'
  const w = world()
  // T-2 is another session's task, being checked now (so its entry is not stale)
  await twoChecking(w)
  const log: string[] = []
  let open = () => {}
  const gate = new Promise<void>(r => (open = r))
  const five = inMergeLine(w.$, 'T-5', async () => (await gate, log.push('T-5')))
  await turns(w, () => lineTasks(w).length === 1)
  const one = inMergeLine(w.$, 'T-1', async () => void log.push('T-1'))
  const four = inMergeLine(w.$, 'T-4', async () => void log.push('T-4'))
  await turns(w, () => lineTasks(w).length === 3)
  expect(lineTasks(w)).toEqual(['T-5', 'T-1', 'T-4'])
  // the file's order no longer matches this copy's join order (say another session took an entry out and it joined again)
  const mine = new Map(parseMergeLine(w.files.get(LINE)!).map(e => [e.task, e]))
  w.put(LINE, mergeLineText([mine.get('T-5')!, mine.get('T-4')!, lineEntry('T-2'), mine.get('T-1')!]))
  let polls = 0
  let fourDone = false
  void four.then(() => (fourDone = true))
  w.onSleep(() => {
    if (w.sleeps.at(-1) !== MERGE_LINE_POLL_MS || !fourDone) return
    // T-2's turn (in the other session) ends after a few looks, once T-4 is through (this write skips the board lock)
    if (++polls === 3) w.put(LINE, mergeLineText(parseMergeLine(w.files.get(LINE)!).filter(e => e.task !== 'T-2')))
  })
  open()
  await five
  await four
  await one
  expect(log).toEqual(['T-5', 'T-4', 'T-1'])
  expect(polls).toBe(3)
  expect(w.files.has(LINE)).toBe(false)
})

test('the merge line is held for the whole turn: the task is at its front while it tests, and leaves after a failing test', async () => {
  S.me = 'me'
  const w = world({}, { 'npm test': { exitCode: 2, stdout: '1 test failed', stderr: '' } })
  const [b, t] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  const during: string[][] = []
  w.onRun(async cmd => void (cmd.startsWith('/bin/sh -c ') && during.push(lineTasks(w))))
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.detail).toContain('tests failed')
  expect(during).toEqual([['T-1']])
  expect(w.files.has(LINE)).toBe(false)
})

test('the merge line entry is dated again before each test command, so a long run of several commands is never taken as stale', async () => {
  S.me = 'me'
  const w = world()
  const [b, t] = boardWith('auto', ['npm test', 'npm run e2e', 'npm run lint'])
  await saveBoard(w.$, b)
  // each command may take up to TEST_TIMEOUT_MS; three in a row are more than the 20 minutes after which an entry is stale
  expect(3 * TEST_TIMEOUT_MS).toBeGreaterThan(mergeLineStaleMs(DEFAULT_TEST_MINUTES))
  const steps: string[] = []
  w.onRun(async cmd => {
    if (cmd.startsWith('mv -f ') && cmd.endsWith(` ${LINE}`)) steps.push(`line saved (${lineTasks(w).join(' ')})`)
    if (cmd.startsWith('/bin/sh -c ')) steps.push(cmd.slice('/bin/sh -c '.length))
  })
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(true)
  // joined, then dated again before each command
  expect(steps).toEqual(['line saved (T-1)', 'line saved (T-1)', 'npm test', 'line saved (T-1)', 'npm run e2e', 'line saved (T-1)', 'npm run lint'])
  expect(w.files.has(LINE)).toBe(false)
})

test('the task leaves the merge line when the check is stopped after a test, and when its turn throws', async () => {
  S.me = 'me'
  const w = world()
  const [b, t] = boardWith('auto', ['npm test', 'npm run e2e'])
  await saveBoard(w.$, b)
  const r = await checkAndMerge(w.$, t, WT, b, 'finish', [], () => (ranTests(w).length ? 'dropped' : undefined))
  expect(r).toEqual({ ok: false, detail: 'not merged: the task was dropped while it was being checked' })
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(w.files.has(LINE)).toBe(false)
  await expect(inMergeLine(w.$, 'T-1', async () => Promise.reject(new Error('broke')))).rejects.toThrow('broke')
  expect(w.files.has(LINE)).toBe(false)
})

test('a task stopped while it waits in the merge line stops waiting, runs nothing, and leaves the other entry alone', async () => {
  S.me = 'me'
  const w = world()
  const [t1] = await twoChecking(w)
  const theirs = lineEntry('T-2')
  w.put(LINE, mergeLineText([theirs]))
  let why: string | undefined
  w.onSleep(() => (why = 'paused'))
  const stopped = () => (why ? { ok: false, detail: `not merged: the task was ${why} while it was being checked` } : undefined)
  let ran = false
  const r = await inMergeLine<{ ok: boolean; detail: string } | undefined>(w.$, 'T-1', async () => ((ran = true), undefined), { t: t1, stopped })
  expect(r).toEqual({ ok: false, detail: 'not merged: the task was paused while it was being checked' })
  expect(ran).toBe(false)
  expect(parseMergeLine(w.files.get(LINE)!)).toEqual([theirs])
  expect(noteOf(w, 'T-1')).toBe(CHECKING_NOTE)
  // T-612: leaving the line without its turn, its step goes back to the one it had, fresh
  expect(find(await load(w.$), 'T-1')!.live?.checking).toEqual({ step: 'merging', at: expect.any(String) })
})

test("a finished task waiting a long time in the merge line behind another session's task still merges: the wait counts neither as running over nor as hung", async () => {
  S.me = 'me'
  const w = world()
  const c = limitClock(w)
  await aboutToFinish(w)
  // T-2, in another session, has its turn now
  await change(w.$, x => {
    const [y] = addTask(x, { origin: { why: 'a test' }, title: 'Other', files: ['lib/'] }, ISO)
    const z = patchTask(y, 'T-2', { status: 'doing', attempts: 1 }, ISO)
    return patchTask(z, 'T-2', { live: { checking: { step: 'testing', at: new Date().toISOString() } }, }, ISO)
  })
  w.put(LINE, mergeLineText([lineEntry('T-2')]))
  const notes: (string | undefined)[] = []
  let waits = 0
  // each look at the line takes 5 min on the limit's clock; after 12 looks (an hour, four times the limit) T-2's turn ends
  w.onSleep(() => {
    if (w.sleeps.at(-1) !== MERGE_LINE_POLL_MS) return
    notes.push(noteOf(w, 'T-1'))
    c.pass(5 * MIN)
    if (++waits === 12) w.files.delete(LINE)
  })
  await workerFinished(w.$, 'ag1', 'made the change')
  expect(waits).toBe(12)
  expect(12 * 5 * MIN).toBeGreaterThan(2 * finishLimitMs(1))
  expect(notes.every(n => n === inLineNote(2))).toBe(true)
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(t.merged).toBe(H1)
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(leadQueue.some(x => x.includes('ran over'))).toBe(false)
  expect(w.files.has(LINE)).toBe(false)
})

// ---------------- T-491: a worker that can't start ----------------

/**
 * A world in auto mode with T-1 to do (the extra fields in `extra`), driven by this session, on a host with no start
 * queue (so pump starts the worker itself); `spawn` answers the worker's start. `spawned` counts the starts asked for.
 */
async function cantStartWorld(spawn: () => Promise<{ agentId?: string }>, extra: Partial<BoardTask> = {}, g: Partial<Git> = {}) {
  const w = world({ current: 'main', ...g })
  const [b0] = boardWith('auto')
  await saveBoard(w.$, patchTask(b0, 'T-1', { status: 'todo', attempts: 0, ...extra }, ISO))
  S.me = 'me'
  S.startupDone = true
  S.driving = true
  workers.clear()
  let spawned = 0
  const x = w.$
  x.features = { ...x.features, startQueue: false }
  x.agents.spawn = async () => (spawned++, spawn())
  x.plugin = { name: 'symcc', root: '/plugin' }
  x.fs.list = async () => []
  return { w, spawned: () => spawned, t1: async () => find(await load(w.$), 'T-1')! }
}

const cantStartLines = () => leadQueue.filter(l => l.startsWith("T-1 couldn't start"))

test("T-491: a worker start the host refuses fails the task once: note \"couldn't start: <why>\", one try counted, one line to the lead", async () => {
  const c = await cantStartWorld(() => Promise.reject(new Error('no agents allowed here')))
  await pump(c.w.$)
  const t = await c.t1()
  expect(c.spawned()).toBe(1)
  expect(t.status).toBe('failed')
  expect(t.note!.startsWith("couldn't start: no agents allowed here")).toBe(true)
  expect(t.attempts).toBe(1)
  expect(cantStartLines()).toEqual(["T-1 couldn't start: no agents allowed here"])
  cleanUp()
})

test("T-491: a worker type not loaded yet puts the task back as it was twice (no try counted); the 3rd miss fails it as \"couldn't start\"", async () => {
  const c = await cantStartWorld(() => Promise.reject(Object.assign(new Error("Agent type 'symcc:worker' not found"), { notReady: true })), { note: 'waiting for its turn', runs: [{ started: ISO, ended: ISO }] })
  const runs = (await c.t1()).runs
  expect(runs?.length).toBe(1)
  for (const n of [1, 2]) {
    await pump(c.w.$)
    const t = await c.t1()
    expect(c.spawned()).toBe(n)
    expect(t.status).toBe('todo')
    expect(t.attempts).toBe(0)
    // T-1 had no branch before; the claim gave it 'symcc/T-1', so an empty branch shows the old one was put back.
    expect(t.branch ?? null).toBeNull()
    expect(t.note).toBe('waiting for its turn')
    expect(t.runs).toEqual(runs)
    expect(cantStartLines()).toEqual([])
  }
  await pump(c.w.$)
  const t = await c.t1()
  expect(c.spawned()).toBe(3)
  expect(t.status).toBe('failed')
  expect(t.note!.startsWith("couldn't start: Agent type 'symcc:worker' not found")).toBe(true)
  expect(cantStartLines().length).toBe(1)
  cleanUp()
})

test('T-1543: a setup problem (no login, no container program, a bad image) puts the task back to do every time: no try counted, never failed, its note and one toast say why', async () => {
  const c = await cantStartWorld(() => Promise.reject(setupError("the container image img can't be used: claude is missing")), { note: 'waiting for its turn', runs: [{ started: ISO, ended: ISO }] })
  const runs = (await c.t1()).runs
  for (const n of [1, 2, 3, 4]) {
    await pump(c.w.$)
    const t = await c.t1()
    expect(c.spawned()).toBe(n)
    expect(t.status).toBe('todo')
    expect(t.attempts).toBe(0)
    expect(t.branch ?? null).toBeNull()
    expect(t.note).toBe("can't start yet: the container image img can't be used: claude is missing")
    expect(t.runs).toEqual(runs)
    expect(cantStartLines()).toEqual([])
    expect(c.w.toasts.filter(x => x.includes('claude is missing')).length).toBe(1)
  }
  cleanUp()
})

test('T-1543: a setup problem already told where it was found (container-agents) is not toasted again by the worker start', async () => {
  const c = await cantStartWorld(() => Promise.reject(setupError('container is set, but no login is set', true)))
  await pump(c.w.$)
  await pump(c.w.$)
  expect((await c.t1()).status).toBe('todo')
  expect(c.w.toasts.filter(x => x.includes('no login is set'))).toEqual([])
  cleanUp()
})

test('T-491: a worker start that answers no agent id fails the task with "couldn\'t start: the worker did not start"', async () => {
  const c = await cantStartWorld(async () => ({ agentId: '' }))
  await pump(c.w.$)
  const t = await c.t1()
  expect(t.status).toBe('failed')
  expect(t.note).toBe("couldn't start: the worker did not start")
  expect(workers.size).toBe(0)
  expect(cantStartLines()).toEqual(["T-1 couldn't start: the worker did not start"])
  cleanUp()
})

test("T-491: when git can't make the task's folder (worktree add fails), the task fails with git's words and no worker is asked for", async () => {
  const fatal = `fatal: '${WT}' already exists`
  const c = await cantStartWorld(async () => ({ agentId: 'ag1' }), {}, { answer: args => (args[0] === 'worktree' && args[1] === 'add' ? fail(fatal, 128) : undefined) })
  await pump(c.w.$)
  const t = await c.t1()
  expect(c.spawned()).toBe(0)
  expect(t.status).toBe('failed')
  expect(t.note!.startsWith("couldn't start: git worktree add")).toBe(true)
  expect(t.note).toContain(fatal)
  expect(cantStartLines().length).toBe(1)
  cleanUp()
})

// ---------------- T-547: a test time-out is a normal failure ----------------

const STILL_RUNNING = 'symcc: $.process.run(/bin/sh) aborted: still running after 600000ms'

/**
 * T-1's worker (agent ag1) finished on a board with test command `npm test`, which runs out of time while `slow()`
 * says so; `tests` answers the test commands otherwise. `spawned`: workers asked for. `extra`: board fields.
 */
async function timingOut(slow: () => boolean, tests: Record<string, Res> = {}, extra: Partial<Board> = {}) {
  const w = world({}, tests)
  w.onRun(async cmd => {
    if (cmd === '/bin/sh -c npm test' && slow()) throw new Error(STILL_RUNNING)
  })
  const [b] = boardWith('auto', ['npm test'], { runs: [{ started: ISO }] })
  await saveBoard(w.$, { ...b, ...extra })
  w.put(`${WT}/.git`, 'gitdir: x')
  let spawned = 0
  ;(w.$.agents as { spawn: unknown }).spawn = async () => ((spawned += 1), Promise.reject(new Error('no agents in this world')))
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, t1: async () => find(await load(w.$), 'T-1')!, spawned: () => spawned }
}

test('T-511: a test run stopped by its limit is a time-out; a finished command with a non-zero exit is a plain failure', async () => {
  expect(ranOutOfTime({ exitCode: 1, stderr: STILL_RUNNING }, STILL_RUNNING)).toBe(true)
  expect(ranOutOfTime({ exitCode: 124, stderr: 'some output\ntimed out after 600000 ms' })).toBe(true)
  expect(ranOutOfTime({ exitCode: 124, stderr: 'my own timeout fired' })).toBe(false)
  expect(ranOutOfTime({ exitCode: 1, stderr: 'FAIL a.test' })).toBe(false)
  expect(ranOutOfTime({ exitCode: 1, stderr: 'spawn failed' }, 'spawn failed')).toBe(false)
})

test('T-547: a check whose test runs out of time fails with the time-out in its test output, and runs no more test commands', async () => {
  const w = world({}, { 'npm test': { exitCode: 124, stdout: 'ran 3 of 9', stderr: 'timed out after 600000 ms' } })
  const [b, t] = boardWith('auto', ['npm test', 'npm run e2e'])
  const r = await checkAndMerge(w.$, t, WT, b)
  expect(r.ok).toBe(false)
  expect(r.timedOut).toBe(10)
  expect(r.detail).toBe('tests ran out of time: `npm test` was still running after 10 min (raise test_minutes if the tests are just slow)')
  expect(r.testOutput).toContain('$ npm test (ran out of time after 10 min; raise test_minutes if the tests are just slow)')
  expect(r.testOutput).toContain('ran 3 of 9')
  expect(ranTests(w)).toEqual(['/bin/sh -c npm test'])
  expect(w.git.main).toBe(M1)
})

test('T-547: a timed-out test run starts a new try with the time-out in its output and uses one auto retry; it never waits for a rerun', async () => {
  const c = await timingOut(() => true)
  const t = await c.t1()
  expect(t.status).toBe('todo')
  expect(t.ask).toBeUndefined()
  expect(t.test_tries).toBe(1)
  expect(t.test_output).toContain('ran out of time after 10 min')
  expect(t.test_output).toContain('raise test_minutes if the tests are just slow')
  expect(t.note).toBe('tests ran out of time after 10 min; a new try will look at them (1 of 2); raise test_minutes if the tests are just slow')
  expect('test_rerun' in t).toBe(false)
  expect(t.runs?.at(-1)?.ended_note).toBe('tests ran out of time')
  expect(c.w.git.main).toBe(M1)
  expect(meanwhile.join('\n')).toContain('ran out of time in its tests (10 min) (command: npm test); retrying on its own (1 of 2)')
  // nothing waits for the owner, and nothing runs again on its own
  expect(needsYou(t)).toBe(false)
})

test('T-547: with no auto retries left, a timed-out test run fails the task, saying so', async () => {
  const c = await timingOut(() => true, {}, { auto_retries: 0 })
  const t = await c.t1()
  expect(t.status).toBe('failed')
  expect(t.note).toContain('ran out of time')
  expect(t.note).toContain('raise test_minutes')
  expect(t.test_output).toContain('ran out of time after 10 min')
  expect(c.spawned()).toBe(0)
})

test("T-547: the lead's line after an answer on the panel says the task went back to work", () => {
  expect(answeredLeadLine({ id: 'T-1' }, 'Which one?')).toBe('The owner answered T-1 ("Which one?"); it went back to work.')
})

/** Records the timeoutMs of every test command `w` runs. */
function testLimits(w: ReturnType<typeof world>): (number | undefined)[] {
  const seen: (number | undefined)[] = []
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: { timeoutMs?: number }) => {
    if (argv[0] === '/bin/sh') seen.push(o?.timeoutMs)
    return run(argv as string[], o as never)
  }
  return seen
}

test('T-510: with no test_minutes each test command may run 10 min; the check, its limit and the merge line follow that', async () => {
  expect(DEFAULT_TEST_MINUTES).toBe(10)
  expect(testMinutesOf(emptyBoard())).toBe(10)
  expect(testTimeoutMs(emptyBoard())).toBe(10 * MIN)
  expect(TEST_TIMEOUT_MS).toBe(10 * MIN)
  expect(finishLimitMs(1)).toBe(15 * MIN)
  expect(mergeLineStaleMs(DEFAULT_TEST_MINUTES)).toBe(20 * MIN)
  const w = world()
  const limits = testLimits(w)
  const [b, t] = boardWith('auto', ['npm test'])
  expect((await checkAndMerge(w.$, t, WT, b)).ok).toBe(true)
  expect(limits).toEqual([10 * MIN])
})

test('T-510: a board with test_minutes 20 runs each test command with a 20 min limit, and says 20 min when one runs out of time', async () => {
  const w = world()
  const limits = testLimits(w)
  const [b0, t] = boardWith('auto', ['npm test', 'npm run e2e'])
  const b = { ...b0, test_minutes: 20 }
  expect((await checkAndMerge(w.$, t, WT, b)).ok).toBe(true)
  expect(limits).toEqual([20 * MIN, 20 * MIN])
  const w2 = world({}, { 'npm test': { exitCode: 124, stdout: '', stderr: 'timed out after 1200000 ms' } })
  const r = await checkAndMerge(w2.$, t, WT, b)
  expect([r.ok, r.timedOut, r.detail]).toEqual([false, 20, 'tests ran out of time: `npm test` was still running after 20 min (raise test_minutes if the tests are just slow)'])
  expect(r.testOutput).toContain('ran out of time after 20 min')
})

test("T-510: a finished worker's checking and merging gets its limit from test_minutes", async () => {
  S.me = 'me'
  expect(finishLimitMs(2, 20)).toBe(2 * 20 * MIN + 5 * MIN)
  expect(finishLimitMs(0, 20)).toBe(finishLimitMs(1, 20))
  const w = world()
  const timers: number[] = []
  ;(w.$ as unknown as { clock: { after: unknown } }).clock.after = (ms: number) => (timers.push(ms), { cancel() {} })
  const [b] = boardWith('auto', ['npm test'], { live: { session: 'me' }, branch: 'symcc/T-1', runs: [{ started: ISO }] })
  await saveBoard(w.$, { ...b, test_minutes: 20 })
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  expect(timers).toContain(finishLimitMs(1, 20))
  expect(timers).not.toContain(finishLimitMs(1))
  expect(find(await load(w.$), 'T-1')!.status).toBe('done')
})

test("T-510: a merge line entry goes stale after twice test_minutes: a 25 min old entry is stale at 10, not at 30", () => {
  expect(mergeLineStaleMs(30)).toBe(60 * MIN)
  const e = lineEntry('T-1', 'other', Date.now() - 25 * MIN)
  expect(lineEntryStale(e, Date.now(), mergeLineStaleMs(testMinutesOf(emptyBoard())))).toBe(true)
  expect(lineEntryStale(e, Date.now(), mergeLineStaleMs(testMinutesOf({ test_minutes: 30 })))).toBe(false)
})

test("T-511: a real test failure after a worker's try keeps today's behaviour: a new try", async () => {
  const c = await timingOut(() => false, { 'npm test': { exitCode: 1, stdout: 'FAIL a.test', stderr: '' } })
  const t = await c.t1()
  expect(t.status).toBe('todo')
  expect(t.test_tries).toBe(1)
  expect(c.spawned()).toBe(0)
})

test('T-547: a board with test_rerun set is converted once: a task waiting for its rerun goes back to todo with a note, the fields go', () => {
  const base = { title: 't', details: '', files: [], priority: 1, after: [], attempts: 1, timeline: [], branch: null, merge_into: 'main', origin: { by: 'lead', why: 'x', at: ISO }, created_at: ISO, updated_at: ISO }
  const raw = {
    tasks: [
      { ...base, id: 'T-1', status: 'waiting', note: 'tests ran out of time (10 min); running them again once, no new try', test_rerun: 1 },
      { ...base, id: 'T-2', status: 'waiting', ask: { by: 'symcc', text: 'T-2: the tests ran out of time twice; nothing failed. Run them again, give them more time, or stop it?', options: ['Run the tests again', 'Give them more time', 'Stop it'], asked_at: '' }, note: 'waiting for you', test_rerun: 2, rerun_minutes: 20 },
      { ...base, id: 'T-3', status: 'waiting', ask: { by: 'lead', text: 'Which one?', asked_at: '' }, note: 'waiting for you' },
    ],
  }
  const r = readOld(JSON.stringify(raw))
  for (const id of ['T-1', 'T-2']) {
    const t = find(r.board, id)! as BoardTask & Record<string, unknown>
    expect(t.status).toBe('todo')
    expect(t.ask).toBeUndefined()
    expect(t.note).toBe(TEST_RERUN_GONE_NOTE)
    expect(t.timeline.map(h => h.text)).toContain(TEST_RERUN_GONE_NOTE)
    expect('test_rerun' in t).toBe(false)
    expect('rerun_minutes' in t).toBe(false)
    expect('options' in t).toBe(false)
  }
  // a task waiting for the owner for another reason is left as it was
  expect(find(r.board, 'T-3')!.status).toBe('waiting')
  expect(find(r.board, 'T-3')!.ask?.text).toBe('Which one?')
  // once saved, reading it again changes nothing more
  expect(stillOld(r.board)).toBe(false)
  // a stray test_rerun on a task in another status is only dropped
  const done = readOld(JSON.stringify({ tasks: [{ ...base, id: 'T-4', status: 'done', note: 'merged', test_rerun: 1 }] }))
  expect(find(done.board, 'T-4')!.status).toBe('done')
  expect('test_rerun' in find(done.board, 'T-4')!).toBe(false)
})

test('T-805: taking off a fresh try keeps its worker id on the try before, with no line and no say in who the worker is', () => {
  const o1 = endRun(withAgentStart(startRun([], '2026-11-20T10:00:00.000Z'), 'worker', 'w1', '2026-11-20T10:00:01.000Z'), '2026-11-20T10:30:00.000Z')
  const o2 = withAgentStart(startRun(o1, '2026-11-20T12:00:00.000Z'), 'worker', 'wx', '2026-11-20T12:00:01.000Z')
  const back = withoutOpenRun(o2)!
  expect(onTask({ runs: back }, 'wx')).toBe(true)
  expect(workerIdOf({ runs: back })).toBe('w1')
  expect(agentRows(back[0]!).map(a => a.text).join('|')).not.toContain('wx')
})

// T-1080: the change size (a shortstat diff) and the worker's "Done:" line are saved on the task
const SHORTSTAT = (a: string[]) => (a[0] === 'diff' && a.includes('--shortstat') ? ok(' 25 files changed, 539 insertions(+), 3722 deletions(-)\n') : undefined)

test("T-1080: a merged try saves its size and its Done line; the lead's update and the commit message say what was done", async () => {
  const { w, t } = await finishes('Done: Git is checked against a short list.\n\nI changed src/a.ts.', { answer: SHORTSTAT })
  expect(t.status).toBe('done')
  expect(t.size).toEqual({ files: 25, added: 539, removed: 3722 })
  expect(t.done).toBe('Git is checked against a short list.')
  expect(leadQueue.join('\n')).toContain('Done: Git is checked against a short list.')
  expect(w.calls.filter(c => c.includes('commit')).join('@@')).toContain('Git is checked')
})

test('T-1080: a try that goes to review has its size saved before it merges; approve measures it again', async () => {
  const { t } = await finishes('Done: It is half done.\nrest', { answer: SHORTSTAT }, { needs_review: true })
  expect(t.status).toBe('review')
  expect(t.size).toEqual({ files: 25, added: 539, removed: 3722 })
  expect(t.done).toBe('It is half done.')
  const w2 = await inReview({ answer: SHORTSTAT })
  await runTool(w2.$, 'approve', { task: 'T-1' })
  const after = find(await load(w2.$), 'T-1')!
  expect(after.status).toBe('done')
  expect(after.size).toEqual({ files: 25, added: 539, removed: 3722 })
})

test("T-1080: the 'bring up to date' merge commit that lands on main carries the Done sentence", async () => {
  const w = world({ upToDate: false })
  const [b, t0] = boardWith('auto', ['npm test'])
  const t = { ...t0, done: 'Git is checked against a short list.' } as typeof t0
  await checkAndMerge(w.$, t, WT, b, 'finish', [])
  expect(w.calls.some(c => c.startsWith('wt: git ') && / merge --no-edit --no-verify -m /.test(c) && c.includes('bring up to date with main') && c.includes('Git is checked against a short list.'))).toBe(true)
})

test('T-1080: a report with no Done line saves none, and the merged update has no Done', async () => {
  const { t } = await finishes('I changed src/a.ts.')
  expect(t.done).toBe(undefined)
  expect(t.size).toBe(undefined)
  expect(leadQueue.join('\n')).not.toContain('Done:')
})

// ---------------- T-1288: an added kind runs the workflow its kind file names ----------------

test('an added kind with workflow investigation waits in review after its hand-back and merges nothing', async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { kind: 'spike', workflow: 'investigation', timeline: hist('created by the lead') } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'It can be done in src/a.ts.')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('review')
  expect(t.answer).toBe('It can be done in src/a.ts.')
  expect(ranTests(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
  expect(w.calls.some(c => / git commit/.test(c))).toBe(false)
})

test('an added kind with workflow errand ends done after its hand-back', async () => {
  const w = world()
  const [b] = boardWith('auto', ['npm test'], { kind: 'tidy', workflow: 'errand', timeline: hist('created by the lead') } as Partial<BoardTask>)
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'Moved 3 files.')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).toBe('done')
  expect(ranTests(w)).toEqual([])
  expect(movedMain(w)).toBe(false)
})

test('the kind-switch guard compares workflows: a change task with earlier work cannot become a spike (investigation) kind; a spike task can become a change', async () => {
  const w = world({ answer: aheadBy(2) })
  const kdir = `${ROOT}/.symcc/kinds`
  w.put(`${kdir}/spike.md`, '---\ndescription: a probe\nworkflow: investigation\n---\n')
  const { exists, list } = w.$.fs
  Object.assign(w.$.fs, {
    exists: async (p: string) => p === kdir || exists(p),
    list: async (p: string) => (p === kdir ? [{ name: 'spike.md', kind: 'file' as const }] : list(p)),
  })
  const [b] = boardWith('auto', [], { status: 'failed' })
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  await expect(runTool(w.$, 'change', { task: 'T-1', kind: 'spike' })).rejects.toThrow('Nothing changed: T-1 has work from earlier tries on its branch; drop it or make a new task for the investigation')
  expect(find(await load(w.$), 'T-1')!.workflow).toBe(undefined)
  // a spike task (saved workflow investigation) may become a change: its scratch edits are thrown away
  const [s] = boardWith('auto', [], { status: 'failed', kind: 'spike', workflow: 'investigation' } as Partial<BoardTask>)
  await saveBoard(w.$, s)
  await runTool(w.$, 'change', { task: 'T-1', kind: 'change' })
  const t = find(await load(w.$), 'T-1')!
  expect(workflowOf(t).end).toBe('merge')
  expect(t.workflow).toBe(undefined)
})

// ---------------- T-1351: the worker's "Result:" line is kept on the task, and decides nothing ----------------
test('T-1351: a Result line is saved as report_result next to the Done line; a report with only a Done line saves none', async () => {
  const a = await finishes('Result: partial\nDone: Half of it is in.\n\nrest', { answer: SHORTSTAT })
  expect(a.t.report_result).toBe('partial')
  expect(a.t.done).toBe('Half of it is in.')
  const b = await finishes('Done: All in.\n\nrest', { answer: SHORTSTAT })
  expect(b.t.report_result).toBe(undefined)
  expect(b.t.done).toBe('All in.')
  const c = await finishes('Result: answer\nDone: x', { answer: SHORTSTAT })
  expect(c.t.report_result).toBe(undefined)
})

test('T-1351: Result: done while its tests fail is still failed', async () => {
  const w = world({}, { 'npm test': { exitCode: 1, stdout: 'FAIL', stderr: '' } })
  const [b0] = boardWith('auto', ['npm test'], { timeline: hist('created by the lead'), runs: [{ started: ISO }] })
  await saveBoard(w.$, recorded(b0, {}))
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'Result: done\nDone: all fine.')
  const t = find(await load(w.$), 'T-1')!
  expect(t.status).not.toBe('done')
  expect(t.report_result).toBe('done')
})

// T-1479: a refused git command is a request the owner can allow
/** `setup` runs before the command */
async function gitRequested(command = 'git push origin main', more: (f: ReturnType<typeof world>) => Promise<unknown> = async () => undefined, setup: (f: ReturnType<typeof world>) => void = () => {}, mode: 'auto' | 'review' = 'auto') {
  S.me = 'me'
  const f = world()
  const [b] = boardWith(mode, ['npm test'], { agent: 'ag1', live: { session: 'me' }, runs: [{ started: ISO }] } as Partial<BoardTask>)
  await saveBoard(f.$, b)
  f.put(`${WT}/.git`, 'gitdir: x')
  setup(f)
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  const refusal = await checkEdit(f.$, 'ag1', { command })
  const after = await more(f)
  workers.clear()
  expect(await lateHandBack(f.$, 'ag1')).toBe(true)
  await workerFinished(f.$, 'ag1', 'The command was refused.')
  return { f, refusal, after }
}

test("T-1479: a change worker's refused git push is saved as a request: the worker is told, and the task waits with Allow / Don't allow", async () => {
  const { f, refusal } = await gitRequested()
  expect(refusal).toBe(gitAskedText('git push'))
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.status).toBe('waiting')
  expect(t.ask?.git).toEqual({ command: 'git push origin main', reason: 'git push' })
  expect(t.ask?.text).toBe('T-1 wants to run `git push origin main`, which the guard refuses (git push). Allow it?')
  expect(taskAsks(t)?.choices).toEqual(['Allow', "Don't allow", 'Answer…'])
  // T-1490: with what the worker said, for the next try's Earlier tries table
  expect(t.timeline.at(-1)?.text).toBe('try 1  worker → waiting for you (git command)  · worker asked to run a git command: git push origin main')
  expect(leadQueue.join('\n')).toContain('T-1 wants to run `git push origin main`')
  expect(leadQueue.join('\n')).toContain("Allow | Don't allow")
  expect(leadQueue.join('\n')).toContain('Allow saves that exact command for this task')
  expect(leadQueue.join('\n')).not.toContain('folder only')
  workers.clear()
})

test('T-1641: a git request asks the owner in mode review too (needs you, lead told the owner decides)', async () => {
  const { f } = await gitRequested('git push origin main', async () => undefined, () => {}, 'review')
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.status).toBe('waiting')
  expect(t.ask?.for_lead).toBeUndefined()
  expect(needsYou(t, Date.now())).toBe(true)
  expect(leadQueue.join('\n')).toContain('The task now waits for the owner: Allow saves that exact command')
  workers.clear()
})

test('T-1479: Allow saves the exact command: the next identical command passes, a different one is still refused', async () => {
  const { f } = await gitRequested()
  await allowAskedFiles(f.$, 'T-1', true)
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.status).toBe('todo')
  expect(t.git_allows).toEqual([{ command: 'git push origin main' }])
  expect(t.timeline.at(-1)?.text).toBe(`try 1  waiting for you (git command) → to do  · you allowed the git command`)
  expect(leadQueue.join('\n')).toContain('The owner allowed the git command `git push origin main` for T-1')
  // a later try's worker
  await saveBoard(f.$, patchTask(await load(f.$), 'T-1', { status: 'doing', attempts: 2 }, ISO))
  workers.set('ag2', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await checkEdit(f.$, 'ag2', { command: ' git push origin main ' })).toBeUndefined()
  expect(await checkEdit(f.$, 'ag2', { command: 'git push origin master' })).toBe(gitAskedText('git push'))
  workers.clear()
})

// T-1490: Allow binds to the folder; ask_owner keeps the request; a long command keeps the reason
test('T-1490: the try-2 prompt after Allow lists the allowed command word for word', async () => {
  const command = 'git push origin feat:main --no-verify'
  const { f } = await gitRequested(command)
  await allowAskedFiles(f.$, 'T-1', true)
  const b = await load(f.$)
  const p = WORKER_PROMPT(find(b, 'T-1')!, b, WT)
  expect(p).toContain('## Git commands the owner allowed')
  expect(p).toContain(`\`\`\`\n${command}\n\`\`\``)
  expect(p).toContain('passes only exactly as written here')
  // the earlier try that asked is a row of Earlier tries (T-1575: no worker words in a line, so its "said" cell is empty)
  expect(p).toContain('## Earlier tries')
  expect(p).toContain('| 1 | asked the owner | worker asked to run a git command: git push origin feat:main --no-verify | The command was refused. |')
  // a task with none has no such section
  const [b0] = boardWith('auto', ['npm test'])
  expect(WORKER_PROMPT(b0.tasks[0]!, b0, WT)).not.toContain('Git commands the owner allowed')
})

test('T-1490: a refused git command with a $ or a backquote makes no request: the same text could push somewhere else later', async () => {
  for (const command of ['git push origin main $(cat b)', 'git push origin HEAD:main`cat b`', 'git push origin main "$B"', "git stash push -m 'costs $5'"]) {
    const { f, refusal } = await gitRequested(command)
    expect([command, refusal]).toEqual([command, gitUnreadableText(command.includes('stash') ? 'git stash' : 'git push')])
    const t = find(await load(f.$), 'T-1') as BoardTask
    expect([command, t.status === 'waiting', t.ask]).toEqual([command, false, undefined])
  }
  // the same command written plainly is a request
  const { f, refusal } = await gitRequested('git push origin main')
  expect(refusal).toBe(gitAskedText('git push'))
  expect((find(await load(f.$), 'T-1') as BoardTask).status).toBe('waiting')
  workers.clear()
})

test("T-1490: a worker's ask_owner after its git request doesn't replace it: the task waits on the git request, and the worker is told to hand back", async () => {
  const { f, after } = await gitRequested('git push origin main', f => askCall(f.$, 'ag1', { question: 'Should I push?', options: ['Yes', 'No'] }))
  expect(after).toBe(GIT_PENDING_TEXT)
  expect(GIT_PENDING_TEXT).toMatch(/already with the owner.*Stop now and hand back/)
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.status).toBe('waiting')
  expect(t.ask?.git?.command).toBe('git push origin main')
  expect(taskAsks(t)?.choices).toEqual(['Allow', "Don't allow", 'Answer…'])
  // Allow allows that command
  await allowAskedFiles(f.$, 'T-1', true)
  expect((find(await load(f.$), 'T-1') as BoardTask).git_allows).toEqual([{ command: 'git push origin main' }])
})

test('T-1490: a long command ending in a refused git push: the question keeps its start and end, the reason and "Allow it?"; the request keeps it whole', async () => {
  const command = `git add -A && git commit -m "${'a long message '.repeat(80).trim()}" && git push origin main`
  expect(command.length > 1150 && command.length < 1300).toBe(true)
  leadQueue.length = 0
  const { f, refusal } = await gitRequested(command)
  expect(refusal).toBe(gitAskedText('git push'))
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.ask?.git?.command).toBe(command)
  const lead = leadQueue.join('\n')
  for (const text of [t.ask!.text, taskAsks(t)!.text, lead]) {
    expect(text).toContain('git add -A && git commit -m "a long message')
    expect(text).toContain('…')
    expect(text).toContain('" && git push origin main`, which the guard refuses (git push). Allow it?')
  }
  expect(t.ask!.text.length <= 1000).toBe(true)
})

test("T-1490: the board file keeps an allowed command by its text only, and a request's folders only when all are full paths", () => {
  const [b] = boardWith('auto', ['npm test'])
  const ask = { by: 'symcc', text: 'T-1 wants to run `git stash`. Allow it?', asked_at: ISO, git: { command: 'git stash', reason: 'git stash', places: [WT, 'src'] } }
  const allows = [{ command: 'git stash', places: [WT] }, { command: ' ' }, { command: 'git tag x' }, 'git tag y']
  const raw = JSON.parse(JSON.stringify(b))
  raw.tasks[0] = { ...raw.tasks[0], status: 'waiting', ask, git_allows: allows, git_allowed: ['git tag v1'] }
  const t = find(parseBoard(JSON.stringify(raw)), 'T-1') as BoardTask & { git_allowed?: unknown }
  expect(t.git_allows).toEqual([{ command: 'git stash' }, { command: 'git tag x' }])
  // T-1479's older allowed commands (a list of texts) are dropped
  expect(t.git_allowed).toBeUndefined()
  expect(t.ask?.git).toEqual({ command: 'git stash', reason: 'git stash' })
})

test("T-1479: Don't allow leaves the command refused and tells the lead", async () => {
  const { f } = await gitRequested()
  leadQueue.length = 0
  await refuseAskedFiles(f.$, 'T-1', true)
  const t = find(await load(f.$), 'T-1') as BoardTask
  expect(t.status).toBe('waiting')
  expect(t.git_allows).toBeUndefined()
  expect(t.timeline.at(-1)?.text).toBe("the owner didn't allow the git command: git push origin main")
  expect(leadQueue.join('\n')).toContain("The owner didn't allow the git command `git push origin main` for T-1")
})

test('T-1479: a command the guard cannot read is refused with no request', async () => {
  const { f, refusal } = await gitRequested('git $(echo push) origin x')
  expect(refusal).toMatch(/can't read this command/)
  expect((find(await load(f.$), 'T-1') as BoardTask).ask).toBeUndefined()
})

test("T-1512: a worker's shell command is started in its own folder (inOwnFolder), a scout's and the lead's is not, and the worker prompt no longer says to cd", async () => {
  const f = world()
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  expect(await inOwnFolder(f.$, 'ag1', 'python3 x.py')).toBe(`cd -- '${WT}' && python3 x.py`)
  expect(await inOwnFolder(f.$, undefined, 'python3 x.py')).toBe('python3 x.py')
  workers.clear()
  scoutRuns.set('sc1', 'bugs')
  expect(await inOwnFolder(f.$, 'sc1', 'git status')).toBe('git status')
  scoutRuns.delete('sc1')
  const [b0] = boardWith('auto', ['npm test'])
  const p = WORKER_PROMPT(b0.tasks[0]!, b0, WT)
  expect(p).not.toContain('start every Bash command with cd')
  expect(p).toContain("Your folder is a git worktree: it shares branches, the stash and the config with the owner's folder. Use git freely, but never force a push, never push to main or master")
  expect(p).toContain("Anything that leaves this machine or can't be undone (a push, a message, a deploy) happens only when the task says so; otherwise ask the owner first.")
})

test('T-1538: a container program that fails itself (exit 125, or cannot run) fails the try as other, not tests; a failing test inside stays tests; the program comes from podman info', async () => {
  const cases: { name: string; image: string; res: () => Promise<{ exitCode: number; stdout: string; stderr: string }>; first: string }[] = [
    { name: 'daemon down', image: 'img-a', res: async () => ({ exitCode: 125, stdout: '', stderr: 'Cannot connect to the Docker daemon at unix:///x.sock\nmore' }), first: 'Cannot connect to the Docker daemon' },
    { name: 'image typo', image: 'symcc-imgg', res: async () => ({ exitCode: 125, stdout: '', stderr: 'Error: image not known\n' }), first: 'Error: image not known' },
    { name: 'no program', image: 'img-c', res: async () => { throw new Error('spawn docker ENOENT') }, first: 'spawn docker ENOENT' },
  ]
  for (const c of cases) {
    for (const podmanInfoOk of [false, true]) {
      const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
      const run = w.$.run.bind(w.$)
      let prog = ''
      ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => {
        if (argv[0] === 'podman' && argv[1] === 'info') return Promise.resolve({ exitCode: podmanInfoOk ? 0 : 1, stdout: '', stderr: '' })
        if (argv[1] === 'run') { prog = argv[0]!; return c.res() }
        return run(argv as string[], o as never)
      }
      const [b0, t] = boardWith('auto', ['npm test'])
      const r = await checkAndMerge(w.$, t, WT, { ...b0, container: c.image })
      expect(r.ok).toBe(false)
      expect(r.reason).toBe('other')
      expect(prog).toBe(podmanInfoOk ? 'podman' : 'docker')
      expect(r.detail).toBe(`the test container could not start (${prog}, image ${c.image}): ${c.first}${c.name === 'daemon down' ? ' at unix:///x.sock' : ''}`)
    }
  }
  // a test failing inside the container (its own exit code) is still a failing test
  const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => (argv[1] === 'run' ? Promise.resolve({ exitCode: 1, stdout: '', stderr: 'boom' }) : run(argv as string[], o as never))
  const [b0, t] = boardWith('auto', ['npm test'])
  expect((await checkAndMerge(w.$, t, WT, { ...b0, container: 'img' })).reason).toBe('tests')
})

test('T-1800: a container program the host reports as missing (exit 127, not thrown) stops the merge turn once as other, no test runs; a 127 inside a working container is a failing test', async () => {
  for (const code of [127, 126]) {
    const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
    const run = w.$.run.bind(w.$)
    const seen: string[] = []
    ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => {
      if (argv[0] === 'podman' && argv[1] === 'info') return Promise.resolve({ exitCode: 127, stdout: '', stderr: 'Executable not found in $PATH: "podman"' })
      if (argv[0] === 'docker') { seen.push(argv.slice(0, 2).join(' ')); return Promise.resolve({ exitCode: code, stdout: '', stderr: 'Executable not found in $PATH: "docker"' }) }
      return run(argv as string[], o as never)
    }
    const [b0, t] = boardWith('auto', ['npm test', 'npm run lint'])
    const r = await checkAndMerge(w.$, t, WT, { ...b0, container: 'img-x' })
    expect(r.ok).toBe(false)
    expect(r.reason).toBe('other')
    expect(r.detail).toBe('the test container could not start (docker, image img-x): Executable not found in $PATH: "docker"')
    expect(r.testOutput).toBeUndefined()
    expect(seen).toEqual(['docker version'])
    expect(ranTests(w)).toEqual([])
  }
  // the program is there, but the test command is missing from the image: /bin/sh -c gives 127, a real failing test
  const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: unknown) => (argv[1] === 'run' ? Promise.resolve({ exitCode: 127, stdout: '', stderr: '/bin/sh: npm: not found' }) : run(argv as string[], o as never))
  const [b0, t] = boardWith('auto', ['npm test'])
  const r = await checkAndMerge(w.$, t, WT, { ...b0, container: 'img' })
  expect(r.reason).toBe('tests')
  expect(r.detail).toContain('(exit 127)')
})

test('T-1520: with the container setting a merge test command runs in a container (task folder rw, repo folder ro, same time limit); a failing one still fails with its output; with it empty tests run as before', async () => {
  const seen: { argv: readonly string[]; timeoutMs?: number }[] = []
  const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
  const run = w.$.run.bind(w.$)
  ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: { timeoutMs?: number }) => {
    if (argv[1] === 'run') {
      seen.push({ argv, ...(o?.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}) })
      return Promise.resolve(argv.at(-1) === 'npm run bad' ? { exitCode: 3, stdout: 'bad out', stderr: 'bad err' } : { exitCode: 0, stdout: '', stderr: '' })
    }
    return run(argv as string[], o as never)
  }
  const [b0, t] = boardWith('auto', ['npm test', 'npm run bad'])
  const r = await checkAndMerge(w.$, t, WT, { ...b0, container: 'my-image', test_minutes: 20 })
  expect(r.ok).toBe(false)
  expect(r.reason).toBe('tests')
  expect(r.testOutput).toContain('bad out')
  expect(seen.length).toBe(2)
  const a = seen[0]!.argv
  expect(a.slice(0, 2)).toEqual(['podman', 'run'])
  expect(a.slice(a.indexOf('my-image'))).toEqual(['my-image', '/bin/sh', '-c', 'npm test'])
  const mounts = a.flatMap((x, i) => (a[i - 1] === '-v' ? [x] : []))
  expect(mounts).toEqual([`${WT}:${WT}`, `${ROOT}/.git:${ROOT}/.git:ro`])
  expect(a).toContain('-w')
  expect(a).not.toContain('CLAUDE_CODE_OAUTH_TOKEN')
  expect(seen.map(s => s.timeoutMs)).toEqual([20 * MIN, 20 * MIN])
  expect(ranTests(w)).toEqual([])
  // no container: the command runs on this machine as today
  const w2 = world()
  const [b1, t1] = boardWith('auto', ['npm test'])
  expect((await checkAndMerge(w2.$, t1, WT, b1)).ok).toBe(true)
  expect(ranTests(w2)).toEqual(['/bin/sh -c npm test'])
})

test("T-1543: a merge test's container carries the session label the host's agent containers carry (Node CLI: its run's id; else session.id()), so the session's cleanup removes it", async () => {
  const label = async (agentsSession?: string) => {
    const seen: (readonly string[])[] = []
    const w = world({ answer: args => (args.includes('--git-common-dir') ? ok(`${ROOT}/.git\n`) : undefined) })
    w.$.session = { ...w.$.session, id: async () => 'host-session' }
    if (agentsSession) w.$.agents = { ...w.$.agents, containerSession: agentsSession }
    const run = w.$.run.bind(w.$)
    ;(w.$ as { run: unknown }).run = (argv: readonly string[], o?: { timeoutMs?: number }) => (argv[1] === 'run' ? (seen.push(argv), Promise.resolve({ exitCode: 0, stdout: '', stderr: '' })) : run(argv as string[], o as never))
    const [b0, t] = boardWith('auto', ['npm test'])
    await checkAndMerge(w.$, t, WT, { ...b0, container: 'my-image' })
    return seen[0]!.flatMap((x, i) => (seen[0]![i - 1] === '--label' && x.startsWith('symcc.session=') ? [x] : []))
  }
  expect(await label()).toEqual(['symcc.session=host-session'])
  expect(await label('123-cli-run')).toEqual(['symcc.session=123-cli-run'])
})

// ---------------- T-1878: a git error in the middle of check-and-merge fails the try cleanly ----------------

/** A fake git answer: `git <cmd> --name-only … <base>..<head>` (changedSince's diff, touchedSince's log) fails with exit 128 and "fatal: bad object". */
const badObject = (cmd: 'diff' | 'log') => (args: string[]) => (args.includes(cmd) && args.includes('--name-only') && /^[^.]+\.\.[^.]+$/.test(args.at(-1)!) ? fail('fatal: bad object', 128) : undefined)

/** T-1's worker hands back on an auto board while `git <cmd> --name-only base..head` fails; the task as it ends. */
async function handBackWithBadObject(cmd: 'diff' | 'log') {
  const w = world({ answer: badObject(cmd) })
  const [b] = boardWith('auto', ['npm test'])
  await saveBoard(w.$, b)
  w.put(`${WT}/.git`, 'gitdir: x')
  workers.set('ag1', { task: 'T-1', worktree: WT, branch: 'symcc/T-1', since: T0 })
  await workerFinished(w.$, 'ag1', 'made the change')
  return { w, t: find(await load(w.$), 'T-1')! as BoardTask }
}

for (const [cmd, said] of [['diff', 'git diff --name-only'], ['log', 'git log --name-only']] as const) {
  test(`T-1878: a hand-back whose \`${said} base..head\` fails ends failed with "checking failed", nothing merged, no finishing mark and an empty merge line`, async () => {
    const { w, t } = await handBackWithBadObject(cmd)
    const why = `checking failed: ${said}: fatal: bad object`
    expect(w.calls.some(c => c.includes(` git ${cmd} `) && c.includes('--name-only') && /\s[^.\s]+\.\.[^.\s]+$/.test(c))).toBe(true)
    expect(t.status).toBe('failed')
    expect(t.note).toBe(why)
    const line = t.timeline.at(-1)!
    expect(line.kind).toBe('failed')
    expect(line.reason).toBe('other')
    expect(line.result).toBe(why)
    expect(w.git.main).toBe(M1)
    expect(w.calls.some(c => c.includes('update-ref -m'))).toBe(false)
    expect(finishingSet.has('T-1')).toBe(false)
    expect(t.live?.checking).toBeUndefined()
    expect(lineTasks(w)).toEqual([])
  })
}

test('T-1878: approve while `git diff --name-only base..head` fails answers with that error and keeps the task in review', async () => {
  const w = await inReview({ answer: badObject('diff') })
  const out = await runTool(w.$, 'approve', { task: 'T-1' })
  expect(out).toBe('T-1 was not merged and stays in review: checking failed: git diff --name-only: fatal: bad object. Fix that, then approve it again.')
  expect(find(await load(w.$), 'T-1')!.status).toBe('review')
  expect(w.git.main).toBe(M1)
  expect(lineTasks(w)).toEqual([])
})

/** T-2181: a board whose tasks have the given status and updated_at; check() runs in the driving session with the board on here. */
async function failedReminderWorld(tasks: { status: BoardTask['status']; at: number }[]) {
  const w = world()
  let b = emptyBoard()
  for (const [i] of tasks.entries()) b = addTask(b, { origin: { why: 'a test' }, title: `task ${i + 1}` }, ISO)[0]
  for (const [i, t] of tasks.entries()) b = patchTask(b, `T-${i + 1}`, { status: t.status }, new Date(t.at).toISOString())
  await saveBoard(w.$, b)
  S.driving = true
  S.offHere = false
  S.fresh = false
  const reminders = async () => {
    const from = leadQueue.length
    await check(w.$)
    return leadQueue.slice(from).filter(l => l.startsWith('Reminder:'))
  }
  return { w, reminders }
}
const minAgo = (base: number, m: number) => base - m * 60_000

test('T-2181: a task failed 11 min ago with nothing done is told to the lead once, not again on the next check', async () => {
  const base = Date.now()
  const { reminders } = await failedReminderWorld([{ status: 'failed', at: minAgo(base, 11) }])
  try {
    const first = await reminders()
    expect(first).toHaveLength(1)
    expect(first[0]).toMatch(/^Reminder: T-1 ".*" has failed and nothing was done about it\./)
    expect(await reminders()).toEqual([])
  } finally {
    S.driving = false
  }
})

test('T-2181: only failures over 10 min are told; a new failure of a told task and a now-late one come in one line', async () => {
  const base = Date.now()
  const { w, reminders } = await failedReminderWorld([{ status: 'failed', at: minAgo(base, 11) }, { status: 'failed', at: minAgo(base, 5) }])
  try {
    const first = await reminders()
    expect(first).toHaveLength(1)
    expect(first[0]).toMatch(/^Reminder: T-1 ".*" has failed and nothing was done about it\./)
    expect(first[0]).not.toContain('T-2')
    // T-1 failed again (a new updated_at), and T-2's failure is now 11 min old
    await change(w.$, x => patchTask(patchTask(x, 'T-1', { status: 'failed' }, new Date(minAgo(base, 11) + 1000).toISOString()), 'T-2', { status: 'failed' }, new Date(minAgo(base, 11)).toISOString()))
    const second = await reminders()
    expect(second).toHaveLength(1)
    expect(second[0]).toMatch(/^Reminder: T-1 ".*", T-2 ".*" have failed and nothing was done about them\./)
  } finally {
    S.driving = false
  }
})

test('T-2181: a todo or done task 11 min old gets no failed reminder', async () => {
  const base = Date.now()
  const { reminders } = await failedReminderWorld([{ status: 'todo', at: minAgo(base, 11) }, { status: 'done', at: minAgo(base, 11) }])
  try {
    expect(await reminders()).toEqual([])
  } finally {
    S.driving = false
  }
})
