import type { SymccTask } from '../../types'
import { workflowOf } from '../core/workflows'
import { type ChangeSize, parseShortstat, type Blockers, type BoardTask, type TurnStep, type Board, commitMessage, outOfScope, outOfScopeText, testTail, needsReview, find, patchTask, addCommits, moveTarget, researchNotes, intoOf, isTaskCommit, testTimeoutMs, testsWithChangesOf, untestedChange, untestedText, shortSha, secretFiles, secretsLeftText, onlySecretsQuestion, nameList, isPlainRelPath, SCRATCH_DIR, movedText, tryLabel, tryEntry, taskWasResult, type FailReason, withTimeline, findRole, roleOf, isProseRole, notProse, notProseText, testCommandsFor, testPlan, hasTestSets, testSetsOf, isGitName, nestedRepoText } from '../board'
import type { TimelineAdd } from '../core/timeline'
import { type RunTestPart, type RunTests, testParts } from '../core/run-tests'
import { loadRoles } from './roles'
import { gitOk, git, asSymcc, branchExists, repoOf } from './git'
import { taskBranch, scratchOn } from './worktree'
import { S } from './state'
import { containerCommand, programFor } from '../process/container-runner'
import { containerOf } from '../core/board-file'
import type { Host } from '../host'
import { change, load, now, path, safeWrite } from './store'
import { timed } from './slow-log'
import { inMergeLine, type TurnLimit } from './merge-line'
import { tellLead } from './tell'
import { logQueue } from './evidence'
import { ranOutOfTime, limitMinutes, timedOutDetail, timedOutHead } from '../core/test-timeout'
import { PASSED_TREES_FILE, parsePassedTrees, treePassed, addPassedTree, passedTreesText, isTreeId, testsSkippedText } from '../core/passed-trees'

/**
 * What checking (and maybe merging) a task's work came to; `untested`: the note "T-3 changed code but no test" when
 * the setting tests_with_changes flagged it (see untestedChange); `review`: the checks passed and it now waits for the owner;
 * `blocked`: everything passed, only the owner's files on the target branch are in the way of the merge (nothing moved).
 * The checker setting (see app/checker.ts): `checker`: the checker found problems (its report is `testOutput`);
 * `noVerdict`: why the checker gave none (then it waits for review after the tests); `again`: the checker was stopped before
 * its verdict or couldn't start yet, so nothing joined the merge line and the task stays in its checker step for a new checker.
 * `secrets`: changed files whose names look like secrets (see secretFiles), left out of the commit and merge but kept in the task's folder;
 * `ask`: the change was only such files, so nothing merged and the task waits for the owner with this question.
 * `timedOut`: a test command was stopped by its time limit (these minutes); it fails like a failing test, with its
 * output in `testOutput` (T-547), only its note says so (see settle).
 * `changed`: on failing tests, the files the task's branch changed (T-1871: settle reads whether it changed the failing test's file).
 */
export type CheckResult = { ok: boolean; detail: string; reason?: FailReason; earlier?: boolean; timedOut?: number; command?: string; conflict?: boolean; testOutput?: string; changed?: string[]; tests?: RunTests; review?: boolean; merged?: string; notes?: string[]; blocked?: Blockers; untested?: string; size?: ChangeSize; checker?: boolean; again?: boolean; noVerdict?: string; secrets?: string[]; ask?: string; gone?: boolean; moved?: boolean }

/** T-733: how many times one try's branch goes back into the merge line for each reason (main moved by hand, a reload cut its tests off), so it can't loop. */
export const AGAIN_MAX = 2

/** T-733: the timeline line (after "try N: ") when main moved by hand during the merge and the same branch is tested and merged again. */
export const MOVED_AGAIN = 'main moved by hand; testing again'

/** T-733: the timeline line (after "try N: ") when a reload cut off a task's test or merge and the same branch is tested and merged again. */
export const RELOAD_AGAIN = 'tests cut off by a reload; testing again'

/** T-733: how many times task `t`'s current try already went back into the merge line for `why` (MOVED_AGAIN or RELOAD_AGAIN), from its timeline. */
export const againsThisTry = (t: Pick<BoardTask, 'timeline' | 'role' | 'attempts'>, why: string) => (t.timeline ?? []).filter(h => h.text === `${tryLabel(t)}: ${why}`).length

/** T-733: writes task `t`'s timeline line for going back into the merge line (`why`), while it is still the same try. Never throws. */
export async function noteAgain($: Host, t: Pick<SymccTask, 'id' | 'status' | 'attempts'>, why: string) {
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || cur.status !== t.status || cur.attempts !== t.attempts) return x
    return patchTask(x, t.id, { timeline: withTimeline(cur.timeline, now(), tryEntry(cur, 'step', why)) }, now())
  }).catch(() => undefined)
}

/** T-440: the branch the task merges into (`target`) was deleted while it was checked: nothing merged; the caller makes the task wait with the "branch is gone" question (waitIfBranchGone). */
export const goneResult = (target: string): CheckResult => ({ ok: false, gone: true, reason: 'notmerged', detail: `not merged: branch ${target} is gone` })

/**
 * The checker setting (T-551): what the checker, run after the prep step and before the task joins the merge line
 * (checkAndMerge's `first`), came to. undefined: the task joins the line as usual (the checker said OK, or this change
 * skips it); `noVerdict`: it joins the line, but stops for review after the tests (the checker gave no verdict, and why);
 * `result`: the check ends here with it, and the task never joins the line (problems found, stopped, or a new checker starts).
 */
export type BeforeLine = { result: CheckResult } | { noVerdict: string } | undefined

/** How checkAndMerge runs: 'finish' (a worker just finished), 'approve' (the owner approved), 'merge' (finished work that waited only for the owner's files is merged again, see BoardTask.live?.merge_wait). */
export type CheckMode = 'finish' | 'approve' | 'merge'

