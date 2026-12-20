// The lead's questions for the owner on the board (see core/questions.ts): the lead's question tool, and the
// owner's answer from the board panel's question page.
import { type Board, type BoardTask, type OwnerQuestion, makeAsk, type QuestionClose, addQuestion, addNotice, askedForYou, NOTICE_CHOICE, NOTICE_READ, answerQuestion, dropQuestion, normQid, questionsText, closedText, boardAnswerLine, openQuestions, QUESTION_MAX, QUESTION_OPTIONS, OPTION_MAX, taskAsks, asksOwner, isAnswered, find, patchTask, putTask } from '../board'
import { clean, squash } from '../core/text'
import { asksAllow } from '../core/questions'
import { type TimelineEntry, OWNER_ANSWER_KINDS } from '../core/timeline'
import { S } from './state'
import type { Host } from '../host'
import { change, load, now, isOn } from './store'
import { findRoot } from './project-root'
import { tellLead, noteForLead, brief } from './tell'
import { sayQuestion } from './voice'
import { runTool, allowAskedFiles, refuseAskedFiles } from './tools'

type In = Record<string, unknown>

/** The pop-up option that sends the owner to the board for the options it can't show: not an answer (T-579). */
export const REST_ON_BOARD = 'the rest on the board'

/** Does pop-up answer `a` pick REST_ON_BOARD (alone, or among a multi-select's comma-joined picks)? Then it is no answer. */
const restOnBoard = (a: string) => a.split(',').some(p => squash(p).toLowerCase() === REST_ON_BOARD)

/** T-1098: the host's pop-up question tool, or '' when the owner writes from a chat app (the pop-up is invisible there: numbered plain text instead). */
export const popup = (): string => (S.chat ? '' : S.W.askPopup)

/** T-1360: OpenCode's built-in question tool: a form with a header, the question, choice buttons and always a free-text box. */
export const FORM_TOOL = 'question'

/**
 * T-1360: the host's question form the lead asks the owner with (OpenCode's `question` tool), or '' when the host has
 * none, or a pop-up tool (popup()) does the job, or the owner writes from a chat app. T-1423: symcc wraps the form's
 * tool (src/hosts/opencode/question.ts, through popupCall), so it ties the form to the board question: an answer on the
 * board closes the form and goes back as the tool's result, and an answer in the form closes the board question.
 */
export const form = (): string => (!S.chat && !S.W.askPopup && S.W.updateWith === 'opencode' ? FORM_TOOL : '')

/** T-1423: the host tool whose calls go through popupCall: the pop-up tool, or OpenCode's question form. */
const askTool = (): string => S.W.askPopup || (S.W.updateWith === 'opencode' ? FORM_TOOL : '')

/** What ends a chat question: how to answer in a chat app, else that the owner can also answer on the board. */
export const answerTail = (): string => (S.chat ? 'reply with the number or your own words' : 'or answer on the board')

/** How the lead offers n options in the chat: with the host's pop-up question tool (it takes at most 4, so with
 *  more the first 3 plus "the rest on the board"), with the host's question form (T-1360), or as numbered plain chat
 *  text when the host has none (T-570). */
export const optionsVia = (n: number): string =>
  popup()
    ? `with ${popup()}${n > 4 ? ` (it takes at most 4 options: show the first 3 plus "${REST_ON_BOARD}", or the owner types one under Other)` : ''}`
    : form()
      ? `with the ${form()} tool (one question in the form, the options as its choices)`
      : 'as numbered plain chat text'

/**
 * T-1360: what a lead note adds when the question is asked with the question form: one question per form with the task
 * id as its header, a dismissed form changes nothing (the question stays on the board), and the owner's pick or typed
 * answer goes into the task as a chat answer (the note says how). '' when there is no form.
 */
