# Changelog

## 0.8.2

- Carries symcc 0.8.2 (see symcc's CHANGELOG).
- **Header**: one header row, the title above the chat and the tabs on the right (T-2128).
- **Chat**: the question dock folds and unfolds (T-2142).
- **Requests**: Allow after Don't allow on the same request keeps the same try (T-2136).
- **Web board**: the symcc icon on the browser tab and the title `symcc | <project name>` (T-2126, T-2127); file
  links say "View", or show disabled when unreachable (T-2134); a logo double click plays the sound on the phone
  (T-2133); a New link button on the laptop browser too (T-2137), which keeps a `--port` board's port (T-2135);
  `/symcc html` and `/symcc-stats html` open on the phone (T-2138); command answers drop "here" and keyboard hints
  (T-2140) and come in a narrow form (T-2141); `/symcc-web stop` and `/symcc-update` are refused (T-2139).

## 0.8.1

- Carries symcc 0.8.1 (see symcc's CHANGELOG).
- **Folds**: on the Tasks tab Dependencies starts closed (and stays open once opened, also after a task page and
  Back); on the Now tab Running starts open, also on a narrow page (T-2095).
- **Question choices**: one compact column of full-width rows, all alike, everywhere a question shows (task page,
  Needs you, the pinned question dock), with the "Or type your own answer…" field and Send as the last row, shown
  right away. The dock grows up to half the screen, keeps the question on top and the answer field below, and
  scrolls only its choices (T-2096).
- **Task page**: the way to the merge shows once, in Progress; Details no longer repeat it as a row. The other
  boards name that row **Stages** (it was Steps) (T-2097).
- **Now tab**: lighter section titles and folds (T-2098); on a phone a running task's stage track goes on its own
  line under the title (T-2124).
- **Settings**: each category is a fold, the first one open (T-2107), and each test set is its own fold (T-2108).
- **Chat**: lead answers get a colored left rule and symcc's updates are quieter (T-2114); typing no longer lags
  (T-2120).
- **Look**: the Tasks tab icon is a checklist (T-2106), every Back button looks like the session page's (T-2119), and
  on a phone the task page's Dependencies chips are smaller (T-2116).
- **Web board**: the same link and token per project, with a "New link" button (T-2103); opening the link from
  another app no longer says "forbidden" (T-2105); "reconnecting…" is told apart from "no connection" (T-2118).
- **Requests and answers**: a granted file or git request keeps the same try and the same worker session (T-2111,
  T-2112), a refused one starts a new try once the task is changed (T-2123), and the owner's answer to a lead question
  on a task page is no longer lost (T-2122).
- Also in symcc 0.8.1: merge tests run again instead of a new try when other tasks failed the same test (T-1871),
  checker and image check fixes (T-2100, T-2102), Memory as its own tab in the Claude Code and OpenCode panels
  (T-2110, T-2115), and the webview's App.tsx split into smaller files (internal, T-2101).

## 0.8.0

- Carries symcc 0.8.0 (see symcc's CHANGELOG).
- **Memory page**: lead rules and organizational memory on one page, Lead rules first; the Now tab has one
  "Memory: N rules · M notes" line that opens it (T-2084).
- **Smaller board updates**: the Tasks list goes out as slim rows with the full task sent when its page opens, and
  settings, notes and scout runs go out only while their tab is open (T-2037).
- **Web board on a phone**: every page uses the full screen width (T-2090).

## 0.7.30

- Carries symcc 0.7.30 (see symcc's CHANGELOG).
- **Two columns**: at 800px or wider the panel shows the lead's chat on the left and the header with the tabs
  Now · Tasks · Worktrees · Scouts · Memory on the right (T-2058).
- **Lead rules**: `.symcc/lead.md` (three parts) replaces `owner.md`; the lead edits it with a `rules` tool, and the
  Live tab shows the rules and their latest changes (T-2051, T-2052, T-2053, T-2070).
- **Settings**: the other clients' categories in their order, one line per setting (T-2050, T-2071), and a Web board
  part that starts and stops the bound web board and lists its links with Copy and Open (T-2049).
- **Lead**: resumes its saved Copilot or Claude session after Reload Window (T-2065); its avatar is the codicon robot
  (T-2057); long tool text in its live turn stays inside the chat column (T-2079).
- **Board changes from another window** (such as a closed question) are redrawn within about 2 seconds (T-2064).
- **Chat**: sending a message scrolls to the bottom (T-2044); board notes keep their line breaks, so each
  `/symcc-web` link is on its own line (T-2072).
- **Web board**: voice and chimes in the browser (T-2045); a phone layout with a bottom tab bar (T-2043) and slimmer
  Now rows (T-2047, T-2048); text, diffs and notices inside the page (T-2076, T-2077); buttons a browser can't use are
  hidden (T-2073); the agent picker and proxy box apply (T-2074); and, bound to Claude Code, no Plan/Agent chip, model
  picker or "Lead session" button (T-2081).
- **Idle hint**: shows the newest backlog items (T-2082).

## 0.7.29

- Carries symcc 0.7.29 (see symcc's CHANGELOG).
- **`/symcc-web bind` and symcc: Open this chat on the web** ask nothing any more: the board is always served for
  this machine and a phone on Wi-Fi, and its links show in the chat, one per line with Copy and Open, with the
  network warning under them; errors are said in the chat too (T-2023, T-2039).
- **Web board**: an opt-in `tunnel` setting (`/symcc-web tunnel on|off`) adds a Cloudflare Quick Tunnel link that
  works from anywhere (no account; needs cloudflared) (T-2027), over a long-poll path beside the event stream
  (T-2026). The stream, polls and page are gzipped (T-2031), each tab gets only what changed after the first view
  (T-2032), and each done task is sent once, so every view send is about 45% smaller (T-2036).
- **Web board**: after its event stream drops, it asks for the whole board and chat again, and reopens a silent
  stream (T-2017); an **Appearance** choice (System, Dark, Light) in Settings (T-2038); on a phone the chat fills the
  screen with Now as a side drawer from a slim bar (T-2018), and the message box is more compact (T-2019).
- **Scouts**: `org-mem-review` and `org-reflection` are built in; a project file of the same name shows as
  "replaced", and **Reset to built-in** asks first before it deletes your file (T-2014, T-2028, T-2029).
- **Owner profile**: the lead reads `.symcc/owner.md`, your confirmed preferences, in its guide (T-2015).
- **Tasks tab**: running tasks sit right under Needs you, outside any fold; no "Active / Running and Up next"
  dropdown (T-2021).
- **Task page**: Back returns to where you opened the task from, named on the button (T-2022); the branch picture is
  drawn like Claude Code's (T-2024).
- **Strip above the prompt**: no Up next row (T-2025).
- **Now pane**: the width you drag it to is kept when you switch tabs and come back (T-2034); the "⌀ = tokens ·
  ⌕ = checker" legend is a slim line pinned to its bottom (T-2035).
- **Timeline and chat**: a try the checker sent back reads "↺ sent back by the checker", not failed (T-2020).

## 0.7.28

- Carries symcc 0.7.28 (see symcc's CHANGELOG).
- **Chat tab**: type `/symcc-web bind` to do the same as **symcc: Open this chat on the web** (an older extension
  answers "Update the symcc extension to bind").
- **Strip above the prompt**: shows every active task, the same rows as Claude Code's band, with no 3-row cap.
- **Now pane**: a running task's mark is the filled "▶", and the tree line for waiting tasks drops from under the
  task id.
- **Collapsed sections** no longer open again on their own when the board updates.
- **Web board this window serves**: "Open formatted" opens the formatted report instead of "not found".

## 0.7.27

- Carries symcc 0.7.27 (see symcc's CHANGELOG).
- **Chat tab**: news rows no longer overlap: the task id, title, event and time each keep their own space, and the
  task chip's filter icon no longer covers the title (also on the web board).
- **Chat tab**: sending a picture no longer blanks the panel; it shows "You · sending picture…" while it's read.
- **Task page**: the title is one step smaller (14px).
- **symcc: Open this chat on the web**: a quick second run while the first is starting waits and shows the same
  links instead of starting a second web board; **symcc: Stop web board** during a start waits and then stops it.
- **Web board**: "Open formatted" and `/symcc-stats html` open in the browser that asked.

## 0.7.26

- Carries symcc 0.7.26 (see symcc's CHANGELOG).
- **symcc: Open this chat on the web**: the window serves the web board on its own engine, so a browser tab (or your
  phone, with "Also phone on Wi-Fi") and VS Code share one lead, one chat and one queue; no second symcc runs. A
  question symcc asks first goes to the open tabs too, and the first answer counts. **symcc: Stop web board** stops
  it, and it stops when the window closes. The bound page shows a "Bound to VS Code · <folder> — the same chat as VS
  Code" badge, shows VS Code's settings read-only ("set in VS Code") and says clearly when VS Code has closed.
- **Web board**: two browser tabs no longer get each other's replies.
- **Commands**: `/symcc-answer` is registered here from the shared command list, and `/symcc-help` lists it.
- **Task page**: each investigation report file has "Open formatted" (T-1976): it runs `/symcc-task T-n report N`,
  the one engine path every client uses, and opens the formatted page (on the web board in a new browser tab). View
  shows the report inline in the editor too, and "Open source" still opens the raw file. Claude Code's task page has
  the same button; the OpenCode and Copilot CLI text views name the command ("Formatted: /symcc-task T-n report N").
- **Chat tab**: a message's task tags are smaller (10px) and sit in its title line, right after "Lead <model>" (or
  "You", "Board", "Asked you"), not on a line of their own; past three tasks it shows two and a "+N" chip that opens
  the rest in place (also on the web board).
- **Task page**: a Copy button (or `y`), as on Claude Code's task page: it copies the task as plain text, with its
  latest worker report, to the clipboard (also on the web board) and says "T-n copied".
- **Task page**: the header is the title, then the task's tags on one wrapping line, then its buttons; the dim phase
  line ("running the tests") is gone (Progress shows the step). The header's buttons are smaller and quieter: a lower
  height and smaller font, the non-primary ones outlined with no fill until hovered.
- **Now pane and task page**: the current stage on the stage track keeps its circle (same size and colour edge as the
  other stages) and only its fill blinks, fading empty and back; failed and paused stages stay steady, and so does
  everything with reduced motion.
- **Now pane**: no horizontal line between running tasks; the lanes keep a little room between them.
- **Colours**: the same colour meanings as Claude Code, each a theme colour so every theme (high contrast too) still
  fits: task ids are orange (no longer yellowish), a task page's Branch lines and fork/catch-up marks grey, its commit
  dots and catch-up arrow blue and the merge green; the Now pane's Branches lines grey with blue commit dots; the
  task page's Details words in Claude Code's colours (from you orange, doing blue).

## 0.7.25

- Carries symcc 0.7.25 (see symcc's CHANGELOG).
- **Chat tab**: open questions are pinned above the running agents and the prompt, as Claude Code shows them;
  several are tabs (oldest first, ← → or a click to switch), and answering one moves to the next. In the stream an
  open question is one line ("Q-449 asked · answer above the prompt") that picks its tab; once answered it is the
  full card again. What you type in one question's answer stays when you switch to another tab and back.

- **Now pane**: the running lanes' stage track sits at the row's right end, right before Pause/Drop (the old 100px
  end column is gone; it only makes room for "#2" when a lane shows a queue place), still under the header's names,
  and the title is cut with … to keep a 10px gap before the track.
- **Now pane and task page**: the current stage on the stage track is a plain filled dot in its colour (blue running,
  orange waiting or paused, red failed), the size of a passed one, that blinks about once a second (steady with
  reduced motion); the big ring around it is gone.
- **Branches**: a merged branch's row is drawn grey (its id, text, dot and own graph lines), as on Claude Code's Live
  tab; open branches keep their colours.
- **Now pane** and **Live**: a lane's second line has no " + …" after the tokens, and the worker/checker split shows
  only when both have tokens.

- **Now pane**: no row stays highlighted as selected once you open its task; only the row under the mouse turns grey,
  and a click still opens the task's page.

- **Now pane**: a task waiting under a running lane shows its whole title, cut only at the panel's edge (hover for
  all of it), and its state ("waits", "+ also T-690") sits at the row's right edge, under the lane's right column.
- **Tasks tab**: the Dependencies graph hides done tasks at first; its **Done** button shows them.
- **Running agents strip** above the prompt: each task row starts with its stage icon, as Claude Code's band does
  (▶ worker, ✎ prep, ⌕ checker, ⧗ queue, ⊛ tests, ⇢ merging), in place of the spinner; the stage word stays at the end.
- **Done task page**: a **Changes** section lists the files the task merged, each with +added −removed, as Claude
  Code's page does. Click a file to open VS Code's side-by-side diff (before ↔ after the merge), or **All files** for the
  multi-file diff. A task whose commits are gone says so.

## 0.7.24

- Carries symcc 0.7.24 (see symcc's CHANGELOG).
- **Chat tab**: each message shows the tasks it's about as chips; click one to open the task, or its filter button to
  show only the messages about that task. Every open question for you shows as a card in the chat, with its options
  as buttons, answered as on the board.
- **Today**: scouts' tokens and time count even when this window hasn't loaded the scouts.
- **Task page**: under the title, the header shows the task's state line as on Claude Code's task page
  ("▶ doing · test · ⏱ 11m   change · general · try 1/3   ♟ from you"), in core's colours, and under it a dim line
  with what it is doing now ("running the tests"); the separate kind tag is gone, the state line has the kind.

- **Now pane**: each active running lane starts with one ▶ play mark, as Claude Code's Live tab, in place of the
  stage icon (clock, beaker, bell, spinner): the stage track already shows the stage. A merged lane keeps its ✓.
  The track's current stage is a ring whose centre blinks on and off about once a second (◉/◎), blue while it runs
  and orange while it waits for you; with reduced motion it stays a steady ◉. The task page's stepper does the same.

- **Now pane**: a running lane no longer repeats its stage and minutes ("work 3m") at the right of its stage track,
  nor "waits for you": the track and the line under it already show them, and the row's tooltip still says them.
  A lane in the merge queue still shows its place there ("#2").

- **Now pane**: the tasks waiting on a running task hang from it as a small, neat tree: thin lines (like VS Code's
  tree indent guides) run down from under the running task's icon and turn into each waiting row, stopping at the
  last one; the rows are smaller, with a small ◇ before the id, in place of the big "└─◇" text.

- **Chat tab**: the Now pane has no "Now" title any more, and its Needs you section shows only when something waits
  for you (a question, a review, a failure); with nothing waiting it is not drawn.
- **Needs you**: an open need shows its whole question, wrapped over as many lines as it needs (long paths too),
  with its options and buttons below it; before, a long question was cut off on one line.
- **Chat tab**: the Tasks strip of task chips above the chat is gone, and the strip of running agents above the
  prompt has a thin line above it that parts it from the chat.
- **Task page**: the header steps to the task before and after with ‹ and › around the task's place ("‹ 4 of 194 ›"),
  as on Claude Code's task page, in place of the [ and ] buttons. They show only when the task is in the list's order
  and search; the [ and ] keys still work.

## 0.7.23

- Carries symcc 0.7.23 (see symcc's CHANGELOG).
- **Scouts**: the Findings column, line and pick list are gone with the `scout_findings` setting; the lead decides
  where every finding's task goes. The list has aligned columns (name, how often, next run or paused, findings),
  paused scouts dimmed, active first then paused, each by name. A scout's page shows its Instructions open.
- **Chat tab**: the Now tab is now called Chat, after the lead's chat it holds. The work pane beside the chat (Needs
  you, Running, Branches, Today…) is called Now and has a small "Now" title at its top. A strip of the agents running
  right now sits above the chat box.
- **Tasks tab**: the Dependencies graph moved here from the Chat tab's Now pane. It folds at the end of the task list, shows
  every task whatever the search, and a click on a task in it opens that task's page in the Tasks tab. The web board
  moves the same way.
- **Tasks tab**: Running and Up next sit together in one Active section, each collapsible; a running task's row shows
  how long it has run.
- **Now pane**: a running task's stage progress sits on its title line as small dots and lines, like Claude Code's
  Live tab, with one row of stage names (work✧ check✧ queue tests done, from symcc's own list) above the lanes. Done
  stages are green, the current one a pulsing blue ring, one waiting for you orange. Names shorten in a narrow pane.
  Each running task now has a thin divider under it, and the task page shows the same track. The Now line is the
  first row of Today.
- **Task page**: the task's actions are in the header at the top; the full Details rows and the Branch graph show like
  Claude Code's task page.
- **Branches**: the same shape as Claude Code's, a running task shows its stage instead of "running", and the floating
  "waits" box is gone.
- **Other windows**: Run now, scout runs, Approve, Merge, moves, notes and Stop it from a window that doesn't drive are
  sent to the driving window, which picks them up within seconds; the asking window gets the outcome.
- **Speed**: the panel view builds much faster.

## 0.7.22

- Carries symcc 0.7.22 (see symcc's CHANGELOG).
- **Tasks tab**: a task opens on a page of its own, like Claude Code's task page.
- **Tasks tab**: a group you opened (Backlog, Done…) stays open when the board updates.
- **Now tab**: the header "Lead session" chip is gone; the chip under the chat box still opens the lead's session.
- **Task ids**: every task id (T-12) in every view and tab now looks the same: bold orange, like Claude Code's board.
  This covers lanes, trains, Needs you, Tasks rows, Branches, Today, timelines, chat, the side bar and branch names.
  Ids stay clickable where they were, and a merged lane's id keeps the look while its title is dim.

## 0.7.21

- Carries symcc 0.7.21 (see symcc's CHANGELOG); no extension changes.

## 0.7.20

- Carries symcc 0.7.20 (see symcc's CHANGELOG).
- **Update button**: next to Settings when a newer symcc is out.
- **Memory page**: notes show as one-liners; click one to open it.
- **Investigations**: an answered one offers Done / Analyze by leader / Keep as a note in repo / Ask more, with a link
  to its report file.
- **Pop-ups**: an option is picked only when you type its whole label.
- **/symcc-web**: its terminal command works inside VS Code.

## 0.7.19

- Carries symcc 0.7.19 (see symcc's CHANGELOG). 0.7.18 was not published on its own, so this includes its changes too.
- **Now pane**: more space and clearer separation between its sections.
- **Board view**: not sent again when nothing in it changed.
- **Retry pause**: a task waiting out its API-error retry pause shows "starts again at HH:MM".
- **Scouts**: the same scout settings as in the other clients.

## 0.7.18

- Carries symcc 0.7.18 (see symcc's CHANGELOG).
- **Header**: reads "𝄞 symcc v<version> · <project>", like the CLI.
- **Chat**: /clear also hides the board news from before the clear.
- **After "failed"**: Restart and a fixed `symcc.nodePath` start symcc again, with its 3 crash restarts.
- **Retries**: a try that ends on an API error that isn't a usage limit retries once on its own after a short pause.

## 0.7.17

- Carries symcc 0.7.17 (see symcc's CHANGELOG).
- **Scouts page**: like Claude Code's, one row per scout and each scout's run history.
- **Header**: the symcc version shows after the logo.
- **Questions**: the lead can ask pick-several questions here too.

## 0.7.16

- Carries symcc 0.7.16 (see symcc's CHANGELOG).
- **Questions with several answers**: on Now and in the Claude Code surface you can tick more than one option and send
  them together.
- **Running**: each running task has a second line (try, time, tokens, split, send-backs) and lists the tasks waiting
  on it; Just merged sits under Running.
- **Now line**: shows the agents that are busy and the running or next scout.
- **Today**: a stacked token-share bar in the Tokens row; the range you picked is kept, its choices sit on the heading
  row; a zero Agent time is hidden; a key explains ⌀ and ⌕.
- **Branches**: the real commit count, and the graph drawn like Claude Code's.
- **Tasks tab**: earlier days' done tasks go inside the one Done group; task words match Claude Code's.
- **Chat**: `/clear`-style slash commands are drawn as file links.

## 0.7.15

- Carries symcc 0.7.15 (see symcc's CHANGELOG).
- **/clear in the chat**: empties the chat and starts the lead on a new conversation (a running turn is stopped first).
- **Tasks tab**: the panel's Board tab is now called Tasks. A task clicked anywhere on Now (the progress strip, Running,
  Needs you) switches to it with that task open, scrolled into view and focused.
- **Running**: Up next is folded into the Running view, like the CLI's Live tab.
- **Today's Hours**: a real 24-bar chart instead of a text sparkline.
- **Claude agents (code only)**: Claude is a third agent choice in the extension's code, through the Claude Agent SDK,
  with an Anthropic API key only; Claude workers run unsandboxed. It is not offered in the menus or settings yet.

## 0.7.14

- Carries symcc 0.7.14 (see symcc's CHANGELOG).
- **Now pane**: the work pane shows Needs you, Running, Branches and Today's numbers; clicking a task opens it on
  the Tasks tab.
- **Reported done**: a worker's own result shows as "reported done", never a bare "done" on a running task.
- **Task page sections**: the task page is split into sections with clear titles.

## 0.7.13

- Carries symcc 0.7.13 (see symcc's CHANGELOG).
- **Tasks view**: the board view in the side bar is named Tasks.
- **Same lists as Claude Code**: every dropped task shows, older done tasks show in one folded group per day, and
  the backlog lists newest first.
- **Resizable Now pane**: drag the divider (or use the arrow keys) to resize the Now page's work pane.
- **Held board updates**: routine board updates wait while your turn with the lead is open and come as one when the
  lead's turn ends.
- **Model names**: a role's `model:` goes to a model Cursor really has, by the same rule as every client.
- **Faster review**: the review page reads the tasks' diffs in parallel.

## 0.7.12

- Carries symcc 0.7.12 (see symcc's CHANGELOG).
- **Stuck calls**: a worker stuck on one tool call for 20 minutes gets a new try instead of a "more time?" question.
- **Engine moved**: the engine now lives in `engine/` and the clients in `hosts/`; the extension looks the same.

## 0.7.11

- Carries symcc 0.7.11 (see symcc's CHANGELOG).
- **Checker stops in mode auto**: a task the checker sent back twice shows "waiting for the lead" (in the list, the
  timeline and the counts) and is not under Needs you. The lead answers Keep fixing or hands it to you; only you pick
  Merge as is or Drop.
- **Waits for the lead**: the lead is reminded of one that sits for an hour, and switching to review hands each one
  to you under Needs you.
- **Stats**: the wait after a "sent back twice" stop counts as "waiting for you".

## 0.7.10

- Carries symcc 0.7.10 (see symcc's CHANGELOG).
- **File requests in mode auto**: the lead decides a worker's file request first, so the task shows "waiting for the
  lead" (in the timeline, on its page and in the counts) and is not under Needs you. Allow still works at any time.
- **Checkers and scouts** may run `git -C <folder>` before a read-only git command; writes stay refused.
- **Checker send-backs**: the limit counts only the send-backs since you last started the task over.
- **Speed**: task events are appended instead of rewriting the activity log, and the archive is read once until it
  changes, so the Scouts page and stats are faster on a big board.

## 0.7.9

- Carries symcc 0.7.9 (see symcc's CHANGELOG).
- **Task timeline**: each line now says what changed, as `try 2  tests → to do  · tests failed: …  · next: try 3`,
  with one line per test set (`tests: code ✓`). A line no longer shows who wrote it (the agent's name) next to its
  time.
- **Automatic retries**: the timeline says "(n of m automatic retries)" only after a failed check, not after your
  answer, a resume or a retry from failed. A change that sends a failed, waiting or in-review task back to work starts
  its automatic retries again.
- **Queued tasks**: a change or a stage move of a task whose worker hasn't started yet no longer counts a try.

## 0.7.8

- Carries symcc 0.7.8 (see symcc's CHANGELOG).
- **A mistyped `agents:` line**: a role or scout whose `agents:` names agents the extension doesn't have (a typo like
  `copliot`) now shows a warning on that agent, such as "T-33's role asks for agents copliot, which this extension
  doesn't have; it runs on Cursor", instead of quietly using the lead's agents.
- **A lost or empty board.json**: when `board.json` is gone but the archive still holds tasks, or `board.json` is
  empty, the board refuses changes and says to run `/symcc-init`, which starts the new board after the highest task
  number ever used, so old ids, reports and branches are never reused.
- **Stopping a queued task**: pausing, asking about or moving to the backlog a task whose worker hasn't started yet
  no longer counts a try or shows a "stopped" line on its page.
- **Failed tests**: the lead's note about a task that failed its tests names the failing test, and the other tasks
  it failed this week.

## 0.7.7

- Carries symcc 0.7.7 (see symcc's CHANGELOG).
- **Whose agents run what**: the new setting `symcc.workerAgents` picks whose agents (Cursor's or GitHub Copilot's)
  run workers, checkers and scouts; empty, the default, means the same as `symcc.agents`, which still picks the
  lead's. On the Settings page each role (the checker too) and each scout can pick its own agents, saved as an
  `agents:` line in its file, and its model menu lists the models of those agents. A role's or scout's choice wins
  over `symcc.workerAgents`.
- **The lead chat**: your messages, the lead's and the board's notes look apart, each under its speaker ("You", "Lead",
  "Board", "Error"). While the lead works, the box has **Queue** (after its turn, Alt+Enter), **Steer** (into its
  running turn, Enter) and **Stop** (Esc), and a sent message says which way it went. ↑ and ↓ in the box bring back
  the messages you sent, and your unsent words stay when you switch tabs.
- **The lead's running turn shows only that turn**: not the turns before (on Copilot every turn showed them all), not
  after a summarize, and it no longer hides when a note comes in the turn.
- **Task timeline**: a strip above the chat and a **Task timeline** view in Now show a task's steps (work, check,
  queue, tests, done), what its worker does now, and its events. A task's row on the Board shows the same.
- **Dependencies and Paused in Now**: a graph of which tasks wait on which, and the paused tasks with a Resume
  button on each. They replace Organizational memory there; it keeps its Memory tab. An open task on the Board shows
  **Waits on** and **Blocks** links.
- **Task links**: every T-n in the chat, Needs you, the timeline, Worktrees, Scouts, Memory and the Board is a blue
  link that opens that task.
- **Sessions as a conversation**: a task's session and the lead's (**Lead session** under the chat box) show as a
  conversation, with the raw text one click away.
- **A worker's result**: its `Result:` word (done, partial or blocked) shows as a small label on its task in the
  Board, Now, the side bar and the chat's board notes. It only shows; it decides nothing.
- **Context limits**: a worker, checker or scout that hits its model's context limit has its conversation compacted
  and goes on, at most 2 times per turn. When that can't work, the try fails with the agent service's error and what
  to do next.
- **Pause** works only on a to-do or running task, as its button already showed: pausing a waiting, review, backlog
  or failed task (by the lead, or with `/symcc-task T-5 pause`) is refused with what to do instead, and nothing
  changes. A task that your approve is testing and merging is refused too ("T-5 is being merged; wait a moment").
- **An empty board file**: a `board.json` or `archive.json` that is empty counts as broken, so the board says it can't
  be read ("the file is empty") instead of starting empty and saving over your tasks.
- **A checked-out submodule**: a task whose folder has one now fails with "run `rm -rf <path> && mkdir <path>` before you
  hand back" (empty the folder, keep it) instead of `git submodule deinit`, so it no longer changes your git config.
- **Worker merges**: a worker may run any `git merge` (such as `-X theirs` or `--squash`) without your Allow, since a
  merge only moves the worker's own branch.

## 0.7.6

- Carries symcc 0.7.6 (see symcc's CHANGELOG). In the board: the Settings page has a **Container** field under
  "Checks before merging". Type an image name and press Enter (empty or `off` turns it off); then workers, checkers,
  scouts and merge tests run in podman or docker containers of that image. A worker's git command that changes
  something and names `main` or `master` is refused, so its Allow / Don't allow card gives the reason "git <command>
  naming main or master (workers never change or switch onto them)"; `git merge main` into the worker's own branch,
  `git checkout main -- <file>`, `--source main` and `--detach main` stay fine, so a clash retry needs no Allow. A task whose folder has a checked-out submodule fails with "run
  `git submodule deinit -f <path>` before you hand back".

## 0.7.5

- Carries symcc 0.7.5 (see symcc's CHANGELOG). In the board: your answer to a task's question reaches the lead at
  once, as a board update (before, the lead saw it only as a "Meanwhile" line in its next message). A git request's
  card no longer names a folder ("T-5 wants to run `<command>`, which the guard refuses (<reason>). Allow it?"), and
  Allow lets that exact text through for the task wherever it runs. Workers have one git rule list wherever their git
  runs (branches, tags, `checkout` and `fetch` are allowed now), so fewer of their git commands need your Allow.

## 0.7.4

- Carries symcc 0.7.4 (see symcc's CHANGELOG). In the board: a git request shows as an Allow / Don't allow card,
  "asks to run a git command", with the whole command (before, it showed as a plain question from the worker). Its
  question names the folder git runs in, and a long command is shortened in the middle there, so the reason and
  "Allow it?" always show. Allow lets that exact command through for that task only with git in that same folder.

## 0.7.3

- Carries symcc 0.7.3 (see symcc's CHANGELOG). In the board: a task whose worker's git command the guard refused
  waits for you with **Allow** and **Don't allow**; Allow lets that exact command through for that task.

## 0.7.2

- Carries symcc 0.7.2 (see symcc's CHANGELOG). In the board: double-click the symcc logo to play this board's sound
  and animate the logo; the Test commands page is gone from Settings (only Test sets are left); and the Approve,
  Done, Reject, Ask more and Show changes buttons and the mode switch send the new command forms
  (`/symcc-task T-5 approve|reject|diff`, `/symcc-settings mode`). The lead chat's `/` menu no longer offers
  `/symcc-init [git]`.

## 0.7.1

- Carries symcc 0.7.1: a Test commands page in Settings, sound sets 4 to 7, and fixes (see symcc's CHANGELOG).

## 0.7.0

- Your own models. **symcc: Add a model provider…** adds an OpenAI-compatible server (vLLM, LiteLLM, LM Studio, a
  gateway), OpenAI, Azure OpenAI, Anthropic, Google Gemini or Ollama, with its address, its key and its models, to the
  new machine setting `symcc.providers`, then opens the board's Settings page. The board's model menus list the models
  under the provider's name, for the lead and the agents. They run on GitHub Copilot's runtime, with Cursor's agents
  too.
- **symcc: Set an API key…** sets, replaces or forgets a provider's key, or a Cursor API key for another Cursor account
  than the one signed in. Keys are kept in the editor's secret storage, never in settings, and reach symcc only on its
  input, never on its command line or in its environment. A new provider or key restarts nothing.
- The board's Settings page has a Models section: the providers and their models, Set key and Forget key (the editor
  asks for the key, which never reaches the page), Fetch models and Test connection.
- A symcc too old to take model providers or a Cursor API key is named in a message, with a button to update it.

## 0.6.10

- **symcc: Choose which symcc to use…**: Automatic (the newest that fits), every copy on this machine with where it
  came from and its state (in use, too old and why, or newer than the extension), a folder, or a new install. A
  harness's copy is kept as the new machine setting `symcc.source` (`auto`, `claude-code`, `copilot-cli`, `opencode`),
  since its folder changes with each update; a folder as `symcc.pluginPath`, which still wins. Nothing changes until
  you choose.
- **symcc: Update symcc** updates the copy in use, or the one too old to run, with its harness's commands (git pull in
  a clone), as a task in the terminal panel; once it worked, symcc restarts from the updated copy and the extension
  says what runs.
- **symcc: Install symcc…** installs symcc with Claude Code, Copilot CLI or OpenCode, or clones it into a folder, and
  says whether each command is on the PATH.
- The warnings about the symcc found have a button for the next step (update it, update the extension, install it,
  choose another), the Set up view links to these commands, the status bar's tooltip has Choose… and Update, and the
  board's Settings page shows the symcc in use with Choose… and Update.
- A folder in `symcc.pluginPath` that a harness installed is named for that harness, not for the setting.

## 0.6.9

- First release. The board, the sidebar and the lead's chat for the symcc you installed with Claude Code, Copilot CLI
  or OpenCode, on Cursor's agents or GitHub Copilot's.
- Finds the installed symcc by itself, or uses the folder in `symcc.pluginPath`.
- Speaks protocol 1 of symcc's editor contract.