/**
 * Commit the worker's changes, check scope (on a worker's try, files outside the task are undone on the branch, see undoOutOfScope; on approve they are kept), bring in the latest of the task's branch (intoOf), test, then move that branch forward.
 * `mode` 'finish' (a worker just finished): when the task needs review (see needsReview), stop
 * after the tests, before merging, and return `review`. 'approve' (the owner approved a task in
 * review): the same checked merge, but the tests run again only if main had to be merged in,
 * or when `retest` (the owner edited files in the task's folder since review, see ownerEdits).
 * 'merge' is the same as 'approve', for finished work whose merge waited only for the owner's files.
 * `stop` is asked after each test and just before the merge: when it returns a reason (the task
 * was dropped or paused meanwhile), nothing is merged and that reason is returned.
 * Every merge takes its turn in the merge line (one merge at a time per repo) (inMergeLine, app/merge-line.ts): at its turn, in one go, it
 * catches up with the target branch, tests and moves the branch. When the branch still moved before ours could move it
 * (the owner committed to it by hand), nothing is merged: a worker's finished work ('finish') puts the same branch back
 * in the line to test again, at most AGAIN_MAX times per try; after that, or in the other modes, the turn fails.
 * `release`: settles when the caller gave this check up as stuck, so the tasks behind it in line stop waiting for it.
 * `limit`: the caller's time limit, run only during the task's turn in the line (see TurnLimit): waiting in line doesn't count.
 * `first`: the checker step (see BeforeLine and app/checker.ts), run with the changed files once the prep step passed
 * (commit, secrets, scope) and before the task joins the merge line, outside it, so checkers of several tasks run side by side.
 */