export const formTail = (id: string): string =>
  form()
    ? ` Ask it with the ${form()} tool: one question per form, the header ${id}, the options as its choices (the owner can always type their own words). ${S.N.name} ties the form to ${id}'s board question: a board answer closes the form and comes back as its result; a pick or typed answer in the form is put into ${id} for you (the tool result says what was done, and what is left for you; don't do it again). If they dismiss the form, put nothing in: the question stays on the board for them.`
    : ''

/** After "If they answer on the board first …": with a pop-up, one whose header is task `id` is tied to its board question (T-579); '' with none. */
export const popupTied = (id: string): string =>
  popup()
    ? ` Set the ${popup()} question's header to exactly ${id}: ${S.N.name} then ties the pop-up to ${id}'s board question, so whichever the owner answers first closes the other. A board answer comes back as the pop-up's answer; a pop-up answer is put into ${id} for you (the tool result says what was done, and what is left for you).`
    : ''

/** The question tool's actions. */
export const QUESTION_ACTIONS = ['add', 'notice', 'list', 'answer', 'drop'] as const

/** "(1 more question open)" after a close, or '' when none is left. */
const stillOpen = (b: Board) => {
  const open = openQuestions(b)
  return open.length ? ` (${askedForYou(open)} still open)` : ''
}

/** The lead's question tool: add, list, answer (the owner answered in the chat) or drop a question for the owner. */
export async function questionTool(host: Host, a: In): Promise<string> {
  const action = typeof a.action === 'string' && a.action.trim() ? a.action.trim() : 'list'
  if (action === 'list') return questionsText(await load(host))
  if (action === 'notice') {
    const [q, b] = await change(host, x => {
      const [y, q] = addNotice(x, a.text, now())
      return [y, [q, y]] as [Board, [typeof q, Board]]
    })
    sayQuestion(host, b, q.id)
    return `added notice ${q.id} "${q.text}" with one button, ${NOTICE_CHOICE}. It stays on the board under "Questions for you" until the owner marks it read: it never closes on its own. Show it in the chat too, plainly, and say it waits on the board until they mark it read. When they press ${NOTICE_CHOICE} you get a board update ("The owner read notice ${q.id} …"). If they say in the chat that they read it, close it with ${S.N.name} question action answer, id ${q.id} and answer "${NOTICE_READ}".`
  }
  if (action === 'add') {
    const [q, b] = await change(host, x => {
      const [y, q] = addQuestion(x, a.text, a.options, now(), a.multiSelect === true)
      return [y, [q, y]] as [Board, [typeof q, Board]]
    })
    sayQuestion(host, b, q.id)
    const picks = q.multiSelect ? ` The owner may pick more than one: the answer is their picks joined with ", " (e.g. "${q.options.slice(0, 2).join(', ')}").` : ''
    if (popup())
      return `added ${q.id} "${q.text}" with the options ${q.options.join(' | ')} (the owner can also type their own).${picks} It shows on the board under "Questions for you" until it is answered. Ask it briefly in the chat too, offering the options ${optionsVia(q.options.length)}, with the same question text: ${S.N.name} ties that pop-up to ${q.id}, so whichever the owner answers first closes the other, and a board answer comes back as the pop-up's answer. (Next time just ask with ${popup()}: it puts the question on the board by itself.)`
    return `added ${q.id} "${q.text}" with the options ${q.options.join(' | ')} (the owner can also type their own).${picks} It shows on the board under "Questions for you" until it is answered. Ask it briefly in the chat too, offering the options ${optionsVia(q.options.length)}, plus "${answerTail()}". If the owner answers in the chat, close it with ${S.N.name} question action answer, id ${q.id} and their answer; a board answer reaches you at once in a board update ("The owner answered your question ${q.id} …: … Act on it.").`
  }
  if (action === 'answer' || action === 'drop') {
    const id = normQid(a.id)
    if (!id) throw new Error(`id is missing: the question, e.g. Q-3 (see ${S.N.name} question with action list)`)
    const [r, b] = await change(host, x => {
      const [y, r] = action === 'answer' ? answerQuestion(x, id, a.answer, 'chat', now()) : dropQuestion(x, id, now())
      return [y, [r, y]] as [Board, [QuestionClose, Board]]
    })
    if (!r.closed) return `${r.q.id} was already closed (${closedText(r.q)}); nothing changed.${r.q.answered_by === 'board' ? ' Use that answer and tell the owner it was taken.' : ''}`
    if (r.q.notice) return action === 'answer' ? `notice ${r.q.id} closed: the owner read it${stillOpen(b)}` : `notice ${r.q.id} dropped; it is off the board${stillOpen(b)}`
    return action === 'answer' ? `${r.q.id} closed with the owner's answer: "${r.q.answer}"${stillOpen(b)}` : `${r.q.id} dropped; it is off the board${stillOpen(b)}`
  }
  throw new Error(`unknown action "${action}": use one of ${QUESTION_ACTIONS.join(', ')}`)
}

