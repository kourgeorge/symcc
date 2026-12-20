import type { SymccStatus, SymccTask } from '../../types'
import { type BoardTask, hasMergedChanges, isFinished, waitsForLead, workflowOf } from './board-file'
import { asksMoreTime } from './commands'
import { askText, asksAllow } from './questions'
import { canRunNow, RUN_NOW_KEY, RUN_NOW_LABEL, RUN_NOW_WORD } from './run-now'
import { isAnswered, OVERTIME_OPTIONS, overtimeQuestion, timeLimitOf } from './task'
import { fileWaitText, type KeyHint } from './panel'

/** One action of a task's page (taskActions): `id` names it for each host (the terminal's and VS Code's button key);
 *  `label` is the button's words (never its key: the keys are only in the footer, T-751), `key` the terminal's
 *  hotkey (none: a button without one), `word` the key hint's word, `main` the one action to press (at most one, none
 *  while the task asks something), `group` its group in the page header's button line (see core/page-header.ts):
 *  main (the next step), task, danger (throws work away: Drop, Reject) or page (needs review, copy). */
export type TaskActionId = 'done' | 'analyze' | 'keep-note' | 'ask-more' | 'approve' | 'reject' | 'show-changes' | 'watch' | 'pause' | 'resume' | 'merge-now' | 'retry' | 'run-now' | 'to-todo' | 'stash' | 'role' | 'already-merged' | 'drop' | 'needs-review' | 'copy'
/** Which group of a page header's button line an action is in (in this order, T-751): the one next step, the other
 *  task actions, the ones that throw work away (set apart), and the page's settings and actions (at the end). All
 *  are drawn alike (T-775); the order and the gaps between groups tell them apart. */
export type ActionGroup = 'main' | 'task' | 'danger' | 'page'
export const GROUP_ORDER: readonly ActionGroup[] = ['main', 'task', 'danger', 'page']
export type TaskAction = { id: TaskActionId; label: string; word: string; key?: string; main?: boolean; group: ActionGroup }

/** What a task's page knows beside the task: `worker`, a worker is on it now (Watch worker); `merging`, its
 *  Approve, Done, Analyze by leader, Keep as a note in repo or Merge now still runs (no Approve, Reject, Done, Analyze by leader, Keep as a note in repo, Ask more or
 *  Merge now meanwhile; Show changes stays). */
export type TaskActionCtx = { worker?: boolean; merging?: boolean }

/** The statuses whose page offers "Already merged (h)": work that stopped short of the board's merge (the lead's tool takes more). */
export const MARK_MERGED_FROM: readonly SymccStatus[] = ['failed', 'waiting', 'paused', 'dropped']

/** Whether task `t`'s role can be picked on its page (Role (l)). */
export const canPickRole = (t: Pick<SymccTask, 'status'>): boolean => ['todo', 'paused', 'failed', 'backlog'].includes(t.status)

/** Whether task `t`'s page offers "Already merged" (T-514): its work stopped short of the board's merge and was tried. */
export const canMarkMerged = (t: Pick<BoardTask, 'status' | 'kind' | 'attempts'>): boolean => MARK_MERGED_FROM.includes(t.status) && workflowOf(t).end === 'merge' && t.attempts > 0

/** Whether task `t` asks the owner something (see taskAsks): a running worker over its time limit, or a waiting task
 *  whose finished work does not wait only for the owner's files. */
export const asksOwner = (t: BoardTask): boolean => asksMoreTime(t) || (t.status === 'waiting' && !fileWaitText(t))

/** What task `t` asks the owner, and the answer buttons (answerChoices: [] for a plain question, then only a text box
 *  is shown); null when it asks nothing. A running worker over its time limit asks for more time (the board's
 *  `maxMinutes`, 45 when unknown); a waiting task asks its question, else its note, else "it waits for your answer".
 *  `files`: the files it asks to change (Allow / Don't allow), `overtime`: the "more time?" question. */
