// The lead's change and drop tools (runTool in tools.ts dispatches to them) and the helpers they share with add and ask.
import type { SymccTask } from '../../types'
import { markFromBoard, priorityError, allowFiles, refuseFiles, filesRefusedText, filesAllowedText, gitAllowedText, gitRefusedText, askedGit, type BoardTask, STATUS_WORD, find, checkRole, badAfter, badAfterText, stashTask, failedOnClash, patchTask, putTask, promoteTask, changeLines, withTimeline, type TimelineAdd, parseGoneBranch, saysMergeInstead, type Board, localOffset, endedBy, freshTry, withoutOpenRun, stopEnd, changeRestartWhy, changedFields, addDetailsText, noteAddedLine, STEER_TEXT, noteSteeredLine, ANSWER_TEXT, ANSWER_SAME_WORKER_LINE, FILES_ALLOWED_TEXT, GIT_ALLOWED_TEXT, ALLOWED_SAME_WORKER_LINE, reopenAsked, tryEntry, handedBack, detailsBothRefusal, detailsTooLong, dayOf, kindFor, checkKind, modeOf, isCheckerAsk, parseCheckerAnswer, CHECKER_ASK_OPTIONS, waitsForLead } from '../board'
import { plainTask, changeNeedsProject, repoOf, branchExists, branchList, homeBranch, projectNames, projectGone, projectRefusal } from './git'
import { taskBranch, removeWorktree, worktreeDir, taskWork, resetScratch } from './worktree'
import { loadRoles } from './roles'
import { workflowOf, workflowOfKind } from '../core/workflows'
import { loadKinds } from './kinds'
import { S, onHere, workers, hasWorker, askedWorkers, stopped, finishing } from './state'
import { debriefing } from './debrief'
import type { Host } from '../host'
import { load, change, now } from './store'
import { tellLead } from './tell'
import { pump, checkingNow, CHECKING_TEXT, mergingNow, MERGING_TEXT } from './workers'
import { stopAsked } from './limits'
import { stopWorker, stopTask, unclaimIfQueued } from './board-mode'
import { answerOvertime, sameTryTime } from './cleanup'
import { haltChecker } from './checker'
import { moveStage } from './move'
import { sendToDriver, anotherDrives } from './driver-requests'
import { boardAnswered } from './questions'
import { clean } from '../core/text'
import { asksAllow } from '../core/questions'
import { withOwnerAnswer } from '../core/lead-notes'
import { backlogMovedText } from '../core/run-now'
import { type In, str, list, taskOrThrow } from './tool-args'

/** T-1079: a timeline line the lead's change or question wrote is the lead's ("lead: ..."); the owner's answer stays the owner's. */
export const leadLine = (l: TimelineAdd, board = false): TimelineAdd => (l[0] === 'answer' ? (board ? [l[0], l[1], { ...l[2], from: 'board' }] : l) : [l[0], l[1], { ...l[2], by: 'lead' }])
/** T-1529: ids whose change answer comes from the board (answerTask), so its answer line says `from: 'board'`. */
export const boardAnswering = new Set<string>()
// Left on purpose without waitsForLead: no status check here, since patchTask keeps `ask` when a task leaves
// "waiting", and the answer's wording must stay the same for such a task.
const askedLead = (t: BoardTask) => !!t.ask?.for_lead && !boardAnswering.has(t.id)
const leadLines = (ls: TimelineAdd[], id: string): TimelineAdd[] => ls.map(l => leadLine(l, boardAnswering.has(id)))

/** T-1529: board `next` (made from `prev`), with `from: 'board'` on the task's new answer lines when the owner pressed it on the board. */
function fromBoard(next: Board, prev: Board, id: string, onBoard: boolean): Board {
  const cur = find(next, id)
  if (!onBoard || !cur) return next
  return patchTask(next, id, { timeline: markFromBoard(cur.timeline, (find(prev, id)?.timeline ?? []).length) }, now(), S.N.dir)
}

/** T-2112: how resumeAsked sends a waiting task back to the worker that asked. */
type Resume = {
  /** what the worker is sent */
  text: string
  /** why the try went on (its restart's why) */
  why: string
  /** the rest of the board change (the answer, the allowed files or command), made in the same change; it may throw (nothing is sent) */
  apply: (x: Board, cur: BoardTask) => Board
  /** the timeline lines of the change */
  lines: (cur: BoardTask) => TimelineAdd[]
}

