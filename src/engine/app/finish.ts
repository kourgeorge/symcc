import type { SymccTask } from '../../types'
import { workflowOf, hasCheckStep } from '../core/workflows'
import { CHECKER_ASK_OPTIONS, modeOf, keepNoteTask, noteFilesInUse, noteIndexTasks, doneLine, PREP_NOTE, makeAsk, type Board, type BoardTask, patchTask, putTask, find, workerName, onNotReady, tryLabel, needFilesQuestion, gitAskedLine, DEFAULT_AUTO_RETRIES, onTestFail, intoOf, goneBranchQuestion, goneBranchOptions, withTimeline, timelineEntry, type TimelineAdd, type TimelineFacts, tryEntry, resultEntry, taskWasResult, type TimelineKind, cutLine, reportFile, reportText, endedBy, withEnd, finishedNote, mergedDone, addCommits, waitsForFiles, waitFilesNote, timeLimitOf, outOfTimeNote, checkerOn, docsOnly, checkerOutput, checkerLine, checkerProblems, problemsBlockLines, CHECKER_PROBLEMS_MAX, ANSWER_MAX_CHARS, addTask, taskReports, investigationDone, ANSWERED, shortSha, secretsLeftText, gaveUpTestsText, endedEarlyLine, endedEarlyNote, ENDED_EARLY_NOTE, isUsageLimit, withFailedTests, failedFirst, checkerSendBacks, CHECKER_SEND_BACKS, handBackEnd, checkerAskText, firstProblemOf, CHECKER_MARK, CHECKER_RESULT, firstFailFile, changedFile, RETEST_NOTE, retestNoted } from '../board'
import { repoOf, plainTask, projectGone, taskProject, branchExists, homeBranch, git } from './git'
import { removeWorktree, worktreeDir, taskWork, resetScratch, clearScratch, taskBranch, deleteMergedBranch } from './worktree'
import { publish } from './lead'
import { type BeforeLine, type CheckResult, checkAndMerge, recordCommits, alreadyMerged } from './review'
import { MergeQueueError, type TurnLimit } from './merge-line'
import { timedOutRetryNote } from '../core/test-timeout'
import { apiErrorRetries, apiRetryNote, API_RETRY_PAUSE_MIN } from '../core/failure'
import { withRunTests } from '../core/run-tests'
import { logNeedsFiles } from './evidence'
import { runChecker, checkerName, STOPPED_AGAIN, turnEndWhy } from './checker'
import { S, type Worker, checkerNotReady, movedAway, adoptedCheckers, askedWorkers } from './state'
import { type Host, type HostAgent } from '../host'
import { load, change, now, path, safeWrite } from './store'
import { tellLead, noteForLead } from './tell'
import { sayDone, sayNeedsYou } from './voice'
import { answerTail, optionsVia, popupTied, form, formTail } from './questions'
import { keepSuggestions } from './org-mem'
import { ellipsis, plural } from '../core/text'
import { reportPart } from '../core/scouts'
import { reportBlock } from '../core/reports'
import { type TurnEnd, stopAsked, offAsked, startNext } from './limits'

/**
 * When the branch task `t` merges into (intoOf) no longer exists, the task waits for the owner with
 * a question ("branch feature-x is gone: merge into main instead?"; main is the branch checked out
 * now, see homeBranch) instead of failing, and the lead is told. `when`: the task was about to start,
 * or its work was about to be merged. Returns whether the branch is gone (then nothing else happens).
 * Written only while the task is still as it was (same status and try).
 */
export async function waitIfBranchGone(host: Host, b: Board, t: SymccTask, when: 'start' | 'merge'): Promise<boolean> {
  if (projectGone(t)) return false // an unknown project can't start or merge; taskGitReady says so
  const into = intoOf(t)
  if (await branchExists(host, into, repoOf(t))) return false
  const instead = await homeBranch(host, repoOf(t))
  const question = goneBranchQuestion(into, instead)
  const options = goneBranchOptions(into, instead)
  const asked = await change(host, x => {
    const cur = find(x, t.id)
    if (!cur || cur.status !== t.status || cur.attempts !== t.attempts) return [x, false] as [Board, boolean]
    const line = `${when === 'start' ? 'not started' : 'not merged'}: branch ${into} is gone; asked the owner whether to merge into ${instead} instead`
    return [patchTask(x, t.id, { status: 'waiting', ask: makeAsk('symcc', question, now(), { options }), live: { merge_wait: undefined }, note: 'waiting for you', timeline: withTimeline(cur.timeline, now(), ['not-merged', line, { owner: true }]), ...endedBy(cur, now(), 'asked', `branch ${into} is gone`) }, now()), true] as [Board, boolean]
  })
  if (asked) {
    sayNeedsYou(host, b, t, question)
    tellLead(host, `${t.id} "${t.title}" ${when === 'start' ? "can't start" : "can't be merged"}: the branch it merges into, ${into}, is gone. It now waits for the owner: ${question} An answer of yes moves it to ${instead}; or ${S.N.name} change ${t.id} with merge_into set to an existing branch.`, { urgent: true })
    await publish(host, await load(host))
  }
  return true
}

/** The agents of this session as host.agents.list() reports them; null if the list can't be read. */
export async function agentsNow(host: Host): Promise<HostAgent[] | null> {
  return host.agents.list().catch(() => null)
}

/** T-1029: the hold on drawing the view that workerFinished takes for its task's hand-back; finishTry lets go of it before the check starts. */
export const handBackHolds = new Map<string, () => Promise<void>>()

/** T-428: tasks whose checker was stopped before its verdict (see afterChecker): their checker step starts again once the step that ran it is over. */
export const checkerAgain = new Set<string>()

/** A given-up step of task `t` ended late: when its work reached the branch anyway (`merged`, or else alreadyMerged), landedLate marks it done. */
export async function landIfMerged(host: Host, t: SymccTask, merged: string | undefined, made: readonly string[], kind: 'finish' | 'approve' | 'merge', status: SymccTask['status']) {
  const sha = merged ?? (S.gitState === 'ok' ? await alreadyMerged(host, t).catch(() => null) : null)
  if (sha) await landedLate(host, t, sha, made, kind, status)
}

/**
 * A step of task `t` that was given up as stuck (`kind`: a finished worker's check, an approve or a
 * merge waiting for the owner's files) ended late, and its work reached the branch it merges into
 * (`sha`). While the task is still as the give-up left it (the same try, not yet started again:
 * still `status`, "todo" or "failed" for a finish or merge, still in review for an approve), it is done with
 * that commit and the step's commits (`made`) are recorded. Otherwise the lead is told the work landed,
 * so they can decide. The lead is told once either way.
 */
async function landedLate(host: Host, t: SymccTask, sha: string, made: readonly string[], kind: 'finish' | 'approve' | 'merge', status: SymccTask['status']) {
  const fits = (cur: BoardTask) => cur.attempts === t.attempts && (kind === 'approve' ? cur.status === status : [status, 'todo', 'failed'].includes(cur.status))
  const short = shortSha(sha)
  const into = intoOf(t)
  const r = await change(host, x => {
    const cur = find(x, t.id)
    if (!cur || !fits(cur)) return [x, { done: false, cur }] as [Board, { done: boolean; cur?: BoardTask }]
    const next = mergedDone({ ...cur, runs: addCommits(cur.runs, [...made, sha]) }, sha, 'left as given up', now())
    const line = `${tryLabel(cur)}: its checking and merging was given up as stuck, but it ended late and its work was merged into ${into} (${short}), so it is done`
    return [putTask(x, { ...next, timeline: withTimeline(cur.timeline, now(), ['merged', line, { try: cur.attempts }]) }), { done: true, cur }] as [Board, { done: boolean; cur?: BoardTask }]
  }).catch((e: Error) => {
    tellLead(host, `${t.id} "${t.title}": its given-up checking and merging ended late and its work was merged into ${into} (${short}), but the board could not be updated (${e.message.slice(0, 200)}).`)
    return null
  })
  if (!r) return
  if (r.done) {
    tellLead(host, `✓ ${t.id} "${t.title}" is done after all: its checking and merging was given up as stuck, but it ended late and its work was merged into ${into} (${short}).`, { kind: 'done' })
    if (await removeWorktree(host, t.id, worktreeDir(t.id)).catch(() => false)) await deleteMergedBranch(host, taskBranch(t), into, repoOf(t)).catch(() => false)
    void startNext.pump(host)
    return
  }
  if (r.cur?.status === 'done' && r.cur.merged) return // already found merged (or merged again) and told
  const now_ = r.cur ? `it is now ${r.cur.status}${r.cur.attempts !== t.attempts ? `, on try ${r.cur.attempts}` : ''}` : 'it is no longer on the board'
  tellLead(host, `${t.id} "${t.title}": its checking and merging (${tryLabel(t)}) was given up as stuck, but it ended late and its work was merged into ${into} (${short}) after all. The task moved on meanwhile (${now_}), so I left it as it is: decide whether it is done (then drop the new try) or still needs work.`)
}

