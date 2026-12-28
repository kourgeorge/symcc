// Task events (T-616): every change of a task's state, stage or wait, worked out by comparing taskPhase before and
// after a board write. Pure: the app side (src/engine/app/events.ts) emits them to its listeners on every board write.
// T-1575: the same events are the timeline's lines: transitionLine builds the one line of each change (see withTransitionTimeline).
import type { Board, BoardTask } from './board-file'
import { DEFAULT_AUTO_RETRIES, waitsForLead } from './board-file'
import { type TimelineEntry, tryParts, withEntries } from './timeline'
import { type PhaseStage, taskPhase } from './phase'
import { roleOf } from './roles'
import { CHECKER_ASK_OPTIONS } from './checker'
import { ellipsis, squash } from './text'
import { retestNoted } from './test-output'

/** What changed: its saved status ('state'), its step ('stage'), what it waits for from the owner ('wait'), or the task came onto or left the board. */
export type TaskEventKind = 'state' | 'stage' | 'wait' | 'created' | 'removed'

/**
 * One change of one task: `from` and `to` are the old and new status, stage or wait (null for none); for 'created'
 * `to` is its status, for 'removed' `from` is. `at` is when (ISO), `try` the task's try number then (0 before its
 * first), `place` its place in the merge queue on a stage event into 'queue'.
 */
export type TaskEvent = { task: string; kind: TaskEventKind; from: string | null; to: string | null; at: string; try: number; place?: number }

/**
 * Task `t`'s phase as it was saved: its check step is read at the time it was marked (checking.at), so a step that
 * went stale meanwhile still counts as the step it was. A stale step that a write takes away is then one stage change
 * (to the worker, or to none), and a stale step left on the board changes nothing.
 */
function savedPhase(t: BoardTask, nowMs: number) {
  const marked = t.live?.checking?.at ? Date.parse(t.live?.checking.at) : NaN
  return taskPhase(t, Number.isFinite(marked) ? marked : nowMs)
}

/**
 * The events of one task between `before` and `after` (undefined: not on the board), at `nowMs`: one event per change,
 * in the order state, stage, wait; none when nothing changed. A new task gives only 'created', a task that left the
 * board only 'removed'.
 */
export function phaseEvents(before: BoardTask | undefined, after: BoardTask | undefined, nowMs: number): TaskEvent[] {
  const at = new Date(nowMs).toISOString()
  const t = after ?? before
  if (!t) return []
  const base = { task: t.id, at, try: Number(t.attempts) || 0 }
  if (!before) return [{ ...base, kind: 'created', from: null, to: after!.status }]
  if (!after) return [{ ...base, kind: 'removed', from: before.status, to: null }]
  const a = savedPhase(before, nowMs)
  const b = savedPhase(after, nowMs)
  const out: TaskEvent[] = []
  if (a.state !== b.state) out.push({ ...base, kind: 'state', from: a.state, to: b.state })
  if (a.stage !== b.stage) out.push({ ...base, kind: 'stage', from: a.stage, to: b.stage, ...(b.stage === 'queue' && b.place ? { place: b.place } : {}) })
  if (a.waitsFor !== b.waitsFor) out.push({ ...base, kind: 'wait', from: a.waitsFor, to: b.waitsFor })
  return out
}

/** The events of a whole board write: each task of `before` and `after` compared (see phaseEvents), in board order. */
export function boardEvents(before: Pick<Board, 'tasks'>, after: Pick<Board, 'tasks'>, nowMs: number): TaskEvent[] {
  const old = new Map(before.tasks.map(t => [t.id, t]))
  const now = new Map(after.tasks.map(t => [t.id, t]))
  const out: TaskEvent[] = []
  for (const t of after.tasks) out.push(...phaseEvents(old.get(t.id), t, nowMs))
  for (const t of before.tasks) if (!now.has(t.id)) out.push(...phaseEvents(t, undefined, nowMs))
  return out
}

/** T-806: the timeline step of each check stage a task goes into. */
const STAGE_STEP: Partial<Record<PhaseStage, 'prep' | 'checker' | 'queue' | 'tests' | 'merge'>> = { prep: 'prep', checker: 'checker', queue: 'queue', test: 'tests', merge: 'merge' }

// ---------------- T-1575: the timeline line of each change ----------------

/**
 * Why task `t` waits for you, in a few words: a question, files, a git command, the files in your way, the target branch
 * gone, or the checker having sent it back twice.
 */