/**
 * The owner answered question `id` on the board (a choice button or their own words): it is closed, and a board
 * update goes to the lead right away (like a finished task), with the answer in its own "act on it" block. What to
 * show the owner, in a toast.
 */
export async function answerOnBoard(host: Host, id: string, answer: string): Promise<string> {
  const text = answer.trim()
  if (!text) throw new Error('type an answer first')
  const r = await change(host, x => answerQuestion(x, id, text, 'board', now()))
  if (!r.closed) return `${r.q.id} was already closed (${closedText(r.q)})`
  // the lead's pop-up asks this very question: it gets the answer (and closes), so no board update as well
  const q = r.q
  if (boardAnswered(q.id, q.answer ?? text, () => tellLead(host, boardAnswerLine(q)))) return `${r.q.id} answered: ${r.q.answer}; the lead's pop-up got it`
  tellLead(host, boardAnswerLine(r.q))
  return `${r.q.id} answered: ${r.q.answer}; the lead will take it from here`
}

// ---------------------------------------------------------------------------------------------------------------
// T-579: the lead's pop-up question (AskUserQuestion in Claude Code) also goes on the board. Each question of the
// call is tied to a board question: the task's own one when it names a task waiting for the owner (a review, an
// answered investigation, a worker's question or file request, more time), else a Q-n (the lead's own open one with
// the same text, or a new one). Whichever the owner answers first closes the other: board answers are returned as
// the pop-up's answer (the open dialog then closes); a pop-up answer closes the Q-n or is put into the task.

/** One question of a pop-up call, as the host's tool takes it (Claude Code's AskUserQuestion input). */
type PopupQuestion = { question: string; header?: string; options?: { label?: unknown }[]; multiSelect?: unknown }

/** A pop-up question's board question: a Q-n, or task `id`'s own question. */
type PopupLink = { kind: 'question' | 'task'; id: string }

/** The pop-ups open now, by the board question they are tied to (Q-3, T-5): each takes the board's answer, and the
 *  usual lead update for it, sent only if the pop-up ends without passing the answer on (the dialog was ended). */
const popupWaits = new Map<string, (answer: string, tell: () => void) => void>()

/**
 * The owner answered board question `id` (a Q-n, or a task's own question: T-5) on the board with `answer`: an open
 * pop-up tied to it gets that answer. Whether one was waiting (then the lead reads the answer there). `tell` sends
 * the lead the usual board update instead; the pop-up runs it (once) if it ends without a result, so the answer
 * isn't lost.
 */
export function boardAnswered(id: string, answer: string, tell: () => void = () => {}): boolean {
  const take = popupWaits.get(id)
  if (!take) return false
  popupWaits.delete(id)
  take(answer, tell)
  return true
}

/** Does task `t` wait for the owner's answer: it asks something (taskAsks), or is in review? */
const waitsForOwner = (t: BoardTask) => asksOwner(t) || t.status === 'review'

/**
 * The task waiting for the owner that pop-up question `q` is about: its header is exactly that task's id (T-5), or
 * undefined. A task id only mentioned in the question text doesn't count (it may be about something else).
 */
