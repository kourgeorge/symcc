# Investigate: the web board's chat talks to the leader you already have (option 2), and follows the starting client otherwise (option 1)

Kept from task T-1841.

## Question

When you open the web board (`/symcc-web`), its chat answers with a second leader of its own. Can the browser chat instead talk to the leader you already have in your client (option 2)? Where that can't work, can the web board's leader at least use the agents of the client that started it (option 1)? What happens today, how would each client do it, and what is the smallest first step?

## How it was found

Nothing was run live. Everything below comes from reading the code, the Claude Code plugin type file and the docs. Line numbers are from the day of the investigation and go stale fast; search for the name first.

## Answer

### Short answer

Option 2 can work for Claude Code, OpenCode and Copilot CLI. Each of their plugin APIs can put a message into the owner's running session and read the answer back, but symcc has no channel yet between the web server (a separate process) and that session, so one has to be built. For VS Code/Cursor, the browser can't share the extension's chat today, because the web board starts its own second serve process. It could share it if the extension ran the web server on its own engine. For Codex and other MCP leads the answer is no. Option 1 (the web board's lead uses the starting client's agents) is a small change in `web-board.ts`. But for Claude Code it only helps people with an Anthropic API key, so for most Claude Code users option 2 is the real fix.

### What happens today

- **The web board always runs its own Cursor lead.**
  - `start()` in `src/engine/app/web-board.ts` (around line 117) runs `serve-web --background --root … --info … --log …` and passes no `--agents`.
  - `serve-web` hands any extra arguments on to `editor/serve.mjs`, built from `src/hosts/vscode/main.ts`.
  - `main.ts:183` sets `leadAgentsId = opts.agents ?? AGENT_CHOICES[0].id`, which is `cursor`.
  - `serve-web.ts:160`, `SETTINGS.agents: 'cursor'`, only fills the Settings page, so it always shows "cursor".
  - The web board also passes no `--state-dir`, and `board.ts:129` only saves `chat.json` when a state dir is given. So the browser chat is not saved.
- **When Claude Code already drives, serve follows.** serve opens a normal engine session; it is not follow-only (`followOnly` is only set for the MCP server, T-1698). Its `claimLead` (`src/engine/app/lead.ts:75`) calls `whoDrives` (`src/engine/core/lead.ts`). That returns `'follow'` while the Claude Code session's heartbeat is fresh: it beats every 30 s and counts as gone after 3 min.
- **What following means:**
  - serve starts no workers, scouts or merges.
  - The browser chat's Cursor lead can still change the board (add tasks and so on), and the Claude Code session runs that work.
  - So a second leader answers in the browser, with its own conversation.
  - From reading the code, worker reports and other board news reach only the driving session's lead, so the browser's lead mostly learns what happened by reading the board. This was not run.
- **Catches today:**
  - If Claude Code closes, or stops beating for 3 min, serve takes over (`'takeover'`): from then on the work runs on Cursor agents.
  - If the web board starts before Claude Code, serve drives and Claude Code follows.
  - The Cursor sign-in is needed for the browser chat, and for any work once serve drives.

### Option 2, per client

#### Claude Code: works, with a relay to build

- **Sending in:** `$.prompt.submit({ text, asUser: true })` exists (`.claude-plugin/types/claude-code/index.d.ts` around lines 3079–3090 and 9699–9711). symcc already calls `$.prompt.submit` for board updates (`src/hosts/claude/host.ts:298`), including from timers (the retry in `src/engine/app/tell.ts`). So sending from a timer is already done today.
- **Reading back:**
  - `turn.complete` carries `answer`, the final visible text of the turn (types around line 14639). symcc already hooks it (`hooks/register.tsx:236`).
  - `$.session.messages()` returns the past conversation (around line 12101), which could fill in the chat's history.
  - symcc's `prompt.submit` hook (`register.tsx:120`) already sees prompts typed in the terminal, so the browser could also show those and the conversation stays one.
