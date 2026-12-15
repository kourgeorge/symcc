# Plan: standalone symcc with its own long-running lead (from the extension's lead runtime), step by step, without changing today's behaviour

Kept from task T-1660.

## Question

Can symcc run on its own, with its own lead that keeps running, built from the lead runtime the editor extension already has? What is missing, what is the order of steps, and how can each step leave today's behaviour unchanged?

## Answer

### Short answer

Mostly yes, we are close. The extension's runtime (`editor/serve.mjs`, built from `hosts/vscode/main.ts`) already runs the engine and its own lead with no editor at all. It was tried without spending any model quota (details below). Its lead wakes on board news, calls tools, and answers. What's missing is around it:
- an entry made for running without an editor (today it still tells the engine "there is a board panel");
- `claude -p` workers alongside it;
- one safe way in from the phone;
- a check of who is allowed to command it;
- a launchd service.

All of it can be built as new files beside the old ones, plus two optional settings whose default is today's value. No existing host changes.

Recommendation: build one new daemon entry, `hosts/vscode/daemon.ts`, on top of the existing `openCursorSession`. Move nothing at first. Make the first way in the terminal chat over SSH (no new network code). The first new way in should be a Telegram bridge that only accepts your own user id. MCP comes later.

```
   phone (SSH app, later Telegram)        other agent clients (later: MCP)
            |                                         |
            v                                         v
   +--------------------------------------------------------------+
   | symcc daemon (one per project)  hosts/vscode/daemon.ts (new) |
   |   lines in/out  ->  openCursorSession (hosts/vscode/session) |
   |   lead: leadChat (lead.ts), wakeLead 'now' on board news     |
   |   engine: engine/app + engine/core, unchanged                  |
   +--------------------------------------------------------------+
            |  Host['agents']  (the one runner interface, exists)
            +--> Cursor SDK agents / Copilot agents   (agents.ts, copilot.ts)
            +--> claude -p processes                  (engine/process/, later step)
            v
   .symcc/board.json, worktrees, merges (git)
```

### 1. Where we are today

| Part | State | What exists, and where |
|---|---|---|
| Engine running headless | **Built** | `bun hosts/node/main.ts serve` (`serveBoard`, `hosts/node/main.ts`). Separately, `editor/serve.mjs` runs the engine with stdin as a pipe. The committed serve.mjs (v0.7.10) ran with no editor and offline. It printed the ready line, answered `symcc-init`, `add` and `board` tool calls, and published status lines. |
| A long-running lead owned by symcc | **Half built** | `leadChat` (`hosts/vscode/lead.ts`) inside `openCursorSession` (`hosts/vscode/session.ts`) runs fine without an editor. A probe proved it (below), and so does the existing test "one task end to end on Cursor" in `hosts/vscode/tests/cursor-host.spec.ts` (1 pass). But it is only used as the extension's backend and in `main.ts`'s terminal chat (T-1642). **The gap:** the host still says `panel: true` (`CURSOR_FEATURES`, session.ts), so in a terminal `/symcc` answers "Board opened: ↑↓ to move…" and nothing opens (confirmed by probe). The Node host has no conversational lead: `lead.send` just prints `[lead] …` (`hosts/node/host.ts`), and `NODE_FEATURES` is `wakeLead: 'next-turn'`. |
| Wakes on board news | **Built** in serve.mjs, **missing** in Node serve | `tellLead` (`engine/app/tell.ts`) groups news over 1.5 s and sends it with `host.lead.send` when `wakeLead === 'now'`. A failed send is retried after 2 min (`LEAD_RETRY_MS`). In Node `serve` the news piles up in memory (the T-1642 note says so too). |
| Runners | **claude -p, Cursor, Copilot built; Codex missing** | `engine/process/claude-runner.ts` + `processAgents` (Node host, OpenCode, and containers via `engine/app/container-agents.ts`, used from the Cursor host in T-1521). `sdkAgents` (`hosts/vscode/agents.ts`) runs Cursor SDK and Copilot workers (`copilot.ts`, `sdk-router.ts`). Codex appears only in a comment (`engine/process/agents.ts`). serve.mjs offers only `cursor` or `copilot` for `--worker-agents` (`AGENT_CHOICES`, main.ts). |
| Remote access | **Only through other programs** | Phone access through other programs is documented in [clients.md](../../website/guide/clients.md) "From your phone": Claude Code Remote Control, Channels, OpenCode pair, Copilot `--remote`, SSH+tmux. Chat mode in the engine (`S.chat`, short views, numbered questions, `engine/core/dam.ts`) works for Claude Code channels and DAM. symcc's own: no chat bridge, no MCP server (none in `hosts/` or `engine/process/`), no HTTP. |
| Who may command it (auth) | **Missing in symcc** | It relies on whatever carries the messages: SSH keys, the Telegram plugin's allowlist, the Remote Control login ([clients.md](../../website/guide/clients.md) "Who may command the session"). `ownerTyped` / `origin_by` record who said something; nothing checks it. |
| Running as a service (launchd/systemd) | **Missing** | No plist or unit anywhere. It is only mentioned as a fallback in [the headless Codex lead note](design-a-headless-codex-lead-for-symcc-mcp-server-background.md) (T-1642, section 2). |