export function popupTask(b: Board, q: Pick<PopupQuestion, 'question' | 'header'>): string | undefined {
  const m = /^T-(\d+)$/i.exec(typeof q.header === 'string' ? q.header.trim() : '')
  if (!m) return undefined
  const t = find(b, `T-${m[1]}`) as BoardTask | undefined
  return t && waitsForOwner(t) ? t.id : undefined
}

/** How long (ms) a board answer keeps a pop-up for the same task from opening. */
const BOARD_ANSWER_MS = 10 * 60 * 1000

/**
 * T-1504, T-1516: the task that pop-up question `q` names exactly in its header (T-5), that no longer waits for the
 * owner, and whose latest timeline entry is an owner answer given on the board (`from: 'board'`) less than 10 minutes
 * old (the owner just answered it there, nothing happened after), or undefined. Any other pop-up goes the normal way.
 */
function goneTask(b: Board, q: Pick<PopupQuestion, 'question' | 'header'>): string | undefined {
  const m = /^T-(\d+)$/i.exec(typeof q.header === 'string' ? q.header.trim() : '')
  if (!m) return undefined
  const t = find(b, `T-${m[1]}`) as BoardTask | undefined
  if (!t || waitsForOwner(t)) return undefined
  // symcc's own progress lines (kind 'stage': worker started, answer went to the same worker...) don't count
  const last = (t.timeline as TimelineEntry[] | undefined)?.filter(e => e.kind !== 'stage').at(-1)
  return last && last.from === 'board' && OWNER_ANSWER_KINDS.includes(last.kind) && Date.parse(last.at ?? '') >= Date.now() - BOARD_ANSWER_MS ? t.id : undefined
}

/** The pop-up questions of a call's input (`questions`), each with a text; others left out. */
function popupQuestions(input: Record<string, unknown>): PopupQuestion[] {
  const qs: unknown[] = Array.isArray(input.questions) ? input.questions : []
  return qs.filter((q): q is PopupQuestion => !!q && typeof q === 'object' && typeof (q as PopupQuestion).question === 'string' && !!(q as PopupQuestion).question.trim())
}

/** A pop-up question's option labels as the board keeps them (cleaned, no repeats, no "the rest on the board"), at most QUESTION_OPTIONS.max. */
const labels = (q: PopupQuestion): string[] =>
  [...new Set((Array.isArray(q.options) ? q.options : [])
    .map(o => (o && typeof o.label === 'string' ? clean(squash(o.label), OPTION_MAX) : '')))]
    .filter(l => l && l.toLowerCase() !== REST_ON_BOARD)
    .slice(0, QUESTION_OPTIONS.max)

/**
 * Ties each pop-up question to its board question: a task waiting for the owner that it names, else the lead's open
 * Q-n with the same text, else a new Q-n (one with fewer than 2 options can't be a board question: left untied).
 */
async function linkQuestions(host: Host, qs: PopupQuestion[]): Promise<(PopupLink | undefined)[]> {
  const [links, made, b] = await change(host, x => {
    let y = x
    const added: OwnerQuestion[] = []
    const out = qs.map((q): PopupLink | undefined => {
      const task = popupTask(y, q)
      if (task) return { kind: 'task', id: task }
      if (goneTask(y, q)) return undefined
      const text = clean(squash(q.question), QUESTION_MAX)
      // T-1794: a pop-up that lets the owner pick several options makes (or turns) its Q-n multiSelect
      const multi = q.multiSelect === true
      const same = openQuestions(y).find(o => o.text === text)
      if (same) {
        if (multi && !same.multiSelect && !same.notice) y = { ...y, questions: (y.questions ?? []).map(o => (o.id === same.id ? { ...o, multiSelect: true as const } : o)) }
        return { kind: 'question', id: same.id }
      }
      const opts = labels(q)
      if (opts.length < QUESTION_OPTIONS.min) return undefined
      const [z, nq] = addQuestion(y, q.question, opts, now(), multi)
      y = z
      added.push(nq)
      return { kind: 'question', id: nq.id }
    })
    return [y, [out, added, y]] as [Board, [(PopupLink | undefined)[], OwnerQuestion[], Board]]
  })
  for (const q of made) sayQuestion(host, b, q.id)
  return links
}

