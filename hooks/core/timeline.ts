// Short timeline lines for things that stop or restart a task, or that the owner said.
import type { SymccFailReason, SymccTimelineEntry, SymccTask } from '../../types'
import { roleOf, tryLabel } from './roles'
import { ellipsis, isObj, squash } from './text'

/** How much of the owner's answer goes into a timeline line. */
export const ANSWER_LINE_CHARS = 300

/** The fields of a change that count as "what changed" in a restart line, in this order. */
const CHANGE_FIELDS = ['title', 'details', 'files', 'after', 'priority', 'role', 'needs_review', 'merge_into', 'project', 'kind'] as const

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The names of the fields `patch` really changes on task `t` (e.g. ["details", "files"]). */
export function changedFields(t: Partial<SymccTask>, patch: Partial<SymccTask>): string[] {
  const x = t as Record<string, unknown>, y = patch as Record<string, unknown>
  return CHANGE_FIELDS.filter(k => y[k] !== undefined && !same(y[k], x[k]))
}

/** "restarted: the task was changed (details, files)": why a running worker was stopped by a change. */
export const changeRestartWhy = (fields: readonly string[]): string => `restarted: the task was changed${fields.length ? ` (${fields.join(', ')})` : ''}`

/** "try 2: restarted: the task was changed (details, files)": a running worker was stopped by a change. */
export function changeRestartLine(t: Pick<SymccTask, 'role' | 'attempts'>, fields: readonly string[]): string {
  return `${tryLabel(t)}: ${changeRestartWhy(fields)}`
}

/**
 * T-806: whether a try stopped for `why` was stopped on purpose, not failed: paused (by the owner or the lead, or the
 * whole board), dropped, moved to the backlog, symcc turned off (disabled), or the lead asking the owner a question.
 */
export const onPurposeStop = (why: string | undefined): boolean =>
  /^(paused\b|dropped\b|moved to the backlog\b|the lead asked the owner a question\b|.* paused the board\b|the board was paused\b|\S+ was (disabled|turned off)\b)/.test(String(why ?? '').trim())

/**
 * Whether a stop or a not-merged line worded `why` puts the task to wait for the owner's answer: the lead's question, the
 * branch-gone question ("asked the owner ..."), or a pause whose reason waits for the owner ("paused: Waiting for the owner ...").
 */
export const waitsForOwner = (why: string): boolean => /\basked the owner\b/.test(why) || /\bpaused\b.*\bwait(?:s|ing)? (?:for|on) (?:the owner|you)\b/i.test(why)

/**
 * T-806: result line `line` with " (not used: <why>)" added: the check it ends was counted by another line of its own (the
 * try was stopped, or the task changed), so a "not merged" result keeps no reason, and the note is part of its result.
 */
export function notUsedEntry(line: TimelineAdd, why: string): TimelineAdd {
  const { result, reason, ...rest } = line[2] ?? {}
  const note = ` (not used: ${why})`
  const dropped = reason === 'notmerged' && (result ?? '').startsWith('not merged')
  return [line[0], line[1] + note, { ...rest, ...(result !== undefined ? { result: result + note } : {}), ...(reason && !dropped ? { reason } : {}) }]
}

/** The facts a timeline line carries besides its time, kind and text (T-806; see SymccTimelineEntry). */
export type TimelineFacts = Omit<SymccTimelineEntry, 'at' | 'kind' | 'text'> & TimelineWho

/**
 * T-1079: who wrote a timeline line, saved with it. `agent`: the name the agent ran under ("symcc-T-3", "symcc-T-3-checker");
 * `by`: 'worker' or 'you' where the kind alone doesn't say (see timelineActor); `report`: a checker line's saved full report (a file).
 */
export type TimelineWho = { agent?: string; by?: 'worker' | 'you' | 'lead' | 'symcc'; report?: string; from?: 'board' }

/** T-1529: the timeline kinds an owner's answer writes (an answer, a git or a file Allow / Don't allow). */
export const OWNER_ANSWER_KINDS: readonly string[] = ['answer', 'git-allowed', 'git-refused', 'files-widened', 'files-refused']

