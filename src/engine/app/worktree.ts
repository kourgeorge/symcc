import { renameIfOld } from './board-name'
import type { SymccTask } from '../../types'
import { isFinished, liveWorkersFor, type Board, type BoardTask, intoOf, find, worktreesToRemove, branchesToDelete, cleanupText, namedReports, latestReportPattern, latestReportOf, allReportsOf, isKeepNoteTask, noteSafe, SCRATCH_DIR, SCRATCH_EXCLUDE, commitMessage, createdWithLine, isSha, isTaskCommit } from '../board'
import { S, workers, starting, finishing, approving, keptDirty, scratchUse } from './state'
import { type Host, agentState } from '../host'
import { load, path } from './store'
import { tellLead } from './tell'
import { agentsNow } from './finish'
import { git, gitOk, asSymcc, repoOf, plainTask, projectGone, branchExists } from './git'

// A task's worker folder, from making it to removing it (T-1207: moved here from git.ts).

/** T-1194: the small file symcc writes in a plain folder it made; only a folder with it (and no .git) may be deleted. */
export const PLAIN_MARKER = '.symcc-plain'
/** T-1194: whether `dir` is a plain folder symcc made (no .git, marker there). */
export const madeAsPlain = async ($: Host, dir: string): Promise<boolean> => !(await $.fs.exists(`${dir}/.git`)) && (await $.fs.exists(`${dir}/${PLAIN_MARKER}`))
/** T-1194: why a folder with no .git and no marker is left as it is. */
export const unmarkedText = (id: string): string => `${id}'s folder has no .git and wasn't made as a plain folder; left as it is`
/** T-1194: removes a plain folder only when it has the marker; else tells so (once) and returns false. */
async function removePlain($: Host, id: string, dir: string): Promise<boolean> {
  if (!(await $.fs.exists(dir))) return true
  if (await madeAsPlain($, dir)) return (await $.run(['rm', '-rf', dir])).exitCode === 0
  if (!keptDirty.has(`plain:${id}`)) tellLead($, `Note: ${unmarkedText(id)}.`)
  keptDirty.add(`plain:${id}`)
  return false
}

export const worktreeDir =(id: string) => `${S.root}/${S.N.worktrees}/${id}`

/** The branch task `t` works on: its own, or the usual one for its id. */
export const taskBranch = (t: Pick<SymccTask, 'id' | 'branch'>) => t.branch ?? S.N.branch(t.id)

/**
 * Makes (or reuses) task `t`'s folder and branch. `target`: the branch it merges into, which a new branch starts from.
 * With `catchUp` (a new try starts, T-482), an old branch is first brought to `target`'s tip when that is safe (see
 * catchUpBranch); `behind` then says how many of `target`'s commits it still lacks, and `why` why it was not moved.
 */
export function prepareWorktree($: Host, t: SymccTask, target: string, catchUp = false) {
  // T-1238: two starts of the same task (the pump and a direct call) run one after the other, never interleaved
  const dir = worktreeDir(t.id)
  const before = preparing.get(dir) ?? Promise.resolve()
  const run = before.then(() => prepareNow($, t, target, catchUp))
  const tail = run.then(() => undefined, () => undefined)
  preparing.set(dir, tail)
  void tail.then(() => { if (preparing.get(dir) === tail) preparing.delete(dir) })
  return run
}

/** T-1238: the prepareWorktree running (or last run) for each folder, so a second one waits for it. */
const preparing = new Map<string, Promise<void>>()

/**
 * T-1238: adds the worktree `dir` on `branch`, making the branch from `target` when it does not exist. When the branch
 * appears between the check and the add (another start of this task, in this or another process), the existing branch
 * is reused; when that other start already made the folder too, it is kept. Answers whether this call made the branch.
 */
