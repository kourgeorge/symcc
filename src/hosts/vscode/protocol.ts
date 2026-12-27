// What the board's webview draws and sends: the panel view serve works out from the board (./view.ts), and the
// messages between the webview and serve (./board.ts), which pass through the editor extension unread. Internal: serve
// and the webview ship together, so these change freely; what the extension relies on is ./contract.ts. Plain data
// only: the webview bundle imports this file too, so nothing here may pull in the engine.
import type { SdkImage, SdkModel, SdkModelInfo } from './sdk'
import type { BoardPage, EngineState, ExtensionToWebview, Provider, ProviderModel, WebviewToExtension } from './contract'
import type { ProviderCheckStep } from './providers'

export type { BoardPage, EngineState } from './contract'
export type ChatImage = SdkImage
export type LeadModel = SdkModel
export type ModelInfo = SdkModelInfo

export type PanelMode = 'paused' | 'review' | 'auto'

/** The worker's self-reported outcome on a try (purely informational; never drives status or actions). */
export type PanelReportResult = 'done' | 'partial' | 'blocked'

/** A task's stations, as the Live tab draws them (src/engine/core/live.ts LiveStation). */
export type PanelStation = 'work' | 'check' | 'queue' | 'tests' | 'you' | 'done'

/**
 * T-1888: one stage from core's single stage list (src/engine/core/stages.ts LANE_STAGES): its word, and the names over
 * the Now lanes' tracks widest first ("work✧", "wrk✧", "w✧"; ✧ where an agent works). The webview keeps no copy.
 */
export type PanelStage = { id: PanelStation; label: string; names: string[]; agent: boolean }

/**
 * T-1907: a task's stages as core works them out (its path: work → check → queue → tests → you → done, with check only
 * when the checker is on, you only when it needs review; an investigation work → done) and `at`, the place of the
 * stage it is at. The task page draws these when the task has no live lane; the webview keeps no stage list of its own.
 */
export type PanelTrack = { stations: PanelStation[]; at: number }

export type PanelActionId = 'approve' | 'reject' | 'done' | 'analyze' | 'keep-note' | 'ask-more' | 'retry' | 'run-now' | 'drop' | 'pause' | 'resume' | 'show-changes' | 'to-todo' | 'merge-now'

/** A button on a card or a task row; `ask` set: it needs the owner's words first (that text is its box's hint).
 *  `group` (T-1918): its group in the task page header's button line, core's (taskActions: main, task, danger, page). */
export type PanelAction = { id: PanelActionId; label: string; primary?: boolean; ask?: string; group?: 'main' | 'task' | 'danger' | 'page' }

/** T-1918: what a task asks the owner (core's taskAsks): the question, and its answer buttons in core's order (answerChoices:
 *  Allow / Don't allow / Answer…, the worker's options and Answer…, or +30 min / +60 min / Stop it…); [] only a text box. */
export type PanelAsks = { text: string; choices: string[] }

export type PanelFile = { file: string; added: number; removed: number }

/** A change's size in the board's words, in pieces ("merged 1a2b3c4 · 25 files · +539 −3,722", src/engine/core/page-header.ts
 *  sizeSegs); `tone` marks the lines added and removed. */
export type PanelSize = { text: string; tone?: 'added' | 'removed' }[]

/** One thing that needs the owner: a board question (Q-3), or a task that asks, waits for review or failed. */
export type PanelNeed = {
  id: string
  kind: 'question' | 'asks' | 'files' | 'time' | 'review' | 'answer' | 'failed'
  /** the card's heading: the question, or the task's title */
  title: string
  /** the line under it: what it is about, in a few words */
  meta: string
  /** more words when there are any: why it failed, the investigation's answer, the files asked for */
  text?: string
  sinceMs?: number
  /** answer buttons; the last one may be "Answer…" (a box for the owner's own words) */
  choices: string[]
  /** T-1794: the owner may tick several choices and send them together ("A, B, C") */
  multiSelect?: true
  actions: PanelAction[]
  files?: PanelFile[]
  /** the worker's informational self-reported outcome, when set on the task */
  reportResult?: PanelReportResult
}

/**
 * T-1930: a question for the owner as a card in the chat, at the time it was asked (`atMs`): an open one is the very need
 * Needs you shows (same id, words, choices and actions, answered with the same message); a closed one (`said` set:
 * "answered: Yes") has no choices or actions left. `tasks`: the task it is about, for its chip.
 */
export type PanelChatAsk = { key: string; atMs: number; need: PanelNeed; tasks?: string[]; said?: string }