/**
 * T-724: the worker handed back its report while commands it started were still running (end.background): its own
 * leftovers are stopped through the host (end.stopBackground; never by name) and a timeline line says so; the try goes on.
 */
async function stopLeftovers(host: Host, t: SymccTask, end: TurnEnd) {
  const running = end.background?.length ?? 0
  if (!running) return
  const stopped = end.stopBackground ? await end.stopBackground().catch(() => 0) : 0
  const cmds = (n: number) => plural(n, 'command')
  const text = stopped >= running ? `stopped ${cmds(stopped)} still running at hand-back` : stopped > 0 ? `stopped ${cmds(stopped)} of ${running} still running at hand-back` : `${cmds(running)} still running at hand-back (could not stop ${running === 1 ? 'it' : 'them'})`
  await change(host, x => {
    const cur = find(x, t.id)
    return cur && cur.status === t.status && cur.attempts === t.attempts ? patchTask(x, t.id, { timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'step', text)) }, now()) : x
  })
}

/**
 * T-411: when the answer's text reads as ended before its work finished (endedEarlyLine), a warning note goes to the
 * task's timeline and the lead's board update. Only a warning: the text check can be wrong, so the try goes on as usual.
 */
async function warnEndedEarly(host: Host, t: SymccTask, answer: string) {
  const line = endedEarlyLine(answer)
  if (!line) return
  const note = endedEarlyNote(t.id, line)
  await change(host, x => {
    const cur = find(x, t.id)
    return cur && cur.status === t.status && cur.attempts === t.attempts ? patchTask(x, t.id, { timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'step', `warning: ${note}`)) }, now()) : x
  })
  tellLead(host, note)
}

/**
 * Patches task `t` (read fresh, inside the change) only if it is still the same try: the same
 * status and try number as when its check began. Returns null when written, else the task as the
 * board has it now ('gone' when it is not on the board any more), and nothing is written.
 */
async function writeIfSame(host: Host, t: SymccTask, patch: (cur: SymccTask) => Partial<BoardTask>): Promise<SymccTask | 'gone' | null> {
  return change<SymccTask | 'gone' | null>(host, x => {
    const cur = find(x, t.id)
    if (!cur) return [x, 'gone']
    if (cur.status !== t.status || cur.attempts !== t.attempts) return [x, cur]
    return [patchTask(x, t.id, patch(cur), now()), null]
  })
}

/**
 * Task `t` was dropped, paused or sent to the owner while its work was checked (result `r`).
 * Its new status and timeline are kept and `line` is added to them; but when the merge already
 * happened, it is done, with a line saying the stop came too late.
 */
async function changedMeanwhile(host: Host, t: SymccTask, b: Board, r: CheckResult, line: TimelineAdd, worktree: string, agentId?: string) {
  const merged = r.ok && !r.review && !!r.merged
  if (!merged && movedAway.has(t.id)) return // the lead moved the task: its own "moved to ..." line is the only one
  const off = offAsked.get(t.id)
  const was = await change(host, x => {
    const cur = find(x, t.id)
    if (!cur) return [x, null] as [Board, null]
    const late = off ? `${off} while it was being merged, too late` : `it was ${cur.status} while being merged, too late`
    const y = merged
      ? patchTask(x, t.id, { status: 'done', note: off ? `merged; ${off} too late to stop it` : `merged; it was ${cur.status} too late to stop it`, merge_main: undefined, test_output: undefined, ...(r.notes?.length ? { research_notes: r.notes } : {}), timeline: withTimeline(cur.timeline, now(), line, tryEntry(t, 'merged', `${late}: the work was already merged, so it stays done`)), ...(cur.attempts === t.attempts && cur.runs?.length ? { runs: withEnd(cur.runs, 'finished', 'merged', true) } : {}) }, now())
      // the stop is already its own line (T-1575): this check's result is not added a second time
      : x
    return [y, cur.status] as [Board, string]
  })
  if (!was) return
  if (!merged) {
    tellLead(host, off ? `${t.id} "${t.title}" was stopped while its work was being checked (${off}); nothing was merged and it is ${was} again, its files kept.` : `${t.id} "${t.title}" was ${was} while its work was being checked; nothing was merged and it stays ${was}.`)
    return
  }
  if (off) {
    sayDone(host, b, t.id)
    if (await removeWorktree(host, t.id, worktree, agentId, true).catch(() => false)) await deleteMergedBranch(host, taskBranch(t), intoOf(t), repoOf(t))
    tellLead(host, `✓ ${t.id} "${t.title}" is merged: ${off} too late, after the merge had already happened, so it is done.`, { kind: 'done' })
    return
  }
  sayDone(host, b, t.id)
  if (await removeWorktree(host, t.id, worktree, agentId, true).catch(() => false)) await deleteMergedBranch(host, taskBranch(t), intoOf(t), repoOf(t))
  tellLead(host, `✓ ${t.id} "${t.title}" is merged: it was ${was} too late, after the merge had already happened, so it is done.`, { kind: 'done' })
}

/**
 * Why a try whose turn ended on an API error or a refusal failed: "the worker's turn ended on an error", or "the model refused: <its explanation>".
 * T-928: when the host knows the session's error (`end.error`), it is said ("… ended on an error: <it>"), and a usage or provider limit is named so.
 */
export const endFailure = (end: TurnEnd): string => turnEndWhy(end, "the worker's turn")

/** What the lead is told when a worker asked a question (ask_owner) and its task now waits for the owner. */
/** Where a plain question says the owner may answer too: on the board, or by writing in the chat app (S.chat). */
const canAnswerNote = (): string => (S.chat ? 'they can reply with their own words' : 'they can also answer on the board')

export const workerQuestionText = (id: string, question: string, options?: readonly string[]) =>
  `${id} is waiting for the owner: ${question}${/[.?!]$/.test(question) ? '' : '.'}${options?.length ? ` Options: ${options.join(' | ')}.` : ''} Answer it yourself only if the owner already clearly said the answer: then ${S.N.name} change ${id} with answer: that answer, and tell the owner what you answered. Otherwise ask the owner in the chat now, plain and short${options?.length ? `, offering the options ${optionsVia(options.length)}, plus "${answerTail()}"` : `, and say ${canAnswerNote()}`}; put their answer into the task with ${S.N.name} change ${id} and answer: their words. If they answer on the board first (a "Meanwhile" line), don't ask again.${popupTied(id)}${formTail(id)}`

/** T-1363: what the lead is told when the change was only secret-looking files and the task waits for the owner. */
export const secretFilesLeadText = (id: string, ask: string) =>
  `${ask} The task now waits for the owner. Ask them in the chat, plain and short (${canAnswerNote()}); put their answer into the task with ${S.N.name} change ${id} with answer: their words, or ${S.N.name} drop ${id}.${formTail(id)}`

/** T-1363: what the lead is told when a task is ready for review. */
export const reviewLeadText = (t: BoardTask, r: CheckResult) =>
  `${r.noVerdict ? `${t.id}: ${r.noVerdict}. ` : ''}${r.untested ? `${r.untested}. ` : ''}${r.secrets?.length ? `${t.id}: ${secretsLeftText(r.secrets)}. ` : ''}${t.id} "${t.title}" is ready for review. The change is on branch ${taskBranch(t)} (folder ${S.N.dir}/worktrees/${t.id}). Show the owner what changed; then ${S.N.name} approve ${t.id} merges it, or ${S.N.name} reject ${t.id} with a reason sends it back to a fresh worker. The owner may also edit the files in that folder first; approve then commits those edits with the task and runs the tests again.${formTail(t.id)}`

/** Whether a report that could not be saved was already told (once per session, so it never floods). */
let reportWarned = false

