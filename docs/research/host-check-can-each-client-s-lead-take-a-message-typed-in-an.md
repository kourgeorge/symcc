# Host check: can each client's lead take a message typed in another symcc screen, and answer it once?

Kept from task T-1983.

## Question

You can type to the lead from more than one symcc screen (the client itself, the panel, the web board). For each client symcc runs on, the check asked four things:

1. **Inject as you:** can symcc put a message into the lead's session as if you typed it?
2. **Shown as:** how does the lead's own screen show that message?
3. **One answer each:** does each message get exactly one answer, and can symcc read that answer?
4. **History on driver change:** when another screen takes over, can earlier messages be passed in as history without starting a turn?

## How it was found

Three leads were run live with small throwaway probes: Claude Code in the terminal, Copilot CLI and OpenCode. The Claude Code VS Code extension was checked by running its bundled binary in SDK mode, not its own window. The symcc panel, the web board and Codex/MCP were checked by reading the code only. Versions are the ones on the day of the check. Line numbers go stale fast; search for the name first.

## Answer

### Short answer

**Claude Code (terminal), Copilot CLI and OpenCode** can each take a message from symcc as if you typed it, give exactly one answer per message, and let symcc read that answer. They differ in what the lead's screen shows, in what happens when messages arrive quickly, and in how earlier history can be passed in. **The symcc panel and the web board** already pass on what you type, but they merge messages that pile up into one turn. **Codex/MCP** can't take an injected message at all, so it can only view.

In the tables below, Q1 to Q4 are the four questions above.

### Claude Code, terminal (claude 2.1.332): live run

| Q | Answer | Proof |
|---|---|---|
| 1 Inject as you | **yes** | `$.prompt.submit({text, asUser:true})`. The hook sees origin `{kind:"plugin",asUser:true}`. Without `asUser`, the model reads "The … plugin sent a message:". symcc sends without it today (`src/hosts/claude/host.ts:298`). |
| 2 Shown as | **a user turn** | The screen shows `› Prompt from the t1983probe plugin`, then `❯ text`. A system-type `session.append` note was not shown on screen. |
| 3 One answer each | **partial** | Three prompts sent within about 6 ms while idle were **merged into one turn** that answered "APPLE BANANA CHERRY". One prompt sent while the lead was busy waited and got its own turn. A prompt you type mid-turn runs before one symcc queued earlier. The answer is read from `turn.complete` `e.answer`, matched by `turnId`. |
| 4 History on driver change | **yes** | `$.session.append({message:{type:'user',…}})` adds a hidden row without starting a turn; later the model answered "ZEBRA" from it. `$.session.messages()` reads the transcript. |

### Claude Code, VS Code extension (2.1.358): its bundled binary, run in SDK mode

| Q | Answer | Proof |
|---|---|---|
| 1 | **yes** (SDK origin) | stream-json input to the binary. |
| 2 | **not shown** (guess, from the stream) | The injected text never appears in the stream (`grep -c INJ-A` = 0). I couldn't drive the extension's own window. |
| 3 | **yes** | Prompts A, B and C sent quickly got 3 separate turns and 3 `result` records. |
| 4 | **yes** (same plugin API, not tested in the extension) | |

### Copilot CLI (1.0.129): live run, model aws/claude-sonnet-5-5 through a LiteLLM key

The run used a LiteLLM key set in environment variables, not a Copilot plan; no Copilot settings were changed.

| Q | Answer | Proof |
|---|---|---|
| 1 | **yes** | `session.send({prompt, mode:'enqueue', source:'automation-…'})`. The log shows `user.message {"source":"automation-t1983","delivery":"queued"}`. |
| 2 | **not shown as a user line** | While queued it shows as `Queued (1) └ INJ-BUSY…`. Afterwards only the answer is drawn (`FIRST`, then `BUSYOK` with no `❯` question line above it). |
| 3 | **yes** | One `assistant.message` per injected message, each with its own `interactionId`. A and B sent 0 ms apart got separate turns (APPLE, then BANANA). But `session.idle` fires only once after a run of queued messages, so symcc must count `assistant.message`/`turn_end`, not idles. |
| 4 | **partial** | `session.log()` shows on screen as `● NOTICE-FROM-WEB…`, but the model can't read it: asked, it answered `UNKNOWN`. A way in that the model reads is the prompt hook's `additionalContext`, which symcc already uses for the lead's guide (`src/hosts/copilot/tools.ts:124-132`). It is added to the next prompt only, and I didn't test it with history. |

