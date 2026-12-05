import type { SymccTask } from '../../types'
import { recordLeadUsage } from './lead-usage-file'
import { isFinished, makeAsk, settingShown, waitsForFiles, type BoardTask, STATUS_WORD, doneHeading, fromText, fmtRun, fmtTotal, sumRuns, taskCommits, commitText, BUILT_IN_ROLES, ROLE_TOOL_WORDS, PROSE_ROLE_TEXT, DEFAULT_ROLE, find, boardText, shortHome, checkRole, makeOrigin, addTask, badAfter, badAfterText, evidenceText, failedOnClash, patchTask, rejectTask, stoppedEntry, stoppedLine, leadAskedLine, waitsForOwner, withTimeline, type TimelineAdd, timelineLineText, type SettingsInput, type SettingChange, testMinutesRefusal, isMode, readNotify, notifySet, notifyRefusal, applySettings, applyProjectSettings, testSetsRefusal, intoOf, crossBranchNotes, type Board, settingSetText, taskReports, reportPreview, statsReport, statsData, parseStatsRange, parseStatsArgs, archivedCount, localOffset, endedBy, detailsTooLong, inPlan, planBacklog, planAdded, planAddText, parseScoutUsage, parseStatusFilter, BOARD_STATUSES, type TeamInput, SETTING_NAMES, leadSettingsText, findingToBacklog, isScoutFindings, isTestsWithChanges, kindFor, isAnswered, askMoreTask, kindNames, BUILT_IN_KINDS, originOf, stateLabelLower, shownNote, modeOf, when, scoutNameOf, unknownScoutText, notifyOf } from '../board'
import { testsOf, testsLine } from '../core/run-tests'
import { scoutMemoryFile, linkTaskToScoutRun, knownScouts, isKnownScout, loadScoutRunHistory, scheduleScouts } from './scouts'
import { scoutFindingsFor, leadScouts } from './scout-edit'
import { checkerReportOf } from '../core/task-sections'
import { sizeSegs } from '../core/page-header'
import { archivedText, bringBackArchived, findArchived, readArchiveFile } from './archive'
import { workspaceNow, plainTask, changeNeedsProject, noProjectText, repoOf, taskGitReady, setupGit, homeBranch, projectNames, projectGone, projectRefusal } from './git'
import { addProject, changeProjectPath, removeProject } from './projects'
import { loadRoles, leadRoles } from './roles'
import { workflowOf, workflowOfKind, WORKFLOW_NAMES, WORKFLOWS } from '../core/workflows'
import { leadKinds } from './kinds'
import { S, agentsBusy, heard, workers, starting, hasWorker, stopped } from './state'
import { type Host } from '../host'
import { load, change, now, path } from './store'
import { statsHtml, openCommands } from '../core/stats-html'
import { boardHtml } from '../core/board-html'
import { doctor } from './doctor'
import { noteForLead, brief, tellLead } from './tell'
import { playable, playSample, playBoardSound } from './voice'
import { pump, startNow, checkingNow, CHECKING_TEXT, mergingNow, MERGING_TEXT } from './workers'
import { stopAsked } from './limits'
import { fullAnswer } from './finish'
import { approve, mergeWaiting } from './approve'
import { stopWorker, setBoardMode, setSymcc } from './board-mode'
import { haltChecker } from './checker'
import { isProjectName, type TestSet } from '../board'
import { questionTool } from './questions'
import { markMerged } from './merged'
import { publish, enableHere, statusView } from './lead'
import { orgMemTool, orgMemNow } from './org-mem'
import { tasksListText } from '../core/task-list'
import { clean, joinWords, quoted } from '../core/text'
import { MODES, NOTIFY_CHOICES, SCOUT_FINDINGS_CHOICES, TESTS_WITH_CHANGES_CHOICES } from '../core/board-file'
import { folderName } from '../core/banner'
import { liveStatusText } from '../core/live-text'
import { chatTasksText, chatStatusText, chatTaskText } from '../core/chat-text'
import { ORG_MEM_MAX_LINES, TOPIC_MAX_CHARS } from '../core/org-mem'
import { canRunNow, runNowLine, runNowPlanText, runNowQuestion, runNowRefusal, runNowShares, runNowWaits } from '../core/run-now'
import { type In, str, list, taskOrThrow } from './tool-args'
import { leadLine, priorityIn, kindIn, projectIn, changeTool, dropTool } from './change-tool'
import { REVIEW_ADD_REMINDER } from './manual'

/** T-717: how the lead keeps org-mem's topics tidy (in the orgmem tool's description and the lead's guide). */
export const TOPIC_RULES = 'reuse an existing topic when it fits (a new one only when nothing fits); keep about 6-10 topics; split a topic past ~15 notes, and merge one with only 1-2 notes into a close one; a topic disappears when its last note goes.'

// ---------------- the lead's tools ----------------

/** T-1024: an add with the title and details of a task added within this long answers that task instead of adding another. */
const sameJson =(x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y)
const ADD_AGAIN_MS = 5 * 60_000

/** The latest saved report of task `t` (see taskReports): its file and text; text null when the file can't be read. Null when there is none. */
export async function latestReport($: Host, t: SymccTask): Promise<ReportRead | null> {
  const r = taskReports(t).at(-1)
  if (!r) return null
  const read = (file: string) => $.fs.read(path(file)).then(x => String(x), () => null)
  // T-1079: the checker's saved report of that try comes with it (its own section in taskText)
  const c = checkerReportOf(t, r.try)
  return { ...r, text: await read(r.file), ...(c ? { checker: { file: c.file, agent: c.agent, text: await read(c.file) } } : {}) }
}

/** A saved report read from its file (text null when it can't be read), with the try's checker report when it had one (T-1079). */
export type ReportRead = { file: string; try: number; text: string | null; checker?: { file: string; agent: string; text: string | null } }

/** Task `t` as text for /<name>-task; `report` is its latest saved report (latestReport), shown last. */
/** Chat shape of an archived task: the read-only line, then the page. Shared by /symcc-task and the board tool. */
export function chatArchivedTaskText(t: SymccTask, page?: number): string {
  return `${t.id} is archived (read-only).\n${chatTaskText(t, undefined, Date.now(), page)}`
}

export function taskText(t: SymccTask, running: boolean, all: SymccTask[] = [], report?: ReportRead | null, archivedDone: string[] = []): string {
  const word = STATUS_WORD
  const L = [`${t.id}  [${word[t.status]}]  ${t.title}`, `added ${when(t.created_at)} · changed ${when(t.updated_at)} · tries ${t.attempts}`]
  // T-1080: how big its change is, right under the title
  const size = sizeSegs(t as BoardTask)
  if (size) L.push(size.map(x => x.text).join(''))
  L.push(fromText(t, 120))
  // T-1080: what the whole task has done so far (its worker's latest "Done:" line)
  if ((t as BoardTask).done) L.push(`${doneHeading(t.status)}: ${(t as BoardTask).done}`)
  if (t.origin?.why) L.push(`why: ${t.origin.why}`)
  if (t.origin?.evidence) L.push(`seen by ${S.N.name}: ${t.origin.evidence}`)
  if (shownNote(t)) L.push(`${stateLabelLower()}: ${shownNote(t)}`)
  if (t.status === 'waiting' && t.ask?.text) L.push('', `ASKS: ${t.ask.text}`)
  if (t.status === 'waiting' && t.ask?.options?.length) L.push(`OPTIONS: ${t.ask.options.join(' | ')}`)
  L.push('', 'What to do:', ...(t.details.trim() ? t.details.split('\n').map(l => (l.trim() ? `  ${l}` : '')) : ['  (no details)']))
  L.push('', 'May change:', ...(t.files.length ? t.files.map(f => `  ${f}`) : ['  anywhere in the project']))
  L.push('', `merges into: ${intoOf(t)}`)
  if ((t as BoardTask).project) L.push(`project: ${(t as BoardTask).project}`)
  if (t.after.length) {
    L.push('', 'Waits for:')
    for (const id of t.after) {
      const dep = all.find(x => x.id === id)
      L.push(`  ${id} ${dep ? `[${word[dep.status]}] ${dep.title}` : archivedDone.includes(id) ? `[${word.done}] (archived)` : '[missing]'}`)
    }
    for (const n of crossBranchNotes(t, all)) L.push(`  note: ${n}`)
  }
  if (t.timeline.length) L.push('', `Timeline (${t.timeline.length}, newest first):`, ...[...t.timeline].reverse().map(h => `  • ${timelineLineText(h)}`))
  if (t.runs?.length) L.push('', 'Time and cost:', ...t.runs.flatMap((r, i) => [`  ${fmtRun(r, i, Date.now())}`, ...(testsOf(r) ? [`    ${testsLine(testsOf(r)!)}`] : [])]), `  total: ${fmtTotal(sumRuns(t.runs, Date.now()))}`)
  const commits = taskCommits(t)
  if (commits.length) L.push('', 'Commits (newest first):', ...commits.map(c => `  ${commitText(c)}`))
  if (t.branch) L.push('', `branch: ${t.branch}`)
  if (t.research_notes?.length) L.push('', ...t.research_notes.map(f => `Research: ${f}`))
  if (report === null && t.attempts > 0) L.push('', 'Report: no saved report')
  if (report) L.push('', `Report (try ${report.try}, ${report.file}):`, ...(report.text === null ? ['  (could not read the file)'] : reportPreview(report.text, report.file).map(l => (l ? `  ${l}` : ''))))
  if (report?.checker) L.push('', `Checker (try ${report.try}${report.checker.agent ? ` · ${report.checker.agent}` : ''}, ${report.checker.file}):`, ...(report.checker.text === null ? ['  (could not read the file)'] : reportPreview(report.checker.text, report.checker.file).map(l => (l ? `  ${l}` : ''))))
  const older = taskReports(t).filter(r => r.try !== report?.try)
  if (report && older.length) L.push('', 'Older tries\' reports:', ...older.map(r => `  try ${r.try}: ${r.file}`))
  if (running) L.push('', 'A worker is on it now: open it from the agents list to watch.')
  return L.join('\n')
}