export type PanelLane = {
  id: string
  title: string
  kind: string
  stations: PanelStation[]
  /** where it is now: an index into stations */
  at: number
  skipped: PanelStation[]
  sinceMs?: number
  tryNo: number
  tries: number
  tokens?: number
  /** T-1789: the place in the queue ("#2", only while queued) */
  place?: number
  /** that second line as core's laneLines draws it ("try 4/4 · ⏱ 41m · ⌀ 7.3M (7.6×median) · worker 5.4M · checker 1.9M · ⌕ × 2  bug");
   *  T-1792: on a merged lane without its "merged 3m ago" (the client draws the time) and ending with its size ("try 1/1 · ⌀ 1.2M · +539 −3,722  bug") */
  meta?: PanelSeg[]
  /** T-1792: the tasks waiting on it, as the Live tab hangs them under its lane (core's liveTrains and trainRows): each
   *  one's id and depth (1, 2, 3) and its row in the board's words ("└─◇ T-713 Task files: no si…  waits  + also T-690"),
   *  then one "└─ +N more waiting" row (no id) for the rest past TRAIN_DEPTH levels or TRAIN_MAX trains */
  waiting?: PanelTrain[]
  /** an agent works on it now */
  agent: boolean
  /** T-1907: core's word for the stage it runs at now ("work", "check", "tests", "queue"), set only while an agent works on
   *  it, its tests run or it merges; the running-agents strip shows a row for each lane that has it */
  running?: string
  /** T-1951: core's icon of that stage, set with `running` (Claude Code's band icons: "▶" worker, "✎" prep, "⌕" checker,
   *  "⧗" queue, "⊛" tests, "⇢" merging); the strip draws it before the task's id */
  icon?: string
  /** the id of the agent on its try now (its steps come as step messages) */
  agentId?: string
  /** set on a lane whose task merged a moment ago */
  doneMs?: number
  /** a merged lane's change size: the lines added and removed ("+539 −3,722") */
  size?: PanelSize
  /** the worker's informational self-reported outcome, when set on the task */
  reportResult?: PanelReportResult
}

/** T-1792: a row under a running lane: a task waiting on it (`id`, at `depth`), or the "+N more waiting" row (no id).
 *  T-1956: a task's row also carries its `title` uncut (the client cuts it to the panel) and `state`, core's words
 *  after the title ("waits", "+ also T-690"), drawn at the row's right edge; `segs` stays core's whole line. */
export type PanelTrain = { id?: string; depth: number; segs: PanelSeg[]; title?: string; state?: PanelSeg[] }

/** Status of a referenced prerequisite task (including archived done or missing tasks not in PanelView.tasks). */
export type PanelDepStatus = PanelTask['status'] | 'missing'

/** Minimal metadata for a referenced prerequisite in `PanelTask.after`, so finished/archived/missing prerequisites stay distinguishable. */
export type PanelDepRef = {
  status: PanelDepStatus
  title?: string
}

/** T-1996: a task's dependency facts, engine core's (core/dep-facts.ts depFacts): `loop` the lowest id of the loop it is
 *  part of (the same for every task in that loop); `stuck` the task up its chain that holds it back (`loop`: that one is
 *  in a loop); `held` the ids in its after list whose state keeps it from starting on its own. */
export type PanelDepFacts = { loop?: string; stuck?: { id: string; status: PanelDepStatus; loop: boolean }; held?: string[] }

/** T-2036: an older day's done tasks, as ids into the view's `tasks` (each task is sent once) */
export type PanelDoneDay = { day: string; label: string; ids: string[] }

/** T-1917: a piece of a Details row's value, in core's colour name (details.ts Seg: 'success', 'inactive', 'ide', …). */
export type PanelDetailSeg = { text: string; color: string; bold?: boolean; italic?: boolean }
/**
 * T-1953: a done task's Changes section, core's words: its heading ("Changes (4 files, merged e0b0271)"), one row per
 * file (name, +added -removed or "binary"), the hint under them; `gone`: git no longer has its commits (`note` says so);
 * `unread`: not read from git yet (the page asks with merged-read)
 */
export type PanelTaskChanges = { title: string; rows: { file: string; segs: PanelDetailSeg[] }[]; hint: string; note?: string; gone?: boolean; unread?: boolean }
export type PanelDetailRow = { label: string; segs: PanelDetailSeg[] }

/** T-1917: one point of the task's branch picture (core's TaskBranchPoint), oldest first. */
export type PanelBranchPoint = { kind: 'main' | 'own' | 'catch' | 'merged'; sha: string; try?: string; label?: string }
/** T-1917: the task's Branch section: core's title line (taskBranchTitle) and its picture as data (taskBranchGraph). */
export type PanelTaskBranch = { title: string; into: string; tip: string; fork?: string; points: PanelBranchPoint[]; dim: boolean; empty?: string }

export type PanelTask = {
  id: string
  title: string
  status: 'backlog' | 'todo' | 'doing' | 'paused' | 'waiting' | 'review' | 'failed' | 'done' | 'dropped'
  /** the status as the owner reads it ("running", "ready for review") */
  word: string
  /** T-1916: its row's time cell, core's words (view-task.ts rowStateOf): a running task's time as Claude Code's Tasks list
   *  has it (rowCell, "12m"), its merge-queue place as its Now lane has it ("#2"); absent for a task not running */
  rowState?: string
  kind: string
  role: string
  attempts: number
  /** T-1945: its page's state line, core's taskStateGroups as Claude Code's task page has it: groups of pieces in core's
   *  colour names ("▶ doing · test · ⏱ 11m", "change · general · try 1/3", "♟ from you"), drawn with a gap between groups */
  state?: PanelDetailSeg[][]
  updatedMs?: number
  note?: string
  details?: string
  /** what the whole task has done so far, from its worker's latest "Done:" line */
  done?: string
  /** the worker's informational self-reported outcome (`done` / `partial` / `blocked`) */
  reportResult?: PanelReportResult
  /** task IDs this task waits on */
  after?: string[]
  /** task IDs waiting on this task */
  blocks?: string[]
  /** status (and title when known) for each prerequisite in `after`, including finished/archived or missing tasks */
  afterInfo?: Record<string, PanelDepRef>
  /** T-1996: its dependency facts, engine core's; absent when it has none */
  depFacts?: PanelDepFacts
  /** its change's size: where the change is, its files, the lines added and removed */
  size?: PanelSize
  /** T-1917: the task page's Details rows, core's detailRows (labels, order and words); '' continues the row above */
  rows?: PanelDetailRow[]
  /** T-1917: its branch against the one it merges into (core's Branch section: title and picture); absent: no branch */
  branch?: PanelTaskBranch
  /** T-1953: a done change task's Changes (core's section: the files its merge brought in); absent: no section */
  changes?: PanelTaskChanges
  /** its timeline, newest first: the latest lines, out of `timelineCount` */
  timeline?: PanelTimeline[]
  timelineCount?: number
  /** the checker's saved report of the try its latest report is about */
  checker?: PanelChecker
  /** T-1845: an investigation's (an answer shown) saved reports, one per try, oldest first, each file relative to the project */
  reports?: { try: number; file: string }[]
  needsYou: boolean
  actions: PanelAction[]
  /** T-1918: what it asks the owner now (core's taskAsks), answered from its page's header; absent: it asks nothing */
  asks?: PanelAsks
  /** the agents that worked on it, newest first ("Try 5", "Try 4 checker"), for their sessions */
  sessions: PanelSession[]
  /** T-1907: its stages and the one it is at, from core (PanelTrack) */
  track?: PanelTrack
  /**
   * T-2037: only its list row is here (the fields the Tasks list draws and filters by; `sessions` and `actions` empty);
   * the page asks for the whole task (`get-task`) while its page is open
   */
  slim?: true
}

