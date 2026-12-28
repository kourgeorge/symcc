# Changelog

When a set of user-facing changes is ready to release, bump the version in both `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` and add an entry here. Before a release, rerun `bun scripts/site-stats.ts` and commit `website/data/symcc-stats.json`: it feeds the "Built with symcc" numbers on the website.

## 0.8.2 (2026-12-28)

The board's data shape stays 4; nothing is migrated.

### Added
- Website: a favicon on every page (T-2125). Web board: the symcc icon on the web board's browser tab (T-2127); the tab title is `symcc | <project name>` (T-2126).
- Web board: a New link button in Settings › Web board on the laptop browser too (T-2137); `/symcc html` and `/symcc-stats html` open on the phone (T-2138).
- Chat: the question dock folds and unfolds (T-2142).
- The org-mem-review scout may remove and replace org-mem notes itself (T-2143).

### Changed
- VS Code/Cursor and the web board: one header row, the title above the chat and the tabs on the right (T-2128).
- Web board: file links say "View", or show disabled when the file can't be reached (T-2134); a double click on the logo plays the sound on the phone, not on the machine (T-2133).
- Web board: command answers say no "here" and give no keyboard hints (T-2140); `/symcc` status, tasks and help come in a narrow form (T-2141); `/symcc-web stop` and `/symcc-update` are refused, as they would close the page (T-2139).

### Fixed
- Allow after Don't allow on the same request keeps the same try (T-2136).
- New link keeps the saved port when the board was started with `--port` (T-2135).

## 0.8.1 (2026-12-28)

The board's data shape stays 4; nothing is migrated.

### Added
- Web board: the same link and token for a project every time it starts (kept in `.symcc/web-link.json`), with a "New link" button that makes a new token and closes the tabs on the old one (T-2103).
- After a merge-test failure on a test other tasks failed too, symcc runs the task's merge tests again instead of starting a new worker try (T-1871).

### Changed
- A granted file or git request keeps the same try (no new try number), and a hand-back that asked starts no debrief (T-2111). The same worker session then carries on, in Claude Code, OpenCode and VS Code/Cursor; a failed follow-up puts the waiting task back as it was, so Allow still grants (T-2112). A refused request starts a new try once the task is changed (T-2123).
- Claude Code and OpenCode panels: Memory is its own tab (key m), off the Live tab (T-2110). On a narrow Claude Code panel the tab row shows only the key letters ([l] [t] [s] …) (T-2115).
- VS Code/Cursor and the web board:
  - Folds: on the Tasks tab Dependencies starts closed, on the Now tab Running starts open (T-2095); the Now tab's section titles and folds are lighter (T-2098).
  - Question choices: one compact column of full-width rows everywhere a question shows, with the "Or type your own answer…" field last (T-2096).
  - The task page's way to the merge shows once, in Progress; the other boards call that row Stages (T-2097).
  - Settings: each category is a fold, the first one open (T-2107), and each test set is its own fold (T-2108).
  - Chat: the lead's answers have a colored left rule and symcc's updates are quieter (T-2114).
  - The Tasks tab icon is a checklist (T-2106); every Back button looks like the session page's (T-2119).
  - On a phone: Dependencies chips on the task page are smaller (T-2116), and a running task's stage track on the Now tab goes on its own line under the title (T-2124).
  - Web board: "reconnecting…" is told apart from "no connection" (T-2118).
- The webview's App.tsx is split into a shell, chrome.tsx and screens.tsx (internal, T-2101).

### Fixed
- VS Code chat: typing no longer lags; a key redraws only the input box (T-2120).
- Web board: opening the link from another app no longer says "forbidden" (T-2105).
- The owner's answer to a lead question on a task page is no longer lost (T-2122).
- Checker: a Problems block wins over a trailing "OK" (T-2100).
- Image check: a timed-out check's container is removed on every host (T-2102).

## 0.8.0 (2026-12-28)

The board's data shape stays 4; nothing is migrated.

### Changed
- VS Code/Cursor and the web board: lead rules and organizational memory are on one Memory page, in two parts: "Lead rules" (how the lead works with you: Decide on your own, Always ask, How to work and the latest 5 changes) first, then "Organizational memory" (the notes, topics and delete as before). The Now tab no longer has a Lead rules section; it has one line, e.g. "Memory: 12 rules · 58 notes", that opens the Memory page. On a phone the page is under More. The page's parts, their order and the line come from the engine (`memoryPage`), so the Claude Code and OpenCode panels can use them next (T-2084).
- Claude Code and OpenCode panels: the same Memory page, Lead rules first, then Organizational memory (topics, `[all]` and delete as before). m on the Live tab opens it, and so does Enter on the Live tab's new last line, e.g. "Memory: 12 rules · 58 notes  m opens"; the Live tab no longer has the Lead rules and Organizational memory sections. b on the notes page returns to the Memory page, b there to Live. `/symcc status` has one MEMORY line with the counts instead of both sections (T-2085).
- VS Code/Cursor and the web board: the Tasks list is sent as slim rows and a task's full data is sent when its page opens (and kept fresh while it is open); settings, notes and the scouts' prompt and runs are sent only while their tab is open, so board updates are much smaller (T-2037).
- Web board on a phone (a touch screen 480px wide or less): every page uses the full screen width, with about 8px of padding at each edge and nothing scrolling sideways (T-2090).
- `/symcc-web bind` in OpenCode and Copilot CLI now says it works from VS Code/Cursor and Claude Code; the README and the guide's reference say Claude Code can bind too (T-2089).
- The hook records a worker's open Bash call through an engine helper (internal, T-1865).

### Fixed
- A checker report whose first line starts with "OK" (and has no "Problems:" line) counts as OK, not as problems (T-2087).
- A checker report that opens with "OK." but has any Problems heading now counts as problems, not as OK (T-2092).
- The image check shows the real error line, not a generic one, and removes a container that ran out of time instead of leaving it running (T-2093).
- Containers: four small container bugs, the session label on merge-test containers and stale guide lines are fixed; the image check runs before the commands are fetched, has a 2-minute limit and names the first stderr line. Further remote and container work is parked (T-1543).
- Flaky Cursor and node-host end-to-end tests under machine load now share one generous wait limit (T-2086).

## 0.7.30 (2026-12-27)

The board's data shape stays 4; nothing is migrated.

### Added
- Lead rules: `.symcc/lead.md` holds the lead's rules in three parts (Decide on your own, Always ask, How to work), read at the end of every lead's guide and cut at 4,000 characters. The lead has a `rules` tool (list, add, remove, replace, history) on every host, and each change adds a line to `.symcc/lead-rules-history.jsonl`. The Live tab on every board (web, VS Code/Cursor, OpenCode, Claude Code and `/symcc status`) has a read-only "Lead rules" section with the rules and their latest 5 changes (T-2051, T-2052, T-2053).
- Web board: the notify voice and chimes play in the browser: in voice mode it speaks the line when a task merges or needs you, in sound mode it plays a chime (done and needs you sound different) (T-2045).
- Web board on a phone: a one-row header (`𝄞 symcc · project · branch`, the mode chip and a ⋯ menu) and a bottom tab bar (Chat, Now, Tasks, Scouts, More), with Now as its own page (T-2043).
- Web board: a file's diff opens as text in the page, from a file on the worktree page and from a file (or "All files") in a done task's Changes (T-2076).
- VS Code/Cursor Settings: a Web board part near the top of "Connection and advanced" starts and stops the bound web board, says when it started and how many tabs are connected, and lists every link with Copy and Open (T-2049).
- VS Code/Cursor: when the panel is at least 800px wide it has two columns: the lead's chat always on the left, and the header with the tabs Now · Tasks · Worktrees · Scouts · Memory on the right (T-2058).
- Web board: a `symcc web [folder] [--local] [--tunnel] [--no-open]` command (`bin/symcc`; link it into your PATH, e.g. `ln -s <symcc>/bin/symcc ~/.local/bin/symcc`). It starts the web board for the folder (the current one by default) with no other client and opens the `127.0.0.1` link in your browser; it says so when `node` is not on the PATH. `serve-web` has a matching `--open` flag, which opens only the link for this computer, never the Wi-Fi or tunnel one (T-2078).
- Claude Code: `/symcc-web bind` now works there too: the web board's chat is this terminal session's own chat, and a message sent on the page reaches the session as "From the web board: …". Permission prompts, the chat's own commands (/model, /plan, /agent, /stop, /clear, /summarize) and settings stay in the terminal, and replies show one message at a time, not word by word. `/symcc-web stop` stops only the board; with the tunnel on, the answer warns that anyone with the link can type into this session (T-2066, T-2067, T-2068).
- Blog: two new posts, "A lead that learns how you work" and "The stack behind symcc" (model, harness, engine, host, view), both listed in the guide's docs page (T-2041, T-2054, T-2055).

### Changed
- `.symcc/lead.md` replaces `.symcc/owner.md`; `owner.md` is no longer read (T-2051).
- A new lead rule counts as a repeat only when it has the same words as one already there (letter case, spacing and punctuation don't count); longer or narrower rules, such as exceptions, are added (T-2070).
- VS Code/Cursor and web Settings use the other clients' categories in their order (Work, Checks before merging, Workers, Board and alerts, then Projects and scouts and This editor), one line per setting with its control on the right; the Workers heading shows its line (T-2050, T-2071).
- VS Code/Cursor: the lead's avatar is the codicon robot instead of the 𝄞 mark (T-2057).
- VS Code/Cursor: after "Reload Window" the lead resumes its saved Copilot or Claude session, so it remembers the chat shown in the panel (T-2065).
- Web board: text (sessions, file views, diffs) shows in a read-only panel inside the page and notices as one short line at the bottom, never as pop-up tabs or alerts; Copy works on phones, and the tab title shows "(N) symcc" (T-2077).
- Web board: buttons a browser can't use (some Worktrees buttons, "Open the log") are hidden, and opening a file shows it in the page instead of running `code` on the board's machine (T-2073).
- Phone Now page: slimmer Branches rows so the graph fits a narrow screen, and no current-command line under each running task (T-2047, T-2048).
- Chat: sending a message scrolls to the bottom on every host, and it follows the reply from there (T-2044).
- The idle hint's backlog items are the newest ones (highest task number first after priority), not the oldest (T-2082).
- README brought up to date: the web and phone board, the shared chat, voice and chimes, lead rules and the Settings page (T-2056).

### Fixed
- Scout cron: a time in the hour the clocks skip (spring forward) runs right after the jump on the same day, instead of being dropped (T-2011).
- VS Code/Cursor: a change to board.json from another window (such as a closed question) is redrawn within about 2 seconds, without Reload Window (T-2064).
- Web board: the chat's agent picker and the proxy's "Use and restart" now apply their setting (T-2074).
- VS Code/Cursor and web chat: board notes keep their line breaks, so each `/symcc-web` link shows on its own line (T-2072).
- Lead's live "working" lines: long tool text stays inside the chat column, cut with "…" and the full text in a tooltip (T-2079).
- `/symcc-web`: when a tunnel was asked for and none came, the answer says so in one "Tunnel: none." line, with why and what to do (T-2069).
- Claude Code bind: a passing read error (such as EACCES) on web.json no longer ends the bind; only a missing file does (T-2080).
- Tests: four timing-sensitive web/VS Code tests pass under heavy machine load (T-2040).
- Web board bound to Claude Code: the chat no longer shows the Plan/Agent chip, the model picker or the "Lead session" button, which looked like they worked but did nothing (the lead is steered in the terminal); a session request from the page is now logged instead of dropped silently (T-2081).
- Web board: when `/symcc-web tunnel on|off` can't write the settings file (read-only folder, permissions, full disk), it now says why, e.g. "could not write ~/.symcc/web-settings.json: EACCES", instead of the runtime's version line; `serve-web --set-tunnel` prints that one line, exits 1 with no stack trace and leaves no .tmp file (T-2042).

## 0.7.29 (2026-12-26)

The board's data shape stays 4; nothing is migrated.

### Added
- Web board: an opt-in `tunnel` machine setting (`/symcc-web tunnel on|off`, or `/symcc-web --tunnel` for one start) runs a Cloudflare Quick Tunnel (no account; needs cloudflared) and adds a `trycloudflare.com` link that works from anywhere, marked "(anywhere, via Cloudflare)". Only that exact name is let in, its pages long-poll, the first open moves the token into a Secure cookie, and the 11th wrong token in a minute through the tunnel gets 429 (local and Wi-Fi opens never do); cloudflared stops with the board and restarts after a crash (T-2027).
- VS Code/Cursor and web board: each done task is sent once in the board view; the Done groups (`doneToday`, `doneDays`) now carry task ids into `tasks`, so every view send is about 45% smaller. Nothing on screen changes (T-2036).
- Web board: an **Appearance** choice (System, Dark, Light) in Settings → Board and alerts. System, the default, follows the device's light or dark setting live; Dark or Light holds whatever the device says. It switches at once and is kept in this browser, so it survives a reload; VS Code's panel keeps following VS Code's theme (T-2038).
- Web board: after the first whole board view, each tab gets only what changed (a view patch: the top-level keys that changed, and the task lists by task id), on the event stream and on long-poll alike; the page rebuilds the view, and asks for it whole again when it is out of step (T-2032).
- Web board: the event stream, the long-poll answers and the page are gzipped when the browser asks for it, with each event and beat flushed at once, so the board keeps up over Tailscale or a tunnel; a browser that doesn't ask gets plain bytes as before (T-2031).
- Web board: a long-poll path beside the event stream, for links that can't carry one (such as a Cloudflare
  Quick Tunnel). Add `&poll=1` to the link, or the page switches by itself after the stream fails to open twice;
  the event stream stays the default (T-2026).
- Built-in scouts: `org-mem-review` (every day) and `org-reflection` (every 2 days) now ship with symcc in
  `src/scouts/`, so every board has them and they get better with each update. A project file of the same name in
  `.symcc/scouts/` replaces one (it shows as "replaced"); editing a built-in one writes that file for you. **Reset to
  built-in** on its page, or `/symcc-scout <name> reset`, deletes your file so the built-in comes back. A built-in
  scout can't be removed: pause it instead. The Scouts list and each scout's page show where a scout comes from
  (built-in, replaced or added) on every board: Claude Code, OpenCode, VS Code/Cursor and the web board (T-2014).
- Web board on a phone: the chat now fills the screen. A slim bar above it sums up Now ("Now · 1 needs you · 2
  running"), with the needs-you count in the warning colour. Tapping the bar opens the Now pane as a side drawer; its
  close button, a tap outside, Esc or opening a task closes it. VS Code's panel and sidebar look as before (T-2018).
- The owner's profile: `.symcc/owner.md` in the board's folder holds your confirmed preferences, and every lead
  (Claude Code, Copilot, OpenCode, VS Code/Cursor, the MCP `guide` tool) gets it at the end of its guide, read fresh
  each time and cut at 4,000 characters with a note. The lead adds a line when you state a preference, and asks Apply
  or Skip for each line org-reflection proposes. Workers, checkers and scouts don't get it (T-2015).

### Changed
- `/symcc-web bind` now says what VS Code does: it serves this chat on the web for this machine and phones on the
  same Wi-Fi and posts the links in the chat, rather than promising a who-can-open question it no longer asks
  (T-2039).
- VS Code/Cursor and web board, Now pane: the "⌀ = tokens · ⌕ = checker" legend is a slim dim line pinned to the
  pane's bottom edge (and the phone drawer's), with the views scrolling above it, rather than floating after short
  content (T-2035).
- VS Code/Cursor and web board, Tasks tab: running tasks sit as plain rows right under Needs you, outside any fold;
  the "Active" section and its "Running and Up next" dropdown are gone, Up next is its own group that starts open,
  and task rows have no chevron (T-2021).
- VS Code/Cursor and web board, task page: **Back** returns to where you opened the task from (Tasks, Chat, Now,
  Live…), named on the button ("‹ Chat"), and puts that tab back as it was; ‹ › and dependency links don't change
  it (T-2022).
- The built-in `org-reflection` scout answers NOTHING on a board with fewer than 20 finished tasks (archived ones
  count), as the guide says (T-2029).
- The shipped `editor/` and Copilot bundles are rebuilt for this release (T-2030).
- VS Code/Cursor: `/symcc-web bind` and **symcc: Open this chat on the web** ask nothing any more: the board is always
  served for a phone on Wi-Fi too, and its links show in the chat, one per line with a Copy button each and Open, with
  the network warning under them, instead of in a notification; errors are said in the chat too (T-2023).
- VS Code/Cursor and the web board: the strip above the prompt no longer shows the up-next task, only tasks that run
  or need you and running scouts; Claude Code's band still shows it (T-2025).
- `examples/scouts/` no longer has `org-mem-review.md` and `org-reflection.md`: they are built in now. A board that
  already has its own copies keeps them, and they show as replaced (T-2014).
- Web board on a phone: the chat's message box is more compact, with 14px text and no "Lead session" chip (the lead's
  session is still a tap away from its other link). VS Code's panel is unchanged (T-2019).

### Fixed
- VS Code/Cursor and the web board: a try the checker sent back to its worker no longer shows as failed. Its
  timeline lines and its chat news line read "↺ sent back by the checker" in the warning colour, as Claude Code's
  board says, with the checker's first finding; a try that really failed (tests, clash, timeout) still shows failed, and
  so does a last try the checker failed with no tries left (T-2020).
- VS Code and the web board: the Now pane keeps the width you drag it to (or set with the arrow keys) when you
  switch to another tab and back, and when the panel is reopened (T-2034).
- Scouts: **Reset to built-in** on a replaced built-in scout's page now asks first on Claude Code and VS Code, as
  OpenCode and roles do ("Reset scout <name> to the built-in one and delete .symcc/scouts/<name>.md?", Yes, reset /
  Cancel); one click no longer deletes your edited file, which `.symcc/` keeps out of git (T-2028).
- Web board: after its event stream drops (a phone tab that slept), the page asks for the whole board and chat
  again once it reconnects or is shown again, bound or not, so a message no longer waits for the next chat post;
  a stream silent for 35 s is reopened, with a heartbeat every 15 s (T-2017).
- VS Code/Cursor task page: the branch picture is drawn like Claude Code's. The fork drops in one corner from main's
  dot to the task's line, which runs at one height through its commit dots (sha and try under each). The merge rises
  in green from that line straight up to main's merge dot, with the fork time under main and "merged …" beside the
  rise (T-2024).

## 0.7.28 (2026-12-26)

The board's data shape stays 4; nothing is migrated.

### Added
- VS Code/Cursor: type `/symcc-web bind` in the chat to do the same as **symcc: Open this chat on the web**. Other
  clients answer that it works from VS Code/Cursor only for now; an older extension answers "Update the symcc
  extension to bind" (T-1988).
- Website: a search box on every page finds guide pages, blog posts and research notes (T-2007).
- Website: a new blog post, "Coding was never the bottleneck", on where an agent task's time really goes (T-1875).
- Docs: the `/symcc-web bind` command in the reference and the VS Code web section (T-2012).

### Changed
- VS Code/Cursor and the web board: the strip above the prompt shows every active task, the same rows as Claude
  Code's band (each running task, the next one up, then every task that needs you), with no 3-row cap (T-2010).
- VS Code/Cursor: in the Now pane a running task's mark is the filled "▶", and the tree line for waiting tasks drops
  from under the task id (T-2009).
- `orgmem list` names every details file in `.symcc/org-mem/` that no note points to any more (for example after a
  headline was edited by hand), with a hint to reattach or delete it (T-1852).
- The shipped `editor/` and Copilot bundles are rebuilt for this release; the leftover `TryRun` type alias is gone
  (T-1864).

### Fixed
- Web board VS Code serves: "Open formatted" opens the formatted report instead of "not found" (T-2005).
- `/symcc-web stop` no longer says "Stopped" and forgets a web board that is still running after its 5 s wait; it
  says so and asks you to run it again in a moment (T-2006).
- VS Code/Cursor and the web board: collapsed sections no longer open again on their own when the board updates
  (T-2008).

## 0.7.27 (2026-12-26)

The board's data shape stays 4; nothing is migrated.

### Changed
- VS Code/Cursor and the web board: the task page's title is one step smaller, 14px instead of 15px (T-1991).
- One "stuck" rule in engine core: the dependency map, the health check and the stuck search all use it, and
  backlog and waiting tasks count (T-1998, T-1996, T-2003).

### Fixed
- VS Code/Cursor chat and the web board: news rows no longer overlap: the task id, title, event and time each keep
  their own space (T-1997), and the task chip's filter icon no longer covers the title (T-2002). The web board's
  shipped `editor/` bundle is rebuilt, so it gets these fixes too.
- VS Code/Cursor: a quick second **symcc: Open this chat on the web** while the first is starting no longer starts a
  second web board that nothing could stop; it waits and shows the same links. **symcc: Stop web board** during a
  start waits for it and then stops it (T-1992).
- VS Code/Cursor chat: sending a picture no longer blanks the panel; it shows "You · sending picture…" while the
  picture is read (T-2001).
- Web board: "Open formatted" and `/symcc-stats html` open in the browser that asked, never on the server's machine
  (T-1999, T-2003).

## 0.7.26 (2026-12-25)

The board's data shape stays 4; nothing is migrated. No change since 0.7.25 touches the fields of `board.json`
(lead-usage.json and scouts.json gained finer time keys, and older files still load).

### Added
- VS Code/Cursor: **symcc: Open this chat on the web** serves the web board on the window's own engine, so the
  browser and VS Code share one lead, one chat and one queue (no second symcc); **symcc: Stop web board** stops it,
  and it stops with the window (T-1986). The bound page shows a "Bound to VS Code · <folder> — the same chat as VS
  Code" badge, VS Code's settings read-only ("set in VS Code"), and a clear notice when VS Code closes (T-1987).
  serve-web is split into a reusable front and a backend for this (T-1985).
- `/symcc-task T-n report [N]` turns a worker's report into a formatted page and opens it from every client, or
  gives its path where nothing can open (T-1972); every client's task page has "Open formatted" on each
  investigation report file (T-1976).