/** The kind parameter of add and change. */
const KIND_PARAM = () => ({ type: 'string', description: `The task type: ${[...new Set([...BUILT_IN_KINDS.filter(n => !S.kinds.some(k => k.name === n && k.off)), ...kindNames(S.kinds)])].join(', ')}, or the owner's own (see your instructions for what each is for); change when unsure. Every task type but investigation and errand runs like change (the default, a general coding task): the worker changes project files, which are committed, tested and merged. investigation: the worker finds an answer and hands it back; nothing is committed, tested or merged, and it always waits for the owner to read it (even in mode auto). errand: work outside the project or with nothing to merge (make or tidy files elsewhere such as ~/Desktop, gather, write, run something); name an outside folder in its files (an absolute path) so the worker may write there; the task ends done on its own after the worker hands back, and nothing is merged. A researcher task is an investigation unless you give kind; use change (or docs) for a researcher when the owner wants a lasting document that later tasks will read.` })

export const TOOLS = () => [
  {
    name: 'board',
    description: `Show the ${S.N.name} task board. With nothing: the open tasks and the backlog in full, done and dropped ones only as counts. With status and/or search: only the tasks that match (search takes filter words like last:5, top:3, since:2d, type:bug, waits-on:T-3, blocks:T-3, stuck); limit / sort keep the newest or next-to-run ones. With task: that one task in full (also an archived one), with its latest worker report and the files of older tries' reports. With view "tasks" or "status": exactly the text of /${S.N.name}-tasks or /${S.N.name}-status (in chat mode the short chat shape), to post to a chat.`,
    inputSchema: { type: 'object', properties: { view: { type: 'string', enum: ['tasks', 'status', 'html'], description: 'tasks: the open tasks list (as /symcc-tasks); status: the Live status (as /symcc-status). Chat shape in chat mode. html: writes the board as one page file and answers its path, to send as a file.' }, page: { type: 'number', description: 'Chat mode only: 2, 3, ... = the next part of a cut chat text (with view, or with task). Use it when the owner says "more".' }, task: { type: 'string', description: 'A task id, e.g. T-12, to see in full with its latest report. In chat mode: the short chat text of /symcc-task T-12 instead (page 1; page 2, 3, ... for the next parts).' }, status: { type: 'array', items: { type: 'string', enum: [...BOARD_STATUSES, 'open'] }, description: 'Only tasks with one of these statuses; "open" = everything not done, dropped or backlog. E.g. ["done"] to see the done tasks.' }, search: { type: 'string', description: 'Words; only tasks matching every word (id, title, details, role, status, origin), the same way as the board panel\'s search. Filter words too: last:N (the N changed most recently, newest first), top:N (the next N to run), since:30m / 2h / 2d / 2026-11-18 (changed since), status:done (or open), type:bug, role:tester, waits-on:T-3 (tasks waiting on T-3, directly or through a chain), blocks:T-3 (the not-done tasks T-3 still waits for), stuck (todo tasks that can\'t start: something they wait for is failed, paused, waiting, dropped or missing). E.g. "last:5 status:done" or "waits-on:T-3 status:todo".' }, limit: { type: 'number', description: 'Show at most this many (the same as last:N, or top:N with sort "order").' }, sort: { type: 'string', enum: ['newest', 'order'], description: 'newest: most recently changed first (as last:); order: what runs next first (as top:).' } } },
  },
  {
    name: 'add',
    description: `Add a task to the ${S.N.name} board. A worker starts on it when it is ready.`,
    inputSchema: { type: 'object', required: ['title', 'details', 'why', 'origin_by'], properties: { title: { type: 'string' }, details: { type: 'string', description: 'What to build and how we know it works.' }, files: { type: 'array', items: { type: 'string' }, description: 'Files/folders the worker may change, e.g. ["src/search.js", "test/"]. Empty = anywhere.' }, after: { type: 'array', items: { type: 'string' }, description: 'Task ids that must be done first; each must already be on the board.' }, priority: { type: 'integer', minimum: -20, maximum: 19, description: 'Like Unix nice: lower runs first. Every task starts at 0; give urgent work -1, -2…, later work 1, 2… A whole number from -20 to 19.' }, project: { type: 'string', description: 'The project (a name in the board\'s project table: a repo anywhere on disk) the task belongs to; only on a board with projects. Empty on a change clears it.' }, needs_review: { type: 'boolean', description: 'Wait for the owner to approve before merging, even when the board merges on its own (mode auto).' }, backlog: { type: 'boolean', description: 'Put it straight into the backlog: an idea or not-yet-clear work that never starts until moved to todo.' }, role: { type: 'string', description: 'The worker role that fits the task (see your instructions for the list): researcher for "find out whether / how ..." tasks whose result is a note, not code; general when unsure.' }, kind: KIND_PARAM(), why: { type: 'string', description: 'Required. One line: why this task exists.' }, origin_by: { type: 'string', enum: ['owner', 'scout', 'worker', 'lead'], description: "Who it came from: the owner's request, a scout's report, a worker's report, or your own idea (lead)." }, request: { type: 'string', description: "For an owner request: the owner's words, quoted exactly. When they are a short reply (\"yes\"), write: “<owner's earlier ask, trimmed>” → lead: “<your question, short>” → “<reply>”." }, scout: { type: 'string', description: `For a scout finding: the scout's name as on the board (e.g. "bugs", not its agent name "${S.N.name}-scout-bugs").` }, from_task: { type: 'string', description: 'For a split or follow-up, or a worker report: the task id it comes from, e.g. T-12.' }, how: { type: 'string', enum: ['split', 'follow-up'], description: 'With from_task: "split" (part of a bigger task) or "follow-up" (more work after it).' } } },
  },
  {
    name: 'change',
    description: 'Rewrite a task. details replaces the whole text; add_details adds a note to the end and keeps the rest (not both at once). A running task restarts on the new version, except when only priority, after or needs_review change (saved, its worker keeps running) or only add_details (the note is sent to its running worker as a message, no restart); a waiting, failed or in-review one goes back to work; a paused one stays paused with the change saved (only resume or retry starts it again); a backlog one stays in the backlog. Changing only needs_review (wait for the owner before merging) just sets that flag. backlog: true stashes the task in the backlog (a running one is stopped first); backlog: false moves it from the backlog to todo.',
    inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string', enum: ['work', 'check', 'tests', 'review'], description: "Move the task, with its branch as it is, to this stage of its run (only on its own, nothing else changes): work = a new worker try; check = a fresh checker now, then the merge line; tests = the merge line now, no checker (merges if its tests pass); review = ready for the owner (approve then runs the tests). A running worker or checker is stopped first. Works from todo, doing, failed, waiting and review; uses no automatic retry." }, details: { type: 'string', description: 'The new details: replaces the whole text. To add a line, use add_details instead.' }, add_details: { type: 'string', description: 'A note added to the end of the details as a new paragraph ("Note (lead, <date>): ..."), keeping the old text; it is written in the task\'s timeline too. Not together with details.' }, files: { type: 'array', items: { type: 'string' } }, after: { type: 'array', items: { type: 'string' }, description: 'Task ids that must be done first; each must already be on the board.' }, priority: { type: 'integer', minimum: -20, maximum: 19, description: 'Lower runs first; 0 is normal (urgent: -1, -2…; later: 1, 2…). A whole number from -20 to 19.' }, project: { type: 'string', description: 'The project (a name in the board\'s project table: a repo anywhere on disk) the task belongs to; only on a board with projects. Empty on a change clears it.' }, needs_review: { type: 'boolean' }, backlog: { type: 'boolean', description: 'true: stash in the backlog (never starts); false: move from the backlog to todo.' }, role: { type: 'string', description: `The worker role for the task (${BUILT_IN_ROLES.join(', ')} or a project role): researcher for "find out whether / how ..." tasks whose result is a note, not code; general when unsure.` }, kind: KIND_PARAM(), answer: { type: 'string', description: "The owner's answer to a waiting task's question, in their words: it is added to the details and the task's timeline." }, merge_into: { type: 'string', description: 'Move the task to another existing local branch: it merges into that one (a task merges into the branch the owner was on when it was made).' } } },
  },
  { name: 'approve', description: 'Approve a task that is ready for review: its work is merged into its branch (the one the owner was on when it was made) by the same checked merge as always (brought up to date, scope checked, tests run again if it had to merge). Only for a task in "review". For an answered investigation it is Done: the task ends done, nothing is merged, its folder is removed, and its branch too unless it has commits from earlier tries, which are kept (the reply says so); with keep_note: true (Keep as a note) a new small docs task is added too that writes docs/research/<topic>.md from the saved answer and merges as usual.', inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' }, keep_note: { type: 'boolean', description: 'Only for an answered investigation: also add a docs task that keeps its answer as docs/research/<topic>.md.' } } } },
  { name: 'reject', description: 'Reject a task that is ready for review: nothing is merged, it goes back to "todo" with the reason in its timeline, and a fresh worker picks it up. Only for a task in "review". For an answered investigation it is Ask more: the reason is the follow-up question; it goes back to "todo" and the fresh try gets the question and the earlier answer in its details.', inputSchema: { type: 'object', required: ['task', 'reason'], properties: { task: { type: 'string' }, reason: { type: 'string', description: 'What is wrong and what to change, for the next worker (for an answered investigation: the follow-up question).' } } } },
  { name: 'retry', description: 'Put a task (back) to "todo" so a worker picks it up again, e.g. after it failed, or to bring back a dropped task on purpose. For a task whose finished work only waits for the owner\'s files on its branch ("waiting for your files on ..."), it only tries the merge again, with no worker. Not for a done task.', inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' } } } },
  { name: 'ask', description: 'Make a task wait for the owner with a question. Not for a done or dropped task (retry it first).', inputSchema: { type: 'object', required: ['task', 'question'], properties: { task: { type: 'string' }, question: { type: 'string' } } } },
  {
    name: 'question',
    description: `Put a question for the owner that is not about one task (a settings choice, "add a scout?", "raise the version?") on the board, so it can't scroll away in the chat. action "add": text (the question, plain and short) and options (2 to 6 short choices; the owner can always type their own answer too); it gets an id like Q-3, shows in the board panel under "Questions for you", in the band ("1 question for you"), and the owner hears "needs you" once. "list" (the default): the open questions and the last closed ones. "answer": id and answer: the owner answered in the chat; closes it with their words (says so when it was already answered on the board). "notice": text only (no options): an important message the owner must know ("the guard now auto-allows reads in project repos", "tests on main are broken"). It is a question with one button, Got it, and shows in the same places ("1 notice for you"). Use it only for things the owner must know, never for routine news, and rarely. Show it in the chat too, plainly, and say it waits on the board until they mark it read. It stays open until they press Got it (you get a board update "The owner read notice Q-7 (…)") or say in the chat they read it (then close it with action "answer" and answer "read"); it never closes on its own. "drop": id: takes a question back that no longer matters. When the owner answers on the board you get a board update at once: "The owner answered your question Q-3 (…): <answer>. … Act on it.", and the question is already closed. For a question about one task use ${S.N.name} ask instead.`,
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'notice', 'list', 'answer', 'drop'], description: 'What to do; list when left out.' }, text: { type: 'string', description: 'For add: the question, plain and short. For notice: the message, in plain words.' }, options: { type: 'array', items: { type: 'string' }, description: 'For add: 2 to 6 short choices (buttons on the board).' }, id: { type: 'string', description: 'For answer / drop: the question, e.g. Q-3.' }, answer: { type: 'string', description: "For answer: the owner's answer from the chat, their words or the option they picked." } } },
  },
  { name: 'drop', description: 'Stop and drop a task.', inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' }, reason: { type: 'string' } } } },
  { name: 'merged', description: `Mark a task done whose work is already merged outside the board (by hand), e.g. after its only failure was the merge tests timing out. ${S.N.name} checks it with git first: every commit on the task's branch must be in the branch it merges into (merged, fast-forwarded, or rebased as equal changes); if not, it is refused with the reason ("T-5's branch has 2 commits that aren't in main yet"). Works for a task that is to do, running (its worker is stopped first), failed, waiting, paused, in review or dropped. The task becomes done with the timeline line "merged outside the board (<commit>); marked done by the lead", its commits are recorded, its folder and branch are cleaned up like after a merge, and tasks waiting on it can start. Nothing is merged and no test runs. Only on the owner's word or a rule the owner set.`, inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' } } } },
  { name: 'pause', description: `Pause one task: its worker (if running) is stopped and no new worker starts on it until ${S.N.name} resume.`, inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' }, reason: { type: 'string' } } } },
  { name: 'resume', description: 'Continue a paused task: it goes back to "todo" and a fresh worker picks it up.', inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' } } } },
  { name: 'run', description: `Run a task now, only on the owner's word ("run T-5 now"): a worker starts on it at once instead of waiting for its turn. Only for a task that is to do; any other task is refused with a short reason (retry it or move it to todo first). It starts even when every agent slot (max_parallel) is busy (one over the limit; nothing else starts until the count is back under) and on a paused board (only this task starts; the rest stays paused). When it waits on tasks that aren't done (after), nothing starts and the reply asks "T-5 waits on T-3 (running). Start anyway?": ask the owner, and only on their yes call it again with anyway: true (it then starts without waiting; its after list is kept). Its timeline says "started now by the owner", and the health check doesn't count it as pushing others back. Everything after the start is as always (checker, tests, merge; in mode review it still waits for review).`, inputSchema: { type: 'object', required: ['task'], properties: { task: { type: 'string' }, anyway: { type: 'boolean', description: 'true: the owner said "Start anyway": start it without waiting for the unfinished tasks of its after list.' } } } },
  {
    name: 'scouts',
    description: `List, add, edit, remove or run the ${S.N.name} scouts (files in ${S.N.dir}/scouts/). action "list" (the default): every scout with how often it runs (e.g. "every 2 days", "on demand"), paused or not, running or not, its next and last run and the first lines of its last report; with name, that one scout in full (its prompt, whole last report and its last few runs: when, outcome, findings, tasks made from it and its report file). "add" / "edit": writes ${S.N.dir}/scouts/<name>.md (name: lowercase letters, digits and dashes; every_minutes: 0 = only on demand; optional cron: 5 fields in local time, e.g. "0 9 * * 1-5" = weekdays at 9:00, alone or with every_minutes as the gap since the last run, "" removes it; optional model; optional findings: auto = you decide where its tasks go, backlog = every task from its findings goes to the backlog, default (or left out) = follow the board's scout_findings setting; prompt = what it looks for); edit keeps what you leave out. "remove" deletes the scout's file (confirm with the owner first). "run": runs it now, like the owner's "run now" (a paused scout runs too, once, and stays paused; refused with the reason when it is already running, or git isn't set up). The board shows every change at once. Pause and resume are for the owner only.`,
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'edit', 'remove', 'run'], description: 'What to do; list when left out.' }, name: { type: 'string', description: 'The scout, e.g. docs-check (lowercase letters, digits and dashes).' }, every_minutes: { type: 'number', description: 'For add / edit: how often it runs, in minutes (60 = every hour, 2880 = every 2 days); 0 = only on demand.' }, cron: { type: 'string', description: 'For add / edit: optional cron, 5 fields in the machine\'s local time (minute hour day-of-month month day-of-week), e.g. "0 9 * * 1-5" = weekdays at 9:00. Alone: it runs at those times. With every_minutes: it runs at those times only when at least that many minutes have passed since its last run. An empty text removes it; left out keeps it.' }, model: { type: 'string', description: 'For add / edit: optional model, e.g. sonnet; an empty text removes it.' }, projects: { type: 'string', description: 'For add / edit, on a board with projects: the project names the scout looks at, e.g. "api, web" (front matter projects:); left out keeps them, "none" or empty means every project.' }, findings: { type: 'string', enum: ['auto', 'backlog', 'default'], description: "For add / edit: where the tasks from this scout's findings go: auto (you decide), backlog (always the backlog), or default (follow the board's scout_findings setting)." }, prompt: { type: 'string', description: 'For add / edit: what the scout looks for, in plain words.' } } },
  },
  {
    name: 'roles',
    description: `List, add, edit, reset, remove, turn off or turn on the worker roles (built-in ones in the plugin's roles/ folder, the owner's own in ${S.N.dir}/roles/<name>.md). action "list" (the default): every role with its description and where it comes from (built-in, replaced = the owner's file over a built-in, added = the owner's own, off); with name, that role in full (front matter and checklist, and the {{placeholders}} the checklist may use: {{task_id}}, {{title}}, {{files}}, {{test_command}}, {{folder}}, {{branch}}, {{kind}}, filled in for each task; the checklist fills the {{role}} slot of the built-in worker prompt). "add": writes ${S.N.dir}/roles/<name>.md (name: letters, digits, - and _; description needed; optional model, skills, tools (only ${ROLE_TOOL_WORDS.join(', ')}: web searches and reads the web), code (false: a prose-only role) and checklist); refused when the name exists (use edit). "edit": changes what you give and keeps the rest; a built-in role is first copied to ${S.N.dir}/roles/<name>.md. "reset": removes the owner's file for a built-in name, so the built-in comes back. "remove": deletes an added role's file (confirm with the owner first). "off": the role is never picked and not offered on the task page (${DEFAULT_ROLE} can't be turned off; checker can't be turned on or off, the checker setting runs it; tasks that already have it keep it); "on" turns it back on. A change counts from the next worker on. Only change roles when the owner asks.`,
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'edit', 'reset', 'remove', 'off', 'on'], description: 'What to do; list when left out.' }, name: { type: 'string', description: 'The role, e.g. tester (letters, digits, - and _).' }, description: { type: 'string', description: 'For add / edit: what the role is for, in a few words (the lead reads it to choose).' }, model: { type: 'string', description: 'For add / edit: optional model, e.g. sonnet; an empty text removes it.' }, skills: { type: 'array', items: { type: 'string' }, description: 'For add / edit: optional skills the worker should use.' }, tools: { type: 'array', items: { type: 'string' }, description: `For add / edit: optional extra tools (only ${ROLE_TOOL_WORDS.join(', ')}: web searches and reads the web); an empty list removes them.` }, code: { type: 'boolean', description: `For add / edit: false makes a prose-only role (code: false in its file): ${PROSE_ROLE_TEXT}, and its workers check facts and links instead of running tests; true makes it a normal role again; left out keeps it as it is.` }, checklist: { type: 'string', description: 'For add / edit: the checklist the worker follows (the file\'s body).' } } },
  },
  {
    name: 'kinds',
    description: `List, add, edit, reset, remove, turn off or turn on the task types (built-in ones in the plugin's kinds/ folder, the owner's own in ${S.N.dir}/kinds/<name>.md). action "list" (the default): every task type with its description and where it comes from (built-in, replaced = the owner's file over a built-in, added = the owner's own, off); with name, that task type in full (front matter and body). "add": writes ${S.N.dir}/kinds/<name>.md (name: letters, digits, - and _; description needed; optional body); refused when the name exists (use edit). "edit": changes what you give and keeps the rest; a built-in task type is first copied to ${S.N.dir}/kinds/<name>.md. "reset": removes the owner's file for a built-in name, so the built-in comes back. "remove": deletes an added task type's file (confirm with the owner first). "off": the task type is never picked for a new task and add refuses it (change and investigation can't be turned off; tasks that already have it keep it); "on" turns it back on. Only change task types when the owner asks.`,
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'edit', 'reset', 'remove', 'off', 'on'], description: 'What to do; list when left out.' }, name: { type: 'string', description: 'The task type name, e.g. chore (letters, digits, - and _).' }, description: { type: 'string', description: 'For add / edit: what this task type is, in a few words (the lead reads it to choose).' }, body: { type: 'string', description: 'For add / edit: free text about the task type (the file\'s body).' }, workflow: { type: 'string', enum: [...WORKFLOW_NAMES], description: `For add / edit: how tasks of this type run: ${WORKFLOW_NAMES.map(w => `${w} (${WORKFLOWS[w].summary})`).join('; ')}. add: code when left out; edit: kept when left out. Tasks that already have the type keep how they run.` } } },
  },
  {
    name: 'orgmem',
    description: `Read or change organizational memory (org-mem, ${S.N.dir}/org-mem.md): short notes every new worker, checker and scout gets in its prompt, one line each ("- 2026-11-21 [tests] the note"), at most ${ORG_MEM_MAX_LINES}. Each note has one topic label; only you set topics (old lines without one read as "unsorted"). Only you change it (agents only suggest notes; see "Suggested for org-mem" in board updates). action "list" (the default): every note with its number and topic, oldest first, then the topics with their counts. "add": notes (one or more {text, topic}; text a short plain sentence, no task ids) go at the end with today's date; one that repeats a note there, even in other words, is refused (use replace to improve that note), one without a good topic is refused, and an add that would go past ${ORG_MEM_MAX_LINES} lines adds nothing (remove or replace first). "remove": takes out the note which names (its number from list, or its text). "replace": puts by in the place of the note which names (refused if by repeats another note); it keeps the note's topic unless topic is given. "topic": sets topic on several notes at once: the ones which names (numbers, e.g. "3,7,12") and every note of topic from (to rename a topic or merge it into another). ${TOPIC_RULES}`,
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'remove', 'replace', 'topic'], description: 'What to do; list when left out.' }, notes: { type: 'array', items: { type: 'object', properties: { text: { type: 'string', description: 'The note: one short plain sentence.' }, topic: { type: 'string', description: 'Its topic, e.g. "tests".' } }, required: ['text', 'topic'] }, description: 'For add: the new notes, each with its topic.' }, which: { type: 'string', description: 'For remove / replace: the note, by its number from list (e.g. "3") or its text. For topic: the notes\' numbers, e.g. "3,7,12".' }, by: { type: 'string', description: 'For replace: the new note.' }, topic: { type: 'string', description: `For topic: the topic to set. For replace: a new topic (the old one is kept when left out). A topic: lower case letters, digits, spaces, "·" and "-", at most ${TOPIC_MAX_CHARS} characters.` }, from: { type: 'string', description: 'For topic: also relabel every note that has this topic (rename or merge a topic).' } } },
  },
  { name: 'stats', description: `Read-only: time and token stats of the ${S.N.name} board (incl. archived tasks): the whole team's tokens (lead, workers, scouts) and per merged task, totals, averages and medians per task and per try, time per stage (waiting to start, waiting on other tasks, work, prep, check, merge queue, tests, merge, waiting for the owner), outcomes, by role, origin and day, and per scout how many of its tasks no run of it lists. Use it when the owner asks e.g. "how much did we spend this week?" (range "7d"). A day range counts every whole try of each task changed in it; inside: true counts only the work inside the days (tries and stages cut to them). Gives the full text with every detail; short: true gives the owner's shorter summary.`, inputSchema: { type: 'object', properties: { range: { type: 'string', description: 'Optional: "7d" (the last 7 days) or "T-100..T-130" (an id range); empty = all tasks.' }, inside: { type: 'boolean', description: 'Optional, with a day range: true counts only the work inside the window (tries and stages cut to it), not every whole try of a task changed in it.' }, short: { type: 'boolean', description: 'Optional: true for the shorter summary the owner sees with /stats (the same figures, fewer explanations).' } } } },
  {
    name: 'setup_git',
    description: `Set up git in a project folder that has no git repo or no commits yet (${S.N.name} needs one: each worker gets its own git worktree). Only run it after the owner said yes. It runs git init on branch main (if there is no repo), writes or adds to .gitignore (${S.N.dir}/, node_modules/, .env, .env.* but not templates like .env.example (!.env*.example etc.), .DS_Store, dist/, build/, __pycache__/, .venv/), and makes a first commit of the current files, leaving out (and ignoring) files that look like secrets or are over 50 MB. Open tasks then merge into that branch. Never pushes, adds no remote.`,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'settings',
    description: 'Read or change how the team works. Called with no params it lists every setting with its current value and default, one per line, under the same category headings as the Settings view (Work, Checks before merging, Workers, Scouts, Board and alerts; notify also lists the choices this machine can play). Give one or more of these to change them (there is no branch setting: each task merges into the branch you were on when it was made): test_sets (a list of sets {name, when, commands}: commands has the shell commands that must pass before merging, up to 5; when is a list of file patterns, the same as the files of a task: a folder like "site/", a file like "README.md", or a glob like "src/**/*.ts"; a set runs before merging when the task changed at least one matching file, a set with no when always runs; sets run in their order and a command in two sets runs once; default none; [] clears them), test_minutes (how many minutes each test command may run before merging, a whole number 1-120, default 10; a test command past it fails like a failing test: a new worker try starts with the output, using one of the auto_retries; anything else is refused), max_parallel (agents at once, workers and checkers, 1-8), max_minutes (a worker running longer makes symcc ask the owner for more time: +N min or Stop it), auto_retries (new tries a task gets on its own after failing tests, 0-10, default 2), archive_days (done and dropped tasks older than this many days move to archive.json, 0 = never), open_on_start (open the board panel by itself when a session starts, default true), notify ("voice", "sound 1", "sound 2", "sound 3", "sound 4", "sound 5", "sound 6", "sound 7" or "off": what plays when a task is merged or a question from a worker waits for the owner: "voice" says "symcc: T-3 done" / "symcc: T-5 needs you" out loud (the project name first), "sound N" a short chime from sound set N, each set with its own "done" and "needs you" chime so the owner can tell which project chimed (on macOS 1: Glass / Ping, 2: Hero / Pop, 3: Submarine / Funk, 4: Bottle / Tink, 5: Purr / Sosumi, 6: Blow / Morse, 7: Frog / Basso); only the session driving the board plays; default sound 2 where this machine can play sounds, else voice where it can only speak, else off; a choice this machine cannot play is refused with the reason; there is no sound_set setting), scout_findings ("auto", the default: you decide, and a scout finding you add goes to todo and runs; "backlog": every task added with origin_by scout goes to the backlog, whatever you ask, and starts only when the owner moves it to todo), tests_with_changes ("ask", the default: a change task whose commit edits code but no test file still merges and you are told "T-3 changed code but no test"; "review": such a task waits for the owner to review it instead of merging; "off": not checked; docs-only changes are never flagged), checker ("off", the default, or "on": after the prep step and before a change task joins the merge queue (its tests run once in the queue, after the checker), a fresh checker agent tries to break it; OK goes on as usual, a list of problems sends the task back to its worker with the report, using one of its auto_retries (no test run for that try); after 2 send-backs the task waits for the owner with Merge as is / Keep fixing / Drop instead of a new try; investigations and docs-only changes skip it), mode ("paused": stop every running worker and scout now and start nothing new, tasks in review can still be approved or rejected; "review": work runs and every finished task that passes waits for the owner to approve or reject it; "auto", the default: work runs and finished work that passes merges on its own; going from paused to review or auto starts work again, and going from review to auto does not merge tasks already in review).',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'A project name: with test_sets, sets that project\'s own test sets (a task of that project merges with them instead of the board\'s); with path, adds the project (a repo\'s top folder anywhere on disk; test_sets may come in the same call) or moves it; with remove, takes it out. Add, move and remove only after the owner said yes.' }, path: { type: 'string', description: 'The full path of the repo (~ allowed). Without project, adds it named after its folder (a taken name is refused with a <parent>-<name> suggestion; an already added path answers with its name). With project: a new name adds the project; an existing one moves it (only while none of its open tasks has a copy or branch).' }, remove: { type: 'boolean', description: 'With project: true removes the project (refused while open tasks use it).' }, test_sets: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, when: { type: 'array', items: { type: 'string' }, description: 'File patterns, the same as the files of a task: a folder like "site/", a file like "README.md", or a glob like "src/**/*.ts"; empty or missing = always.' }, commands: { type: 'array', items: { type: 'string' } } }, required: ['name', 'commands'] }, description: 'Named sets of test commands that run when a changed file matches their when; a set with no when always runs (with project: that project\'s own sets, replacing the board\'s); [] for none.' }, test_minutes: { type: 'number', description: 'Minutes each test command may run before merging: a whole number 1-120 (default 10).' }, max_parallel: { type: 'number' }, max_minutes: { type: 'number' }, auto_retries: { type: 'number' }, archive_days: { type: 'number', description: 'Done and dropped tasks older than this many days move to archive.json; 0 = never.' }, open_on_start: { type: 'boolean' }, notify: { type: 'string', enum: ['voice', 'sound 1', 'sound 2', 'sound 3', 'sound 4', 'sound 5', 'sound 6', 'sound 7', 'off'] }, scout_findings: { type: 'string', enum: ['auto', 'backlog'], description: 'auto (default): you decide where a scout finding goes; backlog: every task added with origin_by scout goes to the backlog.' }, tests_with_changes: { type: 'string', enum: ['off', 'ask', 'review'], description: 'A change task that edits code but no test file: ask (default) merges and tells you; review waits for the owner; off does nothing.' }, checker: { type: 'string', enum: ['off', 'on'], description: 'on: a fresh checker tries to break each change before it joins the merge queue, where its tests run; off (default): no checker.' }, mode: { type: 'string', enum: ['paused', 'review', 'auto'] } } },
  },
  {
    name: 'doctor',
    description: `Check the project's ${S.N.dir}/ folder and git (like the owner's /${S.N.name}-doctor): old migration backups (the newest is kept), task branches of done or dropped tasks already in their branch, folders of finished tasks with no changes, stale git worktree entries, data files near the 4 MB read limit, stray files, and running tasks with no worker or a lead.json of a gone session. Without fix it only lists them, with sizes; each one that can be cleaned up has a short id made from what it is (b-T-5 a branch, w-T-5 a task folder, m-1101-1000 a backup by its date and time, p-worktrees the stale worktree entries). fix cleans up: "all", or the ids from the list (e.g. "b-T-5 m-1101-1000"); an id the list no longer offers is skipped and named, never matched to another item. Only give fix after the owner said yes in the chat (once for all, or for the items they picked). A dropped task's folder with uncommitted changes and its branch with unmerged commits are offered too (the list says what is lost; fix removes them with --force and branch -D); those of any other task are only listed, never deleted. Reports, org-mem, scouts, roles and task types are never deleted. While a merge runs it still lists (the merging task's folder and branch are marked "being merged"), but fix changes nothing until the merge is done.`,
    inputSchema: { type: 'object', properties: { fix: { type: 'string', description: 'Only after the owner confirmed: "all", or the item ids from the list, e.g. "b-T-5 m-1101-1000".' } } },
  },
]

