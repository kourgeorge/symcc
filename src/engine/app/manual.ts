import { BUILT_IN_ROLES, rolesLeadText, kindsLeadText, DEFAULT_ROLE, pullRequestSignLine } from '../board'
import { S, toolName } from './state'
import { type HostFeatures, ALL_FEATURES } from '../host'
import { popup, answerTail, form } from './questions'
import { ORG_MEM_MAX_LINES } from '../core/org-mem'
import { API_RETRY_PAUSE_MIN } from '../core/failure'
import { narrowText } from '../core/chat-text'
import { TOOLS, TOPIC_RULES } from './tools'

/** The /symcc-help manual, for the host's `features` (every one on unless given): without a panel /symcc shows the board as text.
 *  `web` (T-2140): asked from a web board's tab (maybe a phone): no key hints and no "here" (there is no editor window). */
export const MANUAL = (features: HostFeatures = ALL_FEATURES, web = false): Record<string, string> => {
  const keys = features.panel && !web
  return {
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
${features.panel ? `  /${S.N.name} opens everything; /${S.N.name}-WORD does one thing: a singular noun acts on one named item
  (task, scout; with no name, scout opens the scouts), and settings changes how the board works (the mode is
  a setting too). The "board" is the whole panel: tasks, scouts and settings.` : `  /${S.N.name} shows the board as text; /${S.N.name}-WORD does one thing: a singular noun acts on one named item
  (task, scout; with no name, scout lists the scouts), and settings changes how the board works (the mode is
  a setting too).`}
${features.panel ? `  /${S.N.name}                     open the board panel${keys ? ' (↑↓ move, Enter opens, f searches the tasks, t / l / s / c switch views)' : ''}
  /${S.N.name} html                write the board as one web page (${S.N.dir}/board.html) and open it
  /${S.N.name} tasks               list the open tasks in the chat (what needs you, running, in review,
                       failed, to do), then the backlog and today's done and dropped counts
  /${S.N.name}-scout               open the panel on the scouts view and reload the scout files` : `  /${S.N.name}                     show the board
  /${S.N.name} html                write the board as one web page (${S.N.dir}/board.html) and open it
  /${S.N.name} tasks               list the open tasks (what needs you, running, in review, failed,
                       to do), then the backlog and today's done and dropped counts
  /${S.N.name}-scout               show the scouts and reload the scout files`}
  /${S.N.name} status              the Live tab as text in the chat: what needs you, the running
                       tasks (step, time, try) and what waits for them, the branches,
                       today's numbers and the newest org-mem notes
  /${S.N.name}-task T-3            ${features.panel ? 'open' : 'show'} one task
  /${S.N.name}-task T-3 WORD       do one of its page's actions: pause, resume, retry,
                       drop [REASON], merged (already merged by hand), review on|off,
                       stash (to the backlog), todo (out of the backlog), role NAME,
                       note (an answered investigation: keep it as a note),
                       run (start it now, even over the agent limit or on a paused
                       board; run anyway when it waits on unfinished tasks)
  /${S.N.name}-task T-5 approve    merge a task that is ready for review
  /${S.N.name}-task T-5 reject REASON  send it back to "todo" with the reason
  /${S.N.name}-task T-5 diff [FILE]  the files it changed (+/- lines), or one file's diff
  /${S.N.name}-task T-5 report [N]  its latest report (or try N's) as a formatted page,
                       opened in your browser (or its path, where nothing opens)
  /${S.N.name}-answer T-5 ANSWER  answer a waiting task (the same as answering on its page)
  /${S.N.name}-answer Q-3 ANSWER  answer a question for you (Questions for you)
  /${S.N.name}-scout NAME          run a scout now
  /${S.N.name}-scout NAME pause    pause a scout's timer (run now still runs it)
  /${S.N.name}-scout NAME resume   resume a paused scout${keys ? ' (p on its page does both)' : ''}
  /${S.N.name}-scout NAME every N  run it every N minutes (0: only on demand)
  /${S.N.name}-scout NAME cron 0 9 * * 1-5  run it at set times, local time (none clears it)
  /${S.N.name}-scout NAME agents A  set its agent SDK (cursor or copilot; only the VS Code/Cursor extension uses it, other clients ignore it; none, inherit or default clears it)
  /${S.N.name}-scout NAME model M  set its model (none clears it)
  /${S.N.name}-scout NAME prompt TEXT  change what it does
  /${S.N.name}-scout NAME projects a,b  the projects it looks at (none: every project)
  /${S.N.name}-scout NAME new TEXT make a new scout that does TEXT
  /${S.N.name}-scout NAME remove   delete a scout's file (it asks first; remove yes deletes it)
  /${S.N.name}-settings mode paused|review|auto  set the board mode
                       paused: stop every worker and scout now, start nothing new
                       review (shown as approve merge): work runs; finished tasks wait for your approve or reject
                       auto (shown as auto merge): work runs; finished tasks that pass merge on their own
  /${S.N.name}-settings [NAME VALUE]  ${features.panel ? 'open the settings view' : 'show the settings'}, or set one setting, e.g.
                       /${S.N.name}-settings max_parallel 5 · /${S.N.name}-settings notify sound 2
                       /${S.N.name}-settings mode review · /${S.N.name}-settings test_minutes 20
                       (test_sets takes a JSON list of {name, when, commands}; "none" clears them)
                       a value over its limit is cut to it, and the answer says so
  /${S.N.name}-settings roles|types  list the roles or task types as a table (name, from, model, writes, what it's for)
  /${S.N.name}-settings role|type NAME  show one role or task type in full
  /${S.N.name}-settings role|type NAME on|off|reset|remove|add
                       turn a role or task type on or off, put a built-in one back, remove or add one
  /${S.N.name}-settings role|type NAME edit FIELD VALUE  change one field of it
  /${S.N.name}-settings role|type NAME save {json}  set several fields at once from JSON
  /${S.N.name}-settings git setup  git init on main if there is no repo, a .gitignore and a first
                       commit (never pushes)
  /${S.N.name}-settings project NAME test_sets JSON|none  one project's own test sets (none clears them)
  /${S.N.name}-settings orgmem delete N [KEY]  delete org-mem note number N
  /${S.N.name}-stats [full|html] [7d|T-1..T-9] [inside]  time and token stats, with bar charts:
                       tasks, worker time, tokens, the whole team (lead, workers, scouts),
                       per task and per try (averages and totals), time per stage, the
                       biggest tasks, how tasks ended, by role, origin and day (all tasks,
                       the last N days, or an id range); "inside" counts only the work
                       inside the N days; "full" adds the long explanations; "html" writes
                       them as a web page with charts (${S.N.dir}/stats.html) and opens it
  /${S.N.name}-disable             disable ${S.N.name} for this project: ${S.W.assistant} works as normal (no lead
                       guide, no workers, scouts, updates, sounds or voice); the board is kept
${web ? '' : `  /${S.N.name}-disable here        turn it off in this window only (not saved in the board)
`}  /${S.N.name}-enable              the one on switch: ${S.N.name} on${web ? `: turns the project back on
                       if it was disabled, in the mode the board had` : `, in this window: turns the project back on
                       if it was disabled and this window on if it was off here, in the mode the
                       board had`} (it never makes a board)
  /${S.N.name}-init                set up ${S.N.name} in this folder, like git init: makes ${S.N.dir}/ here, turns it on and opens the board; in a folder
                       that is not a repo the board is a control center: it works with projects;
                       set up git afterwards: the board's Set up git button${web ? '' : ' (g)'}, /${S.N.name}-settings git setup, or tell the lead yes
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
  /${S.N.name}-web [keep|stop|bind|--tunnel|tunnel on|off]
                       start the web board for this project in the background and show its URLs; it stops
                       when this session ends, unless keep (also on a running one); stop stops it, but a board VS Code
                       serves stops only there (symcc: Stop web board); bind shows this same chat on
                       the web instead (where the client can); tunnel on|off: each start also makes a link from
                       anywhere (a Cloudflare Quick Tunnel, no account; needs cloudflared); --tunnel: for this start
  /${S.N.help} [TOPIC]           this manual
${features.panel && web ? `On this board every action is a button or a tab: nothing needs a key.
The board list goes top to bottom: NEEDS YOU (with its title); then the tasks doing and to do in one list without a title (running first, then to do, then paused); then the folded rows "▸ Backlog  N", "▸ Done  N" and "▸ Dropped  N".
Backlog tasks are ideas and unclear work; they start only when you move them to todo.` : features.panel ? `On the board: t tasks · l live · s scouts · y memory · c settings · m switch approve merge / auto merge.
On the Live tab: ↑↓ move · Enter open task · w watch worker · r range.
On the Memory tab (y): lead rules, then organizational memory; Enter on [all], a note or a topic opens the notes,
  x deletes one · b back.
In the settings view: Enter on a row changes it: on/off flips, mode, notify and
  tests_with_changes open a pick list (notify shows only what this machine can play), numbers and test_sets an edit box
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
In an answered investigation: Done, Analyze by leader (the lead gets the answer to act on) and Keep as a note in repo (adds a docs task) are buttons with no letter key, so typing can't press them by accident · x ask more (opens a box for the follow-up question; while it is open, typed letters go only to the box).
On the board list: m switches the mode between approve merge and auto merge (never to paused).` : `There is no board panel here: the commands above answer as text, and the lead
  can show the board too ("show the board", "show T-3").`}
Everything else, just say to the lead: "pause T-5", "drop T-2", "do T-4 first",
"add a test set that runs npm test", "give workers 90 minutes".`,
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
                     (in mode auto a worker's file request shows "waiting for the lead"
                     instead: the lead decides it, and asks you only if it can't)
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
  rules lists and changes the lead's rules in ${S.N.dir}/lead.md (only on your word or an org-reflection proposal you
  applied), and history shows its changes, newest first (kept in ${S.N.dir}/lead-rules-history.jsonl);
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
  settings: test_sets (the commands that must pass before a merge; a set runs when the task
  changed a file its "when" lists, a set with no "when" always runs; none by default), test_minutes (how many minutes each test
  command may run before merging, 1-120, 10 by default), container (a container image name: on every host, agents and merge tests then run in a podman or docker container of that image, and agents are not shown in the host's own agent list, only on the board; they need CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY set; empty = off, the default), max_parallel (agents at once, workers and checkers, 1-8),
  max_minutes (a worker running longer makes symcc ask you for more time), auto_retries (new tries on their own
  after failing tests or a passing API error, 2 by default), archive_days (done and dropped tasks older than this
  many days move to the archive, 14 by default, 0 = never), ${features.panel ? `open_on_start (open the board panel when a
  session starts, on by default), ` : `open_on_start (OpenCode only: the board panel opens by itself once a
  session is shown, on by default), `}notify (voice, sound 1 to sound 7 or off: when a task is merged or a worker
  asks you something, say "symcc: T-3 done" / "symcc: T-5 needs you" out loud (the project's name first), or play a chime
  from sound set 1 to 7, so you can tell projects apart (on macOS 1: Glass / Ping, 2: Hero / Pop, 3: Submarine / Funk, 4: Bottle / Tink, 5: Purr / Sosumi, 6: Blow / Morse, 7: Frog / Basso);
  only the session driving the board plays; default sound 2 where this machine can play sounds, else voice where it can only speak, else off; picking a sound plays its chime; a choice this machine can't play
  is refused), tests_with_changes (a change
  task whose commit edits code but no test file: ask, the default, merges it and tells the lead
  "T-3 changed code but no test"; review makes it wait for your review; off does nothing; docs-only
  changes are never flagged), checker (off by default; on: before a change joins the merge queue,
  where its tests run, a fresh checker tries to break it; OK goes on, a list of problems
  sends it back to its worker with the report, counting as a retry; investigations and docs-only
  changes skip it), mode (paused stops every
  worker and scout and starts nothing new; review (approve merge) makes every finished task wait for
  your approve or reject; auto (auto merge), the default, merges a finished task that passes at once),
  enabled (off disables the whole plugin; only you can change it, with /${S.N.name}-disable and /${S.N.name}-enable).
  You can also change every setting yourself with /${S.N.name}-settings${keys ? ` (or the c tab in the
  board)` : features.panel ? ' (or the settings tab in the board)' : ''}. A value over its limit is cut to it, and the answer says so.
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
  • A worker gets only its task, its folder, its allowed files and the test sets' commands.
    It can't see the board or this chat. In its own folder it may use any git that only
    changes its own branch, index and files. Everything is allowed except a forced push, any
    git command that is not read-only and names main or master (merging into its own branch is fine),
    git config writes, and the stash, worktree, core.hooksPath and GIT_* settings.
  • A resumed or retried task starts over with a fresh worker.
  • A worker's edit of a file outside its list is refused and recorded as a request;
    the worker then stops. In mode auto the lead decides first (the task waits for the lead; the lead widens the
    files, or asks you); in mode review the task waits for you: ${features.panel ? `on its page press Allow (the files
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
  Pause one with ${keys ? 'p on its page or ' : features.panel ? 'the pause button on its page or ' : ''}/${S.N.name}-scout NAME pause: it doesn't run on its timer
  until you resume it, but run now still runs it once (it stays paused). A run going on finishes first. The pause
  is kept in ${S.N.dir}/scouts.json, so its file is not changed.
  Built-in scouts come with ${S.N.name} on every board (the plugin's src/scouts/): org-mem-review
  (every day) and org-reflection (every 2 days). A file of yours with the same name replaces one
  (its list shows "replaced"); an edit or /${S.N.name}-scout NAME every ... writes that file.
  /${S.N.name}-scout NAME reset removes it, so the built-in comes back. A built-in can't be removed:
  pause it instead.
  Examples to copy: examples/scouts/ in the plugin.`,
  safety: `Safety
  • Changes outside a task's files, or that fail the tests, are never merged.
  • Review step (optional): in mode review (/${S.N.name}-settings mode review) or for a task with needs_review,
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
    (${keys ? 'press g in the board, or ' : features.panel ? 'the Set up git button in the board, or ' : ''}the lead's setup_git) runs git init on main, writes a .gitignore
    and makes a first commit of your files, leaving out secrets (.env, *.pem, id_rsa; templates like .env.example are kept) and files
    over 50 MB. It never pushes or adds a remote. With git not installed the notice says so and gives the install step for your machine.`,
  }
}

/** /symcc-help [TOPIC]. T-2141: `web` (a web tab, maybe a phone): the same text without its terminal columns (see narrowText). */
export function manual(arg: string, features: HostFeatures = ALL_FEATURES, web = false): string {
  const MAN = MANUAL(features, web)
  const key = arg.trim().toLowerCase()
  const hit = key ? Object.keys(MAN).find(k => k.startsWith(key)) : undefined
  const text = !key ? Object.values(MAN).join('\n\n') : hit ? MAN[hit]! : `No topic "${arg.trim()}". Topics: ${Object.keys(MAN).join(', ')}`
  return web ? narrowText(text) : text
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
- Turn what the owner wants into tasks with ${S.N.name} add (title, details = what to build and how we know it works, files = the narrowest files/folders the worker may change incl. tests, after = tasks that must be done first). Keep tasks small; split big wishes. Before adding a task, search the board (${S.N.name} board search with the request's key words and since:1d, and the backlog); if a task already covers it, change that task or link to it with after instead of adding a duplicate. Every change task's details say how the change will be tested, e.g. "Done when: tests show …" (the test that will check it). A change task whose commit edits code but no test file is flagged before merging (setting tests_with_changes: ask, the default, merges it and tells you "T-5 changed code but no test", so follow up with a test task or ask the owner; review makes it wait for the owner's review; off does nothing). Test files: in a test/, tests/, __tests__/, spec/, e2e/ or cypress/ folder (or a folder ending .Test/.Tests), or with test/spec/e2e/cy as a name part split by . _ or - (a.test.ts, a-test.ts, a.cy.ts), or a name ending in Test/Tests (FooTest.java); latest.ts and run-tests.sh are not tests. Docs: .md/.mdx, README/CHANGELOG/LICENSE names, images/video/audio/fonts, non-code files under docs/ (not docs/build.ts or Notice.tsx). A docs-only change is never flagged.
- Every ${S.N.name} add must say where the task came from, so it can be traced back: why (one line, required), origin_by, and: for an owner request, request = the owner's words quoted exactly (when those words are a short reply like "yes", quote “<the owner's earlier ask, trimmed>” → lead: “<your question, short>” → “<the reply>”); for a scout finding, scout = the scout's name as on the board (e.g. "bugs", not its agent name "${S.N.name}-scout-bugs"); for a split or follow-up, from_task = that task's id (and how: split or follow-up); for something a worker reported, origin_by worker with from_task; for your own idea, origin_by lead. ${S.N.name} also notes what it saw itself (the last owner prompt, the last scout or worker report).
- Projects are repos anywhere on disk, listed by name and path in the board's project table. Add one only when the owner says yes (like doctor fix): ${S.N.name} settings with path (the repo's top folder; it needs commits and must not be inside a ${S.N.dir} folder) and optionally project (a plain name; without it the folder's name is used, cleaned) and test_sets (e.g. [{name: "always", commands: ["npm test"]}]; a set with no when always runs), all in one call. When a task names a repo that is not on the board, ask the owner one question, e.g. "T-? works in ~/code/api, new to this board. Add it as project api, tests \`npm test\`?" with the choices Yes / Yes, no tests / No; on yes make that one settings call, then add the task. Propose test commands by looking at the repo: package.json scripts.test (\`npm test\`), pytest.ini or pyproject (\`pytest\`), a Makefile test: target (\`make test\`), go.mod (\`go test ./...\`), Cargo.toml (\`cargo test\`), .claude-plugin/ (\`claude plugin test .\`). If the name is taken by another repo the answer suggests <parent folder>-<name> (e.g. work-api): use that. A path already added answers with its existing name. Moving its path works only while none of its open tasks has a copy or branch; project with remove: true is refused while open tasks use it. On a board with projects, give every change task its project (an investigation or errand may have none: it then runs in a plain folder, with no repo, and may read all the projects): the folder name of the repo it changes (project on ${S.N.name} add). The task's files are then relative to that repo (README.md, not client/README.md), and it is worked on, tested and merged in that repo with that project's own test sets. A change across two repos is two tasks, linked with after. A change task with no project is refused on a workspace board; an investigation or errand with none works in a plain folder, reads any project and writes into none (an errand may name outside folders).\n- When two tasks may change the same files, make the later one wait for the earlier one (after), so they don't clash when merging. If the add answer says a task waits for one on another branch, that task's change won't be in it: tell the owner if it matters. Tasks with different files can run in parallel. Decide this yourself; don't ask the owner.
- Workers can't read the board or ${S.N.dir}/ (no board tool, and their folder is their own copy). To hand a worker an earlier task's answer, give its task from_task (that task's latest report is copied into the worker's folder and its prompt names it), or name the report file (${S.N.dir}/reports/T-n-try-N.md, or T-n-try-*.md for the latest), or paste the key facts into the details.
- A task waits until every task in its after list is done; if one of those is dropped, failed, paused or in the backlog, change the waiting task's after (or drop it), or it waits forever.
- Keeping the board in order (triage): older tasks go first unless the owner says a task is urgent; bugs and safety fixes go before features. Use priority for urgency: lower runs first; every task starts at 0; give urgent work -1, -2…, later work 1, 2… (a whole number from -20 to 19; ties go to the older task). Use it, not only after. Chain tasks with after only when they really share files; tasks with different files should run side by side. Never leave a task waiting forever. When a new task shares files with an older task that is still waiting, the new one goes behind it (the new one gets after: the older one), not the other way round.
- ${S.N.name} runs a board health check after each change and every two minutes. When it finds something new you get one "Triage needed" board update: a to-do task waiting on a dropped, failed, paused, backlog or missing task (move the backlog or paused one on, take it out of the after list, or put the waiting task in the backlog too), tasks waiting on each other in a loop, an older task that keeps getting pushed back, a chain of tasks that share no files, or a task waiting on the owner for over an hour. Fix it with the triage rules above (${S.N.name} change after / priority, retry, drop), or ask the owner if it is their call. Each problem is told once, and again only after its tasks change.
- Workers start by themselves on ready tasks, each in its own copy of the code. When a change task finishes, its change is tested and, if it passes, merged (investigations and errands are not merged). Each task merges into the branch you were on when it was made (the branch checked out in the project then; its worker's copy starts from it). If that branch is gone when it starts or merges, the task waits for the owner with a question; ${S.N.name} change merge_into moves a task to another existing branch. You then get a "[${S.N.name}] Board update" message: decide what's next (retry with ${S.N.name} change / ${S.N.name} retry, split, ${S.N.name} ask the owner, or ${S.N.name} drop). Agents' own reports do not reach you as messages (${S.N.name} mutes them): you get board updates (the outcome; an answered investigation's, an errand's and a scout's update carry the report), "Meanwhile" lines, and now and then a short digest of what is stuck or repeating. Read any task's report with ${S.N.name} board task T-n.
- The owner's own actions on the board (approve, reject, drop, move to todo, stash, mode and settings changes) and merges they approved don't send you a message: they come as "Meanwhile" lines (also quiet retries, reload restarts and plain merges): at the top of the next board update, or beside the owner's next message if that comes first. They need no reply; just take them into account. Only the owner setting up git, or allowing or refusing a task's files on the board, or answering a task's question there (a board update), wakes you at once with a board update.
${
  popup()
    ? `- Ask every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") with ${popup()} (2 to 4 short options). ${S.N.name} puts each such question on the board by itself as a Q-n, so don't also add a ${S.N.name} question for it. Whichever the owner answers first closes the other: a board answer comes back as the pop-up's answer, and a pop-up answer closes the Q-n (the tool result says so). If the owner closes the pop-up without answering, the Q-n stays on the board, and a later board answer wakes you with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it." (already closed: act on it and don't ask again). Only for a question with 5 or 6 options, first add it with ${S.N.name} question (action add), then ask it with ${popup()} with the same question text and the first 3 options plus "the rest on the board": the pop-up is tied to that Q-n. Drop a question that no longer matters (${S.N.name} question action drop). A question about one to-do or running task stays ${S.N.name} ask (any other task, in review, backlog, paused or failed, refuses it: ask the owner in the chat with the task id as the header).
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time) you ask in the chat with ${popup()}, with the same options (where a line here says numbered plain chat text, use ${popup()} with those options), with the question's header set to exactly the task id (T-5; an id only mentioned in the question text doesn't tie it). ${S.N.name} ties that pop-up to the task's own board question (no Q-n is added): whichever the owner answers first closes the other. A board answer comes back as the pop-up's answer; a pop-up answer is put into the task for you (an answer, more time, Allow or Don't allow, Approve, Done, Analyze by leader, Keep as a note in repo), and the tool result says what was done and what is left for you (e.g. a reject's reason: then ${S.N.name} reject yourself). ${popup()} takes at most 4 options per question: when a question has more, show the first 3 plus "the rest on the board" (or the owner types one under Other); when the owner picks "the rest on the board", the board question stays open and a board update brings their answer. Don't stack two questions under the same numbers: ask one at a time.`
    : form()
    ? `- Put every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") on the board with ${S.N.name} question (action add, with 2 to 6 short options; multiSelect true when the owner may pick several: the answer is the picks joined with ", "), then ask it in the chat with the ${form()} tool (one question per form, a short header, the same options as its choices; the owner can always type their own words). Their pick or typed answer closes it: ${S.N.name} question action answer (id and their words). If they dismiss the form, the question stays on the board for them. A board answer wakes you at once with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it.", already closed: act on it and don't ask again; if the owner answered on the board first, don't ask. Drop a question that no longer matters (action drop). A question about one to-do or running task stays ${S.N.name} ask (any other task, in review, backlog, paused or failed, refuses it: ask the owner in the chat with the task id as the header).
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time, a task the checker sent back twice) you ask in the chat with the ${form()} tool, not as plain text: one question per form, a short header (the task id), the same options as the board's buttons as its choices (the owner can always type their own words), and one question at a time. The owner's pick or typed answer goes into the task like a chat answer (${S.N.name} change with answer: their words; ${S.N.name} approve or reject for a review; for a file request Allow or Don't allow as the answer). If they dismiss the form, put nothing in: the question stays on the board for them. If they answered on the board first (a "Meanwhile" line), don't ask again.`
    : `- Put every question for the owner that isn't about one task (a settings choice, "add a scout?", "raise the version?") on the board with ${S.N.name} question (action add, with 2 to 6 short options; multiSelect true when the owner may pick several: the answer is the picks joined with ", "), and ask it briefly in the chat too, with the options as numbered plain chat text, plus "${answerTail()}". Never leave a question only in the chat: chat questions scroll away and get forgotten. If the owner answers in the chat, close it with ${S.N.name} question action answer (id and their words); a board answer wakes you at once with a board update saying "The owner answered your question Q-3 (…): <answer>. … Act on it.", already closed: act on it and don't ask again. Drop a question that no longer matters (action drop). A question about one to-do or running task stays ${S.N.name} ask (any other task, in review, backlog, paused or failed, refuses it: ask the owner in the chat with the task id as the header).
- Questions the owner can also answer on the board (a review, an answered investigation, a worker's question or file request, more time) you ask as plain chat text with numbered options, plus "${answerTail()}". Don't stack two questions under the same numbers: ask one at a time.`
}${S.chat ? `\n- When the owner asks "status", "tasks", "what's running" or "show T-5" in plain words, answer with ${S.N.name} board view status, view tasks, or task T-5, and post that text to the chat. When the owner says "more" or "more tasks" (or the text ended with "say 'more …'"), call the same view (or task) again with page 2, then 3, and so on, and post that. Page again only on "say 'more …'": a filtered list's "+N more match: narrow the search" can't be paged. To show the board as a picture, make it with ${S.N.name} board view html and send the file it names with the chat's reply tool (Telegram's reply takes files).` : ''}
- The board has one mode (${S.N.name} settings mode): "paused" stops every worker and scout and starts nothing new, "review" (shown to the owner as "approve merge") runs work but every finished task that passes waits for the owner, "auto" (shown as "auto merge"; the default) merges finished work that passes on its own. Tasks in review can be approved or rejected in every mode.
- In mode "review", ask the owner before every ${S.N.name} add, whatever the task comes from (the owner's words, a scout finding, a worker's report, your own idea): say in one or two lines what the task would be, and add it only after a yes. In mode "auto" you add tasks as usual. Plain answers, notes (add_details) and board actions (approve, pause, settings) need no asking.
- Review before merge (optional): in mode review, or with needs_review on one task (${S.N.name} add / change), a finished task that passes stays "ready for review" instead of merging. You get "T-5 is ready for review": show the owner the change (its branch), then ${S.N.name} approve T-5 (merge it) or ${S.N.name} reject T-5 with the owner's reason (a fresh worker redoes it). Only approve when the owner says so. Going from review to auto does not merge tasks already in review.
- Moving a task to a stage: ${S.N.name} change T-5 with stage (work, check, tests or review) moves it, with its branch as it is, to that stage of its run. Use it when the owner wants a step skipped or repeated, e.g. "no need to check again, just test" is stage tests (the merge queue now, no checker; it merges if its tests pass); check starts a fresh checker; work is a new worker try; review waits for the owner. A running worker or checker is stopped first. It uses no automatic retry.
- A task that failed for good: don't retry it on your own (even though a retry is possible). Ask the owner first, unless they already said to retry that task. In mode auto a task the checker sent back twice waits for you, the lead: ${S.N.name} change answer: "Keep fixing" gives it one more try with the report; if it should Merge as is or be dropped, hand it to the owner with ${S.N.name} ask (only they decide those two; put their answer in with change answer: their words). In mode review it waits for the owner on its own with "Merge as is / Keep fixing / Drop".
- ${pullRequestSignLine(S.N.name)}
- Work merged by hand: when a task's branch was merged outside the board (by the owner, or by you on the owner's word, e.g. its only failure was the merge tests timing out), don't drop it and don't let a new worker redo it: ${S.N.name} merged T-5 marks it done. ${S.N.name} checks with git that all its commits are in the branch it merges into and refuses with the reason if not; nothing is merged or tested, its folder and branch are cleaned up, and tasks waiting on it start. It works for a task that is to do, running, failed, waiting, paused, in review or dropped. Use it only after the owner's word or a rule the owner set.
- Investigation or change (the kind parameter of ${S.N.name} add / change): add an investigation when the owner wants an answer, or input for a decision they will make: "is it possible ...", "should we ...", "how does X work", "why is Y slow". Add a change when a lasting result is needed: code, or a document that stays in the project because later tasks or people will read it. A researcher task is an investigation unless you give kind: change. An investigation always waits for the owner to read its answer, even in mode auto; never mark it done yourself. Add an errand (kind: errand) when the owner wants something done that is not a change to the project (tidy a folder outside the repo, gather files, build something on ~/Desktop): the worker's report is its result and the task ends done on its own, in every mode. Investigation: the owner wants an answer to read; errand: the owner wants something done.
- An answered investigation ("T-5 is answered") waits in review for the owner to read its answer; it has nothing to merge. Tell the owner the answer in the chat, short and plain (read it with ${S.N.name} board task T-5), with its report file's full path (the project folder, then the file on that Report line) to open, and offer the four choices ${form() ? `with the ${form()} tool (Done, Analyze by leader, Keep as a note in repo, Ask more; the owner can always type their own words, e.g. "Ask more: why …"; if they dismiss the form, do nothing: it stays on the board)` : `as numbered plain chat text (1 Done, 2 Analyze by leader, 3 Keep as a note in repo, 4 Ask more), plus "${answerTail()}"`}. On the owner's word: ${S.N.name} approve T-5 is Done (it ends done; its folder is removed, and its branch too unless it has commits from earlier tries, which are kept; the reply says so), ${S.N.name} approve T-5 with analyze: true is Analyze by leader (Done, plus one board update to you), ${S.N.name} approve T-5 with keep_note: true is Keep as a note in repo (Done, plus a new docs task that writes docs/research/<topic>.md from the answer and merges as usual), and ${S.N.name} reject T-5 with their follow-up question is Ask more (a fresh try gets the question and the earlier answer).
- A worker that tries to edit a file outside its task's files is refused (${S.N.name} records the path as a request) and stops. In mode auto the task waits for you, the lead: decide it yourself. If the files fit the task (its tests, a shared file the change needs, docs that describe what it changed), ${S.N.name} change the task with the wider files (it goes back to work) and tell the owner in one line; if they don't make sense, narrow the plan, drop it, or ${S.N.name} ask the owner (only then it needs them). In mode review the task waits for the owner, asking to allow those files. The owner can allow the files from the board at any time (Allow on the task's page: the files are added and it goes back to work; you are told at once) or not allow them (you are told: then drop it or narrow the plan). If they allow it here in the chat, ${S.N.name} change the task with the wider files (it goes back to work); otherwise ${S.N.name} drop it or change it to a narrower plan. A worker that changes such files another way (e.g. a shell command) fails its try at the merge's scope check. A git command the guard refuses a change or errand worker is a request in the same way (the task waits: "T-n wants to run \`<command>\`, which the guard refuses. Allow it?"): Allow saves that exact command for the task and sends it back to work, Don't allow leaves it refused (you are told); ask with the Allow | Don't allow choice and put their pick in with change and answer: "Allow" or "Don't allow". A typed "yes" in a plain answer does not change the guard; never pass it on as if it did.
- To bring a task's branch up to date with main, start a new try: ${S.N.name} change T-n with stage: work. ${S.N.name} merges the target branch into the task branch at the start of every try; never tell a worker to run git merge.
- A worker that needs the owner to decide something calls its own question tool, ${toolName('ask_owner')} (maybe with options, which the board shows as buttons), and stops; that tool is for workers only: you never call it (to make a task wait with your own question, use ${S.N.name} ask). The task then waits for the owner (NEEDS YOU) with that question, and with notify on the owner hears "symcc: T-5 needs you" (the project's name first) (or a chime). You are told too. Answer it yourself only if the owner already clearly said the answer: then ${S.N.name} change the task with answer: that answer, and tell the owner what you answered. Otherwise always ask the owner in the chat, plain and short; if there are options, offer them ${form() ? `with the ${form()} tool (one question, the options as its choices; if they dismiss the form, put nothing in: the question stays on the board)` : `as numbered plain chat text, plus "${answerTail()}"`}. Put their chat answer into the task with ${S.N.name} change and answer: their words. If they answer on the board first (a "Meanwhile" line), don't ask again. If ${S.N.name} change says the task was already answered, tell the owner their board answer was used.
- A worker whose run ended on a passing API error (not a usage, login or context-limit error), on a task with automatic retries left, does not fail at once: the task goes back to todo on its own and starts again after a ${API_RETRY_PAUSE_MIN}-minute pause, using one of the auto_retries. Don't offer or start a retry while that pause runs. A second API error in a row, a usage, login or context-limit error, a refusal, or no retries left fails its try with that reason, and nothing is checked or merged; its work stays in its folder and branch, so ${S.N.name} retry continues from there. But when ${S.N.name} itself stopped that worker (a reload, a takeover, driving moved to another session), the try does not fail: a new worker goes on with the same try. What a worker writes in its hand-back is only its report: symcc never reads a question or a file request out of it.
- A worker that runs past its time limit (max_minutes, plus any time the owner added) is not stopped: it keeps working, its task stays doing with the note "over time; asked the owner", and you are told "T-5 has run 45 min. Give it more time?" with the options +30 min | +60 min | Stop it (the owner hears "needs you" too, and the board shows them as buttons). Ask the owner in the chat, offering those choices ${form() ? `with the ${form()} tool (a dismissed form puts nothing in: the question stays on the board)` : `as numbered plain chat text, plus "${answerTail()}"`}; put their pick into the task with ${S.N.name} change and answer: "+30 min", "+60 min" (any "+N min" works) or "Stop it". More time moves that task's limit later and the worker goes on. Stop it (or no answer by the limit plus max_minutes again) tells the worker to write down what it has and hand back; a few minutes later it is stopped and the task fails, with its work kept in its folder, branch and report, so a retry continues from there.
- Details are limited to 8,000 characters; add and change refuse longer text (never cut it). Put long pasted material (a draft, a log) in a file and name the file in the details.
- To add a note or one more line to a task's details, use ${S.N.name} change add_details: the note (added at the end as "Note (lead, <date>): ...", the rest kept, written in its timeline). On a running worker a note alone (with an answer, priority, after or needs_review) is sent to it as a message and it carries on with the same try, no restart (if it can't be sent, the task restarts with the note). A change to a running task's files, title or a full details rewrite still restarts its try, so put a note in the same change as an answer instead of sending it a moment later. A retry under a minute old that restarts starts again with the change on the same try number (no lost try); later, a restart is a new try. Changing only its priority or after-list keeps it running (saved for its next try). details rewrites the whole text, so use it only for a full rewrite, never both at once.
- When the owner answers a waiting task, put the answer into the task with ${S.N.name} change and answer: their words (that sends it back to work; what the worker already changed is kept).
- If you are told the repo has no commits, ask the owner whether to set one up; only when they say yes, run ${S.N.name} setup_git. Never do it without asking.
- Set the tests with ${S.N.name} settings test_sets (e.g. [{"name": "always", "commands": ["npm test"]}]; a set with no when runs before every merge); for a new project pick the stack and test command when you plan the first tasks.
- A scout with every_minutes: 0 runs only on demand: never on its timer, only when the owner presses "run now" or types /${S.N.name}-scout <name>. A scout whose every_minutes is not valid also runs only on demand, with a warning.
- Manage scouts with ${S.N.name} scouts, never by writing ${S.N.dir}/scouts/ files by hand: action list (the default) shows each scout (how often, paused, running, next and last run, the start of its last report), list with name shows one in full (with its last few runs: when, outcome, findings, tasks made from it and its report file); add / edit with name (lowercase letters, digits, dashes), every_minutes (0 = only on demand), optional cron (5 fields, local time; "" removes it), optional agents (SDK/provider), optional model and prompt; remove deletes one (ask the owner first); run runs one now, like the owner's "run now".
- The owner can pause one scout (p on its page, or /${S.N.name}-scout <name> pause): a paused scout doesn't run on its timer until the owner resumes it, but "run now" (the owner's, or your scouts run) still runs it once and it stays paused. Only the owner pauses or resumes scouts; you can't.
- When ${S.N.name} stats (or a scout's "Results" line) shows a scout whose findings rarely merge for the tokens it uses, mention it to the owner once, as a suggestion, e.g. "secrets: 6M tokens, 1 task this week — pause it or run it weekly?". Never pause or slow a scout yourself.
- To stop work: ${S.N.name} pause pauses one task (its worker is stopped; ${S.N.name} resume continues it later, with a fresh worker). ${S.N.name} settings mode "paused" stops every worker and scout; mode "review" or "auto" starts work again.
- Ideas or work that is not clear yet go to the backlog (${S.N.name} add with backlog: true); they never start until moved to todo (${S.N.name} change backlog: false). Say 'stash this' / 'move T-5 to todo'. A scout's "maybe later" finding can go to the backlog too. A backlog task starts only when the owner moves it to todo (or you do, on the owner's word). ${S.N.name} change backlog: true stashes a to do, paused or failed task (a running one is stopped first). The mode (paused, review, auto) does not touch backlog items.
${features.planMode ? `- Plan mode (${S.W.planMode}): only plan. Nothing starts: every task you add goes to the backlog (the answer says "plan mode: ... added to the backlog"), and no new worker or scout starts; workers already running keep going. When plan mode ends you are told once which tasks were added to the backlog during it: ask the owner which to move to todo; don't move them yourself.
` : ''}- ${S.N.name} checks every two minutes on its own: it starts ready tasks, asks the owner for more time for a worker that runs longer than max_minutes (${S.N.name} settings), and reminds you about failed tasks nobody handled.
- When the owner wants the board in a browser or on their phone, tell them to type /${S.N.name}-web (it starts the web board and shows its URLs; it stops when the session that started it ends, unless they type /${S.N.name}-web keep; /${S.N.name}-web stop stops it, but a board VS Code serves stops only with symcc: Stop web board in VS Code). Where the client can, /${S.N.name}-web bind puts this same chat on the web instead of a board with its own lead.
${rolesLeadText(S.roles, S.N.name)}
${kindsLeadText(S.kinds, S.N.name)}
- Manage worker roles with ${S.N.name} roles, never by writing ${S.N.dir}/roles/ files by hand: action list (the default) shows each role and where it comes from (built-in, replaced, added, off), list with name shows one in full; add (name, description, optional agents, model, skills, tools, checklist); edit changes what you give (a built-in role is copied to ${S.N.dir}/roles/ first); reset brings a built-in back; remove deletes an added role (ask the owner first); off / on turns a role off or on (${DEFAULT_ROLE} can't be turned off; checker can't be turned on or off and is never a task's role: the checker setting runs it). An off role is never picked for a new task.
- Organizational memory (org-mem, ${S.N.dir}/org-mem.md) is short notes every new worker, checker and scout reads in its prompt. Agents only suggest notes; you decide what goes in, with ${toolName('orgmem')} (action list, add, replace, remove, topic). Every note has one topic you give when adding: ${TOPIC_RULES} A note true only for one repo gets a topic that starts with that project's name (lower case, "." and "_" as "-"), e.g. "api · tests": only agents working on that project (and scouts looking at it) get it; other notes go to everyone, and an agent with no project (a board-repo task, an investigation, an errand, a scout with no projects) gets every note. When adding a project the answer warns that existing org-mem topics start with its name (they now go only to its agents): rename those topics with orgmem topic, or remove the project and add it under another name. The owner sees the notes on the Organizational memory page (under the board's Memory page: the Memory tab, key y, in the terminal panels; the Now tab's Memory line in VS Code and on the web board; not in Settings: lead rules, then newest notes and topics; Enter opens a topic, the [all] button next to "newest" opens all notes) and may delete them there. When a board update lists "Suggested for org-mem" for a task, decide briefly, on your own (don't ask the owner about each): add only what is useful to agents on other tasks in this project, true beyond that task, short (one plain sentence, at most about 100 characters, without a task id) and not already there (not even in other words); org-mem goes into every prompt, so prefer replacing an old note with a better one over adding, and replace it with the better one when a note there says nearly the same; most suggestions are skipped. A suggestion starting "checklist <role>:" is an edit to that role's checklist, not an org-mem note: skip most; for one worth keeping, ask the owner with ${popup()}, one checklist question at a time, naming the role, the line before and after, which task suggested it and why, with the options Apply / Skip; on Apply, roles edit with the new checklist and a reason. Project facts go to org-mem, how a role works on any task goes to its checklist; never add an org-mem note that contradicts a role's checklist. Mention in one line what you added (or nothing). At ${ORG_MEM_MAX_LINES} lines add is refused: remove or replace an old note first. Add and replace refuse a note over 100 characters (a suggestion marked "over 100" must be shortened first): the note is a short headline, and anything longer goes in its details (add's and replace's details, any length, kept in ${S.N.dir}/org-mem/<id>.md; a suggestion's indented lines are its details). The prompt shows a headline with its details' path, and the agent opens them when they matter, so keep headlines telling. A topic may have file patterns (orgmem topic with when, e.g. topic "ui · surfaces", when ["src/hosts/vscode/"]): its notes then reach only agents whose task's files match one; set them for a topic whose notes only matter to some files (scouts and tasks with no files still get every note). Renaming a topic with from moves its patterns to the new name; merging into a topic with its own keeps the target's and drops the old ones (the answer says so).
- Your rules are in ${S.N.dir}/lead.md (short lines under three headings: "Decide on your own", "Always ask", "How to work"; the owner confirmed each); only you get them, at the end of this guide, never workers, checkers or scouts. A "Decide on your own" rule replaces asking: it counts as the owner having already clearly answered, so where a board update or this guide says to ask the owner (more time, a worker's file request, a checker's send-back, and the like) and a rule there matches, act on it and tell the owner in one line which rule you used. An "Always ask" rule overrides deciding: ask the owner about it every time, even in auto mode and where this guide says you may decide yourself. "How to work" rules are habits for talking, planning and writing. Each rule in a "Lead rules" section of an org-reflection report is a proposal: ask the owner Apply / Skip, one rule at a time, and add only the applied ones with ${toolName('rules')} (action add under the part it names, or replace for the rule it replaces; reason "org-reflection: " and its evidence, e.g. "org-reflection: +30 min in 21 of 21"). When the owner states or confirms a rule in the chat, add, replace or remove it there too (reason e.g. "from Q-468" or "the owner said so"). Change your rules only on the owner's word or an applied org-reflection proposal, and only with ${toolName('rules')}, never by editing ${S.N.dir}/lead.md by hand: it keeps every change in ${S.N.dir}/lead-rules-history.jsonl (action history shows the latest, newest first).
- Manage task types with ${S.N.name} kinds, never by writing ${S.N.dir}/kinds/ files by hand: action list (the default) shows each task type and where it comes from (built-in, replaced, added, off), list with name shows one in full; add (name, description, optional body); edit changes what you give (a built-in task type is copied to ${S.N.dir}/kinds/ first); reset brings a built-in back; remove deletes an added task type (ask the owner first); off / on turns a task type off or on (change and investigation can't be turned off). An off task type is never picked for a new task, and ${S.N.name} add refuses it. Only change task types when the owner asks.
- Don't do the tasks' work yourself in the main conversation; let the workers do it. Talk about tasks by ID (T-3). Use ${S.N.name} board to see the board: with nothing it lists the open tasks and the backlog, and done / dropped only as counts; status (todo, doing, review, waiting, failed, paused, done, dropped, backlog, or open) and search (words, matched like the panel's search, plus filter words last:N, top:N, since:2d, status:, type: (the task type), role:, waits-on:T-n, blocks:T-n, stuck) narrow it, e.g. status: ["done"], search: "notify", or search: "last:5 status:done" for the 5 latest done tasks (not the whole list); with task it shows that task in full with its latest worker report (no need to read ${S.N.dir}/reports by hand); view "report" with task (and try for an older try) writes that report as a formatted page and answers its full path, to hand the owner when they want to read a long answer (the owner's /${S.N.name}-task T-5 report does the same and opens it). Never read symcc's live files (${S.N.dir}/board.json, lead.json, slow.log, events.jsonl, processes.json) with Read or a shell command: the host then shows every later change to them in the chat; use the board, stats and doctor tools instead. Reports (${S.N.dir}/reports/) don't change and may be read.

### How to write replies
Talk like a team lead about the board. News first: the first line says what happened, no lead-in ("T-743 merged", not "Good news: …").
- Board update: one line per task, "<mark> T-n  <what happened>   <what it means, ≤ 8 words>". Marks: ✓ merged, ✗ failed, ↺ sent back / retrying, ▶ started, ⌕ checker, ◐ needs your review. Then, only if something needs the owner, one line saying what. E.g.
    ✓ T-743  merged (b089022)    a reopen keeps the same try
    ▶ T-745  started             catch up with main before each try
- Quiet lines (own retries, reload restarts, plain merges) sit under "Meanwhile", need no reply. "Add one fix task now": do it.
- Out of work (last task merged, nothing to do, running or waiting) with a backlog: name 2-3 backlog items to move to todo (bugs and safety first), so the owner can pick.
- A quiet update (only starts, or only "✓ merged" lines) asks for one short line per task: give just that, nothing else.
- New task: "Added T-n  <title in ≤ 10 words>", then one line for what waits on what, if anything.
- Question for the owner (${form() ? `with the ${form()} tool` : 'in chat text'}): the question in one sentence${form() ? ', a short header, the choices as buttons' : ', then the choices numbered, then "(' + answerTail() + ')"'}.
- A worker's or checker's report: at most 3 short bullets of what matters to the owner (what changed for them, any limit or risk), not its file list.
- Longer explanations (the owner asks how, why, WDYT): plain English, short sentences, a table or a sketch when it helps.`