export async function checkAndMerge($: Host, t: SymccTask, dir: string, b: Board, mode: CheckMode = 'finish', made: string[] = [], stop: () => string | undefined = () => undefined, retest = false, release?: Promise<unknown>, limit?: TurnLimit, first?: (changed: readonly string[]) => Promise<BeforeLine>): Promise<CheckResult> {
  const stopped = (): CheckResult | undefined => {
    const why = stop()
    return why ? taskWasResult(why) : undefined
  }
  // the branch this task merges into: the one checked out when it was made
  const target = intoOf(t)
  // T-1153: the task's own repo (its project folder, or the board folder): every git call of the check-and-merge line runs there
  const repo = repoOf(t)
  await markStep($, t, 'prep', stopped)
  // T-1514: a nested git repo in the folder fails the try before any other git command runs there: git add would stage
  // it as a gitlink, and the next git status would run that repo's own core.fsmonitor program
  const nested = await nestedRepos($, dir)
  if ('error' in nested) return { ok: false, reason: 'other', detail: `symcc could not look through the folder for nested git repos (${nested.error})` }
  if (nested.found.length) {
    // T-1531: a checked-out submodule (a path in .gitmodules, read as a plain file) gets its own advice
    const mods = await Promise.resolve($.fs.read(`${dir}/.gitmodules`)).catch(() => '')
    const paths = new Set([...String(mods).matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map(m => m[1]!.replace(/\/+$/, '')))
    const sub = nested.found.map(p => p.replace(/\/[^/]*$/, '')).find(p => paths.has(p))
    if (sub) return { ok: false, reason: 'other', detail: `the folder has the submodule ${sub} checked out; run \`rm -rf ${sub} && mkdir ${sub}\` before you hand back (keep the empty folder: deleting it would remove the submodule from the commit) (symcc can't safely check a checked-out submodule)` }
    return { ok: false, reason: 'other', detail: nestedRepoText(nested.found) }
  }
  // T-1053: a worker may change git in its own folder; a rebase or bisect it left unfinished is ended first, so the
  // folder is on the task's branch again and symcc's commit lands there
  const onBranch = await backOnBranch($, dir, taskBranch(t))
  if (onBranch) return { ok: false, reason: 'other', detail: onBranch }
  // T-1053: a merge or cherry-pick (revert, am) it left stopped on a conflict is aborted, so no conflict markers get
  // committed; one it resolved but did not commit is finished by symcc's commit below
  const unfinished = await endUnfinished($, dir)
  if (unfinished) return { ok: false, reason: 'other', detail: unfinished }
  // T-1053: the worker's own commits of this try (a commit, a merge of another branch), saved with the try's commits
  const own = await workerCommits($, t, dir, target)
  made.push(...own)
  // The worker's throwaway folder (T-456) is kept out by its info/exclude line. It is not named in the add: git add
  // fails on a pathspec naming an ignored path (T-477). As a second safeguard, anything under it that still got staged
  // is unstaged below, but not where the project keeps files there in git (scratchOn false): those are staged as usual.
  const add = await git($, ['add', '-A', '--', '.'], dir)
  if (add.exitCode !== 0) return { ok: false, reason: 'other', detail: `symcc could not stage the work (git add): ${gitFailText(add)}` }
  // Files whose names look like secrets (.env, *.pem, *.key, id_rsa, ...) are taken out of what is staged
  // before the commit: they stay in the folder, but never reach a commit or the target branch.
  // Deletions are kept (--diff-filter=d): removing such a file from the project is allowed.
  const staged = await git($, ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'], dir)
  if (staged.exitCode !== 0) return { ok: false, reason: 'other', detail: `symcc could not list the staged work (git diff --cached): ${gitFailText(staged)}` }
  const stagedNames = staged.stdout.split('\0').filter(Boolean)
  const left = secretFiles(stagedNames)
  if (await scratchOn($, dir)) {
    const inScratch = stagedNames.filter(f => f.startsWith(`${SCRATCH_DIR}/`))
    const why = await unstage($, dir, inScratch)
    if (why) return { ok: false, reason: 'other', detail: `symcc could not leave out the worker's ${SCRATCH_DIR}/ folder: ${why}` }
  }
  const unstaged = await unstage($, dir, left)
  if (unstaged) return { ok: false, reason: 'other', detail: `symcc could not leave out files that look like secrets (${nameList(left)}): ${unstaged}` }
  const before = made.length
  let committed = await commitTry($, t, dir, made)
  // T-1053: the worker committed everything itself: an empty commit of symcc's for this try still ends the branch, so
  // its tip names the task and try (a reload finds the try merged, see alreadyMerged; the task page reads its commits)
  if (!committed && own.length && made.length === before) committed = await commitTry($, t, dir, made, undefined, true)
  if (committed) return { ok: false, reason: 'other', detail: `symcc could not commit the work: ${committed}` }
  if (!(await branchExists($, target, repo))) return goneResult(target)
  const main = await gitOk($, ['rev-parse', `refs/heads/${target}`], repo)
  let head = await gitOk($, ['rev-parse', 'HEAD'], dir)
  const base = (await git($, ['merge-base', main, head], repo)).stdout.trim() || main
  let changed = await changedSince($, repo, base, head)
  // Secret-looking files in any of the branch's commits (the worker committed them, or an earlier try did),
  // even ones a later commit deleted again: the branch's work is made one commit again without them,
  // so they are not in the history that merges (a fast-forward would bring in every commit as it is).
  // Only the ones still there at the end are taken out of the new commit (and reported); a deletion
  // stays a deletion (commits that only delete such a file are not counted, see above).
  const inHistory = secretFiles(await touchedSince($, repo, base, head, true))
  const inBranch = secretFiles(await changedSince($, repo, base, head, true))
  if (inHistory.length || inBranch.length) {
    const why = await dropFromBranch($, t, dir, base, inBranch, made)
    if (why) return { ok: false, reason: 'other', detail: `symcc could not take files that look like secrets out of the task's branch (${nameList([...new Set([...inHistory, ...inBranch])].sort())}): ${why}` }
    head = await gitOk($, ['rev-parse', 'HEAD'], dir)
    changed = await changedSince($, repo, base, head)
    left.push(...inBranch)
  }
  const secrets = [...new Set(left)].sort()
  // T-1080: how big the work is, saved on the task with this try's outcome (the merge turn measures it again with main merged in)
  const size0 = await sizeOf($, base, head, repo)
  // A merge removes the task's folder afterwards (git worktree remove --force deletes untracked files too),
  // so on a merge the left-out files are first moved out of it to keepLeftOut's folder; otherwise they stay in the folder.
  const withSecrets = async (r: CheckResult): Promise<CheckResult> => {
    if (size0 && !r.size) r = { ...r, size: size0 }
    if (!secrets.length) return r
    const where = r.ok && r.merged ? await keepLeftOut($, t.id, dir, secrets) : undefined
    return { ...r, secrets, detail: `${r.detail}; ${secretsLeftText(secrets, where)}` }
  }
  if (!changed.length) {
    // Nothing new, but this task's own work is already on the target branch (an earlier try merged
    // it and a reload sent the task back): it is done, not failed. Checked first: files an earlier try
    // left out as secrets are still in the folder then, and must not turn this into a question.
    if (await onTarget($, repo, t.id, head, target)) return withSecrets({ ok: true, merged: head, earlier: true, detail: `already merged into ${target} (${shortSha(head)}) by an earlier try; nothing new to merge` })
    if (secrets.length) {
      const ask = onlySecretsQuestion(t.id, secrets)
      // Nothing merges: settle makes the task wait for the owner with the question.
      return { ok: false, secrets, ask, detail: `not merged: ${secretsLeftText(secrets)}, and the task changed nothing else` }
    }
    return { ok: false, reason: 'nochange', detail: 'the worker made no change' }
  }
  // T-1053: every file any commit of the branch changed counts, not only its net change: a worker may merge another
  // branch in and then delete its file outside the task, and that branch's commits would still reach the target
  const touched = [...new Set([...changed, ...(await touchedSince($, repo, base, head))])]
  const bad = outOfScope(touched, t.files, S.N.dir)
  if (bad.length) {
    // On approve the owner's edits stay in the folder: once the files are allowed, approving again merges them.
    if (mode !== 'finish') return withSecrets({ ok: false, reason: 'scope', detail: outOfScopeText(bad, t.files) })
    const undo = await undoOutOfScope($, t, dir, base, bad, made)
    return withSecrets({ ok: false, reason: 'scope', detail: outOfScopeText(bad, t.files, !undo) + undo })
  }
  // T-900: a task whose role says code: false may only change prose (the checker's strict rule): anything else fails
  // the scope check the same way, so such a role can never merge code
  const role = findRole(await loadRoles($).catch(() => S.roles), roleOf(t))
  const prose = isProseRole(role)
  const code = prose ? notProse(touched) : []
  if (code.length) {
    if (mode !== 'finish') return withSecrets({ ok: false, reason: 'scope', detail: notProseText(role!.name, code) })
    const undo = await undoOutOfScope($, t, dir, base, code, made)
    return withSecrets({ ok: false, reason: 'scope', detail: notProseText(role!.name, code, !undo) + undo })
  }
  // The checker setting: the checker looks at the change before it joins the line; the line's tests run once, after it
  const pre = first ? await first(changed) : undefined
  if (pre && 'result' in pre) return withSecrets(pre.result)
  const noVerdict = pre?.noVerdict
  // One merge at a time per repo (inMergeLine): only the task at its front catches up, tests and moves its branch.
  // So the branch can only move under it by hand (the owner committed to it meanwhile): then the same branch is tested
  // again (T-733, below), at most AGAIN_MAX times per try; only after that does the turn fail as one normal try.
  // The time limit runs only during its own turn (each task in front has its own limit and `release`, so the line keeps moving).
  const turn = () => inMergeLine<CheckResult>($, t.id, refresh => upToDateTestMove($, t, dir, repo, b, mode, made, stopped, retest, target, head, changed, refresh, noVerdict), {
    t,
    stopped,
    repo,
    ...(release ? { release } : {}),
    ...(limit ? { limit } : {}),
  })
  let r = await turn()
  // T-733: main moved under a worker's finished work only by a commit made outside the board: the same branch goes
  // back into the merge line (catch up, test, merge) instead of failing the try, at most AGAIN_MAX times per try
  if (r.moved && mode === 'finish') {
    const cur = find(await load($).catch(() => b), t.id) ?? t
    let left = AGAIN_MAX - againsThisTry(cur, MOVED_AGAIN)
    while (r.moved && left-- > 0 && !stopped()) {
      await noteAgain($, t, MOVED_AGAIN)
      r = await turn()
    }
  }
  // T-660: the turn's outcome goes to the evidence file (in the background)
  logQueue($, t.id, Number(t.attempts) || 0, r)
  return withSecrets(r)
}

/**
 * T-1514: the nested git repos in folder `dir`: every `.git` below it (a folder, a file or a link, see isGitName) other
 * than its own top-level one, relative to `dir`. Found by listing folders, never by git in them, so nothing of a nested
 * repo runs. Folders the project ignores are skipped (git add never stages them), as `git ls-files` in `dir` lists them
 * (it reads no nested repo, even one already staged); when that fails, only node_modules/ is skipped. Links are not
 * followed. `error`: a folder that could not be listed (then nothing was looked at past it).
 */
async function nestedRepos($: Host, dir: string): Promise<{ found: string[] } | { error: string }> {
  const ls = await git($, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], dir).catch(() => null)
  // the names as readdir gives them may be in another Unicode form than git's (macOS), so both are compared as NFC
  const ignored = ls?.exitCode === 0 ? new Set(ls.stdout.split('\0').filter(p => p.endsWith('/')).map(p => p.normalize('NFC'))) : null
  const found: string[] = []
  const todo = ['']
  while (todo.length) {
    const rel = todo.pop()!
    const entries = await Promise.resolve()
      .then(() => $.fs.list(rel ? `${dir}/${rel.slice(0, -1)}` : dir))
      .catch((e: unknown) => new Error(e instanceof Error ? e.message : String(e)))
    if (entries instanceof Error) return { error: `${nameList([rel || './'])}: ${entries.message.slice(0, 200)}` }
    for (const e of entries) {
      const path = `${rel}${e.name}`
      if (isGitName(e.name)) {
        if (rel) found.push(path)
        continue
      }
      if (e.kind !== 'dir' || e.isLink) continue
      if (ignored ? ignored.has(`${path}/`.normalize('NFC')) : e.name === 'node_modules') continue
      todo.push(`${path}/`)
    }
  }
  return { found: found.sort() }
}

/**
 * Moves the secret-looking `files` (left out of task `id`'s merge) from its folder `dir` to
 * <root>/<board folder>/left-out/<id>/ (the board folder is never committed; left-out/ is made for the owner only, mode 700),
 * since the folder is removed after the merge. Returns where they are now, for the merge result.
 */
async function keepLeftOut($: Host, id: string, dir: string, files: readonly string[]): Promise<string> {
  const rel = `${S.N.dir}/left-out/${id}`
  const gone = "not kept: the task's folder is removed after the merge"
  if (!/^[A-Za-z0-9_-]+$/.test(id) || !S.root) return gone
  const top = `${S.root}/${S.N.dir}/left-out`
  const mk = await $.run(['mkdir', '-p', '-m', '700', top])
  if (mk.exitCode !== 0) return gone
  // never committed, even in a repo whose .gitignore doesn't list the board folder
  if (!(await $.fs.exists(`${top}/.gitignore`))) await $.fs.write(`${top}/.gitignore`, '*\n').catch(() => undefined)
  const moved: string[] = []
  for (const f of files) {
    if (!isPlainRelPath(f)) continue
    const to = `${top}/${id}/${f}`
    const md = await $.run(['mkdir', '-p', to.slice(0, to.lastIndexOf('/'))])
    if (md.exitCode !== 0) continue
    if ((await $.run(['mv', '-f', `${dir}/${f}`, to])).exitCode === 0) moved.push(f)
  }
  if (!moved.length) return gone
  return moved.length === files.length ? `moved to ${rel}/, since the task's folder is removed after the merge` : `only ${moved.join(', ')} moved to ${rel}/; the rest was ${gone}`
}

/** The files changed from commit `base` to commit `head` (`noDeleted`: files deleted there are not listed; -z: names come through as they are; without it git quotes and escapes unusual ones, e.g. "caf\303\251.md"). */
async function changedSince($: Host, cwd: string, base: string, head: string, noDeleted = false): Promise<string[]> {
  const d = await git($, ['diff', '--name-only', '--no-renames', ...(noDeleted ? ['--diff-filter=d'] : []), '-z', `${base}..${head}`], cwd)
  if (d.exitCode !== 0) throw new Error(`git diff --name-only: ${(d.stderr || d.stdout).trim().slice(0, 300)}`)
  return d.stdout.split('\0').filter(Boolean)
}

/**
 * Every file added or changed by any single commit from `base` to `head` (not just the net change: a file
 * added and later deleted again is listed too, and so is a file a commit only deletes, unless `noDeleted`);
 * a merge commit lists the files it changed against every parent (--cc: what the merge itself added, T-1053), not
 * the ones it only brought in from one side (those are listed by their own commits).
 */
async function touchedSince($: Host, cwd: string, base: string, head: string, noDeleted = false): Promise<string[]> {
  const d = await git($, ['log', '--cc', '--format=', '--name-only', '--no-renames', ...(noDeleted ? ['--diff-filter=d'] : []), '-z', `${base}..${head}`], cwd)
  if (d.exitCode !== 0) throw new Error(`git log --name-only: ${(d.stderr || d.stdout).trim().slice(0, 300)}`)
  return [...new Set(d.stdout.split('\0').map(f => f.replace(/^\n+/, '')).filter(Boolean))]
}

/** Takes `files` out of what is staged in folder `dir` (back to how HEAD has them), leaving them on disk. Returns '' when done, or git's error. */
async function unstage($: Host, dir: string, files: readonly string[]): Promise<string> {
  // :(literal): names are taken as they are, never as patterns.
  for (let i = 0; i < files.length; i += 100) {
    const r = await git($, ['restore', '--staged', '--', ...files.slice(i, i + 100).map(f => `:(literal)${f}`)], dir)
    if (r.exitCode !== 0) return gitFailText(r)
  }
  return ''
}

/**
 * Secret-looking `files` are in the commits of task `t`'s branch since `base` (the merge base): the branch
 * goes back to `base` with its work kept staged (git reset --soft), the files are taken out of it (kept on
 * disk), and the rest is committed again as one commit of this try. `files` may be empty: the secret was only
 * in commits deleted again later, and the rewrite alone keeps those commits out. Returns '' when done, or why not.
 */
async function dropFromBranch($: Host, t: SymccTask, dir: string, base: string, files: readonly string[], made: string[]): Promise<string> {
  const r = await git($, ['reset', '-q', '--soft', base], dir)
  if (r.exitCode !== 0) return gitFailText(r)
  return (await unstage($, dir, files)) || (await commitTry($, t, dir, made))
}

/**
 * After a try failed the scope check: the branch's work since `base` (the merge base) is made one commit on `base`
 * again (git reset --soft), with the files outside the task (`bad`) put back to how they are at `base`, so the next
 * try in the same folder starts clean and keeps the work inside the task's files. Always one commit (T-1053): a
 * worker's merge (also a fast-forward one) may have brought in another branch's commits, which would otherwise still
 * reach the target later, and a file a commit changed and a later one undid would fail every next try's scope check.
 * Returns '' when done, or a note to add to the failure when it could not be undone.
 */
async function undoOutOfScope($: Host, t: SymccTask, dir: string, base: string, bad: string[], made: string[]): Promise<string> {
  const head = (await git($, ['rev-parse', 'HEAD'], dir)).stdout.trim()
  // only files the branch changed in the end are put back; one only a commit in between changed goes with the squash
  const net = new Set(head ? await changedSince($, dir, base, head).catch(() => bad) : bad)
  const back = bad.filter(f => net.has(f))
  const r = await git($, ['reset', '-q', '--soft', base], dir)
  if (r.exitCode !== 0) return `. Could not undo them on the task's branch: ${gitFailText(r)}`
  // :(literal): names are taken as they are, never as patterns.
  for (let i = 0; i < back.length; i += 100) {
    const r = await git($, ['restore', `--source=${base}`, '--staged', '--worktree', '--', ...back.slice(i, i + 100).map(f => `:(literal)${f}`)], dir)
    if (r.exitCode !== 0) return `. Could not undo them on the task's branch: ${(r.stderr || r.stdout).trim().slice(0, 200)}`
  }
  const c = await commitTry($, t, dir, made, `${t.id}: undo changes outside the task`)
  return c ? `. Could not undo them on the task's branch: ${c}` : ''
}

/**
 * T-1053: the commits the worker made itself on task `t`'s branch in folder `dir` (its first-parent line since
 * `target`, oldest first): those that carry no Task line of `t`'s (symcc's own commits do) and that no earlier try
 * saved. A worker may commit and merge in its own folder; these are saved with the try's commits.
 */
async function workerCommits($: Host, t: SymccTask, dir: string, target: string): Promise<string[]> {
  const r = await git($, ['log', '--first-parent', '--reverse', '-z', '--format=%H%n%B', `refs/heads/${target}..HEAD`], dir)
  if (r.exitCode !== 0) return []
  const saved = new Set((t.runs ?? []).flatMap(x => (Array.isArray(x?.commits) ? x.commits : [])))
  return r.stdout
    .split('\0')
    .map(e => ({ sha: e.slice(0, e.indexOf('\n') < 0 ? e.length : e.indexOf('\n')).trim(), body: e.slice(e.indexOf('\n') + 1) }))
    .filter(e => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(e.sha) && !saved.has(e.sha) && !isTaskCommit(e.body, t.id, S.N.name))
    .map(e => e.sha)
}

/**
 * T-1053: puts folder `dir` back on `branch` when the worker left it off (a rebase or bisect not finished: HEAD is
 * detached): `git bisect reset` and `git rebase --abort` (the branch as it was before that rebase). '' when it is on
 * the branch (or git can't tell), else why not.
 */
async function backOnBranch($: Host, dir: string, branch: string): Promise<string> {
  const ref = `refs/heads/${branch}`
  const off = async () => {
    const r = await git($, ['symbolic-ref', '-q', 'HEAD'], dir)
    return r.exitCode === 1 || (r.exitCode === 0 && !!r.stdout.trim() && r.stdout.trim() !== ref)
  }
  if (!(await off())) return ''
  await git($, ['bisect', 'reset'], dir)
  if (await off()) await git($, ['rebase', '--abort'], dir)
  if (!(await off())) return ''
  // T-1518: still off the branch (a detached HEAD, or the worker's own branch): when the task branch's tip is in HEAD's
  // history, the branch is moved to HEAD (the worker's work is kept); else the branch is checked out, keeping edits
  const ahead = await git($, ['merge-base', '--is-ancestor', ref, 'HEAD'], dir)
  if (ahead.exitCode === 0) await git($, ['checkout', '-q', '-B', branch], dir)
  else await git($, ['checkout', '-q', branch], dir)
  return (await off()) ? `the worker left its folder off the task's branch ${branch} (HEAD is elsewhere), so symcc could not commit the work there` : ''
}

/**
 * T-1053: ends a merge, cherry-pick, revert or `git am` the worker left stopped on a conflict in folder `dir`, so its
 * conflict markers are never staged and committed: while files are still unmerged, each is aborted, which puts the
 * files back as they were before it; files still unmerged with nothing to abort (`cherry-pick -n`, `merge --squash`)
 * are reset with `git reset --merge`. One the worker fully resolved but did not commit is kept: symcc's own commit
 * then finishes it (a merge becomes a merge commit), as the merge_main prompt allows. A `git am` is always aborted
 * (a commit does not end it). '' when fine, else why symcc can't commit (files still unmerged after that).
 */
async function endUnfinished($: Host, dir: string): Promise<string> {
  const pending = async (ref: string) => {
    const r = await git($, ['rev-parse', '-q', '--verify', ref], dir)
    return r.exitCode === 0 && !!r.stdout.trim()
  }
  const unmerged = async () => {
    const r = await git($, ['ls-files', '-u', '-z'], dir)
    return r.exitCode === 0 && !!r.stdout.trim()
  }
  if (await unmerged()) {
    for (const [ref, cmd] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']] as const) {
      if (await pending(ref)) await git($, [cmd, '--abort'], dir)
    }
    // a conflict with nothing to abort (cherry-pick -n, merge --squash, revert -n): put the files back to HEAD's, so
    // the folder isn't stuck for this try and every later one
    if (await unmerged()) await git($, ['reset', '-q', '--merge'], dir)
  }
  const apply = (await git($, ['rev-parse', '--path-format=absolute', '--git-path', 'rebase-apply'], dir)).stdout.trim()
  if (apply && (await $.fs.exists(apply).catch(() => false))) await git($, ['am', '--abort'], dir)
  if (await unmerged()) return 'the worker left files with unresolved merge conflicts in its folder, so symcc did not commit them'
  return ''
}

/** Git's error in a few words: the first lines of its error output, plus a hint when it is about commit signing. */
function gitFailText(r: { stdout: string; stderr: string }): string {
  const lines = `${r.stderr}\n${r.stdout}`.split('\n').map(l => l.trim()).filter(Boolean)
  const text = lines.slice(0, 3).join(' | ').slice(0, 300) || 'git failed'
  const signing = /gpg|signing|failed to sign|ssh-keygen/i.test(r.stderr)
  return signing ? `${text} (commit signing failed: run \`git config commit.gpgsign false\` in this repo, or fix the signer so it works without a terminal)` : text
}

/**
 * Commits what is staged in task `t`'s folder `dir` as symcc (no hooks), with the task's message
 * (see commitMessage; `subject` replaces its first line). Nothing to commit is fine (exit 1, HEAD
 * unchanged); only a new HEAD counts as a commit of this try and is added to `made`.
 * Returns '' when fine, or git's error when the commit failed for another reason (e.g. signing).
 */
async function commitTry($: Host, t: SymccTask, dir: string, made: string[], subject?: string, empty = false): Promise<string> {
  const before = (await git($, ['rev-parse', '-q', '--verify', 'HEAD'], dir)).stdout.trim()
  // The message ends with trailers (task, origin, why, try); see commitMessage. `empty`: commit even with nothing staged.
  const c = await git($, [...asSymcc(), 'commit', '-q', '--no-verify', ...(empty ? ['--allow-empty'] : []), '-m', commitMessage(t, { name: S.N.name, ...(subject ? { subject } : {}), ...((t as BoardTask).done ? { done: (t as BoardTask).done } : {}) })], dir)
  const head = (await git($, ['rev-parse', '-q', '--verify', 'HEAD'], dir)).stdout.trim()
  if (head && head !== before) {
    made.push(head)
    return ''
  }
  if (c.exitCode === 0 || /nothing to commit|nothing added to commit|no changes added to commit/i.test(`${c.stdout}\n${c.stderr}`)) return ''
  return gitFailText(c)
}

/**
 * T-1575: one timeline line for each test set of `parts` that ran to its end ("tests: code ✓", "tests: extension ✗") or was skipped
 * ("tests: node skipped (no hosts/ file changed)"), as fields too (step 'tests', the set's name, ok). Never fails the check.
 */
async function testSetLines($: Host, t: SymccTask, parts: readonly RunTestPart[] | undefined) {
  if (!parts?.length) return
  const adds = parts.flatMap((p): TimelineAdd[] => p.ran
    ? p.ok === undefined ? [] : [['step', `try ${t.attempts}  tests: ${p.name} ${p.ok ? '✓' : '✗'}`, { try: Number(t.attempts) || 0, step: 'tests', set: p.name, ok: p.ok }]]
    : [['step', `try ${t.attempts}  tests: ${p.name} skipped${p.why ? ` (${p.why})` : ''}`, { try: Number(t.attempts) || 0, step: 'tests', set: p.name }]])
  if (!adds.length) return
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || cur.attempts !== t.attempts) return x
    return patchTask(x, t.id, { timeline: withTimeline(cur.timeline, now(), ...adds) }, cur.updated_at)
  }).catch(() => undefined)
}