/** T-2037: the parts of the view sent only while a page shows them (a `get-part` asks for one): absent else */
export type ViewPart = 'settings' | 'orgMem' | 'scouts'

/**
 * A line of a task's timeline in the board's words (src/engine/core/timeline.ts timelineEvent): its mark and tone, when ("10:42",
 * "Nov 23 10:42"), who wrote it ("worker symcc-T-3", "checker", "you"), its try label, what was said and the try's result.
 * T-2020: a checker send-back (its `reason: 'checker'` line and the checker's problems line) is "↺" in the `warn` tone, never failed.
 */
export type PanelTimeline = { mark: string; tone: 'good' | 'bad' | 'warn' | 'step' | 'other'; at?: string; who?: string; label?: string; said: string; result?: string }

/**
 * A checker's saved report: its heading ("Checker (try 2) · symcc-T-3-checker"), its verdict, its file in the project,
 * and its text (null: it can't be read; `cut`: only its start is here, the rest is in the file).
 */
export type PanelChecker = { title: string; ok: boolean; file: string; text: string | null; cut?: boolean }

export type PanelSession = { label: string; agent: string; running: boolean }

/**
 * A board event for the stream: a merge, a failure, the checker's problems, a new task. T-2020: a checker send-back is one
 * line in the `warn` tone with its `mark` ("↺") and `word` (core's "sent back by the checker"), `why` the checker's first finding.
 */
export type PanelNews = { key: string; task: string; title: string; tone: 'good' | 'bad' | 'warn' | 'other'; kind: string; text: string; atMs: number; mark?: string; word?: string; why?: string; reportResult?: PanelReportResult; /** T-1928: the tasks the line is about, for its chips (core's messageTasks): its own task first */ tasks?: string[] }

/**
 * A scout, with what its settings need: `everyMinutes` between runs (0: only when asked), its `model`, the
 * `projects` it looks at, and its file (".symcc/scouts/x.md").
 */
export type PanelScout = {
  name: string
  summary?: string
  every: string
  running: boolean
  paused: boolean
  lastRunMs?: number
  nextRunMs?: number
  lastReport?: string
  warning?: string
  everyMinutes?: number
  /** T-1356: the scout's cron (5 fields, local time), when it has a valid one */
  cron?: string
  /** whose agents run this scout (e.g. "cursor" or "copilot"); absent inherits worker default */
  agents?: string
  model?: string
  projects?: string[]
  file?: string
  /** its Scouts list row's "last:" cell, as Claude Code's list has it ("last: found 5", "last: nothing", "never ran"); none while it runs */
  last?: string
  /** the color of `last` (a theme tone: warning when it found something, else inactive) */
  lastTone?: string
  /** T-1892: its Scouts list row's cells, Claude Code's words (core scoutListRows): the mark (◎ waiting, ○ paused, ◉
   *  running), how often, the state ("next in 15m", "running now…", "paused") and, when its last run found something,
   *  a short count ("2 findings") */
  row?: { mark: string; every: string; state: string; found?: string
    /** T-2014: where it comes from (core's FROM cell: built-in, replaced, added), only on a board with a built-in scout */
    from?: string }
  /** the row's short state when its file has a problem ("bad every_minutes", "bad cron", "unknown project") */
  bad?: string
  /** what it is told to look for (its file's body) */
  prompt?: string
  /** T-1803: its recent runs, newest first, as the scout's page lists them */
  runs?: PanelScoutRun[]
  /** what the page says when its last run ended on an API error, a refusal or couldn't start */
  problem?: string
  /** T-2014: where it comes from, in core's words (scoutSourceText): "built-in", "replaced" (the project's file over a
   *  built-in one) or "added" (the project's own); and its color (core's scoutSourceTone) */
  source?: string
  sourceTone?: string
  /** T-2014: it has Reset to built-in (a replaced built-in scout, as core's scoutButtons) */
  canReset?: boolean
}

