import type { SymccTask } from '../../types'
import { recordLeadUsage } from './lead-usage-file'
import { isFinished, priorityError, makeAsk, settingShown, allowFiles, refuseFiles, waitsForFiles, filesRefusedText, filesAllowedText, type BoardTask, STATUS_WORD, fromText, fmtRun, fmtTotal, sumRuns, taskCommits, commitText, rolesLeadText, BUILT_IN_ROLES, ROLE_TOOL_WORDS, PROSE_ROLE_TEXT, DEFAULT_ROLE, find, boardText, shortHome, checkRole, makeOrigin, addTask, badAfter, badAfterText, evidenceText, stashTask, failedOnClash, patchTask, promoteTask, rejectTask, changeLines, stoppedEntry, stoppedLine, leadAskedLine, waitsForOwner, withTimeline, type TimelineAdd, timelineLineText, type SettingsInput, type SettingChange, testMinutesRefusal, isMode, readNotify, notifySet, notifyRefusal, applySettings, applyProjectSettings, testSetsRefusal, intoOf, crossBranchNotes, parseGoneBranch, saysMergeInstead, type Board, settingSetText, taskReports, reportPreview, statsReport, statsData, parseStatsRange, parseStatsArgs, archivedCount, localOffset, endedBy, freshTry, withoutOpenRun, stopEnd, changeRestartWhy, changedFields, addDetailsText, noteAddedLine, STEER_TEXT, noteSteeredLine, ANSWER_TEXT, ANSWER_SAME_WORKER_LINE, reopenAsked, tryEntry, handedBack, detailsBothRefusal, detailsTooLong, dayOf, inPlan, planBacklog, planAdded, planAddText, parseScoutUsage, parseStatusFilter, BOARD_STATUSES, type TeamInput, SETTING_NAMES, leadSettingsText, findingToBacklog, isScoutFindings, isTestsWithChanges, kindFor, isAnswered, askMoreTask, checkKind, kindsLeadText, kindNames, BUILT_IN_KINDS, originOf, stateLabelLower, shownNote, modeOf, when, scoutNameOf, unknownScoutText } from '../board'
import { testsOf, testsLine } from '../core/run-tests'
import { scoutMemoryFile, linkTaskToScoutRun, knownScouts, isKnownScout, loadScoutRunHistory, scheduleScouts } from './scouts'
import { scoutFindingsFor, leadScouts } from './scout-edit'
import { checkerReportOf } from '../core/task-sections'
import { sizeSegs } from '../core/page-header'
import { archivedText, bringBackArchived, findArchived, readArchiveFile } from './archive'
import { workspaceNow, plainTask, changeNeedsProject, noProjectText, repoOf, taskGitReady, setupGit, branchExists, branchList, homeBranch, projectNames, projectGone, projectRefusal } from './git'
import { taskBranch, removeWorktree, worktreeDir, taskWork, resetScratch } from './worktree'
import { addProject, changeProjectPath, removeProject } from './projects'
import { loadRoles, leadRoles } from './roles'
import { workflowOf, workflowOfKind, WORKFLOW_NAMES, WORKFLOWS } from '../core/workflows'
import { loadKinds, leadKinds } from './kinds'
import { S, agentsBusy, onHere, heard, workers, starting, toolName, hasWorker, askedWorkers, stopped } from './state'
import { debriefing } from './debrief'
import { type Host, type HostFeatures, ALL_FEATURES } from '../host'
import { load, change, now, path } from './store'
import { statsHtml, openCommands } from '../core/stats-html'
import { boardHtml } from '../core/board-html'
import { doctor } from './doctor'
import { noteForLead, brief, tellLead } from './tell'
import { playable, playSample } from './voice'
import { pump, startNow, checkingNow, CHECKING_TEXT, mergingNow, MERGING_TEXT } from './workers'
import { stopAsked } from './limits'
import { fullAnswer } from './finish'
import { approve, mergeWaiting } from './approve'
import { stopWorker, setBoardMode, setSymcc } from './board-mode'
import { answerOvertime, sameTryTime } from './cleanup'
import { haltChecker } from './checker'
import { moveStage } from './move'
import { isProjectName } from '../board'
import { isCheckerAsk, parseCheckerAnswer, CHECKER_ASK_OPTIONS } from '../board'
import { questionTool, boardAnswered, popup, answerTail, form, formTail } from './questions'
import { markMerged } from './merged'
import { publish, enableHere, statusView } from './lead'
import { orgMemTool, orgMemNow } from './org-mem'
import { tasksListText } from '../core/task-list'
import { clean } from '../core/text'
import { withOwnerAnswer } from '../core/lead-notes'
import { folderName } from '../core/banner'
import { liveStatusText } from '../core/live-text'
import { chatTasksText, chatStatusText, chatTaskText } from '../core/chat-text'
import { ORG_MEM_MAX_LINES, TOPIC_MAX_CHARS } from '../core/org-mem'
import { backlogMovedText, canRunNow, runNowLine, runNowPlanText, runNowQuestion, runNowRefusal, runNowShares, runNowWaits } from '../core/run-now'

/** T-717: how the lead keeps org-mem's topics tidy (in the orgmem tool's description and the lead's guide). */
const TOPIC_RULES = 'reuse an existing topic when it fits (a new one only when nothing fits); keep about 6-10 topics; split a topic past ~15 notes, and merge one with only 1-2 notes into a close one; a topic disappears when its last note goes.'

// ---------------- the lead's tools ----------------

/** T-1024: an add with the title and details of a task added within this long answers that task instead of adding another. */
/** T-1079: a timeline line the lead's change or question wrote is the lead's ("lead: ..."); the owner's answer stays the owner's. */
const leadLine = (l: TimelineAdd): TimelineAdd => (l[0] === 'answer' ? l : [l[0], l[1], { ...l[2], by: 'lead' }])
const leadLines = (ls: TimelineAdd[]): TimelineAdd[] => ls.map(leadLine)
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
  if ((t as BoardTask).done) L.push(`Done: ${(t as BoardTask).done}`)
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