/** T-1529: `timeline` with `from: 'board'` on its answer entries after the first `before` ones (the owner answered on the board). */
export const markFromBoard = (timeline: readonly TimelineEntry[] | undefined, before: number): TimelineEntry[] =>
  (timeline ?? []).map((e, i) => (i >= before && OWNER_ANSWER_KINDS.includes(e.kind) ? { ...e, from: 'board' as const } : e))

/** "try 2: <body>" as an entry to add, with its `try` fact; `facts` adds the rest. */
export const tryEntry = (t: Pick<SymccTask, 'role' | 'attempts'>, kind: TimelineKind, body: string, facts: TimelineFacts = {}): TimelineAdd => [kind, `${tryLabel(t)}: ${body}`, { try: Number(t.attempts) || 0, ...facts }]

/** "try 2: <said> → <result>" as an entry to add: its `try` and `result` facts are set; `facts` adds the rest (the reason, ...). */
export const resultEntry = (t: Pick<SymccTask, 'role' | 'attempts'>, kind: TimelineKind, said: string, result: string, facts: TimelineFacts = {}): TimelineAdd =>
  tryEntry(t, kind, `${said} → ${result}`, { result, ...facts })

/**
 * The try's end reason for a stop worded `why` as in stoppedLine: "restarted: X" is restarted
 * (note X), anything else is stopped (note `why`).
 */
export function stopEnd(why: string): [by: 'restarted' | 'stopped', note: string] {
  const m = /^restarted\b:?\s*(.*)$/.exec(why)
  return m ? ['restarted', m[1]!] : ['stopped', why]
}

/** "files widened: + a, + b": files the change adds to the task's list; null when it adds none. */
export function filesWidenedLine(before: readonly string[], after: readonly string[] | undefined): string | null {
  if (!after) return null
  const added = after.filter(f => !before.includes(f))
  return added.length ? `files widened: ${added.map(f => `+ ${f}`).join(', ')}` : null
}

/** The start of the timeline line written when a task's after list changes (the health check counts them). */
export const AFTER_CHANGED = 'waits on changed:'

/** "waits on changed: T-1 → T-1, T-3", or null when the list stays the same. */
export function afterChangedLine(before: readonly string[], after: readonly string[] | undefined): string | null {
  if (!after) return null
  if (before.length === after.length && before.every((x, i) => x === after[i])) return null
  const show = (l: readonly string[]) => (l.length ? l.join(', ') : 'nothing')
  return `${AFTER_CHANGED} ${show(before)} → ${show(after)}`
}

/** 'the owner answered: “...”', cut to ANSWER_LINE_CHARS. */
export const ownerAnsweredLine = (answer: string) => quotedLine('the owner answered', answer)

/** 'the lead asked: “...”', cut to ANSWER_LINE_CHARS. */
export const leadAskedLine = (question: string) => quotedLine('the lead asked', question)

/** '<words>: “<text>”', the text on one line and cut to ANSWER_LINE_CHARS. */
const quotedLine = (words: string, text: string) => `${words}: “${ellipsis(squash(text), ANSWER_LINE_CHARS)}”`

/** "try 3: stopped: <why>": a running worker was stopped and its task waits or goes back to "todo". */
export function stoppedLine(t: Pick<SymccTask, 'role' | 'attempts'>, why: string): string {
  return `${tryLabel(t)}: ${/^restarted\b/.test(why) ? why : `stopped: ${why}`}`
}

/**
 * stoppedLine as an entry to add: "restarted" when `why` says so, else "stopped". Its reason: "changed" for a restart
 * by a change, "stopped" for a stop that was not on purpose; a restart symcc did itself and an on-purpose stop have none.
 */
export const stoppedEntry = (t: Pick<SymccTask, 'role' | 'attempts'>, why: string): TimelineAdd => {
  const restarted = /^restarted\b/.test(why)
  const reason: FailReason | undefined = restarted ? (/^restarted: the task was changed\b/.test(why) ? 'changed' : undefined) : onPurposeStop(why) ? undefined : 'stopped'
  return [restarted ? 'restarted' : 'stopped', stoppedLine(t, why), { try: Number(t.attempts) || 0, ...(reason ? { reason } : {}), ...(!restarted && waitsForOwner(why) ? { owner: true as const } : {}) }]
}