/**
 * Saves try `t.attempts`'s full final answer to <dir>/reports/<id>-try-<N>.md (through a temp file
 * and a rename, cut at REPORT_MAX_CHARS) and puts its path on the try's run. A failure is told
 * once and never stops the task.
 */
export async function saveReport(host: Host, t: SymccTask, answer: string) {
  if (!answer.trim()) return
  const rel = reportFile(S.N.dir, t.id, t.attempts)
  try {
    await host.run(['mkdir', '-p', path(`${S.N.dir}/reports`)])
    await safeWrite(host, path(rel), reportText(answer), 'the report')
    await change(host, x => {
      const cur = find(x, t.id)
      if (!cur?.runs?.length || cur.attempts !== t.attempts) return x
      const runs = [...cur.runs]
      runs[runs.length - 1] = { ...runs[runs.length - 1]!, report: rel }
      return patchTask(x, t.id, { runs }, now())
    })
  } catch (e) {
    if (reportWarned) return
    reportWarned = true
    const msg = `${t.id}: could not save the worker's report to ${rel} (${(e as Error).message.slice(0, 200)}); the task goes on. Later reports that fail are not told again.`
    host.ui.toast(S.N.toast(msg))
    tellLead(host, msg)
  }
}

/**
 * `gaveUp`: whether workerFinished gave this step up as stuck (it ran over its limit, see finishLimitMs): from
 * then on it merges nothing and writes no outcome. `release` settles at that moment (see inMergeLine).
 * `turn`: stops and restarts its time limit around the merge turn (see checkAndMerge).
 * What happens is decided from what the try recorded on the board (try_question, try_refused) and why its turn ended, never from the hand-back's text (which
 * stays its report, an investigation's answer; it only adds a warning, see warnEndedEarly), in this order: a question (ask_owner) → waiting with it; edits refused
 * as outside the task's files → waiting for those files (nothing merged, even with half-done edits); stopped → failed;
 * an API error or a refusal → failed with the reason; the host saw a background command still running (end.background) with no report → failed (ENDED_EARLY_NOTE);
 * else done (T-724: commands still running at a hand-back with a report are stopped first, see stopLeftovers): checked and merged (an investigation: its answer).
 * Once the try has ended (its outcome written), the folder's .scratch/ throwaway folder is emptied (clearScratch, T-456);
 * not when the task changed meanwhile, was given up, or a checker starts again there.
 */
export async function finishWork(host: Host, agentId: string, w: Pick<Worker, 'task' | 'worktree' | 'branch'>, answer: string, end: TurnEnd = { reason: 'answer' }, gaveUp: () => boolean = () => false, release?: Promise<unknown>, limit?: TurnLimit) {
  const ended = await finishTry(host, agentId, w, answer, end, gaveUp, release, limit)
  // T-1254: a worker that asked the owner is resumed after the answer (same try): keep its .scratch/ (a new try empties it when it starts)
  const asked = !!agentId && askedWorkers.get(w.task)?.agentId === agentId
  if (ended && !gaveUp() && !asked) await clearScratch(host, w.worktree).catch(() => false)
}

/** finishWork's body: true when this try's outcome was written (its folder's .scratch/ may be emptied), false when it was not ours to end. */
export async function finishTry(host: Host, agentId: string, w: Pick<Worker, 'task' | 'worktree' | 'branch'>, answer: string, end: TurnEnd, gaveUp: () => boolean, release?: Promise<unknown>, limit?: TurnLimit): Promise<boolean> {
  const letGo = handBackHolds.get(w.task)
  handBackHolds.delete(w.task)
  try {
    return await finishTryBody(host, agentId, w, answer, end, gaveUp, release, limit, letGo)
  } finally {
    await letGo?.()
  }
}