export function waitKind(t: Pick<BoardTask, 'ask' | 'live'>): string {
  const a = t.ask
  if (t.live?.merge_wait) return 'your files'
  if (!a) return 'question'
  if (a.git) return 'git command'
  if (a.files?.length) return 'files'
  if (a.by === 'symcc' && a.options && CHECKER_ASK_OPTIONS.every(o => a.options!.includes(o))) return 'checker sent it back twice'
  if (a.by === 'symcc' && /^branch .* is gone\b/.test(a.text)) return 'branch gone'
  return 'question'
}

/** The word a task is "at" in the timeline's fixed list: to do, worker, prep, checker, queue, tests, merge, review, waiting for you (...), failed, paused, done, dropped, backlog. */
export function stateWord(t: BoardTask, nowMs: number): string {
  const p = savedPhase(t, nowMs)
  if (p.shown === 'doing') {
    if (p.stage === 'worker') return p.waitsFor === 'time' ? 'waiting for you (more time)' : 'worker'
    return (p.stage && STAGE_STEP[p.stage]) || 'worker'
  }
  switch (p.state) {
    case 'todo': return 'to do'
    case 'waiting': return `waiting for ${waitsForLead(t) ?'the lead' : 'you'} (${waitKind(t)})`
    case 'review': return p.waitsFor === 'your-files' ? 'waiting for you (your files)' : 'review'
    default: return p.state
  }
}

/** "you answered: “…”": the saved words of an owner line, in the first person; the rest of a line is as written. */
function youWords(s: string): string {
  return s
    .replace(/^the owner answered\b/, 'you answered')
    .replace(/^approved by the owner\b/, 'you approved')
    .replace(/^rejected by the owner\b/, 'you rejected it')
    .replace(/\bthe owner\b/g, 'you')
}

/** Words of a saved entry without a length of time or the worker's own words: "ran over 25 min" says only that it ran over. */
function noDurations(s: string): string {
  return s
    .replace(/^answered( \(time ran out)?[^:]*:.*$/s, (_m, late) => (late ? 'answered (time ran out)' : 'answered'))
    .replace(/;? a new try will look at it \(\d+ of \d+\)/, '')
    .replace(/\bran over \d+ min(?:utes)?\b/g, 'ran over its time')
    .replace(/ when it was about to be .*?, so it is done$/, ', so it is done')
    .replace(/\s*\b(?:stopped )?after \d+ min\b/g, '')
    .replace(/\s+([,;)])/g, '$1')
}

/** The short "why" of a line, from the saved facts of the entry that carries it (its result, else its words without the try label). */
function whyOf(e: TimelineEntry): string {
  const parts = tryParts(e.text)
  let body = (parts ? parts[2] : e.text.replace(/^try \d+\s{2}/, '')).trim()
  if (e.result) body = e.result
  else if (/ → /.test(body) && e.kind !== 'answer') body = body.slice(body.lastIndexOf(' → ') + 3)
  // a failed test run: the command and its exit code, not its output
  body = body.replace(/^(tests failed: .*? \(exit \d+\))\..*$/s, '$1')
  // the checks passed and the task waits for review: the tests passed (what else was said stays)
  const passed = /^checks passed(?:, but ([^;]*?))?(?:;|$)(.*?)ready for review, nothing merged yet(.*)$/s.exec(body)
  if (passed) return ellipsis(squash(`tests passed${passed[1] ? `, but ${passed[1]}` : ''}${passed[3]!.replace(/^\s*(\([^)]*\))?;?\s*/, '') ? `; ${passed[3]!.replace(/^\s*(\([^)]*\))?;?\s*/, '')}` : ''}`), 160)
  if (e.kind === 'checker-ok') return 'checker OK'
  if (e.kind === 'checker-problems') return `checker found problems: ${e.problems?.[0] ?? body.replace(/^checker:?\s*(found problems:?)?\s*/i, '')}`
  if (e.kind === 'git-allowed') return 'you allowed the git command'
  if (e.kind === 'git-refused') return "you didn't allow the git command"
  if (e.kind === 'files-widened') return 'you allowed the files'
  if (e.kind === 'files-refused') return "you didn't allow the files"
  if (e.kind === 'merged' && e.how === 'approved') return `you approved; ${body.replace(/;\s*approved by the owner/, '')}`
  return ellipsis(squash(youWords(noDurations(body).replace(/^(stopped|restarted):\s*/, '').replace(/^checker:?\s*/, 'checker '))), 160)
}

/** The kinds of entry a write may add that are no change of state, stage or wait: they stay as they are. */
const NOT_A_CHANGE = new Set(['created', 'note', 'files-widened', 'waits-changed', 'project', 'merge-into'])