/**
 * One run of a scout, from its runs file (core/scouts.ts ScoutRunRecord): when it ended, its `outcome` in words
 * ("found", "nothing", "API error", …) and color, how many findings, the tasks made from it, and its report file
 * (relative to the project) when it wrote one.
 */
export type PanelScoutRun = { ended: string; endedMs: number; outcome: string; tone: string; findings: number; tasks: string[]; report?: string; why?: string }

/** A board setting's kind (src/engine/core/settings.ts SettingKind): shell lines, test sets, a whole number, on/off, or one of its choices. */
export type PanelSettingKind = 'sets' | 'number' | 'onoff' | 'mode' | 'notify' | 'untested' | 'text'

/**
 * One board setting as the Settings page shows it, in the board's words (src/engine/core/settings.ts SETTINGS, settingAbout,
 * choiceNote). It is kept in the board's file (.symcc/board.json), so it is the same in every window on the project.
 * `value` is as stored ("3", "on", "review"); for test commands `lines` holds the lines, and for test sets `value` is
 * their JSON list ('' for none); `shown` is as the owner reads it ("45 min", "approve merge"); `isDefault`: the board
 * holds its default.
 */
export type PanelSetting = {
  name: string
  label: string
  kind: PanelSettingKind
  value: string
  shown: string
  about: string
  default: string
  range: string
  min?: number
  max?: number
  /** the values it is picked from: each as the owner reads it, and what it means */
  choices?: { value: string; label: string; note?: string }[]
  isDefault: boolean
  /** only the owner may change it, not the lead (enabled) */
  ownerOnly?: boolean
}

/** A category of the board's settings (src/engine/core/settings.ts SETTING_GROUPS): its one-line hint and its settings in order. */
export type PanelSettingGroup = { title: string; hint: string; settings: PanelSetting[] }

/** Where a role or a task type comes from: symcc's own, the project's own file, or the project's file in place of symcc's of that name. */
export type PanelDefSource = 'built-in' | 'project' | 'replaced'

/**
 * A worker role (src/engine/core/roles.ts RoleDef): `prompt` is its checklist (the file's body), `web` its `tools: web`, `prose`
 * its `code: false`. `file` is where it is as the owner reads it ("src/roles/general.md" in symcc, ".symcc/roles/x.md"),
 * `path` the same in full, to open it. `warning`: why its file can't be used as it is.
 */
export type PanelRole = {
  name: string
  description: string
  /** whose agents run this role (e.g. "cursor" or "copilot"); absent inherits worker default */
  agents?: string
  model?: string
  skills: string[]
  web: boolean
  prose: boolean
  off: boolean
  prompt: string
  source: PanelDefSource
  file: string
  path: string
  warning?: string
}

/** A task type (src/engine/core/kinds.ts KindDef): `body` is what a worker on such a task is told, `workflow` how its tasks run (none: a change). */
export type PanelKind = { name: string; description: string; body: string; off: boolean; workflow?: string; source: PanelDefSource; file: string; path: string; warning?: string }

/** The fields of a role or a task type the owner saves from the Settings page (each one given replaces the file's). */
export type DefFields = { description?: string; agents?: string; model?: string; skills?: string[]; web?: boolean; prose?: boolean; prompt?: string; body?: string; workflow?: string }

/** Another repository on the board (its project table): its name, folder, own test commands, and how many open tasks name it. */
/** One test set of a project (the same shape as the board's; no `when`: it always runs). */
export type PanelTestSet = { name: string; when?: string[]; commands: string[] }
export type PanelProject = { name: string; path: string; testSets: PanelTestSet[]; openTasks: number }

/**
 * What limits the agents in this window now, as serve runs (the Guide's diagram and the Settings page's Safety part).
 * `toolList`: Cursor's agents get symcc's short list of tools. `checkCalls`: each shell command and file write of an
 * agent is checked before it runs. `undoCheck`: a worker undoes its changes outside its task's files before it hands
 * back. `sandbox`: its shell commands run in the operating system's sandbox ('none': asked for, but this machine has
 * none, and `sandboxWhy` says why), and `writable` lists the more folders they may write.
 */
export type PanelSafety = { toolList: boolean; checkCalls: boolean; undoCheck: boolean; sandbox: 'off' | 'on' | 'none'; sandboxWhy?: string; writable: string[] }

/** The Settings page's part from serve: the board's settings, its roles, task types and projects, and what limits the agents now. */
export type PanelSettings = {
  groups: PanelSettingGroup[]
  roles: PanelRole[]
  kinds: PanelKind[]
  projects: PanelProject[]
  /** the board's folder is no git repository: a change task needs a project */
  workspace: boolean
  /** the board's folder (full path): a task with no project works in its repository */
  root: string
  safety: PanelSafety
  /** whose agents run here */
  agents: AgentChoice
  /** whose agents run default workers, checkers and scouts when different from `agents` */
  workerAgents?: AgentChoice
}

/**
 * Why nothing runs, in the board's words (src/engine/core/live.ts liveIdleFacts): `text` says it whole ("Nothing running ·
 * 2 waiting: T-3 waits for T-2"); when all is done, `hint` says what to do next and `next` holds the first backlog
 * items, with `more` the rest.
 */
/** T-1937: a page's place in its list: `prev` and `next` the marks of its buttons ("‹", "›"), `place` the words
 *  between them with `{n}` and `{of}` for the numbers ("{n} of {of}"). */
/** T-2022: `back` holds the task page's Back button for each tab it can be opened from ("‹ Tasks", "‹ Chat"), in core's
 *  page-header words (backText, BACK_ARROW). */