/** The /symcc-help manual, for the host's `features` (every one on unless given): without a panel /symcc shows the board as text. */
export const MANUAL = (features: HostFeatures = ALL_FEATURES): Record<string, string> => ({
  overview: `${S.N.name} turns this session into a small team.
  • The board (${S.N.dir}/board.json) holds the tasks. You and the lead manage it by talking.
  • The lead is this chat. It turns what you want into tasks and decides what happens next.
  • Workers are background agents. Each builds one task in its own copy of the code
    (${S.N.dir}/worktrees/T-n). When it finishes, ${S.N.name} checks the files it changed, runs the
    tests and merges only if they pass. Each task merges into the branch you were on when it
    was made (its copy starts from that branch too). In mode
    approve merge (review) (or for a task with needs_review) it waits for your approve or reject first.
  • The board has one mode: paused (nothing runs), approve merge (review: work runs; finished work waits for
    you) or auto merge (auto: work runs; finished work that passes merges on its own; the default).
  • Scouts are background agents on a timer (every_minutes: 0 means only on demand). Each
    does what its file asks (reading the project, running shell commands, searching the
    web) and reports to the lead, which decides what goes on the board.
  Topics: /${S.N.help} commands · tasks · lead · workers · scouts · safety`,
  commands: `Commands
${features.panel ? `  /${S.N.name} opens everything; /${S.N.name}-WORD does one thing: a plural noun opens a view
  (tasks), a singular noun acts on one named item (task, scout; with no name, scout opens the scouts), a verb acts
  (approve, reject, diff), and mode and settings change how the board works. The "board" is
  the whole panel: tasks, scouts and settings.` : `  /${S.N.name} shows the board as text; /${S.N.name}-WORD does one thing: a plural noun shows a list
  (tasks), a singular noun acts on one named item (task, scout; with no name, scout lists the scouts), a verb acts
  (approve, reject, diff), and mode and settings change how the board works.`}
${features.panel ? `  /${S.N.name}                     open the board panel (↑↓ move, Enter opens, f searches the tasks, t / l / s / c switch views)
  /${S.N.name}-board               open the board panel (on Live), as /${S.N.name} does
  /${S.N.name}-board html          write the board as one web page (${S.N.dir}/board.html) and open it
  /${S.N.name}-tasks               list the open tasks in the chat (what needs you, running, in review,
                       failed, to do), then the backlog and today's done and dropped counts
  /${S.N.name}-scout               open the panel on the scouts view and reload the scout files` : `  /${S.N.name}                     show the board
  /${S.N.name}-tasks               list the open tasks (what needs you, running, in review, failed,
                       to do), then the backlog and today's done and dropped counts
  /${S.N.name}-scout               show the scouts and reload the scout files`}
  /${S.N.name}-status              the Live tab as text in the chat: what needs you, the running
                       tasks (step, time, try) and what waits for them, the branches,
                       today's numbers and the newest org-mem notes
  /${S.N.name}-task T-3            ${features.panel ? 'open' : 'show'} one task
  /${S.N.name}-task T-3 WORD       do one of its page's actions: pause, resume, retry,
                       drop [REASON], merged (already merged by hand), review on|off,
                       stash (to the backlog), todo (out of the backlog), role NAME,
                       note (an answered investigation: keep it as a note),
                       run (start it now, even over the agent limit or on a paused
                       board; run anyway when it waits on unfinished tasks)
  /${S.N.name}-approve T-5         merge a task that is ready for review
  /${S.N.name}-reject T-5 REASON   send it back to "todo" with the reason
  /${S.N.name}-diff T-5 [FILE]     the files it changed (+/- lines), or one file's diff
  /${S.N.name}-scout NAME          run a scout now
  /${S.N.name}-scout NAME pause    pause a scout's timer (run now still runs it)
  /${S.N.name}-scout NAME resume   resume a paused scout${features.panel ? ' (p on its page does both)' : ''}
  /${S.N.name}-scout NAME every N  run it every N minutes (0: only on demand)
  /${S.N.name}-scout NAME cron 0 9 * * 1-5  run it at set times, local time (none clears it)
  /${S.N.name}-scout NAME model M  set its model (none clears it)
  /${S.N.name}-scout NAME prompt TEXT  change what it does
  /${S.N.name}-scout NAME findings auto|backlog|default  where its findings go: auto (the lead decides),
                       backlog (they wait for you), default (the scout_findings setting)
  /${S.N.name}-scout NAME projects a,b  the projects it looks at (none: every project)
  /${S.N.name}-scout NAME new TEXT make a new scout that does TEXT
  /${S.N.name}-mode [paused|review|auto]  set the board mode; no word switches review and auto
                       (from paused, no word goes to review)
                       paused: stop every worker and scout now, start nothing new
                       review (shown as approve merge): work runs; finished tasks wait for your approve or reject
                       auto (shown as auto merge): work runs; finished tasks that pass merge on their own
  /${S.N.name}-settings [NAME VALUE]  ${features.panel ? 'open the settings view' : 'show the settings'}, or set one setting, e.g.
                       /${S.N.name}-settings max_parallel 5 · /${S.N.name}-settings notify sound 2
                       /${S.N.name}-settings mode review · /${S.N.name}-settings test_commands "npm test"
                       (a typed line is one whole shell command; several go in a list like ["npm test", "npm run lint"];
                       "none" clears them)
                       a value over its limit is cut to it, and the answer says so
  /${S.N.name}-settings role|type NAME on|off|reset|remove|add
                       turn a role or task type on or off, put a built-in one back, remove or add one
  /${S.N.name}-settings role|type NAME edit FIELD VALUE  change one field of it
  /${S.N.name}-settings role|type NAME save {json}  set several fields at once from JSON
  /${S.N.name}-settings git setup  git init on main if there is no repo, a .gitignore and a first
                       commit (never pushes)
  /${S.N.name}-settings git check  look at git again
  /${S.N.name}-settings project NAME test_sets JSON|none  one project's own test sets (none clears them)
  /${S.N.name}-settings orgmem delete N [KEY]  delete org-mem note number N
${features.panel ? '' : `  /${S.N.name}-board               show the board panel where the client has one (OpenCode's terminal);
                       elsewhere it says there is none
`}  /${S.N.name}-stats [full|html] [7d|T-1..T-9] [inside]  time and token stats, with bar charts:
                       tasks, worker time, tokens, the whole team (lead, workers, scouts),
                       per task and per try (averages and totals), time per stage, the
                       biggest tasks, how tasks ended, by role, origin and day (all tasks,
                       the last N days, or an id range); "inside" counts only the work
                       inside the N days; "full" adds the long explanations; "html" writes
                       them as a web page with charts (${S.N.dir}/stats.html) and opens it
  /${S.N.name}-disable             disable ${S.N.name} for this project: ${S.W.assistant} works as normal (no lead
                       guide, no workers, scouts, updates, sounds or voice); the board is kept
  /${S.N.name}-disable here        turn it off in this window only (not saved in the board)
  /${S.N.name}-enable              the one on switch: ${S.N.name} on, in this window: turns the project back on
                       if it was disabled and this window on if it was off here, in the mode the
                       board had (it never makes a board)
  /${S.N.name}-init [git]          set up ${S.N.name} in this folder, like git init: makes ${S.N.dir}/ here, turns it on and opens the board; in a folder
                       that is not a repo the board is a control center: it works with projects;
                       /${S.N.name}-init git makes the folder a repo first, if you want that (never a parent folder's repo)
  /${S.N.name}-drive               make this session drive the board (start workers, merge, run scouts);
                       a session that drives now hands over within 30 s, its running workers
                       restart here without using up a try
  /${S.N.name}-doctor [fix [id ...]] check ${S.N.dir}/ and git: old migration backups, task branches
                       already merged, folders of finished tasks, stale worktree entries,
                       files near the 4 MB limit, stray files and a stuck board, with sizes;
                       "fix" cleans up every item it offers, "fix b-T-5 w-T-5" only those. For a dropped
                       task, fix also deletes its folder with unsaved changes and its unmerged
                       branch (they can't be got back); for other tasks such work is only listed
  /${S.N.name}-update              check GitHub for a newer ${S.N.name} and update it for this client
                       (the extension: prints the steps)
  /${S.N.help} [TOPIC]           this manual
${features.panel ? `On the board: t tasks · l live · s scouts · c settings · m switch approve merge / auto merge.
In the settings view: Enter on a row changes it: on/off flips, mode, notify, scout_findings and
  tests_with_changes open a pick list (notify shows only what this machine can play), numbers and test_commands an edit box
  · Cancel (x) or Enter on an empty box leaves it · b back to the tasks.
In the panel nothing needs Esc: Enter on an empty text box cancels it (on the search it clears the
  search), and pick lists and pages have a Cancel or Back button. On the board list x clears a search.
In an open task: b back · p pause · u resume · r retry · x drop · e run now (to do tasks) · w watch the worker · n needs review on/off
  · y copy the task's content · z stash to the backlog (a task to do, paused or failed)
  · l pick the worker role (a task to do, paused, failed or in the backlog).
  · h already merged: marks a failed, waiting, paused or dropped task done whose work was merged by hand (checked with git first; nothing is merged or tested).
In a backlog task: o move to todo · x drop · l role.
On the board list a task's type shows at the right end of its row ("[bug]", "[docs]"); a plain change shows nothing, and the role is never there (the task page shows it). The list rows show no try number; the band above the prompt (in every client) shows a later try as "↺3" right after the step's time ("T-5 ⊛ 3m ↺3"; nothing on try 1), and the task page shows "try 3/4". On the Live tab's rows, "⌕ × 2" means the checker sent the task back twice. A task to do that waits on others shows "waits for T-x"; a task in review shows "Enter to review"; a task that merges into another branch than the one you are on shows "→ that-branch".
The board list goes top to bottom: NEEDS YOU (with its title); then the tasks doing and to do in one list without a title (running first, then to do, then paused); a blank line; then the folded rows "▸ Backlog  N", "▸ Done  N" and "▸ Dropped  N". Enter on a folded row opens it (the backlog shows 5 items, then "… N more").
Backlog tasks are ideas and unclear work; they start only when you move them to todo (o).
In a task ready for review: a approve · x reject (asks for a reason) · d show changes.
In an answered investigation: Done and Keep as a note (adds a docs task) are buttons with no letter key, so typing can't press them by accident · x ask more (opens a box for the follow-up question; while it is open, typed letters go only to the box).
On the board list: m switches the mode between approve merge and auto merge (never to paused).` : `There is no board panel here: the commands above answer as text, and the lead
  can show the board too ("show the board", "show T-3").`}
Everything else, just say to the lead: "pause T-5", "drop T-2", "do T-4 first",
"set the test command to npm test", "give workers 90 minutes".`,
  tasks: `Tasks
  Fields: title, details (what to do and how we know it works), files (what the worker
  may change; empty = anywhere), after (tasks that must be done first), priority (like
  Unix nice: -20 to 19, everyone starts at 0, lower runs first), role (the worker role: ${BUILT_IN_ROLES.join(', ')},
  or one in .${S.N.name}/roles/; it brings a checklist, skills and maybe a model), plus status, note, question, tries, timeline, branch, when added/changed, and merge_into:
  the branch it merges into, which is the branch you were on when it was made.
  Statuses:
    to do            waiting for a free worker (and for its "after" tasks)
    doing            a worker is on it
    paused           stopped on purpose; resume to continue
    waiting for you  a question for you; ${features.panel ? 'answer it in the board panel or tell the lead' : 'tell the lead your answer'}
                     (asked by the lead, or by a worker: a question, or files outside its
                     list); with notify on you hear "symcc: T-5 needs you" (or a chime)
    ready for review the worker is done and the checks passed; nothing is merged until you
                     approve it (or reject it with a reason, which sends it back to "todo")
    failed           tests failed, files outside its list changed, or the worker stopped
    done             merged into its branch (merge_into)
    dropped          given up
    backlog          an idea or work that is not clear yet; it never starts until you
                     move it to todo ("stash this idea", "show the backlog", "move T-5 to todo")
  The board lists the newest task at the top.
  Done and dropped tasks older than archive_days (14 by default; 0 = never) move to
  ${S.N.archiveFile}. They still count ("▸ Done  12 (+96 archived)"), /${S.N.name}-task T-n still
  shows one, and they are read-only (retry brings back an archived dropped task).`,
  lead: `The lead (this chat) has these tools:
  ${TOOLS().map(t => t.name).filter(n => n !== 'approve' && n !== 'reject').join(' · ')}
  approve · reject (only for a task ready for review)
  scouts lists, adds, changes, removes or runs scouts; roles lists, adds, edits, resets,
  removes or turns off / on worker roles; kinds does the same for the task types (roles are how you shape what a worker
  does: a role fills the {{role}} slot of the fixed, built-in worker prompt); stats shows time and token use;
  orgmem lists and changes the org-mem notes (agents only suggest notes; the lead decides what goes in);
  setup_git sets up git in a folder without it (only after you say yes).
  doctor checks ${S.N.dir}/ and git and lists what can be cleaned up (fix only after you say yes).
  question puts a question for you that is not about one task on the board${features.panel ? ` ("Questions for you" at the
  top of the task list${features.band ? ', and "1 question for you" in the band' : ''}); answer it there with a button or your own
  words, or in the chat (the lead closes it then).` : `, where it waits until it is
  answered${features.band ? ' ("1 question for you" in the band)' : ''}; the lead lists the open ones; answer it in the chat (the lead closes it then).`}
  question with action notice posts an important message you must mark read (a Got it button); it stays until you do.
  board lists the open tasks and the backlog (done / dropped only as counts); it takes status
  and search to narrow the list, and task to see one task with its latest report.
  Each task merges into the branch you were on when it was made (there is no branch
  setting); change merge_into moves one task to another existing branch.
  settings: test_commands (must pass before a merge), test_sets (more commands that run
  only when the task changed a matching file, none by default), test_minutes (how many minutes each test
  command may run before merging, 1-120, 10 by default), max_parallel (agents at once, workers and checkers, 1-8),
  max_minutes (a worker running longer makes symcc ask you for more time), auto_retries (new tries on their own
  after failing tests, 2 by default), archive_days (done and dropped tasks older than this
  many days move to the archive, 14 by default, 0 = never), ${features.panel ? `open_on_start (open the board panel when a
  session starts, on by default), ` : `open_on_start (OpenCode only: the board panel opens by itself once a
  session is shown, on by default), `}notify (voice, sound 1, sound 2, sound 3 or off: when a task is merged or a worker
  asks you something, say "symcc: T-3 done" / "symcc: T-5 needs you" out loud (the project's name first), or play a chime
  from sound set 1, 2 or 3, so you can tell projects apart (on macOS 1: Glass / Ping, 2: Hero / Pop, 3: Submarine / Funk);
  only the session driving the board plays; default sound 2 where this machine can play sounds, else voice where it can only speak, else off; picking a sound plays its chime; a choice this machine can't play
  is refused), scout_findings (the default for scouts without their own findings choice; auto, the default:
  the lead decides and a scout finding it adds goes to todo and runs; backlog: every task
  added from a scout finding goes to the backlog and waits for you), tests_with_changes (a change
  task whose commit edits code but no test file: ask, the default, merges it and tells the lead
  "T-3 changed code but no test"; review makes it wait for your review; off does nothing; docs-only
  changes are never flagged), checker (off by default; on: before a change joins the merge queue,
  where its tests run, a fresh checker tries to break it; OK goes on, a list of problems
  sends it back to its worker with the report, counting as a retry; investigations and docs-only
  changes skip it), mode (paused stops every
  worker and scout and starts nothing new; review (approve merge) makes every finished task wait for
  your approve or reject; auto (auto merge), the default, merges a finished task that passes at once),
  enabled (off disables the whole plugin; only you can change it, with /${S.N.name}-disable and /${S.N.name}-enable).
  You can also change every setting yourself with /${S.N.name}-settings${features.panel ? ` (or the c tab in the
  board)` : ''}. A value over its limit is cut to it, and the answer says so.
  add and change also take needs_review: that one task waits for review even in mode auto.
  Going from review to auto does not merge tasks already in review; approve or reject them.
  Tasks in review can be approved or rejected in every mode, also paused.
  After each worker finishes, the lead gets a "[${S.N.name}] Board update" message and decides what
  to do next: retry, change, split, ask you, or drop.`,
  workers: `Workers
  • Up to max_parallel agents (workers and checkers) run at once (3 by default), one per task.
  • Run now (on a task's page, or /${S.N.name}-task T-5 run) starts one at once: even when
    every slot is busy (one over; nothing else starts until back under) or the board is
    paused (only that one starts). One that waits on unfinished tasks asks first.
  • A worker gets only its task, its folder, its allowed files and the test commands.
    It can't see the board or this chat. It may change git only in its own folder, on its
    own branch (commit, merge, cherry-pick, restore...); push, fetch, pull, other branches,
    worktree, config, tags and stash are refused.
  • A resumed or retried task starts over with a fresh worker.
  • A worker's edit of a file outside its list is refused and recorded as a request;
    the worker then stops. The task waits for you: ${features.panel ? `on its page press Allow (the files
    are added and it goes back to work) or Don't allow (the lead drops or narrows it).` : `tell the lead to allow them (the
    files are added and it goes back to work) or not (the lead drops or narrows it).`}
    A worker that changes such files another way (e.g. a shell command) fails its try.
  • A worker that needs you to decide something asks with its ask_owner tool (maybe
    with choices) and stops; the task waits for your answer.
  • A worker whose run ended on an error or a refusal fails its try, with the reason.
  • Every two minutes ${S.N.name} checks by itself: starts ready tasks, asks you for more time
    for a worker running longer than max_minutes (45 by default; +30 min, +60 min or Stop it;
    stopping first lets it write down and hand back what it has, kept for a retry), notices a worker that ended without a result,
    reminds the lead about failed tasks nobody handled, and stops old workers left over
    from a plugin reload.
  • A stopped worker can't do anything more: ${S.N.name} refuses every tool it tries.`,
  scouts: `Scouts
  A scout is a file ${S.N.dir}/scouts/NAME.md in the project:
      ---
      every_minutes: 60
      model: sonnet
      ---
      What to do, in plain words.
  It does what the file says. It can read files, run shell commands and search or fetch
  web pages, but must not change the project (no edits, installs or git changes). It sends
  its whole report to the lead, or nothing when it answers NOTHING. The lead adds tasks,
  tells you, or ignores it. Run /${S.N.name}-scout after adding or deleting a file.
  You can also ask the lead to list, add, change, remove or run a scout for you.
  every_minutes: 0 means only on demand: it never runs on the timer, only with run now
  or /${S.N.name}-scout NAME. A value that is not a whole number (like -5) also means only
  on demand, and the scout shows a warning until the file is fixed.
  An optional cron: line (5 fields, local time, e.g. cron: 0 9 * * 1-5 for weekdays at 9:00) runs it at
  those times; with every_minutes too, it runs at those times only when that many minutes have passed
  since its last run. A cron that is not valid also means only on demand, with a warning.
  Pause one with ${features.panel ? 'p on its page or ' : ''}/${S.N.name}-scout NAME pause: it doesn't run on its timer
  until you resume it, but run now still runs it once (it stays paused). A run going on finishes first. The pause
  is kept in ${S.N.dir}/scouts.json, so its file is not changed.
  Examples: examples/scouts/ in the plugin.`,
  safety: `Safety
  • Changes outside a task's files, or that fail the tests, are never merged.
  • Review step (optional): in mode review (/${S.N.name}-mode review) or for a task with needs_review,
    finished work that passes waits as "ready for review" (its branch and folder are kept).
    approve runs the same checked merge (brought up to date, scope checked, tests again if it
    had to merge); reject with a reason sends it back to "todo" for a fresh worker.
  • Files whose names look like secrets (.env, .env.*, *.pem, *.key, id_rsa, ...) are left out of a
    worker's commit and merge (after a merge they are kept in ${S.N.dir}/left-out/<task>/); deleting
    one merges normally. Templates (a lower-case .example, .sample, .template, .dist or .defaults
    ending, like .env.example or .env.local.example) are not secrets and merge like any file. A task that changed only such files waits with a question: answer to
    retry without them (say what to do instead), or drop it.
  • A task's branch only moves by a checked merge. Your uncommitted edits on it are kept; only
    edits (or untracked files) in files the task changes make it wait, and it merges by itself
    once they are committed, stashed or undone ("retry T-x" merges it at once; no new worker).
  • Each task merges into the branch you were on when it was made (on a detached checkout,
    main or master). The board list shows "→ x" for a task that merges into another branch
    than the one you are on now. If that branch is gone when the task starts or merges, it
    waits for you ("branch x is gone: merge into main instead?"); nothing is marked failed.
  • A task that waits for a task on another branch won't get that task's change: the task
    page says so ("T-6 is on x but waits for T-5, which merges into main").
  • Workers can edit files in their own folder without asking. Their shell commands follow
    your normal permission rules (your settings' allow list applies to them too).
  • Scouts can't edit or write files. They can run shell commands (these follow your normal
    permission rules, like workers) and search and fetch web pages. They are told not to
    change the project; changes only go through board tasks.
  • Test commands are run by ${S.N.name} itself, without a permission prompt.
  • Add ${S.N.dir}/ to the project's .gitignore.
  • A folder that is not a repo is a control center: it works with projects, and no setup is needed. A repo with no commits yet: no worker starts; on your yes
    (${features.panel ? 'press g in the board, or ' : ''}the lead's setup_git) runs git init on main, writes a .gitignore
    and makes a first commit of your files, leaving out secrets (.env, *.pem, id_rsa; templates like .env.example are kept) and files
    over 50 MB. It never pushes or adds a remote. With git not installed the notice says so and gives the install step for your machine.`,
})