/** Why the stats leave the lead out on a host that can't tell its model calls (features.leadUsage off). */
export const LEAD_USAGE_UNREAD = "the lead's calls can't be read here"

/**
 * The stats report (see statsReport) for range words like "7d" or "T-100..T-130": the board's
 * tasks and the archived ones. Read-only. A bad range gives the usage line. The word "full" in
 * `args` (or `full`) gives the full view with every explanation; else the summary view. The word
 * "html" (only the owner's command, not `readOnly`) writes the web page and opens it. The word "inside" (with a day
 * range) counts only the work inside the window (T-719). Each scout's runs file is read for its "not linked" line.
 */
export async function statsText($: Host, args: string, full?: boolean, readOnly = false): Promise<string> {
  const parsed = parseStatsArgs(args)
  const words = readOnly ? { ...parsed, html: false } : parsed
  const range = parseStatsRange(words.range, S.N.name)
  if (range.kind === 'bad') return range.message
  const b = await load($)
  const r = await readArchiveFile($).catch((e: Error) => ({ archive: { version: 1 as const, tasks: [] }, broken: e?.message ?? String(e) }))
  const archiveProblem = r.broken ? `${S.N.archiveFile} can't be read (${r.broken})` : !r.archive.tasks.length && archivedCount(b) ? `${archivedCount(b)} archived tasks, but ${S.N.archiveFile} holds none` : undefined
  const nowMs = Date.now()
  const rec = await recordLeadUsage($, range, nowMs)
  const saved = Object.keys(rec.file.days).length > 0
  // the saved days are the lead's figure (T-1293); with none saved, what the host said (its problem) is shown
  const leadPart: Partial<TeamInput> = !$.features.leadUsage ? { leadProblem: LEAD_USAGE_UNREAD } : saved ? { ...(rec.usage ?? {}), lead: undefined, leadDays: rec.file.days } : (rec.usage ?? { leadProblem: LEAD_USAGE_UNREAD })
  const team: TeamInput = { ...leadPart, scouts: parseScoutUsage(await $.fs.read(scoutMemoryFile()).catch(() => null)) }
  const usd = (await $.session.usage().catch(() => null))?.cost?.usd
  if (typeof usd === 'number' && Number.isFinite(usd)) team.sessionUsd = usd
  const archived = r.broken ? [] : r.archive.tasks
  // T-719: each scout's runs, for the "not linked to a run" line (only the scouts that made tasks)
  const scoutNames = [...new Set([...b.tasks, ...archived].map(t => (t.origin?.by === 'scout' ? t.origin.scout : undefined)).filter((s): s is string => !!s))]
  const scoutRuns = Object.fromEntries(await Promise.all(scoutNames.map(async s => [s, await loadScoutRunHistory($, s).catch(() => [])] as const)))
  const input = { tasks: b.tasks, archived, archiveProblem, range, nowMs, offsetMin: localOffset(), name: S.N.name, team, full: full ?? words.full, inside: words.inside, scoutRuns }
  if (!words.html) return statsReport(input)
  // "html" (T-674): the same figures (statsData) as a web page, written to .<name>/stats.html and opened in the browser
  const out = path(`${S.N.dir}/stats.html`)
  await $.fs.write(out, statsHtml(statsData(input), folderName(S.root)))
  const opened = await openInBrowser($, out)
  return `${S.N.name} stats written to ${out}${opened ? ' (opened in your browser)' : ' (open it in your browser)'}`
}

