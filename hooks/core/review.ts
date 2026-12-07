// The board modes (review before merge) and looking at a task's changes.
import type { SymccMode, SymccTask } from '../../types'
import { DEFAULT_NAME } from '../name'
import { type Board, type BoardTask, type Blockers, blockerFiles, find, isMode, modeOf, STATUS_WORD } from './board-file'
import { isSecretName } from './git-setup'
import { type FailReason, onPurposeStop, withTimeline } from './timeline'
import { patchTask } from './task'
import { clean, shownPath } from './text'

// ---------------- secret-looking files in a task's change ----------------

/** The files in `files` whose names look like secrets (isSecretName, the same list first-time git setup leaves out): never committed or merged from a task's change. */
export const secretFiles = (files: readonly string[]): string[] => files.filter(isSecretName)

/** The names of `files` ("tests/.env, id_rsa"): at most 10, then "and N more"; control characters shown as "?" (shownPath). */
export const nameList = (files: readonly string[]) => `${files.slice(0, 10).map(shownPath).join(', ')}${files.length > 10 ? `, and ${files.length - 10} more` : ''}`

/**
 * What a check says about the secret-looking files (`files`, see secretFiles) it left out of a task's commit.
 * `where`: where they are now (by default still in the task's folder; after a merge that folder is removed, so they are moved first).
 */
export const secretsLeftText = (files: readonly string[], where = "still in the task's folder") => `left out ${nameList(files)}: the name looks like a secret, so it was not committed or merged (${shownPath(where)})`

/** Whether `file` (a path git listed in a task's change) is a plain relative path that is safe to move: not absolute, no "." or ".." parts, no NUL or backslash. */
export const isPlainRelPath = (file: string) => !!file && !file.startsWith('/') && !file.includes('\0') && !file.includes('\\') && file.split('/').every(p => p !== '' && p !== '.' && p !== '..')

// ---------------- nested git repos in a worker's folder (T-1514) ----------------

/** The code points HFS+ leaves out when it compares names (git's next_hfs_char): zero-width and direction marks. */
const hfsIgnored = (c: number) => (c >= 0x200c && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x206a && c <= 0x206f) || c === 0xfeff

/**
 * Whether a folder entry named `name` is one git opens as `.git`: in any letter case (macOS and Windows file systems
 * ignore it), and with the invisible characters HFS+ ignores taken out (as git's own is_hfs_dotgit does).
 */
export const isGitName = (name: string) => [...name].filter(ch => !hfsIgnored(ch.codePointAt(0)!)).join('').toLowerCase() === '.git'

/**
 * Why a try fails when its folder holds nested git repos (`paths`: each one's .git, relative to the folder): git add
 * would stage one as a gitlink, and the next git status there would run that repo's own programs (core.fsmonitor).
 */
export const nestedRepoText = (paths: readonly string[]) => `the folder holds ${paths.length === 1 ? 'a nested git repo' : 'nested git repos'} at ${nameList(paths)}: remove ${paths.length === 1 ? 'it' : 'them'} (a test fixture belongs in /tmp)`

/** The question a task waits with when its change held only secret-looking files (`files`), so nothing was merged. */
export const onlySecretsQuestion = (id: string, files: readonly string[]) => `${id} changed only files whose names look like secrets (${nameList(files)}), so nothing was committed or merged; they are still in its folder. Should it try again without them (say what it should do instead), or be dropped?`

// ---------------- review before merge ----------------

/** Whether a finished task that passed its checks waits for the owner: every task unless the mode is "auto", or a task with needs_review. */
export function needsReview(b: { mode?: unknown }, t: Pick<SymccTask, 'needs_review'>): boolean {
  return modeOf(b) !== 'auto' || t.needs_review === true
}

// ---------------- a code change with no test ----------------

const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'e2e', 'cypress'])
export const DOC_NAMES = new Set(['readme', 'changelog', 'license', 'licence', 'copying', 'notice', 'authors', 'contributing'])

/**
 * Whether `path` is a test file: under a test/, tests/, __tests__/, spec/, e2e/ or cypress/ folder or a
 * folder ending in .Test / .Tests (Foo.Tests/); with a "test" or "spec" name part split by "." or "_"
 * (a.test.ts, a_test.py, test_a.py), a "test" or "spec" part split by "-" (a-test.ts, a-spec.ts), a .cy. part
 * (a.cy.ts), an "e2e" part (login.e2e.ts, login_e2e.py), or a CamelCase name ending in Test / Tests with a
 * capital T (FooTest.java, FooTests.cs, LoginUITests.swift, APITests.ts). Names that only contain those letters
 * (latest.ts, Contest.py, inspect.ts) are not tests, and neither is run-tests.sh (it runs tests). All-capital
 * names (LATEST.ts, LOGINTEST.ts) are not tests, since "TEST" there can't be told apart from a word like LATEST.
 */
