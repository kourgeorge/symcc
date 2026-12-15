# Investigate: talk to symcc from Slack, one bot and a channel per project

Kept from task T-1425.

## Question

Can the owner talk to symcc from Slack: one SymCC bot, a Slack channel per project (like `symcc-autotrade`), a Connected/Offline status for each, and projects on several computers? The goal is to check status, answer questions and re-prioritize tasks from the phone. What already works, what a symcc-owned bridge would take, which hosts it fits, and are there simpler ways?

## Answer

**Short answer:** Yes, it can be done, and most of it works today without new code. Run a ready-made Slack channel plugin for Claude Code next to symcc, and symcc's existing chat mode does the rest. The full design (one bot, a channel per project, Connected/Offline, several computers) needs a symcc-owned bridge, and it hits one real wall. With Socket Mode, Slack hands each event to just one of an app's open connections, picked at random. So several symcc instances can't each open their own connection to the same app. You need one small router program, or one Slack app per computer. For "check status, answer questions, re-prioritize from the phone", I'd start with **Claude Code Remote Control plus phone push**, not Slack. It's official, it takes about 5 minutes to set up, and you already pay for it. Slack is the better choice only if you really want the chat-per-project layout.

None of this has been tried live. Everything below comes from reading code and docs.

### 1. What symcc already has (checked in the code)

- **Chat mode starts on a channel message.** In `hooks/register.tsx:132`, a prompt with origin kind `'channel'` counts as yours. Line 154 then sets `S.chat` to the channel server's name, and line 155 turns chat mode off again when you next type at the terminal.
- **Chat mode changes how the lead talks:**
  - Every board update ends with "post your short reply with the `<server>` server's reply tool" (`chatPostLine` in `engine/core/dam.ts`, used in `engine/app/tell.ts:126` and `engine/app/symcc.ts:60`).
  - Questions become numbered text: `popup()` and `answerTail()` in `engine/app/questions.ts:21,34`.
  - Views are short: `chatTasksText` and `chatStatusText` in `engine/app/tools.ts:258-263`, and `chatTaskText` in `engine/app/slash-commands.ts:268`.
  - Plain words like "status", "tasks", "show T-5", "more" and the board as a picture are covered by the lead guide (`engine/app/manual.ts:324`, `boardHtmlText` in `engine/app/tools.ts:267`).
- **Your Slack words become the task's origin.** `ownerTyped()` (`engine/app/symcc.ts:77`) saves the message. A task the lead adds afterwards gets `origin.request` plus evidence like "last owner prompt at … : “…”" (`evidenceText`, `engine/core/origin.ts:168`).
- **The example's actions already exist as board tools** (`engine/app/tools.ts:130`):
  - `change` with `priority` saves the new priority and keeps the worker running.
  - `change` with `add_details` sends the note to the running worker as a message (no restart) and writes it in the task's timeline.
- **Hooks into Claude Code:**
  - `$.prompt.submit` wakes the lead (`host.lead.send`, `hosts/claude/host.ts:270`).
  - `$.http.fetch` can POST (types: `.claude-plugin/types/claude-code/index.d.ts:3640-3659`).
  - `$.mcp.connect` / `$.mcp.call` reach MCP servers listed in the plugin's own manifest (index.d.ts:2825-2856).
  - I found no WebSocket API for plugin hooks, so a hook can't hold a Socket Mode connection itself. A separate process has to.
- **Heartbeat:** `lead.json` already holds the driving window's heartbeat. It is written every 30 s and goes stale after 3 minutes (`LEAD_STALE_MS`, `engine/core/lead.ts:18`). That's a ready signal for Connected/Offline.
- **DAM path:** `engine/core/dam.ts` and `docs/research/dam-slack-probe.md`. Every step there is still untested.

### 2. Outside facts (with sources)