export type PanelPageNav = { prev: string; next: string; place: string; back?: Partial<Record<BoardPage, string>> }

export type PanelIdle = { kind: 'fresh' | 'paused' | 'waiting' | 'done'; text: string; hint?: string; next: { id: string; title: string }[]; more: number }

/**
 * T-1770: the Running view's Next up list, the Live tab's next up (src/engine/core/live.ts liveTrains): the tasks free to
 * start and those stuck behind a task that neither runs nor waits to run, in start order; `stuck` "waits T-3, failed"
 * for a stuck one. `more` counts the other todo tasks that wait for work still to start (T-1792: not the ones hung under
 * a running lane, PanelLane.waiting shows those). `firstMore` is the first task `more` counts, the one "+N more" opens.
 */
export type PanelUpNext = { tasks: { id: string; title: string; stuck?: string }[]; more: number; firstMore?: string }

/**
 * T-1790: the Now tab's Now line (T-1897: Today's first row), Claude Code's Live tab "Now:" line (src/engine/core/live.ts liveNowSegs) without the mode
 * (the title bar's mode menu shows it): the agents at work (`busy`) out of max_parallel (`max`), and `scouts` the scout
 * part in the board's words ("⌕ gaps-bot 4m · next: simplify in 40m"), empty when no scout runs and none is due.
 */
export type PanelNow = { busy: number; max: number; scouts: PanelSeg[] }

/** A piece of a Live line in its tone (src/engine/core/live-seg.ts LiveSeg; the tone is a LiveTone name). */
export type PanelSeg = { text: string; tone: string }
/** T-1899: a cell of a Branches row's graph under one commit of main (core/live-branches.ts BranchCell): nothing, a line passing down ("│"), the row's fork with a row under it from the same commit ("├") or without ("╰"), or its line on to its dot ("─"). */
export type PanelBranchCell = 'none' | 'pass' | 'tee' | 'corner' | 'line'
/** A row of the Branches section (core/live-branches.ts BranchRow): a task's branch, a just-merged task, one not started, or "+N more";
 *  T-1899: a task row's `cells`, one per commit `commits` draws (oldest first), are core's graph: the client draws them, it works none out. */
export type PanelBranchRow = { id?: string; kind: 'branch' | 'merged' | 'new' | 'more'; cells?: PanelBranchCell[]; segs: PanelSeg[]; /** T-1955: core's tone for the whole row was 'dim' (a just-merged task): drawn grey */ dim?: true }
/** One repo's Branches block (core/live-branches.ts liveBranchBlocks): its main line (`name`, `commits` how many recent commits it draws, at most 7; `right` its newest commit and age; T-1899: `drops` the commits, 0 = the oldest, a line goes down from to the first row) and its rows; `repo` names the repo on a board with projects. */
export type PanelBranches = { repo?: PanelSeg[]; name: string; commits: number; right: string; drops?: number[]; rows: PanelBranchRow[]; /** T-2047: the same block slimmed for a phone (core's liveBranchBlocks with at most 4 commits): the repo's name only, no newest commit, each row's shortest words ("T-12 ‖ +3 ↓2"); the client draws it under the phone query */ phone?: PanelBranches }
/** The ranges the Today section shows (core/live-today.ts TodayRange). */
export type PanelTodayRange = 'today' | 'yesterday' | 'week' | 'all'
/**
 * T-1769: the Hours row's figures for VS Code's bar chart (core/live-today.ts TodayChart): tokens per hour from 00 (today
 * only up to now), the days they add up (7 days, all), each hour's hover text, the "busiest …" line, and whether the last
 * hour is the current one.
 */
export type PanelTodayChart = { hours: number[]; days?: number; tips: string[]; busiest: string; current: boolean }
/** The Today section for one range (core/live-today.ts liveTodayRows): the range's choice word, heading name and label/value rows ('gap' is a blank row; 'hours' carries its chart; T-1897: 'now', the first row, is the Now line, drawn from PanelView.now). */
/** T-1786: one part of the Tokens row's stacked bar (core/live-today.ts TodayShare): who, their tokens and the share text ("63%"). */
export type PanelTodayShare = { who: string; tokens: number; share: string }
export type PanelToday = { range: PanelTodayRange; label: string; name: string; rows: { key: string; label: string; segs: PanelSeg[]; chart?: PanelTodayChart; bar?: PanelTodayShare[] }[] }

/**
 * One note of organizational memory (src/engine/core/org-mem.ts OrgMemNote): `n` is its place in the file (1 = the oldest
 * line), `key` its check word, so a delete never takes another note after the file changed; `head` "#3 · 2026-11-20"
 * and `ask` the delete's question, in the board's words. `details` (T-1850): the note's longer details, shown when the
 * note is opened (read-only; the lead changes them).
 */
export type PanelOrgNote = { n: number; date: string; topic: string; text: string; key: string; head: string; ask: string; details?: string }

/**
 * Organizational memory (org-mem): the notes every new worker, checker and scout reads in its prompt, newest first,
 * with its topics (the biggest first), the file (".symcc/org-mem.md") and the most lines it keeps; the page's words
 * come from the board (src/engine/core/org-mem.ts).
 */
export type PanelOrgMem = {
  file: string
  max: number
  title: string
  subtitle: string
  about: string
  empty: string
  topics: { topic: string; count: number }[]
  notes: PanelOrgNote[]
  /** T-2037: how many notes there are, when `notes` is left out (empty) of the view: the Memory page asks for them */
  count?: number
}