/**
 * T-1244, T-2112: waiting task `t` goes back to the worker that asked (a question, files outside its list, a git
 * command), when it can still be reached: its agent is known from this session (askedWorkers), it is not running or
 * stopped, the host can message a finished agent with a turn in which it can work (not followUpReadsOnly), and the
 * board runs work here. The same try goes on, and true is answered. T-1253: the board change is written first, then
 * `r.text` is sent; a send that fails, or one the host says was not delivered, undoes the change (so there is never
 * more than one worker on the task) and false is answered: the caller then takes its old path (a new worker).
 */
async function resumeAsked($: Host, t: BoardTask, r: Resume): Promise<boolean> {
  const askedBy = askedWorkers.get(t.id)
  const follow = $.agents.followUp
  if (!askedBy || !follow || $.agents.followUpReadsOnly || t.status !== 'waiting') return false
  if (askedBy.attempts !== (Number(t.attempts) || 0) || stopped.has(askedBy.agentId) || debriefing(askedBy.agentId) || hasWorker(askedBy.agentId)) return false
  // A paused board, or symcc turned off here, starts no work: the old path (task back to todo).
  const boardNow = await load($)
  if (modeOf(boardNow) === 'paused' || !onHere(boardNow)) return false
  askedWorkers.delete(t.id)
  let before: BoardTask | null = null
  let resumed = false
  try {
    const at = now()
    resumed = await change($, x => {
      const cur = find(x, t.id)
      const runs = cur?.status === 'waiting' ? reopenAsked(cur.runs, askedBy.agentId, at) : null
      if (!cur || !runs) return [x, false] as [Board, boolean]
      const y = r.apply(x, cur)
      before = cur
      const last = runs.at(-1)!
      const restarts = (last.restarts ?? []).map((s, i, all) => (i === all.length - 1 ? { ...s, why: r.why } : s))
      // the owner's added minutes and an open "more time?" question stay (liveFor drops them on a status change)
      const p: Partial<BoardTask> = { status: 'doing', note: 'worker on it', live: { session: S.me, phase: 'worker', ...sameTryTime(cur.timeline, cur.attempts, at) }, runs: [...runs.slice(0, -1), { ...last, restarts }] }
      return [patchTask(y, t.id, { ...p, timeline: withTimeline((find(y, t.id) ?? cur).timeline, at, ...r.lines(cur)) }, at, S.N.dir), true] as [Board, boolean]
    })
  } catch {
    resumed = false // nothing was sent: the old path
  }
  if (!resumed) return false
  workers.set(askedBy.agentId, { task: t.id, worktree: askedBy.worktree, branch: askedBy.branch, since: Date.now() })
  try {
    const sent = await follow(askedBy.agentId, r.text)
    if ((sent as { isDelivered?: unknown } | null | undefined)?.isDelivered === false) throw new Error('the host did not deliver it')
    return true
  } catch {
    // undo: the worker is not running this task, the board goes back to how it was, the old path starts a new worker
    workers.delete(askedBy.agentId)
    const prev = before as BoardTask | null
    if (prev) {
      try {
        // the task exactly as it waited (its ask and live too, which a patch back to waiting would drop), so the old path finds the request
        await change($, x => {
          const cur = find(x, t.id)
          return cur && cur.status === 'doing' && cur.attempts === prev.attempts ? putTask(x, { ...prev, updated_at: now() }) : x
        })
      } catch {
        // the old path still rewrites the task
      }
    }
    return false
  }
}

/**
 * The owner pressed Allow on a waiting task's file request: its files grow and it goes back to work, in one change.
 * From the board (`onBoard`), the lead hears of it now (T-968: it may be waiting on it): as the answer of its open
 * pop-up for this task if there is one (boardAnswered; the board update only if that pop-up ends without a result),
 * else as a board update. From the lead's own pop-up, its tool result already says so, so nothing more is sent.
 */