### 2. The target shape (kept small)

- **One daemon per project** (engine + lead) in one process. It has to be one per project because the engine's state `S` is a single module-level object (`export const S = startS()` in `engine/app/state.ts`).
- **One runner interface.** It already exists as `Host['agents']` (`engine/host.ts`). `sdkAgents` and `processAgents` both implement it, so nothing new is needed. The daemon just needs to be able to pick `processAgents(claudeRunner)` as well as `sdkAgents`.
- **One way in first:**
  - **Recommended: the terminal chat over SSH (in tmux).** It needs no new network code. "Only the owner" is already solved by SSH keys. It lets you test the daemon itself (lead, wakes, workers) before any remote code exists.
  - **Then a Telegram bridge**, as the first new way in. It polls Telegram for messages (`getUpdates`), so it needs no open port. Each message carries the sender's numeric user id, so one id can be allowed ([Telegram Bot API](https://core.telegram.org/bots/api)). The engine already has a chat mode that shapes text for a phone.
  - **Why not MCP first:** over stdio, the client starts the server, so it can't attach to a daemon that is already running. Over HTTP, the spec says implementations "SHOULD conform" to an OAuth 2.1 sign-in flow, with HTTPS for the sign-in server ([MCP authorization spec, 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)). That is a lot of safety work for a first step. MCP is better for agent clients on the same machine, later.

### 3. Can the extension's lead runtime run without the editor today?

**Yes. Tried twice, with no model quota spent:**

1. **The built `editor/serve.mjs`**, stdin a pipe, offline. The Cursor SDK download was pointed at a dead address so it failed at once. It printed the ready line and answered `{"op":"command","name":"symcc-init"}` ("symcc is on in this project, in mode auto merge") and `{"op":"tool","name":"board"}`. A `message` answered "sent". The lead's turn then failed quietly because there was no SDK, and the error went only to the webview stream.
2. **`openCursorSession` with the tests' fake SDK** (`hosts/vscode/tests/fake-sdk.ts`), from a bun probe. Your message started a lead turn. The fake lead called `board` and `add` ("added T-1 Probe errand"). Then the engine's own board update woke the lead again by itself (`message(symcc): [symcc] Board update: …`, then `answer: Noted the news.`). Features reported: `{"panel":true,"band":false,"wakeLead":"now",…}`.
3. The existing test `bun test ./tests/cursor-host.spec.ts -t "one task end to end on Cursor"` passed. It covers a full task: SDK worker, merge, lead told.

`main.ts`'s real terminal (TTY) mode was not driven: macOS `script` needs a real terminal, and `main.ts` has no way to plug in a fake SDK, so a real lead turn there would spend quota.

**What breaks or is missing without the editor:**
- **Panel words:** `/symcc` says "Board opened" with nothing to show, because features say there is a panel. The lead guide (32,652 characters, measured) also assumes a panel in one place. `/symcc status` and `/symcc tasks` do print text.
- **Webview-only parts** (`hosts/vscode/board.ts`): the "T-5 needs you" notice (`notifyNew` sends an `editor` notify action); confirms (remove a worktree, start anyway, delete a note); open-file; the status bar. In terminal mode `main.ts` shows only toasts, status lines and lead events. There is no "needs you" alert.
- **Keys:** in a terminal, `--models stdin` is ignored, so your own providers (BYOK, "bring your own key") are not available. The Cursor key comes from the SDK's own sign-in (`CURSOR_API_KEY` or `~/.cursor/sdk/auth.json`, per the T-1642 note, not re-checked). Copilot uses `copilot login`. Under launchd, `CURSOR_API_KEY` from your shell profile would not be there.
- **The guard and the sandbox:** both live in the session, not the editor (`cursorGuard`/`copilotGuard` in `guard.ts`, `workerSandboxes` in `sandboxes.ts`), so they hold unchanged headless. The sandbox only wraps Cursor workers' shell commands, and only where `noSandboxHere()` says the machine can make one.
- **Two drivers:** the daemon claims `.symcc/lead.json` like any session (`claimLead`, `engine/app/lead.ts`). While it drives, a VS Code or Claude Code window on the same project doesn't drive. That only happens once you choose to start the daemon.