export function taskAsks(t: BoardTask, maxMinutes?: number): { text: string; choices: string[]; files: string[]; allow: boolean; overtime: boolean } | null {
  if (!asksOwner(t)) return null
  if (asksMoreTime(t)) return { text: t.ask?.lead?.text || overtimeQuestion(t.id, timeLimitOf(maxMinutes ?? 45, t)), choices: answerChoices(false, [...OVERTIME_OPTIONS]), files: [], allow: false, overtime: true }
  const files = t.ask?.files ?? []
  const allow = asksAllow(t.ask)
  // T-801: the lead's own wording replaces the text; its options are the buttons of a worker's question (not a file request's)
  return { text: askText(t.ask) || t.note || 'it waits for your answer', choices: answerChoices(allow, allow ? undefined : t.ask?.lead?.options?.length ? t.ask.lead.options : t.ask?.options), files: [...files], allow, overtime: false }
}

/** The actions a task's page offers now, in the order its buttons show (the terminal's, VS Code's and OpenCode's,
 *  which keeps those it has a slash command for): by group (GROUP_ORDER: the next step, the other task actions, the
 *  ones that throw work away, the page's), each group in its own order. An answered investigation in review gets
 *  Done, Analyze by leader, Keep as a note in repo and Ask more (in that order) instead of Approve, Reject and Show changes. */
export function canPause(t: BoardTask): boolean {
  return t.status === 'doing' || t.status === 'todo'
}

/** Why the pause tool refuses a task that canPause says no to (a one-line answer). */
export function pauseRefusal(t: BoardTask): string {
  switch (t.status) {
    case 'waiting': return `${t.id} already waits for the owner; answer it or drop it`
    case 'review': return `${t.id} is ready for review; approve or reject it, or move it with stage`
    case 'backlog': return `${t.id} is in the backlog; it doesn't start anyway`
    case 'failed': return `${t.id} failed; retry it to run it again`
    default: return `${t.id} is already ${t.status}`
  }
}

/** T-1578: only a to-do or running task (or one that waits on the lead's own question) can be made to wait for the owner. */
export function canAsk(t: BoardTask): boolean {
  return t.status === 'todo' || t.status === 'doing' || (t.status === 'waiting' && t.ask?.by === 'lead') || waitsForLead(t)
}

/** Why the ask tool refuses a task that canAsk says no to (a one-line answer). */
export function askRefusal(t: BoardTask): string {
  if (t.status === 'review') return `${t.id} is ready for review; approve or reject it, or ask the owner in the chat with the pop-up's header set to ${t.id}`
  return `${t.id} is ${t.status}; ask the owner in the chat (a pop-up with header ${t.id}) — nothing changed`
}