export async function allowAskedFiles($: Host, id: string, onBoard: boolean): Promise<string> {
  const t = find(await load($), id) as BoardTask | undefined
  const git = askedGit(t)
  // T-2112: the worker that asked carries on when it can (resumeAsked); else a new worker on the same try (T-2111)
  const asked = t?.ask?.files ?? []
  const same = t && (await resumeAsked($, t, {
    text: git ? GIT_ALLOWED_TEXT(git) : FILES_ALLOWED_TEXT(asked),
    why: git ? 'git command allowed' : 'files allowed',
    apply: x => fromBoard(allowFiles(x, id, now(), S.N.dir), x, id, onBoard),
    lines: cur => [tryEntry(cur, 'stage', ALLOWED_SAME_WORKER_LINE)],
  }))
  if (same) {
    void pump($)
    const say = git ? gitAllowedText(id, git.trim()) : filesAllowedText(id, asked)
    if (onBoard) tellOnce(id, 'Allow', () => tellLead($, say))
    return `${id}: ${git ? `git command allowed (${git.trim()})` : `files allowed (${asked.join(', ')})`}; the same worker carries on (no new worker)`
  }
  askedWorkers.delete(id)
  const files = await change($, x => [fromBoard(allowFiles(x, id, now(), S.N.dir), x, id, onBoard), (find(x, id) as BoardTask | undefined)?.ask?.files ?? []] as [Board, string[]])
  void pump($)
  if (git) {
    if (onBoard) tellOnce(id, 'Allow', () => tellLead($, gitAllowedText(id, git.trim())))
    return `${id}: git command allowed (${git.trim()}); back to work`
  }
  if (onBoard) tellOnce(id, 'Allow', () => tellLead($, filesAllowedText(id, files)))
  return `${id}: files allowed (${files.join(', ')}); back to work`
}

/**
 * The owner pressed Don't allow on a waiting task's file request: it keeps waiting, and the lead is told now (drop it
 * or narrow the plan). From the board (`onBoard`), an open pop-up of the lead's for this task takes the answer instead.
 */
export async function refuseAskedFiles($: Host, id: string, onBoard = false): Promise<string> {
  const git = askedGit(find(await load($), id))
  if (git) {
    await change($, x => fromBoard(refuseFiles(x, id, now()), x, id, onBoard))
    const say = () => tellLead($, gitRefusedText(id, git.trim()))
    if (onBoard) tellOnce(id, "Don't allow", say)
    else say()
    return `${id}: git command not allowed; the lead will drop it or change the plan`
  }
  const files = await change($, x => [fromBoard(refuseFiles(x, id, now()), x, id, onBoard), (find(x, id) as BoardTask | undefined)?.ask?.files ?? []] as [Board, string[]])
  const tell = () => tellLead($, filesRefusedText(id, files))
  if (onBoard) tellOnce(id, "Don't allow", tell)
  else tell()
  return `${id}: files not allowed; the lead will drop it or narrow the plan`
}

/** A board answer `answer` for task `id`: the lead's open pop-up for it takes it (and runs `tell` only if it ends
 *  without a result), else `tell` runs now. So the lead hears it once. */
function tellOnce(id: string, answer: string, tell: () => void) {
  if (!boardAnswered(id, answer, tell)) tell()
}

/** Every field the change tool takes besides task and stage (the order is the one alreadyAnsweredText names them in). */
const CHANGE_FIELDS = ['title', 'details', 'add_details', 'answer', 'files', 'after', 'priority', 'needs_review', 'backlog', 'role', 'kind', 'merge_into', 'project']

/** True when the change call `a` gives no change field outside `allowed`. */
const givenOnly = (a: In, allowed: string[]) => CHANGE_FIELDS.every(k => allowed.includes(k) || a[k] === undefined)

/** The change tool's reply when `answer` comes for a task that is not waiting (any) more: nothing is changed. */
function alreadyAnsweredText(t: SymccTask, a: In): string {
  const earlier = [...t.timeline].reverse().find(l => l.kind === 'answer')?.text.match(/(?:you|the owner) answered: .*$/s)?.[0]
  const quoted = earlier ? `, ${earlier}` : ''
  const others = CHANGE_FIELDS.filter(k => k !== 'answer' && a[k] !== undefined)
  const also = others.length ? ` The other changes (${others.join(', ')}) were not made either; send them again without answer.` : ''
  return `${t.id} was already answered (it is ${STATUS_WORD[t.status]} now${quoted}); nothing changed. To add something, use add_details.${also}`
}

/** The priority a tool call gives (undefined when not given); anything but a whole number from -20 to 19 is refused. */
export function priorityIn(a: In): number | undefined {
  // The old order field is gone (T-967); refuse it so a running task is not restarted with nothing changed.
  if (a.order !== undefined) throw new Error('Nothing changed: order is gone; use priority (-20 to 19, lower runs first)')
  if (a.priority === undefined) return undefined
  const bad = priorityError(a.priority)
  if (bad) throw new Error(`Nothing changed: ${bad}`)
  return a.priority as number
}