async function finishTryBody(host: Host, agentId: string, w: Pick<Worker, 'task' | 'worktree' | 'branch'>, answer: string, end: TurnEnd, gaveUp: () => boolean, release: Promise<unknown> | undefined, limit: TurnLimit | undefined, letGo: (() => Promise<void>) | undefined): Promise<boolean> {
  const b = await load(host)
  const t0 = find(b, w.task)
  if (!t0 || t0.status !== 'doing') return false // changed or dropped meanwhile
  // T-1080: its "Done:" line (what the whole task has done so far) is saved on the task, and is in the commit message and the merged update
  const doneNow = doneLine(answer)
  const t = doneNow ? { ...t0, done: doneNow } : t0
  if (doneNow) await change(host, x => (find(x, t.id)?.status === 'doing' ? patchTask(x, t.id, { done: doneNow }, now()) : x)).catch(() => undefined)
  // T-1351: its "Result:" line (done, partial, blocked) is only kept on the task; no status, merge or retry reads it
  const rb = reportBlock(answer)
  const rr = rb?.result === 'done' || rb?.result === 'partial' || rb?.result === 'blocked' ? rb.result : undefined
  if (rr) await change(host, x => (find(x, t.id)?.status === 'doing' ? patchTask(x, t.id, { report_result: rr }, now()) : x)).catch(() => undefined)
  await saveReport(host, t, answer)
  // T-632: its "Learned:" lines are only suggestions for org-mem, kept on the task for the lead (see keepSuggestions)
  await keepSuggestions(host, t.id, answer)
  const summary = cutLine(answer, 600) || '(no summary)'
  // Its time was up: what it handed back is its report; the task fails with its work kept, nothing is merged.
  if (t.live?.wrap_up) {
    const limit = timeLimitOf(b.max_minutes, t)
    // An investigation's hand-back is its answer so far: it still goes to review for the owner to read.
    if (workflowOf(t).end !== 'merge') {
      if (gaveUp()) return false
      await answered(host, t, answer, summary, limit, agentId)
      return true
    }
    if (await writeIfSame(host, t, cur => ({ status: 'failed', note: outOfTimeNote(limit), timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'out-of-time', 'out of time; its work so far is kept in its folder and branch', { reason: 'timeout', by: 'worker', agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), 'timed out', `ran over ${limit} min`) }))) return false
    tellLead(host, `${t.id} "${t.title}": its time (${limit} minutes) was up, so its worker wrote down what it had and handed back, and the task failed. Its work so far is kept in its folder and branch, and its report (${S.N.name} board task ${t.id}); a retry (${S.N.name} retry) continues from there. Or split it, or drop it.`)
    return true
  }
  const q = t.live?.ask
  const need = workflowOf(t).end !== 'merge' ? [] : (t.live?.refused ?? [])
  if (q?.git) {
    // T-1479: a git command the guard refused: the task waits for the owner to allow that exact command. T-1490: the
    // question is already short enough (gitRequestQuestion cuts a long command in the middle, so its reason stays); the
    // line keeps what the worker said, for the next try's Earlier tries table
    const question = q.text.slice(0, 1000)
    const cmd = q.git.command
    if (await writeIfSame(host, t, cur => ({ status: 'waiting', ask: { ...q, text: question, asked_at: now() }, note: 'waiting for you', timeline: withTimeline(cur.timeline, now(), resultEntry(t, 'asked', cutLine(summary, 300), gitAskedLine(cmd), { by: 'worker', agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), 'asked', 'a git command to allow') }))) return false
    // T-2112: once the command is allowed, this same worker can carry on (resumeAsked in change-tool.ts)
    if (host.agents.followUp && agentId) askedWorkers.set(t.id, { agentId, attempts: Number(t.attempts) || 0, worktree: w.worktree, branch: w.branch })
    sayNeedsYou(host, b, t, question)
    tellLead(host, `${question}\nThe task now waits for the owner: Allow saves that exact command for this task, and sends it back to work; Don't allow leaves it refused (then drop it or change the plan). A typed "yes" in chat does not change the guard.${form() ? ` Ask with the ${form()} tool (header ${t.id}, choices Allow | Don't allow): their pick goes in with ${S.N.name} change ${t.id} and answer: "Allow" or "Don't allow"; if they dismiss it, do nothing.` : ` They choose Allow | Don't allow on the board.`}`, { urgent: true })
  } else if (q) {
    // Straight to the owner: the task waits with the question; their answer sends it back to work.
    const question = q.text
    const options = q.options
    if (await writeIfSame(host, t, cur => ({ status: 'waiting', ask: { ...q, text: question.slice(0, 1000), asked_at: now() }, note: 'waiting for you', timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'asked', `worker asked: ${question}`, { by: 'worker', agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), 'asked', 'question') }))) return false
    if (host.agents.followUp && agentId) askedWorkers.set(t.id, { agentId, attempts: Number(t.attempts) || 0, worktree: w.worktree, branch: w.branch })
    sayNeedsYou(host, b, t, question)
    tellLead(host, workerQuestionText(t.id, question, options), { urgent: true })
  } else if (need.length) {
    const question = needFilesQuestion(t.id, need)
    // T-1641: in mode auto the lead decides a file request first; only if it can't does the owner hear of it
    const lead = modeOf(b) === 'auto'
    if (await writeIfSame(host, t, cur => ({ status: 'waiting', ask: makeAsk('symcc', question.slice(0, 1000), now(), { files: need, for_lead: lead }), note: lead ? 'waiting for the lead to decide on files' : 'waiting for you', timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'asked', `worker asked for more files: ${need.join(', ')}`, { by: 'worker', agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), 'asked', 'files outside its list') }))) return false
    // T-2112: once the files are allowed, this same worker can carry on (resumeAsked in change-tool.ts)
    if (host.agents.followUp && agentId) askedWorkers.set(t.id, { agentId, attempts: Number(t.attempts) || 0, worktree: w.worktree, branch: w.branch })
    logNeedsFiles(host, t.id, Number(t.attempts) || 0, need)
    if (lead) {
      tellLead(host, `${question}\nThe task now waits for you, not the owner: decide yourself. If the files fit the task (its tests, a shared file the change needs, docs that describe what it changed), ${S.N.name} change ${t.id} with the wider files in files (that sends it back to work; what the worker already changed is kept), and tell the owner in one line. If they don't make sense or reach outside the task's purpose, narrow the plan with ${S.N.name} change, ${S.N.name} drop it, or ${S.N.name} ask ${t.id} (only then it becomes the owner's question, with "needs you"). The owner can still Allow or Don't allow on the task's page.`, { urgent: true })
    } else {
    sayNeedsYou(host, b, t, question)
    tellLead(host, `${question}\nThe task now waits for the owner, who can allow the files from the board (Allow on its page). If they agree here instead, ${S.N.name} change ${t.id} with the wider files (that sends it back to work; what the worker already changed is kept). Otherwise ${S.N.name} drop it, or change it to a narrower plan that fits its files.${form() ? ` Ask the owner with the ${form()} tool (one question, the header ${t.id}, the choices Allow | Don't allow; they can type their own words): their pick goes in with ${S.N.name} change ${t.id} and answer: "Allow" (the files are added and it goes back to work) or "Don't allow" (then drop it or narrow the plan); if they dismiss the form, do nothing: it stays on the board.` : ''}`, { urgent: true })
    }
  } else if (end.reason === 'aborted') {
    if (await writeIfSame(host, t, cur => ({ status: 'failed', note: 'the worker was stopped', timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'stopped', 'stopped before finishing', { reason: 'stopped' })), ...endedBy(cur, now(), 'stopped', `stopped from ${S.W.app}`) }))) return false
    tellLead(host, `${t.id} "${t.title}": the worker was stopped before finishing.`)
  } else if (end.reason === 'error' || end.reason === 'refusal') {
    const why = endFailure(end)
    const retries = b.auto_retries ?? DEFAULT_AUTO_RETRIES
    if (end.reason === 'error' && !isUsageLimit(end.error) && apiErrorRetries(t, why, retries)) {
      // T-1817: a passing API error: one automatic retry, after a pause (not_before, kept on the board)
      const n = (t.test_tries ?? 0) + 1
      const said = apiRetryNote(n, retries)
      const at = new Date(Date.parse(now()) + API_RETRY_PAUSE_MIN * 60_000).toISOString()
      if (await writeIfSame(host, t, cur => ({ status: 'todo', note: said, test_tries: n, test_output: undefined, not_before: at, api_retried: Number(t.attempts), timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'failed', `${why}; retrying on its own in ${API_RETRY_PAUSE_MIN} min (${n} of ${retries})`, { reason: 'other' })), ...endedBy(cur, now(), 'stopped', why) }))) return false
      noteForLead(`${t.id} "${t.title}": ${said}. Nothing to do.`)
    } else {
    if (await writeIfSame(host, t, cur => ({ status: 'failed', note: why, timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'failed', `${why}; nothing was checked or merged`, { reason: 'other' })), ...endedBy(cur, now(), 'stopped', why) }))) return false
    const limited = end.reason === 'error' && isUsageLimit(end.error)
    tellLead(host, `${t.id} "${t.title}": ${why}, so nothing was checked or merged and the task failed.${limited ? ` This is a usage, login or provider problem: a retry will likely fail the same way until the owner fixes it (or switches models), so tell the owner instead of retrying.` : ''} Its work so far is kept in its folder and branch, and its report (${S.N.name} board task ${t.id}); ${S.N.name} retry ${t.id} starts a fresh try that continues from there. Or change, split or drop it.`)
    }
  } else if (end.background?.length && !answer.trim()) {
    // The host saw a background command of it still running when its turn ended with no report: its work isn't done.
    if (await writeIfSame(host, t, cur => ({ status: 'failed', note: ENDED_EARLY_NOTE, timeline: withTimeline(cur.timeline, now(), resultEntry(t, 'failed', cutLine(summary, 300), `${ENDED_EARLY_NOTE}; nothing was checked or merged`, { reason: 'other', agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), 'stopped', ENDED_EARLY_NOTE) }))) return false
    tellLead(host, `${t.id} "${t.title}": ${ENDED_EARLY_NOTE} (something it started was still running, but ending its turn ends its work), so nothing was checked or merged and the task failed. Its work so far is kept in its folder and branch; ${S.N.name} retry ${t.id} starts a fresh try that continues from there.`)
  } else if (workflowOf(t).end !== 'merge') {
    if (gaveUp()) return false
    await stopLeftovers(host, t, end)
    await warnEndedEarly(host, t, answer)
    await answered(host, t, answer, summary, undefined, agentId)
  } else {
    if (gaveUp()) return false
    await stopLeftovers(host, t, end)
    await warnEndedEarly(host, t, answer)
    if (await waitIfBranchGone(host, b, t, 'merge')) return true
    await change(host, x => (find(x, t.id)?.status === 'doing' && !gaveUp() ? patchTask(x, t.id, { note: PREP_NOTE }, now()) : x))
    const made: string[] = []
    const stop = () => (gaveUp() ? 'given up after running too long' : stopAsked.get(t.id))
    // T-1029: the quick steps of the hand-back are done: the view is drawn once now, before the long check starts
    await letGo?.()
    // The checker setting: a change that is not docs only gets a checker after its prep step, before it joins the merge line (checkerFirst).
    const first = checkerOn(b) && hasCheckStep(workflowOf(t)) ? checkerFirst(host, t, b, w.worktree, made, stop) : undefined
    const r: CheckResult = await checkAndMerge(host, t, w.worktree, b, 'finish', made, stop, false, release, limit, first).catch((e: Error) => ({ ok: false, reason: 'other' as const, detail: `checking failed: ${e instanceof MergeQueueError ? e.message : e.message.slice(0, 300)}` }))
    // T-428: the checker was stopped before its verdict: the task stays "doing" in its checker step, and a new checker starts (restartCheckers)
    if (r.again) return false
    await finishTail(host, t, b, r, made, summary, w.worktree, agentId, gaveUp)
  }
  return true
}

/** The end of a finished try's check (finishWork, or a checker started again after a reload): its commits recorded and its outcome `r` written. */
export async function finishTail(host: Host, t: SymccTask, b: Board, r: CheckResult, made: string[], summary: string, worktree: string, agentId: string | undefined, gaveUp: () => boolean) {
  // Given up meanwhile: the task was already sent back (or found merged); this late outcome is not
  // written over it, unless the work reached the branch after all (landedLate).
  if (gaveUp()) {
    await landIfMerged(host, t, r.merged, made, 'finish', 'doing')
    return
  }
  await recordCommits(host, t.id, made, r.merged, r.size)
  // T-440: the branch it merges into was deleted during the tests, the merge-line wait or the checker: it waits with the "branch is gone" question, its work kept, no failed try
  if (r.gone && (await waitIfBranchGone(host, b, t, 'merge'))) return
  if (r.blocked) await holdForFiles(host, t, b, r, resultEntry(t, 'try-result', cutLine(summary, 300), r.detail, { agent: workerName(S.N.name, t.id) }), worktree, agentId)
  else
    await settle(host, t, b, r, summary, worktree, agentId).catch(async (e: unknown) => {
      // Merged, but the outcome could not be written: the work is on its branch, so it still ends done.
      if (!r.ok || r.review || !r.merged || !(await doneAfterMerge(host, t, r.merged).catch(() => false))) throw e
    })
}