- **What's missing:** a channel between the two processes. For example: the web server's serve appends the owner's messages to `.symcc/lead-inbox.jsonl`; the Claude Code plugin reads it on a short timer (`everyMs`) and sends each one in; it then appends prompts and answers to `.symcc/lead-chat.jsonl`, which serve reads and turns into chat events.
  - The natural seam is the `LeadChat` interface in `src/hosts/vscode/lead.ts`: a "relay" version would leave `board.ts` and the page unchanged.
  - Size (a guess): 1 new engine file, a Claude host piece, a serve `--lead relay` mode, and tests. About 2 tasks.
- **Catches:**
  - A plugin's prompt runs "once the session is idle" (types around line 9840). A browser message waits while the lead is busy; it can't steer a running turn.
  - The terminal shows the browser's message as a turn. The types say "the transcript still names the plugin" even with `asUser`; how it looks on screen was not checked.
  - A permission dialog or AskUserQuestion pop-up in the terminal blocks the turn, and the browser can't answer it.
  - Only the final text comes back, unless `turn.step` is also used for the steps.
  - If two people type at once, the messages queue in order.
  - If the session is gone, nothing answers, so option 1 is needed as the fallback.
  - symcc's own hook doesn't see its own submit, so the relay must call `ownerTyped` itself.
- **Two ready-made alternatives (not the symcc board):**
  - Claude Code's Remote Control shows the same local session in a browser or phone. It needs a subscription, not an API key ([docs](https://code.claude.com/docs/en/remote-control)).
  - Channels let an MCP server push into a running session, and Claude replies through the channel's tool. They are a research preview: they need `claude --channels`, a custom one needs `--dangerously-load-development-channels`, and the terminal does not show the reply text ([docs](https://code.claude.com/docs/en/channels)).

#### OpenCode: works, with the same relay

- `src/hosts/opencode/ctx.ts:82-101` has `session.prompt({ sessionID, text, delivery: 'queue' | 'steer' })`, `session.context` (messages with text content), `session.wait`, and an `experimental.idle` hook.
- `src/hosts/opencode/lead.ts` already finds the lead session and prompts it.
- It is better than Claude Code in one way: `steer` lets a browser message reach a busy lead.
- **Catches:**
  - The lead session must be known: the owner has typed in it.
  - `session.context` lists only the messages since the last compaction.
  - That the OpenCode TUI shows a message sent this way is a guess.
  - There is no `opencode` agents choice in serve, which matters for option 1.

#### Copilot CLI: works, with the same relay

- The joined session has `send({ prompt, mode: 'enqueue' | 'immediate', source })` and `on(event)` (`src/hosts/copilot/sdk.ts:126-137`).
- `assistant.message` events carry the answer text (`sdk.ts:85`), and `session.idle` marks the end of a turn (`src/hosts/copilot/extension.ts:87`).
- **Catches:**
  - The extension restarts on `/clear` or a session replace, so the relay must keep nothing in memory.
  - Messages that symcc sends are tagged `automation-symcc` and are not counted as the owner's (`src/hosts/copilot/tools.ts:94`). The relay must mark browser messages as the owner's.

#### VS Code/Cursor: no today; works if the extension runs the web server

- The extension runs its own serve over private stdin/stdout (`src/hosts/vscode/extension/src/extension.ts:55-67`, which passes `--state-dir` = `ctx.storageUri`).
- `/symcc-web` starts a second serve, so there are two Cursor leads and two chats. Pointing both at the same `chat.json` would only make two processes overwrite one file.
- The real share: `serve-web.ts` already wraps the same `Engine` class the extension uses (`import { Engine } from '../vscode/extension/src/engine'`). If `startWebServer` took an existing engine instead of making one, the extension could run the HTTP server itself. Then it is the same lead and the same chat, live.
- Size (a guess): 1 task, touching `serve-web.ts`, `extension.ts`, and a command.
- **Catch:** the browser board only lives while that VS Code window is open.

#### Codex and other MCP leads: no

- The MCP server is follow-only and answers only when Codex calls it.
- MCP has no way to put a user message into Codex's chat or read its replies.
- [codex-host.md](codex-host.md) row 12 mentions `codex queue --thread <id> --message` and the app-server's `turn/start` and `turn/steer`, but notes they are not confirmed, and they still give no way to read answers back.
- So the web board falls back to option 1 here.

### Option 1, the fallback