/**
 * T-801: the lead's own wording of a task's question goes on the task, so the board shows it instead of symcc's text:
 * its question text, and (for a worker's own question, not a file request or more time) its options as the buttons.
 * It is the `lead` part of the task's ask record, so it goes away with the question (patchTask).
 */
async function leadWording(host: Host, tied: { q: PopupQuestion; link: PopupLink }[]): Promise<void> {
  const mine = tied.filter(x => x.link.kind === 'task')
  if (!mine.length) return
  await change(host, x => {
    let y = x
    for (const { q, link } of mine) {
      const t = find(y, link.id) as BoardTask | undefined
      if (!t || !asksOwner(t)) continue
      const text = clean(squash(q.question), 1000)
      const opts = labels(q)
      const plain = t.status === 'waiting' && !asksAllow(t.ask)
      // more time: the task has no question of its own, so its ask holds only the lead's wording
      const base = t.ask ?? makeAsk('symcc', 'more time?', t.live?.time_ask ?? now())
      const ask = { ...base, lead: { text, ...(plain && opts.length ? { options: opts } : {}) } }
      const patched = find(patchTask(y, link.id, { ask }, now()), link.id) as BoardTask
      // the task itself did not change for the owner: its waiting time stays
      y = putTask(y, { ...patched, updated_at: t.updated_at })
    }
    return y
  }).catch(() => undefined)
}

/** Does `answer` start with "Ask more" (any case)? Only for Ask more, whose "Ask more: <question>" form carries more words. */
const picksAskMore = (answer: string) => answer.trim().toLowerCase().startsWith('ask more')

/**
 * Is `answer` the whole option `label` (any case, only spaces or punctuation after it)? T-1846, T-1848: a typed
 * sentence that starts with a label ("Analyze …", "Allowing a force push is too risky", "Approve once …") is not it.
 */
const isLabel = (answer: string, label: string) => {
  const a = answer.trim().toLowerCase()
  const l = label.toLowerCase()
  return a.startsWith(l) && /^[\s\p{P}]*$/u.test(a.slice(l.length))
}

/**
 * The follow-up question in a pop-up answer of the form "Ask more: <question>", or '' for any other answer: a label
 * written a little differently ("Ask more?", "Ask more (…)", "Ask more — …", "Ask moreover") is a bare Ask more.
 */
export const askMoreQuestion = (answer: string): string => /^ask more\s*:\s*(\S[\s\S]*)$/i.exec(answer.trim())?.[1]?.trim() ?? ''

/**
 * The owner answered task `id`'s question in the pop-up with `answer`: it is put into the task as the board's buttons
 * would (Allow, Don't allow, an answer, more time; Approve, Done, Analyze by leader, Keep as a note in repo). What the lead reads about it.
 */