export async function addWorktree($: Host, dir: string, branch: string, target: string, repo: string): Promise<boolean> {
  if (await branchExists($, branch, repo)) {
    await gitOk($, ['worktree', 'add', dir, branch], repo)
    return false
  }
  const r = await git($, ['worktree', 'add', '-b', branch, dir, target], repo)
  if (r.exitCode === 0) return true
  if (!(await branchExists($, branch, repo))) throw new Error(`git worktree add -b ${branch} ${dir} ${target}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`)
  if (!(await $.fs.exists(`${dir}/.git`))) await gitOk($, ['worktree', 'add', dir, branch], repo)
  return false
}

async function prepareNow($: Host, t: SymccTask, target: string, catchUp: boolean) {
  const dir = worktreeDir(t.id)
  const repo = repoOf(t)
  // T-1218: an old-style branch (symcc/T-n) the one-time move could not rename is renamed now, at the try start
  const branch = plainTask(t) ? taskBranch(t) : ((await renameIfOld($, t, repo).catch(() => undefined)) ?? taskBranch(t))
  // T-1182: no project on a workspace board: a plain folder, no git copy and no branch
  if (plainTask(t)) {
    if ((await $.fs.exists(dir)) && !(await $.fs.exists(`${dir}/.git`)) && !(await $.fs.exists(`${dir}/${PLAIN_MARKER}`))) throw new Error(unmarkedText(t.id))
    if ((await $.run(['mkdir', '-p', dir])).exitCode !== 0) throw new Error(`could not make the folder ${dir}`)
    if (!(await $.fs.exists(`${dir}/${PLAIN_MARKER}`))) await $.fs.write(`${dir}/${PLAIN_MARKER}`, 'made by symcc as a plain folder (no git copy); safe to delete with the task\n')
    const plain: { dir: string; branch: string } & CatchUp = { dir, branch, behind: 0 }
    return plain
  }
  let made = false
  if (!(await $.fs.exists(`${dir}/.git`))) {
    // T-1182: a leftover plain folder (from a try with no project) is only scratch
    if (await $.fs.exists(dir)) {
      if (!(await madeAsPlain($, dir))) throw new Error(unmarkedText(t.id))
      await $.run(['rm', '-rf', dir])
    }
    await git($, ['worktree', 'prune'], repo)
    made = await addWorktree($, dir, branch, target, repo)
  }
  const kept: CatchUp = catchUp && !made ? await catchUpBranch($, dir, branch, target, t).catch(() => ({ behind: 0 })) : { behind: 0 }
  await copyTypes($, dir, repo).catch(() => false)
  await prepareScratch($, dir).catch(() => false)
  return { dir, branch, ...kept }
}

/**
 * Brings an old task branch up to `target` (the branch it merges into) before a new try (T-482): when its folder `dir`
 * has no uncommitted changes, a branch with no commits `target` lacks is fast-forwarded to `target`'s tip, and one with
 * its own commits (a retry, T-745) gets `target` merged in (the same kind of merge as the "bring up to date" step at
 * merge time; `t` names the merge commit), so a new try starts from today's `target`. A merge that clashes is aborted
 * and the branch left as it was. A folder with changes is left as it is (the merge step handles it). Returns how many
 * of `target`'s commits the branch still lacks afterwards (0 when it was moved, is up to date, or git could not tell),
 * `merged` (how many were merged in, when that happened), and, when `behind` is more than 0, why it was not moved
 * (T-483): uncommitted changes, a clash, or the move failed (also when `git status` itself fails). `commit`: the merge
 commit made, or the one an undone claim of this same try already made (earlierCatchUp) (T-764). `t.attempts` must already be the new try's number: the merge commit's Symcc-Try trailer names it.
 */