- `/symcc-scout <name> remove` (confirm with `remove yes`), and on hosts without a panel `/symcc-settings roles`,
  `types`, `role <name>` and `type <name>` list the roles and task types as text (T-1968).
- VS Code/Cursor task page: a Copy button (or `y`), as on Claude Code's task page (T-1977).

### Changed
- `/symcc-answer T-n|Q-n <answer>` is in every host (Claude Code, Copilot, OpenCode, VS Code/Cursor, Node) and in
  `/symcc-help`; the commands' docs are fixed (answer hosts, settings hint, agents word, reference table) (T-1967).
- VS Code/Cursor and the web board use Claude Code's colour meanings via theme colours: task ids orange, branch
  lines grey, commit dots blue, merges green (T-1979).
- VS Code/Cursor chat: a message's task tags are smaller and sit in its title line, with "+N" past three (T-1980).
- VS Code/Cursor task page header: title, tags, then smaller, quieter buttons; the phase line is gone (T-1964).
- VS Code/Cursor stage track: the current stage is a normal circle whose fill blinks (T-1971); the Now pane draws
  no line between running tasks (T-1978).
- Live tab "Per task" row: "median 2.6M tokens", no "/task" (T-1965).
- The ".." path refusal says to use Edit/Write when the ".." is inside file text (T-1963).

### Fixed
- Live tab: "Yesterday" and "7 days" count the lead's and the scouts' tokens and the scouts' time by your local days,
  as the tasks' figures in the same rows do, not over one UTC day too many. lead-usage.json and scouts.json also keep
  the last days per UTC hour; older files still load and count each day once (T-1962). They are now kept per 15
  minutes, so half-hour time zones (+05:30, +05:45) get exact local days too (T-1981).
- Web board: two browser tabs no longer get each other's replies; each tab has its own reply ids (T-1985).
- `/symcc-answer` in a folder with no board points to `/symcc-init` and writes nothing (T-1982).

### Internal
- Every chat command goes through one list and one parser (`stats`, `doctor`, `update`, `web` and `answer` too)
  (T-1969); rebuilt bundles.
- Research note: whether each client's lead can take a message typed in another symcc screen (T-1989).

## 0.7.25 (2026-12-25)

The board's data shape stays 4; nothing is migrated. No change since 0.7.24 touches the fields of `board.json`.

### Changed
- A lane's second line (Live tab, VS Code/Cursor Now pane) is shorter: no " + …" after the tokens while a worker
  runs, and the per-agent split ("worker 5.4M · checker 1.9M") shows only when both worker and checker have tokens
  (T-1952); the website's demo and guide match (T-1958).
- Live tab: past ranges (yesterday, this week …) count the lead and the scouts in the Tokens split and Agent time,
  as Today does (T-1948).
- VS Code/Cursor done task page: a Changes section lists the files the task merged with +added −removed; click one
  for VS Code's side-by-side diff, or All files for the multi-file diff (T-1953).
- VS Code/Cursor chat: open questions are pinned above the prompt, several as tabs (T-1954), and each keeps its draft
  answer when you switch tabs (T-1959). The running-agents strip starts each row with its stage icon (T-1951).
- VS Code/Cursor Now pane: the stage track sits at the row's right end with a gap after the title, and the current
  stage is a blinking filled dot (T-1949); waiting rows show their whole title with "waits" at the right (T-1956); no
  row stays selected, only the hovered one turns grey (T-1957); a merged branch's row in Branches is grey (T-1955).
- VS Code/Cursor Tasks tab: the Dependencies graph hides done tasks until you press Done (T-1950).
- Blog: "Stop by changing the board" (T-1946).

### Fixed
- The heartbeat reads the session name outside the board lock and searches only the new part of the session log, so
  it no longer holds the board up (T-1947).

### Internal
- `src/hosts/vscode/view.ts` split into `view-task.ts` and `view-live.ts`, no user change (T-1960); rebuilt bundles.

## 0.7.24 (2026-12-24)

The board's data shape stays 4; nothing is migrated. No change since 0.7.23 touches the fields of `board.json`.

### Changed
- A window that doesn't drive the board, when it drops a running task or marks it "merged outside the board", writes
  only the board change and leaves the worker's folder and branch to the driving window (T-1925). The driving window's
  2 s board watch stops that task's worker within seconds when another window drops, pauses, asks about, changes or
  merges it (T-1927), and stops all workers, scouts and checks when another window pauses the board or turns symcc off
  (T-1938).
- VS Code/Cursor chat: each message shows the tasks it's about as chips (open the task, or filter the chat to it)
  (T-1928); every open question for you shows as a card in the chat at the time it was asked, its options as buttons
  (T-1930); the Tasks strip above the chat is gone and a thin line parts the running-agents strip from the chat
  (T-1932).
- VS Code/Cursor Now pane: no "Now" title, and Needs you shows only when something waits for you (T-1931); a need
  shows its whole question, wrapped (T-1933); tasks waiting on a running task hang from it as a small tree (T-1934);
  a running lane no longer repeats its stage and minutes right of its track (T-1935); each running lane starts with a
  ▶ play mark and the track's current stage blinks inside its ring (T-1942).
- VS Code/Cursor task page: the header steps between tasks with ‹ and › around "N of M", as on Claude Code (T-1937),
  and shows core's state line ("▶ doing · test · ⏱ 11m …") with a dim line of what the task is doing now (T-1945).
- VS Code/Cursor Today: scouts' tokens and time count even in a window where scouts aren't loaded (T-1929).
- Guide: the VS Code task page's ‹ and › steps (T-1944).

### Fixed
- A window's own redraw no longer hides a driving window's reply to it until another write (T-1922).

### Internal
- Tests and test fixes with no user change: T-1923, T-1924, T-1926, T-1939, T-1940, T-1941, T-1943; rebuilt bundles.

## 0.7.23 (2026-12-24)

The board's data shape stays 4; nothing is migrated. `board.json` loses `scout_findings` and gains optional
`driver_replies` and `from`/`at` on driver requests: an old board loads as before (the removed field is ignored and
dropped on the next save, a request without `from`/`at` still runs), and an older symcc reading a new board takes a
missing `scout_findings` as `auto`, which is what the lead does now.

### Breaking
- The board's `scout_findings` setting and each scout's own `findings` choice are gone (`/symcc-scout <name> findings`,
  the Findings column, line and pick list too): the lead decides where every finding's task goes, todo or the
  backlog, like any other task. Old `board.json` and scout files with them still load; the field is ignored (T-1895).

### Changed
- Run now and a scout's run now work in a window that doesn't drive the board: they are sent to the driving window,
  which runs them through its usual checks. With nothing driving, the answer says so and nothing is asked (T-1911).
