// A worker's try hands back through Claude Code's own mechanisms, never through words in its text:
import { workflowOf } from '../core/workflows'
// - a question: the workers' ask_owner tool (as the host names it, see toolName in state.ts), served in the tool.call hook;
// - more files: an edit outside the task's files is refused in the tool.check hook, and the path is recorded as a
//   request to the owner. The host tells what a call would touch (a file path, or a shell command: FileTouch in
//   host.ts; for Claude Code, its Edit, Write and NotebookEdit, and Bash: claude/tools.ts), so no tool name is read here.
// Both are written to the task's current try on the board at once (live.ask, live.refused), so a plugin reload
// before the hand-back doesn't lose them; finishWork (workers.ts) decides from the board.
import { type GitWho, type Board, type BoardTask, type Live, ASK_TOOL, ASK_SCHEMA, ASK_SENT, OPTIONS_MIN, OPTIONS_MAX, parseAsk, makeAsk, blockedEdit, agentsOnTask, blockedEditText, editOutsideFolder, outsideFolderText, bashOutsideFolder, bashOutsideText, BASH_DOTDOT, BASH_ABOVE, gitWriteIn, gitPlaces, gitWriteText, workerGitWriteText, scoutGitWriteText, gitUnreadable, gitTextExpands, gitAskedText, gitUnreadableText, gitRequestQuestion, gitPlacesText, gitAllowedFor, GIT_PENDING_TEXT, editInProject, scoutEditText, isFullPath, winPath, winText, joinLines, folderList, editTarget, find, patchTask, realPathOf, brokenLinkText, guardReason, guardFailedText, type PathLookup } from '../board'
import { S, halt, rememberHalted, toolName, type Worker, workers, scoutRuns, checkerRuns, stopped, isOwnAgent, boardAgents, rememberOnBoard, movedAgents, movedRefused, DRIVING_MOVED } from './state'
import { drivenElsewhere } from './lead'
import type { FileTouch, Host } from '../host'
import { load, change, now } from './store'
import { timedSync } from './slow-log'

/**
 * T-1200: true when the call of agent `agentId` (one of symcc's own scouts, workers or checkers) only reads inside a
 * project's repo path from the board's table (the Read tool, or a read-only shell command such as cat, grep, find, ls).
 * Claude Code asks for a permission on a read outside the session folder, which a background agent can't answer, so
 * symcc answers "allow" for these. Edits there stay refused (the edit guard runs first).
 */
export async function readAllowed(
  $: Host,
  agentId: string | undefined,
  onlyReads: (projectPaths: string[], look: PathLookup) => Promise<boolean>,
): Promise<boolean> {
  if (!agentId) return false
  if (!scoutRuns.has(agentId) && !workers.has(agentId) && !checkerRuns.has(agentId)) return false
  // T-1211: the paths are looked up on disk, so a link in a project repo is judged by where it leads
  return onlyReads(guardedRoots().slice(1), diskLook($)).catch(() => false)
}

/** The git guard check, timed (T-1048). */
const gitWrite = ($: Host, command: unknown, who?: GitWho) => timedSync($, 'gitWriteIn', () => gitWriteIn(command, who))
import { workerOf, agentOnBoard } from './workers'
import { scratchOn } from './worktree'
import { logRefusal, logAsked, type Refusal, type Who } from './evidence'

/** Writes `patch` (from the task as it is now) to worker `w`'s task, only while it is still "doing" on the same try. */
function recordOnTry($: Host, w: Worker, attempts: number, patch: (cur: BoardTask) => Live | null): Promise<boolean> {
  return change($, (b: Board) => {
    const cur = find(b, w.task)
    const p = cur && cur.status === 'doing' && cur.attempts === attempts ? patch(cur) : null
    return p ? ([patchTask(b, w.task, { live: p }, now()), true] as [Board, boolean]) : ([b, false] as [Board, boolean])
  })
}

/** The workers' question tool as registered with $.tool.register. */
export const ASK_TOOL_DEF = () => ({
  name: ASK_TOOL,
  description: `For ${S.N.name} workers only (the lead and scouts never call it): ask the owner a question you can't go on without. Give question, and optionally options: ${OPTIONS_MIN} to ${OPTIONS_MAX} short choices the owner can pick from. The task then waits for the owner's answer and a new try continues with it, so after the call stop and hand back.`,
  inputSchema: ASK_SCHEMA,
})

