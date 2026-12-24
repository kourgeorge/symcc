// The lead's questions for the owner that are not about one task ("raise the version?", "add a scout?"): kept on
// the board file (board.questions), so they don't scroll away in the chat. Open ones show in the board panel's
// "Questions for you" list, in the band; an answer (on the board or in the chat) closes one,
// and it stays in the file as timeline.
import type { SymccAsk } from '../../types'
import { clean, isObj, squash, plural } from './text'
import { OWNER_ANSWER_KINDS } from './timeline'

/**
 * One question for the owner: the one Ask record (see SymccAsk in types) with an id. `by` is 'lead'. `answer` and
 * `answered_at` are set once it is closed; `dropped` when the lead took it back.
 */
export type OwnerQuestion = SymccAsk & {
  /** "Q-3" */
  id: string
  /** 2 to 6 short choices (always a list here, maybe empty in an old file); the owner may also type their own answer */
  options: string[]
  /** T-1794: the owner may pick more than one option (the pop-up asked with multiSelect); the answer is the picks joined with ", ", as the pop-up returns them */
  multiSelect?: true
  /** where the answer came from: the board's buttons or box, or the chat (the lead put it in) */
  answered_by?: 'board' | 'chat'
  /** T-1241: a notice, not a question: the lead's message the owner must mark read (one choice, NOTICE_CHOICE) */
  notice?: true
  /** the lead took the question back (action drop) */
  dropped?: boolean
  /** why it was dropped, when it wasn't the lead's own drop (T-753: "the owner turned the question down in the chat") */
  drop_note?: string
}

/** T-1794, T-1796: the marks before a multiSelect question's options on the boards: ticked or not. */
export const PICK_MARK = { on: '[x] ', off: '[ ] ' } as const

/** T-1794, T-1796: the choice that sends a multiSelect question's ticked options together (the one after its options). */
export const SEND_PICKS = 'Send picks'

/** T-1796: how many of a multiSelect question's options get a choice on the terminal boards (with Send picks and Answer… they fit keys 1-9). */
export const MULTI_PICK_MAX = 7

/** T-1794: question `q` lets the owner pick several options (a notice never does). */
export const isMultiPick = (q: Pick<OwnerQuestion, 'multiSelect' | 'notice'>): boolean => q.multiSelect === true && !q.notice

/** T-1794: a multiSelect answer: the picked options in their order in `options`, then the owner's own words, joined
 *  with ", " (as the pop-up joins them). The lead is told this format (app/questions.ts) and OpenCode splits it back. */
export function joinPicks(options: readonly string[], picks: Iterable<string>, typed = ''): string {
  const on = new Set(picks)
  return [...options.filter(o => on.has(o)), typed.trim()].filter(Boolean).join(', ')
}

const strs = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every(x => typeof x === 'string') ? (v as string[]) : undefined)

/**
 * T-1479: a git command the guard refused a worker, which the owner may allow: the exact command text and why it was
 * refused. An Ask record holds it in `git` (shown as Allow / Don't allow, like a file request's `files`).
 * T-1490: `places`: the folders git runs in (gitPlaces), so Allow covers the command only there; a request without
 * them (an older symcc saved it) can't be allowed.
 */
export type GitRequest = { command: string; reason: string; places?: string[] }

/** T-1490: `v` as the folders of a git request or an allowed git command: a list of full paths (as gitPlaces gives them), or undefined. */
export const gitPlacesOf = (v: unknown): string[] | undefined => {
  const p = strs(v)
  return p?.length && p.every(x => x.startsWith('/')) ? [...p] : undefined
}

/** An Ask record as the board keeps it: SymccAsk, and `git` for a git request (see GitRequest). */
export type Ask = SymccAsk & { git?: GitRequest; /** T-1641: a file request or a checker stop the lead decides first (mode auto): the task waits for the lead, not the owner */ for_lead?: true }