/** The platform's words ('darwin', 'linux', 'win32'), from `uname -s` or the OS variable; undefined when neither tells. */
async function platformOf($: Host): Promise<string | undefined> {
  const u = await $.run(['uname', '-s'], { timeoutMs: 5000 }).catch(() => null)
  const name = u && u.exitCode === 0 ? u.stdout.trim().toLowerCase() : ''
  if (name.startsWith('darwin')) return 'darwin'
  if (name.startsWith('linux') || name.endsWith('bsd')) return 'linux'
  if (/^(mingw|msys|cygwin)/.test(name) || (await $.env('OS').catch(() => undefined)) === 'Windows_NT') return 'win32'
  return undefined
}

/** Tries to open `file` in the browser (open / xdg-open / start); true when one of them worked. Every failure is ignored. */
export async function openInBrowser($: Host, file: string): Promise<boolean> {
  try {
    for (const argv of openCommands(file, await platformOf($))) {
      const r = await $.run(argv, { timeoutMs: 15000 }).catch(() => null)
      if (r && r.exitCode === 0) return true
    }
  } catch { /* a host that can't run commands: the path is enough */ }
  return false
}

export { type In, str, list, taskOrThrow } from './tool-args'
export { allowAskedFiles, refuseAskedFiles } from './change-tool'