/**
 * An ask_owner call from agent `agentId` with input `a`: the reply the caller sees. Taken only from a running
 * worker whose task is still "doing" (one this copy doesn't hold, started by another session's copy or lost in a
 * reload, is found from the board, see workerOf); the question is written to its try on the board (a later call
 * replaces it; T-1490: a git request of the try is never replaced, the worker is told to hand back). Everyone else is refused.
 */
export async function askCall($: Host, agentId: string | undefined, a: Record<string, unknown>): Promise<string> {
  const who: Who = { role: 'agent' }
  const text = await askAnswer($, agentId, a, who)
  // T-660: an agent's refused call (the lead's is not evidence of an agent struggling) and a question sent are logged, never its text
  if (agentId && text !== ASK_SENT) logRefusal($, who, { text, guard: 'ask' })
  else if (text === ASK_SENT && who.task) logAsked($, who.task, who.try ?? 0)
  return text
}

/** askCall's answer; `who` is filled in with the caller's role and task as they are found. */
async function askAnswer($: Host, agentId: string | undefined, a: Record<string, unknown>, who: Who): Promise<string> {
  const tool = toolName(ASK_TOOL)
  if (!agentId) return `Refused: ${tool} is only for ${S.N.name} workers; the lead (the main chat) never calls it (use ${toolName('ask')} to make a task wait for the owner).`
  const scout = scoutRuns.get(agentId)
  if (scout !== undefined) {
    Object.assign(who, { role: 'scout', scout })
    return `Refused: ${tool} is only for ${S.N.name} workers, not scouts. End with your report as usual.`
  }
  const chk = checkerRuns.get(agentId)
  if (chk) {
    Object.assign(who, { role: 'checker', task: chk.task })
    return `Refused: ${tool} is only for ${S.N.name} workers, not checkers. End with your verdict as usual.`
  }
  const w = await workerOf($, agentId)
  if (!w) return `Refused: ${tool} is only for running ${S.N.name} workers, and you are not one (or your try already handed back).`
  Object.assign(who, { role: 'worker', task: w.task })
  const t = find(await load($), w.task)
  if (!t || t.status !== 'doing') return `Refused: your task ${w.task} is not running any more${t ? ` (it is ${t.status})` : ''}. Stop and hand back.`
  who.try = t.attempts
  const q = parseAsk(a)
  if (typeof q === 'string') return `Refused: ${q}. Nothing was sent; call ${tool} again with a valid question.`
  // T-1490: a git request of this try (workerGitWrite) is never replaced, so the owner's Allow still allows it
  let git = !!t.live?.ask?.git
  const sent = !git && (await recordOnTry($, w, t.attempts, cur => ((git = !!cur.live?.ask?.git) ? null : { ask: makeAsk('worker', q.question, now(), { options: q.options }) })))
  if (git) return GIT_PENDING_TEXT
  if (!sent) return `Refused: your task ${w.task} is not running any more. Stop and hand back.`
  return ASK_SENT
}

/** How realPathOf looks at the disk through the host; a failed lookup (even one that throws at once) answers "not there" / "not a link". */
const diskLook = ($: Host): PathLookup => ({
  real: q => Promise.resolve().then(() => $.fs.stat(q, { resolve: true })).then(st => st.realPath, () => undefined),
  isLink: (dir, name) => Promise.resolve().then(() => $.fs.list(dir)).then(es => es.some(e => e.name === name && e.isLink), () => false),
})

/** Folder `dir` by both its names: as written, and where its symbolic links lead (when that can be looked up). */
async function bothNames(look: PathLookup, dir: string): Promise<string[]> {
  if (!dir.startsWith('/')) return [dir]
  // (a Windows path `C:\a` stays as written; the guards read it through winPath)
  const real = await realPathOf('/', dir, look).catch(() => undefined)
  return real && real !== dir ? [dir, real] : [dir]
}

/**
 * An edit's path, the worker's folder `worktree` and the project folder `root` with symbolic links followed
 * (realPathOf), so a link in the worker's folder that leads into the owner's copy is judged by where it leads; the
 * folders keep their names as written too, so either name matches (T-417). When any of the three can't be looked up,
 * all three stay as written (the checks then work as before T-303, with /tmp and /private/tmp still matched, see
 * pathAliases). Null when the path goes through a link that leads nowhere.
 */