- **What changes:** `start()` in `web-board.ts` adds `--agents <x>` based on the starting client. The host already tells which client it is in `words.updateWith`: `'claude' | 'copilot' | 'opencode' | ''` (`src/engine/host.ts:143`).
  - Claude Code → `claude`. This exists in serve now (`main.ts:79`, `claude-agent.ts`) and needs `ANTHROPIC_API_KEY`; otherwise the error is `NO_KEY` (`claude-agent.ts:116`).
  - Copilot → `copilot`.
  - VS Code → the extension's own `symcc.agents`, by passing through what serve itself was started with.
  - OpenCode → there is no OpenCode choice in `AGENT_CHOICES`, so it stays on Cursor (or a provider) and the chat should say so.
  - serve-web run by hand → its `--agents`.
  - `serve-web.ts` `SETTINGS.agents` should show the real choice instead of `'cursor'`.
- **Limits:**
  - The Claude Agent SDK can't use a claude.ai subscription, so most Claude Code users get an error unless the chat says plainly "talk to the lead in Claude Code, or set ANTHROPIC_API_KEY" (see [can the extension run Claude agents](can-the-extension-run-claude-agents-symcc-agents-claude.md)).
  - It is still a second leader with its own conversation. It only removes the Cursor sign-in.
  - The worker agents only matter if serve takes over driving.

### Recommendation

**Smallest first step:** option 1, plus a clear message.

- **Files:** `src/engine/app/web-board.ts`, `src/hosts/web/serve-web.ts` (the Settings choice), `src/hosts/web/tests/`, `src/tests/` (web-board tests), docs (`website/guide/clients.md` and the rest of the website guide).
- **Done when:**
  - `/symcc-web` from Claude Code starts serve with `--agents claude`; from Copilot with `--agents copilot`; from VS Code with the window's agents.
  - OpenCode uses the default, and the chat says why.
  - The Settings page shows the choice actually used.
  - With no `ANTHROPIC_API_KEY`, the browser chat says to talk to the lead in Claude Code, or to set the key.

**Follow-ups:**

1. **Lead relay, engine side and Claude Code.**
   - Files: a new `src/engine/app/lead-relay.ts` (inbox and chat log in `.symcc/`), `src/engine/engine.ts`, `src/engine/host.ts` (a send option "as the owner's words"), `src/hosts/claude/host.ts`, `hooks/register.tsx`, `src/tests/`.
   - Done when: a line in the inbox becomes a Claude Code turn as the owner's words, and the owner's terminal prompts and the lead's answers land in the chat log, in order.
2. **serve `--lead relay`.**
   - Files: `src/hosts/vscode/session.ts`, `main.ts`, a relay `LeadChat` next to `lead.ts`, `src/hosts/web/serve-web.ts`, `src/engine/app/web-board.ts`, `src/hosts/vscode/tests/`.
   - Done when: the browser chat shows the Claude Code conversation live, a browser message is answered by the Claude Code lead, serve runs no lead of its own, and option 1 is used when no relaying session is alive.
3. **OpenCode and Copilot relay.**
   - Files: `src/hosts/opencode/lead.ts` and `plugin.ts`; `src/hosts/copilot/lead.ts` and `extension.ts`; their tests.
   - Done when: the same relay test passes on both, using steer or immediate for a busy lead.
4. **VS Code: the extension runs the web server on its own engine.**
   - Files: `src/hosts/web/serve-web.ts` (accept an existing engine), `src/hosts/vscode/extension/src/extension.ts`, `package.json` (a command), tests.
   - Done when: the browser and the VS Code panel show one chat and one lead.
5. **Codex/MCP:** nothing for now; it stays on option 1.

**One decision left for the owner:** should the web board's serve ever take over driving when the client that started it closes? Today it does after 3 min, and the work then moves to Cursor agents. If "one leader" matters more, it could follow only, as the daemon already does (`src/hosts/vscode/daemon.ts:114-118`).

### Not confirmed

- How Claude Code shows a plugin's `asUser` prompt in the terminal.
- Whether the OpenCode TUI shows prompts sent by the plugin.
- Whether only the driving session gets board news (from reading the code).
- The `codex queue` behaviour.
- All size estimates are guesses.

Sources: [Claude Code Remote Control](https://code.claude.com/docs/en/remote-control), [Claude Code Channels](https://code.claude.com/docs/en/channels).