export function isTestFile(path: string): boolean {
  const orig = String(path ?? '').split('/')
  const parts = orig.map(p => p.toLowerCase())
  const name = orig.at(-1) ?? ''
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  const low = stem.toLowerCase()
  if (parts.slice(0, -1).some(d => TEST_DIRS.has(d) || d.endsWith('.tests') || d.endsWith('.test'))) return true
  if (low.split(/[._]/).some(w => w === 'test' || w === 'tests' || w === 'spec' || w === 'cy' || w === 'e2e')) return true
  if (low.split(/[-._]/).some(w => w === 'test' || w === 'spec' || w === 'e2e')) return true
  return stem.split(/[-._]/).some(w => /Tests?$/.test(w))
}

export const CODE_EXTS = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'sh', 'bash', 'zsh', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'pl', 'lua', 'vue', 'svelte'])
export const MEDIA_EXTS = new Set(['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'ico', 'icns', 'mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'srt', 'vtt', 'ass', 'woff', 'woff2', 'ttf', 'otf', 'eot'])

/**
 * Whether `path` is only docs: a .md / .mdx file, a README / CHANGELOG / LICENSE-style name (README, README.txt),
 * an image, video, audio, font or subtitle file anywhere, or any non-code file under a docs/ folder.
 * Code under docs/ (docs/build.ts) is not docs, and neither is code with a docs-style name (Notice.tsx, license.ts).
 */
export function isDocFile(path: string): boolean {
  const parts = String(path ?? '').toLowerCase().split('/')
  const name = parts.at(-1) ?? ''
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  if (/\.mdx?$/.test(name) || (DOC_NAMES.has(name.split('.')[0] ?? '') && !CODE_EXTS.has(ext)) || MEDIA_EXTS.has(ext)) return true
  return parts.slice(0, -1).some(d => d === 'docs' || d === 'doc') && !CODE_EXTS.has(ext)
}

/** Whether changed files `changed` edit code (anything not docs and not a test) but no test file. */
export const untestedChange = (changed: readonly string[]): boolean =>
  changed.some(f => !isDocFile(f) && !isTestFile(f)) && !changed.some(isTestFile)

/** The note for a change task that edited code but no test file: "T-3 changed code but no test". */
export const untestedText = (id: string) => `${id} changed code but no test`

/**
 * The board in mode `m`. Tasks already in "review" stay there (going to "auto" does not merge
 * them); the new mode applies to tasks that finish from now on.
 */
export function setMode(b: Board, m: SymccMode): Board {
  return { ...b, mode: isMode(m) ? m : 'auto' }
}

/** The short name of a mode, as shown at a glance: "paused", "approve merge", "auto merge" (T-800: the stored values stay review and auto). */
export const MODE_NAME: Record<SymccMode, string> = { paused: 'paused', review: 'approve merge', auto: 'auto merge' }
const MODE_ICON: Record<SymccMode, string> = { paused: '⏸', review: '⏸', auto: '⏵' }

/** The label for a mode, in the panel banner and at the start of the status line: "⏸ paused", "⏸ approve merge", "⏵ auto merge". */
export const MODE_LABEL: Record<SymccMode, string> = { paused: `${MODE_ICON.paused} ${MODE_NAME.paused}`, review: `${MODE_ICON.review} ${MODE_NAME.review}`, auto: `${MODE_ICON.auto} ${MODE_NAME.auto}` }
export const modeLabel = (m: SymccMode): string => MODE_LABEL[isMode(m) ? m : 'auto']

/** The mode the panel's m button switches to: review and auto swap; paused goes to review. */
export const nextMode = (m: SymccMode): SymccMode => (modeOf({ mode: m }) === 'review' ? 'auto' : 'review')

/** The panel's m button: "[m] approve merge" in auto (and paused), "[m] auto merge" in review. */
export const modeButton = (m: SymccMode): string => `[m] ${MODE_NAME[nextMode(m)]}`