async function realEdit($: Host, path: string, worktree: string, roots: readonly string[]): Promise<{ path: string; worktree: string[]; root: string[] } | null> {
  const asIs = { path, worktree: [worktree], root: [...roots] }
  const p = editTarget(path)
  const root = roots[0] ?? ''
  if (!p || !worktree.startsWith('/') || !root.startsWith('/')) return asIs
  const look = diskLook($)
  const [file, wt, top, others] = await Promise.all([realPathOf(worktree, p, look), realPathOf('/', worktree, look), realPathOf('/', root, look), Promise.all(roots.slice(1).map(r => bothNames(look, r)))])
  if (file === null) return null
  if (!file || !wt || !top) return asIs
  // the real names first: blockedEdit reads the path from the first
  return { path: file, worktree: [wt, worktree], root: [top, root, ...others.flat()] }
}

/**
 * T-1198: every folder the guards protect: the board folder first, then each project's repo path from the board's
 * project table (a repo anywhere on disk, T-1196), so a worker, checker or scout can't change a project repo outside
 * the board either. Only absolute paths count, and never `/` itself (that would refuse every path, /tmp too).
 */
export const guardedRoots = (): string[] => {
  const out = [S.root]
  for (const p of Object.values(S.projects ?? {})) if (typeof p === 'string' && isFullPath(p) && p.replace(/\/+$/, '') !== '' && !out.includes(p)) out.push(p)
  return out
}

/**
 * Why worker shell `command` is refused for naming a protected folder of `roots` (the board, every project:
 * guardedRoots) outside its own folder `worktree`, or for a `..` path piece (bashOutsideFolder, all folders by both
 * their names: as written and where links lead). Undefined: allowed.
 */
async function bashOutside($: Host, command: string, worktree: string, roots: readonly string[]): Promise<Refusal | undefined> {
  if (!roots[0]) return undefined
  const look = diskLook($)
  const [wts, tops] = await Promise.all([bothNames(look, worktree), Promise.all(roots.map(r => bothNames(look, r))).then(x => x.flat())])
  const rel = bashOutsideFolder(command, wts, tops, S.home || undefined)
  if (rel === undefined) return undefined
  return { text: bashOutsideText(rel, worktree), guard: 'path', ...(rel === BASH_DOTDOT || rel === BASH_ABOVE ? {} : { what: rel }) }
}

/**
 * The tool.check hook's part, for a call that touches what `touch` says (from the host: a file it writes, or a shell
 * command it runs; null for anything else, which is never refused here): for a running worker, an edit inside the
 * project but outside its own folder (the owner's copy, the board, another worker's folder) is always refused, with no
 * file request (the worker should edit its own copy).
 * On a change task, an edit in its folder outside the task's files is refused (the reason the worker reads) and its path
 * recorded on its try on the board. Undefined: not ours to decide. An investigation
 * has no file list, so its edits are never refused (they are not kept anyway). A worker's shell command whose text names
 * the project outside its own folder, or has a `..` path piece, is refused too (bashOutsideFolder), and so is a git
 * command of the deny list (workerGitWrite), as for a checker; files written through the shell inside its folder are
 * only caught by the merge-time scope check. `cwd` is the folder the worker's shell is in (a shell tool may keep it
 * between calls): a worker's git writes run only there when it is its own folder or /tmp. An agent symcc has no record
 * of that the host (`kindOf`, by default its agent list) says is one of symcc's is refused (unknownAgentCheck, T-555).
 */
export async function checkEdit($: Host, agentId: string | undefined, touch: FileTouch | null, cwd?: string, kindOf: AgentKindOf = () => listedKind($, agentId!)): Promise<string | undefined> {
  if (!agentId || !touch) return undefined
  const who: Who = { role: 'agent' }
  const r = await judgeEdit($, agentId, touch, who, cwd, kindOf)
  // T-660: logged after the decision, in the background (never waited on, a failure ignored)
  if (r) logRefusal($, who, r, touch)
  return r?.text
}