/** `v` as one Ask record (see SymccAsk), with only the fields it may hold; undefined when it is not one. */
export function cleanAsk(v: unknown): Ask | undefined {
  if (!isObj(v)) return undefined
  const r = v as Record<string, unknown>
  if (typeof r.text !== 'string' || !(r.by === 'worker' || r.by === 'lead' || r.by === 'symcc')) return undefined
  const a: Ask = { by: r.by, text: r.text, asked_at: typeof r.asked_at === 'string' ? r.asked_at : '' }
  const options = strs(r.options)
  if (options?.length) a.options = options
  const files = strs(r.files)
  if (files?.length) a.files = files
  const git = r.git
  if (isObj(git) && typeof (git as { command?: unknown }).command === 'string' && (git as { command: string }).command.trim()) {
    a.git = { command: (git as { command: string }).command, reason: typeof (git as { reason?: unknown }).reason === 'string' ? (git as { reason: string }).reason : '' }
    // T-1490: the folders as gitPlaces gives them (full paths); a list with anything else is dropped (the request then can't be allowed)
    const places = gitPlacesOf((git as { places?: unknown }).places)
    if (places) a.git.places = places
  }
  if (r.for_lead === true && (a.files?.length || a.options?.length)) a.for_lead = true
  if (typeof r.answer === 'string') a.answer = r.answer
  if (typeof r.answered_at === 'string' && r.answered_at) a.answered_at = r.answered_at
  const lead = r.lead
  if (isObj(lead) && typeof (lead as { text?: unknown }).text === 'string' && (lead as { text: string }).text.trim()) {
    const lo = strs((lead as { options?: unknown }).options)
    a.lead = { text: (lead as { text: string }).text, ...(lo?.length ? { options: lo } : {}) }
  }
  return a
}

/** An Ask record (see SymccAsk) made by `by` at `at`; empty options and files are left out. */
export function makeAsk(by: SymccAsk['by'], text: string, at: string, extra: { options?: readonly string[]; files?: readonly string[]; git?: GitRequest; for_lead?: boolean } = {}): Ask {
  return { by, text, asked_at: at, ...(extra.for_lead && (extra.files?.length || extra.options?.length) ? { for_lead: true as const } : {}), ...(extra.options?.length ? { options: [...extra.options] } : {}), ...(extra.files?.length ? { files: [...extra.files] } : {}), ...(extra.git ? { git: { ...extra.git, ...(extra.git.places ? { places: [...extra.git.places] } : {}) } } : {}) }
}

/** What the owner is shown of an ask: the lead's own wording (T-801) when it has one, else the asker's text. */
/** True when a waiting ask is a request the owner allows or refuses: a file request or a git request. */
export const asksAllow = (a?: Pick<Ask, 'files' | 'git'> | null): boolean => !!a?.files?.length || !!a?.git

export const askText =(a: Pick<SymccAsk, 'text' | 'lead'> | null | undefined): string => a?.lead?.text || a?.text || ''

/** The fewest and most choices a question may have. */
export const QUESTION_OPTIONS = { min: 2, max: 6 } as const
/** A choice is cut to this many characters (it is a button). */
export const OPTION_MAX = 60
/** A question is cut to this many characters. */
export const QUESTION_MAX = 500
/** At most this many closed questions are kept as timeline; older ones are let go. */
export const QUESTIONS_KEPT = 50

type WithQuestions = { questions?: OwnerQuestion[]; next_question?: number }

/** "q3", "Q-3", "3" and " Q-003 " all become "Q-3"; anything else is only trimmed. */
export const normQid = (id: unknown) => {
  const s = String(id ?? '').trim()
  const m = /^(?:q-?)?0*(\d+)$/i.exec(s)
  return m ? `Q-${m[1]}` : s
}

/** T-1241: the one choice of a notice, and the answer the lead puts in when the owner said in the chat they read it. */
export const NOTICE_CHOICE = 'Got it'
export const NOTICE_READ = 'read'

/** Is question `q` still open (not answered, not dropped)? */
export const isOpenQuestion = (q: Pick<OwnerQuestion, 'answered_at' | 'dropped'>) => !q.answered_at && !q.dropped

/** The open questions of board `b`, oldest first. */
export function openQuestions<Q extends Pick<OwnerQuestion, 'answered_at' | 'dropped'>>(b: { questions?: readonly Q[] }): Q[] {
  return (b.questions ?? []).filter(isOpenQuestion)
}

/** "1 question for you", "2 questions for you"; '' for none. */
export const questionsForYou = (n: number) => (n > 0 ? `${plural(n, 'question')} for you` : '')