/** The checked kind a tool call gives (undefined when not given), read from the kind files again; an unknown one is refused, naming the known kinds. */
export async function kindIn($: Host, a: In): Promise<string | undefined> {
  if (a.kind === undefined) return undefined
  return checkKind(await loadKinds($).catch(() => S.kinds), a.kind)
}

/** T-1137: the project a tool call gives, checked against the project folders (undefined when not given; '' clears it on a change). A name that is not such a folder is refused, listing the folders that are. */
export async function projectIn(a: In): Promise<string | undefined> {
  if (a.project === undefined || a.project === null) return undefined
  // T-1154: a number or list would turn into '' below and clear the project: refused, as settings does
  if (typeof a.project !== 'string') throw new Error('Nothing changed: project must be a project folder name (text)')
  const name = str(a.project)?.trim() ?? ''
  if (!name) return ''
  const refusal = projectRefusal(name, projectNames())
  if (refusal) throw new Error(`Nothing changed: ${refusal}`)
  return name
}

/** The change tool: task `id` gets the fields in `a` (or moves stage, or takes the owner's answer). */
export async function changeTool($: Host, id: string, a: In): Promise<string> {
  let t = await taskOrThrow($, id)
  // T-2122: a task sent to the owner while its work was checked or waited in the merge line: its stopped check ends first
  // (within moments), so the owner's answer is taken, not refused as "being tested and merged"
  if (t.status === 'waiting' && stopAsked.has(t.id) && finishing.has(t.id)) {
    for (const end = Date.now() + 15_000; finishing.has(t.id) && Date.now() < end; ) await $.clock.sleep(50)
    t = await taskOrThrow($, id)
  }
  priorityIn(a)
  if (t.status === 'done') throw new Error(`${t.id} is done; add a new task instead`)
  if (a.stage !== undefined) {
    const extra = Object.keys(a).filter(k => CHANGE_FIELDS.includes(k) && a[k] !== undefined && a[k] !== null)
    if (extra.length) throw new Error(`stage moves a task on its own; nothing was saved. Send ${extra.join(', ')} in a separate change call`)
    return moveStage($, t.id, String(a.stage))
  }
  if (mergingNow(t.id, t)) throw new Error(MERGING_TEXT(t.id))
  // Refused, not saved for later: the lead sees the result of the check first, then changes it.
  if (checkingNow(t.id, t)) throw new Error(`${CHECKING_TEXT(t.id)}; try again in a moment`)
  // An answer to a running worker's "give it more time?" question: only that, nothing else changes.
  const overtime = str(a.answer)?.trim() && (t as BoardTask).live?.time_ask ? await answerOvertime($, t.id, str(a.answer)!) : undefined
  if (overtime) return overtime
  // T-996: the owner's answer to "sent back twice by the checker": Merge as is goes on to the tests (no checker), Drop drops it,
  // Keep fixing falls through to the usual answer (one more try; test_output still holds the checker's report)
  if (str(a.answer)?.trim() && t.status === 'waiting' && isCheckerAsk(t.ask?.text)) {
    const pick = parseCheckerAnswer(str(a.answer)!)
    if (!pick) throw new Error(`Nothing changed: ${t.id} waits for one of ${CHECKER_ASK_OPTIONS.join(', ')}`)
    if (waitsForLead(t) && pick !== 'fix' && !boardAnswering.has(t.id)) throw new Error(`Nothing changed: only the owner decides Merge as is or Drop; use ${S.N.name} ask ${t.id} to hand it to them, or answer "Keep fixing"`)
    if (pick === 'merge') return moveStage($, t.id, 'tests')
    if (pick === 'drop') return dropTool($, t.id, { task: t.id, reason: 'dropped by the owner after two checker send-backs' })
  }
  // T-1360: the owner's pick on a file request, given as a chat answer (the question form's Allow / Don't allow): as the board's buttons
  const filesPick = str(a.answer)?.trim().replace(/[.!]$/, '').replace(/’/g, "'").toLowerCase()
  if (t.status === 'waiting' && asksAllow(t.ask) && (filesPick === 'allow' || filesPick === "don't allow")) return filesPick === 'allow' ? allowAskedFiles($, t.id, false) : refuseAskedFiles($, t.id)
  // An answer to a task that no longer waits (the owner answered on the board first): change nothing at all.
  if (str(a.answer)?.trim() && t.status !== 'waiting') return alreadyAnsweredText(t, a)
  const role = str(a.role)?.trim() ? checkRole(await loadRoles($), str(a.role)!) : undefined
  const project = await projectIn(a)
  // T-1154: a task that already has a copy or a branch stays in the repo they are in; with none yet, a new project means a new repo and its current branch
  const projectMoves = project !== undefined && project !== (t.project ?? '')
  if (projectMoves && ((await $.fs.exists(`${worktreeDir(t.id)}/.git`)) || (!projectGone(t) && (await branchExists($, taskBranch(t), repoOf(t)))))) {
    throw new Error(`Nothing changed: ${t.id} already has a copy in ${t.project || 'the board folder'}; drop and re-add it, or finish it first`)
  }
  // A task given the researcher role becomes an investigation, unless kind is given too.
  const kind = (await kindIn($, a)) ?? (role && role !== t.role && workflowOf({ kind: kindFor(undefined, role) }).end !== 'merge' ? kindFor(undefined, role) : undefined)
  // T-1182: a change that would leave a change task with no project on a board over several repos is refused (an old task is left alone unless project or kind changes)
  const kindFlow = kind !== undefined ? workflowOfKind(S.kinds, kind) : undefined
  if ((project !== undefined || kind !== undefined) && !(project ?? t.project) && (kindFlow ?? workflowOf(t)).needsProject) {
    const needs = changeNeedsProject(projectNames())
    if (needs) throw new Error(`Nothing changed: ${needs}`)
  }
  // Another branch to merge into: given, or the owner said yes to "branch x is gone: merge into main instead?".
  let into = str(a.merge_into)?.trim()
  if (a.merge_into !== undefined && !(into && (await branchExists($, into, repoOf({ project: project ?? t.project }))))) {
    const some = (await branchList($, repoOf({ project: project ?? t.project }))).slice(0, 8)
    throw new Error(`Nothing changed: '${into ?? String(a.merge_into)}' is not a branch in this project. merge_into must be an existing branch${some.length ? `, e.g. ${some.join(', ')}` : ''}.`)
  }
  const both = detailsBothRefusal(a)
  if (both) throw new Error(both)
  if (list(a.after)) {
    const badDeps = badAfter(await load($), list(a.after) ?? [], t.id)
    if (badDeps.length) throw new Error(badAfterText(badDeps, 'changed'))
  }
  // Switching kind never deletes or sneaks in work. To an investigation: refused while its branch or folder
  // holds work from earlier tries (Done would delete it). To a change: an investigation's scratch edits are
  // thrown away (below, once every refusal check has passed and its worker is stopped), so they are never committed.
  // A refused call must leave the folder alone.
  // Only a switch between an investigation and any other kind changes how the task runs.
  const switching = kindFlow !== undefined && (kindFlow.end === 'merge') !== (workflowOf(t).end === 'merge')
  if (switching && kindFlow.end !== 'merge') {
    const work = await taskWork($, t)
    if (work.commits !== 0 || work.dirty) throw new Error(`Nothing changed: ${t.id} has work from earlier tries on its branch${work.dirty ? ' or in its folder' : ''}; drop it or make a new task for the investigation`)
  }
  const scratchGone = switching && kindFlow?.end === 'merge' ? () => resetScratch($, t.id) : async () => undefined
  // A note from the lead added to the details; the old text stays.
  const note = str(a.add_details)?.trim()
  const noted = note ? addDetailsText(t.details, note, dayOf(Date.now(), localOffset())) : undefined
  // The owner's answer is appended to the details too, so it counts toward the limit.
  const answerIn = str(a.answer)?.trim()
  const answered = answerIn ? withOwnerAnswer(noted ?? (str(a.details) || t.details), answerIn, t.ask?.text, askedLead(t)) : undefined
  const tooLong = detailsTooLong(clean(answered ?? noted ?? str(a.details) ?? '', Infinity).length)
  if (tooLong) throw new Error(tooLong)
  // T-1182/T-1194: a plain folder (no project) holds only scratch; a task given a project starts clean in a git copy.
  // Only after every refusal above; removeWorktree deletes it only when symcc made it as a plain folder (marker).
  if (projectMoves && project && plainTask(t) && (await $.fs.exists(worktreeDir(t.id)))) await removeWorktree($, t.id, worktreeDir(t.id))
  const noteTimeline = (x: Board): Partial<SymccTask> => (note ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), ['note', noteAddedLine(note)]) } : {})
  const gone = parseGoneBranch(t.status === 'waiting' ? (t.ask?.text ?? null) : null)
  if (projectMoves && a.merge_into === undefined && workflowOf(t).end === 'merge') into = await homeBranch($, repoOf(project ? { project } : undefined))
  if (!into && gone && saysMergeInstead(str(a.answer) ?? '', gone.instead)) into = gone.instead
  const fields = (): Partial<BoardTask> => {
    const p: Partial<BoardTask> = {}
    if (str(a.title)) p.title = str(a.title)
    if (str(a.details)) p.details = str(a.details)
    if (noted) p.details = noted
    if (list(a.files)) p.files = list(a.files)
    if (list(a.after)) p.after = list(a.after)
    if (a.priority !== undefined) p.priority = priorityIn(a)
    if (typeof a.needs_review === 'boolean') p.needs_review = a.needs_review
    if (role) p.role = role
    if (kind) {
      p.kind = kind
      p.workflow = kindFlow?.name
    }
    if (into) p.merge_into = into
    if (project !== undefined) p.project = project
    return p
  }
  if (a.backlog === true) {
    const wasRunning = t.status === 'doing'
    if (t.status !== 'backlog' && !['todo', 'doing', 'paused', 'failed'].includes(t.status)) throw new Error(`${t.id} is ${STATUS_WORD[t.status]}; only a task that is to do, paused or failed can go to the backlog`)
    const queued = wasRunning ? await stopWorker($, t.id, 'moved to the backlog') : false
    await scratchGone()
    await change($, x0 => stashTask(stopTask(x0, t.id, queued, 'moved to the backlog', x => ({ ...fields(), ...noteTimeline(x) }), S.N.dir), t.id, now()))
    void pump($)
    return `${t.id} is in the backlog${wasRunning ? ' (its worker was stopped)' : ''}; it starts only when moved to todo`
  }
  if (a.backlog === false) {
    if (t.status !== 'backlog') throw new Error(`${t.id} is not in the backlog (it is ${STATUS_WORD[t.status]})`)
    await scratchGone()
    await change($, x => promoteTask(patchTask(x, t.id, { ...fields(), ...noteTimeline(x) }, now(), S.N.dir), t.id, now()))
    void pump($)
    const nb = (await load($)).tasks
    return backlogMovedText(nb, nb.find(x => x.id === t.id) ?? t)
  }
  if (t.status === 'backlog') {
    await scratchGone()
    await change($, x => patchTask(x, t.id, { ...fields(), ...noteTimeline(x) }, now(), S.N.dir))
    return `${t.id} ${note ? 'note added' : 'updated'} (still in the backlog)`
  }
  // A change that sets only the project keeps the status (the task has no copy or branch yet, see above, so no worker either).
  // Saves the change with no restart line, but a changed after-list still gets its "waits on changed" line (the health check counts them).
  const saveKeepingWorker = (p: Partial<BoardTask>) => change($, x => {
    const lines = leadLines(changeLines(t, p, false), t.id)
    return patchTask(x, t.id, { ...p, ...(lines.length ? { timeline: withTimeline(find(x, t.id)?.timeline ?? t.timeline, now(), ...lines) } : {}) }, now(), S.N.dir)
  })
  if (project !== undefined && givenOnly(a, ['project', 'backlog'])) {
    await saveKeepingWorker(fields())
    return `${t.id} updated (its worker keeps running if it has one; its status stays ${t.status})`
  }
  const flagOnly = typeof a.needs_review === 'boolean' && givenOnly(a, ['needs_review', 'backlog'])
  if (flagOnly) {
    await change($, x => patchTask(x, t.id, { needs_review: a.needs_review as boolean }, now(), S.N.dir))
    return `${t.id} ${a.needs_review ? 'will wait for review before merging' : 'no longer needs its own review'}`
  }
  // A running task whose change touches only its priority, after-list or needs_review keeps its worker:
  // the new values are saved and count from its next try.
  const queueOnly = t.status === 'doing' && ['priority', 'after', 'needs_review'].some(k => a[k] !== undefined) && givenOnly(a, ['priority', 'after', 'needs_review', 'backlog'])
  if (queueOnly) {
    await saveKeepingWorker(fields())
    return `${t.id} updated (its worker keeps running; this counts from its next try)`
  }
  // T-1239: a note alone (with an answer, priority, after or needs_review) goes to the running worker as a message:
  // the same try goes on. If nothing can be sent (no worker, or the host can't), the task restarts as before.
  let steerFailed = ''
  const steerable = t.status === 'doing' && !!note && !handedBack(t) && t.live?.phase !== 'checker' && !mergingNow(t.id, t)
  const noteOnly = givenOnly(a, ['add_details', 'answer', 'priority', 'after', 'needs_review', 'backlog'])
  const steerPatch = (x: Board): Board => {
    const cur = find(x, t.id) ?? t
    const answer = str(a.answer)?.trim()
    const answered = answer ? withOwnerAnswer(noted ?? t.details, answer, t.ask?.text, askedLead(t)) : undefined
    const p = { ...fields(), ...(answered ? { details: answered } : {}) }
    const lines = [...leadLines(changeLines(t, p, false, answer), t.id), ...leadLines([['note', noteSteeredLine(note!)] as TimelineAdd], t.id)]
    return patchTask(x, t.id, { ...p, timeline: withTimeline(cur.timeline, now(), ...lines) }, now(), S.N.dir)
  }
  // T-1729, T-1915: in a session that doesn't drive (the MCP server, or a window while another one drives) the worker
  // runs in the driver: the note is saved and the driver sends it (a worker of this window's own is sent to below)
  const runningAgents = steerable ? [...workers].filter(([, w]) => w.task === t.id).map(([agentId]) => agentId) : []
  if (steerable && noteOnly && !runningAgents.length && (await anotherDrives($))) {
    return sendToDriver($, { action: 'send', id: t.id, text: 'note', note: note! }, x => {
      const cur = find(x, t.id)
      return cur?.status === 'doing' && cur.attempts === t.attempts ? steerPatch(x) : null
    })
  }
  if (runningAgents.length && noteOnly) {
    try {
      for (const agentId of runningAgents) await $.agents.send(agentId, STEER_TEXT(note!))
      await change($, steerPatch)
      return `${t.id} note added; sent to its running worker (no restart)`
    } catch (err) {
      steerFailed = `; the note could not be sent to the running worker (${(err as Error)?.message ?? err}), so it restarts`
    }
  }
  // T-1244: the owner's answer to a question a worker asked goes back to that same worker when it can still be reached
  // (see resumeAsked): the same try goes on. Otherwise a new worker starts as before.
  const answerOnly = str(a.answer)?.trim()
  if (answerOnly && t.ask?.by === 'worker' && givenOnly(a, ['answer'])) {
    const resumed = await resumeAsked($, t, {
      text: ANSWER_TEXT(answerOnly),
      why: 'the owner answered',
      apply: (x, cur) => patchTask(x, t.id, { details: withOwnerAnswer(cur.details, answerOnly, t.ask?.text, askedLead(t)) }, now(), S.N.dir),
      lines: cur => [...leadLines(changeLines(t, {}, false, answerOnly), t.id), tryEntry(cur, 'stage', ANSWER_SAME_WORKER_LINE)],
    })
    if (resumed) return `${t.id} answered; the answer went to the same worker, which carries on (no new worker)`
  }
  // T-2112: the lead widens the files of a task that waits on its worker's file request (all the files it asked for):
  // as the owner's Allow, the same worker carries on when it can.
  const widened = list(a.files)
  const askedFiles = t.status === 'waiting' && !askedGit(t) ? (t.ask?.files ?? []) : []
  if (widened && askedFiles.length && askedFiles.every(f => widened.includes(f)) && givenOnly(a, ['files'])) {
    const resumed = await resumeAsked($, t, {
      text: FILES_ALLOWED_TEXT(askedFiles),
      why: 'files allowed',
      apply: x => patchTask(x, t.id, { files: widened, test_tries: 0 }, now(), S.N.dir),
      lines: cur => [...leadLines(changeLines(t, { files: widened }, false), t.id), tryEntry(cur, 'stage', ALLOWED_SAME_WORKER_LINE)],
    })
    if (resumed) return `${t.id} updated; the files went to the same worker, which carries on (no new worker)`
    askedWorkers.delete(t.id)
  }
  const wasDoing = t.status === 'doing'
  // T-678: a try that only just started (e.g. the retry after a checker send-back) starts again on the same try
  // number with the change, with no "restarted" line and no ended run.
  const fresh = wasDoing && freshTry(t, Date.now())
  const queued = wasDoing ? await stopWorker($, t.id, 'the task changed') : false
  await scratchGone()
  // A paused task stays paused (only resume or retry starts it again); a dropped one stays dropped.
  const keep = t.status === 'dropped' || t.status === 'paused'
  const patch: Partial<BoardTask> = { status: keep ? t.status : 'todo', note: t.status === 'paused' ? t.note : wasDoing ? 'changed; restarting' : 'changed', ...(failedOnClash(t) ? { merge_main: true } : {}), ...(t.status === 'failed' || t.status === 'waiting' || t.status === 'review' ? { test_tries: 0 } : {}), ...fields() }
  // The owner's answer to a waiting task goes into its details (for the next worker) and its timeline.
  const answer = str(a.answer)?.trim()
  if (answer) patch.details = withOwnerAnswer(patch.details ?? t.details, answer, t.ask?.text, askedLead(t))
  await change($, x0 => {
    const x = unclaimIfQueued(x0, t.id, queued)
    const cur = find(x, t.id) ?? t
    const lines = leadLines(changeLines(t, patch, wasDoing && !fresh && !queued, answer, note), t.id)
    const end = queued ? {} : fresh ? { attempts: Math.max(0, cur.attempts - 1), runs: withoutOpenRun(cur.runs) } : wasDoing ? endedBy(cur, now(), ...stopEnd(changeRestartWhy(changedFields(t, patch)))) : {}
    return patchTask(x, t.id, { ...patch, ...end, ...(lines.length ? { timeline: withTimeline(cur.timeline, now(), ...lines) } : {}) }, now(), S.N.dir)
  })
  void pump($)
  const how = queued ? ` (it had not started yet: it starts${note ? ' with the note' : ''} on the same try number)` : fresh ? ` (its try had just started: it starts again${note ? ' with the note' : ''} on the same try number)` : wasDoing ? ` (restarting${note ? ' with the note' : ''}${S.followOnly ? '; symcc serve stops the running worker within a few seconds' : ''})` : ''
  return `${t.id} ${note ? 'note added' : 'updated'}${how}${t.status === 'paused' ? ` (still paused; ${S.N.name} resume ${t.id} continues it)` : ''}${into ? `; it now merges into ${into}` : ''}${steerFailed}`
}