### OpenCode (v2.6.3, `--standalone`): live run, model aws/claude-opus-5-5

| Q | Answer | Proof |
|---|---|---|
| 1 | **yes** | `session.prompt({sessionID,text,delivery:'queue'})`. The prompt hook sees `delivery=queue`. |
| 2 | **a user turn** | Drawn exactly like a typed prompt (`┃ INJ-BUSY…`). |
| 3 | **yes** | Each queued prompt got its own answer (BUSYOK; APPLE, then BANANA). `experimental.idle` fires once per run of messages, and `session.context` gives the last answer. |
| 4 | **yes, with a catch** | `session.synthetic({resume:false})` shows only as the label `◈ web note` and goes into the model's context. But once the queued prompts woke the model, **it answered the note on its own** ("Noted. The secret word is ZEBRA."). An imported history would need wording like "context only, don't reply". |

### VS Code/Cursor symcc panel: code only

| Q | Answer | Proof |
|---|---|---|
| 1 | **yes** | symcc runs this lead itself: `lead.send(text,'owner')` (`src/hosts/vscode/session.ts:546`). |
| 2 | **a user turn** (code) | A `{type:'message',from:'owner'}` event goes to the chat. |
| 3 | **partial** | Messages that wait for a busy lead are **joined with blank lines into one turn**, so one answer covers several messages (`src/hosts/vscode/lead.ts:236-245`). |
| 4 | **partial** | A new agent means a new conversation. The only way in is text put in front of the first message, the way the guide goes in. |

### Web board: code only

The same answers as the panel. It serves the same webview and engine (`src/hosts/web/serve-web.ts:1-20`), and when it drives it uses the normal lead rules.

### Codex / MCP (codex-cli 0.179.0): code only

| Q | Answer | Proof |
|---|---|---|
| 1 | **no** | An MCP server can't start a turn in the client. symcc's server never drives the board (`src/hosts/node/mcp.ts:5-8`). |
| 2 | **no** | Nothing is shown. |
| 3 | **no** | |
| 4 | **partial** | Through tools: the lead can call `news`, and the server sends `notifications/resources/updated`. Whether Codex reacts to that notification is unchecked. `codex app-server` (experimental) might allow injection; that's a guess and I didn't check it. |

### Smallest design that works on every client that says yes

1. **symcc keeps its own queue of your messages and sends one at a time.** It sends the next only after the answer to the last one is read. This avoids both Claude's merging of quick prompts and the panel's batching.
2. **Inject through each host's own call:**
   - Claude: `prompt.submit` with `asUser:true`
   - Copilot: `send` with `enqueue` and an automation source
   - OpenCode: `prompt` with `queue`
   - Panel and web board: `lead.send(…,'owner')`
3. **Read each answer per message:**
   - Claude: `turn.complete.answer`
   - Copilot: `assistant.message`, matched by `interactionId`
   - OpenCode: the last assistant message in `session.context` at idle
   - Panel and web board: the `answer` event

   Write each question and answer to one shared conversation log, and draw it on every board. This also covers Copilot, which doesn't draw the question.
4. **History on a driver change goes in through each host's hidden-context call:**
   - Claude: `session.append`
   - OpenCode: `synthetic` with `resume:false` and a "don't reply" line
   - Copilot: `additionalContext` on the next prompt
   - Panel and web board: text in front of the first message
5. **Codex/MCP stays view-only:** the shared log is read through `news`, and nothing typed elsewhere is sent to it.

### Still unconfirmed

- Copilot's `additionalContext` carrying history.
- What the Claude extension's own window shows.
- The panel and web board, which I checked by code only.
- `codex app-server`.

### Recommended next step

Bring T-1973 to T-1975 out of the backlog with this design. The first change should be the symcc-side queue with one message in flight, plus switching Claude to `asUser:true`.