/** checkEdit's decision: the refusal (and which guard), or undefined; `who` is filled in with the caller's role and task. */
async function judgeEdit($: Host, agentId: string, touch: FileTouch, who: Who, cwd: string | undefined, kindOf: AgentKindOf): Promise<Refusal | undefined> {
  if (stopped.has(agentId)) return { text: stoppedTextFor(agentId), guard: 'stopped' }
  // a checker (the checker setting) is kept inside the task's folder it checks, as a worker is; it has no file list
  const chk = checkerRuns.get(agentId)
  if (chk) {
    Object.assign(who, { role: 'checker', task: chk.task })
    return checkerCheck($, touch, chk.worktree)
  }
  // a scout runs in the owner's own folder: it may run tests and read with git, and write throwaway files outside the
  // project (such as /tmp), but never write with git or edit a file inside the project
  const scout = scoutRuns.get(agentId)
  if (scout !== undefined) {
    Object.assign(who, { role: 'scout', scout })
    return scoutCheck($, touch)
  }
  // a worker or checker this copy doesn't hold (another session's copy started it, or this copy lost it in a reload)
  // is found from the board (T-471), as for ask_owner; an unreadable board throws, so the call is refused (guardFailed).
  const mine = workers.get(agentId)
  const on = mine ? undefined : await agentOnBoard($, agentId)
  if (on?.kind === 'ended') {
    who.task = on.task
    // T-1432: remembered for every copy, so the copy that owns this agent counts its answer as stopped, and the host ends it
    const role = await noteEnded($, agentId, on.task)
    void halt($, agentId, 'it was ended on the board')
    return { text: stoppedText(on.task, role), guard: 'stopped' }
  }
  if (on?.kind === 'checker') {
    Object.assign(who, { role: 'checker', task: on.task })
    return checkerCheck($, touch, on.worktree)
  }
  const w = mine ?? (on?.kind === 'worker' ? on.worker : undefined)
  if (!w) return unknownAgentCheck($, agentId, kindOf)
  Object.assign(who, { role: 'worker', task: w.task })
  if ('command' in touch) return (await outsideOwnFolder($, touch, w.worktree)) ?? workerGitWrite($, w, touch.command, cwd)
  const real = await realEdit($, touch.path, w.worktree, guardedRoots())
  // realEdit gives null only for an edit with a path
  if (real === null) return { text: brokenLinkText(editTarget(touch.path)!), guard: 'link' }
  const outside = real.root.length ? editOutsideFolder(real.path, real.worktree, real.root) : undefined
  if (outside !== undefined) return { text: outsideFolderText(outside, w.worktree, S.N.dir), guard: 'path', what: outside }
  // an unreadable board throws on, so the hook's .catch refuses the edit (see guardFailed): never let it through unchecked
  const t = find(await load($), w.task)
  if (!t || workflowOf(t).end !== 'merge') return undefined
  who.try = t.attempts
  // the throwaway .scratch/ is free to edit only where the project keeps no file there in git (T-456)
  const path = blockedEdit(real.path, real.worktree, t.files, S.N.dir, await scratchOn($, w.worktree))
  if (!path) return undefined
  if (!t.live?.refused?.includes(path)) await recordOnTry($, w, t.attempts, cur => (cur.live?.refused?.includes(path) ? null : { refused: [...(cur.live?.refused ?? []), path] })).catch(() => false)
  return { text: blockedEditText(path), guard: 'files', what: path }
}

/**
 * What the host tells of an agent symcc has no record of: 'symcc' when it was started as one of symcc's agents (in
 * Claude Code its agent type is symcc's worker or scout type; in OpenCode its session's metadata names a symcc kind),
 * 'other' for any other agent (the lead's own subagents, e.g. Explore or general-purpose), undefined when the host
 * can't tell (it doesn't list the agent, or the lookup failed).
 */
export type AgentKindOf = () => Promise<'symcc' | 'other' | undefined>

/** Agent `agentId`'s kind from the host's agent list (see AgentKindOf); a list that fails or doesn't name it can't tell. */
export async function listedKind($: Host, agentId: string): Promise<'symcc' | 'other' | undefined> {
  const list = await Promise.resolve().then(() => $.agents.list()).catch(() => undefined)
  const a = list?.find(x => x.id === agentId)
  return a ? (a.kind === 'other' ? 'other' : 'symcc') : undefined
}

/**
 * T-555: an agent that is not the lead and that symcc doesn't know now (no worker, scout or checker of this copy's,
 * and none the board names), the edit or shell command it would run being already known to touch something: when
 * the host says it was started as one of symcc's agents (an old try's worker past the ids the board keeps, or a scout
 * this copy lost track of), it is refused every edit and every shell command (`kindOf`); reads stay allowed, as they
 * touch nothing. It is remembered (boardAgents), so a guard that crashes later still refuses it. Any other agent
 * (the lead's own subagents) is left alone, as is one the host can't tell: undefined.
 */
async function unknownAgentCheck($: Host, agentId: string, kindOf: AgentKindOf): Promise<Refusal | undefined> {
  if ((await kindOf().catch(() => undefined)) !== 'symcc') return undefined
  rememberOnBoard(agentId)
  // T-759: driving the board moved to another session: this run of symcc's is stopped with that plain note (and
  // recorded as stopped, so its end is no finding), not refused as an agent symcc knows nothing of
  if (await movedAway($, agentId)) return { text: movedText(), guard: 'stopped' }
  // T-1432: every copy knows it was stopped (so the copy that owns it counts its answer as stopped) and the host ends it
  rememberHalted(agentId)
  void $.agents.stop(agentId, `Stop now: ${S.N.name} has no record of you. Don't change anything else; answer "stopped" and end.`).catch(() => undefined)
  return { text: unknownAgentText(), guard: 'unknown-agent' }
}

