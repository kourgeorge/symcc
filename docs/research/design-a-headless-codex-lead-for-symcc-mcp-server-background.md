# Design: a headless Codex lead for symcc (MCP server, background loop, codex exec workers)

Kept from task T-1642.

## Question

Can a Codex session be symcc's lead, with no editor window open, so the owner can talk to it from the phone? What would it take: the lead's tools over MCP (the Model Context Protocol, the way Codex loads outside tools), a loop that runs in the background, a way to push board news into Codex, and `codex exec` workers? What is the smallest first step?

## Answer

### Short answer

**No, not today, but most of the parts are built.** No Codex session can be symcc's lead yet. There is no MCP server for the lead's tools, no way to push board news into Codex, and no Codex worker runner. The rest is already in place:

- the engine's loop runs headless (`bun hosts/node/main.ts serve`, T-1522/T-1568);
- the lead's tools are a 21-item list behind one call (`TOOLS()` and `toolCall`);
- an earlier spike (T-239, [codex-spike.md](codex-spike.md)) already showed with a fake model that the three Codex pieces work: an MCP server, `codex queue` into a running session (about 0.45 s), and `codex exec --json` workers.

**Recommendation: shape B.** The owner's own Codex session is the lead. It loads symcc as one stdio MCP server, and that server also runs the loop. Board news goes in with `codex queue`. The phone then needs nothing new: Codex's own `codex remote-control` already shows the phone that Codex session. Shape A (symcc runs a Codex lead inside `editor/serve.mjs`) needs the same MCP piece plus a Codex SDK adapter and a chat bridge to the phone, so it is strictly more work.

### The parts (shape B)

```
 phone (Codex / ChatGPT app)
      |  codex remote-control (pairing, experimental)
      v
 codex app-server daemon  <-- `codex queue --thread <id> --message "[symcc] Board update..."`
      |  lead thread (model, its own sandbox)                         ^
      |  stdio MCP: tools/list, tools/call (+ _meta thread_id)        |
      v                                                              |
 symcc MCP server  = hosts/node session in serve mode (drives lead.json)
   TOOLS() -> toolCall()   news -> takeBoardUpdate()   lead.send -> codex queue
   timers: 2-min checks, pump, merges, scouts, "more time"  (everyMs)
      |  processAgents(runner)
      +--> claude -p workers (claudeRunner, today)
      +--> codex exec --json workers (codexRunner, new; role `agents: codex`)
      v
 .symcc/board.json, worktrees, merges (git, outside Codex's sandbox)
```

### What exists today