/** The lead's tools that act on one task. */
const TASK_TOOLS = ['change', 'approve', 'reject', 'retry', 'ask', 'drop', 'merged', 'pause', 'resume', 'run']

/** The roles or task types tool answered `said`; any action but list may have changed one, so the view is published again. */
async function defChanged($: Host, a: In, said: string): Promise<string> {
  const action = typeof a.action === 'string' ? a.action.trim().toLowerCase() : ''
  if (action && action !== 'list') await publish($, await load($))
  return said
}

/** The text /symcc-tasks (view "tasks") or /symcc-status (view "status") prints: the chat shape while S.chat is set. */
export async function viewText($: Host, b: Awaited<ReturnType<typeof load>>, view: 'tasks' | 'status', page = 1): Promise<string> {
  if (view === 'tasks') return S.chat ? chatTasksText(b, Date.now(), undefined, '', page) : tasksListText(b, Date.now(), S.N.name)
  const sv = await statusView($, b)
  const notes = (await orgMemNow($)).notes
  return S.chat ? chatStatusText(sv, notes, Date.now(), undefined, page) : liveStatusText(sv, notes, Date.now(), S.N.name)
}

/** T-1103: writes the board as one page (.<name>/board.html); answers its full path and one line on what is in it. `open` also opens it in the browser. */
export async function boardHtmlText($: Host, b: Awaited<ReturnType<typeof load>>, open = false): Promise<string> {
  const out = path(`${S.N.dir}/board.html`)
  await $.fs.write(out, boardHtml(b, folderName(S.root), Date.now()))
  const opened = open ? await openInBrowser($, out) : false
  return `${out}\nThe board as one page: Needs you (questions with their choices, reviews, failed), Running, To do, Done today, and the counts.${open ? (opened ? ' (opened in your browser)' : ' (open it in your browser)') : ''}`
}