export async function catchUpBranch($: Host, dir: string, branch: string, target: string, t?: Pick<SymccTask, 'id' | 'title' | 'attempts'>): Promise<CatchUp> {
  const count = async (range: string) => {
    const r = await git($, ['rev-list', '--count', range], dir)
    const n = r.exitCode === 0 ? Number(r.stdout.trim() || '0') : NaN
    return Number.isFinite(n) ? n : null
  }
  const behind = await count(`refs/heads/${branch}..refs/heads/${target}`)
  if (!behind) return { behind: 0, ...(t ? await earlierCatchUp($, dir, t) : {}) }
  const own = await count(`refs/heads/${target}..refs/heads/${branch}`)
  if (own === null) return { behind: 0 }
  const st = await git($, ['status', '--porcelain'], dir)
  if (st.exitCode !== 0) return { behind, why: 'failed' } // status itself failed: don't claim uncommitted work
  if (st.stdout.trim()) return { behind, why: 'changes' }
  if (own === 0) {
    const r = await git($, ['merge', '--ff-only', '-q', `refs/heads/${target}`], dir)
    return r.exitCode === 0 ? { behind: 0 } : { behind, why: 'failed' }
  }
  // T-745: a retry's branch has its own commits: main is merged in now, not only at merge time
  const subject = `${t?.id ?? branch}: bring up to date with ${target}`
  const message = t ? commitMessage(t, { name: S.N.name, subject }) : `${subject}\n\n${createdWithLine(S.N.name)}\n`
  const m = await git($, [...asSymcc(), 'merge', '--no-edit', '--no-verify', '-m', message, `refs/heads/${target}`], dir)
  if (m.exitCode === 0) {
    // T-764: the merge commit, so the new try's run saves it (as the merge-line catch-up does)
    const head = (await git($, ['rev-parse', 'HEAD'], dir)).stdout.trim()
    return { behind: 0, merged: behind, ...(isSha(head) ? { commit: head } : {}) }
  }
  await git($, ['merge', '--abort'], dir)
  return { behind, why: /^CONFLICT|fix conflicts|unmerged/im.test(`${m.stdout}\n${m.stderr}`) ? 'clash' : 'failed' }
}

/**
 * T-764: the catch-up merge an earlier claim of this same try already made (`commit`), when the branch tip in `dir` is
 * a merge commit of task `t` naming try `t.attempts`. A claim undone before its worker started (see unclaimed in
 * workers.ts) drops the run that saved it, and the branch, already up to date, is not merged again: the re-claim saves
 * it from here. Empty when the tip is anything else or git can't tell.
 */
async function earlierCatchUp($: Host, dir: string, t: Pick<SymccTask, 'id' | 'attempts'>): Promise<{ commit?: string }> {
  if (!(t.attempts > 0)) return {}
  const r = await git($, ['log', '-1', '--format=%H %P%n%B', 'HEAD'], dir)
  if (r.exitCode !== 0) return {}
  const [first = '', ...body] = String(r.stdout ?? '').split('\n')
  const [head = '', ...parents] = first.trim().split(/\s+/)
  return isSha(head) && parents.length > 1 && isTaskCommit(body.join('\n'), t.id, S.N.name, t.attempts) ? { commit: head } : {}
}

/** Why catchUpBranch left a branch behind (T-483): its own commits, uncommitted changes in its folder, merging main in clashed (T-745), or the move failed. */
export type BehindWhy = 'commits' | 'changes' | 'clash' | 'failed'
/** What catchUpBranch found: how many commits the branch still lacks, and why (set when `behind` > 0); `merged`: how many of the target's commits were merged into a branch with its own commits (T-745). */
export type CatchUp = { behind: number; why?: BehindWhy; merged?: number; commit?: string }

/**
 * Whether the project keeps any file under SCRATCH_DIR in git in the worker folder `dir` (`git ls-files -- .scratch`
 * prints something). Then the scratch feature is off there: those are the project's own files. A git failure counts as
 * kept, so nothing is ever removed or let through on a guess.
 */
export async function scratchTracked($: Host, dir: string): Promise<boolean> {
  const r = await git($, ['ls-files', '--', SCRATCH_DIR], dir)
  return r.exitCode !== 0 || r.stdout.trim() !== ''
}

/**
 * Whether the worker folder `dir` uses its SCRATCH_DIR (T-456): worked out once (scratchTracked, when the folder is
 * made or reused) and kept in scratchUse; a folder not seen yet (after a reload) is checked then.
 */
export async function scratchOn($: Host, dir: string): Promise<boolean> {
  const known = scratchUse.get(dir)
  if (known !== undefined) return known
  const on = !(await scratchTracked($, dir))
  scratchUse.set(dir, on)
  return on
}