/** What a mode means, in a few words. */
export const MODE_MEANING: Record<SymccMode, string> = {
  paused: 'no work runs; tasks in review can still be approved or rejected',
  review: 'work runs; finished tasks wait for your approve or reject',
  auto: 'work runs; finished tasks that pass merge on their own',
}

/** The one line shown for a mode: "⏵ auto merge: work runs; finished tasks that pass merge on their own". */
export const modeText = (m: SymccMode): string => `${modeLabel(m)}: ${MODE_MEANING[isMode(m) ? m : 'auto']}`

/** Task `id`, which must be in "review" for approve / reject; throws otherwise. */
export function reviewTask(b: Board, id: string, what: 'approve' | 'reject'): BoardTask {
  const t = find(b, id)
  if (!t) throw new Error(`${id} is not on the board`)
  if (t.status !== 'review') throw new Error(`${t.id} is not ready for review (it is ${STATUS_WORD[t.status]}); only a task in review can be ${what === 'approve' ? 'approved' : 'rejected'}`)
  return t
}

/**
 * T-806: the result of a check that ended because task was `why` ("paused", "stopped because the board was paused", "sent to
 * the owner", ...) while it was being checked: nothing merged. Only a stop that was not on purpose counts as "not merged".
 */
export function taskWasResult(why: string): { ok: false; detail: string; reason?: FailReason } {
  const onPurpose = /^sent to the owner\b/.test(why) || onPurposeStop(why.replace(/^stopped because\s+/, ''))
  return { ok: false, detail: `not merged: the task was ${why} while it was being checked`, ...(onPurpose ? {} : { reason: 'notmerged' as const }) }
}

/**
 * The owner rejected task `id` (in "review") because of `reason`: it goes back to "todo" with the
 * reason in its note and timeline, so the next worker sees it; its test and merge-main retries start over.
 */
export function rejectTask(b: Board, id: string, reason: string, now: string): Board {
  const t = reviewTask(b, id, 'reject')
  const why = clean(reason, 1000)
  if (!why) throw new Error('give a reason for rejecting, so the next worker knows what to fix')
  return patchTask(b, t.id, { status: 'todo', note: `rejected: ${why.slice(0, 280)}`, test_tries: 0, test_output: undefined, merge_main: undefined, timeline: withTimeline(t.timeline, now, ['rejected', `try ${t.attempts}: rejected by the owner: ${why}`, { try: Number(t.attempts) || 0, reason: 'rejected' }]) }, now)
}

// ---------------- looking at a task's changes (review) ----------------

/** One changed file from `git diff --stat`: its path, lines added and removed, or binary; `edited`: the owner changed it by hand in the task's folder since review. */
export type DiffFile = { file: string; added: number; removed: number; binary?: boolean; edited?: boolean }

/** Said next to a task's changes when they include the owner's own edits in its folder. */
export const YOUR_EDITS = '(includes your edits)'

/** The timeline line of an approve after the owner edited files in the task's folder. */
export const ownerEditedLine = (files: readonly string[]) => `owner edited files before approving: ${files.join(', ')}`

const C_ESCAPES: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 }