/** T-723: the words of the 'stage' line written when a try's worker starts, and when it hands back (before "prep started"). */
export const WORKER_STARTED = 'worker started'
export const WORKER_HANDED_BACK = 'worker handed back'

/** T-806: why a try failed or was sent back, as a timeline line records it (`reason`). */
export type FailReason = SymccFailReason

/**
 * T-723: "try 2: worker started (role tester)", the 'stage' line of a try whose worker just started: "· merges main in
 * first" for a merge-it-in try (`mergeMain`), and "· same try number (note joined)" when this try number already had a
 * started worker (a change restarted a try that had only just started, T-678; "(task changed)" when no note came).
 * Only that T-678 path gives a try its number back without a "restarted"/"stopped" line: a drive hand-over (handedOff)
 * also takes the number back but writes its own "restarted" line, which already says why, so no mark is added then.
 */
export function workerStartedEntry(t: Pick<SymccTask, 'role' | 'attempts' | 'timeline'>, mergeMain: boolean, agent?: string): TimelineAdd {
  const timeline = t.timeline ?? []
  const last = timeline.findLastIndex(h => h.kind === 'stage' && h.step === 'worker-start' && h.try === (Number(t.attempts) || 0))
  const since = last < 0 ? [] : timeline.slice(last + 1)
  const changed = last >= 0 && !since.some(h => h.kind === 'restarted' || h.kind === 'stopped')
  const again = !changed ? '' : since.some(h => h.kind === 'note') ? ' · same try number (note joined)' : ' · same try number (task changed)'
  return ['stage', `try ${t.attempts}: ${WORKER_STARTED} (role ${roleOf(t)})${mergeMain ? ' · merges main in first' : ''}${again}`, { try: Number(t.attempts) || 0, step: 'worker-start', ...(agent ? { agent } : {}) }]
}

/** T-723: "try 2: worker handed back", the 'stage' line of a try whose worker handed back its report. */
export const workerHandedBackEntry = (t: Pick<SymccTask, 'attempts'>, agent?: string): TimelineAdd => ['stage', `try ${t.attempts}: ${WORKER_HANDED_BACK}`, { try: Number(t.attempts) || 0, step: 'handed-back', ...(agent ? { agent } : {}) }]

/**
 * The timeline lines of a change to task `t` (as it was) with `patch`: the restart line when its
 * worker was stopped (`wasDoing`), "files widened" when files were added, "waits on changed"
 * when its after list changed, the owner's answer and the lead's added note.
 */
export function changeLines(t: Pick<SymccTask, 'role' | 'attempts' | 'files'> & Partial<SymccTask>, patch: Partial<SymccTask>, wasDoing: boolean, answer?: string, note?: string): TimelineAdd[] {
  const lines: TimelineAdd[] = []
  if (wasDoing) lines.push(['restarted', changeRestartLine(t, changedFields(t, patch)), { try: Number(t.attempts) || 0, reason: 'changed' }])
  const widened = filesWidenedLine(t.files ?? [], patch.files)
  if (widened) lines.push(['files-widened', widened])
  const waits = afterChangedLine(t.after ?? [], patch.after)
  if (waits) lines.push(['waits-changed', waits])
  if (answer?.trim()) lines.push(['answer', ownerAnsweredLine(answer)])
  if (note?.trim()) lines.push(['note', noteAddedLine(note)])
  const pj = (patch as { project?: string }).project
  if (pj !== undefined && pj !== ((t as { project?: string }).project ?? '')) lines.push(['project', `project: ${pj || 'none'} (was ${(t as { project?: string }).project || 'none'})`])
  if (patch.merge_into !== undefined && patch.merge_into !== (t.merge_into ?? 'main')) lines.push(['merge-into', `now merges into ${patch.merge_into} (was ${t.merge_into ?? 'main'})`])
  return lines
}

/** "Note (lead, 2026-11-13): <note>" added to `details` as a new paragraph; the old text stays as it was. */
export function addDetailsText(details: string, note: string, day: string): string {
  const para = `Note (lead${day ? `, ${day}` : ''}): ${note.trim()}`
  return details.trim() ? `${details.trimEnd()}\n\n${para}` : para
}

/** 'the lead added a note: “...”', cut to ANSWER_LINE_CHARS. */
export const noteAddedLine = (note: string) => quotedLine('the lead added a note', note)