/** The worker's report of task `t`'s current try, cut short (from its report file), for the timeline line. */
export async function reportSummary(host: Host, t: SymccTask): Promise<string> {
  const rel = t.runs?.at(-1)?.report
  const text = rel ? await host.fs.read(path(rel)).catch(() => '') : ''
  return cutLine(text, 600) || '(no summary)'
}

/**
 * T-551: the checker step of task `t` (checkAndMerge's `first`), run once its prep step passed and before it joins
 * the merge line, on its own change in folder `dir`, so checkers of several tasks run side by side. A docs-only change
 * skips it (see docsOnly). Otherwise a checker tries to break it (afterChecker).
 * `restarted`: a checker started again after a reload (see afterChecker).
 */
export const checkerFirst = (host: Host, t: SymccTask, b: Board, dir: string, made: string[], stop: () => string | undefined, restarted = false) => async (changed: readonly string[]): Promise<BeforeLine> => {
  if (docsOnly(changed)) {
    // T-846: the board's Live lanes draw check as skipped once they know this try's commit changed only docs
    await change(host, x => {
      const cur = find(x, t.id)
      const runs = cur?.runs
      if (!cur || !runs?.length) return x
      return patchTask(x, t.id, { runs: runs.map((r, i) => (i === runs.length - 1 ? { ...r, docs_only: true as const } : r)) }, cur.updated_at)
    }).catch(() => undefined)
    return undefined
  }
  const why = stop()
  if (why) return { result: taskWasResult(why) }
  return afterChecker(host, t, b, dir, made, stop, restarted)
}

/**
 * Task `t`'s finished work passed its prep step: a checker tries to break it (runChecker; it has its own time limit, and
 * runs outside the merge line, so the step's limit doesn't count it). OK: undefined, the task joins the merge line
 * (catch up, tests, then review or merge: its tests run once, there). Problems: a result like failing tests, with the
 * checker's report, so settle sends it back to its worker (counting a retry) or fails it; it never joins the line.
 * No verdict (the checker was stopped, ran over its time or didn't start): it joins the line and waits for the owner's
 * review after the tests (`noVerdict`).
 */
export async function afterChecker(host: Host, t: SymccTask, b: Board, dir: string, made: string[], stop: () => string | undefined, restarted = false): Promise<BeforeLine> {
  // the try's commits are saved now, before the checker runs: a reload meanwhile loses `made`, and the checker step started again (checkerStepAgain) only knows the board
  if (!adoptedCheckers.has(t.id)) await recordCommits(host, t.id, made)
  // `restarted` (a checker started again after a reload): a start that fails only because the agent type isn't
  // loaded yet is tried again at the next check, up to MAX_NOT_READY starts; after that it goes to review as below
  const tryLater = () => {
    const misses = checkerNotReady.get(t.id) ?? 0
    if (onNotReady(misses) === 'fail') return false
    checkerNotReady.set(t.id, misses + 1)
    return true
  }
  const c = await runChecker(host, t, b, dir, stop, restarted ? tryLater : undefined)
  const stoppedResult = (why: string): BeforeLine => ({ result: taskWasResult(why) })
  // T-740: symcc stopped this checker (runChecker knows it from symcc's own record of the stop): no verdict, whatever it answered
  if (c.stopped) {
    const why = stop()
    if (why) return stoppedResult(why)
    checkerAgain.add(t.id)
    return { result: { ok: false, again: true, detail: 'the checker was stopped before its verdict; a new checker starts' } }
  }
  // T-428: a checker that only answered "stopped", or that symcc itself stopped, gives no verdict: it found nothing.
  // Its step starts again as after a reload (T-386, restartCheckers), with no retry counted.
  if (c.verdict && 'report' in c.verdict && handBackEnd(c.verdict.report) !== undefined) {
    await unsayProblems(host, t, c.verdict.report)
    const why = stop()
    if (why) return stoppedResult(why)
    checkerAgain.add(t.id)
    return { result: { ok: false, again: true, detail: 'the checker was stopped before its verdict; a new checker starts' } }
  }
  if (c.again) return { result: { ok: false, again: true, detail: `the checker couldn't start yet (${c.why}); tried again at the next check` } }
  checkerNotReady.delete(t.id)
  if (c.verdict?.ok) return undefined
  if (c.verdict && 'report' in c.verdict) return { result: { ok: false, checker: true, reason: 'checker', detail: `the checker found problems: ${cutLine(c.verdict.report, 300)}`, testOutput: checkerOutput(c.verdict.report) } }
  const why = stop()
  if (why) return stoppedResult(why)
  return { noVerdict: `the checker gave no verdict (${c.why ?? 'no answer'})` }
}

/** T-428: task `t`'s "checker found problems" timeline line for `report` (written by runChecker) becomes a no-verdict line, as the checker was only stopped. */
async function unsayProblems(host: Host, t: SymccTask, report: string) {
  await change(host, x => {
    const cur = find(x, t.id)
    if (!cur || cur.attempts !== t.attempts) return x
    void report
    const at = cur.timeline.findLastIndex(h => h.kind === 'checker-problems' && h.try === cur.attempts)
    if (at < 0) return x
    const timeline = [...cur.timeline]
    timeline[at] = timelineEntry('checker', checkerLine(tryLabel(cur), null, STOPPED_AGAIN), cur.timeline[at]!.at ?? now(), { try: cur.attempts, agent: checkerName(S.N.name, t.id) })
    return patchTask(x, t.id, { timeline }, now())
  }).catch(() => undefined)
}

/** The note of an investigation that was answered and waits for the owner to read it. */
export const ANSWERED_NOTE = 'answered; waiting for you to read it'
/** The note of an investigation whose time ran out: what it handed back is its answer so far. */
export const ANSWERED_LATE_NOTE = 'answered (time ran out); waiting for you to read it'

/**
 * Investigation `t`'s worker handed back `answer`: nothing is committed, tested or merged. The answer is
 * kept on the task (cut to ANSWER_MAX_CHARS; the full text is in the report file) and the task waits in
 * review for the owner to read it, in every board mode. Its folder stays as it is for now. `limit`: set when
 * its time ran out (it was told to wrap up), so the answer is only what it had so far.
 */
async function answered(host: Host, t: SymccTask, answer: string, summary: string, limit?: number, agentId?: string) {
  const text = answer.trim() || '(no answer)'
  const kept = ellipsis(text, ANSWER_MAX_CHARS)
  const late = limit !== undefined
  // An errand ends done on its own (nothing for the owner to read first): same end as the owner's Done on an investigation.
  const errand = workflowOf(t).end === 'done'
  if (await writeIfSame(host, t, cur => ({ status: 'review', note: late ? ANSWERED_LATE_NOTE : ANSWERED_NOTE, answer: kept, merge_main: undefined, test_output: undefined, time_ask: undefined, wrap_up: undefined, timeline: withTimeline(cur.timeline, now(), tryEntry(t, 'answered', `answered${late ? ` (time ran out after ${limit} min)` : ''}: ${cutLine(summary, 300)}`, { agent: workerName(S.N.name, t.id) })), ...endedBy(cur, now(), late ? 'timed out' : 'finished', late ? `${ANSWERED}; ran over ${limit} min` : finishedNote({ ok: true, detail: '', answered: true })) }))) return
  if (errand) {
    await endInvestigation(host, t, false, agentId)
    tellLead(host, `${t.id} "${t.title}" (errand) ended${late ? ` (its time of ${limit} minutes ran out, so this is what it had)` : ''}; nothing was merged. The task is marked done because an errand ends on its own, but that does not mean the job was done. Its report (full: ${S.N.name} board task ${t.id}):\n${reportPart(text)}\n\nRead it: if it says the job was done, tell the owner what it did; if it says something was not done, tell the owner and decide the next step (a new errand, or ask them).`)
    return
  }
  tellLead(host, `${t.id} "${t.title}" is answered${late ? ` (its time of ${limit} minutes ran out, so this is its answer so far)` : ''} and waits for the owner to read it (nothing was committed, tested or merged). Its answer (full: ${S.N.name} board task ${t.id}):\n${reportPart(text)}\n\nTell the owner it is ready to read. Then, on the owner's word: ${S.N.name} approve ${t.id} is Done (it ends, nothing merged); ${S.N.name} approve ${t.id} with analyze: true is Analyze by leader (Done, plus a board update asking you to analyze the answer); ${S.N.name} approve ${t.id} with keep_note: true is Keep as a note in repo (also adds a docs task that writes the answer to docs/research/); ${S.N.name} reject ${t.id} with their follow-up question is Ask more (a fresh try).`)
}