/**
 * T-2053: the Live tab's Lead rules section, read-only: each part (Decide on your own, Always ask, How to work) with its
 * rules from .symcc/lead.md, or `empty` (one line) when the file has none; then the newest changes of
 * .symcc/lead-rules-history.jsonl, newest first. Every word is core's (src/engine/core/live-lead-rules.ts leadRulesLive).
 */
export type PanelLeadRules = {
  title: string
  parts: { name: string; rules: string[] }[]
  /** what a part with no rules shows */
  none: string
  empty: string
  changesLabel: string
  changes: { date: string; what: string; reason: string }[]
  reasonSep: string
}

/**
 * T-2084: the Memory page's frame, core's (src/engine/core/memory-page.ts memoryPage): its title, its two parts in the
 * order they are drawn (Lead rules, then Organizational memory), each with its title, one line on what it is and how
 * many rules or notes it has; and the Now tab's one summary line ("Memory: 12 rules · 58 notes") that opens the page.
 * The parts' content is the view's `leadRules` and `orgMem`.
 */
export type PanelMemory = {
  title: string
  parts: { key: 'lead-rules' | 'org-mem'; title: string; about: string; count: number }[]
  summary: string
}

/**
 * Another window drives the board (only the driver starts work): the notice's words in parts, with the slash command
 * marked (src/engine/core/banner.ts driveNoticeParts), and the button that makes this window drive: its label and the
 * command it runs ("symcc-drive").
 */
export type PanelFollows = { parts: { text: string; command?: boolean }[]; button: string; command: string }

/**
 * T-2010: one row of the strip above the prompt, as Claude Code's band has it (core's bandItems, in its order): each
 * running task, the next one to start, then each task that needs the owner. `kind` 'you' rows are drawn in the warning
 * colour; `icon` the mark before the id ("▶", "⌕", "○", "?"); `state` the words after the id that don't tick ("↺3",
 * "next up", "waiting"); a running row's time counts from `sinceMs` (the webview ticks it); `tail` the dim note after the title.
 */
export type PanelBandRow = { id: string; title: string; kind: 'run' | 'next' | 'you'; icon: string; state: string; sinceMs?: number; tail: string }

export type PanelView = {
  /** symcc is on in this project (else `off` says why, and the panel offers to turn it on) */
  on: boolean
  off?: string
  project: string
  branch: string
  mode: PanelMode
  /** the mode switch's choices in the board's words ("approve merge") and what each means */
  modes: { mode: PanelMode; name: string; meaning: string }[]
  maxParallel: number
  needs: PanelNeed[]
  /** T-1930: the questions for the owner, open and closed, as the chat's cards (oldest asked first) */
  asks?: PanelChatAsk[]
  lanes: PanelLane[]
  /** T-2010: the strip above the prompt's task rows, from core (bandItems) */
  band?: PanelBandRow[]
  /** T-1888: every stage in order, from core; the stage words and the names over the lanes come only from here */
  stages?: PanelStage[]
  /** T-1888: the stages the running lanes' header shows, in order (core's liveColumns), one column each */
  laneColumns?: PanelStation[]
  next: PanelTask[]
  tasks: PanelTask[]
  /** T-2036: today's done tasks, as ids into `tasks` */
  doneToday?: string[]
  doneDays?: PanelDoneDay[]
  news: PanelNews[]
  scouts: PanelScout[]
  counts: { needs: number; running: number; next: number; doneToday: number; backlog: number }
  /** what nothing running means, for when no lane runs */
  idle: PanelIdle
  /** the Next up list under the running tasks */
  upNext: PanelUpNext
  /** the Now line: agents busy and the running or next scout */
  now?: PanelNow
  /** T-1937: the task page's prev/next marks and place words, core's (whereLine, "‹ 50 of 207 ›" as Claude Code shows) */
  pageNav?: PanelPageNav
  /** the Branches section as Claude Code's Live tab shows it; absent or empty when git has no task branch to show */
  branches?: PanelBranches[]
  /** the Today section for each range (today, yesterday, 7 days, all), in that order */
  today?: PanelToday[]
  /** T-2053: the Lead rules part of the Memory page (core's leadRulesLive, the same words every board shows); absent from an older view */
  leadRules?: PanelLeadRules
  orgMem: PanelOrgMem
  /** T-2084: the Memory page's parts in order and the Now tab's summary line; absent from an older view */
  memory?: PanelMemory
  /** a note about the board itself (git missing, a data file near its size limit) */
  note?: string
  /** T-1928: every task id on the board and in the archive, for serve's chat chips (board.ts); never sent to the webview */
  taskIds?: string[]
  /** another window drives the board and this one follows: what the notice says, and its Drive here button */
  follows?: PanelFollows
  /** the data folder in the project (".symcc"), where each agent's session is kept: <dir>/sessions/<agent>.jsonl */
  dir: string
  nowMs: number
  /** what the Settings page and the Guide show from serve */
  settings?: PanelSettings
  /**
   * T-2037: the parts left out of this view because no page shows them (settings; orgMem's notes; the scouts' prompt and
   * runs): a page that shows one asks for it (`get-part`); absent from a whole view
   */
  out?: ViewPart[]
}