export function manual(arg: string, features: HostFeatures = ALL_FEATURES): string {
  const MAN = MANUAL(features)
  const key = arg.trim().toLowerCase()
  if (!key) return Object.values(MAN).join('\n\n')
  const hit = Object.keys(MAN).find(k => k.startsWith(key))
  return hit ? MAN[hit]! : `No topic "${arg.trim()}". Topics: ${Object.keys(MAN).join(', ')}`
}

/** Added to the add tool's answer in mode review: the owner's yes comes in the chat, which symcc can't see. */
export const REVIEW_ADD_REMINDER = '\nReview mode: did the owner say yes to this task?'

/**
 * The lead's guide, for the host's `features` (see HostFeatures; every one on unless given): without plan mode the
 * plan mode paragraph is left out. The host's words (S.W) name its plan mode.
 */
export const leadGuide = (features: HostFeatures = ALL_FEATURES) => `## ${S.N.name}: you are the lead (main conversation only)
This section is for the main conversation only. If you are a subagent (a ${S.N.name} worker or scout, or any other), ignore it and do the job you were given.

The project has a shared task board (${S.N.dir}/board.json) that you and the owner manage together by talking. You decide how the work runs:
- Pick the task type by the result wanted: project files to merge → change (or bug, feature, refactor, docs); an answer to read → investigation; anything else, including work outside the project or "don't merge" / "just make it on my Desktop" → errand. Never use a plain background agent for work the board can do as an errand.
- Turn what the owner wants into tasks with ${S.N.name} add (title, details = what to build and how we know it works, files = the narrowest files/folders the worker may change incl. tests, after = tasks that must be done first). Keep tasks small; split big wishes. Every change task's details say how the change will be tested, e.g. "Done when: tests show …" (the test that will check it). A change task whose commit edits code but no test file is flagged before merging (setting tests_with_changes: ask, the default, merges it and tells you "T-5 changed code but no test", so follow up with a test task or ask the owner; review makes it wait for the owner's review; off does nothing). Test files: in a test/, tests/, __tests__/, spec/, e2e/ or cypress/ folder (or a folder ending .Test/.Tests), or with test/spec/e2e/cy as a name part split by . _ or - (a.test.ts, a-test.ts, a.cy.ts), or a name ending in Test/Tests (FooTest.java); latest.ts and run-tests.sh are not tests. Docs: .md/.mdx, README/CHANGELOG/LICENSE names, images/video/audio/fonts, non-code files under docs/ (not docs/build.ts or Notice.tsx). A docs-only change is never flagged.
- Every ${S.N.name} add must say where the task came from, so it can be traced back: why (one line, required), origin_by, and: for an owner request, request = the owner's words quoted exactly (when those words are a short reply like "yes", quote “<the owner's earlier ask, trimmed>” → lead: “<your question, short>” → “<the reply>”); for a scout finding, scout = the scout's name as on the board (e.g. "bugs", not its agent name "${S.N.name}-scout-bugs"); for a split or follow-up, from_task = that task's id (and how: split or follow-up); for something a worker reported, origin_by worker with from_task; for your own idea, origin_by lead. ${S.N.name} also notes what it saw itself (the last owner prompt, the last scout or worker report).
- Projects are repos anywhere on disk, listed by name and path in the board's project table. Add one only when the owner says yes (like doctor fix): ${S.N.name} settings with path (the repo's top folder; it needs commits and must not be inside a ${S.N.dir} folder) and optionally project (a plain name; without it the folder's name is used, cleaned) and test_commands, all in one call. When a task names a repo that is not on the board, ask the owner one question, e.g. "T-? works in ~/code/api, new to this board. Add it as project api, tests \`npm test\`?" with the choices Yes / Yes, no tests / No; on yes make that one settings call, then add the task. Propose test commands by looking at the repo: package.json scripts.test (\`npm test\`), pytest.ini or pyproject (\`pytest\`), a Makefile test: target (\`make test\`), go.mod (\`go test ./...\`), Cargo.toml (\`cargo test\`), .claude-plugin/ (\`claude plugin test .\`). If the name is taken by another repo the answer suggests <parent folder>-<name> (e.g. work-api): use that. A path already added answers with its existing name. Moving its path works only while none of its open tasks has a copy or branch; project with remove: true is refused while open tasks use it. On a board with projects, give every change task its project (an investigation or errand may have none: it then runs in a plain folder, with no repo, and may read all the projects): the folder name of the repo it changes (project on ${S.N.name} add). The task's files are then relative to that repo (README.md, not client/README.md), and it is worked on, tested and merged in that repo with that project's own test commands. A change across two repos is two tasks, linked with after. A change task with no project is refused on a workspace board; an investigation or errand with none works in a plain folder, reads any project and writes into none (an errand may name outside folders).\n- When two tasks may change the same files, make the later one wait for the earlier one (after), so they don't clash when merging. If the add answer says a task waits for one on another branch, that task's change won't be in it: tell the owner if it matters. Tasks with different files can run in parallel. Decide this yourself; don't ask the owner.
- Workers can't read the board or ${S.N.dir}/ (no board tool, and their folder is their own copy). To hand a worker an earlier task's answer, give its task from_task (that task's latest report is copied into the worker's folder and its prompt names it), or name the report file (${S.N.dir}/reports/T-n-try-N.md, or T-n-try-*.md for the latest), or paste the key facts into the details.
- A task waits until every task in its after list is done; if one of those is dropped or failed, change the waiting task's after (or drop it), or it waits forever.
- Keeping the board in order (triage): older tasks go first unless the owner says a task is urgent; bugs and safety fixes go before features. Use priority for urgency: lower runs first; every task starts at 0; give urgent work -1, -2…, later work 1, 2… (a whole number from -20 to 19; ties go to the older task). Use it, not only after. Chain tasks with after only when they really share files; tasks with different files should run side by side. Never leave a task waiting forever. When a new task shares files with an older task that is still waiting, the new one goes behind it (the new one gets after: the older one), not the other way round.
- ${S.N.name} runs a board health check after each change and every two minutes. When it finds something new you get one "Triage needed" board update: a task waiting on a dropped, failed or missing task, tasks waiting on each other in a loop, an older task that keeps getting pushed back, a chain of tasks that share no files, or a task waiting on the owner for over an hour. Fix it with the triage rules above (${S.N.name} change after / priority, retry, drop), or ask the owner if it is their call. Each problem is told once, and again only after its tasks change.
- Workers start by themselves on ready tasks, each in its own copy of the code. When a change task finishes, its change is tested and, if it passes, merged (investigations and errands are not merged). Each task merges into the branch you were on when it was made (the branch checked out in the project then; its worker's copy starts from it). If that branch is gone when it starts or merges, the task waits for the owner with a question; ${S.N.name} change merge_into moves a task to another existing branch. You then get a "[${S.N.name}] Board update" message: decide what's next (retry with ${S.N.name} change / ${S.N.name} retry, split, ${S.N.name} ask the owner, or ${S.N.name} drop). Agents' own reports do not reach you as messages (${S.N.name} mutes them): you get board updates (the outcome; an answered investigation's, an errand's and a scout's update carry the report), "Meanwhile" lines, and now and then a short digest of what is stuck or repeating. Read any task's report with ${S.N.name} board task T-n.
- The owner's own actions on the board (approve, reject, drop, move to todo, stash, mode and settings changes, answers to a task) and merges they approved don't send you a message: they come as "Meanwhile" lines (also quiet retries, reload restarts and plain merges): at the top of the next board update, or beside the owner's next message if that comes first. They need no reply; just take them into account. Only the owner setting up git, or allowing or refusing a task's files on the board, wakes you at once with a board update.
${
  popup()
    ? `- Ask every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") with ${popup()} (2 to 4 short options). ${S.N.name} puts each such question on the board by itself as a Q-n, so don't also add a ${S.N.name} question for it. Whichever the owner answers first closes the other: a board answer comes back as the pop-up's answer, and a pop-up answer closes the Q-n (the tool result says so). If the owner closes the pop-up without answering, the Q-n stays on the board, and a later board answer wakes you with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it." (already closed: act on it and don't ask again). Only for a question with 5 or 6 options, first add it with ${S.N.name} question (action add), then ask it with ${popup()} with the same question text and the first 3 options plus "the rest on the board": the pop-up is tied to that Q-n. Drop a question that no longer matters (${S.N.name} question action drop). A question about one task stays ${S.N.name} ask.
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time) you ask in the chat with ${popup()}, with the same options (where a line here says numbered plain chat text, use ${popup()} with those options), with the question's header set to exactly the task id (T-5; an id only mentioned in the question text doesn't tie it). ${S.N.name} ties that pop-up to the task's own board question (no Q-n is added): whichever the owner answers first closes the other. A board answer comes back as the pop-up's answer; a pop-up answer is put into the task for you (an answer, more time, Allow or Don't allow, Approve, Done, Keep as a note), and the tool result says what was done and what is left for you (e.g. a reject's reason: then ${S.N.name} reject yourself). ${popup()} takes at most 4 options per question: when a question has more, show the first 3 plus "the rest on the board" (or the owner types one under Other); when the owner picks "the rest on the board", the board question stays open and a board update brings their answer. Don't stack two questions under the same numbers: ask one at a time.`
    : form()
    ? `- Put every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") on the board with ${S.N.name} question (action add, with 2 to 6 short options), then ask it in the chat with the ${form()} tool (one question per form, a short header, the same options as its choices; the owner can always type their own words). Their pick or typed answer closes it: ${S.N.name} question action answer (id and their words). If they dismiss the form, the question stays on the board for them. A board answer wakes you at once with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it.", already closed: act on it and don't ask again; if the owner answered on the board first, don't ask. Drop a question that no longer matters (action drop). A question about one task stays ${S.N.name} ask.
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time, a task the checker sent back twice) you ask in the chat with the ${form()} tool, not as plain text: one question per form, a short header (the task id), the same options as the board's buttons as its choices (the owner can always type their own words), and one question at a time. The owner's pick or typed answer goes into the task like a chat answer (${S.N.name} change with answer: their words; ${S.N.name} approve or reject for a review; for a file request Allow or Don't allow as the answer). If they dismiss the form, put nothing in: the question stays on the board for them. If they answered on the board first (a "Meanwhile" line), don't ask again.`
    : `- Put every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") on the board with ${S.N.name} question (action add, with 2 to 6 short options), and ask it briefly in the chat too, with the options as numbered plain chat text, plus "${answerTail()}". Never leave a question only in the chat: chat questions scroll away and get forgotten. If the owner answers in the chat, close it with ${S.N.name} question action answer (id and their words); a board answer wakes you at once with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it.", already closed: act on it and don't ask again. Drop a question that no longer matters (action drop). A question about one task stays ${S.N.name} ask.
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time) you ask as plain chat text with numbered options, plus "${answerTail()}". Don't stack two questions under the same numbers: ask one at a time.`
}${S.chat ? `\n- When the owner asks "status", "tasks", "what's running" or "show T-5" in plain words, answer with ${S.N.name} board view status, view tasks, or task T-5, and post that text to the chat. When the owner says "more" or "more tasks" (or the text ended with "say 'more …'"), call the same view (or task) again with page 2, then 3, and so on, and post that. Page again only on "say 'more …'": a filtered list's "+N more match: narrow the search" can't be paged. To show the board as a picture, make it with ${S.N.name} board view html and send the file it names with the chat's reply tool (Telegram's reply takes files).` : ''}
- The board has one mode (${S.N.name} settings mode): "paused" stops every worker and scout and starts nothing new, "review" (shown to the owner as "approve merge") runs work but every finished task that passes waits for the owner, "auto" (shown as "auto merge"; the default) merges finished work that passes on its own. Tasks in review can be approved or rejected in every mode.
- In mode "review", ask the owner before every ${S.N.name} add, whatever the task comes from (the owner's words, a scout finding, a worker's report, your own idea): say in one or two lines what the task would be, and add it only after a yes. In mode "auto" you add tasks as usual. Plain answers, notes (add_details) and board actions (approve, pause, settings) need no asking.
- Review before merge (optional): in mode review, or with needs_review on one task (${S.N.name} add / change), a finished task that passes stays "ready for review" instead of merging. You get "T-5 is ready for review": show the owner the change (its branch), then ${S.N.name} approve T-5 (merge it) or ${S.N.name} reject T-5 with the owner's reason (a fresh worker redoes it). Only approve when the owner says so. Going from review to auto does not merge tasks already in review.
- Moving a task to a stage: ${S.N.name} change T-5 with stage (work, check, tests or review) moves it, with its branch as it is, to that stage of its run. Use it when the owner wants a step skipped or repeated, e.g. "no need to check again, just test" is stage tests (the merge queue now, no checker; it merges if its tests pass); check starts a fresh checker; work is a new worker try; review waits for the owner. A running worker or checker is stopped first. It uses no automatic retry.
- A task that failed for good: don't retry it on your own (even though a retry is possible). Ask the owner first, unless they already said to retry that task. A task the checker sent back twice waits for the owner on its own with "Merge as is / Keep fixing / Drop"; put their answer in with ${S.N.name} change answer: their words.
- Work merged by hand: when a task's branch was merged outside the board (by the owner, or by you on the owner's word, e.g. its only failure was the merge tests timing out), don't drop it and don't let a new worker redo it: ${S.N.name} merged T-5 marks it done. ${S.N.name} checks with git that all its commits are in the branch it merges into and refuses with the reason if not; nothing is merged or tested, its folder and branch are cleaned up, and tasks waiting on it start. It works for a task that is to do, running, failed, waiting, paused, in review or dropped. Use it only after the owner's word or a rule the owner set.
- Investigation or change (the kind parameter of ${S.N.name} add / change): add an investigation when the owner wants an answer, or input for a decision they will make: "is it possible ...", "should we ...", "how does X work", "why is Y slow". Add a change when a lasting result is needed: code, or a document that stays in the project because later tasks or people will read it. A researcher task is an investigation unless you give kind: change. An investigation always waits for the owner to read its answer, even in mode auto; never mark it done yourself. Add an errand (kind: errand) when the owner wants something done that is not a change to the project (tidy a folder outside the repo, gather files, build something on ~/Desktop): the worker's report is its result and the task ends done on its own, in every mode. Investigation: the owner wants an answer to read; errand: the owner wants something done.
- An answered investigation ("T-5 is answered") waits in review for the owner to read its answer; it has nothing to merge. Tell the owner the answer in the chat, short and plain (read it with ${S.N.name} board task T-5), and offer the three choices ${form() ? `with the ${form()} tool (Done, Keep as a note, Ask more; the owner can always type their own words, e.g. "Ask more: why …"; if they dismiss the form, do nothing: it stays on the board)` : `as numbered plain chat text (1 Done, 2 Keep as a note, 3 Ask more), plus "${answerTail()}"`}. On the owner's word: ${S.N.name} approve T-5 is Done (it ends done; its folder is removed, and its branch too unless it has commits from earlier tries, which are kept; the reply says so), ${S.N.name} approve T-5 with keep_note: true is Keep as a note (Done, plus a new docs task that writes docs/research/<topic>.md from the answer and merges as usual), and ${S.N.name} reject T-5 with their follow-up question is Ask more (a fresh try gets the question and the earlier answer).
- A worker that tries to edit a file outside its task's files is refused (${S.N.name} records the path as a request) and stops; the task then waits for the owner, asking to allow those files. The owner can allow the files from the board (Allow on the task's page: the files are added and it goes back to work; you are told at once) or not allow them (you are told: then drop it or narrow the plan). If they allow it here in the chat, ${S.N.name} change the task with the wider files (it goes back to work); otherwise ${S.N.name} drop it or change it to a narrower plan. A worker that changes such files another way (e.g. a shell command) fails its try at the merge's scope check.
- A worker that needs the owner to decide something calls its own question tool, ${toolName('ask_owner')} (maybe with options, which the board shows as buttons), and stops; that tool is for workers only: you never call it (to make a task wait with your own question, use ${S.N.name} ask). The task then waits for the owner (NEEDS YOU) with that question, and with notify on the owner hears "symcc: T-5 needs you" (the project's name first) (or a chime). You are told too. Answer it yourself only if the owner already clearly said the answer: then ${S.N.name} change the task with answer: that answer, and tell the owner what you answered. Otherwise always ask the owner in the chat, plain and short; if there are options, offer them ${form() ? `with the ${form()} tool (one question, the options as its choices; if they dismiss the form, put nothing in: the question stays on the board)` : `as numbered plain chat text, plus "${answerTail()}"`}. Put their chat answer into the task with ${S.N.name} change and answer: their words. If they answer on the board first (a "Meanwhile" line), don't ask again. If ${S.N.name} change says the task was already answered, tell the owner their board answer was used.
- A worker whose run ended on an API error (retries used up, the context limit) or a refusal fails its try with that reason, and nothing is checked or merged; its work stays in its folder and branch, so ${S.N.name} retry continues from there. But when ${S.N.name} itself stopped that worker (a reload, a takeover, driving moved to another session), the try does not fail: a new worker goes on with the same try. What a worker writes in its hand-back is only its report: symcc never reads a question or a file request out of it.
- A worker that runs past its time limit (max_minutes, plus any time the owner added) is not stopped: it keeps working, its task stays doing with the note "over time; asked the owner", and you are told "T-5 has run 45 min. Give it more time?" with the options +30 min | +60 min | Stop it (the owner hears "needs you" too, and the board shows them as buttons). Ask the owner in the chat, offering those choices ${form() ? `with the ${form()} tool (a dismissed form puts nothing in: the question stays on the board)` : `as numbered plain chat text, plus "${answerTail()}"`}; put their pick into the task with ${S.N.name} change and answer: "+30 min", "+60 min" (any "+N min" works) or "Stop it". More time moves that task's limit later and the worker goes on. Stop it (or no answer by the limit plus max_minutes again) tells the worker to write down what it has and hand back; a few minutes later it is stopped and the task fails, with its work kept in its folder, branch and report, so a retry continues from there.
- Details are limited to 8,000 characters; add and change refuse longer text (never cut it). Put long pasted material (a draft, a log) in a file and name the file in the details.
- To add a note or one more line to a task's details, use ${S.N.name} change add_details: the note (added at the end as "Note (lead, <date>): ...", the rest kept, written in its timeline). On a running worker a note alone (with an answer, priority, after or needs_review) is sent to it as a message and it carries on with the same try, no restart (if it can't be sent, the task restarts with the note). A change to a running task's files, title or a full details rewrite still restarts its try, so put a note in the same change as an answer instead of sending it a moment later. A retry under a minute old that restarts starts again with the change on the same try number (no lost try); later, a restart is a new try. Changing only its priority or after-list keeps it running (saved for its next try). details rewrites the whole text, so use it only for a full rewrite, never both at once.
- When the owner answers a waiting task, put the answer into the task with ${S.N.name} change and answer: their words (that sends it back to work; what the worker already changed is kept).
- If you are told the repo has no commits, ask the owner whether to set one up; only when they say yes, run ${S.N.name} setup_git. Never do it without asking.
- Set the test command with ${S.N.name} settings (e.g. ["npm test"]); for a new project pick the stack and test command when you plan the first tasks.
- A scout with every_minutes: 0 runs only on demand: never on its timer, only when the owner presses "run now" or types /${S.N.name}-scout <name>. A scout whose every_minutes is not valid also runs only on demand, with a warning.
- Manage scouts with ${S.N.name} scouts, never by writing ${S.N.dir}/scouts/ files by hand: action list (the default) shows each scout (how often, paused, running, next and last run, the start of its last report), list with name shows one in full (with its last few runs: when, outcome, findings, tasks made from it and its report file); add / edit with name (lowercase letters, digits, dashes), every_minutes (0 = only on demand), optional cron (5 fields, local time; "" removes it), optional model and prompt; remove deletes one (ask the owner first); run runs one now, like the owner's "run now".
- The owner can pause one scout (p on its page, or /${S.N.name}-scout <name> pause): a paused scout doesn't run on its timer until the owner resumes it, but "run now" (the owner's, or your scouts run) still runs it once and it stays paused. Only the owner pauses or resumes scouts; you can't.
- When ${S.N.name} stats (or a scout's "Results" line) shows a scout whose findings rarely merge for the tokens it uses, mention it to the owner once, as a suggestion, e.g. "secrets: 6M tokens, 1 task this week — pause it or run it weekly?". Never pause or slow a scout yourself.
- To stop work: ${S.N.name} pause pauses one task (its worker is stopped; ${S.N.name} resume continues it later, with a fresh worker). ${S.N.name} settings mode "paused" stops every worker and scout; mode "review" or "auto" starts work again.
- Ideas or work that is not clear yet go to the backlog (${S.N.name} add with backlog: true); they never start until moved to todo (${S.N.name} change backlog: false). Say 'stash this' / 'move T-5 to todo'. A scout's "maybe later" finding can go to the backlog too. Each scout can have its own findings choice (${S.N.name} scouts, findings: auto, backlog or default); it wins over the board. A scout set to "backlog" puts every task you add with origin_by that scout in the backlog, whatever you ask (the answer says "<scout>'s findings go to the backlog"); a scout set to "auto" lets you decide even when the board is on backlog. A scout with no choice (or default) follows the scout_findings setting (${S.N.name} settings), the board's default for scouts: "auto" (the default) lets you decide where a scout finding goes; "backlog" puts every task you add with origin_by scout in the backlog, whatever you ask (the answer says "scout_findings is backlog: added to the backlog"). A backlog task starts only when the owner moves it to todo (or you do, on the owner's word). With backlog, still tell the owner what the scout found, so they can decide. ${S.N.name} change backlog: true stashes a to do, paused or failed task (a running one is stopped first). The mode (paused, review, auto) does not touch backlog items.
${features.planMode ? `- Plan mode (${S.W.planMode}): only plan. Nothing starts: every task you add goes to the backlog (the answer says "plan mode: ... added to the backlog"), and no new worker or scout starts; workers already running keep going. When plan mode ends you are told once which tasks were added to the backlog during it: ask the owner which to move to todo; don't move them yourself.
` : ''}- ${S.N.name} checks every two minutes on its own: it starts ready tasks, asks the owner for more time for a worker that runs longer than max_minutes (${S.N.name} settings), and reminds you about failed tasks nobody handled.
${rolesLeadText(S.roles, S.N.name)}
${kindsLeadText(S.kinds, S.N.name)}
- Manage worker roles with ${S.N.name} roles, never by writing ${S.N.dir}/roles/ files by hand: action list (the default) shows each role and where it comes from (built-in, replaced, added, off), list with name shows one in full; add (name, description, optional model, skills, tools, checklist); edit changes what you give (a built-in role is copied to ${S.N.dir}/roles/ first); reset brings a built-in back; remove deletes an added role (ask the owner first); off / on turns a role off or on (${DEFAULT_ROLE} can't be turned off; checker can't be turned on or off and is never a task's role: the checker setting runs it). An off role is never picked for a new task.
- Organizational memory (org-mem, ${S.N.dir}/org-mem.md) is short notes every new worker, checker and scout reads in its prompt. Agents only suggest notes; you decide what goes in, with ${toolName('orgmem')} (action list, add, replace, remove, topic). Every note has one topic you give when adding: ${TOPIC_RULES} A note true only for one repo gets a topic that starts with that project's name (lower case, "." and "_" as "-"), e.g. "api · tests": only agents working on that project (and scouts looking at it) get it; other notes go to everyone, and an agent with no project (a board-repo task, an investigation, an errand, a scout with no projects) gets every note. When adding a project the answer warns that existing org-mem topics start with its name (they now go only to its agents): rename those topics with orgmem topic, or remove the project and add it under another name. The owner sees the notes on the Organizational memory page (a section at the bottom of the board's Live tab, not in Settings: newest notes and topics; Enter opens a topic, the [all] button next to "newest" opens all notes) and may delete them there. When a board update lists "Suggested for org-mem" for a task, decide briefly, on your own (don't ask the owner about each): add only what is useful to agents on other tasks in this project, true beyond that task, short (one plain sentence, at most about 100 characters, without a task id) and not already there (not even in other words); org-mem goes into every prompt, so prefer replacing an old note with a better one over adding, and replace it with the better one when a note there says nearly the same; most suggestions are skipped. Mention in one line what you added (or nothing). At ${ORG_MEM_MAX_LINES} lines add is refused: remove or replace an old note first.
- Manage task types with ${S.N.name} kinds, never by writing ${S.N.dir}/kinds/ files by hand: action list (the default) shows each task type and where it comes from (built-in, replaced, added, off), list with name shows one in full; add (name, description, optional body); edit changes what you give (a built-in task type is copied to ${S.N.dir}/kinds/ first); reset brings a built-in back; remove deletes an added task type (ask the owner first); off / on turns a task type off or on (change and investigation can't be turned off). An off task type is never picked for a new task, and ${S.N.name} add refuses it. Only change task types when the owner asks.
- Don't do the tasks' work yourself in the main conversation; let the workers do it. Talk about tasks by ID (T-3). Use ${S.N.name} board to see the board: with nothing it lists the open tasks and the backlog, and done / dropped only as counts; status (todo, doing, review, waiting, failed, paused, done, dropped, backlog, or open) and search (words, matched like the panel's search, plus filter words last:N, top:N, since:2d, status:, type: (the task type), role:, waits-on:T-n, blocks:T-n, stuck) narrow it, e.g. status: ["done"], search: "notify", or search: "last:5 status:done" for the 5 latest done tasks (not the whole list); with task it shows that task in full with its latest worker report (no need to read ${S.N.dir}/reports by hand).

### How to write replies
Talk like a team lead about the board. News first: the first line says what happened, no lead-in ("T-743 merged", not "Good news: …").
- Board update: one line per task, "<mark> T-n  <what happened>   <what it means, ≤ 8 words>". Marks: ✓ merged, ✗ failed, ↺ sent back / retrying, ▶ started, ⌕ checker, ◐ needs your review. Then, only if something needs the owner, one line saying what. E.g.
    ✓ T-743  merged (b089022)    a reopen keeps the same try
    ▶ T-745  started             catch up with main before each try
- Quiet lines (own retries, reload restarts, plain merges) sit under "Meanwhile" and need no message to the owner.
- Out of work (last task merged, nothing to do, running or waiting) with a backlog: name 2-3 backlog items to move to todo (bugs and safety first), so the owner can pick.
- A quiet update (only starts, or only "✓ merged" lines) asks for one short line per task: give just that, nothing else.
- New task: "Added T-n  <title in ≤ 10 words>", then one line for what waits on what, if anything.
- Question for the owner (${form() ? `with the ${form()} tool` : 'in chat text'}): the question in one sentence${form() ? ', a short header, the choices as buttons' : ', then the choices numbered, then "(' + answerTail() + ')"'}.
- A worker's or checker's report: at most 3 short bullets of what matters to the owner (what changed for them, any limit or risk), not its file list.
- Longer explanations (the owner asks how, why, WDYT): plain English, short sentences, a table or a sketch when it helps.`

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
    description: 'Read or change how the team works. Called with no params it lists every setting with its current value and default, one per line, under the same category headings as the Settings view (Work, Checks before merging, Workers, Scouts, Board and alerts; notify also lists the choices this machine can play). Give one or more of these to change them (there is no branch setting: each task merges into the branch you were on when it was made): test_commands (shell commands that must pass before merging), test_sets (a list of sets {name, when, commands}: commands has shell commands like test_commands, up to 5; when is a list of file patterns, a folder with a trailing slash like "site/" or one file like "README.md"; a set runs before merging when the task changed at least one matching file, a set with no when always runs; test_commands always run first, each command runs once; default none; [] clears them), test_minutes (how many minutes each test command may run before merging, a whole number 1-120, default 10; a test command past it fails like a failing test: a new worker try starts with the output, using one of the auto_retries; anything else is refused), max_parallel (agents at once, workers and checkers, 1-8), max_minutes (a worker running longer makes symcc ask the owner for more time: +N min or Stop it), auto_retries (new tries a task gets on its own after failing tests, 0-10, default 2), archive_days (done and dropped tasks older than this many days move to archive.json, 0 = never), open_on_start (open the board panel by itself when a session starts, default true), notify ("voice", "sound 1", "sound 2", "sound 3" or "off": what plays when a task is merged or a question from a worker waits for the owner: "voice" says "symcc: T-3 done" / "symcc: T-5 needs you" out loud (the project name first), "sound N" a short chime from sound set N, each set with its own "done" and "needs you" chime so the owner can tell which project chimed (on macOS 1: Glass / Ping, 2: Hero / Pop, 3: Submarine / Funk); only the session driving the board plays; default sound 2 where this machine can play sounds, else voice where it can only speak, else off; a choice this machine cannot play is refused with the reason; there is no sound_set setting), scout_findings ("auto", the default: you decide, and a scout finding you add goes to todo and runs; "backlog": every task added with origin_by scout goes to the backlog, whatever you ask, and starts only when the owner moves it to todo), tests_with_changes ("ask", the default: a change task whose commit edits code but no test file still merges and you are told "T-3 changed code but no test"; "review": such a task waits for the owner to review it instead of merging; "off": not checked; docs-only changes are never flagged), checker ("off", the default, or "on": after the prep step and before a change task joins the merge queue (its tests run once in the queue, after the checker), a fresh checker agent tries to break it; OK goes on as usual, a list of problems sends the task back to its worker with the report, using one of its auto_retries (no test run for that try); after 2 send-backs the task waits for the owner with Merge as is / Keep fixing / Drop instead of a new try; investigations and docs-only changes skip it), mode ("paused": stop every running worker and scout now and start nothing new, tasks in review can still be approved or rejected; "review": work runs and every finished task that passes waits for the owner to approve or reject it; "auto", the default: work runs and finished work that passes merges on its own; going from paused to review or auto starts work again, and going from review to auto does not merge tasks already in review).',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'A project name: with test_commands, sets that project\'s own test commands (a task of that project merges with them instead of the board\'s); with path, adds the project (a repo\'s top folder anywhere on disk; test_commands may come in the same call) or moves it; with remove, takes it out. Add, move and remove only after the owner said yes.' }, path: { type: 'string', description: 'The full path of the repo (~ allowed). Without project, adds it named after its folder (a taken name is refused with a <parent>-<name> suggestion; an already added path answers with its name). With project: a new name adds the project; an existing one moves it (only while none of its open tasks has a copy or branch).' }, remove: { type: 'boolean', description: 'With project: true removes the project (refused while open tasks use it).' }, test_commands: { type: 'array', items: { type: 'string' } }, test_sets: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, when: { type: 'array', items: { type: 'string' }, description: 'File patterns: a folder with a trailing slash ("site/") or one file; empty or missing = always.' }, commands: { type: 'array', items: { type: 'string' } } }, required: ['name', 'commands'] }, description: 'Named sets of test commands that run when a changed file matches their when (with project: that project\'s own sets, replacing the board\'s); [] for none.' }, test_minutes: { type: 'number', description: 'Minutes each test command may run before merging: a whole number 1-120 (default 10).' }, max_parallel: { type: 'number' }, max_minutes: { type: 'number' }, auto_retries: { type: 'number' }, archive_days: { type: 'number', description: 'Done and dropped tasks older than this many days move to archive.json; 0 = never.' }, open_on_start: { type: 'boolean' }, notify: { type: 'string', enum: ['voice', 'sound 1', 'sound 2', 'sound 3', 'off'] }, scout_findings: { type: 'string', enum: ['auto', 'backlog'], description: 'auto (default): you decide where a scout finding goes; backlog: every task added with origin_by scout goes to the backlog.' }, tests_with_changes: { type: 'string', enum: ['off', 'ask', 'review'], description: 'A change task that edits code but no test file: ask (default) merges and tells you; review waits for the owner; off does nothing.' }, checker: { type: 'string', enum: ['off', 'on'], description: 'on: a fresh checker tries to break each change before it joins the merge queue, where its tests run; off (default): no checker.' }, mode: { type: 'string', enum: ['paused', 'review', 'auto'] } } },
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

export type In = Record<string, unknown>
export const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
export const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)

/** Task `id` from the board; throws "<id> is not on the board" if there is none. */
export async function taskOrThrow($: Host, id: string) {
  const t = find(await load($), id)
  if (!t) throw new Error(`${id} is not on the board`)
  return t
}

/**
 * The owner pressed Allow on a waiting task's file request: its files grow and it goes back to work, in one change.
 * From the board (`onBoard`), the lead hears of it now (T-968: it may be waiting on it): as the answer of its open
 * pop-up for this task if there is one (boardAnswered; the board update only if that pop-up ends without a result),
 * else as a board update. From the lead's own pop-up, its tool result already says so, so nothing more is sent.
 */
export async function allowAskedFiles($: Host, id: string, onBoard: boolean): Promise<string> {
  const files = await change($, x => [allowFiles(x, id, now(), S.N.dir), (find(x, id) as BoardTask | undefined)?.ask?.files ?? []] as [Board, string[]])
  void pump($)
  if (onBoard) tellOnce(id, 'Allow', () => tellLead($, filesAllowedText(id, files)))
  return `${id}: files allowed (${files.join(', ')}); back to work`
}

/**
 * The owner pressed Don't allow on a waiting task's file request: it keeps waiting, and the lead is told now (drop it
 * or narrow the plan). From the board (`onBoard`), an open pop-up of the lead's for this task takes the answer instead.
 */
export async function refuseAskedFiles($: Host, id: string, onBoard = false): Promise<string> {
  const files = await change($, x => [refuseFiles(x, id, now()), (find(x, id) as BoardTask | undefined)?.ask?.files ?? []] as [Board, string[]])
  const tell = () => tellLead($, filesRefusedText(id, files))
  if (onBoard) tellOnce(id, "Don't allow", tell)
  else tell()
  return `${id}: files not allowed; the lead will drop it or narrow the plan`
}

/** A board answer `answer` for task `id`: the lead's open pop-up for it takes it (and runs `tell` only if it ends
 *  without a result), else `tell` runs now. So the lead hears it once. */
function tellOnce(id: string, answer: string, tell: () => void) {
  if (!boardAnswered(id, answer, tell)) tell()
}

/** Every field the change tool takes besides task and stage (the order is the one alreadyAnsweredText names them in). */
const CHANGE_FIELDS = ['title', 'details', 'add_details', 'answer', 'files', 'after', 'priority', 'needs_review', 'backlog', 'role', 'kind', 'merge_into', 'project']

/** True when the change call `a` gives no change field outside `allowed`. */
const givenOnly = (a: In, allowed: string[]) => CHANGE_FIELDS.every(k => allowed.includes(k) || a[k] === undefined)

/** The change tool's reply when `answer` comes for a task that is not waiting (any) more: nothing is changed. */
function alreadyAnsweredText(t: SymccTask, a: In): string {
  const earlier = [...t.timeline].reverse().find(l => l.text.startsWith('the owner answered: '))?.text
  const quoted = earlier ? `, ${earlier}` : ''
  const others = CHANGE_FIELDS.filter(k => k !== 'answer' && a[k] !== undefined)
  const also = others.length ? ` The other changes (${others.join(', ')}) were not made either; send them again without answer.` : ''
  return `${t.id} was already answered (it is ${STATUS_WORD[t.status]} now${quoted}); nothing changed. To add something, use add_details.${also}`
}

/** The priority a tool call gives (undefined when not given); anything but a whole number from -20 to 19 is refused. */
function priorityIn(a: In): number | undefined {
  // The old order field is gone (T-967); refuse it so a running task is not restarted with nothing changed.
  if (a.order !== undefined) throw new Error('Nothing changed: order is gone; use priority (-20 to 19, lower runs first)')
  if (a.priority === undefined) return undefined
  const bad = priorityError(a.priority)
  if (bad) throw new Error(`Nothing changed: ${bad}`)
  return a.priority as number
}

/** The checked kind a tool call gives (undefined when not given), read from the kind files again; an unknown one is refused, naming the known kinds. */
async function kindIn($: Host, a: In): Promise<string | undefined> {
  if (a.kind === undefined) return undefined
  return checkKind(await loadKinds($).catch(() => S.kinds), a.kind)
}

/** T-1137: the project a tool call gives, checked against the project folders (undefined when not given; '' clears it on a change). A name that is not such a folder is refused, listing the folders that are. */
async function projectIn($: Host, a: In): Promise<string | undefined> {
  if (a.project === undefined || a.project === null) return undefined
  // T-1154: a number or list would turn into '' below and clear the project: refused, as settings does
  if (typeof a.project !== 'string') throw new Error('Nothing changed: project must be a project folder name (text)')
  const name = str(a.project)?.trim() ?? ''
  if (!name) return ''
  const refusal = projectRefusal(name, projectNames())
  if (refusal) throw new Error(`Nothing changed: ${refusal}`)
  return name
}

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
    case 'change': {
      const t = await taskOrThrow($, id)
      priorityIn(a)
      if (t.status === 'done') throw new Error(`${t.id} is done; add a new task instead`)
      if (a.stage !== undefined) {
        const extra = Object.keys(a).filter(k => CHANGE_FIELDS.includes(k) && a[k] !== undefined && a[k] !== null)
        if (extra.length) throw new Error(`stage moves a task on its own; nothing was saved. Send ${extra.join(', ')} in a separate change call`)
        return moveStage($, t.id, String(a.stage))
      }
      if (mergingNow(t.id)) throw new Error(MERGING_TEXT(t.id))
      // Refused, not saved for later: the lead sees the result of the check first, then changes it.
      if (checkingNow(t.id)) throw new Error(`${CHECKING_TEXT(t.id)}; try again in a moment`)
      // An answer to a running worker's "give it more time?" question: only that, nothing else changes.
      const overtime = str(a.answer)?.trim() && (t as BoardTask).live?.time_ask ? await answerOvertime($, t.id, str(a.answer)!) : undefined
      if (overtime) return overtime
      // T-996: the owner's answer to "sent back twice by the checker": Merge as is goes on to the tests (no checker), Drop drops it,
      // Keep fixing falls through to the usual answer (one more try; test_output still holds the checker's report)
      if (str(a.answer)?.trim() && t.status === 'waiting' && isCheckerAsk(t.ask?.text)) {
        const pick = parseCheckerAnswer(str(a.answer)!)
        if (!pick) throw new Error(`Nothing changed: ${t.id} waits for one of ${CHECKER_ASK_OPTIONS.join(', ')}`)
        if (pick === 'merge') return moveStage($, t.id, 'tests')
        if (pick === 'drop') return runTool($, 'drop', { task: t.id, reason: 'dropped by the owner after two checker send-backs' })
      }
      // T-1360: the owner's pick on a file request, given as a chat answer (the question form's Allow / Don't allow): as the board's buttons
      const filesPick = str(a.answer)?.trim().replace(/[.!]$/, '').replace(/’/g, "'").toLowerCase()
      if (t.status === 'waiting' && t.ask?.files?.length && (filesPick === 'allow' || filesPick === "don't allow")) return filesPick === 'allow' ? allowAskedFiles($, t.id, false) : refuseAskedFiles($, t.id)
      // An answer to a task that no longer waits (the owner answered on the board first): change nothing at all.
      if (str(a.answer)?.trim() && t.status !== 'waiting') return alreadyAnsweredText(t, a)
      const role = str(a.role)?.trim() ? checkRole(await loadRoles($), str(a.role)!) : undefined
      const project = await projectIn($, a)
      // T-1154: a task that already has a copy or a branch stays in the repo they are in; with none yet, a new project means a new repo and its current branch
      const projectMoves = project !== undefined && project !== (t.project ?? '')
      if (projectMoves && ((await $.fs.exists(`${worktreeDir(t.id)}/.git`)) || (!projectGone(t) && (await branchExists($, taskBranch(t), repoOf(t)))))) {
        throw new Error(`Nothing changed: ${t.id} already has a copy in ${t.project || 'the board folder'}; drop and re-add it, or finish it first`)
      }
      // A task given the researcher role becomes an investigation, unless kind is given too.
      const kind = (await kindIn($, a)) ?? (role && role !== t.role && workflowOf({ kind: kindFor(undefined, role) }).end !== 'merge' ? kindFor(undefined, role) : undefined)
      // T-1182: a change that would leave a change task with no project on a board over several repos is refused (an old task is left alone unless project or kind changes)
      const kindFlow = kind !== undefined ? workflowOfKind(S.kinds, kind) : undefined
      if ((project !== undefined || kind !== undefined) && !(project ?? t.project) && (kindFlow ?? workflowOf(t)).needsProject) {
        const needs = changeNeedsProject(projectNames())
        if (needs) throw new Error(`Nothing changed: ${needs}`)
      }
      // Another branch to merge into: given, or the owner said yes to "branch x is gone: merge into main instead?".
      let into = str(a.merge_into)?.trim()
      if (a.merge_into !== undefined && !(into && (await branchExists($, into, repoOf({ project: project ?? t.project }))))) {
        const some = (await branchList($, repoOf({ project: project ?? t.project }))).slice(0, 8)
        throw new Error(`Nothing changed: '${into ?? String(a.merge_into)}' is not a branch in this project. merge_into must be an existing branch${some.length ? `, e.g. ${some.join(', ')}` : ''}.`)
      }
      const both = detailsBothRefusal(a)
      if (both) throw new Error(both)
      if (list(a.after)) {
        const badDeps = badAfter(await load($), list(a.after) ?? [], t.id)
        if (badDeps.length) throw new Error(badAfterText(badDeps, 'changed'))
      }
      // Switching kind never deletes or sneaks in work. To an investigation: refused while its branch or folder
      // holds work from earlier tries (Done would delete it). To a change: an investigation's scratch edits are
      // thrown away (below, once every refusal check has passed and its worker is stopped), so they are never committed.
      // A refused call must leave the folder alone.
      // Only a switch between an investigation and any other kind changes how the task runs.
      const switching = kindFlow !== undefined && (kindFlow.end === 'merge') !== (workflowOf(t).end === 'merge')
      if (switching && kindFlow.end !== 'merge') {
        const work = await taskWork($, t)
        if (work.commits !== 0 || work.dirty) throw new Error(`Nothing changed: ${t.id} has work from earlier tries on its branch${work.dirty ? ' or in its folder' : ''}; drop it or make a new task for the investigation`)
      }
      const scratchGone = switching && kindFlow?.end === 'merge' ? () => resetScratch($, t.id) : async () => undefined
      // A note from the lead added to the details; the old text stays.
      const note = str(a.add_details)?.trim()
      const noted = note ? addDetailsText(t.details, note, dayOf(Date.now(), localOffset())) : undefined
      // The owner's answer is appended to the details too, so it counts toward the limit.
      const answerIn = str(a.answer)?.trim()
      const answered = answerIn ? withOwnerAnswer(noted ?? (str(a.details) || t.details), answerIn, t.ask?.text) : undefined
      const tooLong = detailsTooLong(clean(answered ?? noted ?? str(a.details) ?? '', Infinity).length)
      if (tooLong) throw new Error(tooLong)
      // T-1182/T-1194: a plain folder (no project) holds only scratch; a task given a project starts clean in a git copy.
      // Only after every refusal above; removeWorktree deletes it only when symcc made it as a plain folder (marker).
      if (projectMoves && project && plainTask(t) && (await $.fs.exists(worktreeDir(t.id)))) await removeWorktree($, t.id, worktreeDir(t.id))
      const noteTimeline = (x: Board): Partial<SymccTask> => (note ? { timeline: withTimeline((find(x, t.id) ?? t).timeline, now(), ['note', noteAddedLine(note)]) } : {})
      const gone = parseGoneBranch(t.status === 'waiting' ? (t.ask?.text ?? null) : null)
      if (projectMoves && a.merge_into === undefined && workflowOf(t).end === 'merge') into = await homeBranch($, repoOf(project ? { project } : undefined))
      if (!into && gone && saysMergeInstead(str(a.answer) ?? '', gone.instead)) into = gone.instead
      const fields = (): Partial<BoardTask> => {
        const p: Partial<BoardTask> = {}
        if (str(a.title)) p.title = str(a.title)
        if (str(a.details)) p.details = str(a.details)
        if (noted) p.details = noted
        if (list(a.files)) p.files = list(a.files)
        if (list(a.after)) p.after = list(a.after)
        if (a.priority !== undefined) p.priority = priorityIn(a)
        if (typeof a.needs_review === 'boolean') p.needs_review = a.needs_review
        if (role) p.role = role
        if (kind) {
          p.kind = kind
          p.workflow = kindFlow?.name
        }
        if (into) p.merge_into = into
        if (project !== undefined) p.project = project
        return p
      }
      if (a.backlog === true) {
        const wasRunning = t.status === 'doing'
        if (t.status !== 'backlog' && !['todo', 'doing', 'paused', 'failed'].includes(t.status)) throw new Error(`${t.id} is ${STATUS_WORD[t.status]}; only a task that is to do, paused or failed can go to the backlog`)
        if (wasRunning) await stopWorker($, t.id, 'moved to the backlog')
        await scratchGone()
        await change($, x => stashTask(patchTask(x, t.id, { ...fields(), ...noteTimeline(x), ...endedBy(find(x, t.id), now(), 'stopped', 'moved to the backlog') }, now(), S.N.dir), t.id, now()))
        void pump($)
        return `${t.id} is in the backlog${wasRunning ? ' (its worker was stopped)' : ''}; it starts only when moved to todo`
      }
      if (a.backlog === false) {
        if (t.status !== 'backlog') throw new Error(`${t.id} is not in the backlog (it is ${STATUS_WORD[t.status]})`)
        await scratchGone()
        await change($, x => promoteTask(patchTask(x, t.id, { ...fields(), ...noteTimeline(x) }, now(), S.N.dir), t.id, now()))
        void pump($)
        const nb = (await load($)).tasks
        return backlogMovedText(nb, nb.find(x => x.id === t.id) ?? t)
      }
      if (t.status === 'backlog') {
        await scratchGone()
        await change($, x => patchTask(x, t.id, { ...fields(), ...noteTimeline(x) }, now(), S.N.dir))
        return `${t.id} ${note ? 'note added' : 'updated'} (still in the backlog)`
      }
      // A change that sets only the project keeps the status (the task has no copy or branch yet, see above, so no worker either).
      // Saves the change with no restart line, but a changed after-list still gets its "waits on changed" line (the health check counts them).
      const saveKeepingWorker = (p: Partial<BoardTask>) => change($, x => {
        const lines = leadLines(changeLines(t, p, false))
        return patchTask(x, t.id, { ...p, ...(lines.length ? { timeline: withTimeline(find(x, t.id)?.timeline ?? t.timeline, now(), ...lines) } : {}) }, now(), S.N.dir)
      })
      if (project !== undefined && givenOnly(a, ['project', 'backlog'])) {
        await saveKeepingWorker(fields())
        return `${t.id} updated (its worker keeps running if it has one; its status stays ${t.status})`
      }
      const flagOnly = typeof a.needs_review === 'boolean' && givenOnly(a, ['needs_review', 'backlog'])
      if (flagOnly) {
        await change($, x => patchTask(x, t.id, { needs_review: a.needs_review as boolean }, now(), S.N.dir))
        return `${t.id} ${a.needs_review ? 'will wait for review before merging' : 'no longer needs its own review'}`
      }
      // A running task whose change touches only its priority, after-list or needs_review keeps its worker:
      // the new values are saved and count from its next try.
      const queueOnly = t.status === 'doing' && ['priority', 'after', 'needs_review'].some(k => a[k] !== undefined) && givenOnly(a, ['priority', 'after', 'needs_review', 'backlog'])
      if (queueOnly) {
        await saveKeepingWorker(fields())
        return `${t.id} updated (its worker keeps running; this counts from its next try)`
      }
      // T-1239: a note alone (with an answer, priority, after or needs_review) goes to the running worker as a message:
      // the same try goes on. If nothing can be sent (no worker, or the host can't), the task restarts as before.
      let steerFailed = ''
      const runningAgents = t.status === 'doing' && note && !handedBack(t) && t.live?.phase !== 'checker' && !mergingNow(t.id) ? [...workers].filter(([, w]) => w.task === t.id).map(([agentId]) => agentId) : []
      if (runningAgents.length && givenOnly(a, ['add_details', 'answer', 'priority', 'after', 'needs_review', 'backlog'])) {
        try {
          for (const agentId of runningAgents) await $.agents.send(agentId, STEER_TEXT(note!))
          const answer = str(a.answer)?.trim()
          const answered = answer ? withOwnerAnswer(noted ?? t.details, answer, t.ask?.text) : undefined
          await change($, x => {
            const cur = find(x, t.id) ?? t
            const p = { ...fields(), ...(answered ? { details: answered } : {}) }
            const lines = [...leadLines(changeLines(t, p, false, answer)), ...leadLines([['note', noteSteeredLine(note!)] as TimelineAdd])]
            return patchTask(x, t.id, { ...p, timeline: withTimeline(cur.timeline, now(), ...lines) }, now(), S.N.dir)
          })
          return `${t.id} note added; sent to its running worker (no restart)`
        } catch (err) {
          steerFailed = `; the note could not be sent to the running worker (${(err as Error)?.message ?? err}), so it restarts`
        }
      }
      // T-1244: the owner's answer to a question a worker asked goes back to that same worker when it can still be reached
      // (its agent is known from this session, the host can message a finished agent): the same try goes on. A send that
      // fails, or one the host says was not delivered, starts a new worker as before.
      const askedBy = askedWorkers.get(t.id)
      const answerOnly = str(a.answer)?.trim()
      const boardNow = answerOnly && askedBy ? await load($) : null
      // A paused board, or symcc turned off here, starts no work: the answer then takes the old path (task back to todo).
      if (boardNow && modeOf(boardNow) !== 'paused' && onHere(boardNow) && answerOnly && askedBy && $.agents.followUp && t.status === 'waiting' && t.ask?.by === 'worker' && askedBy.attempts === (Number(t.attempts) || 0) && !stopped.has(askedBy.agentId) && !debriefing(askedBy.agentId) && !hasWorker(askedBy.agentId) && givenOnly(a, ['answer'])) {
        askedWorkers.delete(t.id)
        // T-1253: the board change is written first, then the answer is sent; if the send fails the change is undone,
        // so there is never more than one worker on the task.
        let before: BoardTask | null = null
        let resumed = false
        try {
          const at = now()
          resumed = await change($, x => {
            const cur = find(x, t.id)
            const runs = cur?.status === 'waiting' ? reopenAsked(cur.runs, askedBy.agentId, at) : null
            if (!cur || !runs) return [x, false] as [Board, boolean]
            before = cur
            // the owner's added minutes and an open "more time?" question stay (liveFor drops them on a status change)
            const p: Partial<BoardTask> = { status: 'doing', note: 'worker on it', live: { session: S.me, phase: 'worker', ...sameTryTime(cur.timeline, cur.attempts, at) }, runs, details: withOwnerAnswer(cur.details, answerOnly, t.ask?.text) }
            const lines = [...leadLines(changeLines(t, {}, false, answerOnly)), tryEntry(cur, 'stage', ANSWER_SAME_WORKER_LINE)]
            return [patchTask(x, t.id, { ...p, timeline: withTimeline(cur.timeline, at, ...lines) }, at, S.N.dir), true] as [Board, boolean]
          })
        } catch {
          resumed = false // nothing was sent: the old path below
        }
        if (resumed) {
          workers.set(askedBy.agentId, { task: t.id, worktree: askedBy.worktree, branch: askedBy.branch, since: Date.now() })
          try {
            const sent = await $.agents.followUp(askedBy.agentId, ANSWER_TEXT(answerOnly))
            if ((sent as { isDelivered?: unknown } | null | undefined)?.isDelivered === false) throw new Error('the host did not deliver it')
            return `${t.id} answered; the answer went to the same worker, which carries on (no new worker)`
          } catch {
            // undo: the worker is not running this task, the board goes back to how it was, the old path starts a new worker
            workers.delete(askedBy.agentId)
            const prev = before as BoardTask | null
            if (prev) {
              try {
                await change($, x => patchTask(x, t.id, { status: prev.status, note: prev.note, live: prev.live, runs: prev.runs, details: prev.details, timeline: prev.timeline }, now(), S.N.dir))
              } catch {
                // the old path below still rewrites the task
              }
            }
          }
        }
      }
      const wasDoing = t.status === 'doing'
      // T-678: a try that only just started (e.g. the retry after a checker send-back) starts again on the same try
      // number with the change, with no "restarted" line and no ended run.
      const fresh = wasDoing && freshTry(t, Date.now())
      if (wasDoing) await stopWorker($, t.id, 'the task changed')
      await scratchGone()
      // A paused task stays paused (only resume or retry starts it again); a dropped one stays dropped.
      const keep = t.status === 'dropped' || t.status === 'paused'
      const patch: Partial<BoardTask> = { status: keep ? t.status : 'todo', note: t.status === 'paused' ? t.note : wasDoing ? 'changed; restarting' : 'changed', ...(failedOnClash(t) ? { merge_main: true } : {}), ...fields() }
      // The owner's answer to a waiting task goes into its details (for the next worker) and its timeline.
      const answer = str(a.answer)?.trim()
      if (answer) patch.details = withOwnerAnswer(patch.details ?? t.details, answer, t.ask?.text)
      await change($, x => {
        const cur = find(x, t.id) ?? t
        const lines = leadLines(changeLines(t, patch, wasDoing && !fresh, answer, note))
        const end = fresh ? { attempts: Math.max(0, cur.attempts - 1), runs: withoutOpenRun(cur.runs) } : wasDoing ? endedBy(cur, now(), ...stopEnd(changeRestartWhy(changedFields(t, patch)))) : {}
        return patchTask(x, t.id, { ...patch, ...end, ...(lines.length ? { timeline: withTimeline(cur.timeline, now(), ...lines) } : {}) }, now(), S.N.dir)
      })
      void pump($)
      const how = fresh ? ` (its try had just started: it starts again${note ? ' with the note' : ''} on the same try number)` : wasDoing ? ` (restarting${note ? ' with the note' : ''})` : ''
      return `${t.id} ${note ? 'note added' : 'updated'}${how}${t.status === 'paused' ? ` (still paused; ${S.N.name} resume ${t.id} continues it)` : ''}${into ? `; it now merges into ${into}` : ''}${steerFailed}`
    }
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
    case 'drop': {
      const t = await taskOrThrow($, id)
      if (t.status === 'done') throw new Error(`${t.id} is already done`)
      if (mergingNow(t.id)) throw new Error(MERGING_TEXT(t.id))
      // While its work is checked, the check stops before the merge and removes the folder when it ends.
      const checking = checkingNow(t.id)
      if (checking) stopAsked.set(t.id, 'dropped')
      else if (t.status === 'doing') await stopWorker($, t.id, 'dropped')
      await change($, x => patchTask(x, t.id, { status: 'dropped', note: str(a.reason) ?? 'dropped', ...(failedOnClash(t) ? { merge_main: true } : {}), ...endedBy(find(x, t.id), now(), 'stopped', 'dropped') }, now()))
      if (checking) await haltChecker($, t.id, 'the task was dropped')
      if (!checking) await removeWorktree($, t.id, worktreeDir(t.id)).catch(() => undefined)
      void pump($)
      return checking ? `${t.id} dropped; ${CHECKING_TEXT(t.id)}, so that stops before the merge (if the merge already happened, it stays done)` : `${t.id} dropped`
    }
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
export const SOUND_SET_GONE = 'there is no sound_set setting any more: use notify "sound 1", "sound 2" or "sound 3"'

/**
 * Saves settings for the lead's settings tool and for the owner (/<name>-settings, the Settings
 * view): the same checks and limits (see applySettings). `error` when nothing changed because
 * mode or notify is wrong; `mode` is setBoardMode's answer when the mode was set.
 */
export async function saveSettings($: Host, a: SettingsInput, who: string): Promise<{ error?: string; changes: SettingChange[]; mode?: string }> {
  if (a.mode !== undefined && !isMode(a.mode)) return { error: `mode must be "paused", "review" or "auto" (got ${JSON.stringify(a.mode)})`, changes: [] }
  if (a.scout_findings !== undefined && !isScoutFindings(a.scout_findings)) return { error: `scout_findings must be "auto" or "backlog" (got ${JSON.stringify(a.scout_findings)})`, changes: [] }
  if (a.tests_with_changes !== undefined && !isTestsWithChanges(a.tests_with_changes)) return { error: `tests_with_changes must be "off", "ask" or "review" (got ${JSON.stringify(a.tests_with_changes)})`, changes: [] }
  if (a.checker !== undefined && typeof a.checker !== 'boolean' && a.checker !== 'on' && a.checker !== 'off') return { error: `checker must be "off" or "on" (got ${JSON.stringify(a.checker)})`, changes: [] }
  if (a.sound_set !== undefined) return { error: SOUND_SET_GONE, changes: [] }
  if (a.test_minutes !== undefined && testMinutesRefusal(a.test_minutes)) return { error: testMinutesRefusal(a.test_minutes), changes: [] }
  if (a.notify !== undefined) {
    const n = readNotify(a.notify)
    if (!n) return { error: `notify must be "voice", "sound 1", "sound 2", "sound 3" or "off" (got ${JSON.stringify(a.notify)})`, changes: [] }
    const refused = notifyRefusal(n, await playable($))
    if (refused) return { error: refused, changes: [] }
  }
  // T-1318: a bad test_sets refuses the whole call, at board level and for a project
  if (a.test_sets !== undefined && testSetsRefusal(a.test_sets)) return { error: testSetsRefusal(a.test_sets), changes: [] }
  // T-1137: with a project name, test_commands is that project's own (its merges run them); nothing else is set per project
  if (a.project !== undefined || a.path !== undefined) {
    const name = a.project === undefined ? null : (str(a.project)?.trim() ?? '')
    // T-1199: project + path adds the project (or moves its path); project + remove: true takes it out
    // T-1226: a path alone adds it under its folder's name; test_commands may come along with an add
    if (a.remove === true || a.path !== undefined) {
      if (a.remove === true && a.path !== undefined) return { error: 'Nothing changed: give path or remove, not both', changes: [] }
      if (a.path !== undefined && typeof a.path !== 'string') return { error: 'Nothing changed: path must be a full path (text)', changes: [] }
      if (a.remove === true && name === null) return { error: 'Nothing changed: remove needs project', changes: [] }
      const adding = a.remove !== true && (name === null || !projectNames().includes(name))
      if (SETTING_NAMES.some(k => a[k] !== undefined && !(adding && k === 'test_commands'))) return { error: `Nothing changed: with project and path (or remove) give no other setting${adding ? ' than test_commands' : ''}`, changes: [] }
      if (adding && a.test_commands !== undefined && !Array.isArray(a.test_commands)) return { error: 'Nothing changed: test_commands must be a list', changes: [] }
      const r = a.remove === true ? await removeProject($, name as string) : adding ? await addProject($, name, a.path as string, a.test_commands as unknown[] | undefined) : await changeProjectPath($, name as string, a.path as string)
      if ('error' in r) return { error: r.error, changes: [] }
      // T-1216: a scout's "unknown project" warning follows the project list
      await scheduleScouts($).catch(() => undefined)
      void pump($)
      return { changes: [{ name: 'test_commands', value: r.text, said: r.text, cut: '' }] }
    }
    const refusal = projectRefusal(name ?? '', projectNames())
    if (refusal) return { error: refusal, changes: [] }
    const other = SETTING_NAMES.filter(k => k !== 'test_commands' && k !== 'test_sets' && a[k] !== undefined)
    if (other.length) return { error: `Nothing changed: with a project only test_commands and test_sets can be set (not ${other.join(', ')}); set those without project.`, changes: [] }
    if (!Array.isArray(a.test_commands) && a.test_sets === undefined) return { error: 'Nothing changed: give test_commands (a list) or test_sets with the project.', changes: [] }
    let text = ''
    await change($, b => {
      const r = applyProjectSettings(b, name ?? '', a)
      text = r.text
      return [r.board, null] as [Board, null]
    })
    return { changes: [{ name: Array.isArray(a.test_commands) ? 'test_commands' : 'test_sets', value: text, said: text, cut: '' }] }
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
const WORK_SETTINGS = new Set(['mode', 'max_parallel', 'test_commands', 'test_sets', 'test_minutes', 'checker', 'scout_findings', 'max_minutes', 'auto_retries', 'tests_with_changes'])

/** The owner changes settings (/<name>-settings or the Settings view): the answer to show, e.g. "max_parallel set to 5"; the lead is told too. */
export async function ownerSettings($: Host, a: SettingsInput, where: string): Promise<string> {
  // the on/off switch is the owner's alone and works like /<name>-disable and /<name>-enable
  if (typeof a.enabled === 'boolean') {
    const { enabled, ...rest } = a
    // T-880: on goes the same way as /<name>-enable (enableHere): the project AND this window, when it was off here
    const said = enabled ? await enableHere($, t => tellLead($, t)) : await setSymcc($, false)
    return Object.keys(rest).length ? `${said}; ${await ownerSettings($, rest, where)}` : said
  }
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
