// The commits of a task and the commit message.
import type { SymccRun, SymccTask } from '../../types'
import { DEFAULT_NAME, cleanName } from '../name'
import { createdWith, pullRequestSignLine } from '../../prompts/created-with'
import { type ChangeSize, isSha } from './board-file'
import { hideSecrets } from './secrets'
import { originOf } from './origin'
import { ellipsis } from './text'

// ---------------- the commits of a task ----------------

/**
 * The runs with commit ids `shas` added to the last try (no repeats, only full ids). With no
 * try at all (a task from before tries were kept) the runs stay as they are.
 */
export function addCommits(runs: SymccRun[] | undefined, shas: readonly string[]): SymccRun[] {
  const out = [...(runs ?? [])]
  const last = out[out.length - 1]
  const add = shas.filter(isSha)
  if (!last || !add.length) return out
  const have = (last.commits ?? []).filter(isSha)
  const commits = [...have, ...add.filter((x, i) => !have.includes(x) && add.indexOf(x) === i)]
  out[out.length - 1] = { ...last, commits }
  return out
}

/**
 * The newest commit saved for a task (the last one of its newest try that saved any): the
 * commit its folder was at when it went to review. Undefined when none was saved.
 */
export function reviewedCommit(t: { runs?: SymccRun[] }): string | undefined {
  for (const r of [...(t.runs ?? [])].reverse()) {
    const c = (Array.isArray(r?.commits) ? r.commits : []).filter(isSha)
    if (c.length) return c[c.length - 1]
  }
  return undefined
}

/** One line of text for a commit message: control characters and line breaks become spaces, cut to `n` (with "…"). */
export function oneLine(s: unknown, n: number): string {
  // eslint-disable-next-line no-control-regex
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return ellipsis(t, n)
}

/**
 * T-1471: agent-written text (a title, a Done line, a why) for a commit message: one line (oneLine), secret-looking parts
 * put as "[hidden]" (hideSecrets, as org-mem does, but long words stay so commit ids do), then cut to `n`. Hidden before
 * the cut, so a cut can't leave a piece of a token too short to be seen as one.
 */
export const safeLine = (s: unknown, n: number): string => oneLine(hideSecrets(oneLine(s, Infinity), { longTokens: false }), n)

/** How long the Symcc-Why trailer may be. */
export const WHY_TRAILER_CHARS = 200

/** Who a task came from, for the Symcc-From trailer: "owner", "scout bugs", "T-12 (split)", "T-3 (worker report)", "lead" or "unknown". */
export function originTag(t: { origin?: unknown }): string {
  const o = originOf(t)
  if (!o) return 'unknown'
  if (o.by === 'owner') return 'owner'
  if (o.by === 'scout') return `scout ${oneLine(o.scout, 60) || '?'}`
  if (o.by === 'worker') return `${oneLine(o.task, 20) || '?'} (worker report)`
  if (o.task && o.how) return `${oneLine(o.task, 20)} (${o.how})`
  return 'lead'
}

/** The trailer key prefix for a plugin name: "symcc" → "Symcc"; only letters, digits and dashes. */
export function trailerPrefix(name: string = DEFAULT_NAME): string {
  const n = String(name ?? '').replace(/[^A-Za-z0-9-]/g, '').replace(/^-+/, '') || 'Symcc'
  return n[0]!.toUpperCase() + n.slice(1)
}

/** The line in the body of every commit symcc makes (like Claude Code's): "♪ Created with [symcc](https://github.com/kourgeorge/symcc)", with the plugin's cleaned name. */
export const createdWithLine = (name: string = DEFAULT_NAME): string => createdWith(name)

/** The prompt sentence for a pull request: end its body with the symcc line (also used by src/prompts/change.ts and src/prompts/investigation.ts). */
export { pullRequestSignLine }

/** The message of the first commit symcc makes in a repo. */
export const initialCommitMessage = (name: string = DEFAULT_NAME): string => `Initial commit (by ${cleanName(name)})\n\n${createdWithLine(name)}\n`

/**
 * The message of a commit symcc makes for task `t`: the first line (`subject`, by default
 * "T-x: title"), a blank line, the worker's "Done:" text (when there is one), the "Created with"
 * line (createdWithLine), a blank line, then git trailers that `git log --format=%(trailers)` reads:
 *   Symcc-Task: T-73
 *   Symcc-From: owner | scout <name> | T-12 (split) | lead | unknown
 *   Symcc-Why: <the task's why on one line, cut to ~200 characters>
 *   Symcc-Try: <try number>
 * Line breaks and control characters in the title and why are made into spaces, so they
 * can never break the trailer block, and secret-looking text in the subject, Done text and why
 * is put as "[hidden]" (safeLine). Trailers with nothing to say (no why) are left out.
 */