export async function runTool($: Host, name: string, a: In): Promise<string> {
  const id = str(a.task) ?? ''
  // A task moved to archive.json is read-only; only retry brings back a dropped one.
  if (id && TASK_TOOLS.includes(name) && !find(await load($), id)) {
    const old = await findArchived($, id)
    if (old) {
      if (name === 'retry' && old.status === 'dropped') {
        const said = await bringBackArchived($, old.id)
        void pump($)
        return said
      }
      throw new Error(name === 'retry' ? `${old.id} is archived and already done` : archivedText(old.id))
    }
  }
  switch (name) {
    case 'question':
      return questionTool($, a)
    case 'board': {
      const b = await load($)
      const page = typeof a.page === 'number' && a.page >= 1 ? Math.floor(a.page) : 1
      if (a.view === 'tasks' || a.view === 'status') return viewText($, b, a.view, page)
      if (a.view === 'html') return boardHtmlText($, b)
      if (a.view !== undefined && a.view !== '') throw new Error('view must be "tasks", "status" or "html"')
      if (!id) return boardText(b, Date.now(), shortHome(S.root, S.home), S.N.name, undefined, { status: parseStatusFilter(a.status), search: str(a.search), limit: typeof a.limit === 'number' ? a.limit : undefined, sort: a.sort === 'order' || a.sort === 'newest' ? a.sort : undefined, kinds: [...BUILT_IN_KINDS, ...kindNames(S.kinds)], driving: S.driving }, S.version)
      const t = find(b, id) ?? (await findArchived($, id))
      if (!t) throw new Error(`${id} is not on the board or in the archive`)
      const archived = !find(b, id)
      if (S.chat) return archived ? chatArchivedTaskText(t, page) : chatTaskText(t, await latestReport($, t), Date.now(), page)
      return `${archived ? `${t.id} is archived (in ${S.N.archiveFile}; read-only)\n` : ''}${taskText(t, hasWorker(t.id), b.tasks, await latestReport($, t), b.archived_done)}`
    }
    case 'add': {
      priorityIn(a)
      const role = str(a.role)?.trim() ? checkRole(await loadRoles($), str(a.role)!) : undefined
      const kind = await kindIn($, a)
      const project = await projectIn($, a)
      // T-1182: on a board over several repos a change task needs a project (an investigation or errand may have none)
      const flow = workflowOfKind(S.kinds, kind ?? kindFor(undefined, role))
      if (!project && flow.needsProject) {
        const needs = changeNeedsProject(projectNames())
        if (needs) throw new Error(`Nothing added: ${needs}`)
      }
      const tooLong = detailsTooLong(clean(str(a.details) ?? '', Infinity).length)
      if (tooLong) throw new Error(tooLong)
      if (!str(a.why)?.trim()) throw new Error('why is missing: say in one line why this task exists (and fill origin_by, plus request, scout or from_task)')
      // a scout's agent name ("symcc-scout-bugs", what its message comes from) counts as the scout's name ("bugs");
      // a name that is not one of the scouts is refused, so its report, runs and stats are found under it
      const known = await knownScouts($)
      const scout = scoutNameOf(a.scout, S.N.name, known)
      if (scout && !(await isKnownScout($, scout))) throw new Error(unknownScoutText(scout, known))
      const said = { by: a.origin_by, scout: scout || a.scout, task: a.from_task, how: a.how, request: a.request, why: a.why }
      // it merges into the branch checked out now (on a detached checkout, the repo's main branch)
      const merge_into = await homeBranch($, repoOf(project ? { project } : undefined))
      let forced = false
      const own = scout && a.origin_by === 'scout' ? await scoutFindingsFor($, scout) : undefined
      let reviewMode = false
      let again = false
      const [t, all] = await change($, b => {
        reviewMode = modeOf(b) === 'review'
        // check what the lead said first, then add the plugin's own evidence next to it
        const o = makeOrigin(said, now(), b)
        // scout_findings backlog: a scout's finding goes to the backlog, whatever the lead asked
        forced = findingToBacklog(b, a.origin_by, own) && a.backlog !== true
        const badDeps = badAfter(b, a.after, `T-${b.next_id}`)
        if (badDeps.length) throw new Error(badAfterText(badDeps, 'added'))
        const [y, added] = addTask(b, { title: str(a.title) ?? '', details: str(a.details), files: a.files, after: a.after, priority: priorityIn(a), needs_review: a.needs_review === true, backlog: planBacklog(a.backlog === true || forced, S.plan), role, kind, workflow: flow.name, origin: { ...said, evidence: evidenceText(o, heard) }, merge_into, project }, now(), S.N.dir)
        // T-1024: a retried add (the first one timed out after it went through) must not make a second task: the same
        // whole input within a few minutes, on a task that is not dropped or done, answers the task already there
        const first = b.tasks.find(x => x.status !== 'dropped' && x.status !== 'done' && Date.parse(now()) - Date.parse(x.created_at) < ADD_AGAIN_MS
          && x.title === added.title && x.details === added.details && sameJson(x.files, added.files) && sameJson(x.after, added.after)
          && x.priority === added.priority && (x.status === 'backlog') === (added.status === 'backlog') && (x.needs_review ?? false) === (added.needs_review ?? false)
          && (x.role ?? '') === (added.role ?? '') && (x.kind ?? '') === (added.kind ?? '') && x.merge_into === added.merge_into && (x.project ?? '') === (added.project ?? '')
          && sameJson({ ...x.origin, evidence: undefined, at: undefined }, { ...added.origin, evidence: undefined, at: undefined }))
        if (first) {
          again = true
          return [b, [first, b.tasks]] as [Board, [SymccTask, SymccTask[]]]
        }
        return [y, [added, y.tasks]] as [Board, [SymccTask, SymccTask[]]]
      })
      if (again) return `${t.id} ${t.title} was added just before by the same add, so nothing was added again`
      // a scout's finding: saved in that scout's latest run that reported, so the run lists it even once archived
      const og = originOf(t)
      if (og?.by === 'scout' && og.scout) await linkTaskToScoutRun($, og.scout, t.id, all)
      // told once, here: a task it waits for on another branch won't have its change in this one
      const notes = crossBranchNotes(t, all).map(n => `\nNote: ${n}.`).join('') + (reviewMode ? REVIEW_ADD_REMINDER : '')
      // plan mode: it went to the backlog; noted, so the lead hears the list when plan mode ends
      if (inPlan(S.plan) && t.status === 'backlog') {
        S.plan = planAdded(S.plan, t.id)
        return planAddText(t.id, t.title) + notes
      }
      void pump($)
      if (forced && t.status === 'backlog') return `${own === 'backlog' ? `${scout}'s findings go to the backlog` : 'scout_findings is backlog'}: added to the backlog: ${t.id} ${t.title} (it starts only when the owner moves it to todo; still tell the owner what the scout found)${notes}`
      return `added ${t.id} ${t.title}${t.status === 'backlog' ? ' (in the backlog; it starts only when moved to todo)' : ''}${notes}`
    }
    case 'change':
      return changeTool($, id, a)
    case 'retry': {
      const t = await taskOrThrow($, id)
      if (t.status === 'doing') return `${t.id} is already running`
      if (t.status === 'done') return `${t.id} is already done`
      if (mergingNow(t.id)) return MERGING_TEXT(t.id)
      if (checkingNow(t.id)) return `${CHECKING_TEXT(t.id)}; retry it again when that ends`
      // Finished work that waited only for the owner's files: just the merge runs again, no worker.
      if (waitsForFiles(t)) return mergeWaiting($, t.id)
      // Its automatic retries start over; if it last failed on a clash, the new worker merges main first.
      // T-703: so does one a change, pause or the backlog moved on from such a failure (it kept merge_main).
      const clashed = failedOnClash(t) || (t.status !== 'failed' && !!t.merge_main)
      const fromDropped = t.status === 'dropped'
      await change($, x => {
        const cur = find(x, t.id)
        const timeline = fromDropped && cur ? withTimeline(cur.timeline, now(), ['retried', 'brought back from dropped']) : undefined
        return patchTask(x, t.id, { status: 'todo', note: fromDropped ? 'brought back from dropped; queued' : 'queued', test_tries: 0, merge_main: clashed || undefined, ...(timeline ? { timeline } : {}) }, now())
      })
      void pump($)
      return fromDropped ? `${t.id} brought back from dropped and queued` : `${t.id} queued${clashed ? '; its new worker merges the latest main first' : ''}`
    }
    case 'ask': {
      const t = await taskOrThrow($, id)
      if (isFinished(t)) throw new Error(`${t.id} is ${t.status}; retry it first if it needs more work`)
      if (mergingNow(t.id)) throw new Error(MERGING_TEXT(t.id))
      if (checkingNow(t.id)) stopAsked.set(t.id, 'sent to the owner')
      else if (t.status === 'doing') await stopWorker($, t.id, 'waiting for the owner')
      const asked = t.status === 'doing' && !checkingNow(t.id)
      // T-732: a to-do task asked about gets a line too, so the stats count the wait as waiting for the owner
      const askedLine = leadAskedLine(str(a.question) ?? '')
      const stopped = stoppedEntry(t, 'the lead asked the owner a question')
      const line: TimelineAdd | null = asked ? leadLine([stopped[0], stoppedLine(t, askedLine), stopped[2]]) : t.status === 'todo' ? ['asked', askedLine, { by: 'lead' }] : null
      await change($, x => patchTask(x, t.id, { status: 'waiting', ask: makeAsk('lead', (str(a.question) ?? '').slice(0, 1000), now()), note: 'waiting for you', ...(failedOnClash(t) ? { merge_main: true } : {}), ...(line ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), line) } : {}), ...endedBy(find(x, t.id), now(), 'stopped', 'the lead asked the owner a question') }, now()))
      await haltChecker($, t.id, 'the task was sent to the owner')
      return `${t.id} now waits for the owner`
    }
    case 'drop':
      return dropTool($, id, a)
    case 'merged':
      // the board's button says it is the owner; the lead's tool call is the lead
      return markMerged($, id, a.by === 'the owner' ? 'the owner' : 'the lead')
    case 'pause': {
      const t = await taskOrThrow($, id)
      if (isFinished(t)) return `${t.id} is already ${t.status}`
      const reason = str(a.reason)
      const paused = `paused${reason ? `: ${reason}` : ''}`
      const checking = checkingNow(t.id)
      if (checking) {
        stopAsked.set(t.id, 'paused')
        await change($, x => patchTask(x, t.id, { status: 'paused', note: paused, ...endedBy(find(x, t.id), now(), 'stopped', paused) }, now()))
        await haltChecker($, t.id, 'the task was paused')
        return `${t.id} paused; ${CHECKING_TEXT(t.id)}, so that stops before the merge (if the merge already happened, it is done); ${S.N.name} resume ${t.id} continues it`
      }
      const wasDoing = t.status === 'doing'
      if (wasDoing) await stopWorker($, t.id, reason ?? 'the lead paused this task')
      // T-737: a to-do task's pause gets its own line too ("paused: <reason>"), so the stats can tell an owner-wait pause
      const line: TimelineAdd | null = wasDoing ? stoppedEntry(t, paused) : t.status === 'todo' ? ['stopped', paused, waitsForOwner(paused) ? { owner: true } : {}] : null
      await change($, x => patchTask(x, t.id, { status: 'paused', note: paused, ...(failedOnClash(t) ? { merge_main: true } : {}), ...(line ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), line) } : {}), ...endedBy(find(x, t.id), now(), 'stopped', paused) }, now()))
      void pump($)
      return `${t.id} paused${wasDoing ? ' (its worker was stopped)' : ''}; ${S.N.name} resume ${t.id} continues it`
    }
    case 'resume': {
      const t = await taskOrThrow($, id)
      if (t.status !== 'paused') return `${t.id} is not paused (it is ${t.status})`
      await change($, x => patchTask(x, t.id, { status: 'todo', note: 'resumed', timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), ['resumed', 'resumed after a pause']) }, now()))
      void pump($)
      return `${t.id} resumed`
    }
    case 'run':
      return runNowTool($, id, a.anyway === true)
    case 'approve':
      return approve($, id, a.keep_note === true)
    case 'reject': {
      const reason = str(a.reason) ?? ''
      const t = await taskOrThrow($, id)
      if (mergingNow(t.id)) throw new Error(MERGING_TEXT(t.id))
      // An answered investigation: Ask more. The reason is the follow-up question; a fresh try gets it and the earlier answer.
      if (isAnswered(t)) {
        const full = await fullAnswer($, t)
        await change($, x => askMoreTask(x, id, reason, full.text, full.file, now()))
        void pump($)
        return `${t.id} asked more: back to "todo"; a fresh try gets the follow-up question and the earlier answer`
      }
      await change($, x => rejectTask(x, id, reason, now()))
      void pump($)
      return `${find(await load($), id)?.id ?? id} rejected: back to "todo"; a fresh worker picks it up with the reason`
    }
    case 'scouts':
      return leadScouts($, a)
    // A change (any action but list) is published, so a board that draws roles and task types from the view (OpenCode's) shows it.
    case 'roles':
      return defChanged($, a, await leadRoles($, a))
    case 'kinds':
      return defChanged($, a, await leadKinds($, a))
    case 'orgmem':
      return orgMemTool($, a)
    case 'stats':
      return statsText($, `${str(a.range) ?? ''}${a.inside === true ? ' inside' : ''}`, a.short !== true, true)
    case 'setup_git':
      return setupGit($, 'the lead')
    case 'settings': {
      if (a.sound_set !== undefined) return SOUND_SET_GONE
      if (unknownSetting(a)) return unknownSetting(a)
      if (a.project !== undefined && typeof a.project !== 'string') return 'Nothing changed: project must be a project folder name (text)'
      if (!SETTING_NAMES.some(k => a[k] !== undefined) && !(a.project !== undefined && (a.path !== undefined || a.remove === true))) return leadSettingsText(await load($), await playable($), S.root)
      const r = await saveSettings($, a, 'the lead')
      if (r.error) return r.error
      const parts = r.changes.map(c => c.said + c.cut)
      if (r.mode) parts.push(r.mode)
      return parts.join('; ') || 'nothing changed'
    }
    case 'doctor':
      return doctor($, a.fix === undefined || a.fix === null || a.fix === '' ? '' : `fix ${Array.isArray(a.fix) ? a.fix.join(' ') : String(a.fix)}`)
  }
  throw new Error(`unknown tool ${name}`)
}