/** The drop tool: task `id` is dropped (its worker or check stopped, its folder removed). */
export async function dropTool($: Host, id: string, a: In): Promise<string> {
  const t = await taskOrThrow($, id)
  if (t.status === 'done') throw new Error(`${t.id} is already done`)
  if (mergingNow(t.id, t)) throw new Error(MERGING_TEXT(t.id))
  // While its work is checked, the check stops before the merge and removes the folder when it ends.
  const checking = checkingNow(t.id, t)
  if (checking) stopAsked.set(t.id, 'dropped')
  else if (t.status === 'doing') await stopWorker($, t.id, 'dropped')
  await change($, x => patchTask(x, t.id, { status: 'dropped', note: str(a.reason) ?? 'dropped', ...(failedOnClash(t) ? { merge_main: true } : {}), ...endedBy(find(x, t.id), now(), 'stopped', 'dropped') }, now()))
  if (checking) await haltChecker($, t.id, 'the task was dropped')
  // T-1723: a follow-only session (the MCP server) never removes the folder: the driver uses it; it removes it once it has stopped the task's agents
  // T-1925: nor does a window that follows while another drives, for a running task (its worker runs in the driver)
  const remote = S.followOnly || (t.status === 'doing' && (await anotherDrives($)))
  if (!checking && !remote) await removeWorktree($, t.id, worktreeDir(t.id)).catch(() => undefined)
  void pump($)
  if (remote && t.status === 'doing') return `${t.id} dropped; ${S.followOnly ? 'symcc serve' : 'the driving window'} stops its work within a few seconds and removes its folder` // T-1723
  return checking ? `${t.id} dropped; ${CHECKING_TEXT(t.id)}, so that stops before the merge (if the merge already happened, it stays done)` : `${t.id} dropped`
}