/**
 * Says on the board which step of checking task `t` is going on now (Live.checking), so the list
 * shows it; only while the task is still as it was when the check began and the check was not
 * stopped or given up; its words are built when drawing (shownNote). Never fails the check: a board that can't be written only misses the word.
 */
export async function markStep($: Host, t: SymccTask, step: TurnStep, stopped: () => CheckResult | undefined, queued = false) {
  if (stopped()) return
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || cur.status !== t.status || cur.attempts !== t.attempts || stopped()) return x
    const phase = step === 'checker' ? 'checker' as const : undefined
    // T-1483 `queued` (a checker that starts at the next turn): the board says so until markChecker clears it
    const q = step === 'checker' && queued
    if (cur.live?.checking?.step === step && cur.live.phase === phase && !!cur.live.checking.queued === q) return x
    return patchTask(x, t.id, { live: { checking: { step, at: now(), ...(q ? { queued: true as const } : {}) }, ...(cur.status === 'doing' ? { phase } : {}) } }, cur.updated_at)
  }).catch(() => undefined)
}

/**
 * One go at the end of checkAndMerge, the task's merge turn (it is at the front of the merge line): bring in the latest
 * `target`, test, move `target` forward. `refresh` dates the task's place in line again (before each test command, so a
 * long run is never taken as stale). `noVerdict`: the checker gave no verdict (why), so after the tests it stops for review.
 */