export async function popupToTask(host: Host, id: string, answer: string): Promise<string> {
  const b = await load(host)
  const t = find(b, id) as BoardTask | undefined
  const n = S.N.name
  if (!t || !waitsForOwner(t)) return `${id} no longer waits for the owner; ${n} put nothing into it.`
  const asks = taskAsks(t, b.max_minutes)
  try {
    if (asks) {
      if (asks.allow && isLabel(answer, "Don't allow")) return `${n} put the owner's answer into ${id}: ${await refuseAskedFiles(host, id)}.`
      if (asks.allow && isLabel(answer, 'Allow')) return `${n} put the owner's answer into ${id}: ${await allowAskedFiles(host, id, false)}.`
      return `${n} put the owner's answer into ${id}: ${await runTool(host, 'change', { task: id, answer: answer.trim() })} Don't send it again with ${n} change.`
    }
    // in review: the merge runs for minutes, so it is started and not waited for (as the board's Approve does)
    const answered = isAnswered(t)
    // "Keep as a note in repo" (and the older "Keep as a note") keeps it as a note; "Analyze by leader" is Done plus one board update
    const keep = answered && (isLabel(answer, 'Keep as a note in repo') || isLabel(answer, 'Keep as a note'))
    const analyze = answered && isLabel(answer, 'Analyze by leader')
    if (keep || analyze || (answered && isLabel(answer, 'Done')) || (!answered && isLabel(answer, 'Approve'))) {
      void runTool(host, 'approve', keep ? { task: id, keep_note: true } : analyze ? { task: id, analyze: true } : { task: id }).then(
        r => noteForLead(`The owner's pop-up answer "${brief(answer)}" on ${id}: ${brief(r)}`),
        (err: Error) => noteForLead(`The owner's pop-up answer "${brief(answer)}" on ${id} failed: ${brief(err.message)}`),
      )
      return `${n} is applying the owner's answer to ${id} (${keep ? 'approve with keep_note' : analyze ? 'approve with analyze' : 'approve'}); a board update says how it ends. Don't approve it again.`
    }
    // T-899: Ask more needs the owner's follow-up question: with it ("Ask more: why …") the task goes back to todo with
    // it, as the board's Ask more box sends it; without it the task stays in review (never Done) and the lead asks for it
    if (answered && picksAskMore(answer)) {
      const question = askMoreQuestion(answer)
      if (question) return `${n} put the owner's answer into ${id}: ${await runTool(host, 'reject', { task: id, reason: question })} Don't send it again with ${n} reject.`
      return `The owner picked Ask more on ${id}: ${n} left it in review (it is not done). Ask the owner for their follow-up question now, in the chat (they can also type it in the Ask more box on ${id}'s board page), then send it with ${n} reject ${id} and their question as the reason. Don't approve ${id}.`
    }
  } catch (err) {
    return `${n} could not put the owner's answer into ${id} (${(err as Error).message}): do it yourself.`
  }
  return `${n} did not apply this answer to ${id}: do it yourself (e.g. ${n} reject ${id} with the owner's reason or follow-up question).`
}