**What must move out of `hosts/vscode/`: nothing at first.** A new `hosts/vscode/daemon.ts` can import `session.ts` directly:
- it is already type-checked (the `"./*.ts"` include in `hosts/vscode/tsconfig.json`);
- its tests already run under `sh scripts/test-node-host.sh` (which runs `bun test ./hosts/node/ ./hosts/vscode/`);
- `scripts/build-editor.sh` bundles only `main.ts`, so a new file doesn't change `editor/serve.mjs` at all.

If a second host needs the SDK parts later, moving them to a shared folder (e.g. `hosts/sdk/`) is a pure rename. The files involved are `session.ts`, `lead.ts`, `agents.ts`, `sdk.ts`, `copilot.ts`, `sdk-router.ts`, `guard.ts`, `sandbox*.ts`, `scope.ts`, `retry.ts`, `steps.ts`, `skills.ts`, `models-config.ts`, `providers.ts`, `worktrees.ts`, plus `view.ts`/`settings.ts`/`protocol.ts`, which are data types the session uses. `board.ts`, `contract.ts` and `extension/` stay. The move would be proven by the unchanged `hosts/vscode/tests`, `tests/editor-contract.sh` (contract.ts untouched, so `contract.sha256` stays valid), `tests/editor-bundle.sh` (serve still starts with the same ready line and answers the webview) and `sh scripts/typecheck-extension.sh`. One catch: esbuild writes file paths as comments into serve.mjs, so the committed `editor/` would need a rebuild. `build-editor.sh --check` only prints a note, and committed bundles are rebuilt at release anyway.

### 4. The step plan (7 tasks, in order)

**Step 1. Docs: "Run the lead without an editor (today)"**
- **Changes:** a short section in [clients.md](../../website/guide/clients.md) "From your phone" (next to option 6, SSH and tmux). Start `node <installed symcc>/editor/serve.mjs --root <project> [--agents copilot]` inside tmux, sign in to Cursor or Copilot, and attach from the phone over SSH. List the gaps: `/symcc` says "Board opened", no "needs you" alert, no BYOK.
- **Files:** `docs/clients.md`.
- **Tested by:** the docs checks in `tests/`.
- **Safe because:** docs only. You can try it by hand today (it uses real quota).

**Step 2. Optional `features` setting for `openCursorSession`**
- **Changes:** a `features?: HostFeatures` option, default `CURSOR_FEATURES`.
- **Files:** `hosts/vscode/session.ts`, `hosts/vscode/tests/cursor-host.spec.ts`.
- **Tested by:** one new test checks that with `panel: false`, `/symcc` prints the text board and no open is asked for. All existing hosts/vscode tests pass unchanged.
- **Safe because:** `main.ts` doesn't pass the option, so it keeps today's value. contract.ts is untouched.

**Step 3. The daemon entry, `hosts/vscode/daemon.ts` (new)**
- **Changes:** it exports `runDaemon({ sdk, input, output, root, … })` and has a thin main that only runs when the file is started directly. It opens `openCursorSession` with headless features (`panel: false, wakeLead: 'now'`). It reads plain text lines (TTY or not): a line goes to `s.message`, `/<command>` runs a command, `/quit` stops. It prints lead answers, errors and toasts, and a "T-n needs you: title" line when the published view gains a need (the same rule as `board.ts` `notifyNew`, rewritten in the new file, not moved). Options: `--root`, `--agents`, `--worker-agents`, `--lead-model`, `--worker-model`, `--sandbox`. If another session drives, it says so (like Node `serve`).
- **Files:** `hosts/vscode/daemon.ts` (new), `hosts/vscode/tests/daemon.spec.ts` (new), `docs/architecture.md` (code map line and the Engine and clients table), `docs/clients.md`.
- **Tested by:** `daemon.spec.ts` drives `runDaemon` with the fake SDK and in-memory streams: your line reaches the lead; board news wakes it; a "needs you" line appears; `/quit` closes the session. Plus `sh scripts/test-node-host.sh` and `sh scripts/typecheck.sh`.
- **Safe because:** new files only, not in the editor build. Try it by hand: `bun <symcc>/hosts/vscode/daemon.ts --root <project>` in tmux, then from the phone over SSH, `tmux attach` and type to the lead.