/**
 * Gives the worker folder `dir` an empty SCRATCH_DIR for throwaway scripts and notes (T-456): SCRATCH_EXCLUDE is added
 * to that checkout's local ignore list (the file `git rev-parse --git-path info/exclude` names; never .gitignore, so
 * nothing is committed), then the folder is cleared (clearScratch). Returns whether the folder is ready. When the
 * project keeps files under SCRATCH_DIR in git (scratchTracked), the feature is off for that folder: no line, no clearing.
 */
export async function prepareScratch($: Host, dir: string): Promise<boolean> {
  const on = !(await scratchTracked($, dir))
  scratchUse.set(dir, on)
  if (!on) return false
  const r = await git($, ['rev-parse', '--git-path', 'info/exclude'], dir)
  const where = r.exitCode === 0 ? r.stdout.trim() : ''
  if (!where) return false
  const file = where.startsWith('/') ? where : `${dir}/${where}`
  const old = await Promise.resolve().then(() => $.fs.read(file)).then(x => String(x), () => '')
  if (!old.split('\n').some(l => l.trim() === SCRATCH_EXCLUDE)) {
    if ((await $.run(['mkdir', '-p', file.slice(0, file.lastIndexOf('/')) || '/'])).exitCode !== 0) return false
    await $.fs.write(file, `${old}${old && !old.endsWith('\n') ? '\n' : ''}${SCRATCH_EXCLUDE}\n`)
  }
  return clearScratch($, dir)
}

/**
 * Empties SCRATCH_DIR in the worker folder `dir` (a try ended, or the folder is used again). Only where the project
 * keeps no file there in git (scratchTracked, asked again right before) and git in `dir` ignores it (check-ignore), so
 * the project's own files are never removed.
 */
export async function clearScratch($: Host, dir: string): Promise<boolean> {
  if (await scratchTracked($, dir)) {
    scratchUse.set(dir, false)
    return false
  }
  if ((await git($, ['check-ignore', '-q', '--', `${SCRATCH_DIR}/x`], dir)).exitCode !== 0) return false
  const to = `${dir}/${SCRATCH_DIR}`
  if ((await $.run(['rm', '-rf', to], { cwd: dir })).exitCode !== 0) return false
  return (await $.run(['mkdir', '-p', to], { cwd: dir })).exitCode === 0
}

/** The generated, git-ignored types folder the project's tsconfig.json extends. */
export const TYPES_DIR = '.claude-plugin/types'

/**
 * Gives the worker folder `dir` a fresh copy of the main folder's .claude-plugin/types (T-358): it is generated
 * and git-ignored, so a new worktree lacks it and `tsc` there falls back to loose settings. A copy, not a link,
 * so symcc's edit checks (which refuse links leading outside the folder) and git see plain files. Skipped quietly
 * when the main folder has none, and when git in `dir` would not ignore it, so it never lands in the task's
 * commit or scope check. Returns whether the folder has the copy.
 */
export async function copyTypes($: Host, dir: string, repo = S.root): Promise<boolean> {
  const from = `${repo}/${TYPES_DIR}`
  const to = `${dir}/${TYPES_DIR}`
  if (!(await $.fs.exists(from))) return false
  // Only where git in `dir` ignores it (exit 0; tracked files are never "ignored"): else it could land in the
  // task's commit or scope check, or the old copy removed below could be the project's own files.
  if ((await git($, ['check-ignore', '-q', '--', `${TYPES_DIR}/tsconfig.json`], dir)).exitCode !== 0) return false
  const run = async (argv: string[]) => (await $.run(argv, { cwd: dir })).exitCode === 0
  if (!(await run(['rm', '-rf', to]))) return false
  if (!(await run(['mkdir', '-p', `${dir}/.claude-plugin`]))) return false
  if (!(await run(['cp', '-R', from, to]))) {
    await run(['rm', '-rf', to])
    return false
  }
  return true
}

/** A wanted entry of copyReports meaning "every try's report of task <id>, oldest first" (never a real path). */
const ALL_MARK = '\0all:'
const ALL_TRIES = (id: string) => `${ALL_MARK}${id}`