- **The loop, headless:** `hosts/node/main.ts`, `serveBoard` (the `serve` command). It drives the board until SIGTERM. It never takes driving from a live session; it prints why and ends.
- **Sessions:** `hosts/node/session.ts` (`openSession({serve:true})`, `leadTool`, `closeSession`). The Node host's features are `wakeLead: 'next-turn'` (`hosts/node/host.ts`, `NODE_FEATURES`). Board updates wait in symcc's queue until `leadUpdate()` / `takeBoardUpdate()` takes them (`engine/app/symcc.ts`, `engine/app/tell.ts`). In `serve` nothing ever takes them today: they pile up in memory.
- **The lead's tools:** `TOOLS()` in `engine/app/tools.ts`. There are 21: board, add, change, approve, reject, retry, ask, question, drop, merged, pause, resume, run, scouts, roles, kinds, orgmem, stats, setup_git, settings, doctor. They are run by `toolCall(host, toolName(name), undefined, input)` (`engine/app/symcc.ts`). The Cursor host turns them into SDK tools in about 15 lines (`leadTools` in `hosts/vscode/session.ts`). An MCP server needs the same mapping.
- **The guide:** `leadGuideText(host)` (`engine/app/symcc.ts`) wraps `leadGuide(features)` (`engine/app/manual.ts`). Measured with a bun probe: with no-screen features it is **30,734 characters (about 5,500 words)**. The 21 tool definitions are another 38,743 characters of JSON.
- **Who drives:** `claimLead` / `whoDrives` (`engine/app/lead.ts`). A second session with another id does not drive. It still writes the board under `board.lock`, and the driver picks the change up (`followBoard`). That is how two windows share a board today.
- **Workers:** `engine/process/agents.ts`, `processAgents` plus the `AgentRunner` interface. Its header already says "`codex exec --json` is one more AgentRunner". `engine/process/claude-runner.ts` shows the shape to copy: `command`, `result`, `session`/`followUp`, and `claudePermissions` with `gitDeniedRules`. `HostAgentStart.agents` (`engine/host.ts`) already carries a role's `agents:` value. Today only the VS Code host reads it; roles store it as free text (`engine/core/roles.ts`).
- **Earlier research:** [codex-host.md](codex-host.md) (T-233), [codex-spike.md](codex-spike.md) (T-239, with a fake model, on Codex 0.163.0) and [standalone-app.md](standalone-app.md). The last one already plans "Codex as lead (b): MCP for tools, and `codex queue` for updates" (sections 4 and 7). The spike proved:
  - `codex queue` reaches a running TUI and starts a turn by itself when the lead is idle (about 0.45 s); when it is busy, the message runs as the next turn.
  - Each MCP `tools/call` carries `_meta.x-codex-turn-metadata` with the thread id, which is the id `codex queue` needs.
  - MCP tools need `default_tools_approval_mode = "approve"`, or the call fails when approvals are off.
  - `codex exec --json` gives events, the final answer and token counts. Close its stdin, or it waits.
- **Codex on the test machine:** `codex-cli 0.169.0`, signed in with ChatGPT. Its help lists `remote-control` (start, stop, pair; experimental), `app-server daemon` (including `enable-remote-control`), `queue --thread --message [--resume]`, and `exec` (`--json`, `-s read-only|workspace-write|danger-full-access`, `-C`, `--add-dir`, `-o`, `--ephemeral`, `exec resume <id>`). `codex features list` shows hooks and plugins as stable and on.

### Isn't this how Cursor works today?

Yes. `editor/serve.mjs` (built from `hosts/vscode/main.ts`) is a long-running process that runs the engine and runs the lead itself (`leadChat` in `hosts/vscode/lead.ts`, waking it with `wakeLead 'now'`). It runs on the Cursor or Copilot SDK (`hosts/vscode/sdk.ts`, `copilot.ts`, `sdk-router.ts`), and workers are SDK agents too (`hosts/vscode/agents.ts`). It already has a headless mode: when stdin is a terminal, `main.ts` is "a small chat" (a line goes to the lead, `/tool`, `/<command>`, `/quit`).

So **today** you can run `node editor/serve.mjs --root <project>` in tmux and reach it from the phone over SSH. But the lead is then Cursor's or Copilot's, not Codex.

**Shape A** (add Codex as a third SDK in serve.mjs). Reused: the engine, `session.ts` (592 lines), `lead.ts` (264), `agents.ts` (498) and the terminal mode, roughly the whole serve process. New work:

1. A Codex `Sdk` adapter (`create`, `send`, `steer`, `cancel`, `summarize`). `copilot.ts` is 565 lines for comparison. The Codex TypeScript SDK (`@openai/codex-sdk`: `startThread`, `run` / `runStreamed`, `resumeThread`, with `sandboxMode`, `workingDirectory`, `approvalPolicy`) runs the Codex CLI and reads its JSONL ([Codex SDK docs](https://developers.openai.com/codex/sdk#typescript-library)).
2. **An MCP bridge anyway.** The Codex SDK takes no in-process tools (only MCP servers through config), so the lead's tools and the workers' `ask_owner` must go through an MCP shim that talks back to serve.
3. No pre-tool guard callback (`Sdk.guard` can't be wired). It would need Codex hooks instead.
4. **A phone route.** symcc would own the lead's thread, so the phone needs a chat bridge (Telegram or Slack) talking to serve's stdin/stdout. Pointing Codex's phone app at the same thread would make two writers to one thread (a guess).

Sign-in: Cursor uses `CURSOR_API_KEY` or `~/.cursor/sdk/auth.json`; Copilot uses `copilot login`; `--models stdin` is needed only for the owner's own providers. Notices: in terminal mode they print as `* text`; `editor` notify lines go out only in the non-terminal mode.

**Shape B** needs only piece 2, plus `codex queue`. It uses Codex's own phone access and chat screen. **B is the recommendation.** One tension: the plan to build a symcc-owned lead first points toward A. B does not block A later, because A needs the same MCP server.

### 1. The lead's tools over MCP

- **Can it be done?** Yes. Codex loads stdio servers from `[mcp_servers.<name>]` with `command`, `args`, `env`, `cwd`, `startup_timeout_sec` (default 10), `tool_timeout_sec` (default 60), `enabled_tools`, `default_tools_approval_mode` and per-tool `tools.<tool>.approval_mode`. A project's `.codex/config.toml` works only in trusted projects. Codex reads the MCP `instructions` field from initialize as server-wide guidance and advises keeping its first 512 characters self-contained ([Codex MCP docs](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)).
- **The code:** a new `hosts/node/mcp.ts`, a small JSON-RPC loop over stdin/stdout (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`). Logs go to stderr, because stdout must carry only JSON-RPC.
  - `tools/list` is `TOOLS()` as it is: the same names, schemas and descriptions.
  - `tools/call` is `leadTool(s, name, input)` from `hosts/node/session.ts`.
- **Two new tools.** `news` answers `takeBoardUpdate()`, or "nothing new". `command` runs `runCommand`: Codex has no plugin slash commands, so things like `symcc-init` or `symcc-enable` need a way in.
- **Where the guide goes:**
  - Not AGENTS.md: it is a project file, and `codex exec` workers would read it too.
  - Not a SessionStart hook: its default limit is about 2,500 tokens, hooks need trust, and the guide is about 7,000 to 8,000 tokens (a guess from 30.7k characters).
  - **Use the MCP `instructions`** for a short self-contained core ("you are symcc's lead; call `guide` once, then `news` at the start of every turn"), plus a `guide` tool that answers `leadGuideText(host)`. This mirrors `leadChat`, which puts the guide in front of the lead's first message.
  - Unconfirmed: whether Codex cuts a long `instructions` text. The docs say nothing about MCP prompts.
- **Settings for the owner:** `default_tools_approval_mode = "approve"` (needed, per T-239), and `tool_timeout_sec` raised to about 600. Whether `approve` or `retry` wait for a merge and its tests is unconfirmed; if they do, 60 s is too short.

### 2. The loop

- **For the first version, the MCP server runs the loop itself.** It is one process: `openSession({ serve: true, sessionId })`, exactly as `serve` does. MCP servers run outside Codex's sandbox ("Project-defined MCP servers can run commands outside the sandbox", [Codex non-interactive docs](https://learn.chatgpt.com/docs/non-interactive-mode)), so git, worktrees, merges and starting workers all work. The timers are the engine's own (`everyMs`), and `closeSession` on stdin end or SIGTERM stops the agents and gives up driving. This is the same lifetime as symcc in Claude Code (it stops when the session closes).
- **Owning the board:** a unique `sessionId` in lead.json, as `serve` uses today. If another window already drives, the server does not take over. Its tools still work (they write under the lock), and the guide's `notDrivingText` already tells the lead. The rule already in `claimLead` covers this.
- **Unknown, and the main risk:** how long Codex's app-server daemon keeps a thread's stdio MCP server alive when the phone is idle. If it ends the server, the loop stops; this is the same problem as a sleeping DAM session.
- **Fallback, if it does die:** run the plain `bun hosts/node/main.ts serve` under launchd as the driver, and make the MCP server not drive. As a second session it already works for tools. But news must then come from the driver, so `serve` itself would need to send with `codex queue`, which needs the thread id passed over (for example a file the MCP server writes). Build this only if the trial shows the need.

### 3. News for the lead

**Recommendation: push with `codex queue`, and keep a `news` tool as the backstop.**

- The MCP server's host gets `wakeLead: 'now'`. Its `lead.send(text)` runs `codex queue --thread <id> --message <text> --resume`. The id is learned from the first `tools/call`'s `_meta`.
- `tellLead` already batches updates (1.5 s) and puts them back in the queue when a send fails, then retries after 2 minutes (`LEAD_RETRY_MS`). So a send that fails (no thread id yet, daemon down) loses nothing, and the next `news` call or retry delivers it.
- T-239 showed `codex queue` starts a turn by itself on an idle lead, and runs as the next turn on a busy one. It was tried with the TUI only, not with the remote-control daemon or the phone (unconfirmed).
- Not a notify hook: Codex's `notify` is for telling the user when a turn ends, not for putting text into the chat. A `Stop` hook (`decision: "block"`) also works (T-239), but it needs hook trust and only fires at the end of a turn. Keep it as an option.
- Not a push to the phone with the owner relaying it: that is the weakest of the three.

### 4. Workers

**Keep `claude -p` as the default, and add `codex exec --json` as an opt-in runner,** picked by a role's `agents: codex` (already carried in `HostAgentStart.agents`) or by a start option. What a new `engine/process/codex-runner.ts` needs:

- **Command:** `codex exec --json -C <worktree> -s workspace-write -c approval_policy="never" [-m model] -`, with the prompt on stdin (processAgents closes stdin). Scouts and checkers get `-s read-only`.
- **File limits:** `workspace-write` lets commands write only in the worktree and `writable_roots`, enforced by the operating system. That is stronger than `claude -p`, whose Bash can write anywhere. It cannot limit writes to single files. For a first version, rely on the hand-back and merge-time scope checks that already exist. Later, a `PreToolUse` hook on `apply_patch` (matched as Edit/Write) could use `engine/core/path-guard.ts` ([Codex hooks docs](https://learn.chatgpt.com/docs/hooks)), but hooks need trust. Note: the `codex` on PATH on the test machine was a wrapper script that adds `--dangerously-bypass-hook-trust` (T-239), so the runner should name the real binary.
- **Git guard:**
  - Codex keeps `.git`, `.codex` and `.agents` read-only even in `workspace-write` ([OpenAI, "Inside the Codex sandbox"](https://openai.com/index/inside-the-codex-sandbox); [openai/codex#15505](https://github.com/openai/codex/issues/15505)).
  - A worktree's git data sits in the main repo's `.git/worktrees/<id>`, outside the writable folder. So git writes should fail at the OS level (a guess; test it).
  - symcc commits for its workers, so they should not need git writes at all. Check this against `WORKER_NODE` in `gitDeniedRules`.
  - Codex has no deny list like `--disallowedTools`, but the sandbox covers git writes.
- **Network:** off by default in `workspace-write`; it needs `-c sandbox_workspace_write.network_access=true` (from a third-party guide, [vibeide.dev](https://vibeide.dev/blog/codex-sandbox); not confirmed in OpenAI's docs). Without it, tests that fetch packages fail. This is a choice for the owner.
- **Checker scratch:** a read-only checker can't write to `.scratch/`. `--add-dir` probably needs `workspace-write` (a guess). This is an open choice.
- **Result:** the last `item.completed` with an `agent_message` (or `-o <file>`), with `turn.completed.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`) mapped through `cleanTokens`.
  - Guess: `input_tokens` includes the cached ones, so subtract them.
  - No dollar cost is given.
  - "Stopped" means killed with no `turn.completed`, because no `turn.failed` is printed (T-239).
- **Follow-up (the debrief):** take the id from `thread.started.thread_id`, then run `codex exec resume <id> -` read-only.
- **No mid-run messages,** the same as `claude -p`.
- **Startup is slow:** 10 to 20 s per worker (T-239).

### 5. Questions for the owner

**Through the Codex chat. No push to the phone at first.** "Needs you" items (a worker's question, more time, review, file requests) are already sent as urgent board updates. They reach the lead through `codex queue`, and the lead asks in its chat. With no pop-up tool (`askPopup: ''` in `SYMCC_WORDS`), the guide uses numbered plain-text choices, which suits a phone. The owner answers in the chat, and the lead calls `change` / `retry` / `question` as it does today.

Unknown: whether the phone app alerts when a queued turn's answer arrives. If not, add one small push later (for example the board's notify setting calling a push service). Don't build it until the trial shows it's needed.

### 6. Smallest first step, and the full plan

**First (one task): T1, `hosts/node/mcp.ts`, the stdio MCP server that drives the board.**

- What it does: `TOOLS()` + `guide` + `news` + `command`; short `instructions`; `serve` mode; `lead.send` through `codex queue` using the thread id from `_meta`.
- Files: `hosts/node/mcp.ts` (new), plus `hosts/node/session.ts` and `hosts/node/host.ts`, so `openSession` / `nodeHost` accept `lead` and `features` overrides. Then `engine/engine.ts` only if a new export is needed, `docs/architecture.md` ("Running symcc without Claude Code") and `docs/clients.md` ("From your phone"), and `hosts/node/tests/`.
- Test: a `hosts/node/tests/mcp.spec.ts` that spawns the server on a scratch repo with the existing fake `claude -p` (`fake-claude.sh`) and a fake `codex` script that records `queue` calls. It checks `initialize` and `tools/list` (21 + 3 tools), `add` then a worker run then a merge, and that a board update produces one `codex queue` call. Run it with `sh scripts/test-node-host.sh` and `sh scripts/typecheck.sh`.
- The owner's trial, with `claude -p` workers unchanged:
  1. `codex mcp add symcc -- bun <symcc>/hosts/node/mcp.ts --root <project>`
  2. Set `default_tools_approval_mode="approve"` and `tool_timeout_sec=600`.
  3. Run `codex remote-control start` and pair the phone.
  4. Talk to the lead from the phone.
  5. Watch whether the MCP server stays alive while the phone is idle, and whether queued updates show on the phone.

**Then, in order:**

2. **T2. Codex worker runner.**
   - Files: `engine/process/codex-runner.ts` (new), `engine/process/agents.ts` (header), `hosts/node/main.ts` and `mcp.ts` (pick the runner by `a.agents`, with a `--agents codex` default), `engine/engine.ts`, `docs/architecture.md`, `hosts/node/tests/` (plus a fake `codex` script).
   - Tests: unit tests for `codexResult` / `codexSession` on recorded JSONL (done, error, killed, tokens), and one end-to-end task through a fake `codex exec`. Plus a manual check that `git commit` fails inside the sandbox.
3. **T3. Codex setup help.** A `symcc-codex` command or a docs section that prints the exact `codex mcp add` line and the config keys (approval mode, timeout, `features.apps=false`). Files: `docs/clients.md` (new "Using symcc from Codex" section), maybe `engine/app/slash-commands.ts` and `manual.ts`. Test: a docs check, plus a test that the command's text holds the path.
4. **T4 (only if T1's trial shows the server dies).** The driver moves to a launchd `serve`, and the MCP server becomes a non-driving session. `serve` gets a `codex queue` lead sink, reading the thread id from a file in `.symcc/`. Files: `hosts/node/main.ts`, `session.ts`, `mcp.ts`, tests, docs. Test: two processes on one scratch repo, where news reaches the fake `codex queue`.
5. **T5 (optional).** A per-file guard for Codex workers through a trusted `PreToolUse` hook using `path-guard.ts`; and/or a phone push for "needs you". Files: `engine/process/codex-runner.ts`, a hook script, tests.
6. **Later, shape A, if the owner wants symcc to own the lead:** a Codex `Sdk` in `hosts/vscode/` (`codex.ts`, `main.ts` `AGENT_CHOICES`, `sdk-router.ts`), reusing T1's MCP code for the tools. Test: `hosts/vscode/tests` with a fake SDK.

### 7. Risks and open choices for the owner

- **Safety:**
  - symcc's tools are auto-approved (`approve` mode), so no screen shows a guard.
  - The Codex lead's own sandbox decides what it can do in the project. It could, for example, edit `.symcc/board.json` by hand.
  - Codex workers are boxed to their worktree by the operating system (stronger than `claude -p` for shell writes), but not to single files until T5. The merge-time scope check stays the backstop.
  - Anyone who can write to the paired Codex session can steer the lead, so keep pairing to your own devices.
  - Remote control is marked experimental, and pairing reportedly breaks on some hosts ([third-party guide](https://kipt.me/guides/codex-remote-control); [openai/codex#31183](https://github.com/openai/codex/issues/31183) via search).
- **Two leads at once:** with Claude Code (or another Codex thread) open on the same project, only one drives (lead.json). The other's tools still work, but board news goes only to the driver's lead. Which window should drive is the owner's call (there is a drive / hand-over command today).
- **Cost:**
  - Every board update starts a paid lead turn, as in Claude Code.
  - On a ChatGPT plan, the lead and every Codex worker share one usage limit; T-239's account hit its limit for two days. Keep `max_parallel` low, or keep workers on `claude -p`.
  - Codex reports tokens but no dollars, so the stats would show tokens only.
- **Open choices:**
  - shape A vs B;
  - network on or off for Codex workers;
  - checker scratch;
  - whether to build T4 before the lifetime question is answered (the answer says no).

### Recommended next step

Add T1 (`hosts/node/mcp.ts`, the driving MCP server with `news` and the `codex queue` lead sink) as a change task. Its files are `hosts/node/` (mcp.ts, session.ts, host.ts, tests/), `engine/engine.ts`, `docs/architecture.md` and `docs/clients.md`. Then the owner tries it from the phone with today's `claude -p` workers before anything else is built.

## How it was found

- Reading symcc's code (the files named above) and the earlier Codex notes ([codex-host.md](codex-host.md), [codex-spike.md](codex-spike.md), [standalone-app.md](standalone-app.md)).
- A bun probe of `leadGuide` and `TOOLS()` to measure the guide and the tool list (thrown away after).
- Codex's own help on codex-cli 0.169.0: `codex --help`, `codex exec --help`, `codex queue --help`, `codex remote-control --help`, `codex app-server daemon --help` and `codex features list`.
- Web sources: [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [Codex SDK](https://developers.openai.com/codex/sdk#typescript-library), [Inside the Codex sandbox](https://openai.com/index/inside-the-codex-sandbox), [openai/codex#15505](https://github.com/openai/codex/issues/15505), [vibeide.dev on the Codex sandbox](https://vibeide.dev/blog/codex-sandbox), [kipt.me on remote control](https://kipt.me/guides/codex-remote-control).

What was not checked:

- Codex was not run with a real model (that would spend the owner's quota), and no throwaway MCP server was built.
- Unconfirmed:
  - how long MCP servers live under the remote-control daemon;
  - whether `codex queue` turns show on the phone;
  - whether Codex cuts long MCP `instructions`;
  - whether `approve` blocks for longer than 60 s;
  - whether git writes fail in a sandboxed worktree;
  - whether `input_tokens` includes cached tokens.
- The web sources are third-party in places and may describe newer Codex versions than 0.169.0. One said "from 0.174.0", for example.