/** The words the host's tool result has when the owner turned the tool call down (Claude Code: "The user doesn't want to proceed with this tool use. The tool use was rejected …"). */
const REFUSED = /doesn['’]t want to proceed|tool use was rejected/i

/**
 * Did pop-up result `r` end turned down: the call was refused (`{ deny }`), or it failed (`isError: true`) because
 * the owner rejected it (the refusal words in its text or result)? Closing it with no answer is not that, and an
 * answered result never is, even when its question or answer has those words.
 */
export function turnedDown(r: unknown): boolean {
  if (!r || typeof r !== 'object') return false
  const x = r as { deny?: unknown; isError?: unknown; text?: unknown; result?: unknown }
  if (typeof x.deny === 'string' && x.deny) return true
  if (x.isError !== true) return false
  return [x.text, x.result].some(v => typeof v === 'string' && REFUSED.test(v))
}

/** The timeline note of a Q-n dropped because the owner turned its pop-up down (T-753). */
export const TURNED_DOWN_NOTE = 'the owner turned the question down in the chat'

/** Drops the open Q-ns `ids` because the owner turned their pop-up down: the ids it dropped. */
async function dropTurnedDown(host: Host, ids: string[]): Promise<string[]> {
  return change(host, x => {
    let y = x
    const gone: string[] = []
    for (const id of ids) {
      try {
        const [z, r] = dropQuestion(y, id, now(), TURNED_DOWN_NOTE)
        y = z
        if (r.closed) gone.push(r.q.id)
      } catch {
        // no longer on the board: nothing to drop
      }
    }
    return [y, gone] as [Board, string[]]
  }).catch(() => [] as string[])
}

/** What the pop-up tool answers when the board's answers came first: the questions asked and an answer for each (keyed by question text). */
export type PopupBoardResult = { result: { questions: unknown; answers: Record<string, string> }; context: string[] }

/**
 * The lead's call (`agentId` undefined) of the host's pop-up question tool with `input`: its questions are tied to
 * board questions (see linkQuestions), `notice` shows "or answer on the board (Q-3)" under the open dialog, and
 * `open` (the host's own dialog: next(e) in Claude Code) races the board. When the board answers every tied question
 * first, those answers are the tool's result (the host then closes the dialog). When the dialog answers first, its
 * answers close the Q-ns and go into the tasks, and what was done rides along as context. Any other call (an
 * agent's, or with symcc not on here) is only `open()`.
 */
export async function popupCall<R>(host: Host, agentId: string | undefined, input: Record<string, unknown>, open: () => Promise<R>, notice: (text: string | undefined) => void): Promise<R | PopupBoardResult> {
  if (agentId || !askTool()) return open()
  const qs = popupQuestions(input)
  if (!qs.length || !(await findRoot(host)) || S.guardOnly || !(await isOn(host))) return open()
  // T-1504: every question names a task that no longer waits (the board answered it): nothing to ask or add
  const b0 = await load(host)
  const gone = qs.map(q => goneTask(b0, q))
  if (gone.every(Boolean)) {
    const ids0 = [...new Set(gone as string[])]
    const text = `${ids0.join(', ')} ${ids0.length > 1 ? "don't" : "doesn't"} wait for the owner any more (answered on the board or moved on): nothing to ask. Read ${ids0.length > 1 ? 'them' : 'it'} with ${S.N.name} board task ${ids0[0]}.`
    return { result: { questions: input.questions, answers: Object.fromEntries(qs.map(q => [q.question, text])) }, context: [text] }
  }
  const links = await linkQuestions(host, qs)
  const tied = qs.flatMap((q, i) => (links[i] ? [{ q, link: links[i]! }] : []))
  if (!tied.length) return open()
  await leadWording(host, tied)
  // the board may close the dialog only when it can answer every question in it: with an untied one (e.g. free
  // text) board answers are kept, but the dialog stays open for the rest
  const boardCloses = tied.length === qs.length && qs.length === (Array.isArray(input.questions) ? input.questions.length : 0)
  // the board's answers, by question text (as the pop-up's result keys them)
  const fromBoard: Record<string, string> = {}
  const ids = [...new Set(tied.map(x => x.link.id))]
  let left = ids.length
  let allIn = () => {}
  const boardDone = new Promise<void>(res => (allIn = res))
  const takers = new Map<string, (answer: string, tell: () => void) => void>()
  // the lead updates of the board answers taken so far: sent only when the pop-up ends without passing them on
  const tells: (() => void)[] = []
  const tellBoardAnswers = () => {
    for (const t of tells.splice(0)) {
      try {
        t()
      } catch {
        // one failed update doesn't stop the others
      }
    }
  }
  for (const id of ids) {
    const take = (answer: string, tell: () => void) => {
      tells.push(tell)
      for (const x of tied) if (x.link.id === id) fromBoard[x.q.question] = answer
      if (--left === 0) allIn()
    }
    takers.set(id, take)
    popupWaits.set(id, take)
  }
  const name = S.N.name
  // T-753: drops the Q-ns not answered on the board yet (a task's own question stays: the task keeps waiting), and
  // says so for the lead; '' when none was dropped
  const dropAll = async (): Promise<string> => {
    const qids = [...new Set(tied.filter(x => x.link.kind === 'question' && fromBoard[x.q.question] === undefined).map(x => x.link.id))]
    const gone = qids.length ? await dropTurnedDown(host, qids) : []
    return gone.length ? `${name} dropped ${gone.join(', ')} from the board because the owner turned the pop-up down; ask again in the chat if it still matters.` : ''
  }
  notice(`or answer on the board (${ids.join(', ')})`)
  let won: { board: true } | { dialog: R }
  try {
    const opened = open()
    // once the board has won, the dialog is closed under it: how it ends no longer matters
    opened.catch(() => undefined)
    const dialog = opened.then(r => ({ dialog: r }))
    won = await (boardCloses ? Promise.race([dialog, boardDone.then(() => ({ board: true as const }))]) : dialog)
  } catch (err) {
    // the dialog (or the turn) ended without a result: the board answers already taken reach the lead the usual way
    tellBoardAnswers()
    // T-753: it ended because the owner turned it down: its Q-ns come off the board, and the lead hears it in a note
    if (err instanceof Error && REFUSED.test(err.message)) {
      const line = await dropAll()
      if (line) noteForLead(line)
    }
    throw err
  } finally {
    for (const [id, take] of takers) if (popupWaits.get(id) === take) popupWaits.delete(id)
  }
  if ('board' in won)
    return { result: { questions: input.questions, answers: fromBoard }, context: [`The owner answered on the ${name} board (${ids.join(', ')}), which closed the ${S.W.askPopup ? 'pop-up' : 'form'}; the board question is closed. Act on the answer and don't ask again.`] }
  const r = won.dialog
  // T-753: the owner turned the pop-up down (or it was refused): its Q-ns come off the board, and the lead is told;
  // a task's own question is left as it is (the task keeps waiting for the owner)
  if (turnedDown(r)) {
    const line = await dropAll()
    tellBoardAnswers()
    if (!line) return r
    // a refusal ({ deny }) carries no context: the lead hears it in a note instead
    if (!r || typeof r !== 'object' || 'deny' in (r as object)) {
      noteForLead(line)
      return r
    }
    const had = (r as { context?: readonly string[] }).context ?? []
    return { ...r, context: [...had, line] }
  }
  const res = (r as { result?: { answers?: unknown; response?: unknown } } | null)?.result
  const answers = { ...((res?.answers ?? {}) as Record<string, unknown>) }
  const typed = typeof res?.response === 'string' ? res.response.trim() : ''
  const notes: string[] = []
  // the owner typed instead of picking (only `response`, no answers): with one question that is its answer;
  // with more, which one it answers is unknown, so the lead is told what is still open
  if (typed && !Object.values(answers).some(a => typeof a === 'string' && a.trim())) {
    if (qs.length === 1) answers[qs[0]!.question] = typed
    else {
      const open = [...new Set(tied.filter(x => fromBoard[x.q.question] === undefined).map(x => x.link.id))]
      if (open.length)
        notes.push(`The owner typed "${brief(typed)}" instead of picking, so ${name} could not tell which question it answers: ${open.join(', ')} still ${open.length === 1 ? 'waits' : 'wait'} on the board. Close ${open.length === 1 ? 'it' : 'them'} yourself from their words (${name} question action answer for a Q-n, ${name} change with answer, approve or reject for a task), or ask again.`)
    }
  }
  for (const { q, link } of tied) {
    const board = fromBoard[q.question]
    if (board !== undefined) {
      notes.push(`${link.id} was already answered on the board: "${brief(board)}" (that answer stands for it).`)
      continue
    }
    const a = answers[q.question]
    if (typeof a !== 'string' || !a.trim()) continue
    if (restOnBoard(a)) {
      notes.push(`The owner picked "${REST_ON_BOARD}" for ${link.id}: that is no answer, so ${link.id} stays open on the board. A board update tells you their answer; don't ask again.`)
      continue
    }
    if (link.kind === 'question') {
      await change(host, x => answerQuestion(x, link.id, a, 'chat', now())).catch(() => undefined)
      notes.push(`${name} closed ${link.id} on the board with the owner's answer "${brief(a)}".`)
    } else notes.push(await popupToTask(host, link.id, a))
  }
  if (!r || typeof r !== 'object') {
    // no result to carry the notes: the board answers reach the lead the usual way
    tellBoardAnswers()
    return r
  }
  if (!notes.length) return r
  const had = (r as { context?: readonly string[] }).context ?? []
  return { ...r, context: [...had, ...notes] }
}