/** "1 notice for you", "2 questions for you", "1 question and 1 notice for you" (T-1241); '' for none. */
export function askedForYou(qs: readonly Pick<OwnerQuestion, 'notice'>[]): string {
  const notices = qs.filter(q => q.notice).length
  const questions = qs.length - notices
  if (!notices) return questionsForYou(questions)
  if (!questions) return `${plural(notices, 'notice')} for you`
  return `${plural(questions, 'question')} and ${plural(notices, 'notice')} for you`
}

/** The title over the open questions in the board panel: "Questions for you (2)". */
export const questionsLabel = (n: number) => `Questions for you (${n})`

/** The question entries from the file made usable (bad entries left out), or undefined when there is no usable list. */
export function cleanQuestions(v: unknown): OwnerQuestion[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: OwnerQuestion[] = []
  const seen = new Set<string>()
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    const id = normQid(r.id)
    if (!/^Q-\d+$/.test(id) || seen.has(id) || typeof r.text !== 'string') continue
    seen.add(id)
    const base = cleanAsk({ ...r, by: 'lead' }) ?? { by: 'lead' as const, text: r.text, asked_at: '' }
    const q: OwnerQuestion = { ...base, id, options: base.options ?? [] }
    if (typeof r.answer === 'string') q.answer = r.answer
    if (typeof r.answered_at === 'string' && r.answered_at) q.answered_at = r.answered_at
    if (r.answered_by === 'board' || r.answered_by === 'chat') q.answered_by = r.answered_by
    if (r.notice === true) q.notice = true
    if (r.multiSelect === true && !q.notice) q.multiSelect = true
    if (r.dropped === true) {
      q.dropped = true
      if (typeof r.drop_note === 'string' && r.drop_note) q.drop_note = r.drop_note
    }
    out.push(q)
  }
  return out
}

/** The next free question number of `b` (never one already used). */
function nextNumber(b: WithQuestions): number {
  const top = Math.max(0, ...(b.questions ?? []).map(q => Number(/^Q-(\d+)$/.exec(q.id)?.[1] ?? 0)))
  return Math.max(Number.isInteger(b.next_question) && b.next_question! >= 1 ? b.next_question! : 1, top + 1)
}

/** At most QUESTIONS_KEPT closed questions, the newest; every open one is kept. */
function trimmed(qs: OwnerQuestion[]): OwnerQuestion[] {
  const closed = qs.filter(q => !isOpenQuestion(q))
  const extra = closed.length - QUESTIONS_KEPT
  if (extra <= 0) return qs
  const gone = new Set(closed.slice(0, extra).map(q => q.id))
  return qs.filter(q => !gone.has(q.id))
}

/** Adds question `text` with `options` to board `b`: the new board and the question. Throws when the text or the options don't do. */
export function addQuestion<B extends WithQuestions>(b: B, text: unknown, options: unknown, at: string, multiSelect = false): [B, OwnerQuestion] {
  const words = clean(squash(String(text ?? '')), QUESTION_MAX)
  if (!words) throw new Error('text is missing: the question for the owner, plain and short')
  const opts = [...new Set((Array.isArray(options) ? options : []).map(o => clean(squash(String(o ?? '')), OPTION_MAX)).filter(Boolean))]
  if (opts.length < QUESTION_OPTIONS.min || opts.length > QUESTION_OPTIONS.max)
    throw new Error(`options: give ${QUESTION_OPTIONS.min} to ${QUESTION_OPTIONS.max} short choices (the owner can always type their own answer too); got ${opts.length}`)
  const n = nextNumber(b)
  const q: OwnerQuestion = { id: `Q-${n}`, by: 'lead', text: words, options: opts, asked_at: at, ...(multiSelect ? { multiSelect: true as const } : {}) }
  return [{ ...b, questions: trimmed([...(b.questions ?? []), q]), next_question: n + 1 }, q]
}

/** T-1241: adds notice `text` (one choice, Got it) to board `b`: the new board and the notice. */
export function addNotice<B extends WithQuestions>(b: B, text: unknown, at: string): [B, OwnerQuestion] {
  const words = clean(squash(String(text ?? '')), QUESTION_MAX)
  if (!words) throw new Error('text is missing: the notice for the owner, in plain words')
  const n = nextNumber(b)
  const q: OwnerQuestion = { id: `Q-${n}`, by: 'lead', text: words, options: [NOTICE_CHOICE], asked_at: at, notice: true }
  return [{ ...b, questions: trimmed([...(b.questions ?? []), q]), next_question: n + 1 }, q]
}