/** The lead chat's events, as the engine sends them (./lead.ts LeadEvent). */
export type PanelLeadEvent =
  | { type: 'message'; from: 'owner' | 'symcc'; text: string }
  | { type: 'answer'; text: string }
  | { type: 'error'; text: string }
  | { type: 'busy'; busy: boolean }
  | { type: 'stopped' }
  | { type: 'summarized'; text: string }

/**
 * A line of the stream that the extension keeps (the chat's side; the board's news comes with each view). `note`: a
 * command's answer or a word about the chat (stopped, summarized), not from the lead. A lead answer keeps the turn's
 * steps (what it thought and the tools it used) and the model it ran on; an owner's message the pictures sent with it
 * (`images` while the window is open, `pictures` their count after).
 */
export type ChatItem = {
  key: string
  who: 'owner' | 'lead' | 'error' | 'note'
  text: string
  atMs: number
  steps?: PanelStep[]
  model?: string
  images?: string[]
  pictures?: number
  /** an owner's message sent while the lead worked: it went into the running turn, or waits for the next */
  sent?: 'steered' | 'queued'
  /** T-1928: the tasks the message is about, for its chips (core's messageTasks), worked out by serve each time it sends the chat; never saved */
  tasks?: string[]
  /** T-2023: a note's links (the web board's), each on its own line with Copy, the first with Open, then `after` (Markdown) */
  links?: string[]
  after?: string
}

/** The model and mode the lead's turns run on (`model` none: the chat's own, `modelLabel` its name). */
export type LeadSettings = { model?: LeadModel; modelLabel?: string; mode: 'agent' | 'plan' }

/** A slash command of the lead chat: one of symcc's, a skill (the project's or the user's), or the chat's own. */
export type SlashItem = { name: string; description: string; hint?: string; kind: 'symcc' | 'skill' | 'chat'; scope?: 'project' | 'user' }

/**
 * A git worktree of the project: a worker's folder (<dir>/worktrees/<task>, `task` set), the project itself (`main`)
 * or another checkout of the repo (`other`, the owner's own), with where it stands against `base`.
 */
export type PanelWorktree = {
  /** the folder (absolute) and the same as the owner reads it (".symcc/worktrees/T-12", "~/src/x") */
  path: string
  where: string
  kind: 'main' | 'task' | 'other'
  task?: string
  /** the branch checked out ('' for a detached HEAD) and its tip */
  branch: string
  head: string
  /** what it is compared with: a task's branch it merges into, else the branch's upstream (origin/main) */
  base?: string
  ahead: number
  behind: number
  /** a task's folder: what changed since it left `base`, committed or not; any other: what isn't committed yet */
  files: PanelFile[]
  /** files not committed yet, of which `untracked` are new ones git doesn't track */
  dirty: number
  untracked: number
  /** its newest commits that `base` lacks, newest first */
  commits: { sha: string; subject: string; atMs: number }[]
  lastCommitMs?: number
  locked?: boolean
  /** the folder is gone from the disk (git still lists it) */
  missing?: boolean
  error?: string
}

/** What the owner can do with a worktree on the Worktrees page. */
export type WorktreeAction = 'window' | 'terminal' | 'reveal' | 'copy' | 'changes' | 'file' | 'remove'

/** One step of an agent's turn (src/hosts/vscode/sdk.ts SdkStep), with when it happened. */
export type PanelStep = { atMs: number; kind: 'text' | 'thinking' | 'tool' | 'status'; text: string; tool?: string; callId?: string; status?: 'running' | 'completed' | 'error' }

/**
 * The engine could not reach its agents' servers: `text` is the error, `proxy` the proxy it ran with ('' for none),
 * `service` whose servers they are ("Cursor", "GitHub Copilot").
 */
export type NetworkProblem = { text: string; proxy: string; service: string }

/** Whose agents serve can run the lead and the workers on (`id` is what symcc.agents holds). */
export type AgentChoice = { id: string; name: string }

/**
 * A newer symcc for the copy the extension runs (T-1847): `update`, where that copy updates from has `version`; `reload`,
 * a newer copy, `version`, is installed already and symcc runs `running` still. An older webview ignores it.
 */
export type SymccUpdate = { kind: 'update' | 'reload'; version: string; running: string }

/**
 * T-2049: VS Code's own web board (symcc.webBind) as its Settings page shows it: off, or on since `since` (ms) with its
 * links (this computer first, the Wi-Fi ones, the link from anywhere last), the browser tabs connected now and the warning.
 */
export type WebBoardState = { on: false } | { on: true; since: number; links: string[]; tabs: number; warning: string }