/** Decodes git's C-style quoting of an unusual path ("a b\".txt" → a b".txt, "h\303\251llo" → héllo). */
const unquote = (s: string) => {
  if (!/^".*"$/.test(s)) return s
  const inner = s.slice(1, -1)
  let out = ''
  let run = ''
  const flush = () => {
    if (!run) return
    try {
      out += decodeURIComponent(run)
    } catch {
      out += run.replace(/%([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    }
    run = ''
  }
  for (let i = 0; i < inner.length; ) {
    const octal = inner[i] === '\\' ? /^[0-3][0-7]{2}/.exec(inner.slice(i + 1, i + 4)) : null
    if (octal) {
      run += '%' + parseInt(octal[0], 8).toString(16).toUpperCase().padStart(2, '0')
      i += 4
      continue
    }
    flush()
    if (inner[i] === '\\' && i + 1 < inner.length) {
      const c = inner[i + 1]!
      out += c in C_ESCAPES ? String.fromCharCode(C_ESCAPES[c]!) : c
      i += 2
    } else {
      out += inner[i]
      i++
    }
  }
  flush()
  return out
}

/**
 * The rows of `git diff --stat` output (run with --no-renames): one per file. The +/- counts come
 * from the bar; when git shrank the bar to fit, they are scaled back to the total it gives.
 * The summary line ("2 files changed, ...") and anything else is skipped.
 */
export function parseDiffStat(text: string): DiffFile[] {
  const out: DiffFile[] = []
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s*(.+?)\s+\|\s+(.*)$/.exec(line)
    if (!m) continue
    const file = unquote(m[1]!.trim())
    const rest = m[2]!.trim()
    if (/^Bin\b/.test(rest)) {
      out.push({ file, added: 0, removed: 0, binary: true })
      continue
    }
    const n = /^(\d+)\s*(\+*)(-*)$/.exec(rest)
    if (!n) continue
    const total = Number(n[1])
    const plus = n[2]!.length
    const minus = n[3]!.length
    const bar = plus + minus
    const added = bar === 0 ? 0 : bar === total ? plus : Math.round((total * plus) / bar)
    out.push({ file, added, removed: bar === 0 ? 0 : total - added })
  }
  return out
}

/** T-1086: the rows of `git diff --numstat --no-renames` output ("12<tab>3<tab>path"; "-<tab>-<tab>path" for a binary file): one per file. */
export function parseNumstat(text: string): DiffFile[] {
  const out: DiffFile[] = []
  for (const line of String(text ?? '').split('\n')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (!m) continue
    const file = unquote(m[3]!.trim())
    out.push(m[1] === '-' ? { file, added: 0, removed: 0, binary: true } : { file, added: Number(m[1]), removed: Number(m[2]) })
  }
  return out
}

/** A file row's short count: "+12 -3", "binary". */
export const statCount = (f: DiffFile) => (f.binary ? 'binary' : `+${f.added} -${f.removed}`)

/** How many diff lines the board panel shows before cutting. */
export const DIFF_LINES = 400

/**
 * A diff cut to its first `max` lines; when longer, a last line says how many more there are
 * and where to see them: "… 340 more lines (see /symcc-task T-5 diff)". `file` goes into that hint.
 */
export function cutDiff(text: string, id: string, max = DIFF_LINES, file = '', name: string = DEFAULT_NAME): string[] {
  const lines = String(text ?? '').replace(/\n+$/, '').split('\n')
  if (lines.length === 1 && !lines[0]) return []
  if (lines.length <= max) return lines
  const more = lines.length - max
  return [...lines.slice(0, max), `… ${more} more ${more === 1 ? 'line' : 'lines'} (see /${name}-task ${id} diff${file ? ` ${file}` : ''})`]
}

/** What a diff line is: an added or removed line, a hunk start (@@), a file header, a cut note, or context. */
export type DiffKind = 'add' | 'remove' | 'hunk' | 'header' | 'note' | 'context'

/**
 * The kind of each line of a unified diff. Lines between "diff --git" and the first "@@" are
 * headers (so "--- a/x" and "+++ b/x" are not taken for removed and added lines).
 */
export function diffKinds(lines: string[]): DiffKind[] {
  let inHeader = false
  return lines.map(l => {
    if (l.startsWith('diff --git ') || l.startsWith('diff --cc ')) return ((inHeader = true), 'header')
    if (l.startsWith('@@')) return ((inHeader = false), 'hunk')
    if (/^… \d+ more lines?\b/.test(l)) return 'note'
    if (inHeader) return 'header'
    if (l.startsWith('+')) return 'add'
    if (l.startsWith('-')) return 'remove'
    return 'context'
  })
}

/** The theme color for each kind of diff line: added in the success color, removed in the error color. */
export const DIFF_COLOR: Record<DiffKind, string> = { add: 'success', remove: 'error', hunk: 'ide', header: 'inactive', note: 'warning', context: 'text' }

// ---------------- moving the target branch (the last step of a merge) ----------------

/** One line of `git status --porcelain -z`: its two-letter code ("M ", "??", ...) and path; `from`: the old path of a rename or copy. */
export type StatusEntry = { code: string; path: string; from?: string }

/** The entries of `git status --porcelain -z` output. For a rename or copy, the new path, with the old one in `from`. */
export function parseStatusZ(text: string): StatusEntry[] {
  const parts = String(text ?? '').split('\0')
  const out: StatusEntry[] = []
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]!
    if (s.length < 4) continue
    const code = s.slice(0, 2)
    const e: StatusEntry = { code, path: s.slice(3) }
    // the old path follows as its own part when either column says renamed or copied ("R ", " R", "C ", " C", "RM", ...)
    if (/[RC]/.test(code) && parts[i + 1]) e.from = parts[++i]!
    out.push(e)
  }
  return out
}