/** Question `id` of board `b`, or undefined. */
export const findQuestion = (b: WithQuestions, id: unknown) => (b.questions ?? []).find(q => q.id === normQid(id))

/** What closing a question did: `q` as it is now; `closed` false when it was already closed (nothing changed). */
export type QuestionClose = { q: OwnerQuestion; closed: boolean }

/** Closes question `id` with `answer`, given `by` the board or the chat. Already closed: nothing changes. Throws when there is no such question or no answer. */
export function answerQuestion<B extends WithQuestions>(b: B, id: unknown, answer: unknown, by: 'board' | 'chat', at: string): [B, QuestionClose] {
  const q = findQuestion(b, id)
  if (!q) throw new Error(`${normQid(id) || 'that question'} is not on the board (see question with action list)`)
  if (!isOpenQuestion(q)) return [b, { q, closed: false }]
  const words = clean(String(answer ?? ''), 2000)
  if (!words) throw new Error('answer is missing: the owner\'s answer, in their words or the option they picked')
  const done: OwnerQuestion = { ...q, answer: words, answered_at: at, answered_by: by }
  return [{ ...b, questions: trimmed((b.questions ?? []).map(x => (x.id === q.id ? done : x))) }, { q: done, closed: true }]
}

/** Takes question `id` back (the lead's drop; `note` says why when it was something else): closed without an answer. Already closed: nothing changes. */
export function dropQuestion<B extends WithQuestions>(b: B, id: unknown, at: string, note = ''): [B, QuestionClose] {
  const q = findQuestion(b, id)
  if (!q) throw new Error(`${normQid(id) || 'that question'} is not on the board (see question with action list)`)
  if (!isOpenQuestion(q)) return [b, { q, closed: false }]
  const done: OwnerQuestion = note ? { ...q, dropped: true, answered_at: at, drop_note: note } : { ...q, dropped: true, answered_at: at }
  return [{ ...b, questions: trimmed((b.questions ?? []).map(x => (x.id === q.id ? done : x))) }, { q: done, closed: true }]
}

/** One question as a line: "Q-3 Raise the version? (Yes | No)". */
export const questionLine = (q: OwnerQuestion) => q.notice ? `${q.id} notice: ${q.text}` : `${q.id} ${q.text}${q.options?.length ? ` (${q.options.join(' | ')})` : ''}`

/** How a closed question ended, in a few words: 'answered on the board: "Yes"', 'dropped'. */
export function closedText(q: OwnerQuestion): string {
  if (q.dropped) return q.drop_note ? `dropped: ${q.drop_note}` : 'dropped'
  if (q.notice) return `read ${q.answered_by === 'chat' ? 'in the chat' : 'on the board'} at ${q.answered_at ?? ''}`
  return `answered ${q.answered_by === 'chat' ? 'in the chat' : 'on the board'}: "${q.answer ?? ''}"`
}

/** The block the lead gets, in a board update sent at once, when the owner answered its question on the board. */
export function boardAnswerLine(q: OwnerQuestion): string {
  if (q.notice) return `The owner read notice ${q.id} (${q.text.split(/\s+/).slice(0, 6).join(' ')}). It is closed.`
  const answer = (q.answer ?? '').trim()
  const end = /[.?!]$/.test(answer) ? '' : '.'
  return `The owner answered your question ${q.id} ("${q.text}"): ${answer}${end} The question is closed. Act on it.`
}

/** The question tool's list: the open questions, then the last few closed ones. */
export function questionsText(b: WithQuestions, recent = 5): string {
  const open = openQuestions(b)
  const closed = (b.questions ?? []).filter(q => !isOpenQuestion(q)).slice(-recent).reverse()
  const L = [open.length ? `Open questions for the owner (${open.length}):` : 'No open questions for the owner.', ...open.map(q => `- ${questionLine(q)}`)]
  if (closed.length) L.push('', 'Closed lately (newest first):', ...closed.map(q => `- ${q.id} ${q.text}: ${closedText(q)}`))
  return L.join('\n')
}