/**
 * Copies the report files task `t`'s details name (<data dir>/reports/<id>-try-<N>.md, e.g. a keep-note task's
 * earlier answers; "<id>-try-*.md" or "T-920's answer" means that task's latest report), plus, for a task with
 * from_task, the latest report of the task it comes from (T-927; every try's report, oldest first, when that task is an
 * investigation, `parentInvestigation`: after Ask more each try's answer counts), from the main project into its folder `dir`, at
 * the same path: the data dir is git-ignored, so a
 * new worktree has none, and its worker may not read the main project folder. A .gitignore of "*" in the copied data
 * dir keeps them out of the commit even where the project's .gitignore lacks it. Returns the files copied; a report
 * that can't be read is skipped. T-1534: for a keep-note task (isKeepNoteTask) each copy goes through noteSafe, as its
 * note is public; other tasks get the reports as they are.
 */
export async function copyReports($: Host, t: Pick<SymccTask, 'details'> & { origin?: SymccTask['origin'] }, dir: string, parentInvestigation = false): Promise<string[]> {
  // T-927: a split or follow-up (from_task) gets the task it comes from's latest report too (T-1844: all of an investigation's)
  const named = namedReports(t.details, S.N.dir)
  const parent = t.origin?.task
  const wanted = parent ? [parentInvestigation ? ALL_TRIES(parent) : latestReportPattern(S.N.dir, parent), ...named] : named
  if (!wanted.length) return []
  const reports = `${S.N.dir}/reports`
  let names: string[] | null = null
  const files: string[] = []
  for (const w of wanted) {
    if (!w.endsWith('-try-*.md') && !w.startsWith(ALL_MARK)) {
      files.push(w)
      continue
    }
    names ??= (await Promise.resolve().then(() => $.fs.list(path(reports))).catch(() => [])).filter(e => e.kind === 'file').map(e => e.name)
    if (w.startsWith(ALL_MARK)) {
      files.push(...allReportsOf(w.slice(ALL_MARK.length), names).map(n => `${reports}/${n}`))
      continue
    }
    const latest = latestReportOf(w.slice(reports.length + 1, -'-try-*.md'.length), names)
    if (latest) files.push(`${reports}/${latest}`)
  }
  const copied: string[] = []
  // T-1534: a keep-note task writes a public note from these, so its copies have secret-looking parts hidden
  const note = isKeepNoteTask(t)
  for (const f of [...new Set(files)]) {
    const text = await Promise.resolve().then(() => $.fs.read(path(f))).then(x => String(x), () => null)
    if (text === null) continue
    if (!copied.length) {
      const mk = await $.run(['mkdir', '-p', `${dir}/${S.N.dir}/reports`])
      if (mk.exitCode !== 0) return []
      await $.fs.write(`${dir}/${S.N.dir}/.gitignore`, '*\n')
    }
    await $.fs.write(`${dir}/${f}`, note ? noteSafe(text) : text)
    copied.push(f)
  }
  return copied
}

/**
 * What task `t` already has from earlier tries: `commits`, the commits on its branch that the branch it
 * merges into doesn't have (0 when it has no branch; null when git could not tell), and `dirty`, whether
 * its folder has uncommitted changes (false when it has no folder).
 */
export async function taskWork($: Host, t: SymccTask): Promise<{ commits: number | null; dirty: boolean }> {
  const branch = taskBranch(t)
  let commits: number | null = 0
  const repo = repoOf(t)
  if (await branchExists($, branch, repo)) {
    const r = await git($, ['rev-list', '--count', `refs/heads/${intoOf(t)}..refs/heads/${branch}`], repo).catch(() => null)
    const n = r && r.exitCode === 0 ? Number(r.stdout.trim() || '0') : NaN
    commits = Number.isFinite(n) ? n : null
  }
  const dir = worktreeDir(t.id)
  let dirty = false
  if (await $.fs.exists(`${dir}/.git`)) {
    const st = await git($, ['status', '--porcelain'], dir).catch(() => null)
    dirty = !st || st.exitCode !== 0 || !!st.stdout.trim()
  }
  return { commits, dirty }
}