/**
 * T-759: whether agent `agentId` (one of symcc's that this copy has no record of) runs in a session that no longer
 * drives the board, as lead.json says (drivenElsewhere): it is then marked stopped for that (movedAgents), so every
 * later tool call is refused with the same note and its end reports nothing.
 */
export async function movedAway($: Host, agentId: string): Promise<boolean> {
  if (!(await drivenElsewhere($).catch(() => false))) return false
  stopped.add(agentId)
  movedAgents.add(agentId)
  movedRefused().add(agentId)
  return true
}

/** T-759: what a run of symcc's is told once driving the board moved to another session (it was stopped for that). */
export const movedText = (task?: string, role?: string) =>
  `${DRIVING_MOVED[0]!.toUpperCase()}${DRIVING_MOVED.slice(1)}${task ? ` (${role ? `the ${role}` : 'an agent'} of ${task})` : ''}: ${S.N.name} runs scouts and workers only in the session that drives the board, and that is another session now, so this run ends here. Do nothing more; answer "${DRIVING_MOVED}" and end.`

/** What a stopped agent is told: the "driving moved" note when it was stopped for that (movedAgents), else stoppedText. */
export const stoppedTextFor = (agentId: string) => (movedAgents.has(agentId) ? movedText(endedTask.get(agentId), endedRole.get(agentId)) : stoppedText(endedTask.get(agentId), endedRole.get(agentId)))
/** T-1432: the task and role of an agent this copy refused as ended (so a later refusal names them too) */
export const endedTask = new Map<string, string>()
export const endedRole = new Map<string, string>()

/** T-1432: remembers the task and role (worker or checker, from the board's try entries) of an agent refused as ended; returns the role. */
export async function noteEnded($: Host, agentId: string, task: string): Promise<string> {
  const t = find(await load($).catch(() => ({ tasks: [] }) as unknown as Board), task)
  const role = agentsOnTask(t).find(a => a.id === agentId)?.kind ?? 'agent'
  endedTask.set(agentId, task)
  endedRole.set(agentId, role)
  return role
}

/** What an agent of symcc's that symcc has no record of any more is told when it tries to edit a file or run a shell command (see unknownAgentCheck). */
export const unknownAgentText = (task?: string, role?: string) =>
  `Refused: ${S.N.name} has no record of this agent${task ? ` (${role ? `the ${role}` : 'an agent'} of ${task})` : ''} (it is not the lead, nor a worker, scout or checker the board names now), so it may not edit files or run shell commands. Do nothing more; answer "stopped" and end.`

/** What an agent symcc stopped (or whose task no longer runs it) is told when it tries a tool. */
export const stoppedText = (task?: string, role?: string) => `${S.N.name} stopped this agent${task ? ` (${role ? `the ${role}` : 'an agent'} of ${task})` : ''}. Do nothing more; answer "stopped" and end.`

/**
 * Why a checker's call in the task's folder `worktree` is refused: a checker only reads with git (its branch names
 * are shared with the owner's folder, main too, and so is the stash), and it is kept inside that folder as a worker
 * is; it has no file list. Undefined: allowed.
 */
async function checkerCheck($: Host, touch: FileTouch, worktree: string): Promise<Refusal | undefined> {
  const git = 'command' in touch ? gitWrite($, touch.command) : undefined
  if (git) return { text: gitWriteText(git), guard: 'git', what: git }
  return outsideOwnFolder($, touch, worktree)
}

/** Whether path `p0` is folder `d0` or inside it (both full paths, Windows ones read as winPath does); letter case is ignored when `anyCase`. */
const under = (p0: string, d0: string, anyCase = false) => {
  const [p, d] = [winPath(p0), winPath(d0).replace(/\/+$/, '')].map(x => (anyCase ? x.toLowerCase() : x)) as [string, string]
  return p === d || p.startsWith(`${d}/`)
}

/** Whether shell folder `cwd` is inside a protected project folder (guardedRoots) but not inside `worktree`: the project's own checkout, its board or another worker's folder. */
async function inProjectOutside($: Host, cwd: string | undefined, worktree: string): Promise<boolean> {
  if (!cwd) return false
  const look = diskLook($)
  const [cwds, wts, tops] = await Promise.all([bothNames(look, cwd), bothNames(look, worktree), Promise.all(guardedRoots().map(r => bothNames(look, r))).then(x => x.flat())])
  return cwds.some(c => tops.some(r => under(c, r)) && !wts.some(d => under(c, d)))
}