/**
 * Task `t`'s try merged `sha`, but settle could not write that: it is marked done now (unless it
 * already is), whatever happened to it meanwhile. Returns whether the board says done afterwards.
 */
async function doneAfterMerge(host: Host, t: SymccTask, sha: string): Promise<boolean> {
  const done = await change(host, x => {
    const cur = find(x, t.id)
    if (!cur) return [x, false] as [Board, boolean]
    if (cur.status === 'done') return [x, true] as [Board, boolean]
    return [putTask(x, mergedDone({ ...cur, runs: addCommits(cur.runs, [sha]) }, sha, 'marked done', now())), true] as [Board, boolean]
  })
  if (done) tellLead(host, `✓ ${t.id} "${t.title}" merged into ${intoOf(t)} (${shortSha(sha)}); it is done.`, { kind: 'done' })
  return done
}

/**
 * Task `t`'s finished work passed its checks, but the owner's files on the branch it merges into
 * are in the way of the merge (`r.blocked`, nothing moved): it waits with merge_wait and a note
 * naming the files ("waiting" after a worker's try; a task in review stays in review). No worker is
 * needed again: the regular check, a retry or an approve only merges it once they are out of the
 * way. The lead is told the first time only (not when it already waited for files). `line` goes
 * into its timeline that first time. Written only while the task is still as it was.
 */
export async function holdForFiles(host: Host, t: SymccTask, b: Board, r: CheckResult, line: TimelineAdd, worktree: string, agentId?: string, quiet = false) {
  const files = r.blocked!
  const note = waitFilesNote(intoOf(t), files)
  const res = await change<SymccTask | 'gone' | boolean>(host, x => {
    const cur = find(x, t.id)
    if (!cur) return [x, 'gone']
    if (cur.status !== t.status || cur.attempts !== t.attempts) return [x, cur]
    const first = !waitsForFiles(cur)
    const status = cur.status === 'review' ? 'review' : 'waiting'
    const y = patchTask(x, t.id, { status, live: { merge_wait: files }, note, ...(first ? { timeline: withTimeline(cur.timeline, now(), line) } : {}), ...endedBy(cur, now(), 'finished', 'waiting for your files') }, now())
    return [y, first]
  })
  if (res === 'gone') return
  if (typeof res !== 'boolean') return changedMeanwhile(host, t, b, r, line, worktree, agentId)
  if (!res) return
  const text = `${t.id} "${t.title}" passed its checks, but its merge into ${intoOf(t)} waits for the owner's files there (${note.replace(/^waiting for your files on \S+: /, '')}). It merges on its own at the next regular check once they are out of the way, with no new worker; ${S.N.name} retry ${t.id} merges it at once. Tell the owner.`
  if (quiet) noteForLead(text)
  else tellLead(host, text)
}

/** T-1079: the outcome of a worker's timeline line when its checker sent it back (the problems are on the checker's own line). */

/** The kind of the timeline entry of a check's result `r`: not finished yet (waits for you, review, files), merged, or failed. */
const resultKind = (r: CheckResult): TimelineKind => (r.blocked || r.ask || r.review ? 'try-result' : r.ok ? 'merged' : 'failed')

/**
 * T-1871: whether failing tests `r` of task `t` are run again with no new worker: its first failing test (a named test, see
 * failedFirst) failed other tasks in the last 7 days, and its branch didn't change that test's file (the file line above the
 * first "(fail)" line, see firstFailFile). No file line, no list of changed files, a checker's report or a time-out: undefined (a new worker).
 * Only once in a row: when the run again (retestNoted) fails too, the next automatic retry is a new worker, so a test that is
 * really broken doesn't use up every retry with no worker try.
 */
async function sharedRetest(host: Host, t: SymccTask, r: CheckResult): Promise<{ what: string; also: string[]; since?: string } | undefined> {
  if (retestNoted(t) || r.checker || r.timedOut !== undefined || !r.command || !r.changed || r.testOutput === undefined) return undefined
  const file = firstFailFile(r.testOutput)
  if (!file || changedFile(r.changed, file)) return undefined
  // this try's failed run as settle is about to write it (failedFirst reads the task's last failed run)
  const run = withFailedTests([{ started: now(), ended: now(), ended_by: 'finished', ended_note: finishedNote(r) }], r.command, r.testOutput)
  const tasks = (await load(host).catch(() => null))?.tasks ?? []
  const first = failedFirst([...tasks.filter(x => x.id !== t.id), { id: t.id, title: t.title, runs: run }], t.id, Date.parse(now()) - 7 * 86400000)
  return first.isTest && first.what && first.also.length ? { what: first.what, also: first.also, ...(first.since ? { since: first.since } : {}) } : undefined
}

/**
 * What happens to task `t` after its work was checked (`r`): back to "todo" for a new try after
 * a conflict or failing tests (while it has tries left), "review" when it waits for the owner,
 * else "done" (merged) or "failed". `summary` is what the worker (or the owner, on approve) said.
 * The lead is told the outcome; the worker's own report is muted (T-1173), so it reads it with board task T-n.
 * A merge the owner approved (`approved`) wakes nobody: it waits as a "Meanwhile" line.
 */