/** Throws away the uncommitted changes in task `id`'s folder (an investigation's scratch edits), if it has one. Commits stay. */
export async function resetScratch($: Host, id: string): Promise<void> {
  const dir = worktreeDir(id)
  if (!(await $.fs.exists(`${dir}/.git`))) return
  await gitOk($, ['reset', '-q', '--hard'], dir)
  await gitOk($, ['clean', '-fdq'], dir)
}

/**
 * Removes a task's worktree, but never while a live agent may still use it (`except` = the
 * worker that just finished there), and never while its work is being checked or approved and
 * merged there, unless that check itself is done with it (`ownCheck`). Returns whether it was removed.
 */
export async function removeWorktree($: Host, taskId: string, dir: string, except?: string, ownCheck = false): Promise<boolean> {
  if (!ownCheck && (finishing.has(taskId) || approving.has(taskId))) return false
  const agents = await agentsNow($)
  if (!agents) return false
  const t = find(await load($), taskId)
  if (liveWorkersFor({ id: taskId, runs: t?.runs }, agents.map(agentState), S.N.name).some(a => a.id !== except)) return false
  const repo = repoOf(t)
  // T-1182: a plain folder (no project on a workspace board) is only a folder
  if (plainTask(t) || (await $.fs.exists(dir) && !(await $.fs.exists(`${dir}/.git`)))) return removePlain($, taskId, dir)
  await git($, ['worktree', 'remove', '--force', dir], repo)
  await git($, ['worktree', 'prune'], repo)
  return true
}

/**
 * Deletes task branch `branch` when all its work is in `into`, the branch the task merged into (T-493). `git branch -d`
 * checks the current HEAD instead, so a task merged into a branch that isn't checked out kept its branch. Here the
 * branch's tip is read, checked to be in `into`, and the branch is deleted only if it is still at that tip (so work
 * added meanwhile is never lost). A branch checked out in a worktree is kept. Returns whether it was deleted.
 */
export async function deleteMergedBranch($: Host, branch: string, into: string, repo = S.root): Promise<boolean> {
  const ref = `refs/heads/${branch}`
  const tip = await git($, ['rev-parse', '--verify', '-q', ref], repo)
  const sha = tip.stdout.trim()
  if (tip.exitCode !== 0 || !/^[0-9a-f]{7,64}$/i.test(sha)) return false
  if ((await git($, ['merge-base', '--is-ancestor', sha, `refs/heads/${into}`], repo)).exitCode !== 0) return false
  const list = await git($, ['worktree', 'list', '--porcelain'], repo)
  if (list.exitCode !== 0 || list.stdout.split('\n').some(l => l.trim() === `branch ${ref}`)) return false
  return (await git($, ['update-ref', '-d', ref, sha], repo)).exitCode === 0
}

/**
 * T-514/T-1925: cleans up after task `t`'s work was merged outside the board, like after a merge: its folder is removed
 * unless it has uncommitted changes (then it and its branch are kept), and its branch is deleted when all of it is in
 * the branch it merged into (`rebased`: its commits are there only as equal changes, so it is kept). Returns what was
 * kept, in words ('' when all went).
 */
export async function cleanMergedWork($: Host, t: BoardTask, rebased = false): Promise<string> {
  const dir = worktreeDir(t.id)
  const into = intoOf(t)
  let kept = ''
  if (await $.fs.exists(`${dir}/.git`)) {
    const st = await git($, ['status', '--porcelain'], dir)
    if (st.exitCode !== 0 || st.stdout.trim()) kept = `; its folder ${S.N.dir}/worktrees/${t.id} has uncommitted changes, so it and its branch were kept`
    else if (!(await removeWorktree($, t.id, dir).catch(() => false))) kept = '; its folder is still in use, so it was kept for now'
  }
  const branch = taskBranch(t)
  if (!kept && (await branchExists($, branch, repoOf(t)))) {
    if (rebased) kept = `; its branch ${branch} was kept (its commits are in ${into} as equal changes, not as they are); delete it by hand when you like`
    else if (!(await deleteMergedBranch($, branch, into, repoOf(t)).catch(() => false))) kept = `; its branch ${branch} was kept (it could not be deleted now)`
  }
  return kept
}