/** T-1520: merge test command `cmd` as a container command of `image`: folder `dir` read-write at its own path, the repo's .git read-only. */
async function testContainer($: Host, prog: string, image: string, id: string, dir: string, cmd: string): Promise<{ argv: string[]; name: string }> {
  const g = await git($, ['rev-parse', '--path-format=absolute', '--git-common-dir'], dir)
  const gitDir = g.exitCode === 0 ? g.stdout.trim() : ''
  const mounts: { path: string; mode: 'rw' | 'ro' }[] = [{ path: dir, mode: 'rw' }]
  if (gitDir.startsWith('/') && !gitDir.startsWith(`${dir}/`)) mounts.push({ path: gitDir, mode: 'ro' })
  const name = `symcc-test-${id}-${Date.now().toString(36)}`
  // T-1543: labelled with this session, like an agent's container, so the session's end removes one a quit left running
  // (the Node CLI labels its containers with its own run's id, not session.id())
  const session = $.agents.containerSession || (await $.session.id().catch(() => ''))
  return { name, argv: containerCommand({ prog, image, name, root: S.root, ...(session ? { session } : {}), mounts, cwd: dir, env: [], run: ['/bin/sh', '-c', cmd] }) }
}

async function upToDateTestMove($: Host, t: SymccTask, dir: string, repo: string, b: Board, mode: CheckMode, made: string[], stopped: () => CheckResult | undefined, retest: boolean, target: string, head: string, changed: string[], refresh: () => Promise<void>, noVerdict?: string): Promise<CheckResult> {
  // First, before touching the folder: a step stopped or given up while it waited in the merge
  // line does nothing, as the next try may already be using the folder.
  const early = stopped()
  if (early) return early
  // T-440: checked again here, as the task may have waited long in the merge line
  if (!(await branchExists($, target, repo))) return goneResult(target)
  const main = await gitOk($, ['rev-parse', `refs/heads/${target}`], repo)
  const tip = await gitOk($, ['rev-parse', 'HEAD'], dir)
  let candidate = tip
  // the catch-up with the target shows as "test" (owner's choice, Q-30), so the Stage line only moves on: queue → test → merge
  await markStep($, t, 'testing', stopped)
  if ((await git($, ['merge-base', '--is-ancestor', main, tip], repo)).exitCode !== 0) {
    const m = await timed($, `${t.id} catch up`, () => git($, [...asSymcc(), 'merge', '--no-edit', '--no-verify', '-m', commitMessage(t, { name: S.N.name, subject: `${t.id}: bring up to date with ${target}`, ...((t as BoardTask).done ? { done: (t as BoardTask).done } : {}) }), main], dir))
    if (m.exitCode !== 0) {
      await git($, ['merge', '--abort'], dir)
      // Only a real conflict is one: any other failure (e.g. signing the merge commit) is git's error, and retrying on conflicts can't help it.
      if (/^CONFLICT|fix conflicts|unmerged/im.test(`${m.stdout}\n${m.stderr}`)) return { ok: false, reason: 'clash', detail: `conflicts with the latest ${target}`, conflict: true }
      return { ok: false, reason: 'other', detail: `symcc could not bring the work up to date with ${target} (git merge): ${gitFailText(m)}` }
    }
    candidate = await gitOk($, ['rev-parse', 'HEAD'], dir)
    made.push(candidate)
  }
  let testsRun = mode === 'finish' || candidate !== head || retest
  // T-1317: the test commands for the files this task changed: the test sets with no `when` and those whose `when` matches (a project's own replace the board's)
  const cmds = testCommandsFor(b, t, changed)
  // T-1358: which test sets ran and which were skipped, saved on the try (only when the board or project has test sets)
  const plan = hasTestSets(b, t) ? testPlan(b, t, changed) : []
  const testsOn = (failedAt?: number, same?: boolean): { tests?: RunTests } => (plan.length ? { tests: { parts: testParts(plan, cmds, failedAt), ...(same ? { same: true as const } : {}) } } : {})
  // T-527: the code about to be tested (its git tree, the target merged in). When this same tree already passed
  // these same test commands in the same container image (T-1869; none = the host), the run is skipped. Unknown (git could not tell): the tests run as usual.
  const tree = testsRun && cmds.length ? await testedTree($, candidate, dir) : ''
  const skipped = !!tree && treePassed(await readPassedTrees($), tree, cmds, containerOf(b) ?? '')
  if (skipped) testsRun = false
  const ranNow = testsRun
  if (testsRun && cmds.length) {
    // Only this task's tests run now: it holds the front of the merge line.
    const failed = await (async (): Promise<CheckResult | undefined> => {
      await markStep($, t, 'testing', stopped)
      // T-1520: the container program (podman when it answers, else docker), picked once per merge turn
      const image = containerOf(b)
      const prog = image ? programFor((await $.run(['podman', 'info'], { timeoutMs: 15_000 }).catch(() => ({ exitCode: 1 }))).exitCode === 0) : ''
      if (image) {
        // T-1800: a missing program comes back as exit 126/127 from the host (or a throw), not a failing test: checked once, before any
        // test runs. A 127 from a test command inside a working container still is a failing test, so this is not done on the test run.
        let thrown: string | undefined
        const v = await $.run([prog, 'version'], { timeoutMs: 15_000 }).catch((e: Error) => ((thrown = String(e?.message ?? e)), { exitCode: 1, stdout: '', stderr: thrown }))
        if (thrown !== undefined || v.exitCode === 126 || v.exitCode === 127) {
          const first = `${v.stderr}\n${v.stdout}`.split('\n').map(l => l.trim()).find(l => l) ?? `exit ${v.exitCode}`
          return stopped() ?? { ok: false, reason: 'other', command: cmds[0], ...testsOn(0), detail: `the test container could not start (${prog}, image ${image}): ${first}` }
        }
      }
      for (const [at, cmd] of cmds.entries()) {
        await refresh()
        let thrown: string | undefined
        // T-1520: with the container setting, the command runs in a container of that image: the task's folder read-write, the repo's .git read-only
        const container = image ? await testContainer($, prog, image, t.id, dir, cmd) : undefined
        const r = await timed($, `${t.id} test run`, () => $.run(container?.argv ?? ['/bin/sh', '-c', cmd], { cwd: dir, timeoutMs: testTimeoutMs(b) })).catch((e: Error) => ((thrown = String(e?.message ?? e)), { exitCode: 1, stdout: '', stderr: thrown }))
        // a timed-out container is still running: remove it by name
        if (container && r.exitCode !== 0 && ranOutOfTime(r, thrown)) await $.run([container.argv[0]!, 'rm', '-f', container.name], { timeoutMs: 30_000 }).catch(() => undefined)
        // T-547: stopped by its time limit: it fails like a failing test, its output goes to a new try (see settle)
        if (r.exitCode !== 0 && ranOutOfTime(r, thrown)) {
          const min = limitMinutes(testTimeoutMs(b))
          return stopped() ?? { ok: false, reason: 'timeout', timedOut: min, command: cmd, ...testsOn(at), detail: timedOutDetail(cmd, min), testOutput: testTail(`${timedOutHead(cmd, min)}\n${r.stdout}\n${r.stderr}`) }
        }
        // T-1538: the container program's own error (exit 125, or it could not run at all) is not a failing test: no worker can fix it
        if (container && (r.exitCode === 125 || (thrown !== undefined && r.exitCode !== 0))) {
          const first = `${thrown ?? r.stderr}\n${r.stdout}`.split('\n').map(l => l.trim()).find(l => l) ?? 'no message'
          return stopped() ?? { ok: false, reason: 'other', command: cmd, ...testsOn(at), detail: `the test container could not start (${container.argv[0]}, image ${containerOf(b)}): ${first}` }
        }
        if (r.exitCode !== 0) {
          const tail =`${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-8).join(' | ').slice(0, 700)
          return stopped() ?? { ok: false, reason: 'tests', command: cmd, ...testsOn(at), detail: `tests failed: \`${cmd}\` (exit ${r.exitCode}). ${tail}`, changed: [...changed], testOutput: testTail(`$ ${cmd} (exit ${r.exitCode})\n${r.stdout}\n${r.stderr}`) }
        }
        const s = stopped()
        if (s) return s
      }
      // all passed: remembered during the turn, so two sessions never write the file at once; a failed, timed-out or stopped run never is
      if (tree) await recordPassedTree($, tree, cmds, image ?? '')
      return undefined
    })()
    // T-1575: each test set that finished gets its own timeline line (✓, ✗), before the move to the merge or back to the worker
    await testSetLines($, t, (failed ? (failed as { tests?: RunTests }).tests : testsOn().tests)?.parts)
    if (failed) return failed
  } else if (skipped && cmds.length) await testSetLines($, t, testsOn(undefined, true).tests?.parts)
  // T-1439: a board with sets but none matching says so; no sets at all keeps the old words
  const noTests = testSetsOf(b, t).length ? '; no test set matched this change' : '; no test command set'
  const passed = skipped ? `; ${testsSkippedText(tree)}` : '; tests passed'
  // tests_with_changes: a change task's work that edits code but no test file is flagged (not on the owner's approve).
  const flag = testsWithChangesOf(b)
  // T-1080: the size of what merges (or waits for review): the target as it is now against the tested tip
  const size = await sizeOf($, main, candidate, repo)
  const untested = mode !== 'approve' && flag !== 'off' && workflowOf(t).end === 'merge' && untestedChange(changed) ? untestedText(t.id) : ''
  const flagged = untested ? { untested } : {}
  const saved = skipped ? testsOn(undefined, true) : ranNow ? testsOn() : {}
  // the checker gave no verdict (it ran before the line): the task waits for the owner's review, nothing merged
  if (noVerdict) return { ok: true, review: true, noVerdict, ...(size ? { size } : {}), ...flagged, ...saved, detail: `checks passed, but ${noVerdict}; ready for review, nothing merged yet` }
  if (mode === 'finish' && (needsReview(b, t) || (untested && flag === 'review'))) return { ok: true, review: true, ...(size ? { size } : {}), ...flagged, ...saved, detail: `checks passed${cmds.length ? passed : noTests}; ready for review, nothing merged yet${untested ? ` (${untested})` : ''}` }
  // Move main forward (compare-and-swap). If the person has main checked out, update their
  // files too, but never over their uncommitted changes, untracked or ignored files in files the merge changes.
  const s = stopped()
  if (s) return s
  // T-440: the tests can take many minutes; the branch may have been deleted meanwhile
  if (!(await branchExists($, target, repo))) return goneResult(target)
  await markStep($, t, 'merging', stopped)
  // T-1153: the branch moves in the task's repo, and the owner's checked-out files there update (never over their uncommitted ones)
  const current = (await git($, ['symbolic-ref', '--short', '-q', 'HEAD'], repo)).stdout.trim()
  const moved = await timed($, `${t.id} merge`, () => moveTarget(args => git($, args, repo), { target, id: t.id, from: main, to: candidate, checkedOut: current === target, note: `${S.N.name} ${t.id}`, skipDir: S.N.dir, action: mode === 'approve' ? 'approve' : 'retry' }))
  if (!moved.ok && !(await branchExists($, target, repo))) return goneResult(target)
  if (!moved.ok) return { ok: false, detail: moved.detail, ...(moved.reason ? { reason: moved.reason } : {}), ...(moved.blocked ? { blocked: moved.blocked } : {}), ...(moved.detail === movedText(target) ? { moved: true } : {}) }
  const tests = !cmds.length ? noTests : skipped || testsRun ? passed : ''
  // Research notes the merge added or changed (not deleted): asked of git only when the work touched docs/research/.
  let notes: string[] = []
  if (researchNotes(changed).length) {
    const n = await git($, ['diff', '--name-only', '--no-renames', '-z', '--diff-filter=AM', main, candidate], repo)
    notes = researchNotes(n.exitCode === 0 ? n.stdout.split('\0').filter(Boolean) : changed)
  }
  return { ok: true, merged: candidate, ...(size ? { size } : {}), ...(notes.length ? { notes } : {}), ...flagged, ...saved, detail: `merged into ${target} (${shortSha(candidate)})${mode === 'approve' ? '; approved by the owner' : ''}${tests}` }
}