export async function settle(host: Host, t: SymccTask, b: Board, r: CheckResult, summary: string, worktree: string, agentId?: string, approved = false, mergedBy?: 'approved', mergeBy?: 'you' | 'lead' | 'symcc') {
  const fromMerge = mergeBy !== undefined
  // T-736: an approve (or the merge once the owner's files are out of the way) is not a try of its own: its line keeps no fail reason
  // T-1079: its line names who started it: the owner's approve, the lead's move to tests, or symcc's own merge (no actor)
  // T-1871: a merge tests' run again (retestNoted) counts as a try, so its failed line keeps the reason
  const facts: TimelineFacts = { ...(mergeBy ? { by: mergeBy } : { agent: workerName(S.N.name, t.id) }), ...(r.reason && (!fromMerge || retestNoted(t)) ? { reason: r.reason } : {}), ...(resultKind(r) === 'merged' && !r.earlier ? { how: mergedBy ?? 'own' } : {}) }
  // T-1079: a checker's problems are on the checker's own timeline line (runChecker), not repeated in the worker's result
  const line: TimelineAdd = resultEntry(t, resultKind(r), cutLine(summary, 300), r.checker ? CHECKER_RESULT : r.detail, facts)
  // Every write below reads the task again and is skipped when it was dropped, paused or changed meanwhile.
  // A finished worker's try ends with the check's outcome (an approve is not a try: its task is in review, so nothing is set).
  const write = async (patch: (cur: SymccTask) => Partial<BoardTask>) => {
    // T-721: a try that failed a test command keeps that command and the failing tests' names on its run (for the stats)
    const ended = (cur: SymccTask, p: Partial<BoardTask>) => {
      const e = endedBy(cur, now(), 'finished', finishedNote(r))
      const failedRuns = e.runs && !r.ok && !r.checker && r.command && r.testOutput !== undefined ? withFailedTests(e.runs, r.command, r.testOutput) : e.runs
      // T-1358: the try's test run (which test sets ran or were skipped) is saved on it; an approve's rerun goes on the try it approves
      const runs = withRunTests(failedRuns ?? p.runs ?? (r.tests ? cur.runs : undefined), r.tests)
      return runs ? { runs } : {}
    }
    const moved = await writeIfSame(host, t, cur => { const p = patch(cur); return { ...p, ...ended(cur, p) } })
    if (moved && moved !== 'gone') await changedMeanwhile(host, t, b, r, line, worktree, agentId)
    return !moved
  }
  if (r.ask) {
    // The change was only files whose names look like secrets (see checkAndMerge): nothing merged, the task waits for the owner.
    const ask = r.ask
    const moved = await writeIfSame(host, t, cur => ({ status: 'waiting', ask: makeAsk('symcc', ask.slice(0, 1000), now()), note: 'waiting for you', merge_main: undefined, test_output: undefined, timeline: withTimeline(cur.timeline, now(), line), ...endedBy(cur, now(), 'asked', 'only secret-looking files') }))
    if (moved) {
      if (moved !== 'gone') await changedMeanwhile(host, t, b, r, line, worktree, agentId)
      return
    }
    sayNeedsYou(host, b, t, ask)
    tellLead(host, secretFilesLeadText(t.id, ask), { urgent: true })
    return
  }
  if (r.review) {
    if (!(await write(cur => ({ status: 'review', note: `ready for review: ${r.noVerdict ? `the tests passed, but ${r.noVerdict}` : 'the checks passed'}, nothing merged yet${r.untested ? ` (${r.untested})` : ''}`, merge_main: undefined, test_output: undefined, timeline: withTimeline(cur.timeline, now(), line) })))) return
    tellLead(host, reviewLeadText(t, r))
    return
  }
  // T-996: the checker sent it back for the 2nd time (or more): no new try on its own; it waits for the owner with one question
  const sentBack = r.checker && r.testOutput !== undefined ? checkerSendBacks(find(await load(host), t.id) ?? t) : 0
  if (sentBack >= CHECKER_SEND_BACKS) {
    const output = r.testOutput!
    const ask = checkerAskText(t.id, sentBack, firstProblemOf(output.slice(CHECKER_MARK.length)))
    // T-1657: in mode auto the lead decides first (Keep fixing); only Merge as is or Drop need the owner
    const lead = modeOf(b) === 'auto'
    const moved = await writeIfSame(host, t, cur => ({ status: 'waiting', ask: makeAsk('symcc', ask, now(), { options: [...CHECKER_ASK_OPTIONS], for_lead: lead }), note: lead ? 'waiting for the lead (checker sent it back twice)' : 'waiting for you', merge_main: undefined, test_output: output, timeline: withTimeline(cur.timeline, now(), line), ...endedBy(cur, now(), 'asked', 'sent back by the checker twice') }))
    if (moved) {
      if (moved !== 'gone') await changedMeanwhile(host, t, b, r, line, worktree, agentId)
      return
    }
    if (lead) {
      const problems = checkerProblems(output.slice(CHECKER_MARK.length).replace(/^[^\n]*\n/, ''), Infinity)
      const list = problems.length ? `\nThe checker's problems:\n${problems.slice(0, CHECKER_PROBLEMS_MAX).map(p => `- ${p}`).join('\n')}` : ''
      tellLead(host, `${t.id} "${t.title}" was sent back by the checker twice.${list}\nThe task now waits for you, not the owner: decide yourself. To go on, ${S.N.name} change ${t.id} with answer: "Keep fixing" (one more try with the checker's report; the count starts over). If you think it should Merge as is or be dropped, hand it to the owner with ${S.N.name} ask ${t.id}: only the owner decides those two.`, { urgent: true })
      return
    }
    sayNeedsYou(host, b, t, ask)
    tellLead(host, `${ask}. The task now waits for the owner. Ask them in the chat, plain and short (${canAnswerNote()}); put their answer into the task with ${S.N.name} change ${t.id} with answer: their words (Merge as is moves it on to the tests with no checker; Keep fixing starts one more try with the checker's report; Drop drops it).${formTail(t.id)}`, { urgent: true })
    return
  }
  const retries = b.auto_retries ?? DEFAULT_AUTO_RETRIES
  const tries = t.test_tries ?? 0
  // A clash with the branch it merges into is one normal failed try (T-548): the merge line keeps that branch still
  // during a turn, so the clash is real. Like failing tests it uses one auto retry; the new worker merges that branch in first.
  if (r.conflict && onTestFail(t, retries) === 'retry') {
    const note = `conflicts with the latest ${intoOf(t)}; a new try will merge it in (${tries + 1} of ${retries})`
    if (!(await write(cur => ({ status: 'todo', note, test_tries: tries + 1, test_output: undefined, merge_main: true, timeline: withTimeline(cur.timeline, now(), line) })))) return
    noteForLead(`${t.id} "${t.title}" conflicts with the latest ${intoOf(t)}; retrying on its own, the new try merges it in first (${tries + 1} of ${retries}). Nothing to do.`)
    return
  }
  if (r.testOutput !== undefined && onTestFail(t, retries) === 'retry') {
    // T-1871: its first failing test also failed other tasks this week and the branch didn't change that test's file:
    // likely a shared break, not this task's change, so its merge tests run again with no new worker (still one automatic retry).
    // It goes back to "todo" with the note (RETEST_NOTE) and the pump runs them (retestNow), so a reload meanwhile loses nothing.
    const again = await sharedRetest(host, t, r)
    if (again) {
      const note = `${RETEST_NOTE} (${again.what} also failed ${again.also.join(', ')}; ${tries + 1} of ${retries})`
      if (!(await write(cur => ({ status: 'todo', note, test_tries: tries + 1, test_output: r.testOutput, merge_main: undefined, timeline: withTimeline(cur.timeline, now(), line) })))) return
      const since = again.since ? ` since ${again.since.slice(0, 10)}` : ''
      tellLead(host, `${t.id} "${t.title}" failed its tests (test: ${again.what}); its branch didn't change that test's file, so its merge tests run again with no new worker (${tries + 1} of ${retries}). it also failed ${again.also.join(', ')}${since}: likely not this task's change. Add one fix task now; the other tasks can wait on it.`)
      void startNext.pump(host).catch(() => undefined)
      return
    }
    // Don't fail yet: a new worker gets the failing test output (or the checker's report) and fixes it.
    // T-547: tests that ran out of time fail the same way; the note says so (and to raise test_minutes if they are just slow).
    const note = r.timedOut !== undefined ? timedOutRetryNote(r.timedOut, tries + 1, retries) : `${r.checker ? 'the checker found problems' : 'tests failed'}; a new try will fix them (${tries + 1} of ${retries})`
    if (!(await write(cur => ({ status: 'todo', note, test_tries: tries + 1, test_output: r.testOutput, merge_main: undefined, timeline: withTimeline(cur.timeline, now(), line) })))) return
    // T-1587: name the first failing test (or command) and say when other tasks failed on it in the last 7 days
    const first = r.checker ? undefined : failedFirst((await load(host)).tasks, t.id, Date.parse(now()) - 7 * 86400000)
    const which = first?.what ? ` (${first.isTest ? 'test' : 'command'}: ${first.what})` : ''
    const also = first?.also.length ? `it also failed ${first.also.join(', ')}${first.since ? ` since ${first.since.slice(0, 10)}` : ''}: likely not this task's change` : ''
    // T-1771, T-1859: failing in 1 or more other tasks too is a shared break: the lead acts on it now, not as a Meanwhile line
    const shared = (first?.also.length ?? 0) >= 1
    const tail = shared ? `${also}. Add one fix task now; the other tasks can wait on it.` : 'Nothing to do.'
    const text = `${t.id} "${t.title}" ${r.checker ? 'was sent back by the checker' : r.timedOut !== undefined ? `ran out of time in its tests (${r.timedOut} min)` : 'failed its tests'}${which}; retrying on its own (${tries + 1} of ${retries}). ${tail}`
    if (shared) tellLead(host, text)
    else noteForLead(text)
    return
  }
  const detail = r.conflict ? `conflicts with the latest ${intoOf(t)} (after ${tries} automatic ${tries === 1 ? 'retry' : 'retries'})` : r.detail
  const done = resultEntry(t, resultKind(r), cutLine(summary, 300), r.checker ? CHECKER_RESULT : detail, facts)
  if (!(await write(cur => ({ status: r.ok ? 'done' : 'failed', note: detail.slice(0, 300), merge_main: undefined, failed_on: r.conflict ? 'clash' as const : undefined, test_output: r.testOutput, timeline: withTimeline(cur.timeline, now(), done), ...(r.ok && r.notes?.length ? { research_notes: r.notes } : {}), ...(r.ok && cur.status === 'waiting' && cur.attempts === t.attempts && cur.runs?.length ? { runs: withEnd(cur.runs, 'finished', 'merged', true) } : {}) })))) return
  if (r.ok) sayDone(host, b, t.id)
  // Merged: its folder goes, then its branch, only when all its work is in the branch it merged into (deleteMergedBranch), so nothing is lost.
  if (r.ok && (await removeWorktree(host, t.id, worktree, agentId, true))) await deleteMergedBranch(host, taskBranch(t), intoOf(t), repoOf(t))
  const triesText = `${tries} of ${retries} automatic ${retries === 1 ? 'try' : 'tries'} used`
  const lastFirst = !r.ok && r.testOutput !== undefined && !r.checker ? failedFirst((await load(host).catch(() => b)).tasks, t.id, Date.parse(now()) - 7 * 86400000) : undefined
  const alsoFailed = lastFirst?.what && lastFirst.also.length ? `\nIts first failing ${lastFirst.isTest ? 'test' : 'command'} (${lastFirst.what}) also failed in ${lastFirst.also.join(', ')}${lastFirst.since ? ` since ${lastFirst.since.slice(0, 10)}` : ''}: likely not this task's change. Add one fix task now; the other tasks can wait on it.` : ''
  const gaveUp = r.testOutput !== undefined && !r.checker ? `\nIt already had ${tries} automatic ${tries === 1 ? 'retry' : 'retries'}. The last test run: ${gaveUpTestsText(r.testOutput)}${alsoFailed}` : ''
  if (!r.ok && r.checker && r.testOutput !== undefined) {
    // T-1085: symcc's own sentences first (what happened and why), then the checker's Problems list under its own heading
    const report = r.testOutput.replace(/^[^\n]*\n/, '')
    const who = checkerName(S.N.name, t.id)
    const all = checkerProblems(report, Infinity)
    const list = all.slice(0, CHECKER_PROBLEMS_MAX)
    const n = all.length
    const more = n > list.length ? `\n- … and ${n - list.length} more (see the task page)` : ''
    const block = n ? [] : problemsBlockLines(report, Infinity)
    const shown = n ? list : block.slice(0, CHECKER_PROBLEMS_MAX)
    const more2 = n ? more : block.length > shown.length ? `\n- … and ${block.length - shown.length} more (see the task page)` : ''
    const count = n || block.length
    const problems = shown.length ? `Problems:\n${shown.map(p => `- ${p}`).join('\n')}${more2}` : `Problems:\n- ${firstProblemOf(report).replace(/^…\s*/, '')}`
    tellLead(host, `✗ ${t.id} "${t.title}" not merged. Its checker (${who}) — an agent that tries to break each change before it merges — found ${count > 1 ? `${count} problems` : 'a problem'}. No automatic tries left (${triesText}).\nChecker ${who}'s report (try ${t.attempts}):\n${problems}\nThe full report is on the task page.`)
    return
  }
  // T-1080: the merged update says what the whole task did (its worker's "Done:" line, kept on the task)
  const doneSaid = r.ok ? (find(await load(host).catch(() => b), t.id) as BoardTask | undefined)?.done : undefined
  const doneNote = doneSaid ? ` Done: ${doneSaid}` : ''
  if (r.ok && (approved || (!r.untested && !r.secrets?.length))) return tellLead(host,`✓ ${t.id} "${t.title}" ${r.detail}.${doneNote}`, { kind: 'done' })
  tellLead(host, r.ok ? `✓ ${t.id} "${t.title}" ${r.detail}.${doneNote}${r.untested ? ` ${r.untested}: add a test task, or ask the owner.` : ''}` : `✗ ${t.id} "${t.title}" was not merged: ${detail}${gaveUp}`)
}