/** Whether a file at `a` and one at `b` are in each other's way: the same path, or one is a folder holding the other. */
const clashes = (a: string, b: string) => {
  const x = a.replace(/\/+$/, '')
  const y = b.replace(/\/+$/, '')
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}

/**
 * What stops a merge from updating the owner's files, from
 * `git status --porcelain -z --untracked-files=all --ignored=matching`, given `incoming` (the paths
 * the merge changes): `dirty`, their uncommitted changes (staged or not) to those files; `untracked`
 * and `ignored`, their untracked and git-ignored files there. Anything the merge doesn't touch never
 * counts (their other edits stay as they are while the merge updates the rest), and neither do
 * paths under `skipDir/` (the board).
 */
export function mergeBlockers(statusZ: string, incoming: readonly string[], skipDir: string): Blockers {
  const out: Blockers = { dirty: [], untracked: [], ignored: [] }
  const inSkip = (p: string) => !!skipDir && (p === skipDir || p === `${skipDir}/` || p.startsWith(`${skipDir}/`))
  const hit = (p: string | undefined) => p !== undefined && !inSkip(p) && incoming.some(f => clashes(f, p))
  for (const e of parseStatusZ(statusZ)) {
    if (!hit(e.path) && !hit(e.from)) continue
    ;(e.code === '??' ? out.untracked : e.code === '!!' ? out.ignored : out.dirty).push(hit(e.path) ? e.path : e.from!)
  }
  return out
}

/** A short list of files: "a, b, c and 4 more". */
const fileList = (files: readonly string[], n = 5) => {
  const f = files.map(shownPath)
  return f.length > n ? `${f.slice(0, n).join(', ')} and ${f.length - n} more` : f.join(', ')
}

/** What the owner does about blocking files, without "them": "commit or stash" changes, "move or rename" untracked or ignored files (git stash leaves ignored files where they are). */
export const fixWays = (b: Blockers) => {
  const ways: string[] = []
  if (b.dirty.length) ways.push('commit or stash')
  if (b.untracked.length || b.ignored.length) ways.push(b.untracked.length ? 'move, rename or commit' : 'move or rename')
  return [...new Set(ways)].join(', or ')
}

/** What the owner does about blocking files: "commit or stash them", "move or rename them", ... */
const fixText = (b: Blockers) => `${fixWays(b)} them`

/** What the owner does once they fixed their files: a worker's finished work is retried, a blocked approve is approved again. */
export type BlockedAction = 'retry' | 'approve'

/** The end of a "fix your files" message: 'say "retry T-1"' or 'approve T-1 again'. */
/** Why a merge failed when `target` moved during the task's turn: only a commit made by hand can do that (only the front of the merge line moves it). */
export const movedText = (target: string) => `${target} moved during the merge (someone committed to it by hand), so nothing was merged`

const thenDo = (action: BlockedAction, id: string) => action === 'approve' ? `approve ${id} again` : `say "retry ${id}"`

/**
 * Why a merge waits for the owner's files, or '' when nothing stops it. It names the files and says
 * the merge happens on its own once they are out of the way (the regular check tries it again).
 */
export function blockedText(target: string, id: string, b: Partial<Blockers>): string {
  const all: Blockers = { dirty: b.dirty ?? [], untracked: b.untracked ?? [], ignored: b.ignored ?? [] }
  if (!blockerFiles(all).length) return ''
  const what = [
    all.dirty.length ? `uncommitted changes on ${target} to files ${id} changes (${fileList(all.dirty)})` : '',
    all.untracked.length ? `untracked files on ${target} that ${id} would overwrite (${fileList(all.untracked)})` : '',
    all.ignored.length ? `git-ignored files on ${target} that ${id} would overwrite (${fileList(all.ignored)})` : '',
  ].filter(Boolean)
  return `you have ${what.join(' and ')}; ${fixText(all)}, and ${id} merges on its own at the next check`
}

/** The note of a task whose finished work waits only for the owner's files: "waiting for your files on main: README.md; commit or stash them". */
export const waitFilesNote = (target: string, b: Blockers) => `waiting for your files on ${target}: ${fileList(blockerFiles(b))}; ${fixText(b)}`

/** Whether any of `files` (a task's merge_wait) is still in the owner's way, from their `git status --porcelain -z --untracked-files=all --ignored=matching`. */
export const stillBlocks = (statusZ: string, files: readonly string[], skipDir: string): boolean => blockerFiles(mergeBlockers(statusZ, files, skipDir)).length > 0