export function commitMessage(t: Pick<SymccTask, 'id' | 'title' | 'attempts'> & { origin?: unknown }, o: { subject?: string; name?: string; tryNo?: number; done?: string } = {}): string {
  const id = oneLine(t.id, 40) || '?'
  const subject = safeLine(o.subject ?? `${id}: ${t.title}`, 200) || id
  const k = trailerPrefix(o.name)
  const og = originOf(t)
  const why = safeLine(og?.why, WHY_TRAILER_CHARS)
  const n = Number(o.tryNo ?? t.attempts)
  const tryNo = Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : ''
  const trailers = [`${k}-Task: ${id}`, `${k}-From: ${originTag(t)}`, ...(why ? [`${k}-Why: ${why}`] : []), ...(tryNo ? [`${k}-Try: ${tryNo}`] : [])]
  // T-1080: what the whole task has done so far (the worker's "Done:" line), in the body above the trailers
  const done = safeLine(o.done, 300)
  return `${subject}\n\n${done ? `${done}\n\n` : ''}${createdWithLine(o.name)}\n\n${trailers.join('\n')}\n`
}

/** T-1496: the one-line message of a commit in the roles or kinds folder's own history: "role general: edit" (secret-looking text hidden, as in commitMessage). */
export const defCommitMessage = (noun: string, name: string, what: string, reason?: unknown): string => {
  const why = safeLine(reason, 120)
  return `${safeLine(noun, 20) || 'role'} ${safeLine(name, 64) || '?'}: ${safeLine(what, 60)}${why ? ` (${why})` : ''}`
}

/** T-1080: git's `--shortstat` text ("25 files changed, 539 insertions(+), 3722 deletions(-)") as a size; undefined when it has no change. */
export function parseShortstat(text: string): ChangeSize | undefined {
  const n = (re: RegExp) => Number(re.exec(text)?.[1] ?? 0)
  const files = n(/(\d+) files? changed/)
  return files > 0 ? { files, added: n(/(\d+) insertions?\(\+\)/), removed: n(/(\d+) deletions?\(-\)/) } : undefined
}

/** A number with thousands commas: 3722 -> "3,722". */
const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** T-1080: a size in words: "25 files · +539 −3,722" ("+539 −3,722" without the files part, for a narrow Live row). */
export function sizeText(s: ChangeSize, withFiles = true): string {
  return `${withFiles ? `${s.files} ${s.files === 1 ? 'file' : 'files'} · ` : ''}+${grouped(s.added)} −${grouped(s.removed)}`
}

/**
 * Whether a commit message (`message`) is one of task `id`'s commits: it has the "<Name>-Task: <id>"
 * trailer (see commitMessage), and, when `tryNo` is given, the "<Name>-Try: <tryNo>" trailer too.
 */
export function isTaskCommit(message: string, id: string, name: string = DEFAULT_NAME, tryNo?: number): boolean {
  const k = trailerPrefix(name)
  const lines = String(message ?? '').split('\n').map(l => l.trim())
  return lines.includes(`${k}-Task: ${oneLine(id, 40)}`) && (tryNo === undefined || lines.includes(`${k}-Try: ${tryNo}`))
}

/** One commit of a task as shown: its full id, the try that made it, and whether it is the one that landed on the target branch. */
export type TaskCommit = { sha: string; try?: number; merged: boolean }

/** A task's commits, newest first; the merged one is marked (and listed even if no try recorded it). */
export function taskCommits(t: Pick<SymccTask, 'runs' | 'merged'>): TaskCommit[] {
  const merged = isSha(t.merged) ? t.merged : undefined
  const all: TaskCommit[] = []
  ;(t.runs ?? []).forEach((r, i) => {
    for (const sha of Array.isArray(r?.commits) ? r.commits : []) if (isSha(sha) && !all.some(c => c.sha === sha)) all.push({ sha, try: i + 1, merged: sha === merged })
  })
  if (merged && !all.some(c => c.sha === merged)) all.push({ sha: merged, merged: true })
  return all.reverse()
}

/** A short commit id, as git shows it: the first 8 characters. */
export const shortSha = (sha: string) => sha.slice(0, 8)

/** One commit in words: "47d4b71c (try 2, merged)". */
export const commitText = (c: TaskCommit) => {
  const more = [c.try ? `try ${c.try}` : '', c.merged ? 'merged' : ''].filter(Boolean).join(', ')
  return `${shortSha(c.sha)}${more ? ` (${more})` : ''}`
}