/**
 * Part of the regular check: removes leftover worktrees of done and dropped tasks (never with
 * --force, never while a worker runs there) and deletes the branches of done tasks that git
 * lists as merged into the branch they merged into. Only the plugin's own branches (N.branch) are touched.
 */
export async function cleanupMerged($: Host, b: Board) {
  const agents = await agentsNow($)
  if (!agents) return
  const busy = new Set([...workers.values()].map(w => w.task))
  const existing: string[] = []
  for (const t of b.tasks) if (isFinished(t) && (await $.fs.exists(`${worktreeDir(t.id)}/.git`))) existing.push(t.id)
  let dirs = 0
  // T-1182: the plain folders of finished tasks with no project (no git in them)
  for (const t of b.tasks) {
    if (!isFinished(t) || busy.has(t.id) || starting.has(t.id) || finishing.has(t.id) || approving.has(t.id)) continue
    if (!(await $.fs.exists(worktreeDir(t.id))) || (await $.fs.exists(`${worktreeDir(t.id)}/.git`))) continue
    if (liveWorkersFor({ id: t.id, runs: t.runs }, agents.map(agentState), S.N.name).length) continue
    if (!(await madeAsPlain($, worktreeDir(t.id)))) {
      await removePlain($, t.id, worktreeDir(t.id))
      continue
    }
    if ((await $.run(['rm', '-rf', worktreeDir(t.id)])).exitCode === 0) dirs++
  }
  for (const id of worktreesToRemove(b.tasks, existing)) {
    const t = find(b, id)
    if (busy.has(id) || starting.has(id) || finishing.has(id) || approving.has(id) || liveWorkersFor({ id, runs: t?.runs }, agents.map(agentState), S.N.name).length) continue
    const dir = worktreeDir(id)
    const st = await git($, ['status', '--porcelain'], dir)
    if (st.exitCode !== 0) continue
    if (st.stdout.trim()) {
      if (!keptDirty.has(id)) tellLead($, `Note: ${id} is ${t?.status ?? 'closed'} but its folder ${S.N.dir}/worktrees/${id} has uncommitted changes, so I left it. Remove it by hand when it is no longer needed.`)
      keptDirty.add(id)
      continue
    }
    if (!projectGone(t) && (await git($, ['worktree', 'remove', dir], repoOf(t))).exitCode === 0) dirs++
  }
  // T-1154: each repo a task works in (the board's, and each project's) is pruned and cleaned on its own
  const known = b.tasks.filter(t => !projectGone(t))
  const repoTasks = (repo: string) => known.filter(t => repoOf(t) === repo)
  // T-1165/T-1179: the board folder only when it is its own repo (never a parent repo)
  const rootNeeded = S.gitRoot === 'ok'
  const repos = [...new Set(known.map(t => repoOf(t)))].filter(r => r !== S.root || rootNeeded)
  if (!repos.includes(S.root) && rootNeeded) repos.push(S.root)
  for (const repo of repos) await git($, ['worktree', 'prune'], repo)
  let branches = 0
  // Each done task merged into its own branch: ask git per branch which work branches it holds.
  for (const repo of repos) {
    const here = repoTasks(repo)
    for (const into of [...new Set(here.filter(t => t.status === 'done').map(intoOf))]) {
      const merged = await git($, ['branch', '--merged', into, '--format=%(refname:short)'], repo)
      if (merged.exitCode !== 0) continue
      const done = here.filter(t => intoOf(t) === into)
      for (const br of branchesToDelete(done, merged.stdout.split('\n'), S.N.branch(''))) if (await deleteMergedBranch($, br, into, repo)) branches++
    }
  }
  const text = S.toldCleanup ? '' : cleanupText(branches, dirs)
  if (text) {
    S.toldCleanup = true
    tellLead($, text)
  }
}