/** The words of the check stages: a task goes back to the worker's word from them only when a check starts again. */
const CHECK_WORDS = ['checker', 'queue', 'tests', 'merge']

/** The kinds of a checker's verdict line: written on their own just before the task moves on. */
const VERDICTS = new Set(['checker', 'checker-ok', 'checker-problems'])

/** An entry is the line of a test set (it has the set's name) or one of the kinds that stay. */
const stays = (e: TimelineEntry, allowed = false) => (NOT_A_CHANGE.has(e.kind) && !(allowed && e.kind === 'files-widened')) || e.set !== undefined

/** A plain stage or step line: the words only (a step that carries the minutes the owner gave, or a time fact, is not plain). */
const plain = (e: TimelineEntry) => (e.kind === 'stage' || e.kind === 'step') && e.more === undefined && e.time === undefined

/** The entry that carries a change's facts: the last one that is not a plain stage or step line. */
const carrier = (es: readonly TimelineEntry[]) => es.findLast(e => !plain(e))

/**
 * The timeline line of one change of a task, without its time: "try 2  tests → to do  · tests failed: `x` (exit 1)  · next: try 3
 * (1 of 2 automatic retries)". `from` and `to` come from the fixed list of words (see stateWord); the role is named only
 * on to do → worker; the next part is shown only when it isn't obvious.
 */
export function transitionLine(o: { try: number; from: string; to: string; why?: string; next?: string; role?: string }): string {
  const role = o.from === 'to do' && o.to === 'worker' ? `role ${o.role ?? 'general'}` : ''
  return [`try ${o.try}  ${o.from} → ${o.to}`, ...[role, o.why ?? ''].filter(Boolean), ...(o.next ? [`next: ${o.next}`] : [])].join('  · ')
}

/** "try 3 (1 of 2 automatic retries)": what comes next when a task goes back to to do on its own after a failed check; '' when it doesn't. */
function retryNext(b: Pick<Board, 'auto_retries'>, t: BoardTask, was: BoardTask): string {
  const max = b.auto_retries ?? DEFAULT_AUTO_RETRIES
  const used = Number(t.test_tries ?? 0)
  if (t.status !== 'todo' || used <= 0) return ''
  // only a write that itself raised the count is an automatic retry
  if (used <= Number(was.test_tries ?? 0)) return `try ${Number(t.attempts) + 1}`
  // T-1871: no new try: the same branch's merge tests run again
  if (retestNoted(t)) return `its merge tests again, no new worker (${used} of ${max} automatic retries)`
  return `try ${Number(t.attempts) + 1} (${used} of ${max} automatic retries)`
}

/**
 * Board `after` with one timeline line for each change of a task between `before` and `after` (T-1575): from its events
 * (state, stage, wait) and the entries the same write added. The entries that carry facts (a checker's verdict, a try's
 * result, the owner's answer, ...) become the change's line, keeping their kind and facts; their words are built here, so every
 * board draws the same line. A plain stage or step line written by a code path is replaced; a change with no entry gets a
 * plain one. The test sets get their own line (no arrow); the lead's notes stay as they are. Prep has no line of its own
 * (its pass goes into the next line's why); a change that goes nowhere else (same word) writes nothing.
 */