/** T-1080: the size of the change from commit `from` to commit `to` (a shortstat diff); undefined when there is none or it can't be read. */
export async function sizeOf($: Host, from: string, to: string, cwd = S.root): Promise<ChangeSize | undefined> {
  const r = await git($, ['diff', '--shortstat', '--no-renames', from, to], cwd).catch(() => null)
  return r && r.exitCode === 0 ? parseShortstat(String(r.stdout ?? '')) : undefined
}

/** T-527: the git tree id of commit `commit` (the code a test run tests), or '' when git can't tell. */
export async function testedTree($: Host, commit: string, dir: string): Promise<string> {
  const r = await git($, ['rev-parse', '-q', '--verify', `${commit}^{tree}`], dir).catch(() => null)
  const id = r && r.exitCode === 0 ? r.stdout.trim() : ''
  return isTreeId(id) ? id : ''
}

/** T-527: the trees whose test run passed (PASSED_TREES_FILE in the board folder); none when it can't be read. */
export async function readPassedTrees($: Host) {
  return parsePassedTrees(await $.fs.read(path(`${S.N.dir}/${PASSED_TREES_FILE}`)).catch(() => null))
}

/** T-527: remembers that tree `tree` passed all of `commands` in container image `image` ('' = the host). A file that can't be written only means the next run is not skipped. */
async function recordPassedTree($: Host, tree: string, commands: readonly string[], image: string) {
  const list = addPassedTree(await readPassedTrees($), tree, commands, image, Date.now())
  await safeWrite($, path(`${S.N.dir}/${PASSED_TREES_FILE}`), passedTreesText(list), 'the passed trees').catch(() => undefined)
}