/**
 * T-954: Run now (the lead's run tool, the task pages' Run now, /<name>-task T-5 run [anyway]): the to-do task `id`'s worker starts at once, past max_parallel and a paused board.
 * A task that waits on unfinished tasks only starts with `anyway` (the owner's "Start anyway"); else the reply is the
 * question and nothing changes. Only in the window that drives the board, and never in plan mode.
 */
export async function runNowTool($: Host, id: string, anyway: boolean): Promise<string> {
  const t = await taskOrThrow($, id)
  if (!canRunNow(t)) return runNowRefusal(t)
  if (mergingNow(t.id)) return MERGING_TEXT(t.id)
  if (checkingNow(t.id)) return `${CHECKING_TEXT(t.id)}; run it now again when that ends`
  if (!S.driving) return `${t.id} didn't start: another window drives this board${S.driver?.name ? `: "${S.driver.name}"` : ''}, so run it now from there`
  // plan mode: nothing starts, not even a run now (T-964); the task is left as it is (a backlog one stays there)
  if (inPlan(S.plan)) return runNowPlanText(t.id)
  const b = await load($)
  const waits = runNowWaits(b, t)
  if (waits.length && !anyway) return `${runNowQuestion(t.id, waits)} Nothing started. To start it without waiting: ${S.N.name} run with anyway: true (the owner: /${S.N.name}-task ${t.id} run anyway).`
  if (workspaceNow() && !isProjectName(t.project ?? '') && workflowOf(t).end === 'merge') return `${noProjectText({ ...b, tasks: [t] })}; nothing started`
  if (projectGone(t)) return `${t.id} didn't start: ${projectGone(t)}`
  if (S.gitState === 'no-git' || (!plainTask(t) && !(await taskGitReady($, b, t)))) return `${t.id} didn't start: git isn't set up ${t.project ? `in ${t.project}` : 'here'} yet`
  const busy = agentsBusy()
  const over = busy >= b.max_parallel ? { busy, max: b.max_parallel } : undefined
  const paused = modeOf(b) === 'paused'
  await change($, x => {
    const cur = find(x, t.id)
    if (!cur || !canRunNow(cur)) return x
    return patchTask(x, t.id, { note: 'started now by the owner' }, now())
  })
  const line = runNowLine({ waits: anyway ? waits : [], ...(over ? { over } : {}), paused })
  const claimed = await startNow($, t.id, line)
  const after = claimed ? undefined : find(await load($), t.id)
  // its start failed outright (startNow failed the task): say so, not "it starts when there is room"
  if (after?.status === 'failed') return `${t.id} failed: ${after.note ?? "couldn't start"}`
  // another start (e.g. a second Run now at the same moment) has it: it is starting or running
  const started = claimed || after?.status === 'doing' || starting.has(t.id) || hasWorker(t.id)
  if (!started) return `${t.id} is to do now but couldn't start at once${paused ? ' (the board is paused)' : ''}; ${paused ? `${S.N.name} run ${t.id} again tries once more` : 'it starts when there is room'}`
  const shares = runNowShares((await load($)).tasks, t)
  return [
    `${t.id} started now`,
    anyway && waits.length ? ` without waiting for ${waits.map(w => w.id).join(', ')}` : '',
    over ? `; it runs one over the limit (${busy + 1}/${b.max_parallel} agents busy), and nothing else starts until the count is back under` : '',
    paused ? '; the board stays paused: only this task runs' : '',
    shares.length ? `; note: it shares files with ${shares.join(', ')} (running)` : '',
  ].join('')
}