/** What a change worker's git refusal says when the command runs git in a project folder outside its own (or one above it). */
const IN_PROJECT = 'git in the project folder outside its own'

/**
 * The nearest `.git` at or above folder `dir` (T-1478): whether it is a file (a linked worktree's or a submodule's, as
 * the worker's own folder has: a copy of that folder shares the project's branches), where it really is, and (a
 * folder) its git settings' text, '' when they can't be read. Undefined when there is none, or nothing can be looked
 * up. A Windows path is looked up by its drive name too (`/c/x` as `c:/x`).
 */
async function nearestGit($: Host, dir: string): Promise<{ file: boolean; real: string; config: string } | undefined> {
  const parts = dir.split('/').filter(Boolean)
  const drive = /^\/[a-z](?:\/|$)/i.test(dir)
  for (let n = parts.length; n >= 0; n--) {
    const forms = [`/${[...parts.slice(0, n), '.git'].join('/')}`]
    if (drive && n > 0) forms.push(`${parts[0]}:/${[...parts.slice(1, n), '.git'].join('/')}`)
    for (const p of forms) {
      const st = await Promise.resolve().then(() => $.fs.stat(p, { resolve: true })).catch(() => undefined)
      if (!st) continue
      const real = st.realPath ?? p
      const config = st.kind === 'file' ? '' : await Promise.resolve().then(() => $.fs.read(`${real}/config`)).catch(() => '')
      return { file: st.kind === 'file', real, config: typeof config === 'string' ? config : '' }
    }
  }
  return undefined
}