/** Whether commit `sha` is one of task `id`'s commits (of try `tryNo`, when given) and already on branch `target`. */
async function onTarget($: Host, cwd: string, id: string, sha: string, target: string, tryNo?: number): Promise<boolean> {
  if (!sha) return false
  const msg = await git($, ['log', '-1', '--format=%B', sha], cwd)
  if (msg.exitCode !== 0 || !isTaskCommit(msg.stdout, id, S.N.name, tryNo)) return false
  return (await git($, ['merge-base', '--is-ancestor', sha, `refs/heads/${target}`], cwd)).exitCode === 0
}

/**
 * The commit of task `t`'s current try that is already on the branch it merges into (the tip of its
 * work branch, when that tip was made by this try and is on that branch); null when this try's
 * work isn't merged. A task like that is done: a reload must not send it back for another try.
 */
export async function alreadyMerged($: Host, t: Pick<SymccTask, 'id' | 'branch' | 'merge_into' | 'attempts'> & { project?: string }): Promise<string | null> {
  if (!(t.attempts > 0)) return null
  // T-1153: in the task's own repo
  const repo = repoOf(t)
  const tip = (await git($, ['rev-parse', '-q', '--verify', `refs/heads/${taskBranch(t)}`], repo)).stdout.trim()
  return tip && (await onTarget($, repo, t.id, tip, intoOf(t), t.attempts)) ? tip : null
}

/**
 * Saves on the board the commits a try made (on its last run) and, once merged, the commit that
 * landed on the target branch (`merged`). Read fresh inside the change, so no other write is lost.
 * A failure to save is told to the lead, never hidden; the merge itself already happened.
 */
export async function recordCommits($: Host, id: string, made: readonly string[], merged?: string, size?: ChangeSize) {
  if (!made.length && !merged && !size) return
  try {
    await change($, x => {
      const cur = find(x, id)
      if (!cur) return x
      return patchTask(x, id, { runs: addCommits(cur.runs, made), ...(merged ? { merged } : {}), ...(size ? { size } : {}) }, now())
    })
  } catch (e) {
    tellLead($, `${id}: could not save its commits on the board (${(e as Error).message.slice(0, 200)}). Commits: ${[...made, ...(merged ? [merged] : [])].join(', ')}`)
  }
}