- A request sent to the driving window says who asked and when. One older than 10 minutes when the driver takes it
  is dropped, not run ("dropped: asked N min ago"), and the outcome now also shows once in the window that asked
  (a toast and its lead's news), naming that window (T-1913).
- In a window that doesn't drive the board, Approve, Done and Merge, a move to tests or check, a note to a running
  worker and "More time?" → Stop it are sent to the driving window, which does them ("sent to the driving window"):
  a merge no longer dies with the window that asked, and a note reaches the worker with no restart. With nothing
  driving, the window does them itself as before (T-1915).
- Editor and Claude Code drivers pick up requests from other windows within seconds (a 2 s check of `board.json`),
  not only on the 30 s heartbeat (T-1914).
- Branches: a running task's row shows its stage (work, check, queue, tests) instead of "running" (T-1889); VS Code
  draws the same branch shape as Claude Code, from one engine source (T-1899).
- Scouts are listed in one order on every board and in the lead's list: active first, paused second, each by name
  (T-1891).
- Org-mem: a task whose files are a glob gets the notes of the topic folders the glob covers (T-1863).
- VS Code/Cursor: the Now tab is called Chat, its right pane Now (T-1909); the Dependencies view moved to the Tasks
  tab (T-1908); a strip of running agents sits above the chat box (T-1896); a running task's stage progress is on its
  title line (T-1888); the Live tab's Now line is Today's first row (T-1897).
- VS Code/Cursor Tasks tab: Running and Up next in one collapsible Active section (T-1898); each running task's row
  shows how long it has run (T-1916).
- VS Code/Cursor task page: the task's actions sit in the header at the top (T-1918); it shows the full Details rows
  and the Branch graph like Claude Code's task page (T-1917); its stages come from engine core (T-1907).
- VS Code/Cursor Scouts: the list has aligned columns, paused scouts dimmed (T-1892); a scout's page shows its
  Instructions open as a section (T-1890).
- VS Code/Cursor: the panel view builds much faster (dates formatted with one cached formatter) (T-1920).
- Website: the menu drops "Overview" and adds "Docs" (T-1903); the main page shows seven idea tiles (T-1902); a guide
  page on organizational memory (T-1900); two blog posts (T-1901, T-1919).

### Fixed
- VS Code/Cursor Branches: the floating "waits" box is gone (T-1899).
- Org-mem: a notes file that exists but can't be read is never written over (add, migrate) (T-1905).

### Internal
- Tests and refactors with no user change: T-1862 (release check that the website's board numbers are fresh),
  T-1893, T-1894, T-1904, T-1906 (test fixes after the hand merges, rebuilt bundles).

## 0.7.22 (2026-12-23)

The board's data shape stays 4; nothing is migrated. No change since 0.7.21 touches the fields of `board.json`.

### Changed
- VS Code/Cursor Tasks tab: a task opens on a page of its own, like Claude Code's task page.
- VS Code/Cursor: every task id (T-12) has one bold accent style, in every view and tab.
- VS Code/Cursor: the header "Lead session" chip is gone; the chip under the chat box still opens the lead's session.
- The heartbeat of a session that only follows reads `lead.json` without the board lock.

### Fixed
- VS Code/Cursor Tasks tab: a group you opened (Backlog, Done…) stays open when the board updates.
- Org-mem: a `.symcc/org-mem-topics.json` with a bad entry or a read error is reported, not dropped and written over;
  two topic names that clean to the same topic are reported, not merged.

### Internal
- Tests and refactors with no user change: the serve-web LAN-address check is skipped when the machine can't reach
  its own LAN address; new tests for refused moves and changes of done or branchless tasks and for a git diff or log
  that fails during check-and-merge; secret hiding and the topics file split out of `core/org-mem.ts`.

## 0.7.21 (2026-12-22)

The board's data shape stays 4; nothing is migrated. The container image a merge test ran in is kept in
`passed-trees.json`, not in `board.json`; an entry without one reads as a run on the host.

### Changed
- `/symcc-web`: the web board's server stops when the session that started it ends, unless you start it with
  `/symcc-web keep`.
- A test that fails in one other task too wakes the lead with "Add one fix task now", so one task fixes it for both.
- Checker: its follow-ups are reviewed by a scout after the merge.
- Merge tests: a tree that already passed is tested again when the container image changed.
- Docs: the org-mem note format and topic action, and the four choices an answered investigation offers.

### Fixed
- A broken `.symcc/org-mem-topics.json` is reported, never silently overwritten.
- Tests that failed or hung under load: `pane.test.tsx`, the Node host's "a tick that stops waiting stops its
  claude -p worker", the T-1694 MCP and Worktrees page host tests, and lead-lanes' "held routine lines release after
  five minutes".

## 0.7.20 (2026-12-21)

The board's data shape stays 4; nothing is migrated. Org-mem's new files (`.symcc/org-mem/<id>.md` and
`.symcc/org-mem-topics.json`) are not part of `board.json`.

### Changed
- Org-mem notes are now a short headline of at most 100 characters, shown in every prompt, with the details of each
  note in its own file, `.symcc/org-mem/<id>.md`. A longer headline is refused, not cut with "…", and suggestions are
  shown whole.
- An org-mem topic's file patterns limit its notes to the tasks whose files match them.
- Renaming or merging an org-mem topic with `from` carries its file patterns along. A refused rename changes nothing,
  and one that changes no note leaves the topic files alone.
- An answered investigation offers Done / Analyze by leader / Keep as a note in repo / Ask more, with a link to open
  its report file, on every board.
- Lead pop-ups pick an option only when you type its whole label ("Allow", "Don't allow", "Done", "Approve",
  "Analyze by leader", "Keep as a note in repo"), not any answer that starts with it.
- VS Code/Cursor panel: an Update button next to Settings when a newer symcc is out.
- VS Code/Cursor Memory page: notes show as one-liners; click one to open it.
- Web board: the editor-only settings (Models, machine settings) say "set this in VS Code or Cursor", not "update the
  extension".
- The web board is now a host of its own, like any other client. Its machine settings (agents, models, proxy, Node path, safety) are kept in `~/.symcc/web-settings.json` and change on its Settings page; a change restarts its symcc. When you set no agents, it uses the starting client's (Claude Code: `claude`, Copilot CLI: `copilot`, VS Code: the window's `symcc.agents`), not always Cursor's, and the chat says when they can't run (no `ANTHROPIC_API_KEY`) or why it chose Cursor's. Keys come from the environment, never from the browser. Its chat is now saved (in `.symcc/web/`), and it drives by the normal lead rules.

### Fixed
- `/symcc-web` no longer needs bun: it runs the web board's Node build (`editor/serve-web.mjs`) with the Node symcc already uses.
- The "run this in a terminal" command `/symcc-web` gives now works when symcc runs inside VS Code. In Claude Code,
  OpenCode and Copilot CLI it needs `node` on the PATH.
- "Move to work" clears an API-error retry pause, so the new try starts at once.

## 0.7.19 (2026-12-19)

0.7.18 was bumped but not published on its own, so 0.7.19 includes everything in 0.7.18 below. The board's data
shape stays 4; nothing is migrated.

### Changed
- **Changed default:** the web board is now reachable from other devices on your network by default (a phone on the
  same Wi-Fi). Its token is still required; it prints every link, and `--local` keeps it on this machine only.
- Type `/symcc-web` to start the web board for this project in the background and get its links (`/symcc-web stop` stops it); `serve-web.ts` without `--root` uses the current folder.
- Scout settings are the same in every client: Claude Code's scout edit page gets Cron and the other missing fields,
  and "none" in its Model box clears the model, as the guide and the other clients do.
- A task waiting out its API-error retry pause shows "starts again at HH:MM", not "next to start".
- VS Code/Cursor Now pane: more space and clearer separation between its sections.
- Docs and the lead's guide: a passing API error retries once on its own and uses one of the `auto_retries`.

### Fixed
- Web board on a phone: every page checked at phone width and what broke is fixed.
- VS Code/Cursor and the web board no longer resend the whole board view when nothing in it changed.

### Internal
- A test for a given-up merge that lands after the task moved on: the task is left alone and the lead is told once.

## 0.7.18 (2026-12-19)

The board's data shape stays 4; nothing is migrated. Tasks gain optional `not_before` and `api_retried` fields; an
older symcc just ignores them and starts the task without the pause.

### Added
- A try that ends on an API error that isn't a usage limit retries once on its own after a short pause.
- VS Code/Cursor panel header reads "𝄞 symcc v<version> · <project>", like the CLI.

### Fixed
- VS Code/Cursor chat: /clear also hides the board news from before the clear.
- The web board gives a plain message, not a stack trace, for a missing `--root` or a busy `--port`.
- lead-usage.json is never written over when it is broken, is saved safely, and is only read, never written, when a newer symcc wrote it.
- A node that can't start shows "failed" and no longer hangs stop or restart.
- VS Code/Cursor: Restart and a fixed `symcc.nodePath` start symcc again after "failed", and such a start gets its 3
  crash restarts again.

### Internal
- Splits of the VS Code webview's styles and Now pane, one helper for symcc's own agent types, and new tests
  (undelivered lead notes, already-merged edge cases). No user change.

## 0.7.17 (2026-12-18)

The board's data shape stays 4; nothing is migrated.

### Added
- The lead's question tool can ask pick-several questions, so the VS Code, Copilot and chat leads can ask them too.
- The real board in a browser tab: a local, token-protected web page. Start it with
  `bun src/hosts/web/serve-web.ts --root <project>` and open the URL it prints (only that URL's token gets in).
- VS Code/Cursor Scouts page like Claude Code's: one row per scout, and each scout's run history.
- VS Code/Cursor panel header: the symcc version shows after the logo.

### Fixed
- Container merge tests: when docker or podman is missing, the tests stop once with "the test container could not
  start" instead of failing as a test.

### Internal
- A test for moving a task that failed on a clash with main back to work, and one shared copy of the pick-several
  helpers. No user change.

## 0.7.16 (2026-12-18)

The board's data shape stays 4; nothing is migrated. Questions gain an optional `multiSelect` field; an older symcc
just shows such a question as single-choice.

### Added
- Questions that allow several answers stay that way on the board: in Claude Code (terminal, desktop and the VS Code
  surface), the VS Code/Cursor Now panel and OpenCode you can tick more than one option and send them together.
- VS Code/Cursor Now pane: each running task has a second line (try, time, tokens, split, send-backs).
- VS Code/Cursor Now pane: a "Now:" line with the agents that are busy and the running or next scout.
- VS Code/Cursor Now pane: Just merged sits under Running, and each running task lists the tasks waiting on it.
- VS Code/Cursor Now pane: Today's Tokens row has a stacked bar showing each role's share.
- VS Code/Cursor Now pane: a key that explains the ⌀ and ⌕ marks.
- A new blog post: don't talk over the person (routine news waits for your turn).

### Changed
- VS Code/Cursor Now pane: Branches shows the real commit count, a zero Agent time is hidden, the Today range you
  picked is kept, and the range choices sit right-aligned on the heading row.
- VS Code Tasks tab: done tasks from earlier days go inside the one Done group instead of separate groups.
- VS Code: task words match Claude Code's; "done" shows only when the task is done.
- VS Code Branches view: the branch graph is drawn like Claude Code's, and the main branch name stays whole when the
  graph is narrow.
- VS Code extension: `/clear`-style slash commands in the chat are drawn as file links.
- The board's lock and save no longer start extra processes on hosts that have node:fs.
- A broken merge-line.json now says its path and "if no merge is running, remove it".
- Docs: a test failing in 2 or more other tasks wakes the lead; scout agents cleared with none; the extension's tab
  is Tasks, not Board; the board-update list mentions the 30 s window and the turn hold.
- Inside: the VS Code view drops six unused lane fields and works out the running lanes once. Nothing changes for you.

### Fixed
- The flaky MCP test "serve then the MCP server, serve stops", which failed other tasks' merges.

## 0.7.15 (2026-12-17)

The board's data shape stays 4; nothing is migrated.

### Added
- VS Code/Cursor: `/clear` in the pane chat empties the chat and starts the lead on a fresh conversation (a running turn is stopped first).
- VS Code extension, in its code only: Claude is a third agent choice next to Cursor and Copilot, through the Claude Agent SDK. It needs an Anthropic API key (no Claude subscription login), and Claude workers run unsandboxed. It is not offered in the extension's menus or settings yet.
- A new blog post on who does what: the harness, the board and the UI.
- A research note: can the extension run Claude agents (`symcc.agents: claude`)?

### Changed
- VS Code: on Now, clicking a task opens it on the Tasks tab; the panel's Board tab is renamed Tasks.
- VS Code: Up next is folded into the Running view, like the CLI's Live tab.
- VS Code: Today's Hours is a real 24-bar chart instead of a text sparkline.
- A test failing in 3 tasks now asks the lead, as an action, to add one fix task the other tasks can wait on, instead of a Meanwhile line. Tasks count as failing on the same thing only when the same named test fails, never just the same test command.
- Inside: the VS Code lead chat's stop, clear, new-agent and close share one drop-agent and one cancel-turn step. Nothing changes for you.

## 0.7.14 (2026-12-17)

The board's data shape stays 4; nothing is migrated.

### Added
- A new blog post: "Slow or stuck? How to tell a busy agent from a hung one".

### Changed
- VS Code: the Now page's work pane is reshaped into Needs you, Running, Branches and Today's numbers; clicking a task opens it on the Tasks tab.
- A worker's own result shows as "reported done", never a bare "done" on a task that is still running, so the task's state and what the worker said can't be mixed up.
- VS Code: the task page is split into sections with clear titles.
- Copilot tells the engine when the lead's turn ends, so held routine board updates go out right after it, as in the other clients.
- Inside: tell.ts's timers are tidied, and the VS Code chat file is split into smaller parts. Nothing changes for you.

## 0.7.13 (2026-12-16)

Breaking (small): the MCP server's `--claude` and `--model` options moved to `symcc serve` (see Fixed below). The board's data shape stays 4: the new `driver_requests` list in `board.json` is optional, and nothing is migrated.

### Added
- One shared rule turns a role's or scout's `model:` name into a model the client really has, in every client (Claude Code, Copilot, OpenCode, Cursor/VS Code, `symcc serve`). In OpenCode a short name like "sonnet" now lands on a model this OpenCode can use instead of failing with "Model unavailable", and Copilot gets a real Copilot model. `model: inherit` or `default`, in any letter case, means "no model named" everywhere, so the client falls back to its usual model. The guide explains how the name is picked in each client.
- VS Code: the Now page's work pane can be resized by dragging the divider (or with the arrow keys).

### Changed
- Routine board updates (a finished task, a start, org-mem suggestions) no longer each become a lead turn while your turn with the lead is open: they are held and sent as one summary when the lead's turn ends. OpenCode, Claude Code and Cursor/VS Code all tell the engine when the lead's turn ends.
- VS Code: the board view is named Tasks; every dropped task shows, older done tasks show in one folded group per day, and the backlog lists newest first, as Claude Code's board does.
- OpenCode: the strip above the prompt always shows "▸ board", so you can tell clicking it opens the board.
- Review pages in OpenCode and VS Code read the tasks' diffs in parallel, so they draw faster when several tasks wait for review.
- The website lives in one `website/` folder that reads from the code, never the reverse.
- The source moved into one folder, `src/`: `engine/`, `hosts/`, `kinds/`, `prompts/`, `roles/`, `types/` and `tests/` are now under `src/`. The folders a program loads from the root (`.claude-plugin/`, `hooks/`, `opencode/`, `copilot/`, `editor/`) stay there, so nothing changes for you and no extension update is needed. Test commands are now `sh src/tests/<name>.sh` and `sh scripts/test-files.sh src/tests/<file>`.

### Fixed
- A corrupt merge queue (`merge-line.json` that can't be read or has the wrong shape) blocks the merge and leaves the file as it is, instead of being read as empty, so two merges can never run at once.
- Run now after pausing the board in the same window is no longer stopped by the next pump.
- With Codex (the MCP server) as the lead, change, reject and merged are refused while `symcc serve` checks or merges the task ("try again in a moment"), as they are locally. A note for a running worker and "Stop" to a "more time?" question reach serve's worker instead of restarting the task.
- The Node CLI gives the container runner the project's full path instead of the raw `--root` text, so container cleanup and the mount guard work with `--root .`.
- With Codex (the MCP server) as the lead, pause, drop, ask, a restarting change and a paused board (or a disabled symcc) now stop the work running in `symcc serve`: serve lines its own workers and checks up with the board every 2 seconds and stops any whose task changed. Before, the answer said "its worker was stopped" while serve's worker ran on, and a drop could remove the folder in the middle of a merge. A drop from the MCP server no longer removes the folder; serve does, after it stops the task's agents.
- With Codex (the MCP server) as the lead, a move to tests or check is handed whole to `symcc serve`, and changes nothing when serve isn't running. Before, a move to tests changed the task (and lost its failed state) before saying nothing ran, and a move to check ran a checker inside the MCP process.
- With Codex (the MCP server) as the lead, approve, Merge now, the stage move to tests, run now and a scout run are handed to `symcc serve` and answer at once ("T-5: approve sent to symcc serve; see news"); serve runs them and the outcome comes as news. Before, a merge ran inside the MCP process, which Codex closes at the end of its turn, and run now and scout run always refused.
- The MCP server no longer accepts `--claude` and `--model` (a follow-only session never starts a worker, so they did nothing); give them to `symcc serve`. The Codex guide now says so, and says serve runs agents in containers when the board's container setting has an image.
- `symcc serve` starts work within about 2 seconds of a board change made by another process (the MCP server, so Codex), instead of waiting up to 30 seconds for the lead heartbeat.

## 0.7.12 (2026-12-15)

### Added
- An MCP server, `hosts/node/mcp.ts`, so Codex or any MCP client can be the lead. It serves every lead tool (`board`, `add`, `settings`, ...) plus `guide` (the lead's guide), `command` (a slash command) and `news`. See "Use symcc as an MCP server" in `docs/clients.md`.
- A setup for Codex in two pieces: `bun hosts/node/main.ts --root <project> serve` does the work in a long-lived session, and the MCP server only talks to it, so a `codex exec` turn that closes its server no longer stops the workers. Codex needs `default_tools_approval_mode = "approve"` under `[mcp_servers.symcc]` in `~/.codex/config.toml` before it runs symcc's tools.
- The daemon can run symcc's own lead on your own OpenAI-compatible model (Ollama, LM Studio, vLLM, OpenAI): `--agents direct` with `--providers <file>` and `--lead-model <provider id>/<model id>`. The lead gets three read-only tools (`read_file`, `list_dir`, `grep`) inside the project; the workers still need `--worker-agents cursor` or `copilot`. See "Your own model as the leader" in `docs/clients.md`.
- A lead news log, `.symcc/lead-news.jsonl`: each board update the lead was given, one JSON line with an id that keeps increasing. The MCP server's `news` tool takes `since` and returns the updates after it plus `last`, the id to pass next time, so a lead that was away can catch up.

### Changed
- The engine moved out of `hooks/` into `engine/`, and every client into `hosts/`. Nothing changes for you; the committed editor and Copilot bundles were rebuilt from the new places. The board's data shape stays 4.
- Internal: one builder for the failure of a try that ran over time (`ranOverTry` and `stuckTry`).
- The Node CLI (`hosts/node/main.ts`) refuses an option it does not know (`unknown option --file`), so a mistyped `--files` can no longer make a task with no file limit.
- Security: the direct lead takes a provider's key only from `SYMCC_KEY_<PROVIDER ID>`. `OPENAI_API_KEY` is never read, so your OpenAI key never goes to another server.
- The direct lead starts a new conversation, and gets its guide again, when its chat history no longer fits the model's context.

### Fixed
- The MCP server never drives the board any more; only `symcc serve` runs work. Stopping serve no longer lets the MCP server take over inside Codex, where the work died with the turn. With no serve running, `news`, `board` and the server's instructions say so.
- A worker stuck on one tool call for 20 minutes gets a new try, instead of the lead being asked whether it needs more time.
- The MCP server refuses an option it doesn't know, and a `--root` that isn't a folder, with one error line and exit code 2.
- The VS Code host and the daemon wait for the last log writes before they exit, so no line is lost.
- The OpenCode guard now reads indented patch headers, as the Copilot guard does, and refuses a patch with odd characters in a header.

## 0.7.11 (2026-12-13)

### Added
- A headless daemon: `bun hosts/vscode/daemon.ts --root <project>` runs symcc's engine and its own lead (on Cursor's or GitHub Copilot's agents) with no editor open, for example inside tmux, reached from a phone over SSH. A line you type goes to the lead, `/<command> [args]` runs a slash command, and `/quit` ends it. It prints the lead's answers, errors and short notices, and one line `T-5 needs you: <title>` when a task starts to need you. Options: `--agents cursor|copilot`, `--worker-agents`, `--lead-model`, `--worker-model`, `--sandbox on` (with `--sandbox-writable`). The workers use the lead's agents unless `--worker-agents` says otherwise; with Copilot workers, `--sandbox on` says the sandbox is for Cursor's agents only. A wrong `--agents` or `--worker-agents` gives a one-line error. See "Run symcc's own lead without an editor" in `docs/clients.md`.

### Changed
- In mode auto, the checker's "sent back twice" stop goes to the lead first (the task shows "waiting for the lead (checker sent it back twice)", with "next: the lead decides"). The lead answers "Keep fixing" for one more try with the checker's report, or hands the task to you with `symcc ask`; only you decide Merge as is or Drop. In mode review you are asked, as before.
- A task waiting for the lead's decision (a file request or a checker stop) is no longer forgotten: the health check reminds the lead after an hour with nothing happening, and a new session that drives the board tells the lead about such waits left from before. Switching the mode to review hands every such wait to you ("needs you").
- The checker is told to finish the whole check and list every problem it found, not only the first, so a task needs fewer send-back rounds.
- While a task is tested and merged, its heartbeat now writes the board every 60 seconds instead of 30, which halves those board writes. A merge left by a closed session is still recovered after 3 minutes.
- The board's data shape stays 4. A checker stop can now carry `ask.for_lead`, the optional field T-1641 added for file requests; nothing is migrated.

### Fixed
- Stats: the time a task waits for you after the checker's "sent back twice" stop counts as "waiting for you", not "waiting to start". The "more time?" question asked while a worker still runs stays work time.
- `sh scripts/typecheck.sh` no longer fails now and then in merge runs: the Claude Code type check no longer pulls in `hosts/vscode` files without their packages.
- At the end of a session, the wait for the activity log and evidence lines also waits for a write that starts while it waits, so no line is lost (this also fixes a flaky Node host test).

## 0.7.10 (2026-12-12)

### Added
- Two new example scouts ship in `examples/scouts/`, for any project. `ideabot` suggests 3 new ideas or directions each run, with a first step as a ready task. `org-reflection` reads the board, the stats and the history files (finished tasks' part files, `archive*.json`, reports, the evidence log) and turns repeating incidents into a few hypotheses about how your agents work, each with a small change to test. Both run only on demand (`every_minutes: 0`); see `docs/scouts.md` for running them once a day.
- The lead's guide ends with one line naming symcc's own docs page (`<plugin folder>/docs/docs.md`), so the lead can read how symcc works. The line is left out when that copy has no `docs/docs.md`.
- A new website: every page (home, docs, blog, pipeline, Built with symcc) has the dark "factory floor" look and is built from one shared page template, with one header, logo, menu and footer. The home page keeps its played-out demo, its hero is centered, and on a phone it no longer scrolls sideways.

### Changed
- In mode auto, a worker's file request (its edits outside its files were refused) goes to the lead first. The lead adds the files with `change` if they fit the task, or narrows the plan, drops it, or asks you. Until then the task says "waiting for the lead" everywhere (timeline, task page, board card, status counts, stats, digest) and is not under NEEDS YOU; you can still press Allow at any time. In mode review you are asked, as before.
- Checkers and scouts may run `git -C <folder>` before a read-only git command (`git -C /tmp/x diff`), in the hook guard and in the rules for agents run by `claude -p` (Node host, Cursor and VS Code). Writes after `-C` are still refused, and so are `-c`, `--git-dir`, `--work-tree` and `GIT_*` settings.
- The checker's send-back limit counts only the send-backs since you last started the task over (retry, change, reject or Keep fixing). It counts from the timeline's result lines, so pauses, quits and allows don't change the count.
- An over-limit `test_minutes` is now rounded and cut to 1–120 with a "(cut from N to the limit ...)" note, like the other number settings, instead of being refused.
- When a worker or checker in Claude Code ends on an error, the lead gets the real error text (the API error, or the last text when it is a usage, login or provider error, or a real "API Error" line such as 529, 500 or 400). For a login or permission error, the lead is told to tell you instead of retrying. Ordinary last words like "fix the permission denied error" no longer count as the error.
- Faster on a big board: task events are appended to `.symcc/events.jsonl` outside the board lock instead of the whole file being rewritten on every change; past 512 KB the file moves to `events-archive-<time>.jsonl` and a new one starts. Archived tasks are read once and kept until the archive files change, for finding an archived task, stats, `doctor` and the Scouts page. The Node command line waits (at most 5 seconds) for the last activity-log and evidence lines before it exits.
- `sh scripts/typecheck.sh` now also runs the eight shell checks in `tests/` that nothing ran before, and names any that fails.
- The board's data shape stays 4. Only the activity log (`.symcc/events.jsonl`, not part of the board) changed: it is now appended to and rotated; nothing is migrated.

### Fixed
- Reading `board.json`: a task id written by hand like `t5` is read as `T-5` (with an "id read as T-5" note), so tools can reach it, and the duplicate check and the next task number count it. An entry whose id isn't a task id is skipped.

## 0.7.9 (2026-12-09)

### Changed
- A task's timeline has one line for every change of its state, stage or wait, in one shape on every board: `HH:MM  try N  <from> → <to>  · <why>  · next: <what>`, such as ``tests → to do  · tests failed: `npm test` (exit 1)  · next: try 2 (1 of 2 automatic retries)``. The from and to words come from one fixed list (to do, worker, checker, queue, tests, merge, review, waiting for you (question, files, git command, ...), failed, paused, done, dropped, backlog). Each test set gets its own line (`tests: code ✓`), prep writes a line only when it fails or makes the task wait, and a lead's note gives just `note from the lead`. Lines no longer carry an agent's name, a length of time or the worker's words. See "The timeline" in `docs/tasks.md`.
- The timeline says "(n of m automatic retries)" only for a real automatic retry (after a failed check). Your answer to a waiting task, a retry from failed, a resume or the lead's change restarting a task now say just "next: try N".
- A change that sends a failed, waiting or in-review task back to work starts its automatic retries again from 0, so the new try gets its retries after a failing test. A running, paused or dropped task keeps its count.
- Workers may run `git stash list` and `git stash show`, which only read the stash; every other stash command is still refused. (The Node host's and container agents' rules still refuse every stash command.)
- The Live tab's hourly bar shows a dim `┊` at 12:00 while noon is still to come.
- The Scouts page reads the archive again only when its files change, so it draws faster on a big board.
- The board's data shape stays 4. Timeline entries can carry new facts (`to`, `set`, `ok`, `time`, `more`, `said`); they are optional, nothing is migrated, and old entries keep their old words.

### Fixed
- A change, or a move to a stage, of a task whose worker is still waiting in the start queue no longer counts a try or writes a "stopped" or "restarted" line; the next worker starts on the same try number.
- After a lost `board.json`, `/symcc-init` also counts the task folders in `.symcc/worktrees/` as used ids, so a task still on its first try never has its id (and folder) handed out again.

## 0.7.8 (2026-12-09)

### Changed
- Role and scout `agents:` lines: `/symcc-help`, the `/symcc-scout` hint and the lead's roles and scouts tools now say the line counts only in the Cursor and VS Code extension. There, an unknown value (a typo like `copliot`) shows a warning on that agent, such as "T-33's role asks for agents copliot, which this extension doesn't have; it runs on Cursor", instead of quietly using the lead's agents.
- The lead's note about a task that failed its tests (or ran out of time in them) names the first failing test, or the failing command. When the same test also failed other tasks in the last 7 days, the note names up to 3 of them and says one fix task may save retries, instead of "Nothing to do."
- Pull requests that symcc's workers open end with symcc's "Created with" line, as commits do, instead of Claude Code's "Generated with" line.
- Session start no longer reads and checks the whole archive (`archive*.json`) for old data shapes, so it starts faster on a big board. Archiving and bringing a task back still check and update the archive, with a backup, before they write.
- The board's data shape stays 4.
- The lead's `ask` works only on a to-do or running task (or one already waiting on the lead's own question). On a task in review, backlog, paused or failed it answers with a one-line refusal ("T-5 is ready for review; approve or reject it, …") and nothing changes. Before, it made the task wait, and any answer then sent it to to-do and started a worker, so a "no, don't retry" retried it.

### Fixed
- A lost `board.json` never starts task numbers again at T-1. When `board.json` is gone but `archive.json` still holds older tasks, every change, start and merge is refused, as for a broken file. `/symcc-init` then starts the new board after the highest task number ever used (in `archive*.json`, `.symcc/tasks/` and the report names in `.symcc/reports/`), so ids, reports and branches are never used twice, and archiving never replaces an archived task that is a different one. See "A lost or empty board.json" in `docs/troubleshooting.md`.
- An empty (or blank) `board.json` can now be fixed with `/symcc-init`, and the "the file is empty" error says so.
- Node host `serve`: when it can't drive, it says the real reason and ends with exit 1: no board in the folder, a `board.json` that can't be read, symcc disabled for the project, or (only then) another session already driving. It no longer leaves its own `lead.json` claim behind on a board it can't read.
- Stopping a task whose worker is still waiting in the start queue (pause, ask, moving it to the backlog, pausing the board, turning symcc off) no longer counts a try or writes a "stopped" line; the task goes back as if it had not started.
- The path guard no longer refuses harmless commands that have a `/` followed by `*`, `?`, `[` or `{` (a `/**` comment in a here-document, a grep pattern), which it used to read as naming the project folder.
- Secret hiding (commit messages, Done lines, org-mem) now also catches a secret word inside a longer name, such as `DB_PASSWORD=`, `CURSOR_API_KEY=`, `AWS_SECRET_ACCESS_KEY=` or `SECRET_KEY_BASE=`, and the user and password in an address (`postgres://app:pass@db` becomes `postgres://[hidden]@db`). Counts like `input_tokens: 100` stay as they are.

## 0.7.7 (2026-12-08)

### Added
- Cursor and VS Code extension: choose whose agents (Cursor's or GitHub Copilot's) run each agent. `symcc.agents` still picks the lead's. The new setting `symcc.workerAgents` (serve's `--worker-agents`) picks them for workers, checkers and scouts; empty, the default, means the same as `symcc.agents`.
- A role or a scout can name its own agents in a new optional `agents:` line next to `model:` (`cursor` or `copilot`). Set it on the Settings page, with `/symcc-settings role <name> edit agents <name>`, `/symcc-scout <name> agents <name>` or the lead's roles and scouts tools. In the two slash commands `none` clears it; in the lead's tools (and in the file) an empty text, `inherit` or `default` clears it, and `none` is kept as written, which the extension then treats as no choice. A role's or scout's `agents:` wins over `symcc.workerAgents`, which wins over `symcc.agents`, and each agent gets the guard and sandbox of the agents it runs on. Only the Cursor and VS Code extension uses it: in Claude Code, OpenCode, Copilot CLI and the Node host the line does nothing (the role and scout lists only show it).
- On the extension's Settings page, a role's or a scout's model menu lists the models of the agents it runs on.
- The extension's lead chat: your messages, the lead's and the board's notes look apart, each under its speaker ("You", "Lead", "Board", "Error"). While the lead works, the box has **Queue** (send after its turn, Alt+Enter), **Steer** (send into its running turn, Enter) and **Stop** (Esc), and a sent message says which way it went. ↑ and ↓ bring back the messages you sent, and your unsent words stay when you switch tabs.
- The extension's task timeline: a strip above the chat and a **Task timeline** view in Now show a task's steps (work, check, queue, tests, done), what its worker does now, and its events newest or oldest first. A task's row on the Board shows the same, and a running task's row shows its steps.
- The extension's Now page has a **Dependencies** view, a graph of which tasks wait on which, and a **Paused** view with a Resume button on each task. They replace Organizational memory there (it keeps its own Memory tab). An open task on the Board shows **Waits on** and **Blocks** links.
- In the extension, every T-n in the chat, Needs you, the timeline, Worktrees, Scouts, Memory and the Board is a blue link that opens that task.
- In the extension, a task's session and the lead's session (**Lead session** under the chat box) show as a conversation, with the raw text one click away.
- In the extension, a worker's `Result:` word (done, partial or blocked) shows as a small label on its task in the Board, Now, the side bar and the chat's board notes. It only shows; it decides nothing.
- In the extension, a worker, checker or scout that hits its model's context limit has its conversation compacted (summarized) and goes on, at most 2 times per turn. When the agents can't compact, the compacting fails, or it hits the limit a third time, the try fails with the agent service's error and what to do next, and a worker's work so far stays in its task's folder for a retry.

### Changed
- Pause works only on a to-do or running task (or one whose check runs). A waiting, review, backlog or failed task is refused with what to do instead, such as "T-5 is ready for review; approve or reject it, or move it with stage" or "T-5 failed; retry it to run it again", and nothing changes. Before, pause paused them too. A task that your approve is testing and merging is refused as well ("T-5 is being merged; wait a moment") and stays in review, so a pause can't stop the merge and send the checked work back for a whole new try.
- A board change that changes nothing no longer saves `board.json`. The lead's claim at each session start, `/symcc-init`, `/symcc-drive` or a takeover, with nothing to reset, now costs no write, no extra processes and no board refresh.
- `sh scripts/typecheck.sh` works in a fresh copy of the project, without the types Claude Code writes when it opens the plugin; it installs TypeScript with bun or, without bun, npm. When those types are there, it also checks the Claude Code parts against them.
- The board's data shape stays 4. The new `agents:` line is only in role and scout files. A window still on 0.7.6 or older reads them fine, but when it saves a role (an edit, off or on, an applied checklist change) it drops that role's `agents:` line; a scout's is kept.

### Fixed
- An empty or spaces-only `board.json` or `archive.json` counts as broken ("can't be read: the file is empty"), never as a new board. Nothing is saved over it, a copy is kept and you are told once, as for a file that isn't JSON, so it can't wipe the open tasks. A missing file still starts a new board.
- The board health check now tells the lead ("Triage needed") about a task waiting on a paused task, or a to-do task waiting on a backlog task, since it would never start on its own, with what to do: move that task on, take it out of the after list, or put the waiting task in the backlog too. The `stuck` search counts a backlog one too. Before, only a dropped, failed or missing task counted.
- Claude Code: the lead's usage numbers keep their cache of session logs between hook events, so symcc reads only the logs that changed, as 0.7.5 meant. Before, every hook event read every log again.
- `/symcc-help`'s worker git lines match the rules: merging into the worker's own branch is fine, and a command no longer has to start with a cd. The lead's note about a git request says "Allow saves that exact command for this task".
- The checked-out submodule hand-back advice is now `rm -rf <path> && mkdir <path>` instead of `git submodule deinit`, so it no longer changes the owner's git config.
- Cursor and VS Code extension: the lead chat no longer shows the turns before while the lead works, on Copilot (where no turn had a start) and after a summarize; a turn's first words no longer join the answer before; a turn sent on after the agent service cut it off keeps its first try's steps; and an answer keeps the last words the lead said.
- Cursor and VS Code extension, Copilot's agents: an error at the end of a turn ends it as an error, also when the agent said something earlier in that turn.
- A worker may now run any `git merge` (such as `-X theirs` or `--squash`), not only five options with main; a merge only moves the worker's own branch.

## 0.7.6 (2026-12-08)

### Added
- A new board setting, `container`: the name of a container image (empty, `off` or `none` turns it off, which is the default). With it set, every client (Claude Code, OpenCode, Copilot CLI, the VS Code / Cursor extension and the Node host) starts each worker, checker and scout as a `claude -p` process in its own podman or docker container of that image, and each merge test command runs in a container of it too. Set it with `/symcc-settings container <image>`, the settings tool or the Settings page (under "Checks before merging"). See "Run agents in containers" in `docs/running-on-its-own.md`.
- What `container` needs: podman or docker that runs (podman when `podman info` works, else docker); an image with `claude`, `git` and a non-root user with a writable home folder; and a login token in the environment you start symcc in (`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `ANTHROPIC_API_KEY`), passed in by name only. If podman or docker doesn't run, or (outside the Node host) no token is set, no container starts and you are told why; symcc never falls back to running the agents on your machine.
- Before the first container of a session, and again when the setting changes, symcc checks the image once: `claude` and the options symcc gives it, `git`, and a non-root user with a writable home. If the check fails, nothing starts and you are told what failed, like "the container image symcc-img can't be used: claude is missing; it runs as root".
- A container sees only its own folder (read-write), the repo's `.git` (read-only), the files an errand names, and for a scout the project (read-only). From your home folder it gets only your Claude settings (`~/.claude/settings.json`, `CLAUDE.md`, `skills/`, `agents/`, `commands/`), read-only; never your sign-in files or transcripts. Test containers get no login and none of your settings.
- Agents in containers have none of symcc's tools, so a worker there can't use `ask_owner`: it asks its question in its report. They show on the board, not in the host's own agent list, and symcc's edit and git guard doesn't see them; the check of changed files at merge time stays.
- The `container` setting replaces 0.7.5's `--box <image>` option of the Node host, which is gone.
- `serve` in the Node host: `bun hosts/node/main.ts --root <project> serve` keeps driving the board (it starts workers, checks, merges and scouts at any time) until SIGTERM or Ctrl-C, so work goes on with Claude Code closed, for example on a server inside tmux. If another session already drives the board, it says so and ends. When stopped, it ends its agents and containers, puts their tasks back to "todo" and stops driving. See "Run symcc on a server" in `docs/running-on-its-own.md`.

### Changed
- One rule for workers' git and main or master: a change task's worker is refused any git command that changes something and names `main` or `master` (`git checkout main`, `git rebase main`, `git reset --hard main`, a refspec like `HEAD:main`...), with the reason "git <command> naming main or master (workers never change or switch onto them)". Still fine: merging main or master into your own branch (`git merge main`, with only `--no-edit`, `--no-ff`, `--ff-only`, `--no-commit` or `-m <msg>`), `git checkout main -- <file>`, `--source main` (`git restore --source main <file>`), `--detach main`, commands that only read (`git log main..HEAD`, `git diff main`) and other names such as `origin/main`. Pushes keep their own rule, as in 0.7.5. `/symcc-help` and the worker's prompt say the same.
- An errand's worker may check out or switch onto `main` or `master` again (in a scratch repository, say). It still may not push to them, force a push, fetch or pull into them, or move them with `branch`, `update-ref` or `symbolic-ref`.
- A worker's folder with a checked-out git submodule fails the hand-back with its own advice: "the folder has the submodule <path> checked out; run `git submodule deinit -f <path>` before you hand back". Any other nested git repo still gets "a test fixture belongs in /tmp".
- The board's data shape stays 4. A window still on 0.7.5 or older drops the `container` setting when it saves the board (it keeps only the settings it knows), so set it again once that window is updated.

### Fixed
- Containers: each one is labelled with the session that started it, and a session's stop removes only its own containers. Every container of the board is removed only when a session takes over driving it (what an earlier run left). Before, a stop removed every container of the project, also other sessions' ones.
- An errand's container gets only the files the errand names outside the project, each file itself and never its folder. A folder is mounted only when it is named with a `/` at the end, and never `/`, your home folder, or a folder that holds your home folder or the project.
- podman is used only when `podman info` works (podman can be installed and still unable to run containers), else docker. Before, symcc used podman whenever it was on the PATH.
- When `claude` (or the container program around it) ends without a result, the task's reason now has its own message: "the worker's turn ended on an error: <message>". Before, it said only that the turn ended on an error.
- A merge test container that can't start (podman or docker can't run, or the image is missing) fails the merge once with its reason, "the test container could not start (<program>, image <image>): <first error line>". It no longer counts as a failing test, so no new worker try starts for it.
- No pop-up about a task you have just answered on the board, also when the worker restarts after your answer: symcc's own progress lines (the worker started, the answer went to the same worker) no longer bring the lead's pop-up back.
- A clash retry works again: workers may run `git merge main` to merge main into their own branch (0.7.6's main/master rule had refused it).

## 0.7.5 (2026-12-07)

### Added
- Agents may suggest one edit to their role's checklist in their report: add, replace or remove one line. The lead asks you about each one worth keeping, with **Apply** / **Skip**, and changes the role only on Apply, with the task and the reason in the git message.
- Every change to a role or a task type (add, edit, off, on, reset, remove) is kept in git, in a small repo of its own in `.symcc/roles` or `.symcc/kinds` (see it with `git -C .symcc/roles log`), so any edit can be undone. This was in 0.7.4 already; its notes left it out.
- A role's checklist holds at most 15 lines: adding a role, or editing its checklist, with more is refused ("the checklist has N lines (at most 15): replace or merge lines instead of adding") and nothing is written. Also in 0.7.4 already.
- Before a worker hands back, it goes through the task's "Done when" one item at a time, runs each check, and says in its report how each was met or why not.
- The Node host can run each worker, checker and scout in its own container: `--box <image>` in `hosts/node/main.ts` (podman, else docker). See "Run agents in containers" in `docs/running-on-its-own.md`.

### Changed
- A worker's git has one rule list, the same wherever it runs (its own folder, `/tmp`, anywhere); symcc no longer tries to work out which folder a command runs git in. So `branch`, `tag`, `switch`, `checkout`, `fetch`, `pull`, `clone`, `git -C` and `git -c` are allowed now. Still refused: a push to main or master, a forced, delete or mirror push, or a push with no named branch; moving main or master; checking out or switching onto main or master, or resetting them with `-B` or `-C` (`git checkout main -- <file>` is fine); a fetch or pull into main or master; a `git config` that writes, and aliases; `stash` and `worktree`; `core.hooksPath`, `GIT_*` settings and git options like `--git-dir`. Your own folder stays safe through the check that refuses any shell command naming your copy of the project, the board or another task's folder. `/symcc-help` says the same.
- A git request no longer names a folder: "T-5 wants to run `<command>`, which the guard refuses (<reason>). Allow it?". Allow lets that exact text through for the task, wherever it runs. Commands you allowed in 0.7.4 are kept.
- A window still on 0.7.4 may forget the git commands you already allowed for a task (0.7.4 wants a folder with each one); that task's worker then just asks you again.
- In Claude Code, symcc starts every shell command of a worker or checker in its own folder (it puts `cd <its folder> &&` in front). Workers are no longer refused for a command that doesn't start with a cd, and their prompts no longer tell them to type one.
- The checker's how-to lines (probe with a small throwaway script, hunt for edge cases, check that a new test fails without the change...) moved from its fixed prompt into the checker role's checklist (`roles/checker.md`), which you can edit like any other.
- When a scout's report is too long for the lead's message, the lead is told which file holds the full report, and reads it before it adds a task from it. Scouts now write each suggested task in full: what to change, the files (tests too), a "Done when" line that names the test, and anything still open.
- Your answer to a task's question on the board reaches the lead at once, as a board update, in Claude Code, OpenCode and the VS Code / Cursor extension. Before, the lead only saw it as a "Meanwhile" line in its next message.
- The lead never reads symcc's live files (`board.json`, `lead.json`, `slow.log` and the like) by hand; it uses symcc's tools.

### Fixed
- A worker's folder that holds a nested git repo (a `.git` folder or file inside it, in any letter case) fails the hand-back before any git runs there: "the folder holds a nested git repo at <path>: remove it (a test fixture belongs in /tmp)". Before, `git add` staged it as a link to another repo, and a later git command there could run that repo's own programs.
- A worker's folder that was left off its task branch (a detached HEAD, or a branch of the worker's own) is put back on it at hand-back. When the task branch's tip is in its history the work is kept; otherwise the task branch is checked out with the uncommitted edits.
- No more pop-ups about a task you have just answered on the board. The lead's pop-up about a task is dropped when the task no longer waits for you and the last thing on its timeline is your answer on the board, from the last 10 minutes; the lead is told the task doesn't wait for you any more. Every other pop-up opens as before.
- The lead's `ask` on a task that already waits for your answer (a worker's question, or a file or git request) is refused and changes nothing; before, it replaced that question. The lead can still replace its own question. This was in 0.7.4 already; its notes left it out.
- Reading the lead's usage is faster: symcc reads again only the session logs that changed since its last read.

## 0.7.4 (2026-12-07)

### Changed
- A git request names the folder git runs in: "T-5 wants to run `<command>` in its own folder, which the guard refuses (<reason>). Allow it?". "its own folder" is the worker's task folder; any other folder shows as its path. A folder reached through a link (a symbolic link) counts as the folder the link leads to, so a link in the worker's folder that leads into your copy counts as your copy.
- Commands you allowed in 0.7.3 don't say which folder they were for, so 0.7.4 drops them when it reads the board. A worker that still needs one asks again.
- The board's data shape stays 4. A window still on 0.7.3 can save, but it drops a waiting git request's folder; Allow then refuses that request ("its request doesn't say which folder it runs in") and allows nothing. Press Don't allow; a new try that needs the command asks again.

### Fixed
- Workers can again commit with a multi-line message (in quotes or a here-document), and use a pipe, after `cd <their folder> &&`. In 0.7.3 the git guard refused these as "git in the project folder outside its own".
- A command with many `eval` words can no longer freeze the plugin. The git guard reads it within one fixed budget, and refuses the git command when that runs out.
- Allowing a refused git command covers only the folder it was asked from. The same text with git in another folder (your copy, another task's folder, or a link pointed elsewhere since) is refused again. Before, it passed in any folder.
- A worker's own question (`ask_owner`) no longer replaces its waiting git request, so Allow still has the command to allow. The worker is told its question was not sent, and to hand back and put the question in its report.
- A long command is shortened in the middle of its question (its start and end stay, with "…" between), so the folder, the reason (what the guard refuses) and "Allow it?" always show. Before, a long command pushed them off the end. The request itself keeps the whole command.
- The next worker is told the allowed command word for word: its prompt has a section "Git commands the owner allowed", with each command and its folder, and says only that exact text in that folder passes. Its "Earlier tries" table now lists a try that ended by asking you something, as "asked the owner"; for a git request, with what its worker said.
- A refused git command makes no request when Allow couldn't hold it to one exact command in one folder: when it has a `$` or a backquote in it (`git push origin $(cat b)` could push another branch later), or when the guard can't tell which folder it runs git in (such as `cd "$D" && git commit -am x`). The worker is told to write it plainly, and the task doesn't wait.
- The Cursor / VS Code extension's panel shows a git request as an Allow / Don't allow card, "asks to run a git command", with the whole command. Before, it showed as a plain question from the worker.

## 0.7.3 (2026-12-06)

### Added
- When the git guard refuses a git command of a change or errand worker, the worker stops and the task waits for you: "T-5 wants to run `<command>`, which the guard refuses (<reason>). Allow it?", with **Allow** and **Don't allow**. It shows on the board (terminal, VS Code and OpenCode), in the VS Code / Cursor extension and in the lead's pop-up, and you can also type Allow or Don't allow as your answer. Allow saves that exact command on the task, so it passes the guard in this task's later tries too, and sends the task back to work. A command the guard can't read (one built with `$(...)`, say) can't be allowed; the worker is told to write it plainly.

### Changed
- Workers use git freely in their own task folder: commit, merge, rebase of their own branch, cherry-pick, reset, revert, restore, fetch and more. Only a short list stays refused there: push and pull, config, stash, worktree, remote, submodule, making, moving, switching to or deleting a branch, tag or other ref, cleaning the shared object store (gc, prune, repack), git options before the command (like `-C`), and `GIT_*` settings. Outside every project (a scratch repository under /tmp, say) a worker follows the errand rules: any git but a push to main or master, a forced push, your own git settings (`config --global`) and saved passwords. The `/symcc-help` text says the same.
- The lead's rules: to bring a task up to date with main, the lead starts a new try of it (it never tells a worker to run `git merge`), and a refused git command goes through Allow on the board; a typed "yes" in a plain answer doesn't change what the guard lets through.
- The board's data shape is now 4, because an older symcc drops a task's git request when it saves. The first start of 0.7.3 moves the board to shape 4 (after a backup of the data files) and tells you; a window still on an older symcc then says the board's data is newer and saves nothing until you update it.

### Fixed
- Windows: workers can commit and merge in their task folder, and `git init` a scratch repository in the Windows temp folder. The git guard now reads `C:\`, `C:/` and Git Bash `/c/` paths as full paths. Before, it refused every git write there.
- Windows, in Claude Code: symcc now finds out that it runs on Windows, and reads `PATH`, through Claude Code's own environment, so its Windows handling (finding Git's Unix tools) works there too. Before, `/symcc-init` failed with "Command 'mkdir' not found". Long runs (like test commands) start, and are stopped, through Git's `sh` instead of `/bin/sh`.
- symcc's scripts that need Bun (`sh scripts/typecheck.sh`, the host test scripts, the Copilot build) find it in `$BUN_INSTALL/bin` or `~/.bun/bin` when it isn't on `PATH`. If it's in neither, they name both folders and https://bun.sh.
- A test command that runs out of time stops its whole process group, with all its children, not just the shell, so nothing is left running into the next try.
- The git guard: `git commit -C <commit>` and `git diff -C` are no longer read as naming a folder (before, they were refused as "git in an unknown folder"). A `cd` that may fail (followed by `;`, a new line or `||`) no longer makes the next git command count as run in that new folder, so it can't get the looser rules of a scratch repository.
- A checker waiting to start no longer waits for good when the hidden helper that starts it gets stuck: at the next check symcc drops the stuck helper and wakes the lead instead. While the checker waits, the board says "checker starting at the next turn", not as if it ran.
- The checker names the host's real error when it stops (a usage limit, say), as workers do. `ask_owner` reads a list sent as a JSON string, like the other symcc tools.
- Commit messages hide secret-looking text (like API keys) in the title, the Done line and `Symcc-Why`, as org-mem does.
- A task made from a scout finding goes on the scout's latest run that found something, never on a run that found nothing.
- A faster session start: an old data fix that ran at every start (about 130 ms and a board lock) is gone, and the git reads for the tasks' branch facts wait until the board panel is open.

## 0.7.2 (2026-12-06)

### Added
- Double-click the symcc logo to play this board's notify sound once and animate the logo (OpenCode, Claude Code in VS Code, and the VS Code / Cursor extension), so you can tell boards apart by sound. `/symcc-settings sound` plays it too.
- A GitHub Actions job on real Windows (`.github/workflows/windows.yml`): it installs Git for Windows 2.56.1, keeps only `Git\cmd` on `PATH`, checks that symcc finds and runs Git's Unix tools (mkdir, mv, sh, rm), and does real board work through the Node host (init, add a task, change a setting, show the board), checking that the lock is let go and no `.tmp` file is left. The Node host now finds Git's Unix tools on Windows the same way the other hosts do.

### Changed
- Only test sets are left: the `test_commands` setting and the Test commands page are gone, in every client. What runs before a merge is the same: a set with no `when` runs before every merge, the sets that match the changed files run in their order, and a command in two sets runs once. An old board's `test_commands` (the board's or a project's) becomes a first set named `always`, with no `when`, when the board is read. In the settings tool, use `project` + `test_sets` where you used `project` + `test_commands`. The header says `tests: 2 sets`.
- A test set's `when` takes the same patterns as a task's files: a folder (`site/`), a file (`README.md`), a glob (`src/**/*.ts`), or `.` for the whole project (that set runs for every change).
- Seven commands are folded into others, with no old names kept: `/symcc-board` → `/symcc`, `/symcc-board html` → `/symcc html`, `/symcc-tasks` → `/symcc tasks`, `/symcc-status` → `/symcc status`, `/symcc-mode <paused|review|auto>` → `/symcc-settings mode <paused|review|auto>` (the no-word toggle is gone; the board's mode switch stays), `/symcc-approve T-5` → `/symcc-task T-5 approve`, `/symcc-reject T-5 <reason>` → `/symcc-task T-5 reject <reason>`, `/symcc-diff T-5 [file]` → `/symcc-task T-5 diff [file]`. In OpenCode the board panel opens from the command palette (ctrl+p, "symcc board") or a click on the strip.
- `/symcc-init git` is gone: `/symcc-init` is the one init command and never sets up git. Set git up afterwards with the board's Set up git button, `/symcc-settings git setup`, or tell the lead yes (it asks right after init when the folder has no repo).

### Fixed
- Windows: symcc works with Git for Windows 2.56 and later, whose `git --exec-path` is under `ucrt64`. Before, symcc couldn't find Git's Unix tools there, so `/symcc-init` and every board save failed.
- Windows: test commands start through Git's `sh`. Before, every merge's test command failed to start, because Windows has no `/bin/sh`. Git's Unix tools folder also comes first on `PATH` for the Unix tools symcc starts, so `ln` and `mv` inside `sh -c` are found.
- Windows: if symcc can't find Git's Unix tools once (for example, when `git --exec-path` is slow), it asks Git again on a later save (after 10 seconds) instead of failing every save until a restart.
- Windows: when symcc can't make the board's lock file, it says why (`symcc couldn't create .symcc/board.lock: exit <code> <Git's message>`) instead of a false "the board is busy". The Windows job also prints what Git's `sh` and `ln` do, to help find the cause.
- When a list (like a task's `after` or `files`) reaches a symcc tool as a JSON string (`'["T-1"]'`), symcc reads it as that list. Any other value that isn't a list is refused (`files must be a list (got "hooks/a.ts"). Nothing was changed.`). Before, it was dropped quietly: a follow-up could start at once, or a task got no file list.
- The `/symcc-init` entry in the command menu no longer offers `[git]`. It says to set git up afterwards.
- When symcc can't save the board (for example, when it can't find Git for Windows' tools), the lead is told once, plainly: "symcc can't save anything in this project: <reason>". OpenCode's band says "symcc can't save the board: <reason>" instead of "no board here".
- A stopped agent really stops: every plugin copy shares the stop record, the host ends the agent's session (OpenCode `interrupt`, Claude Code `TaskStop`), and the refusal text names the task and role.
- Two plugin copies (as OpenCode runs, one per folder) no longer start a second checker for the same try.
- After a reload, an old plugin copy's merge keeps its heartbeat until the merge ends, so the new copy no longer starts a second merge of the same branch.
- The checker and the worker are told only the test sets that run for the change. When none matches, the checker hears so, and the merge says "no test set matched this change". When the changed files can't be read, the checker gets every set with its patterns.
- A test set whose `when` holds only blank entries runs before every merge, and the worker's and checker's texts say it always runs.
- The settings tool refuses a test set with no commands (`test set 1 "all" has no commands`) and saves nothing, instead of dropping the set quietly.
- On the Test sets page, delete and change check that the set you opened is still at that number; if not, they are refused with "test set N changed meanwhile" and nothing is saved.
- A "more time?" answer of "1,5 h" means 1.5 hours (90 minutes), not 5 hours.
- A faster session start (on macOS, finding the sound players takes 2 processes, not 17) and a faster board save (one process fewer per change).

## 0.7.1 (2026-12-04)

### Added
- Settings has a Test commands page on every board (terminal, VS Code and OpenCode), like Test sets: one numbered command per line, the board's first and then each project's, with add, edit, delete and **Edit as list**.
- Four more alert sound sets: `notify` now takes `sound 4` to `sound 7`, each with its own "done" and "needs you" chime. A project with no choice still gets one of sets 1 to 3, so no project changes sound.
- Every commit symcc makes ends with the line `♪ Created with [symcc](https://github.com/kourgeorge/symcc)` (with the plugin's own name if you renamed it).
- When the board panel is closed, the band above the prompt says how to open it: `board closed · /symcc or [ open board ]` in Claude Code, `board closed · /symcc-board, ctrl+p or click here` in OpenCode. The hint gives way to the summary, and goes once the panel is drawn.
- Docs: a "From your phone" section in [docs/clients.md](website/guide/clients.md) lists the ways to use the computer's running symcc from a phone today.

### Changed
- The Settings rows for test commands and test sets show a short summary (`none`, `3 commands: <first>…`, `2 sets: code, site`), and the help under them lists one numbered line each, not raw JSON.
- On the terminal and OpenCode, the banner's first line is just `symcc v<version> · <board name>`, without the folder.
- A task's summary on its page is headed "Work so far" until the task is done, and "Done" after.
- Website: blog posts and the post list are easier to read, like articles.

### Fixed
- **Edit as list** on the Test commands page refuses a command with a line break: a test command is one line.
- On the Test commands and Test sets pages, `n` and `r` use the project of the line under the cursor, including its "+ New" and "Edit as list/JSON" lines.
- Agent reports stay muted when the plugin is renamed (a name with a `.`, or a long name that gets cut).
- Keep as a note: the new docs task also adds the note to `docs/research/index.md`, waits for other open tasks that edit that index (but not for backlog tasks), and looks for existing notes in the task's own project repo.
- The board no longer says "driven by another session" by mistake while this window is still claiming the lead, or after a reload (seen on OpenCode), and after a failed claim at start it no longer says this window drives.
- On OpenCode, answering a question on the board closes the question form in the chat.
- Some host and speed tests that sometimes failed on a busy machine are now stable.

## 0.7.0 (2026-12-02)

### Added
- Scouts can run at set times with a `cron` schedule in local time (for example `0 9 * * 1-5`, weekdays at 9:00), alone or with `every_minutes` as the shortest gap since the last run. `/symcc-scout NAME cron <5 fields|none>` sets or clears it. See [Running at set times (cron)](website/guide/scouts.md#running-at-set-times-cron).
- Settings has a Test sets page in every client: one row per set (name, when, commands) instead of a raw JSON box. `/symcc-settings project NAME test_sets <JSON list or none>` sets one project's own sets.
- The task page shows which test sets ran for each try, and which were skipped and why: `tests: test_commands ✓ · site ✓ · node (skipped: no hosts/ file changed)`, with a **Tests** row for the latest try.
- The header counts the test sets next to the test commands: `tests: 5 commands + 2 sets`.
- OpenCode: the lead asks the owner's questions with OpenCode's question form (buttons in the lead chat).
- Cursor and VS Code extension: your own models. Add a model provider (an OpenAI-compatible server such as vLLM, LiteLLM, LM Studio or Ollama, OpenAI, Azure OpenAI, Anthropic or Google Gemini) with **symcc: Add a model provider…** or in the new Models section of the board's Settings page, which also fetches a provider's models and tests the connection. Pick its models for the lead and the agents: the model menus list them under the provider's name. They run on GitHub Copilot's runtime, with Cursor's agents too.
- Cursor and VS Code extension: **symcc: Set an API key…** keeps each provider's key, and a Cursor API key for another Cursor account than the one signed in, in the editor's secret storage, never in settings. symcc gets them only on its input, never on its command line or in its environment, and takes a new provider or key without a restart. An older symcc that doesn't take them is named, with Update.

### Changed
- A checker that symcc stopped, or that answers "Problems: none shown, but unfinished", no longer counts as a send-back: a fresh checker starts on the same try.
- Board updates to the lead put urgent lines in their own update, and routine lines in another, so one urgent line no longer makes the whole batch urgent.
- Example scouts: the bugs scout has a better checklist that fits any language, and the bugs, gaps and recent-changes scouts run every 240 minutes.

### Fixed
- Scout cron no longer skips every other run when `every_minutes` equals the cron's period, and a cron that never happens (like `0 0 31 2 *`) is refused as never happening instead of running anyway.
- File names with accents or CJK characters (Chinese, Japanese, Korean) show correctly in the Changes list (`héllo.ts`, not `h\303\251llo.ts`).
- Two test sets with the same name are refused everywhere: the Test sets page, Edit as JSON, the settings tool and `/symcc-settings`.

## 0.6.10 (2026-12-01)

### Added
- Cursor and VS Code extension: **symcc: Choose which symcc to use…** picks the symcc the extension runs: the newest that fits, a copy a harness installed (shown with where it came from and whether it can run), a folder, or a new install. The new `symcc.source` setting keeps the harness you chose, not its folder, since Claude Code and OpenCode put each update in a new folder.
- Cursor and VS Code extension: **symcc: Update symcc** and **symcc: Install symcc…** run the harness's own update or install commands (or git) in the editor's terminal, then restart symcc from the new copy and say what runs.
- Cursor and VS Code extension: the board's Settings page shows the symcc in use, with Choose… and Update.
- The extension is released with one click: **Run workflow** on the release-extension workflow (GitHub's Actions tab) tags the commit `vscode-v<version>`, publishes it to the stores and makes a GitHub release with the VSIX attached, where anyone can download it. With publish off, the run only builds and checks the VSIX and keeps it as the run's artifact. A tag pushed by hand still releases, and now makes the GitHub release too.

### Changed
- Task files named like `.symcc-notes.md` are no longer dropped as if they were in the data folder.
- Cursor and VS Code extension: the pictures moved from `docs/cursor/` to `docs/vscode/`; the Settings page code is split into smaller files (no change in behavior).
- Cursor and VS Code extension: a symcc too old or too new for the extension, a `symcc.source` with no copy, or none at all now comes with a button for the next step, in the warning, the Set up view and the status bar's tooltip.

## 0.6.9 (2026-12-01)

One version number now covers the plugin, the editor bundle, the Copilot bundle and the Cursor / VS Code extension.

### Added
- Cursor and VS Code extension: the board panel, the sidebar and the lead's chat inside the editor, with a Settings page for every setting (roles, task types, projects, scouts and the safety switches) and a Guide page that shows how symcc works.
- Cursor and VS Code extension: three safety switches (`symcc.safety.toolList`, the check before each call, the undo check) and an optional operating-system sandbox for workers' shell commands.
- The extension is released from GitHub with Trusted Publishing to the VS Code Marketplace, and to Open VSX when a token is set.
- Website: blog posts on running only the tests a change needs, following one task through the pipeline, and using symcc inside Cursor and VS Code.

### Changed
- Cursor's agents get only symcc's short list of tools by default (turn it off with `symcc.safety.toolList`).
- The Worktrees page also lists the projects' worktrees.
- New logo: a real treble clef in every icon.
- Live tab: the Now line shows every running scout (`⌕ deps 49s · ⌕ bugs 12s`), with `+N` when they don't fit, and an empty line now separates it from the stats below.

## 0.6.8 (2026-12-01)

### Added
- Website: a new page, "Agents and pipelines" (`pipeline.html`), an animated picture of agents passing tasks along pipes; it is in the top bar and linked under the team picture on the front page.
- Test sets: the new `test_sets` setting lists sets of test commands, each with a `when` list of files (for example `site/`); a task runs `test_commands` plus the sets that match the files it changed, each command once. A project can have its own sets. It replaces `docs_test_commands` and the special case for prose-only roles.

### Changed
- A bad `test_sets` value is now refused with a clear message, and nothing is saved, instead of being dropped silently.

## 0.6.7 (2026-11-30)

### Added
- The website's front page and the README now show the animated team picture (lead, workers, checker, scouts) first.
- An errand's worker now works like a Claude Code subagent: it may use git freely in any folder (clone, fetch, pull, tag, `git -C`, push a branch by name) and gh, and it may commit in the folders named in its files. It is still refused pushes to main or master, forced pushes, and writing in the project's own folder or board. Other task types keep the strict rules.
- The Live tab's Today range choices (today, yesterday, 7 days, all) can now be clicked in the terminal.

### Changed
- The lead now always hears when a task is completed: a merge wakes it, and no "Meanwhile" line is lost.
- The lead's errand message no longer says "done" when the worker's report says the job wasn't done.
- New blog post: "Three ways a task can end".

## 0.6.6 (2026-11-30)

### Added
- Every task type now names one of three fixed workflows (code, investigation, errand) from one registry. A kind file can say `workflow:`, and the lead's text, the kinds tool and the docs show it. The Task types page has a Workflow column and picker.
- The Live tab's hour-of-day chart now also works for 7 days and all.
- The Copilot host now reports the lead's token usage.

### Changed
- Checkers now count against "agents at once" (max_parallel): no new worker starts while all slots hold workers and checkers.
- The Live tab's yesterday and last 7 days ⌀ now include the lead's and the scouts' tokens. symcc saves the lead's usage per day in `.symcc/lead-usage.json`.
- The Live tab legend is one line, always at the bottom.

### Fixed
- `test_minutes` above 10 did nothing, because Claude Code's process.run is capped at 10 minutes.

## 0.6.5 (2026-11-29)

### Added
- `/symcc-update` checks for a newer symcc and updates it in any client (Claude Code, Copilot CLI, OpenCode; for the VS Code/Cursor extension it prints the steps). The banner says when a new version is out.
- The Live tab's TODAY section switches between today, yesterday, 7 days and all.

### Changed
- When you answer a worker's question, that same worker always carries on with its context, even if the board is full (it may go over max_parallel for a while). It keeps any extra minutes you gave it, an open "more time?" question, a "Stop it", and its `.scratch/` folder.
- "Another window drives this board" now names that session.
- A task's timeline shows the lead's question text ("the lead asked: ...").

### Fixed
- Windows: `/symcc-init` and the rest now work; symcc runs mkdir, rm, mv... from Git for Windows.
- With Claude Code's agent teams turned on, symcc's own workers, checkers and scouts still start as normal background agents.
- The lead can no longer chain a task to a task id that isn't on the board; it is told instead.

## 0.6.4 (2026-11-28)

### Changed
- Your answer to a worker's question goes back to the same worker when it can still be reached, instead of starting a new try.
- Board changes and the lead's heartbeat are faster: one fewer process each, and the branch is read straight from `.git/HEAD`.
- OpenCode: Changes now show for older done tasks, and board changes no longer wait for the view file.
- Copilot slash commands send your message to the lead directly.

## 0.6.3 (2026-11-28)

### Added
- Notices for you: the lead can post an important message that stays on the board until you press Got it.

### Changed
- The lead's notes and answers reach a running worker as a message, with no restart of its try.
- The Get started page describes a plain folder as a control center, and `/symcc-init git` makes it a repo.

## 0.6.2 (2026-11-28)

### Changed
- The Cursor and VS Code board (PR #3, by Pierre Kour) is drawn with VS Code's own parts and codicons. The lead's chat is in the main area, and thinking and tool runs fold.
- A worker's or the lead's run cut off by a service error (504, 503, 429, a dropped connection) is sent on after 15 s, 45 s, then 2 min, instead of failing the try.
- A worker undoes files outside its task before it hands back.
- Your message can go into the lead's running turn (Enter) or after it (Alt+Enter). Esc or Stop stops the lead.
- Running rows show Pause and Stop.

### Fixed
- Starting a task no longer fails when its branch appears at the same moment.

## 0.6.1 (2026-11-28)

### Added
- Each board gets a friendly name like power-falcon. Its task branches become `symcc/<name>/T-n`, open branches are renamed once, and two boards can share a repo.
- A board in a plain folder works as a control center before any repo is added.
- A repo is added in one call on first use, named after its folder, with its test commands.
- Organizational memory (org-mem) notes are kept per repo, and symcc warns when a new project's name matches existing topics.
- The scout edit page has a Projects box.
- New blog post: "One board, many repos".

### Changed
- A project runs only its own test commands, and warns "name: no test command" when it has none. This also holds in VS Code.
- "Agent work" now counts every worker's and checker's time.

### Fixed
- A task waiting on the owner stays in Live > Tasks (0.6.0 had hidden it by mistake).
- A scout's unknown-project warning clears once the project is added.
- A failed scout reschedule keeps the timers.
- The project add answer names only what was saved.

## 0.6.0 (2026-11-27)

0.6 turns symcc into one board over several repos: each task works, is tested and merges in its own repo, and some tasks need no repo at all. Projects can now live anywhere on disk, and agents' reports no longer wake the lead.

### Added
- Projects anywhere: projects are a table of repo paths anywhere on disk. You add, change or remove them on your yes, and they are guarded like the main folder.
- The Branches view shows each repo's branches on its own.
- Scouts name the repos they look at, and a timed scout naming an unknown project says so. Removing a project a scout names is refused.
- Workers read their repo's CLAUDE.md.
- On start, symcc checks GitHub for a newer 0.x.0 version and offers to update.

### Changed
- The board records its data shape number, so an older symcc will not write over newer board data.
- Project reads are safer: links are resolved before a read is allowed, and a grep with `-e` checks every plain word as a path.

### Fixed
- When the board data is newer than symcc understands, scouts no longer start either.
- Small project edge cases: entries without a path, the Branches cache, "run now" wording and errand folders.

## 0.5.51 (2026-11-27)

### Added
- On a board over several repos, tasks with no project now work: investigations and errands run in the plain folder. Change tasks still need a project.
- The "Built with symcc" page has new charts.

### Changed
- A task's history is now called "Timeline" everywhere, including the `board.json` field. Existing boards are moved once when loaded.
- Live lanes keep 3 blank columns, so "done" sits right over its mark.

## 0.5.50 (2026-11-27)

### Added
- Agents' reports no longer wake the lead: they are muted and show a short "▸ agent report" line. Board updates carry the report where it is needed.
- The lead gets a short digest of stuck or repeating work, at most every 2 hours.
- Merges in different repos run side by side, with one merge line per repo.

### Changed
- On a board over several repos, a task with no project waits alone instead of stopping every task.
- Live lanes: the track sits at the right edge, titles get more room, and "merged … ago" moves to the second line.
- The install steps are clearer for each host.
- The home page's top line is centered and names every host.

### Fixed
- Tests never play a sound.

## 0.5.49 (2026-11-27)

### Added
- One board over several repos now works end to end: on a board in a folder of repos, each task's worker copy is made from its own project's repo, and the merge and tests run in that repo with that project's test commands.
- Git readiness, the task page's branch facts and cleanup are checked per project, and only open, real tasks count.
- The lead's prompts, the scouts and the docs know the projects.
- The website has a "What's new" page: a timeline built from this changelog.
- A new blog post: "From vibe coding to real software engineering".

### Changed
- Task page: the owner's question box sits at the top, right under the title.
- The VS Code extension folder `hosts/cursor` is now `hosts/vscode`.
- Live TODAY says "median" where the per-task numbers are medians, not "avg".
- The README is short: what symcc is, how to install, your first task, and links to the docs.

### Fixed
- A note added to a task's details past the size limit is refused instead of being cut silently; an owner's answer that would go over the limit is refused too.
- The OpenCode role page has its Placeholders section again.

## 0.5.48 (2026-11-27)

### Added
- VS Code and Cursor extension (PR #2, by Pierre Kour): the extension is a client of the installed symcc. The plugin ships a built editor entry (`editor/`), and the extension finds the installed copy and runs it; it is ready for the VS Code Marketplace and Open VSX (not published yet). The Cursor board also shows when another window drives (with Drive here), a task's change size and Done line, and its history with who wrote each line.
- Projects (first steps toward one board over several repos): on a board in a folder of repos, a task can name its repo (`project`), shown as a `[client]` tag on rows, task pages and Live; each project can store its own test command. Git, merges and tests still run in the board's own repo for now.
- Errands can name outside folders (for example `~/Desktop/talk/`) in their files, and their worker may write there; the project, the board and your home folder itself are refused.
- The website is simpler: the top bar is Overview · Get started · How it works · Blog · GitHub, and the old 3,000-line guide is split into short documentation pages with a sidebar. A "Built with symcc" page shows symcc's own numbers.

### Changed
- Task types are described by their result: "change" is a general coding task; "errand" is work outside the project or with nothing to merge. The lead picks errands for "make it on my Desktop" or "no need to merge".
- New boards chime with "sound 2" by default instead of the spoken voice.
- Task page: ▍Runs sits right above ▍Report.

### Fixed
- The git guard refuses a git command whose name is built by the shell (`git $(echo push)`, `git $X`) and catches `{`/`}` written right after a redirect.
- A worker's copy of a repo below a board is recognised and guarded; "Set up git" refuses a folder of repos instead of committing them as empty pointers, and the board banner explains why.
- Changing only a task's project keeps its running worker and its status.
- A failed git read no longer hides a done task's Changes or ▍Branch section until symcc restarts.

## 0.5.47 (2026-11-26)

### Added
- Chat mode views: the board, tasks, status and task pages come in one short chat shape; "status", "tasks" or "show T-5" in plain words give the same text as the slash commands; "more" (or `/symcc-task T-5 more`, `page N`) shows the next part, and a long question is shortened, never dropped.
- `/symcc-board html` (and the lead's board tool `view: "html"`) writes the board as one self-contained web page the lead can send to a chat. Scouts and checkers can't write it.
- Task page: one ▍Report shows the report of the agent you pick in ▍Runs (worker or checker, any try); the Try buttons and the separate ▍Checker section are gone.
- Settings: each pick box starts with a short grey description of the setting and a note per choice; the same words are used by the lead's settings tool and the reference.
- A slow-step log, `.symcc/slow.log`: one line for each symcc step over 200 ms, so the cause of a "hooks worker is wedged" restart can be found.

### Changed
- Board updates that need no reply (retries, restarts after a reload, plain merges) no longer wake the lead; they come as one "Meanwhile (nothing to answer):" block with the next update.
- The git guard splits a command into words first, then checks each command's first word. It is fast on every input (no more checks that took seconds) and catches git behind `sh -c`, `eval`, `watch`, `env -S`, redirects and settings among a wrapper's options.
- Task-page Branch facts: one board redraw per refresh instead of one per task, and finished tasks are read again only when main moves.
- The merge tests also run the Cursor host's tests.

### Fixed
- A "don't merge" or "never drop" answer to the checker question is refused instead of obeyed.
- A task waiting on a dropped task shows as waiting (not "to do") in chat text, board.html and the tasks list.
- A failed git read no longer hides a done task's Changes or ▍Branch section until symcc restarts.
- The docs say a task waits for you after two checker send-backs.

## 0.5.46 (2026-11-26)

### Added
- Chat mode: when you write to the lead from a chat app (Telegram, Slack and other Claude Code channels, or DAM), your message counts as your own words, the lead posts its replies to that chat, and it asks questions as numbered text ("reply with the number or your own words") instead of the terminal pop-up. Typing in the terminal again turns it off. See "From a chat app" in the guide.
- Board updates say who wrote each part and why (the worker, the checker by its id, or symcc).
- Task page: ▍Changes stays after a task is merged, and `/symcc-diff` works for done tasks too; it counts a worker's own commits and its own merge of main.
- Website: a blog built by the site script (dated posts, an index, RSS), and nicer doc pages: an "On this page" list (on the side on wide screens, folded on phones), a sticky header marking the current page, Previous/Next links, cleaner tables and code. The home page looks as before.

### Changed
- The worker guards are slimmer: one git deny list read from a command's text, no shell parser.

### Fixed
- The git guard sees git after a lone `--` or a non-letter option (`env -- git push`, `xargs -0 git push`, `nice -5 git push`).
- An answer to "sent back twice by the checker" must name exactly one of Merge as is / Keep fixing / Drop; "drop? no, keep fixing" no longer drops the task.
- The blog build refuses an impossible date, the post name `index` and two posts with the same name.

## 0.5.45 (2026-11-26)

### Added
- Task page: every history line says who wrote it, with the agent's id (`worker symcc-T-5:`, `checker symcc-T-5-checker:`, `lead:`, `you:`); the checker's verdict is its own line with its first problem, and a ▍Checker (try n) section shows its full report.
- Task page and Live: the change size (`25 files · +539 −3,722`) under the title and at the end of a finished Live row, and a ▍Done line with what the whole task did (also in the merge message).
- The checker sends work back only for what is worse than main; after 2 send-backs symcc asks you once: Merge as is / Keep fixing / Drop.

### Fixed
- Moving a task to another stage works again (it was refused for every call).
- A move to tests that stops at review writes the full review (history line, "no test" flag, secrets text).

## 0.5.44 (2026-11-26)

### Added
- Cursor and VS Code: run symcc inside Cursor, on Cursor's or GitHub Copilot's agents (hosts/cursor, PR #1 by pierrekour).
- New task type "errand": general work, even outside the project, that ends done when its worker hands back; nothing is merged.
- The lead can move a task to another stage (work, check, tests or review) with its branch as it is. While a worker runs, only "work" is allowed; your review still applies.

### Changed
- Live tab: the task type is back at the end of the second line (only when it fits); running rows drop the minutes at the end, and the title gets that room.
- Stats count finished errands on their own, not as investigations you read.

### Fixed
- A task that only deletes a secret-looking file (like `.env`) no longer gets its branch squashed into one commit.

## 0.5.43 (2026-11-26)

### Added
- Workers may change git in their own folder and on their own branch: commit, merge, cherry-pick, restore, reset and rebase of their own branch. Push, fetch, pull, other branches, worktree, config, tags and stash stay refused. At merge, symcc checks the files of every commit of a try, cancels a merge left stuck on a conflict, and commits one the worker resolved.
- Roles and Task types pages: a [Settings] Back button at the top.
- Live tab: each task row and waiting row ends with its task type, in a dim color; the type takes only spare title room.

### Changed
- After a plugin restart, a checker that is still running is kept and its verdict used, instead of being stopped and started again.
- A board update that only carries the health check opens with "[symcc health check]"; fewer false "pushed back" warnings.
- Faster board changes: fewer git and mkdir runs per change.

## 0.5.42 (2026-11-25)

### Added
- Board header: a "Drive here (d)" button while another session drives the board.
- A "speed" scout: once a day it looks for measured ways to make symcc more responsive.
- Moving a task from the backlog to to do names the open tasks that share its files and shows its priority.

### Changed
- A new window opened while another one drives now follows it (a lead, not driving) instead of starting off. `/symcc-drive` names itself in the lead's message.
- A window turned off with `/symcc-disable here` stays off until `/symcc-enable`, whatever other windows do; the old "the symcc window closed · take over" notice is gone.
- Settings page (terminal, VS Code and OpenCode): plain names with values in one column, and help for the selected row (meaning, name, default, range) at the bottom.
- Live tab: the usage bar uses solid blocks, so each part's color shows clearly; a blank line before "yesterday:"; organizational memory lines indented like Today's.
- Task page: Priority is the last row of Details.
- A short owner reply ("yes") is quoted in a task's Request with what it answered.

## 0.5.41 (2026-11-25)

### Added
- Doctor offers to delete dropped tasks' leftover folders and branches, but never while an agent may still use them.

### Changed
- A worker's hand-back does less work per board change, so the board no longer freezes while workers finish.
- VS Code Live page: a thin line between sections.

## 0.5.40 (2026-11-25)

### Changed
- VS Code board redesign, finished: the Tasks list has plain headings and the search on top, with no mode switch in its footer. Task pages, Scouts, Settings, Roles and Task types, organizational memory and question pages have no pills, borders or rules. Removing or resetting something asks in place, with a button and a Cancel link.
- VS Code Live: each lane has its dim numbers line back, as a third line; the task type drops first when the panel is narrow.
- Run now is only for a task that is to do; any other task is refused ("retry it or move it to todo first").
- A retried `add` (for example after a tool timeout) makes no second task when every part of it is the same as an add made in the last 5 minutes.

### Removed
- The `copilot -p` backup runner for Copilot workers; Copilot runs through its extension only.

## 0.5.39 (2026-11-24)

### Changed
- VS Code board redesign: one shared style (plain headings, links instead of pills); the Live tab shows one line per lane, and Branches one line each, with no graph.
- "Kinds" are now called "task types" everywhere you see them.
- Live trains: the task type sits at the right end of the meta line, and change tasks and investigations share one "done" end stop.
- Health check: a task the lead put later (a higher priority number) no longer counts as "starving".
- Copilot status line: today's merges and cost come from done tasks.
- `/symcc-help` lists "e run now" among the task page keys; the README lists the writer role, and says the researcher and writer can use the web.
- Lead guide: a window that doesn't drive can still add and change tasks.

### Fixed
- The driving window no longer loses itself when its session id changes.

## 0.5.38 (2026-11-24)

### Added
- GitHub Copilot CLI host: symcc installs as a Copilot plugin from this repo (`.github/plugin/`), with the lead's tools and `/symcc` commands, the text board, board updates that wake the lead, workers, checkers and scouts as Copilot sessions each with its own guard, your own models (BYOK, `SYMCC_COPILOT_MODELS`), a `copilot -p` backup runner and a status line script. Needs `copilot --experimental`. See the guide's Copilot part.
- Run now: a task page button (key `e`) and `/symcc-task T-5 run` start a task at once, even over the agent limit or on a paused board; it asks first when the task waits on unfinished tasks, and starts nothing in plan mode.
- Task priority like Unix nice: a whole number from -20 to 19, 0 for every new task, lower starts first, ties go to the older task. It replaces the growing `order` number (converted once, with a backup). The task page shows "Priority  0 · 2nd in line".
- Design notes: `docs/workspace-model.md` (one board over several repos) and the research notes behind it.

### Changed
- VS Code board: a real tab bar with count badges, a short header with one notice row, and the Live tab in foldable sections (Status, Tasks, Branches, Today, Organizational memory); one badge style and a primary button for each page's main action.
- Windows that don't drive name the driver ("started …, active 3 min ago"), and `/symcc-drive` there turns symcc on and drives.
- Your board actions reach the lead with your next message; setting up git, or allowing a task's files, tells it at once. Deleting an organizational memory note tells the lead; settings that don't change the work (sound, archive) no longer do.
- Live rows: the checker send-back count reads "⌕ × 1"; no divider between the keys line and the legend.
- Workers: write and cd targets built from a shell variable are refused.

### Fixed
- A window that finds its own session in the board's driver record drives again, instead of saying "the symcc window closed" about itself.

## 0.5.37 (2026-11-24)

### Added
- Stale tasks: a worker on an old or backlog task first checks that it still makes sense, with a "what changed since" part in its prompt. On hosts without symcc tools it writes its question in the report instead.
- Two example scouts ship with symcc: org-mem-review and backlog-review.
- OpenCode Tasks list: the backlog's "… N more" row can be reached, and Enter or a click shows the whole backlog. Open Done shows today's tasks, then one folded row per older day ("▸ Yesterday · 6 done").

### Changed
- Live tab: the mode line ("⏵ auto merge · agents 1/3 busy · ⌕ scouts · next: …") is now the first row of ▍Today, as "Now: …".
- Band task rows show the try as "↺3" instead of "(try 3)". On Live rows the checker send-back count is "⌕×N", so ↺ means only tries.
- Live train rows: the clock comes first on the second line, and the tokens per agent sit in ‹ ›.
- The Today sparkline has no spaces between the hour labels and the graph ("00▕▁▂▄▃▁···▏24").
- The "✧ = an agent works here · ⌀ = tokens" legend is off the task lists and is the very last line of the page, below the key line.
- Live tab: no empty line under TASKS while task rows run.
- Commands: `/symcc-scouts` is gone (`/symcc-scout` with no name does the same), and `/symcc-enable` no longer takes a "here" word (it always turns symcc on in this window). `/symcc-disable here` stays.
- Claude Code: checkers get their own agent type without the scouts tool, like on OpenCode.
- Guide: `/symcc-answer` is OpenCode only; it says how to answer a waiting task in Claude Code.
- Code tidy-ups with no change in behavior.

### Fixed
- Live tab: a running scout's time counts from its current run (it could show "24h" right after starting).
- Mark merged: a task whose branch has no commits of its own is marked done only when its recorded work is in the target branch.

## 0.5.36 (2026-11-23)

### Added
- Live tab "All done": the next 3 backlog items are listed, and the lead suggests some more.
- A follow-up of an investigation gets the parent's answer in the worker's folder.

### Changed
- Live tab: the "✧ = an agent works here · ⌀ = tokens" legend sits at the bottom of the screen.
- DAM (Claude Code from a Slack thread): the Slack line is on only in a DAM Slack session, not in DAM terminal windows.

### Fixed
- OpenCode: a failed worker's real error (for example "Free usage limit reached") is kept in the try's note, history and the lead's message.
- Claude Code: DAM sessions and scratch git under /var/folders work (PLATFORM_HARNESS and TMPDIR are passed through).

## 0.5.35 (2026-11-23)

### Added
- Under DAM, the lead posts board updates and "needs you" to Slack. A short checklist lets you try DAM's Slack side once.

## 0.5.34 (2026-11-23)

### Added
- Scouts: each scout's findings choice (auto, backlog or board default) is shown and can be switched with a key, in every client.
- Live Branches rows show the task's state (paused, failed, waiting, in review, running).

### Changed
- Live section headings look like "─── ❯ BRANCHES ───…".
- Task page header: the task id is always orange, whatever the status.
- The Roles page (and the Kinds page) is a clean table, one line per role.
- Answer box on a waiting task's page: long text and a long question stay readable while you type.

### Fixed
- Scouts were cut off mid-run with "no record of this agent".

## 0.5.33 (2026-11-23)

### Added
- `/symcc-tasks` prints a clear task list in the chat, in every client; `/symcc-board` opens the board.
- New `/symcc-status`: the Live tab's picture as text in the chat, in every client.
- Roles can be marked `code: false` for prose-only work, and there is a built-in writer role. Such roles still run the docs checks (the `docs_test_commands` setting) instead of skipping every test.
- OpenCode Tasks search finds done and dropped tasks by their details and request, like Claude Code.

### Changed
- An empty TASKS section says why nothing runs and what to do next (Live, band, `/symcc-status`).
- Tasks list rows: one space between parts and the try as "(try 3)", like the band.
- The paused idle line names a way out that works where it is shown, not a bare "m".
- OpenCode pages: the "waiting for your files" box on the task page, and the question page's title and "asked by" line.
- `.md` files in `prompts/` or `instructions/` folders count as agent instructions, not prose.

### Fixed
- Board: you could not type into "Ask more", and an answered investigation ended as Done.

## 0.5.32 (2026-11-23)

### Added
- Scouts can list the other scouts (a read-only scouts tool).

### Changed
- A smaller board view: finished tasks are always slimmed.

## 0.5.31 (2026-11-23)

### Added
- `/symcc-init` without git creates and shows the board, flags "no git here", offers to set git up and helps install it.
- Scouts: findings go to auto or to the backlog per scout, with the board setting as the default.
- Live TODAY: a short dim "yesterday" line and a "last 7 days" line.

### Changed
- symcc runs only where `.symcc` is in the start folder; it no longer looks in parent folders, and gives a quiet hint otherwise.
- A folder with no board stays untouched: OpenCode's `view.json`, `/symcc-stats` and `/symcc-doctor` write nothing there.
- `/symcc-enable` and the Settings "enabled" switch turn symcc on in this window too, no "here" needed.
- Board times count only real work: no hours while Claude Code was closed, and steps show their own time. A queued worker start never waits for hours, and the wait is not try time.
- Live lanes: no token bar; they show ⌀ used, × median, who spent it and the task's ⏱ time. The task page header has a ⏱ before the step's time.
- Live org-mem section: no key hint and no m key; an [all] button next to "newest".
- Band rows: one space between parts, and the try as "(try 2)".
- The Roles page has the same header as task and scout pages, and a clear "what changed from built-in" part.
- The over-time check uses the try's active time, as the guide says.
- Command help and reference list `/symcc-scout <name> findings`.

### Fixed
- A slow `git --version` on a busy machine was taken as "git is not installed" and stopped all work.
- Missing git on a Mac: git is no longer re-run every 2 minutes (it opened Apple's install pop-up again and again).
- OpenCode web: `/symcc-…` commands were listed but did nothing.
- A worker that symcc itself stopped (reload, takeover, restart) no longer fails its try as an API error.
- A reopen keeps the time-limit state ("Stop it" and an open "more time?").
- Old data written by an older symcc copy: at most one backup an hour, and a warning instead of migrating again.

## 0.5.30 (2026-11-22)

### Added
- `/symcc-init`, like `git init`: symcc runs only where a `.symcc` folder is found. The board panel opens by itself when a new project is set up. In a second window it says this window is off here.
- `/symcc-stats`: time and token spread per task.
- Live mode line: shows running scouts and the next scout due.

### Changed
- Agents start through a hidden starter agent, without the "OK" or "Prompt dropped by a hook" lines reaching the lead; the drop line is just "▸ agent started".
- Live lanes show each task's real path (investigations, docs-only, needs review), and a ✓ before the id of a just-merged task.
- Live tab: ⌀ is the token sign, "avg" marks averages, and the hour sparkline has a "⌀/h" label. The who-spent bar goes lead, workers, checkers, scouts. A short dim line sits above the key line.
- Band: no "checker" or "work" word where the icon already says it.
- Worker prompts have clear sections, a tries table and the owner's words.
- Saved data cleanup (parts 3 to 5): simpler history, try and question records.

### Fixed
- Urgent: the question-record migration ran again on every board change, with a new 5 MB backup each time.

## 0.5.29 (2026-11-22)

### Changed
- The board key line sits right under the task lanes on every board.
- Board updates that only start tasks no longer ask the lead to act or reply.

### Fixed
- Claude and VS Code task pages show a slimmed task's full text.

## 0.5.28 (2026-11-22)

### Changed
- Saved data cleanup (part 2): a try's agent list is the only store of its agents and tokens.

### Fixed
- The board panel view stays under Claude Code's 4 MB limit.

## 0.5.27 (2026-11-22)

### Changed
- Mode names are "auto merge" and "approve merge" everywhere; the band summary reads "agents busy · tasks waiting · completed today".
- Live tab ▍Today: one token total for everyone, "busiest hour" and "$ this session". The hour sparkline always spans the whole day, 00 to 24, and goes at the end of the time line. TODAY comes after BRANCHES.
- Live tab: a thin dim rule after each section title, no bar on the org-mem count, waiting tasks' ids also orange, and org-mem topic labels in their own color.
- A task's board question shows the lead's wording when the lead asks it in the chat.
- `/symcc-doctor` moves your old data to the new shape once (with a backup); the migrations on every load are gone.

## 0.5.26 (2026-11-22)

### Added
- One lead per project: a window opened while another live window has symcc on starts without symcc (plain Claude). `/symcc-disable here` turns symcc off in one window only, kept in that window's session, not in `board.json`; `/symcc-enable` turns it back on there. When the symcc window closes, the off-here windows say so once and wait for `/symcc-enable`; if nobody does within 15 minutes, one of them plays the "needs you" notice once.
- A new project (a folder with no `.symcc/board.json`) starts with symcc off, like plain Claude, and writes nothing, until you set it up there with `/symcc-init` (see 0.5.30). `/symcc-enable` never creates a board. Projects that already have a board start on as before.
- Live tab: a NEEDS YOU section at the top while something waits for you.

### Changed
- The board opens on the Live tab, now the first tab.
- Live tab: section titles are plain UPPERCASE words (NEEDS YOU, TASKS, TODAY, BRANCHES, ORGANIZATIONAL MEMORY) with space around them. TODAY gets a 4th line with tokens by the hour, plus first-try and tries-per-task figures. Only a running task's id is in the accent color, and waiting rows are dimmer. A just-merged task's branch row stays for 10 minutes, like its lane.
- Task, scout and org-mem pages share one header: where you are, the title, the status, one row of buttons and a thin rule.

### Fixed
- `/symcc-stats` in Claude Code now really shows its colored layout.

## 0.5.25 (2026-11-21)

### Changed
- The band above the prompt: the task id in orange, the step, time and try in green, the title in normal text.
- Task and scout pages: every header button is drawn the same way, "[Label]", Back too ("‹ [Scouts]").
- Live tab: a just-merged task's lane stays for 10 minutes (dim, with ✓ at "merged"); the org-mem "N / 60" count is in one calm color, never yellow.

### Fixed
- Tokens: each worker and checker keeps its own count and a try's tokens are their sum; a stopped worker (pause, drop, change, time limit, restart) keeps the tokens it used; every checker is counted; the lead no longer shows 0 tokens in the stats.

## 0.5.24 (2026-11-21)

### Added
- Task page: a Branch section that draws the task's branch against main (where it forked, commits per try, catch-ups, how far behind, the merge).
- Live tab: a small mark on the mode line while scouts run ("⌕ gaps-bot 4m").

### Changed
- The band above the prompt: "𝄞 symcc" and a short board summary on the first line, the running tasks on the lines under it.
- Live tab TODAY: a short 3-line view with averages per task, who spent the tokens, time and cost, and tokens by the hour. Running tasks are bold with ▶, waiting ones dim.

## 0.5.23 (2026-11-21)

### Added
- OpenCode: the board panel opens by itself when a session is first shown, as in Claude Code; the `open_on_start` setting turns it off.

### Changed
- Task and scout pages: one 4-line header (where you are, the title, the state, the buttons in groups) above a heavy rule, on all boards.
- `/symcc-stats` in Claude Code: a clearer look (colors, headings, lined-up bars), with the same content.
- Live tab: TODAY comes before BRANCHES and has no "next up" line; a lane's token figure counts the whole task (all tries so far); agent steps are marked with ✧ ("work✧ check✧").
- The lead answers in short, fixed shapes for board updates, new tasks and questions.

### Fixed
- After driving moved to another session, scout runs were refused and wasted.
- The stats count the lead's tokens from session logs over 4 MiB.
- The status line's "board too big" warning fits in 71 columns.

## 0.5.22 (2026-11-21)

### Changed
- A new try starts from today's main: main is merged into the task's branch before the worker starts.
- A try counts only real send-backs: a reopen or restart goes on with the same try.
- The band above the prompt shows the work, and the line below it shows the board's facts, with no counts shown twice.
- Live tab: each section has a heading, like the task page.
- Turning down a pop-up question also drops its board questions (Q-n), and the lead is told.
- The website's home page plays a demo of a real symcc session.

### Fixed
- After a reopen, one hand-back could start two checkers, and a checker that symcc stopped was read as "found problems" and cost a try.

## 0.5.21 (2026-11-21)

### Added
- The `/symcc-stats html` page has "Each failed try" and "Tests that failed most" sections.

### Changed
- When main moves by an outside commit, or a reload cuts off a test run, the merge tests and merges the same branch again instead of failing the try.
- Stats: one failed-tries count; checker send-backs, time-outs and empty hand-backs are their own reasons; pauses and questions on to-do tasks count as "waiting for you".
- Live tab: an empty line before each section. Org-mem page: Delete and Back right under the title.
- Status line: "⚠ driven by another session" in yellow.

## 0.5.20 (2026-11-21)

### Added
- Live tab: a BRANCHES section under the lanes, with main's latest merges and each open task's branch (commits ahead, how far behind main), on all three boards.

## 0.5.19 (2026-11-21)

### Added
- Live tab: an ORGANIZATIONAL MEMORY section (the newest notes with their topic, then the topics with counts; Enter opens a topic's notes), on all three boards. Each note has one topic, given by the lead.
- Board search: `waits-on:T-n`, `blocks:T-n` and `stuck`.
- Stats: time per stage (waiting and work, check, queue, tests, merge), totals next to averages, an `inside` option to count only the work inside the days asked for, and which test command failed on each failed try.

### Changed
- Waiting tasks hang under the lane of the task they wait for on the Live tab.
- Task rows show only the task's kind as their tag ("[docs]", "[bug]"), never the role.
- A task's history has a line when its worker starts and when it hands back.
- Task files are never cut silently at 30.

### Fixed
- A worker that hands back while a background command still runs no longer fails its try: the command is stopped and the hand-back goes on.
- A scout's agent name (symcc-scout-X) is taken as X, and unknown scout names are refused.

## 0.5.18 (2026-11-21)

### Added
- The Live tab: one lane per running task, with its step, time and tokens, and a TODAY summary, on the terminal, VS Code and OpenCode boards. The organizational memory moved there from Settings, as a button at the bottom.
- OpenCode: the buttons it still lacked (Edit and Remove for roles and kinds, New role, kind and scout, Set up git) and the slash commands behind them.

### Changed
- Board lists keep a row's end ("waits for T-…", "[feature]") in view by cutting the title instead; VS Code says "waits for" too, and its Scouts list is one line per scout.
- OpenCode hides the board header on task, question, scout and other pages, like Claude Code and VS Code.
- An answered investigation's Status row says "answered: read it".
- The README, guide and commands reference caught up (OpenCode, Live tab, `/symcc-board`, `/symcc-doctor`).

### Fixed
- A note on a task that failed on a clash with main no longer loses its "merge it in" try.

## 0.5.17 (2026-11-21)

### Changed
- One `notify` setting: `voice`, `sound 1`, `sound 2`, `sound 3` or `off`; it replaces `sound_set`.
- `/symcc-doctor` always checks, even during a merge; only the fixes wait for the merge to end.
- OpenCode: every board screen has Claude Code's buttons (tabs, list search, the Settings, Roles, Kinds and org-mem pages, the task page's toolbar).
- VS Code: a line under the header, task rows the full width, and a cleaner task page with a working History timeline.
- Task page: no status badge under the title; scout page: the Results figures moved down, just before File.
- The "another session drives" warning is shorter, in yellow, right under the tests and limits line.
- A lead note right after a checker send-back joins the retry instead of restarting it.

### Fixed
- A board part that can't be checked counts as broken, not missing, and a save never writes empty parts over real ones.

## 0.5.16 (2026-11-20)

### Added
- `/symcc-stats html`: writes the same figures as a self-contained web page with charts (`.symcc/stats.html`) and opens it.
- `/symcc-doctor`: checks `.symcc/` and git (old backups, branches already in main, leftover task folders, files near 4 MB, a stuck board) and lists them; `/symcc-doctor fix all` or `fix <id> ...` cleans up.
- After a worker or checker hands back, symcc asks it one short follow-up question, only for org-mem suggestions.

### Changed
- Changing only a running task's order or its after-list no longer restarts its try; `/symcc-stats` shows "restarted by a change" apart from real stops.
- `board.json` stays well under Claude Code's 4 MiB file limit.
- The guide was read through and made plainer.

### Fixed
- In Claude Code too, a board lock left by a process that is gone is taken at once.
- The Bash guard refuses a relative path that climbs above the worker's folder when the shell's folder can't be read.

## 0.5.15 (2026-11-20)

### Changed
- Step icons: ⧗ queue and ⊛ test (▶ worker · ✎ prep · ⌕ checker · ⧗ queue · ⊛ test · ⇢ merge), on every board, band, task page and in the docs.
- README, the landing page, the reference and the other docs pages rewritten to be plainer and to say why, not only how; the guide keeps each reason once.

### Fixed
- The board lock records which process holds it, so a lock left by a process that is gone is taken at once (Node host and OpenCode) instead of after 30 s; the holder's start time comes from `ps`, so a live holder is never taken for gone (e.g. in OpenCode's background worker).

## 0.5.14 (2026-11-20)

### Added
- Three notify sound sets, so you can tell projects apart by ear (macOS: Glass / Ping, Hero / Pop, Submarine / Funk; Linux and Windows use their own sounds). A `sound_set` setting (1, 2, 3) on every Settings page; by default it is picked from the project's folder name; picking a set plays it once. (In 0.5.17, T-695 replaced `sound_set` with the `notify` setting's `sound 1` / `sound 2` / `sound 3` choices.)

### Changed
- Question pages list the answers one per line, numbered ("1. …"), wrapping inside the box; click a line or press its number (terminal, VS Code, OpenCode; one native button per answer on desktop and mobile).
- The task page's Status row shows the state ("▶ doing · 48m", "◆ ready for review", "✗ failed"); the Stage line shows the step. In a session that doesn't drive the board, a task running elsewhere says "runs in the other session" there and on the lead's board.
- The guide has a "Why it is built this way" section, and "Engine and clients" is in the site's menu.

### Fixed
- A Node host session that closed while a worker was starting could leave the task "doing" with no worker; the Node host's process tests are no longer flaky.

## 0.5.13 (2026-11-20)

### Added
- Org-mem goes through the lead: agents only suggest notes at the end of a report (surprising, useful to other tasks, short, not already there); a merged task's suggestions reach the lead, who adds, replaces or removes notes with the new `orgmem` tool. Notes have no task id, only a date; a dropped task's suggestions are thrown away.
- A yellow warning when another session drives the board, on every board and above the prompt, with `/symcc-drive` to take over; tasks running there say "runs in the other session", and "it looks idle" is added when it hasn't started them for 5 minutes.
- `hooks/engine.ts`: one list of what the hosts use from the engine (nothing imports it yet; drift is only reported), and a short "engine and clients" docs page.

### Changed
- The line above the prompt names each task's real step ("1 in checker · 1 in queue · 1 merging") instead of calling them all "merging".
- The task page's Tries row shows the last try and the sum: "Tries: 3 · last: 6m · 0.9M tokens · all: 17m · 2.7M tokens".
- VS Code: doing and to do are one list like the terminal's, each row "T-5 ▶ 5m title", using the panel's real width.
- The guide explains task states, stages and the single merge queue, and why it works that way; other docs brought up to date.

### Fixed
- OpenCode: the task page's buttons at the bottom were drawn below the visible area; the footer now always shows.

## 0.5.12 (2026-11-20)

### Added
- Organizational memory (org-mem): the Field Guide is renamed, its file is now `.symcc/org-mem.md`, and Settings has an "Org-mem: n notes" row that opens a page listing the notes, where a note can be deleted (terminal, VS Code, OpenCode).
- Task events: every state and stage change emits one event; the first listener writes an activity log, `.symcc/events.jsonl` (the last 5000 lines), and stage changes show in the task's history.
- Scout scorecard: `/symcc-stats` and each scout's page show how many tasks a scout's findings became, how many merged, were dropped or are open, and the tokens per merged task.
- Design notes for a standalone symcc (`docs/research/standalone-app.md`): for now only the engine/client boundary, kept by a check that engine code never imports a host.

### Changed
- One shared way to work out a task's stage and what it waits for, used by every board, band and task page; "queue" is a real step, and the wording is the same everywhere ("approved, merging").
- The board header shows "tests: 5 commands" instead of the whole list; the full list stays in Settings.
- Board list rows no longer show the try number; the band keeps "(3)" and the task page keeps "try 3/4".
- The all-time time and token total is gone from the board; `/symcc-stats` keeps it.
- OpenCode: the banner, tabs and page title stay fixed and only the page body scrolls, by drawn lines, with no stale text left behind.
- Worker and checker instructions explain how to write probe and edit scripts so the guards don't refuse them.

### Fixed
- A renamed file in the owner's uncommitted changes was misread, which could hide the next changed file from the merge check.
- More tests for moving the owner's files when git fails halfway.

## 0.5.11 (2026-11-20)

### Added
- The Field Guide: workers, investigations and checkers may end their report with up to 3 "Learned:" lines; symcc keeps them (cleaned, no duplicates, no code or secrets) in `.symcc/field-guide.md`, at most 60 lines, and gives the guide to every new worker, checker and scout.

### Changed
- "queue" instead of "line": the Stage line ("… checker ✓ → queue ✓ → ● test → merge"), the waiting note and badge ("⋯ queue (2)"), and "merge queue" in the guide, README, help and site.
- An approved task that is merging leaves "needs you": it shows with the running tasks, with its step icon, and goes back if the approve fails.
- An approved task's Stage line shows only the approval's current step after "review ✓", with no step repeated.
- A later try shows as "(3)" right after the row's time, in the band.
- VS Code: each open task is one line; parts are dropped whole, least important first, and a row is never wider than the panel.
- The guide explains the way from a hand-back to the merge in one section, with a diagram and tables; the README has "How a change gets merged".
- Internal: hooks/core/ask.ts split into ask, shell-words, path-guard and git-guard; board-mode and cleanup moved out of hooks/app/workers.ts; one shared "owner's turn" check.

## 0.5.10 (2026-11-20)

### Added
- A question the lead asks with the chat pop-up also goes on the board, and whichever you answer first closes the other. A pop-up whose header is a task id (T-5) is tied to that task's own board question instead of a new Q-n; picking "the rest on the board" leaves the board question open.
- Task pages show where the task is: the badge names the step with its icon and time ("⌕ checker · 5m"), and a "Stage" line shows worker → prep → checker → line → test → merge with the current step marked.
- A website: https://kourgeorge.github.io/symcc/ (a landing page plus the overview, guide, reference and research notes), built by `scripts/build-site.ts` and published by `.github/workflows/pages.yml` on every push to main; `/llms.txt` and a plain `.md` copy of every page for AI tools. The build refuses a dangerous output folder.
- A shipped example scout, `big-files`: finds source files grown too large and proposes how to split them.

### Changed
- Rows show one icon for each step instead of the word: ⋯ in line, ✎ prep, ⧗ test, ⌕ checker, ⇢ merge (▶ stays for a working worker).
- Stash to backlog is now z and keep as a note is v on every board, so k always moves up.
- The research notes no longer call symcc a swarm.

## 0.5.9 (2026-11-20)

### Added
- The lead asks every question both on the board and with the chat pop-up (AskUserQuestion), with the same options (at most 4 in the pop-up: the first 3 plus "the rest on the board").
- OpenCode board: Roles and Kinds pages and scout editing; click the strip above the prompt to open the board (and a task row to open its page); click an answer choice (or press its number) to answer; Settings groups open and close; every task action, through new `/symcc-task T-5 pause | resume | retry | drop [reason] | merged | review on|off | stash | todo | role <name> | note` commands (they work in Claude Code too).
- OpenCode's task page has the same sections as Claude Code's (Why it failed, Answer, Details, Changes, What to do, History, Report, Runs), built from one shared model.
- The node host's process runner is shared (`hooks/process/`), with a record of running worker processes (`.symcc/processes.json`, next to board.json) so a fresh start stops leftover workers; a process-run agent's prompt names only the tools it has.

### Changed
- The band above the prompt starts "𝄞 symcc" (no "board", no version), and names the project only when it isn't called symcc.
- One shared list of task-page actions and one "what does it ask" rule for the terminal, VS Code and OpenCode: the key hints now show every button that has a key; a waiting task with no question shows its note or "it waits for your answer".
- Task times use one shared format, so OpenCode shows local time (it showed UTC).
- The two "off"s have different names now. `/symcc-off` and `/symcc-on` are now `/symcc-disable` and `/symcc-enable` (symcc steps aside entirely; the texts say "symcc is disabled · /symcc-enable to turn it back on"). The old commands are gone. The board mode `off` is now `paused` (modes `paused` / `review` / `auto`, shown `⏸ paused`; `/symcc-mode paused`). A board saved with mode `off` is changed to `paused` once.
- Workers and checkers may run git writes in throwaway repositories under `/tmp` (or the system temp folder) named by plain literal paths: `git init /tmp/x`, `git -C /tmp/x commit -m m`, `cd /tmp/x && git commit -am m`. Git aimed at the project, `.symcc/` or a worktree, or at a folder given by a variable, `$(mktemp -d)`, `~` or `..`, is still refused, as are `--global` / `--system` settings (and their shortenings such as `--glob`), a `config -f` file outside the scratch folder, a `cd` with a word before it (`builtin cd`), and quoted commands handed to git (`rebase -x '...'`, `alias.z '!...'`), and scouts stay read-only. A simple rule against honest mistakes, not a security boundary: deliberate shell tricks are the accepted risk (see the guide).

### Fixed
- OpenCode: `/symcc-on` (now `/symcc-enable`) on a paused board says why no work starts; symcc's first-start notice no longer causes an "EPIPE: broken pipe" unhandled rejection; the task's role and kind show on its page; `b` after opening a task from the strip lands on that task.

## 0.5.8 (2026-11-20)

### Added
- OpenCode: the mouse works on the board panel: a click on a task or question row opens it, a click on Backlog / Done / Dropped opens or closes it (Done and Dropped can be opened now), a click on a key hint does what its key does, and the wheel scrolls the list or page.
- OpenCode: the board panel has Tasks / Scouts / Settings tabs (t / s / c, or a click). Scouts: the list, a scout's page with its runs and reports, r to run it now, p to pause or resume. Settings: every setting grouped as in Claude Code, changed with Enter or a click (the value is checked first). Roles, Kinds and editing a scout are still only on the Claude Code board.

### Changed
- `opencode plugin add github:kourgeorge/symcc` is seen working (OpenCode 2.3.2); the README and guide say what it does. Use it or `scripts/install-opencode.sh`, not both.
- The checker's texts (Settings, help, the lead's tools, README, reference) say it runs before the merge line, and its prompt no longer tells it to run test commands; the reference lists `test_minutes`.

## 0.5.7 (2026-11-20)

### Changed
- Running rows show one time: the total work time of all tries, with no Σ sign ("▶ 1h40m · try 3", and during a step "▶ test 9m"); on try 1 that is just this try's time. Narrow rows drop it. The task page's "Time and cost" still lists each try.
- The terminal board list has no left indent: task rows, question rows and the Backlog / Done / Dropped lines start at the first column, so titles get two more columns.
- With the `checker` setting on, the checker now runs before a task joins the merge line, right after symcc's prep step (commit, scope and secret check), side by side with other tasks. On its OK the task joins the line once (catch up, tests, merge or review); before, its tests ran first and it went through the line a second time after the checker. Problems found are one normal failed try, with no test run. No verdict: the tests run in the line and the task waits for your review. With the checker off nothing changes.
- The checker no longer runs the project's own test files or test commands (they run once, in the merge line, after it): it reads the task and the diff and checks the change with its own throwaway probes in `.scratch/` or `/tmp`. Its prompt and the built-in `checker` role say so.

## 0.5.6 (2026-11-20)

### Changed
- With one merge line, your branch only moves at the front of the line, so symcc no longer catches up and tests again (up to 5 times) when the branch moved during a merge. If it still moved (you committed to it by hand meanwhile), nothing is merged and that turn fails as one normal try ("main moved during the merge (someone committed to it by hand), so nothing was merged").
- One small set of notes between a hand-back and its merge, the same in every view: "in line (n)", then the step's note ("preparing to merge: committing and checking files", "running the tests", "merging", and the checker's note), then how it went (merged, failed with the reason, waiting for your files, or in review). The notes "checking and merging", "approved; checking and merging" and "your files are out of the way; merging" are gone. The guide's merge section now describes the line, with a small diagram.

### Fixed
- An agent symcc started but no longer has on record (an old try's worker or scout that wasn't really stopped) is refused every file edit and every shell command; reads through the Read, Grep and Glob tools still work. Your own helper agents and the current workers are not affected (told apart by agent type in Claude Code, by the session's symcc label in OpenCode).

## 0.5.5 (2026-11-20)

### Changed
- One merge line for the whole project, shared by every session: a finished task (or an approve, or a "your files are clear" merge) joins it, and at its turn does catch up with your branch → tests → merge in one go, so your branch can't move under it. While it waits it shows "in line (n)", and the wait doesn't count against its time limit. It replaces the test lock (`.symcc/tests.lock`); the line is kept in `.symcc/merge-line.json` and survives a reload.
- A test command that runs past `test_minutes` now fails like a failing test: a new worker try starts with the output (it uses one automatic retry), and the note says the tests ran out of time after N min and to raise `test_minutes` if they are just slow. symcc no longer reruns only the tests, and no longer asks "the tests ran out of time twice" (with "Run the tests again", "Give them more time", "Stop it"); no task waits for a rerun or shows "retest" any more. A task on your board that was waiting for such a rerun goes back to to do once, with a note.
- A clash with your branch is now one normal failed try: it uses one of the `auto_retries` (shared with failing tests), and the next worker is told to merge your branch in first. It no longer has its own two tries to merge it in; when the retries are used up the task fails with "conflicts with the latest main (after N automatic retries)". The old `conflict_tries` count is removed from your board once.
- A merge turn has one time limit (`test_minutes` for each test command, plus 5 minutes), counted only from the start of its turn (waiting in the merge line doesn't count). A turn that runs past it is one normal failed try: it uses one of the `auto_retries` and a new try starts, or the task fails when they are used up. The separate "ran over twice in a row" rule is gone, and a merge waiting for your files that runs over no longer just keeps waiting. An approve that runs over still stays in review with a note.

### Fixed
- An agent symcc no longer has on record (an old try's worker or checker) is no longer treated as the lead: only the lead (the caller with no agent id; in OpenCode the lead's own session) gets the lead tools. Your own helper agents (e.g. an Explore search) can no longer call symcc's tools either.

## 0.5.4 (2026-11-19)

### Changed
- Running rows show the total work time of all tries as a short mark, "▶ 15m · Σ1h 40m · try 3", instead of "1h 40m in all", so the title keeps its room; narrow rows drop it. The task page explains Σ once.

### Fixed
- The guard no longer refuses a worker's or checker's own-folder command just because it holds a `../..` path as text: sed scripts, grep patterns, echo/printf text written to a file, and quoted here-documents written to a file with cat or tee (e.g. a probe script in `.scratch/` importing `../hooks/board`). Real reads and writes of your copy are still refused, including a redirect stuck to a word (`a.ts>../../x`) and brace expansion (`{a,../../x}`); perl, bun and node code is still checked word by word.

## 0.5.3 (2026-11-19)

### Added
- Search filter words in the board search (terminal and VS Code panels) and in the lead's board tool: `last:N`, `top:N`, `since:2d` (also `30m`, `2h`, `1w` or a date), `status:` (and `open`), `kind:`, `role:`; they mix with plain words. The board tool also takes `limit` and `sort`.
- Setting `test_minutes`: how long each test command may run before merging (1-120, default 10). "Give them more time" after two time-outs gives only that task's next rerun twice its limit; the board's setting stays.
- History entries are timed records; the task pages and the text board show when each one happened ("10:42", "Nov 18 22:49"). Existing boards and archives are converted once, with a `before-migrate` copy kept first. Marks (✓ ✗ ●) come from each entry's kind, not from its words.
- The task page history is a timeline, with a line joining the events.
- Running rows on a later try show the total work time of all tries ("▶ 15m · 1h 40m in all · try 3"); paused and waiting time isn't counted.
- `symcc merged T-5`: marks a task done whose branch was already merged by hand (checked with git).
- A to do task that was worked on before shows ● (a fresh one keeps ○).
- `scripts/test-files.sh` runs only some test files; workers are told to use it.
- symcc's repository has a `package.json` at its top (private, no packages, no scripts) that points OpenCode at `opencode/server.ts` and `opencode/tui.ts`, so `opencode plugin add github:kourgeorge/symcc` can install it once that file is on GitHub. Not seen working yet; `sh scripts/install-opencode.sh` stays the way to install. The guide now says what `opencode plugin list` really shows for the linked folder (no ID; symcc only in the folder path).

### Changed
- The step before testing is called "prep" (symcc commits the work and checks its files) and the checker agent's step "checker", on every view; before, both showed "check".
- A task that is only rerunning its tests no longer shows as "waiting for you" (VS Code list, band, task page badge, OpenCode views).
- The answer keys are told once (the dim "keys 1-5 pick a choice" line), not again in the bottom key list.
- OpenCode: `/symcc` says it shows the board as text, and the panel no longer names a g key.

### Fixed
- `/symcc-off` could let a waiting board update reach the lead's chat next to its reply.
- Flaky OpenCode tests that failed other tasks' merges.

## 0.5.2 (2026-11-19)

### Changed
- The full test commands run once per try: in symcc's run before merging. A worker's prompt now lists the test commands and says symcc runs them all before merging and sends back the output if any fail; while working it runs only the tests for the files it changed (plus a cheap type check), not the full commands at the end. The checker is told that symcc already ran these exact commands on this commit and tree (from `.symcc/passed-trees.json`), which files changed, and to run only the tests for them and its own probes, not the full commands again; it no longer has to look for the setup. If symcc's run isn't on record, or no test commands are set, the checker runs the tests as before. The checker, refactor and tester roles point to the narrow tests too, and the guide has a new section, "Tests run once per try".

## 0.5.1 (2026-11-19)

### Added
- symcc no longer runs the tests before a merge when this exact code already passed them. It remembers each tested git tree (the content of every file) with the test commands it passed, in `.symcc/passed-trees.json` (the newest 200). When the same tree comes up again with the same commands (a retry where nothing changed, a try sent back and handed back unchanged), no test command runs, and the task's history says "tests: this exact code already passed (tree abc1234); not run again". Any change to the work, to the branch it merges into, or to the test commands runs the tests as usual. A failed, timed-out or stopped run is never remembered. Deleting the file makes the next run test again.

### Changed
- When the tests before a merge only run out of time (a command still running at its 10-minute limit, not a failing test), the task no longer gets a new worker try and uses no automatic retry. It keeps its work, shows as "retest" with the running tasks, and symcc runs only the tests again, once, when no other task's tests are running. If they run out of time a second time, the task waits for you with "Run the tests again" or "Stop it" ("Stop it" pauses it with its work kept). A real test failure still starts a new try. An approval whose tests run out of time stays in review; approve it again to run them again. Known gap: the VS Code Tasks list, the band's counts and the task page's badge still call such a task "waiting for you".

## 0.5.0 (2026-11-19)

### Added
- Each worker's folder has a `.scratch/` folder for throwaway scripts and notes. A worker (or checker) may write there without a refusal or a file request; it is kept out of git by a `/.scratch/` line in git's local ignore list (never your `.gitignore`); worker folders share that list with your own project folder (it is your repository's `.git/info/exclude`), so `.scratch/` is ignored there as well, and removing that line undoes it; so it is never committed or scope checked, and symcc empties it when a try ends or the folder is used again. The worker and checker prompts say to use it (or /tmp), and to make code changes with the Edit tool.
- symcc runs outside Claude Code too, as a first test: `bun hosts/node/main.ts add | tick | board` drives the same board from a plain command line, with each worker as its own `claude -p` process in its worktree (a task's files become `claude -p` permission rules). A try's tokens and dollar cost are kept. There is no panel there: the board is the text board.
- A first OpenCode 2.x plugin (in progress) in `opencode/`: the copy OpenCode starts for the project's main folder runs symcc's board (it takes `.symcc/lead.json`, as in Claude Code), and the copies in workers' folders only guard. A worker's edit outside its task's files, a shell command that writes into your copy, and anything from an agent symcc stopped are refused through OpenCode's permission checks. Workers, scouts and checkers run as OpenCode sessions of their own: each is a child of the lead's session, moved into its task's folder before it gets its prompt, and its final answer and tokens are kept when it ends; stopping one interrupts it. The model comes from the role's `model:` line: a Claude name (`sonnet`, `opus` ...) runs on OpenCode's "Claude Agent" provider with your Claude Code login, any other model is written `provider/model`, and with none workers use `claude-agent/sonnet` and checkers and scouts `claude-agent/haiku`. The lead is the session you type in: board updates reach it as a prompt (waiting for its turn to end, or taken in mid-turn when a worker needs you or its time is up), labelled so OpenCode's own "subagent completed" messages don't count as a second report, and `/symcc-stats` with no range counts the lead session's whole total, and ranged stats (`7d`, `T-100..T-130`) count each of its answers that finished inside the range. OpenCode lists only the answers since the last compaction, so a ranged call leaves out the tokens from before it and says how many ("from before the last compaction, not dated"); if OpenCode can't list the answers, a ranged call leaves the lead out and says why. The lead's tools are normal OpenCode tools (`symcc_board`, `symcc_add`, ...), with the same list and inputs as in Claude Code; a worker is offered only `symcc_ask_owner`, and a scout or checker only `symcc_board` and `symcc_stats`, and their calls of anything else are refused. The slash commands (`/symcc`, `/symcc-drive`, `/symcc-settings`, `/symcc-stats`, `/symcc-help` ...) work too, and the lead gets its guide in its system prompt. There is no board panel yet: `/symcc` shows the board as text, and `/symcc-help` leaves out the panel's keys and lines.
- OpenCode: a first board panel and band in OpenCode's TUI. `/symcc` opens the board (the task list grouped by state with the same marks, short states and times as in Claude Code, and a task's page when you open one); a approves and x rejects a task in review, and a answers a waiting task or a question for you (sent as `/symcc-approve`, `/symcc-reject` and the new `/symcc-answer`). The band above the prompt shows the header and the tasks that need you or run. The TUI draws from `.symcc/view.json`, which the board copy writes on every change.
- OpenCode: install symcc with one command, `sh scripts/install-opencode.sh` from a clone of symcc. It links symcc's `opencode/` folder into OpenCode's plugins folder (`~/.config/opencode/plugins/symcc`, or `<project>/.opencode/plugins/symcc` with `--project <folder>`; `--remove` takes it away). Checked with OpenCode 2.3.0: `opencode plugin list` shows symcc, and it loads. The Claude Code plugin is unchanged. The README and the guide have a new "Using symcc in OpenCode" section: install, the lead, how workers run and pick their model, the panel and the strip, what differs from Claude Code, and a note that using your Claude login through OpenCode's Claude Agent provider is not settled by Anthropic (other models avoid that question).
- In the band above the prompt, a just-started worker's row no longer repeats "worker starting" next to its time.
- `/symcc-drive` makes the session you type it in drive the board. If another session drives, it hands over within 30 s: it stops its workers, steps down, and your session restarts those tasks from their kept folders and branches, without using up a try. There are never two drivers at once, and a session that doesn't answer is taken over after the usual 3 minutes.

### Fixed
- OpenCode: the board panel and the strip above the prompt now really show in OpenCode 2.3. The strip drew nothing (symcc read the theme's colors the old flat way and handed OpenCode whole groups of colors), and the command that opens the panel was in neither the command palette nor the slash list. Open the panel with `/symcc-board` or "symcc board" in the command palette (plain `/symcc` stays the text board); Esc closes it, and with no session open a message says to open one first. If the board screen can't start or draw, a message now says why instead of showing nothing.
- Node host: a `claude -p` worker or checker can no longer run git writes the old rules let through, such as `git -C <dir> commit`, `git merge` and `git init`. Every git call that starts with an option, and every writing subcommand (commit, merge, init, reset, checkout, branch, push, stash, add, config ...), is now refused; reading with git still works.
- OpenCode: the board screen no longer fails to load in a real OpenCode 2.3 with "Plugin failed ... can't find solid-js". It now takes Solid and OpenTUI from OpenCode itself (the same copies OpenCode's window uses), so the install still needs nothing but the link; when one is missing, the error names it and says OpenCode 2.3 or newer is needed. The README and the guide say how to get OpenCode 2.x (`npm install -g @opencode/cli`; Homebrew's `opencode` is the old 1.x line; check with `opencode --version`).
- A task's commit step no longer fails with real git saying ".scratch" is ignored ("Use -f if you really want to add them"). symcc stages the work with a plain `git add -A`, which the local ignore line already keeps `.scratch/` out of, and unstages anything under `.scratch/` that still got staged before it commits.
- In VS Code's side panel, the Settings page, the Roles and Kinds pages, a role's or kind's page, their edit pages and a scout's edit page no longer show buttons that overlap or run together. Roles and Kinds in Settings, each role or kind in its list, and Back are now links; each role or kind is one row with its name, where it comes from as a small badge (built-in, replaced, added, off) and its description wrapped under it; the actions on a page (Edit, See the prompt, Turn off / on, Reset to built-in, Remove) are one line of links that wraps; Remove asks first with one "Yes, remove" button; and an edit page has one Save button with a Cancel link. A question's page (from "Questions for you") puts its answers in a row of buttons that wraps, the first one highlighted, with the "Your answer" box always under them and "← Tasks" as a link. The terminal, desktop and mobile look the same as before.
- In the band above the prompt every row's title now starts in one column: waiting, review and failed rows show the board list's short status ("? waiting", "◆ review", "✗ failed") in the same fixed-width state column as the doing rows ("▶ 12m", "▶ check · try 2").
- Approve on a task's page answers at once: a toast "Approving T-448: running the tests, then merging…", and the page shows "Merging… (tests running)" in place of Approve, Reject and Merge now while the merge runs, so a second press can't happen (a key pressed anyway only says "already merging"). When it ends the page and a toast show the result ("merged" or why not). The same for Done, Keep as a note and Merge now, on the terminal, desktop, mobile and VS Code task pages. The changes view hides its approve and reject keys too while the merge runs, and the result is colored by how it really ended (merged or done is a success, even when the text says "git could not tell").
- A worker's try no longer fails with "the worker ended its turn before its work finished" because another agent (the lead or another worker) was still running a background command with the same text as one of its own finished ones. symcc now only ties a background command to a worker by its task id, never by its text alone. The guide now describes this failure.
- When you answer one of the lead's questions on the board ("Questions for you"), the lead now gets a board update at once with your answer in its own block ("The owner answered your question Q-3 (…): Yes. … Act on it."), instead of a "Meanwhile" line that waited for some other update. Your other board actions still come as "Meanwhile" lines.

### Changed
- The board in VS Code's side panel has no more blue boxes. VS Code draws every button as a filled blue box whose label never wraps, so task rows, question rows and scout rows are now plain text that wraps, with the ID (or scout name) as a link that opens it; Backlog / Done / Dropped (and the folds on a task's page) are bold links ("▸ Backlog 7"); the tabs are one line of text with the shown tab bold and the others links; and the mode switch is a small link. Buttons are kept for real actions (Approve, Retry, Save ...). The logo in VS Code is the single 𝄞 glyph, large and bold, since VS Code's font broke the multi-row clef apart. The terminal, desktop and mobile boards are unchanged.
- In VS Code's Tasks list a done task is one dense line ("✓ T-12 title", the title dim) and a dropped one too ("– T-12 title"), with no second "done" line, like the terminal list. Open tasks keep their status line. The terminal, desktop and mobile boards are unchanged.
- Role files name their extra tools in symcc's own words: `tools: web` instead of `tools: WebSearch, WebFetch`, so a role means the same in every host (in Claude Code, `web` is still WebSearch and WebFetch). Your own `.symcc/roles/*.md` files with the old names are changed once when symcc reads them. The lead's `roles` tool and the Roles page take `web`.
- The header shows just the name and version ("𝄞 symcc v0.4.1 · <folder>"), without the word "board" after them, in the board tool's text, the band above the prompt and the terminal, desktop and mobile header. With no version known it still reads "symcc board".
- The band above the prompt shows each doing task's real state and time, like the board's Tasks list: "T-440 ▶ 12m", "T-373 ▶ test", "T-435 ▶ check", "T-436 ▶ merge", with the try after it from try 2 on ("T-434 ▶ check · try 2"), in lined-up columns. The word "doing" is gone, and so are the notes the state already says ("worker on it", "checking and merging", "starting at the next turn"); every other note, such as "time is up: the worker was told to hand back", stays as the row's tail.
- When symcc is off, the line under the prompt says how to turn it on in plain words: "symcc is off · /symcc-on to turn it on", with the command in its own color.
- A scout's page no longer has a "Last report" section; a report shows when you open one of the scout's runs.

## 0.4.1 (2026-11-18)

### Added
- The board in VS Code's side panel has its own layout: a wrapped header, tabs without key labels, tasks grouped by status with whole titles and the status color on the mark only, Backlog / Done / Dropped as fold rows, and a footer with a mode switch button and a search box instead of key hints. The terminal board is unchanged.
- Tests now run one task at a time across all tasks (a `.symcc/tests.lock` file keeps the turn), so merges can take longer when several tasks finish at once. A waiting task shows "waiting for another task's tests (T-x)" and its time limit's clock is stopped meanwhile.
- Scouts keep their run history: each of a scout's last 50 runs is kept with when it ran, how it ended (found, nothing, stopped, API error, refusal or couldn't start), its findings, tokens, the tasks made from it (saved when the lead adds them, so archived tasks still count) and its full report (in `.symcc/reports/scouts/`). The scout's page, in the terminal and in VS Code's side panel, lists them under **Runs** (newest first) and opens one's whole report, and says when the last run ended on an API error or a refusal, so nothing was reported. The lead's `scouts` list with a name shows the last few runs too. A scout's last report becomes its first run once.
- The lead's questions that are not about one task ("raise the version?", "add a scout?") go on the board with its new `question` tool, so they no longer get lost in the chat. They show as "Questions for you (2)" at the top of the board list, with a button per choice plus "Answer…", and as "2 questions for you" in the band and the status line, with the "needs you" sound once per question. A board answer closes the question and reaches the lead in its next board update; a chat answer is closed by the lead.
- A task's page in VS Code's side panel is wide and readable: the full title and every section wrap to the panel instead of being cut, with clear headings (Title, Why / where it came from, What to do, Files it may change, Waits for, History, Time and cost, Report), the details and report drawn as Markdown (the report's first part, then `Show all`), one row of only the buttons that fit the status, a waiting question with its answers as buttons and a box for your own, and a `← Tasks` button back. The terminal task page is unchanged.
- The Scouts and Settings pages in VS Code's side panel are readable too. Each scout shows its name, its state with a colored mark, how often it runs, its last and next run, its summary and the start of its last report, all wrapped instead of cut; a scout's page has `Run now`, `Pause` / `Resume` and `Edit` buttons and its instructions and whole last report as Markdown. Settings shows every group as a heading with each setting on its own row: a drop-down for the settings with fixed choices (mode, notify, checker, scout_findings, tests_with_changes and the other on/off ones), saved when you pick, and a box with `Save` for numbers and the test commands. No key hints. The terminal, desktop and mobile pages are unchanged.
- Scouts (and checkers) can read the board with symcc's `board` (no arguments, `status`, `search` or `task`) and `stats` tools instead of reading `.symcc/board.json`. Every symcc tool that changes something is refused for them with "scouts can only read the board".
- The board's header in VS Code's side panel looks like a real side panel: the symcc logo (with its sway and little moves) beside the name, version and folder, the board mode as a colored pill with its meaning, the branch and driver on one line and the tests and limits on another, the counts as small badges, and tabs drawn as a segmented row of boxes with the shown one marked by a bold accent border and its count in a badge ("Tasks 20"). The terminal, desktop and mobile boards are unchanged.
- A task's page in VS Code's side panel reads like a card: the ID and title large and bold, a status badge in its color with the kind, role, try and time as small tags, the question, why it failed or the files it waits for boxed at the top in their color with their buttons (`Retry`, `Merge now`, the answers) right there, the history as a timeline (newest first, merges in green, failures in red), and Files it may change, Waits for and Time and cost as folds, closed by default. The terminal, desktop and mobile pages are unchanged.
- The lists in VS Code's side panel are easier to scan. Section headings show their colored mark and a count badge, with space between them; Backlog, Done and Dropped stay folded until clicked. Each task is one button: the ID dim, the title (up to two lines, then "(more)"), and a dim line with the status in color and how long it has run or waited, the kind, the try and the question or why it failed; a task that needs you starts with "●". The lead's questions look the same in the warning color. Each scout is one button with its state as a colored badge and the start of its last report dim. An empty board has one main button, "Tell the lead what to do next", and an empty Scouts list makes "+ New scout" the main button. The terminal, desktop and mobile boards are unchanged.

### Fixed
- Workers and scouts can no longer change git history: their git writes (commit, push, merge, branch, reset, stash and the like) are refused in Bash, also when hidden with brace expansion such as `git {stash,}`. Plain text that only mentions "git" (`grep "git"`) and read-only git (`remote -v`, `config --get`, `reflog`) still work.
- The folder guard now matches paths through symlinks, so `/tmp` and `/private/tmp` on macOS count as the same place.
- The board's drawing tests no longer depend on the clock.
- Workers, checkers and scouts are told not to end their turn while a background command is still running.
- The edit guard now also covers `MultiEdit`, so a worker's MultiEdit outside its allowed files is refused like Edit and Write.
- The kept test output caps its list of short "(fail)" lines, and the heading for the end of the test output is fixed.
- A plugin reload no longer loses queued starts or uses up tries: tasks keep their place in line.
- Sessions that don't drive the board now reload it when `board.json` changes.
- A `board.json` that cannot be read is never overwritten, and a broken one is reported once. While it is broken, every Edit or Write of a worker is refused, even inside its own files, since symcc can't check it.
- When symcc's own guard fails (it throws or runs out of time), calls from symcc's own agents (workers, checkers, scouts) are refused with "symcc couldn't check this call", and the lead's calls go on as if symcc weren't there; the lead's call of a symcc tool gets an error answer. Each failure is logged once.
- symcc's other hooks no longer fail open: when the agent listing hook fails, symcc's worker and scout types stay hidden from the lead's own chat (so the lead's model can't start a "worker" by itself), and when the agent start hook fails, the start of a symcc agent type is refused. The prompt, command, plan mode and board panel hooks pass the event on as if symcc weren't there. Each failure is logged once.

## 0.4.0 (2026-11-18)

### Breaking changes
- The Prompts page, the lead's `prompts` tool and the `.symcc/prompts/*.md` overrides are gone. Roles shape workers now.
- The `target_branch` setting is gone. A task merges into the branch it was made on.
- Workers ask through the `ask_owner` tool. symcc no longer reads `QUESTION:`, `OPTIONS:` or `NEED FILES:` lines.
- The old `voice` setting and the scout `every` key are no longer read. Use `notify` and `every_minutes`.
- Old `board.json` files are converted once.

### Added
- A failed task says clearly why: its page starts with a "Why it failed" block (the reason in one plain sentence, what the worker's report asks for, and what to do next), and its board row and the lead's board show the same sentence instead of the bare note.
- The Settings view groups the settings under headings: Work, Checks before merging, Workers (Roles, Kinds), Scouts, and Board and alerts. ↑↓ still go through every row. The lead's settings listing uses the same groups.
- The Settings view's groups open and close: all start closed, each heading showing its values in short (`▸ Work · auto · 3 at once · 45 min · 2 retries`); Enter on a heading opens or closes it, ↑↓ skip the rows of closed groups, and open groups stay open until the session ends.
- A doing task on its 2nd or later try says so: `try 2` in the board list (warning colour from try 3), `T-5 doing (try 2)` above the prompt and in the status line, and `try 2/3` in the lead's board while auto retries run. A first try shows nothing.
- The board banner's logo dances now and then: it sways when idle, turns into a check mark, robot or note when a task merges, a worker starts or a scout finds something, and sings when the board is all done.
- `tests_with_changes` setting (off / ask / review, default ask): a change task whose commit edits code but no test file is flagged before merging. With ask it merges and the lead is told "T-3 changed code but no test"; with review it waits for your review. Docs-only changes are never flagged. The lead now writes how each change will be tested ("Done when: tests show …").
- Investigation tasks: a task kind for questions ("is it possible…", "should we…", "how does X work?"). The worker hands back an answer; nothing is committed, tested or merged, and it always waits for you to read it, even in `auto`. Then Done, Keep as a note (a docs task saves it as `docs/research/<topic>.md`) or Ask more. Researcher tasks are investigations by default. The board shows `◆ answer` and `[investigation]`; `/symcc-stats` counts investigations on their own with the outcome "answered", and leaves them out of the first-try and merge numbers.
- Plan mode: while Claude Code is in plan mode, nothing starts and new tasks go to the backlog.
- Search the board: press `f` and type to filter tasks.
- `notify` setting: off, sound or voice. It works on Windows too, and it will not turn on something this machine cannot play.
- Waiting tasks are answered with buttons: Allow / Don't allow for file requests, and the options for questions.
- Review: you can edit a task's files by hand, then approve (tests re-run and the diff shows your edits).
- The lead has a `scouts` tool: list, add, edit, remove and run a scout now.
- The lead's board tool can filter by status or words, hides done tasks by default and shows a task's latest report.
- The lead can add a note to a task's details without rewriting them (`add_details`).
- A small symbol on the "from:" line (and the task page's "From" row) shows who a task came from.
- Each try's full worker report is saved and shown on the task page; each try records how it ended.
- Board health check: it spots stuck, starving or too-serial tasks and asks the lead to sort them out.
- Stats keep input, output, cache write and cache read tokens apart, and count the lead's and scouts' tokens too.
- Roles can grant extra tools; the researcher gets web search and fetch.
- A narrated 1080p YouTube explainer video (script and build steps are in `docs/video`).
- An eval harness that compares plain Claude Code with symcc on scripted sessions, and research notes on how to show lower cost and better quality.
- /symcc-stats gives a short summary with bar charts; `/symcc-stats full` shows all the numbers.
- Task kinds: change, bug, feature, refactor, docs and investigation, plus your own kinds as files in `.symcc/kinds/`. The lead has a `kinds` tool, and Settings has a Kinds page.
- `checker` setting (off by default): a fresh checker tries to break each change before it merges.
- A worker's secret-looking files (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa`, ...) are left out of its commit and merge, and kept in `.symcc/left-out/<task>/` after a merge. Deleting such a file merges normally. A task that changed only such files waits for you with a question: try again without them, or drop it.
- The lead has a `roles` tool (list, show, add, edit, reset, turn off or on), and Settings has a Roles page.
- The default change prompt asks the worker to add or update a test for its change (unless it only touches docs) and to say which test covers it.
- Press `y` on a task to copy its content to the clipboard.
- A scout's edit page has the same sections as its view page, including "Runs every" and "Summary" boxes.
- New projects start with the example scouts, all paused.
- New example scouts that work in most projects: recent-changes, gaps, docs-check and simplify. The test-gaps example now names concrete test cases to add.
- A merge has a time limit: 10 minutes per test command, plus 5. Time spent waiting in line does not count. When it runs over, symcc gives up that step and does not restart it forever.
- A task stuck in "checking and merging" is noticed and sent back to todo; if it gets stuck a second time in a row, it fails.
- git's real error is shown when symcc's own commit, git add, bring-up-to-date merge or moving main fails.

### Changed
- The worker prompts are built-in only: the Prompts page, the lead's `prompts` tool and `.symcc/prompts/*.md` overrides are gone. Roles are the one place to shape a worker: a role fills the `{{role}}` slot of the fixed prompt, its checklist may use placeholders like `{{files}}` and `{{test_command}}`, and a role's page lists them and shows the prompt it goes in (view only).
- Workers ask you through a small `ask_owner` tool (a question and 2 to 6 choices), and an edit outside a task's files is refused and becomes a file request. symcc no longer reads `QUESTION:`, `OPTIONS:` or `NEED FILES:` lines out of a worker's hand-back, so a report that happens to contain them is merged normally.
- Pausing a scout now only stops its timer: "run now" (`r` on its page, `/symcc-scout <name>`, or the lead's `scouts run`) still runs a paused scout once, and it stays paused. You can try an example scout without resuming it.
- The `target_branch` setting is gone. Each task now merges into the branch you were on when you asked for it.
- No Esc needed in the panel: every text box and pick list has another way out, and Esc hints are removed from the footers.
- Panel look: each page has its own footer, tabs are bold and blue when selected, "workers · scouts" sits above the prompt, and the banner text is dimmer and readable in dark mode.
- Two workers finishing at once now take turns merging.
- Fewer plugin messages to the lead: none for your own actions, and no duplicate reports.
- A worker's question goes straight to you (the task waits) and is said out loud.
- Uncommitted or untracked files on your branch only block a merge when the task changes those same files. A finished task blocked that way waits, with no new worker, and merges on its own once you commit or stash them.
- A task waiting for your files shows them on the board ("commit or stash them, it merges on its own") with a Merge now (r) button instead of an answer box, plays no "needs you" sound, and the hour-long reminder says to commit or stash them.
- The video voice is as loud as a normal YouTube video, and the narration shows approving on the board.
- README is shorter and clearer, and shows the demo first.
- Small tests and tidy-ups (merge, scouts, session start and end, turn complete) and one shared scout-name check.
- Spoken notices start with the project's name, for example "symcc: T-5 done".
- A worker's question is always asked again by the lead in the chat, with the options as choices.
- A task waiting on your files keeps waiting (even if its merge runs over) and tells you the right fix for each kind of file: commit or stash, remove an untracked file, or deal with an ignored one.

### Fixed
- Template files such as `.env.example`, `.env.sample`, `.env.template`, `.env.dist`, `.env.defaults` and `id_rsa.example` no longer count as secrets: tasks can change them, your own edits to them in review are kept, and the first-time git setup commits them (also longer names like `.env.local.example`; the ending must be lower case). Real `.env`, `.env.local`, `*.pem`, `*.key` and `id_rsa` files are still left out. If your own `.gitignore` already ignores a template (such as `.env.sample`), setup leaves it ignored.
- A lead's question no longer stays open in the chat after you answered it on the board: the lead now asks board questions (reviews, answers, worker questions, more time, file requests) as plain text with numbered options, not with a pop-up dialog that symcc cannot close.
- The checker no longer skips changes that only look like docs: agent instructions (`roles/`, `kinds/`, `.claude/`, `.symcc/`, `skills/`, `CLAUDE.md`, `AGENTS.md`, `SKILL.md`), `.mdx` files and config, build or CI files (even under `docs/`) are now checked. Only README / CHANGELOG / LICENSE, other `.md` files and media skip it.
- The `checker` role can't be turned on or off any more (its page has no Turn on button and points to the `checker` setting instead), and it is never offered as a task role.
- A worker whose run ended on an API error or a refusal now fails its task with the reason, instead of being checked and merged as if it had finished.
- Merge: the owner's branch is no longer left half-updated by a clashing untracked file, and git-ignored files are not silently overwritten.
- Safe writes use a unique temp file, so two saves at once cannot break each other.
- Finishing a task no longer overwrites one that was dropped, paused or changed meanwhile.
- Scouts: failed starts and stopped runs are handled, "run now" says why it did not start, scout files from the lead show up at once, the next run counts from the last run, and a report starting with "NOTHING" counts as nothing found.
- The scope check reads file names safely, and "." in a task's files means the whole project.
- Turning symcc off also stops tasks in their tests and merge.
- Approve, drop, reject and retry no longer collide while a task is being merged.
- The health check no longer calls a task "pushed back" the moment it becomes ready.
- A plugin reload no longer puts a task back to todo while its worker is still finishing or merging.
- The lead's scout names are checked everywhere, so `../` cannot reach files outside `.symcc/scouts`.
- The lead's settings tool reads every setting back.
- Approve blocked by your files now tells you to approve again, not "retry".
- Session start no longer waits too long for old workers or fails on a broken board.
- The 2-minute check no longer fails a worker whose report is still on its way.
- Docs and the "Board opened" message no longer mention `target_branch` or Esc.

### Earlier in this release
- Old done and dropped tasks are archived: after `archive_days` days (new setting, 14 by default, 0 = never) they move from `board.json` to `.symcc/archive.json`, so the board file stays small. The archive is written safely first and a broken one is never overwritten. Tasks waiting on an archived done task still start; `/symcc-task T-n` still finds an archived task; the Done row and the totals still count them ("▸ Done  12 (+96 archived)").
- `/symcc-stats`: time and token stats from the data the board already keeps: totals, averages and medians per task and per try, the whole team (lead, workers and scouts), outcomes, roles, origins and the last days with activity; for every task, the last few days (`7d`) or an id range (`T-100..T-130`).
- Removed backward-compatibility code; boards are migrated once. When a session starts, an older `board.json` is saved once in the current shape (a copy of the file as it was is kept beside it): tasks without an origin get "made before origins were kept" by the lead, the old roles `tests`, `backend` and `frontend` become `tester`, `general` and `general`, and tries left with no end time get one (where the next try started, or the task's last change). The board banner's total time now matches `/symcc-stats` (it counted those open tries up to now). The old `voice` setting and the `every` key in scout files are no longer read (use `notify` and `every_minutes`), and the note about an old data folder after a rename is gone.
- New built-in worker role `researcher`: it looks into a question and writes a short note (usually `docs/research/<topic>.md`) instead of changing code. The lead uses it for "find out whether / how ..." tasks.

## 0.3.0 — 2026-11-13

### Traceability
- Every task records who made it, why, and the owner's own words.
- `symcc add` needs a why.
- The board shows a "from:" line for each task.
- Every commit of a task is saved, and labelled with the task, its origin and its why.
- A broken task origin in `board.json` no longer breaks the board.

### Board panel
- The board list is one list: active work first, with Done, Dropped and Backlog folded. A status strip and richer task rows show more at a glance.
- The task page has clearer details and better colors.
- Key options are never hidden on a narrow panel.

### Scouts
- Stronger built-in rules, so scouts report real, checked issues.
- Each scout's last run time and last report are kept across restarts.
- A scout can be paused and resumed. The scouts list shows a state icon for each.
- `every_minutes: 0` means the scout runs only on demand.
- New example scout: secrets that could end up in git.

### Control
- `/symcc-off` and `/symcc-on` turn symcc off and on. Claude goes back to normal while it is off.
- A worker is stopped when another task's change to symcc itself is merged.
- Plugin messages to the lead are clearer: "Board update", with an instruction that is not in the owner's voice.

### Workers and roles
- The built-in roles are now general, docs, refactor, security and tester (backend and frontend are gone; tests is now tester). Old tasks keep their stored role; when started, tests runs as tester and backend/frontend as general, with a history line.

### Code
- The code is split into modules (`hooks/core/`, `hooks/plugin/`, `hooks/plugin/ui/`). No behaviour change.

### Docs
- Wording: you are the owner (you direct), Claude is the lead.
- Guide: a code map and a note on finished workers in Claude Code's agent list.
- README and guide: new text on traceability and observability.
- README: a presentation video, with a GIF preview.
- Slide deck in `docs/slides/symcc.pptx`.
- README: an "Agent Organization" vision line under the tagline.

## 0.2.0

### Board and tasks
- The board panel opens when the session starts and survives `/clear`.
- Clearer board title, a small banner, and a project folder name in the title.
- Today's tasks show in full; older ones fold by day.
- Tasks / Scouts tabs in the board header.
- New "backlog" status for ideas that never start a worker, shown folded at the top of the list.
- Time and cost for each task.
- Each running task records its session.
- The status line is shorter and shows counts, running and failed task IDs, and the mode.
- A spoken message when a task is done.

### Workers and roles
- Worker roles: role files the lead picks per task, shown on the board.
- Never two workers on one task.
- Workers are named after their task ID, such as "symcc T-33".
- A worker can ask for more files instead of failing on scope.
- A worker fixes merge conflicts instead of failing.
- Failed tests are retried with the test output.
- Workers register first at start, and wait if not ready.
- The lead sets task order and chains tasks that change the same files.

### Review and merging
- One mode setting: off, review or auto.
- Approve or reject finished work, in the board panel or with slash commands.
- Follows the owner's branch instead of always using main.
- Only one session drives the board (leader lock).

### Scouts
- Scouts view in the board panel, and scouts can be edited there.
- Scouts do what their file says, with internet and shell access.

### Settings and commands
- `/symcc-settings` shows and changes all settings inside Claude Code.
- All slash commands start with `symcc`.
- A short command to switch the approval mode.

### Cleanup
- A task's branch and worktree are deleted after it is merged, and old ones are cleaned up.
- Leftover `.tmp` files in `.symcc` are removed.
- Repeated code was tidied in several rounds.
- The plugin name lives in one place.
- Task IDs can be given as a bare number ("3" means T-3).

### Docs
- README rewritten: what symcc lets you do, features table, install steps, a worked example and an animated picture of the team.
- New logo, drawn as a shape.
- A "Working on symcc" section for developers.

### Also
- Work in a folder without git: symcc offers to set up a repo.

## 0.1.0

First version.