**Step 4. `claude -p` workers for the daemon**
- **Changes:** an optional `agents?: HostAgents` option on `openCursorSession` (default: today's `sdkAgents`). The daemon gets `--workers claude`, which uses `processAgents(claudeRunner)` as `hosts/node/session.ts` does.
- **Files:** `hosts/vscode/session.ts`, `hosts/vscode/daemon.ts`, `hosts/vscode/tests/daemon.spec.ts` (using `hosts/node/tests/fake-claude.sh`). The callers to check are `main.ts` and the tests.
- **Tested by:** one task end to end with a fake-SDK lead and a fake `claude -p` worker that merges. The existing tests pass unchanged.
- **Safe because:** the default is unchanged, and `main.ts` doesn't pass the option.

**Step 5. A sample launchd file (and a systemd note)**
- **Changes:** a script that **prints** a LaunchAgent plist for one project; it doesn't install it. The plist covers `KeepAlive`, log files in `~/Library/Logs/symcc/`, and the environment it needs (PATH, and where the key comes from). The docs show how to load and unload it with `launchctl`, plus the same as a systemd user unit.
- **Files:** `scripts/daemon-service.sh` (new), `tests/daemon-service-script.sh` (new), `docs/clients.md`.
- **Tested by:** the shell check runs the script into a temporary folder and checks the plist holds the root and the entry, and that `plutil -lint` accepts it.
- **Safe because:** new files; nothing is installed by symcc. Try it by hand: load the plist, close the terminal, check the board keeps moving.

**Step 6. Telegram bridge (opt-in)**
- **Changes:** `hosts/vscode/telegram.ts` (new). It polls `getUpdates`. The bot token and the one allowed numeric user id come from a file you create (mode 600). Messages from anyone else are dropped and logged. Your text goes to the same daemon input; the lead's answers, "needs you" lines and errors go back to that chat, using the short views the engine already makes. Turned on with `--telegram <config file>`; off by default.
- **One engine detail:** chat mode's last line (`chatPostLine`, `engine/core/dam.ts`) tells the lead to "post with the chat server's reply tool". That would be wrong here, because the bridge relays answers itself. The smallest fix is a new chat value (e.g. `relay`) whose post line is empty. Existing values are unchanged.
- **Files:** `hosts/vscode/telegram.ts`, `hosts/vscode/daemon.ts`, `hosts/vscode/tests/telegram.spec.ts`, `engine/core/dam.ts`, `tests/` (the chat-mode test), `docs/clients.md`.
- **Tested by:** a fake Telegram API (a local function in place of fetch): your id gets through, another id is ignored, the lead's answer is sent back, the token never appears in logs. Plus `claude plugin test` for the dam.ts change.
- **Safe because:** new files; the engine change adds a new value only, and existing chat-mode tests prove the old ones are the same.

**Step 7 (later). MCP server for agent clients**
- **Changes:** a stdio MCP server whose `tools/list` is `TOOLS()` and whose `tools/call` is `toolCall`. This is the T-1642 note's T1, reused. Later it could be reached through a local socket of the daemon.
- **Files:** a new file under `hosts/node/` or `hosts/vscode/`, its tests, docs.
- **Safe because:** new files only.

Steps you can try by hand: 1, 3, 4, 5, 6.

### 5. Safety and control

- **Only you command it.**
  - Over SSH: key-only login. SSH is the gate.
  - Over Telegram: the bridge talks only outward (it polls; nothing listens for incoming connections). One numeric user id is allowed, the token lives in a mode-600 file, everyone else is dropped. Telegram keeps unread updates for up to 24 hours, so a short stop loses nothing ([Bot API](https://core.telegram.org/bots/api)).
  - No HTTP port until an MCP or HTTP step, and then with OAuth per the MCP spec.
  - A message is a message to the lead, like one typed in the editor. Slash commands such as `/symcc-task T-5 approve` run as you, so the allowlist is the real gate.
  - To stop it: `/quit`, or `launchctl unload`.
- **The git guard and file limits:**
  - **SDK workers (Cursor, Copilot):** unchanged from today, because they live in the session. Cursor's SDK asks `cursorGuard` before each shell command and file write; Copilot's agents go through `copilotGuard` → `preToolUse`. Both end in the engine's `toolCheck`, the same checks as the Claude Code hooks. The lead's own calls also pass the guard (`guard` option of `leadChat` in session.ts). On top of that: the undo turn (`handBackNote`), the optional sandbox, and the scope check at merge.
  - **`claude -p` workers:** the same as the Node host today. `claudePermissions` gives `Edit(...)`/`Write(...)` rules for the task's files, and `gitDeniedRules` blocks git writes. Git hidden inside `sh -c` is not caught, so the scope check at merge time is the backstop ([architecture.md](../architecture.md) "Running symcc without Claude Code"). Neither kind of worker can ask a question while it runs.
- **What it costs to leave a lead running:**
  - An idle lead costs no tokens. `leadChat` only runs a turn when a message arrives.
  - But every board update starts a paid turn, even a "quiet" one (only finished tasks or starts). `buildUpdate` still sends it and asks for one short line (`engine/app/tell.ts`).
  - Updates are grouped over 1.5 s. Guess: on a busy day that is dozens to a few hundred lead turns. The stats show about 111 tries a day (2,672 in 24 days, [symcc-stats.json](../../website/data/symcc-stats.json)), and there are no per-role token numbers.
  - The conversation also grows over days. The guide alone is about 32.6k characters, sent once per conversation. `summarize` exists but only runs when asked, so a long-running lead needs a rule for that (see open choices).
  - A Mac that sleeps stops the daemon's work until it wakes (a general fact about macOS, not tested here).

### 6. Open choices

1. **Where the daemon lives:** in `hosts/vscode/daemon.ts` (recommended; no move, reuses everything) or in a new folder with the SDK files moved out first (a bigger, rename-only refactor). Recommend: no move until a second host needs it.
2. **First way in:** SSH terminal (recommended, no new code), then Telegram (recommended second), then MCP. Slack instead of Telegram is possible, but it needs a Slack app and a socket connection; Telegram is simpler.
3. **Workers in the daemon:** keep the SDK workers by default (recommended; same as the extension today), with `--workers claude` as an option.
4. **Long conversations:** summarize on its own when the chat is large, or start a new conversation each day, or leave it to you. Recommend: start with "leave it to you" plus a `/summarize` command in the daemon, and decide after a week of real use.
5. **Quiet updates:** keep waking the lead for every finished task (today's rule, recommended to keep the "no change in behaviour" promise), or later let a daemon skip turns for quiet-only updates to save quota. The second is an engine change for later.
6. **Keys under launchd:** the Cursor SDK's own sign-in file (recommended) or `CURSOR_API_KEY` written into the plist (simpler, but the key sits in a file).

### Recommended next step

Queue Steps 1 to 3 as three tasks, in order:
1. The docs section, so you can try serve.mjs over SSH today.
2. The optional `features` setting on `openCursorSession`.
3. `hosts/vscode/daemon.ts`, with the files listed above, after Step 2.

Then try Step 3 from the phone over SSH for a few days before building Telegram.

## How it was found

- Read `hosts/vscode/main.ts`, `session.ts`, `lead.ts`, `sdk.ts`, `guard.ts`, `sandboxes.ts`, `board.ts`; `hosts/node/main.ts`, `session.ts`, `host.ts`; `engine/host.ts`, `engine/app/tell.ts`, `engine/app/lead.ts`; `docs/architecture.md`, `docs/clients.md`, [standalone-app.md](standalone-app.md), and the T-1642 and T-1130 notes.
- Ran the committed `editor/serve.mjs` offline with stdin as a pipe, and `openCursorSession` with the tests' fake SDK from a throwaway bun probe. The shell guard refused `git init`, so the serve.mjs probe ran in a plain folder; the full task-with-git run is covered by the existing test "one task end to end on Cursor", which passed.
- No project files were changed; the probes were deleted.

What could not be checked:
- Real TTY mode of `main.ts` with a real model (it needs a terminal and spends quota).
- The Cursor SDK's own way of finding its key: taken from the T-1642 note, not re-read in the SDK.
- The committed `editor/serve.mjs` is v0.7.10 and may be older than main (normal, since committed bundles are rebuilt at release). The fake-SDK probe used the current source.
- Lead token costs per turn: there are no numbers on the board.