/** What a running worker is sent when the lead adds a note to its task (the note follows the colon). */
export const STEER_TEXT = (note: string) => `A note was added to your task (from the lead): ${note.trim()}. Take it into account and carry on; don't start over.`

/** T-1244: what a worker that asked the owner is sent when the owner answers (the answer follows the colon). */
export const ANSWER_TEXT = (answer: string) => `The owner answered your question: ${answer.trim()}. Carry on from where you stopped.`

/** T-1244: the timeline line of a try that went on with the same worker after the owner's answer. */
export const ANSWER_SAME_WORKER_LINE = "the owner's answer went to the same worker"

/** 'lead steered the worker: “...”', cut to ANSWER_LINE_CHARS. */
export const noteSteeredLine = (note: string) => quotedLine('lead steered the worker', note)

/** Why a change that gives both `details` (a full rewrite) and `add_details` (a note added) is refused; null when it is fine. */
export function detailsBothRefusal(a: { details?: unknown; add_details?: unknown }): string | null {
  const given = (v: unknown) => typeof v === 'string' && v.trim() !== ''
  return given(a.details) && given(a.add_details) ? 'Nothing changed: give either details (rewrites the whole text) or add_details (adds a note to it), not both. To rewrite and add a note, put the note at the end of the new details.' : null
}

/** How a timeline event went: well (✓), badly (✗), a step of a try (●), or anything else (○). */
export type TimelineTone = 'good' | 'bad' | 'step' | 'other'

/**
 * Every kind of timeline entry symcc writes (T-522), with how it went (its tone, and so its mark). This is the one list:
 * a new kind of event gets its name here.
 */
export const TIMELINE_KINDS = {
  /** the task was made ("created by the owner because ...") */
  created: 'other',
  /** the lead added a note to its details */
  note: 'other',
  /** the owner answered a question */
  answer: 'other',
  /** its after list changed ("waits on changed: ...") */
  'waits-changed': 'other',
  /** files were added to the task (a change, the owner allowing a request, the owner's edits before an approve) */
  'files-widened': 'other',
  /** the owner didn't allow the files a worker asked for */
  'files-refused': 'other',
  /** the owner allowed a git command the guard refused a worker */
  'git-allowed': 'other',
  /** the owner didn't allow it */
  'git-refused': 'other',
  /** moved to or from the backlog */
  'moved-backlog': 'other',
  /** brought back (from the archive, from dropped) */
  retried: 'other',
  /** resumed after a pause */
  resumed: 'other',
  /** T-954: the owner's Run now started this try at once ("try 2: started now by the owner"), past the slots, a paused board or its after list */
  'run-now': 'other',
  /** the label of the task changed */
  project: 'other',
  /** the branch it merges into changed */
  'merge-into': 'other',
  /** someone asked something: the worker asked the owner, the lead asked the owner */
  asked: 'step',
  /** an investigation's worker answered */
  answered: 'step',
  /** a checker step with no verdict (it was stopped, it could not start …) */
  checker: 'step',
  /** the checker passed the try */
  'checker-ok': 'good',
  /** the checker found problems */
  'checker-problems': 'bad',
  /** a try's result that neither merged nor failed (checks passed and waiting, files in the way …) */
  'try-result': 'step',
  /** any other step of a try (a warning, more time given, the tests run again …) */
  step: 'step',
  /** T-616: a try went into a check stage ("checker started", "waits in the merge queue (place 2)"; see withStageTimeline) */
  stage: 'step',
  /** a running worker was stopped and its task starts again (the task was changed) */
  restarted: 'step',
  /** a running worker was stopped (paused, the board paused, the lead's handover …) */
  stopped: 'bad',
  /** a try ran out of time, or went over its limit */
  'out-of-time': 'bad',
  /** the owner rejected the try */
  rejected: 'bad',
  /** the owner approved, but it could not merge (its edits fail the tests …) */
  'approve-failed': 'bad',
  /** a try's result that went badly (tests failed, conflicts, no change, ended without a result …) */
  failed: 'bad',
  /** something kept it from merging or starting ("not merged: ...", "not started: ...") */
  'not-merged': 'bad',
  /** its work was merged (by its try, by an earlier try, or outside the board) */
  merged: 'good',
  /** it is done without a merge (an answered investigation …) */
  done: 'good',
  /** anything else */
  other: 'other',
} as const satisfies Record<string, TimelineTone>