export function taskActions(t: BoardTask, ctx: TaskActionCtx = {}): TaskAction[] {
  const s = t.status
  const open = !isFinished(t)
  const inReview = s === 'review'
  const fileWait = !!fileWaitText(t)
  const a = (id: TaskActionId, label: string, word: string, key?: string, more: Partial<TaskAction> = {}): TaskAction => ({ id, label, word, ...(key ? { key } : {}), group: 'task', ...more })
  const out: (TaskAction | false)[] = ctx.merging
    ? []
    : isAnswered(t)
      ? [a('done', 'Done', 'done', 'a', { main: true }), a('analyze', 'Analyze by leader', 'analyze by leader', 'e'), a('keep-note', 'Keep as a note in repo', 'keep as a note in repo', 'v'), a('ask-more', 'Ask more', 'ask more', 'x')]
      : [inReview && a('approve', 'Approve', 'approve', 'a', { main: true }), inReview && a('reject', 'Reject', 'reject', 'x', { group: 'danger' })]
  out.push(
    // the changes stay open to look at while the merge runs
    ((inReview && !isAnswered(t)) || hasMergedChanges(t)) && a('show-changes', 'Show changes', 'show changes', 'd'),
    !!ctx.worker && a('watch', 'Watch worker', 'watch worker', 'w'),
    // pausing is the next step of a running or waiting-to-run task (T-751)
    canPause(t) && a('pause','Pause', 'pause', 'p', { main: true }),
    s === 'paused' && a('resume', 'Resume', 'resume', 'u', { main: true }),
    fileWait && !ctx.merging && a('merge-now', 'Merge now', 'merge now', 'r', { main: true }),
    (s === 'failed' || s === 'dropped') && a('retry', 'Retry', 'retry', 'r', s === 'failed' ? { main: true } : {}),
    s === 'backlog' && a('to-todo', 'Move to todo', 'move to todo', 'o', { main: true }),
    // T-954: start a worker at once (past the slots, a paused board and, once confirmed, its after list)
    !ctx.merging && canRunNow(t) && a('run-now', RUN_NOW_LABEL, RUN_NOW_WORD, RUN_NOW_KEY),
    (s === 'todo' || s === 'paused' || s === 'failed') && a('stash', 'Stash to backlog', 'stash to backlog', 'z'),
    canPickRole(t) && a('role', 'Role', 'role', 'l'),
    canMarkMerged(t) && a('already-merged', 'Already merged', 'already merged', 'h'),
    // in review x is Reject (or Ask more), so Drop has no key there
    open && a('drop', 'Drop', 'drop', inReview ? undefined : 'x', { group: 'danger' }),
    open && a('needs-review', `${t.needs_review ? '☑' : '☐'} Needs review`, 'needs review', 'n', { group: 'page' }),
    a('copy', 'Copy', 'copy', 'y', { group: 'page' }),
  )
  // one main action at most: the first, and none while the task asks something (its first answer is the one to press)
  let main = !asksOwner(t)
  const list = out.filter((x): x is TaskAction => !!x).map((x): TaskAction => (x.main && main ? ((main = false), { ...x, group: 'main' }) : (({ main: _, ...rest }) => rest)(x)))
  return GROUP_ORDER.flatMap(g => list.filter(x => x.group === g))
}

/** A task action's button words: its label (the keys are in the footer only, T-751). */
export const actionButtonLabel = (x: TaskAction): string => x.label

/** The keys at the bottom of a task's page: one hint per action button with a key (taskActions), in the buttons'
 *  order; then, when more than one try has a saved report (`reports`, their try numbers), "1-3 a try's report"
 *  (unless the answer buttons take the number keys, `answering`: the dim line under them tells those keys,
 *  choiceKeysHint); `runsReport` (T-1104): "Enter on a Runs line: its report"; "y copy", `nav` (T-751: "k j prev/next" when the page has others in its list, see
 *  core/page-header.ts navHint), "↑↓ scroll" and "b back" always come last. */
export function taskKeys(actions: readonly TaskAction[], reports: readonly number[] = [], answering = false, nav: KeyHint | null = null, runsReport = false): KeyHint[] {
  const k = (key: string, word: string): KeyHint => ({ key, word })
  const keys: KeyHint[] = actions.filter(x => x.key && x.id !== 'copy').map(x => k(x.key!, x.word))
  const keyed = answering ? [] : reports.filter(n => n >= 1 && n <= 9)
  if (reports.length > 1 && keyed.length) keys.push(k(keyed.length > 1 ? `${keyed[0]}-${keyed[keyed.length - 1]}` : `${keyed[0]}`, "a try's report"))
  // T-1104: Enter on an agent line of the Runs part shows its report
  if (runsReport) keys.push(k('Enter', 'on a Runs line: its report'))
  return [...keys, k('y', 'copy'), ...(nav ? [nav] : []), k('↑↓', 'scroll'), k('b', 'back')]
}

/** The answer buttons of a waiting task, keyed 1, 2, 3...: Allow / Don't allow / Answer… for a file
 *  or git request (`allow`), else the worker's `options` and Answer…; none (the text box) for a plain question. */
export function answerChoices(allow: boolean, options: readonly string[] | undefined): string[] {
  if (allow) return ['Allow', "Don't allow", 'Answer…']
  if (options?.length) return [...options.slice(0, 8), 'Answer…']
  return []
}