export function withTransitionTimeline(before: Board, after: Board, events: readonly TaskEvent[], nowMs: number): Board {
  const changed = new Set(events.filter(e => e.kind === 'state' || e.kind === 'stage' || e.kind === 'wait').map(e => e.task))
  if (!changed.size) return after
  const old = new Map(before.tasks.map(t => [t.id, t]))
  const at = new Date(nowMs).toISOString()
  return {
    ...after,
    tasks: after.tasks.map(t => {
      const b = old.get(t.id)
      if (!b || !changed.has(t.id)) return t
      if (t.timeline.length < b.timeline.length) return t
      const was = b.timeline as TimelineEntry[]
      // a checker's verdict written just before its task moves on (its own write) is part of that move's line
      const tail = was.at(-1)
      const pending = tail && !tail.to && VERDICTS.has(tail.kind) && tail.try === (Number(t.attempts) || 0) ? tail : undefined
      const kept = pending ? was.slice(0, -1) : was
      const fresh = [...(pending ? [pending] : []), ...(t.timeline as TimelineEntry[]).slice(was.length)]
      let fromW = stateWord(b, nowMs)
      // the owner allowing the files a task waits for is that wait's end, not a plain change of its files
      const byLead = fromW === 'waiting for the lead (files)'
      const byLeadCheck = fromW.startsWith('waiting for the lead (checker')
      const allowed = fromW === 'waiting for you (files)' || byLead
      const lines = fresh.filter(e => stays(e, allowed))
      const moving = fresh.filter(e => !stays(e, allowed))
      const toW = stateWord(t, nowMs)
      const last = [...was].reverse().find(e => e.to !== undefined)
      if (toW === fromW) return t
      if (toW === 'prep') return { ...t, timeline: withEntries(kept, [...lines, ...moving.filter(e => !plain(e))]) }
      // prep passed on its own: the line says where the task was before it, and that prep passed
      const afterPrep = fromW === 'prep' && !['to do', 'failed', 'paused', 'dropped', 'backlog'].includes(toW) && !toW.startsWith('waiting for ')
      let why = ''
      if (afterPrep) {
        fromW = last?.to ?? 'worker'
        // T-1871: a task back in to do whose merge tests run again on their own (retestNoted): no approve, no new worker
        why = fromW === 'worker' ? 'handed back; prep passed' : fromW === 'review' ? 'you approved' : fromW === 'to do' && retestNoted(t) ? 'merge tests run again, no new worker' : ''
      }
      const c = carrier(moving)
      // the worker's own question or request: prep never ran, so the task leaves the worker
      if (fromW === 'prep' && c?.kind === 'asked' && c.by === 'worker') fromW = 'worker'
      const step = (c?.step ?? (toW === 'worker' ? 'worker-start' : (CHECK_WORDS.includes(toW) ? toW : undefined))) as TimelineEntry['step']
      const place = events.find(e => e.task === t.id && e.kind === 'stage' && e.place)?.place
      const to = toW === 'queue' && place ? `queue (place ${place})` : toW
      // a checker's problems are the why (its first problem), whichever line carries the try's result
      const found = moving.find(e => e.kind === 'checker-problems')
      const upToDate = moving.find(e => e.kind === 'stage' && /^try \d+[:\s]\s*brought up to date/.test(e.text))
      const merges = toW === 'worker' && fromW === 'to do' && t.runs?.at(-1)?.merge_main ? 'merges main in first' : ''
      const reason0 = found ? whyOf(found) : c ? whyOf(c) : [merges, upToDate ? whyOf(upToDate) : ''].filter(Boolean).join('; ')
      const ownerPressed = fresh.some(e => (e.kind === 'files-widened' || e.kind === 'answer') && (e as { from?: string }).from === 'board')
      const reason = (byLead || byLeadCheck) && !ownerPressed ? reason0.replace(/^you allowed the files/, 'the lead allowed the files').replace(/^you answered/, 'the lead answered') : reason0
      if (why === 'you approved' && reason.startsWith('you approved')) why = ''
      const noVerdict = c?.kind === 'checker'
      const next = toW === 'to do' && fromW !== 'backlog' && c ? retryNext(after, t, b) : toW.includes('checker sent it back twice') ? (toW.startsWith('waiting for the lead') ? 'the lead decides' : `you pick ${(t.ask?.options ?? []).join(' / ')}`) : noVerdict ? 'tests, then your review' : ''
      // the try the change ends (a hand-over gives the number back, so the saved one is the try before)
      const tryNo = (fromW === 'to do' ? Number(t.attempts) : Number(b.attempts)) || 0
      const text = transitionLine({ try: tryNo, from: fromW, to, why: [why, reason].filter(Boolean).join('; '), role: roleOf(t), ...(next ? { next } : {}) })
      // back where the last line put it (a checker that was stopped and starts again): no change of state, no arrow
      if (fromW === toW) return { ...t, timeline: withEntries(kept, [...lines, ...moving.filter(e => !plain(e))]) }
      // a check that starts again from the worker's word is the same stage, not a change
      if (toW === 'worker' && CHECK_WORDS.includes(fromW)) return { ...t, timeline: withEntries(kept, [...lines, ...(c ? [{ ...c, text: `try ${tryNo}  ${fromW}: ${reason}`, to: fromW, at }] : [])]) }
      const entry: TimelineEntry = c
        ? { ...c, ...(found ? { ...found, ...(c.result ? { result: c.result } : {}), ...(c.reason ? { reason: c.reason } : {}) } : {}), ...(!(found?.result ?? c.result) && reason ? { result: reason } : {}), text, to: toW, ...(step && c.kind !== 'step' ? { step } : {}), ...(place ? { place } : {}), try: tryNo }
        : { at, kind: 'stage', text, try: tryNo, to: toW, ...(step ? { step } : {}), ...(place ? { place } : {}) }
      return { ...t, timeline: withEntries(kept, [...lines, { ...entry, at }]) }
    }),
  }
}