/** The name of a kind of timeline entry (see TIMELINE_KINDS). */
export type TimelineKind = keyof typeof TIMELINE_KINDS

/** A timeline entry (the record saved in board.json). */
export type TimelineEntry = SymccTimelineEntry & TimelineWho

/** One entry to add: its kind, its text and its facts (see TimelineFacts). */
export type TimelineAdd = [kind: TimelineKind, text: string, facts?: TimelineFacts]

/** T-954: whether task `t` was ever started by the owner's Run now (a 'run-now' line): the health check doesn't count
 *  such a start as pushing older tasks back. */
export const ranNow = (t: Pick<SymccTask, 'timeline'>): boolean => (t.timeline ?? []).some(e => e.kind === 'run-now')

/** T-954: whether task `t`'s current try (its `attempts`) was started by the owner's Run now. */
export const ranNowThisTry = (t: Pick<SymccTask, 'timeline' | 'attempts'>): boolean => (t.timeline ?? []).some(e => e.kind === 'run-now' && e.try === Number(t.attempts))

/** Whether `k` is a kind symcc knows (see TIMELINE_KINDS). */
export const isTimelineKind = (k: unknown): k is TimelineKind => typeof k === 'string' && Object.prototype.hasOwnProperty.call(TIMELINE_KINDS, k)

/** The one way a timeline entry is made: `{ at, kind, text, ...facts }`, `at` the time it happened (ISO). */
export const timelineEntry = (kind: TimelineKind, text: string, at: string, facts: TimelineFacts = {}): TimelineEntry => ({ at, kind, text, ...facts })

/** Task timeline `timeline` with entries added (each one [kind, text]), all at time `at`. */
export function withTimeline(timeline: readonly TimelineEntry[] | undefined, at: string, ...adds: TimelineAdd[]): TimelineEntry[] {
  return [...(timeline ?? []), ...adds.map(([kind, text, facts]) => timelineEntry(kind, text, at, facts))]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** When an entry happened, short and in local time: "10:42" for today, "Nov 18 22:49" for an older day; '' when it has no time. */
export function timelineTime(at: string | undefined, nowMs = Date.now()): string {
  const ms = at ? Date.parse(at) : NaN
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const today = new Date(nowMs)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
  return sameDay ? hm : `${MONTHS[d.getMonth()]} ${d.getDate()} ${hm}`
}

/** "10:42  try 1: checker: OK": an entry's line for plain text, its time first when it has one. */
export const timelineLineText = (e: TimelineEntry, nowMs = Date.now()): string => {
  const when = timelineTime(e.at, nowMs)
  const words = timelineLineWords(e)
  return when ? `${when}  ${words}` : words
}

/** The mark drawn for each tone, the same in every view. */
export const TIMELINE_MARK: Record<TimelineTone, string> = { good: '✓', bad: '✗', step: '●', other: '○' }

/** The theme color of each tone's mark (a try's good or bad result is drawn in it too), the same in every view. */
export const TIMELINE_COLOR: Record<TimelineTone, string> = { good: 'success', bad: 'error', step: 'text', other: 'inactive' }

/** A timeline entry in parts (T-512), for drawing. */
export type TimelineEvent = {
  kind: TimelineKind
  tone: TimelineTone
  mark: string
  /** when it happened (ISO), or '' when the entry has no time */
  at: string
  /** the try it is about (0 when it names none) */
  try: number
  /** its "try 2" or "try 3 (role tester)" label ('' when it names none) */
  label: string
  /** the line without its label */
  text: string
  /** what was said before the " → " of a try's result line (else the whole text) */
  said: string
  /** a try's result, after its " → " ('' when there is none) */
  result: string
  /** T-1079: who wrote the line ('' for symcc's own steps; see timelineActor) */
  who: TimelineActor
  /** the name the agent ran under ("symcc-T-3-checker"), '' when none was saved (old entries) */
  agent: string
  /** "worker symcc-T-3" / "checker" / "lead" / "you": drawn dim before the line; '' for symcc's own steps */
  by: string
}

/** T-1079: who wrote a timeline line: an agent (worker, checker, scout), the lead, the owner, or symcc itself (''). */
export type TimelineActor = '' | 'worker' | 'checker' | 'scout' | 'lead' | 'you'

/** A line's "try 2 (role tester): " label split off: [label, try number, the rest], or null when it names no try. */
export function tryParts(text: string): [label: string, n: number, body: string] | null {
  const m = /^(try (\d+)(?: \([^)]*\))?):\s*(.*)$/s.exec(text)
  return m ? [m[1]!, Number(m[2]), m[3]!] : null
}