- **Claude Code Channels** ([channels](https://code.claude.com/docs/en/channels), [reference](https://code.claude.com/docs/en/channels-reference)):
  - A channel is an MCP server that Claude Code starts over stdio. It sends messages in with `notifications/claude/channel`, and replies go out only through its reply tool.
  - It's a research preview. Official channels are Telegram, Discord, iMessage and fakechat. **There is no official Slack channel.** I checked `anthropics/claude-plugins-official/external_plugins` with `gh api`.
  - A channel not on the allowlist only runs with `--dangerously-load-development-channels`. That includes a symcc-made one.
  - Messages sent while the lead is busy are queued and delivered together on the next turn.
  - Permission prompts stall the session unless the channel relays them.
  - Team and Enterprise orgs must turn on `channelsEnabled`.
- **Community Slack channel plugins** (all Socket Mode, all unofficial; I haven't checked their code):
  - [jeremylongshore/claude-code-slack-channel](https://github.com/jeremylongshore/claude-code-slack-channel): permission relay with Block Kit buttons, by its own account.
  - [Reef-Digital/claude-code-slack](https://github.com/Reef-Digital/claude-code-slack)
  - [eric108lucas/claude-code-slack-channel](https://github.com/eric108lucas/claude-code-slack-channel)
  - [pleaseai/claude-channels](https://github.com/pleaseai/claude-channels): one thread per session, splits long replies at 4,000 characters, marked "In Progress".
  - Their setup steps: an `xapp-` app token with `connections:write`, an `xoxb-` bot token, and the events `message.im`, `message.channels` and `app_mention`.
- **Slack Socket Mode** ([docs](https://docs.slack.dev/apis/events-api/using-socket-mode)):
  - An app may keep up to 10 connections open, and "each payload may be sent to *any* of the connections".
  - Connections refresh every few hours.
  - Socket Mode apps can't be listed in the Slack Marketplace.
- **Slack limits:**
  - Posting: about 1 message per second per channel. Events: 30,000 per hour ([rate limits](https://docs.slack.dev/apis/web-api/rate-limits)).
  - Message text: 4,000 characters ([chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage)).
  - Slack's 2025 cut of `conversations.history` to 1 call per minute does not apply to internal customer-built apps ([changelog](http://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps)).
  - The Free plan allows at most 10 apps, and a custom app counts as one. History is kept 90 days (secondary sources such as [ando.so](https://www.ando.so/slack-free-plan-limits); I didn't open Slack's own help page).
- **Remote Control** ([docs](https://code.claude.com/docs/en/remote-control)):
  - The Claude app on your phone or claude.ai/code shows the running local session. Subagent progress stays in sync.
  - Forwarded `AskUserQuestion` questions stay open until you answer them.
  - It works on Pro, Max, Team and Enterprise, but **not with an API key, Bedrock, or an `ANTHROPIC_BASE_URL` gateway or proxy.**
  - Each interactive process gets one remote session. A green dot shows when the session is online.
  - Some commands are local-only (`/plugin`, `/resume`). The docs don't say whether plugin slash commands such as `/symcc-tasks` work from the phone.
- **Push notifications** (same page): `/config` has "Push when Claude decides" (`agentPushNotifEnabled`) and "Push when actions required" (`inputNeededNotifEnabled`, which covers permission prompts and questions). Both need Remote Control to be connected. I couldn't confirm the name of the tool Claude uses to send a push. symcc's `$.ui.notify` goes only to the terminal (index.d.ts:2497-2514), not to the phone.
- **OpenCode** ([web docs](https://opencode.ai/docs/web/)): a built-in web UI behind a password. `opencode pair` gives a QR code for the OpenCode app, and `opencode pair --remote` works over the internet through OpenTunnel.
- **Copilot CLI:** remote control has been generally available since 2026-05-18, from GitHub Mobile or github.com, using `copilot --remote` or `/remote on` ([GitHub discussion](https://github.com/orgs/community/discussions/192947)).

### 3. Answers to the questions

**Q1. Can it be done today?** Mostly yes, for one project. Install a community Slack channel plugin and start with `claude --dangerously-load-development-channels plugin:…`. symcc's chat mode then turns on by itself at your first Slack message.

- **What should work** (from the code; not tried live):
  - talking to the lead
  - board news posted to Slack
  - numbered questions
  - "status", "tasks", "show T-5" and "more"
  - "prioritize T-103" (a `change` with `priority`)
  - "ask the worker to investigate caching" (`add_details`, sent to the running worker)
  - the board picture as a file, if the plugin's reply tool takes files
- **What doesn't:**
  - one bot for several projects
  - a Connected/Offline status
  - slash commands (may come through as plain text; still unchecked)
  - permission prompts, unless the plugin relays them
  - running with an unofficial plugin under a "dangerously" flag
- **When the session closes:** nobody answers. Slack just shows silence.
- **Each typed message turns chat mode off** until the next Slack message. That's fine for switching between the phone and the computer.

**Q2. What a symcc-owned bridge would take:**

- **Where it runs:** for one instance, inside each session as a symcc MCP channel server, listed in the plugin manifest. For several projects, a small separate program, the **router**. It could build on `hosts/node/`.
- **Routing:**
  - One router holds the only Socket Mode connection. Every session's channel server talks to it over a local socket.
  - Several computers can't each connect to the same app, because events are handed out at random.
  - So the choices are:
    - (a) one router on an always-on machine, with the instances connecting to it outward (a tunnel or a small relay; this is real work)
    - (b) one Slack app per computer: simple, but more than one bot
    - (c) each instance reads only its own channel through the Web API instead of Socket Mode. This is a guess that it would work: an internal app keeps about 50 calls a minute on `conversations.history`, shared by all instances.
- **Registry:** `/symcc slack connect autotrade` writes `{name → slack channel id, machine, session}` into a file in your home folder, never into `board.json`. The router or instance creates `symcc-autotrade` with `conversations.create` if it's missing.
- **Inbound:** the channel server sends `notifications/claude/channel`, so symcc's existing `'channel'` path (chat mode and `ownerTyped`) works with no changes. The other way, `host.lead.send`, would make your Slack words look like symcc's own prompt, so they wouldn't count as yours. Use the channel notification.
- **Replies:** the lead calls the channel's reply tool (`chat.postMessage`), split into chunks of up to 3,500 characters. Chat mode already keeps views that short.
- **Connected/Offline:** the instance's heartbeat (the `lead.json` one, or the channel server's own) pings the router. The router changes the channel topic or a pinned message to "🟢 Connected" or "⚫ Offline since 14:02" after about 3 missed minutes. Without a router, a dead machine can't mark itself Offline. At best it could leave a "last seen" time.

**Q3. Which hosts it fits:**

| Host | Phone path | What's missing |
|---|---|---|
| Claude Code CLI | Channels (Slack via a community or symcc plugin) or Remote Control | Channels: allowlist flag, no official Slack. Remote Control: no API key or gateway logins |
| Claude Code VS Code extension | `/remote-control` works there (per the docs) | Channels: CLI only, per the comparison table |
| OpenCode | Built-in web UI and app (`opencode pair --remote`) | No channels. symcc's TUI board likely won't show in the web UI (a guess); chat with the lead works |
| Copilot CLI | GitHub Mobile remote control | No channels; plain chat with the lead |
| symcc's own Cursor/VS Code extension | None found | Would need the router to call `symcc: Message the lead`-style input (new work) |

**Q4. Task history:** today's recording is enough to trace things back. The task's origin quotes your words, and timeline lines record answers and `add_details`. One small gap: nothing says the words came from Slack. I'd add an `origin.via: 'slack'` field (or put the channel server's name in the evidence line). That's about 5 lines in `engine/core/origin.ts` plus `hooks/register.tsx`. Not needed to start.

**Q5. Security and limits:**

- **Tokens:** keep them in `~/.claude/channels/slack/.env` the way the plugins do, or in the macOS Keychain. Never in `board.json` or git.
- **Who may command it:** check the sender's Slack user id against an allowlist, not the channel. The Channels reference says exactly this ("gate on the sender's identity, not the chat or room identity").
- **Permission relay** means anyone on that allowlist can approve tool calls in your session, so keep the list to just you.
- **Session not running:** silence. Without a router, nobody can say "Offline".
- **Size and rate:** 4,000 characters per message and about 1 post per second per channel. symcc's short updates are well under both.
- **Plans:** on Free, the app uses one of your 10 app slots. Enterprise or Team orgs may block custom apps. Claude Team or Enterprise must turn on `channelsEnabled`.

### 4. Simpler ways to control the PC from the phone, ranked

1. **Remote Control + push** (best first choice). Run `/remote-control` (or turn on "Remote Control for all sessions"), then in `/config` turn on "Push when actions required".
   - **What works today:**
     - the whole conversation with the lead
     - symcc's questions as real `AskUserQuestion` questions, which stay open and send a push to your phone
     - re-prioritizing and steering in plain words
   - **Probably** symcc's board panel too. symcc's drawing code has a `mobile` surface (`hosts/claude/ui/*.tsx`, "terminal, desktop and mobile"), but I haven't seen it on a phone.
   - **Cost:** about 5 minutes.
   - **Missing:** no API-key or gateway logins; it's one session at a time per process; plugin slash commands are unconfirmed; there's no list of projects showing Online or Offline, except the session list's green dot. That list actually comes close to "a channel per project".
2. **Channels with Telegram or iMessage + symcc chat mode.** These channels are official and need no "dangerously" flag. iMessage needs no bot at all. You get the full chat mode we built. **Cost:** 10-15 minutes. **Missing:** one session per bot; no board panel.
3. **Channels with a community Slack plugin.** Same as option 2, plus the dev flag and trust in third-party code.
4. **OpenCode web or app** (`opencode pair --remote`), for your OpenCode sessions: chat with the lead works. **Cost:** about 5 minutes.
5. **A read-only web board** (`board.html` on the local network or a tunnel). Reading only. Answering from it would mean new server code. Not worth it next to option 1.
6. **SSH + tmux** from a phone terminal app (Blink or Termius): everything works, including the panel and slash commands, but it's hard to use on a phone. Keep it as the fallback.

**Recommendation:** for "check status, answer questions, re-prioritize", use **#1 Remote Control + push**. The simplest real two-way chat outside the Claude app is **#2 Telegram or iMessage via Channels**.

### 5. Staged plan (rough costs are guesses)

- **Stage 0, a doc (about half a day):** a "From your phone" section in `docs/clients.md`. It covers Remote Control + push settings, Telegram/iMessage Channels, a community Slack plugin, and the checks from the fakechat probe (do slash commands come through, does a board-update turn post). **You get:** working phone control today.
- **Stage 0.5 (about 1 hour):** tell the lead to send a phone push when a task "needs you" if Remote Control is on. **You get:** pings without asking.
- **Stage 1, a symcc Slack channel server for one instance (2-4 days):** about 300 lines of Bun/MCP plus Socket Mode (Bolt), a sender allowlist, a reply tool that splits long text, an optional permission relay, `/symcc-slack connect <name>`, and tokens kept outside the repo. Runs under the dev flag. **You get:** the Slack chat from your design for one project.
- **Stage 2, channel per project + registry + Connected/Offline (3-5 days):** a router program on one machine, a registry in your home folder, channel creation, a heartbeat that updates the topic, and an `origin.via` tag. **You get:** one SymCC bot, `symcc-autotrade` and the other channels, and a status you can trust.
- **Stage 3, several machines (1-2 weeks; the most risky):** the router on an always-on host, with instances connecting to it outward, or else one app per machine. **You get:** your full design. Weigh it against Remote Control's session list, which already gives a lot of this for free.

**Recommended next step:** do Stage 0 first. Try Remote Control with "Push when actions required" on a throwaway project with symcc, and check on the phone whether the board panel and `/symcc-tasks` work. Save the results in `docs/research/dam-slack-probe.md` or a new note. Build Stage 1 only if you still want Slack after that.

## How it was found

By reading symcc's code (the chat mode, board tools, origin and heartbeat code named above) and the public docs of Claude Code Channels and Remote Control, Slack's Socket Mode and rate limits, OpenCode and Copilot CLI, plus a `gh api` look at Anthropic's official plugin list. Nothing was tried live, and no files were changed.