/** What a settings call with the old sound_set is told (T-695: the sound set is part of notify now). */
export const SOUND_SET_GONE = 'there is no sound_set setting any more: use notify "sound 1" to "sound 7"'

/**
 * T-1431: the refusal for a test_* name that is not a setting (the old test list; the tests are test_sets), '' when there is none.
 * It is refused, not dropped, so a call that carries only that name does not look like a plain listing.
 */
export function unknownSetting(a: SettingsInput): string {
  const unknown = Object.keys(a).filter(k => a[k] !== undefined && k.startsWith('test_') && !(SETTING_NAMES as readonly string[]).includes(k))
  return unknown.length ? `Nothing changed: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not ${unknown.length === 1 ? 'a setting' : 'settings'}; settings are: ${SETTING_NAMES.join(', ')}` : ''
}

/**
 * Saves settings for the lead's settings tool and for the owner (/<name>-settings, the Settings
 * view): the same checks and limits (see applySettings). `error` when nothing changed because
 * mode or notify is wrong; `mode` is setBoardMode's answer when the mode was set.
 */
export async function saveSettings($: Host, a: SettingsInput, who: string): Promise<{ error?: string; changes: SettingChange[]; mode?: string }> {
  if (a.mode !== undefined && !isMode(a.mode)) return { error: `mode must be ${joinWords(quoted(MODES), 'or')} (got ${JSON.stringify(a.mode)})`, changes: [] }
  if (a.scout_findings !== undefined && !isScoutFindings(a.scout_findings)) return { error: `scout_findings must be ${joinWords(quoted(SCOUT_FINDINGS_CHOICES), 'or')} (got ${JSON.stringify(a.scout_findings)})`, changes: [] }
  if (a.tests_with_changes !== undefined && !isTestsWithChanges(a.tests_with_changes)) return { error: `tests_with_changes must be ${joinWords(quoted(TESTS_WITH_CHANGES_CHOICES), 'or')} (got ${JSON.stringify(a.tests_with_changes)})`, changes: [] }
  if (a.checker !== undefined && typeof a.checker !== 'boolean' && a.checker !== 'on' && a.checker !== 'off') return { error: `checker must be "off" or "on" (got ${JSON.stringify(a.checker)})`, changes: [] }
  if (a.sound_set !== undefined) return { error: SOUND_SET_GONE, changes: [] }
  const unknown = unknownSetting(a)
  if (unknown) return { error: unknown, changes: [] }
  if (a.test_minutes !== undefined && testMinutesRefusal(a.test_minutes)) return { error: testMinutesRefusal(a.test_minutes), changes: [] }
  if (a.notify !== undefined) {
    const n = readNotify(a.notify)
    if (!n) return { error: `notify must be ${joinWords(quoted(NOTIFY_CHOICES), 'or')} (got ${JSON.stringify(a.notify)})`, changes: [] }
    const refused = notifyRefusal(n, await playable($))
    if (refused) return { error: refused, changes: [] }
  }
  // T-1318: a bad test_sets refuses the whole call, at board level and for a project
  if (a.test_sets !== undefined && testSetsRefusal(a.test_sets)) return { error: testSetsRefusal(a.test_sets), changes: [] }
  // T-1137: with a project name, test_sets is that project's own (its merges run them); nothing else is set per project
  if (a.project !== undefined || a.path !== undefined) {
    const name = a.project === undefined ? null : (str(a.project)?.trim() ?? '')
    // T-1199: project + path adds the project (or moves its path); project + remove: true takes it out
    // T-1226: a path alone adds it under its folder's name; test_sets may come along with an add
    if (a.remove === true || a.path !== undefined) {
      if (a.remove === true && a.path !== undefined) return { error: 'Nothing changed: give path or remove, not both', changes: [] }
      if (a.path !== undefined && typeof a.path !== 'string') return { error: 'Nothing changed: path must be a full path (text)', changes: [] }
      if (a.remove === true && name === null) return { error: 'Nothing changed: remove needs project', changes: [] }
      const adding = a.remove !== true && (name === null || !projectNames().includes(name))
      if (SETTING_NAMES.some(k => a[k] !== undefined && !(adding && k === 'test_sets'))) return { error: `Nothing changed: with project and path (or remove) give no other setting${adding ? ' than test_sets' : ''}`, changes: [] }
      const r = a.remove === true ? await removeProject($, name as string) : adding ? await addProject($, name, a.path as string, a.test_sets as TestSet[] | undefined) : await changeProjectPath($, name as string, a.path as string)
      if ('error' in r) return { error: r.error, changes: [] }
      // T-1216: a scout's "unknown project" warning follows the project list
      await scheduleScouts($).catch(() => undefined)
      void pump($)
      return { changes: [{ name: 'test_sets', value: r.text, said: r.text, cut: '' }] }
    }
    const refusal = projectRefusal(name ?? '', projectNames())
    if (refusal) return { error: refusal, changes: [] }
    const other = SETTING_NAMES.filter(k => k !== 'test_sets' && a[k] !== undefined)
    if (other.length) return { error: `Nothing changed: with a project only test_sets can be set (not ${other.join(', ')}); set those without project.`, changes: [] }
    if (a.test_sets === undefined) return { error: 'Nothing changed: give test_sets with the project.', changes: [] }
    let text = ''
    await change($, b => {
      const r = applyProjectSettings(b, name ?? '', a)
      text = r.text
      return [r.board, null] as [Board, null]
    })
    return { changes: [{ name: 'test_sets', value: text, said: text, cut: '' }] }
  }
  const changes = await change($, b => {
    const r = applySettings(b, a)
    return [r.board, r.changes] as [Board, SettingChange[]]
  })
  const mode = isMode(a.mode) ? await setBoardMode($, a.mode, who) : undefined
  void pump($)
  return { changes, mode }
}

/** T-970: the settings whose change the lead is told of (ownerSettings): the ones that change the work. */
const WORK_SETTINGS = new Set(['mode', 'max_parallel', 'test_sets', 'test_minutes', 'checker', 'scout_findings', 'max_minutes', 'auto_retries', 'tests_with_changes'])

/** The owner double-clicked the logo: plays this board's notify sound once; `line` says what happened ("sound is off", or what played). */
export async function playOwnerSound($: Host) {
  const b = await load($)
  const r = await playBoardSound($, b.notify)
  return { ...r, line: r.line || `played ${notifyOf(b, await playable($))}` }
}

/** The owner changes settings (/<name>-settings or the Settings view): the answer to show, e.g. "max_parallel set to 5"; the lead is told too. */
export async function ownerSettings($: Host, a: SettingsInput, where: string): Promise<string> {
  // the on/off switch is the owner's alone and works like /<name>-disable and /<name>-enable
  if (typeof a.enabled === 'boolean') {
    const { enabled, ...rest } = a
    // T-880: on goes the same way as /<name>-enable (enableHere): the project AND this window, when it was off here
    const said = enabled ? await enableHere($, t => tellLead($, t)) : await setSymcc($, false)
    return Object.keys(rest).length ? `${said}; ${await ownerSettings($, rest, where)}` : said
  }
  // a double click on the logo (/<name>-settings sound): plays this board's notify sound once, nothing is saved
  if (a.play_sound === true) return (await playOwnerSound($)).line
  const r = await saveSettings($, a, 'you')
  if (r.error) return r.error
  // the owner just picked a sound: play its set's chime once so they hear it
  const n = r.changes.some(c => c.name === 'notify') ? readNotify(a.notify) : null
  const set = n ? notifySet(n) : null
  if (set) void playSample($, set)
  const modeLine = r.mode ? [`mode set to ${settingShown('mode', String(a.mode))}: ${r.mode}`] : []
  const parts = [...r.changes.map(settingSetText), ...modeLine]
  const text = parts.join('; ') || 'nothing changed'
  // T-970: the lead hears only of settings that change the work (not notify, open_on_start, archive_days)
  const told = [...r.changes.filter(c => WORK_SETTINGS.has(c.name)).map(settingSetText), ...modeLine]
  if (told.length) noteForLead(`The owner changed the settings: ${brief(told.join('; '))}`)
  return text
}