/** How the last Approve, Done, Keep as a note or Merge now of each task ended: 'merged', 'done' (an investigation's Done), or 'failed'. */
export const outcomes = new Map<string, 'merged' | 'done' | 'failed'>()
/** The full answer of investigation `t`: its latest saved report (and that file), else the answer kept on the task. */
export async function fullAnswer(host: Host, t: BoardTask): Promise<{ text: string; file?: string }> {
  const last = taskReports(t).at(-1)
  const text = last ? await host.fs.read(path(last.file)).then(x => String(x), () => null) : null
  return text?.trim() ? { text: text.trim(), file: last!.file } : { text: t.answer?.trim() ?? '', ...(last ? { file: last.file } : {}) }
}

/** Every try's report file of `t` (oldest first), with `latest` (the one the full answer was read from) too. */
const everyReport = (t: BoardTask, latest?: string): string[] => [...new Set([...taskReports(t).sort((a, b) => a.try - b.try).map(r => r.file), ...(latest ? [latest] : [])])]

/** The one board update Analyze by leader sends: the owner asks the lead to analyze `t`'s answer, in `reports` (oldest first). */
export const analyzeText = (t: Pick<BoardTask, 'id' | 'title'>, reports: readonly string[]): string =>
  `The owner asked you to analyze ${t.id}'s answer (${t.title}). ${reports.length ? `Its report${reports.length > 1 ? 's' : ''}: ${reports.join(', ')}` : `No report was saved; read it with ${S.N.name} board task ${t.id}`}. Decide what follows.`

/**
 * Done on answered investigation `t`: it ends done (note "answered"), nothing merged. Its folder's uncommitted
 * changes are its own scratch edits (a switch to an investigation is refused while the folder holds a change
 * try's work), so they are thrown away, and the folder is removed. Its branch is deleted too (with -D), unless it has
 * commits its target branch doesn't have (from an earlier change try): then it is kept and the lead is told. With `keepNote` (Keep as a
 * note) a new small docs task is added too, made by the owner as a follow-up of `t`, that writes
 * docs/research/<topic>.md from the saved answer and merges as usual. With `analyze` (Analyze by leader) it ends like
 * Done and the lead gets one board update asking it to analyze the answer, naming its report(s).
 */
export async function endInvestigation(host: Host, t: BoardTask, keepNote: boolean, handBackFrom?: string, analyze = false): Promise<string> {
  const full = keepNote || analyze ? await fullAnswer(host, t) : { text: '' }
  // T-1196: a project that left the table has no repo to look in: its branch is left alone
  const merge_into = keepNote && !plainTask(t) && !projectGone(t) ? await homeBranch(host, repoOf(t)) : undefined
  // notes already written: a new note never overwrites one (it gets -2, -3… instead)
  // (looked up where the note task is worked on: the task's project repo, else the board folder)
  const notes = keepNote ? (await Promise.resolve().then(() => host.fs.list(taskProject(t) !== undefined && !projectGone(t) ? `${repoOf(t)}/docs/research` : path('docs/research'))).catch(() => [])).map(f => `docs/research/${f.name}`) : []
  const added = await change(host, x => {
    if (!keepNote) return [investigationDone(x, t.id, now()), undefined] as [Board, BoardTask | undefined]
    const [y, n] = addTask(x, { ...keepNoteTask(find(x, t.id) ?? t, full.text, everyReport(find(x, t.id) ?? t, full.file), [...notes, ...noteFilesInUse(x)]), after: noteIndexTasks(x), merge_into, ...(t.project ? { project: t.project } : {}) }, now(), S.N.dir)
    return [investigationDone(y, t.id, now(), n.id), n] as [Board, BoardTask | undefined]
  })
  const branch = taskBranch(t)
  await resetScratch(host, t.id).catch(() => undefined)
  const { commits } = await taskWork(host, t).catch(() => ({ commits: null }))
  const keep = commits !== 0
  const what = commits === null ? `git could not tell whether it has commits ${intoOf(t)} doesn't have` : `it has ${plural(commits, 'commit')} from an earlier change try that ${intoOf(t)} doesn't have`
  const kept = keep ? ` Its branch ${branch} was kept: ${what}. Delete it by hand once that work is not needed.` : ''
  if ((await removeWorktree(host, t.id, worktreeDir(t.id), handBackFrom, handBackFrom !== undefined).catch(() => false)) && !keep && !plainTask(t) && !projectGone(t)) await git(host, ['branch', '-D', branch], repoOf(t))
  if (analyze) tellLead(host, analyzeText(t, everyReport(t, full.file)) + kept)
  else if (kept) tellLead(host, `${t.id} "${t.title}" is done.${kept}`)
  void startNext.pump(host)
  outcomes.set(t.id, 'done')
  if (analyze) return `${t.id} done: the answer was read; nothing was merged. The lead was asked to analyze its answer${kept ? `.${kept}` : ''}`
  if (!added) return `${t.id} done: the answer was read; nothing was merged${kept ? `.${kept}` : ''}`
  return `${t.id} done: the answer was read; nothing was merged. Added ${added.id} "${added.title}": it writes ${added.files[0]} from the answer and merges as usual${kept ? `.${kept}` : ''}`
}