/** Whether text `s` names one of folders `dirs` or a path inside it (clean full paths; Windows paths and letter case read alike). */
const namesFolder = (s: string, dirs: readonly string[]) => {
  const t = winText(joinLines(s)).replace(/["'\\]/g, '').toLowerCase()
  return dirs.some(d0 => {
    const d = d0.toLowerCase()
    // `/repo` names /repo and /repo/x, not /repo2
    for (let i = t.indexOf(d); i >= 0; i = t.indexOf(d, i + 1)) if (!/[\w.@%+,-]/.test(t[i + d.length] ?? '')) return true
    return false
  })
}

/**
 * Which git rules a change worker's shell `command` follows (T-1478), from every folder it runs git in (`at`: gitPlaces,
 * with the shell's folder), each by where its links lead (T-1490; its own folder by both its names): 'worker' (its own
 * folder's deny list) when one is inside its folder `worktree` or under a `.git` file (a copy of its folder), or is a repository whose git settings name a
 * project folder (a clone of its own folder: a push there would make branches the owner's folder shares), or when
 * a git part of the command names one (`git push <its folder> HEAD:x`); 'scratch' (the errand rules) when
 * all are outside every project repo; else the refusal: a folder inside or above a project repo (from above, a
 * relative path reaches it) but not its own, a `.git` that leads into one, or a folder that can't be told.
 */
async function gitRules($: Host, command: string, at: readonly string[] | undefined, worktree: string): Promise<'worker' | 'scratch' | string> {
  if (!at) return 'git in an unknown folder'
  const look = diskLook($)
  // each folder by its names as written and where its links lead, with macOS's /private names too (folderList)
  const [own, tops] = await Promise.all([bothNames(look, worktree).then(folderList), Promise.all(guardedRoots().map(r => bothNames(look, r))).then(x => folderList(x.flat()))])
  const guarded = [...own, ...tops]
  let rules: 'worker' | 'scratch' = 'scratch'
  for (const p of at) {
    const both = await bothNames(look, p)
    // T-1490: judged by where its links lead (as written when that can't be looked up), as realEdit judges an edit: a
    // link in its folder that leads into the owner's copy (`cd x && git commit`, x -> the owner's folder) is that copy
    const real = both[both.length - 1]!
    const names = folderList([real])
    if (names.some(n => own.some(d => under(n, d, true)))) {
      rules = 'worker'
      continue
    }
    if (names.some(n => guarded.some(d => under(n, d, true) || under(d, n, true)))) return IN_PROJECT
    const git = await nearestGit($, real)
    if (git && folderList([git.real]).some(g => guarded.some(d => under(g, d, true)))) return IN_PROJECT
    if (git && (git.file || namesFolder(git.config, guarded))) rules = 'worker'
  }
  // a part of the command (between &&, ||, ;, | and line ends) that runs git and names a project folder: `git push
  // <its folder> HEAD:x` makes a branch there (`cp -R <its folder>/src . && git init` names it in a part without git)
  const parts = joinLines(command).split(/&&|\|\||[;|\n]/).filter(p => /(?<![\w.-])git(?![\w.])/i.test(p))
  return rules === 'scratch' && parts.some(p => namesFolder(p, guarded)) ? 'worker' : rules
}

/**
 * Why worker `w`'s shell `command` is refused for git (T-1062, T-1478): a change worker follows its own folder's deny
 * list there (gitWriteIn 'worker': push, config, stash, a branch or tag, update-ref, `git -C`...; `git update-ref
 * refs/heads/main` from its folder would really move main) and the errand rules outside every project repo (a scratch
 * repository under /tmp), as gitRules decides from the shell's folder `cwd`. An investigation's changes are never kept,
 * so its worker only reads with git; an errand (writesOutside) may use git anywhere, like a subagent, except pushes to
 * the default branch, forced pushes and the project's own folders (T-1312). symcc still checks every commit of the try
 * at merge time. Undefined: allowed.
 */
async function workerGitWrite($: Host, w: Worker, command: string, cwd?: string): Promise<Refusal | undefined> {
  if (!gitWrite($, command)) return undefined
  // an unreadable board throws on, so the hook's .catch refuses the command (see guardFailed)
  const t = find(await load($), w.task)
  // the folders git runs in (undefined: they can't be told), and (T-1490) each where its links lead now, so an allowed
  // command stays bound to the folder it was asked in even when a link is pointed elsewhere later
  const places = gitPlaces(command, cwd)
  const real = places && (await realPlaces($, places))
  // T-1479, T-1490: a command the owner allowed for this task goes through in any try, only as the same text with git in the same folders
  if (gitAllowedFor(t, command, real)) return undefined
  const r = await workerGitRefusal($, w, command, cwd, t, places)
  if (!r?.what || !t) return r
  // a change or errand worker's refusal is a request to the owner (an investigation only reads)
  const flow = workflowOf(t)
  if (!(flow.end === 'merge' || flow.writesOutside) || !isFullPath(w.worktree)) return r
  // a command the guard can't read, whose folders can't be told (`cd "$D" && ...`), or whose text the shell may expand
  // differently later (`git push origin $(cat b)`) can't be allowed: no request
  if (gitUnreadable(r.what) || !real || gitTextExpands(command)) return { ...r, text: gitUnreadableText(r.what) }
  const asked = command.trim()
  // the owner reads the real folders, so a link into their copy shows as their copy
  const own = (await realPlaces($, [w.worktree]))?.[0] ?? w.worktree
  const question = gitRequestQuestion(w.task, asked, r.what, gitPlacesText(real, own))
  await recordOnTry($, w, t.attempts, () => ({ ask: makeAsk('symcc', question, now(), { git: { command: asked, reason: r.what!, places: real } }) })).catch(() => false)
  return { ...r, text: gitAskedText(r.what) }
}

/**
 * T-1490: folders `places` (full paths, from gitPlaces) each where its symbolic links lead now (realPathOf), as written
 * when nothing can be looked up; undefined when one goes through a link that leads nowhere (it can't be told).
 */
async function realPlaces($: Host, places: readonly string[]): Promise<string[] | undefined> {
  const look = diskLook($)
  const real = await Promise.all(places.map(p => realPathOf('/', p, look).catch(() => undefined)))
  return real.some(r => r === null) ? undefined : real.map((r, i) => r ?? places[i]!)
}

/** The refusal of worker `w`'s git command by the deny lists (see workerGitWrite), or undefined; `places`: the folders git runs in (gitPlaces). */
async function workerGitRefusal($: Host, w: Worker, command: string, cwd: string | undefined, t: BoardTask | undefined, places: string[] | undefined): Promise<Refusal | undefined> {
  const flow = t ? workflowOf(t) : undefined
  const reader = !t || (flow!.end !== 'merge' && !flow!.writesOutside) || !isFullPath(w.worktree)
  const refused = (git: string | undefined): Refusal | undefined => (git ? { text: workerGitWriteText(git), guard: 'git', what: git } : undefined)
  if (reader) return refused(gitWrite($, command, 'reader'))
  if (flow?.writesOutside) {
    // T-1312: an errand uses git like a subagent, in any folder; only the default branch, force pushes and the project's own folders are off limits
    // the folders git runs in: the shell's, and each `git -C <dir>` (a relative one is taken from the shell's folder)
    const dirs = [cwd, ...[...command.matchAll(/\s-C[\s=]*["']?([^\s"';&|)]+)/g)].map(m => (isFullPath(m[1]!) ? m[1]! : cwd ? `${cwd}/${m[1]!}` : undefined))]
    const inProject = (await Promise.all(dirs.map(d => inProjectOutside($, d, w.worktree)))).some(Boolean)
    return refused(gitWrite($, command, 'errand') ?? (inProject ? IN_PROJECT : undefined))
  }
  const rules = await gitRules($, command, places, w.worktree)
  // a refused place names what its own folder's deny list refuses first, as that is refused anywhere it could run
  return refused(rules === 'scratch' ? gitWrite($, command, 'scratch') : (gitWrite($, command, 'worker') ?? (rules === 'worker' ? undefined : rules)))
}

/**
 * Why a scout's call that touches what `touch` says is refused: a shell command that writes with git (gitWriteIn), or
 * an edit of a file inside the project (symbolic links followed, see realEdit). Its other shell commands are not
 * checked here (it is only asked in its prompt not to install or change files that way). Undefined: allowed.
 */
async function scoutCheck($: Host, touch: FileTouch): Promise<Refusal | undefined> {
  if ('command' in touch) {
    const git = gitWrite($, touch.command)
    return git ? { text: scoutGitWriteText(git), guard: 'git', what: git } : undefined
  }
  const real = await realEdit($, touch.path, S.root, guardedRoots())
  if (real === null) return { text: brokenLinkText(editTarget(touch.path)!), guard: 'link' }
  const rel = editInProject(real.path, real.root)
  return rel !== undefined ? { text: scoutEditText(rel), guard: 'scout-edit', what: rel } : undefined
}

/**
 * Why a shell command or an edit of a checker in folder `worktree` is refused: it names a path in the project outside
 * that folder (the owner's copy, the board, another worker's folder). Undefined: allowed.
 */
async function outsideOwnFolder($: Host, touch: FileTouch, worktree: string): Promise<Refusal | undefined> {
  if ('command' in touch) return bashOutside($, touch.command, worktree, guardedRoots())
  const real = await realEdit($, touch.path, worktree, guardedRoots())
  if (real === null) return { text: brokenLinkText(editTarget(touch.path)!), guard: 'link' }
  const outside = real.root.length ? editOutsideFolder(real.path, real.worktree, real.root) : undefined
  return outside !== undefined ? { text: outsideFolderText(outside, worktree, S.N.dir), guard: 'path', what: outside } : undefined
}

/** The guard failures already logged (hook and reason), so each is logged once; kept small. */
export const guardLogged = new Set<string>()
const GUARD_LOGGED_MAX = 50


/**
 * A guard hook (tool.check, tool.call) threw or ran out of time on a call of agent `agentId` (`failure`: why, as the
 * hook's .catch reads it on next.error). For symcc's own agents (isOwnAgent, or found on the board by an earlier
 * guard, boardAgents: T-471) the reason to refuse the call with; undefined for the lead and everyone else, whose call
 * goes on as if the hook were not there (a symcc error never blocks the owner's own session). The failure is logged once.
 */
export function guardFailed($: Pick<Host, 'ui'>, hook: string, agentId: string | undefined, failure: { kind?: string; message?: string } | undefined): string | undefined {
  const own = isOwnAgent(agentId) || (!!agentId && boardAgents.has(agentId))
  const reason = hookFailed($, hook, failure, own ? 'the call of its agent was refused' : 'the call went on unchecked')
  return own ? guardFailedText(S.N.name, reason) : undefined
}

/**
 * Hook `hook` threw or ran out of time (`failure`, as its .catch reads it on next.error) and `outcome` was done in
 * its place. Logs that once per hook and reason (a failing log changes nothing) and answers the short reason.
 */
export function hookFailed($: Pick<Host, 'ui'>, hook: string, failure: { kind?: string; message?: string } | undefined, outcome: string): string {
  const reason = guardReason(failure?.kind, failure?.message)
  const key = `${hook}: ${reason}`
  if (!guardLogged.has(key)) {
    if (guardLogged.size >= GUARD_LOGGED_MAX) guardLogged.clear()
    guardLogged.add(key)
    try {
      $.ui.log(`${S.N.name}: the ${hook} hook ${reason}; ${outcome}.`, { to: 'debug' })
    } catch {
      // no log to write to: the decision still stands
    }
  }
  return reason
}