/** Runs one git command in the owner's folder. */
export type GitRun = (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

/** The first line of git's error output, cut short. */
const gitError = (r: { stdout: string; stderr: string }) => `${r.stderr}\n${r.stdout}`.split('\n').map(l => l.trim()).find(Boolean)?.slice(0, 200) ?? 'git failed'

/**
 * Moves `target` from commit `from` to `to` (compare-and-swap). When the owner has `target`
 * checked out (`checkedOut`), their files are updated too, but never over their uncommitted
 * changes, untracked or git-ignored files in files the merge changes: then it returns `blocked` (those
 * files) and says why. Their other uncommitted changes are kept as they are (read-tree -m -u leaves
 * files the merge doesn't change alone). If updating
 * the files fails after the branch moved, the branch is put back, so the owner's folder is left as it was.
 * `ok` only when the branch moved and (if checked out) the files were updated. When the branch was no longer at `from`
 * (it was moved by hand meanwhile, as only the front of the merge line moves it), nothing moves and the caller's turn fails.
 */
export async function moveTarget(run: GitRun, o: { target: string; id: string; from: string; to: string; checkedOut: boolean; note: string; skipDir: string; action?: BlockedAction }): Promise<{ ok: boolean; detail: string; blocked?: Blockers; reason?: FailReason }> {
  const ref = `refs/heads/${o.target}`
  const action = o.action ?? 'retry'
  if (o.checkedOut) {
    const diff = await run(['diff', '--name-only', '--no-renames', '-z', o.from, o.to])
    if (diff.exitCode !== 0) return { ok: false, reason: 'other', detail: `could not list the changes to merge: ${gitError(diff)}` }
    // --ignored=matching lists git-ignored files too (an ignored folder as one entry, not every
    // file in it): read-tree overwrites ignored files without a word, so they must be checked here.
    const st = await run(['status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching'])
    if (st.exitCode !== 0) return { ok: false, reason: 'other', detail: `could not check your files on ${o.target}: ${gitError(st)}` }
    const blocked = mergeBlockers(st.stdout, diff.stdout.split('\0').filter(Boolean), o.skipDir)
    if (blockerFiles(blocked).length) return { ok: false, detail: blockedText(o.target, o.id, blocked), blocked }
    // A dry run catches anything else that would stop the update, before the branch moves.
    const dry = await run(['read-tree', '-n', '-m', '-u', o.from, o.to])
    if (dry.exitCode !== 0) return { ok: false, reason: 'notmerged', detail: `your files on ${o.target} can't be updated (${gitError(dry)}); fix that, then ${thenDo(action, o.id)}` }
  }
  const cas = await run(['update-ref', '-m', o.note, ref, o.to, o.from])
  if (cas.exitCode !== 0) {
    // Moved by hand only when the branch really is somewhere else now; otherwise it is git's error (e.g. a stale lock file).
    const now = await run(['rev-parse', ref])
    if (now.exitCode === 0 && now.stdout.trim() !== o.from) return { ok: false, detail: movedText(o.target) }
    const lock = /Unable to create '([^']+\.lock)'/.exec(`${cas.stderr}\n${cas.stdout}`)?.[1]
    if (lock) return { ok: false, reason: 'other', detail: `could not move ${o.target}: a git lock file is in the way: ${lock}; if no git is running, remove it, then ${thenDo(action, o.id)}` }
    return { ok: false, reason: 'other', detail: `could not move ${o.target}: ${gitError(cas)}; fix that, then ${thenDo(action, o.id)}` }
  }
  if (!o.checkedOut) return { ok: true, detail: '' }
  const rt = await run(['read-tree', '-m', '-u', o.from, o.to])
  if (rt.exitCode === 0) return { ok: true, detail: '' }
  const back = await run(['update-ref', '-m', `${o.note} (undone)`, ref, o.from, o.to])
  const after = back.exitCode === 0 ? `${o.target} is back where it was and your files are unchanged` : `and putting ${o.target} back failed too (${gitError(back)}); run "git reset --soft ${o.from.slice(0, 12)}" on ${o.target} to undo it`
  return { ok: false, reason: 'notmerged', detail: `not merged: your files on ${o.target} could not be updated (${gitError(rt)}); ${after}. Fix that, then ${thenDo(action, o.id)}` }
}