/** Whether `v` can be a timeline entry read from a file: a record with a text and a kind. */
export function timelineEntryOk(v: unknown): boolean {
  if (!isObj(v)) return false
  const e = v as Partial<TimelineEntry>
  return typeof e.text === 'string' && typeof e.kind === 'string' && (e.at === undefined || typeof e.at === 'string')
}

/** The kinds of a try's result line ("try 2: <what the worker said> → <the result>"), whose text is split at the " → ". */
const RESULT_KINDS = ['merged', 'done', 'failed', 'try-result', 'not-merged', 'approve-failed'] as const satisfies readonly TimelineKind[]

/**
 * A timeline entry as an event to draw: its mark and tone come from its saved kind (TIMELINE_KINDS), never from words in
 * its text. Its try label and, for a try's result, what was said before the " → " and the result after it, are split
 * off the text for drawing only.
 */
export function timelineEvent(e: TimelineEntry): TimelineEvent {
  const kind: TimelineKind = isTimelineKind(e.kind) ? e.kind : 'other'
  const tone: TimelineTone = TIMELINE_KINDS[kind]
  const who = timelineActor(e)
  let parts = tryParts(e.text)
  // a checker's line reads "checker <id>: found problems: ..." / "checker <id>: OK": its own words, with no try label
  if (who === 'checker' && parts) parts = ['', parts[1], parts[2].replace(/^checker:? ?/, '')]
  const text = parts ? parts[2] : e.text
  const isResult = (RESULT_KINDS as readonly string[]).includes(kind)
  const result = parts && isResult && e.result && text.endsWith(` → ${e.result}`) ? e.result : ''
  return {
    kind, tone, mark: TIMELINE_MARK[tone], at: e.at ?? '', try: parts ? parts[1] : 0, label: parts ? parts[0] : '', text,
    said: result ? text.slice(0, text.length - result.length - 3) : text, result,
    who, agent: e.agent ?? '', by: who ? (e.agent ? `${who} ${e.agent}` : who) : '',
  }
}

/** The kinds written by the lead's or the owner's own words. */
const LEAD_KINDS: readonly TimelineKind[] = ['note']
const OWNER_KINDS: readonly TimelineKind[] = ['answer', 'rejected', 'approve-failed', 'run-now']

/**
 * T-1079: who wrote timeline entry `e`, from what was saved with it (`by`) or else its kind: the checker's lines are the
 * checker's, a worker's start and hand-back and the result lines carrying its report are the worker's, a note is the
 * lead's, the owner's answer and rejection are the owner's ("you"); symcc's own steps have no actor ('').
 */
export function timelineActor(e: Pick<TimelineEntry, 'kind' | 'step' | 'result' | 'by'>): TimelineActor {
  if (e.by) return e.by === 'symcc' ? '' : e.by
  const kind = e.kind as TimelineKind
  if (kind === 'checker' || kind === 'checker-ok' || kind === 'checker-problems') return 'checker'
  if (LEAD_KINDS.includes(kind)) return 'lead'
  if (OWNER_KINDS.includes(kind)) return 'you'
  if (kind === 'stage' && (e.step === 'worker-start' || e.step === 'handed-back')) return 'worker'
  if (kind === 'answered') return 'worker'
  if ((RESULT_KINDS as readonly string[]).includes(kind) && e.result) return 'worker'
  return ''
}

/** T-1079: timeline entry `e` as one plain line: its time, who wrote it, then its words ("10:42  checker symcc-T-3-checker: found problems: ..."). */
export function timelineLineWords(e: TimelineEntry): string {
  const v = timelineEvent(e)
  return `${v.by ? `${v.by}: ` : ''}${v.label ? `${v.label}: ` : ''}${v.text}`
}