/** To the webview: from serve, and the extension's own (`go` only to the panel). */
export type ToWebview =
  | ExtensionToWebview
  /** the extension's own (T-1847): a newer symcc, or null for none; sent after ready and whenever it changes */
  | { type: 'symcc-update'; update: SymccUpdate | null }
  /** the extension's own (T-2049): its web board, after ready and whenever it starts, stops, its links change or a tab connects or leaves; an older extension sends none */
  | { type: 'web-board'; board: WebBoardState }
  | { type: 'view'; view: PanelView }
  /** T-2037: the answer to a `get-task`: the whole task (its row in the views after it is whole too while its page is open) */
  | { type: 'task'; task: PanelTask }
  /** `clearedMs`: when /clear last emptied the chat; the chat leaves out board news from before it */
  | { type: 'chat'; items: ChatItem[]; busy: boolean; clearedMs?: number }
  | { type: 'network'; problem: NetworkProblem | null }
  | { type: 'steps'; all: Record<string, PanelStep[]> }
  | { type: 'step'; agent: string; step: PanelStep }
  | { type: 'scouts'; text: string }
  | { type: 'models'; models: ModelInfo[] }
  /** models available for a specific agent SDK (`cursor` | `copilot`), fetched on demand for worker/role/scout pickers */
  | { type: 'agent-models'; agents: string; models: ModelInfo[] }
  | { type: 'slash'; items: SlashItem[] }
  | { type: 'lead'; settings: LeadSettings }
  | { type: 'worktrees'; list: PanelWorktree[]; atMs: number; error?: string }
  | { type: 'agents'; list: AgentChoice[]; current: string }
  /** the answer to a provider-check: each step and how it went; for "models", the models the endpoint lists */
  | { type: 'provider-checked'; id: number; provider: string; steps: ProviderCheckStep[]; models?: ProviderModel[] }
  /** full steps of an agent's session, answered to a `session-read` request for the structured session viewer */
  | { type: 'session-data'; id: number; agent: string; steps: PanelStep[]; source: 'file' | 'memory' | 'empty' }

/** From the webview: to serve, and the few the extension handles; `id` comes back on the reply, to the webview that asked. */
export type FromWebview =
  | WebviewToExtension
  /** T-2049: the extension's own: Settings' Web board Start (= symcc.webBind) and Stop (= symcc.webStop); the reply comes once it is done */
  | { type: 'web-bind'; id: number }
  | { type: 'web-stop'; id: number }
  | { type: 'send'; id: number; text: string; images?: ChatImage[]; queue?: boolean }
  | { type: 'lead-set'; settings: LeadSettings }
  | { type: 'lead-stop' }
  /** /clear: stop the lead's turn, empty the chat and start the lead on a new conversation */
  | { type: 'chat-clear'; id: number }
  | { type: 'summarize'; id: number }
  | { type: 'act'; id: number; task: string; action: PanelActionId; text?: string }
  /** T-1977: the task page's Copy: the task as core's taskCopyText (with its latest report) on the clipboard; answers the toast */
  | { type: 'copy-task'; id: number; task: string }
  | { type: 'answer'; id: number; need: string; text: string }
  | { type: 'mode'; id: number; mode: PanelMode }
  | { type: 'command'; id: number; name: string; args?: string }
  | { type: 'scout'; id: number; name: string }
  | { type: 'forget'; id: number; n: number }
  | { type: 'proxy'; id: number; proxy: string }
  | { type: 'agents-set'; agents: string }
  | { type: 'session'; agent: string; title: string }
  | { type: 'session-read'; id: number; agent: string }
  | { type: 'open-file'; path: string; line?: number }
  /** T-1845: a project file's text, read-only, for a report's View link (the web board; T-1976: the editor's too) */
  | { type: 'read-file'; id: number; path: string }
  | { type: 'worktrees' }
  | { type: 'worktree'; id: number; path: string; action: WorktreeAction; file?: string }
  /** T-1953: a done task's merged files (its Changes section), read when the page opens a task the view has none for yet */
  | { type: 'merged-read'; id: number; task: string }
  /** T-1953: a done task's merged change in the editor's own diff: file `file` side by side, or (no file) all its files */
  | { type: 'diff-ref'; id: number; task: string; file?: string }
  /** a board setting, as the owner changes it (/symcc-settings NAME VALUE): `value` as typed ("5", "on", "review", test sets as their JSON list), or the lines of test commands */
  | { type: 'setting'; id: number; name: string; value: string | string[] }
  /** a role's or task type's file, as the owner: add one, save its fields, turn it on or off, put symcc's back (reset), or remove the project's own */
  | { type: 'def'; id: number; noun: 'role' | 'kind'; name: string; action: 'add' | 'save' | 'on' | 'off' | 'reset' | 'remove'; fields?: DefFields }
  /** a project (another repository) of the board, as the owner: add it, move it to another folder, set its test commands, or remove it */
  | { type: 'project'; id: number; action: 'add' | 'path' | 'tests' | 'remove'; name: string; path?: string; testSets?: PanelTestSet[] }
  /**
   * check provider `provider` as the page has it (saved or not), with the key serve was given for its id: "models" asks
   * the endpoint for its models; "test" also has `model` (one of its ids) answer one short line through the agents' own
   * runtime, as an agent would
   */
  | { type: 'provider-check'; id: number; provider: Provider; what: 'models' | 'test'; model?: string }
  /** a scout's setting, as the owner (/symcc-scout NAME ...): `value` for every (minutes), cron, agents, model and projects (names joined by ",");
   *  T-2014: reset takes a replaced built-in scout back to the plugin's one */
  | { type: 'scout-set'; id: number; name: string; field: 'pause' | 'resume' | 'reset' | 'every' | 'cron' | 'agents' | 'model' | 'projects'; value?: string }
  /** request the model list for another agent SDK (`cursor` | `copilot`) so Settings pickers offer its models */
  | { type: 'models-for'; agents: string }
  /**
   * T-2037: a task page opens (or `open: false`, closes): serve answers its whole task (`task`) and keeps its row whole in
   * the views while it is open; `tab` is the web front's name for the browser tab that asked (it sets it)
   */
  | { type: 'get-task'; task: string; open?: boolean; tab?: string }
  /** T-2037: a page that shows a part of the view opens (or `open: false`, closes): serve sends it in the views while it is open */
  | { type: 'get-part'; part: ViewPart; open?: boolean; tab?: string }