/**
 * T-1930: a question for the owner that is closed now, as the VS Code chat shows it where it was asked: its `id` (Q-3,
 * or the task's T-n), the question, when it was asked and closed, and `said`, how it ended ("answered: Yes",
 * "dropped"). Read only from what the board keeps: the lead's closed questions (board.questions), and a task's
 * timeline, where an "asked" line is closed by the owner's answer line after it (OWNER_ANSWER_KINDS).
 */
export type ClosedAsk = { id: string; title: string; askedMs: number; closedMs?: number; said: string }

/** The words of an owner's answer line of kind `kind` with text `text` ('the owner answered: “Yes”' → 'Yes'). */
function answerWords(kind: string, text: string): string {
  if (kind === 'files-widened' || kind === 'git-allowed') return 'Allow'
  if (kind === 'files-refused' || kind === 'git-refused') return "Don't allow"
  return /answered[^:]*: “(.*)”$/s.exec(text)?.[1] ?? text
}

/**
 * Whether an owner's answer line of kind `kind` closes the asked question `title`: a files line only a file request
 * (the lead's change can widen files, and writes that line before its "answer" line), a git line only a git request.
 */
function answers(title: string, kind: string): boolean {
  if (!OWNER_ANSWER_KINDS.includes(kind)) return false
  if (kind.startsWith('files-')) return /^(worker asked )?for more files\b/.test(title)
  if (kind.startsWith('git-')) return /^(worker asked )?to run a git command\b/.test(title)
  return true
}

const msOf = (s: string | undefined) => {
  const n = s ? Date.parse(s) : NaN
  return Number.isFinite(n) ? n : undefined
}

/** T-1930: the closed questions of view `v` (see ClosedAsk), oldest asked first. */
export function closedAsks(v: {
  questions?: readonly Pick<OwnerQuestion, 'id' | 'text' | 'asked_at' | 'answer' | 'answered_at' | 'dropped' | 'notice'>[]
  tasks?: readonly { id: string; timeline?: readonly { at?: string; kind: string; text: string; by?: string }[] }[]
}): ClosedAsk[] {
  const out: ClosedAsk[] = []
  for (const q of v.questions ?? []) {
    const askedMs = msOf(q.asked_at)
    if (isOpenQuestion(q) || askedMs === undefined) continue
    const closedMs = msOf(q.answered_at)
    const said = q.dropped ? 'dropped' : `answered: ${q.notice ? q.answer || NOTICE_CHOICE : (q.answer ?? '')}`
    out.push({ id: q.id, title: q.text, askedMs, ...(closedMs !== undefined ? { closedMs } : {}), said })
  }
  for (const t of v.tasks ?? []) {
    const lines = t.timeline ?? []
    lines.forEach((e, i) => {
      const title = askedTitle(e)
      const askedMs = msOf(e.at)
      if (title === undefined || askedMs === undefined) return
      const rest = lines.slice(i + 1)
      const end = rest.findIndex(x => askedTitle(x) !== undefined || answers(title, x.kind))
      const a = end < 0 ? undefined : rest[end]!
      if (!a || !answers(title, a.kind)) return
      const closedMs = msOf(a.at)
      out.push({ id: t.id, title, askedMs, ...(closedMs !== undefined ? { closedMs } : {}), said: `answered: ${answerWords(a.kind, a.text)}` })
    })
  }
  return out.sort((a, b) => a.askedMs - b.askedMs)
}

/**
 * The question a task's timeline line `e` put to the owner, or undefined when it asked none: a worker's "asked" line
 * (its question, file or git request), and the lead's "the lead asked: “…”" (an "asked" line, or the "stopped" line
 * when it stopped a running worker to ask). The owner's own "asked more" line is kind "asked" too, but asks no one.
 */
function askedTitle(e: { kind: string; text: string; by?: string }): string | undefined {
  const body = e.text.replace(/^try \d+: /, '').replace(/^stopped: /, '')
  const lead = /^the lead asked: “(.*)”$/s.exec(body)?.[1]
  if ((e.kind === 'asked' || (e.kind === 'stopped' && e.by === 'lead')) && lead !== undefined) return lead
  if (e.kind !== 'asked' || e.by === 'you' || /^the owner asked\b/.test(body)) return undefined
  if (e.by !== 'worker' && !/^worker asked\b/.test(body)) return undefined
  return body.replace(/^worker asked: /, '')
}
