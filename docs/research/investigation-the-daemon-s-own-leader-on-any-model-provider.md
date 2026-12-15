# Investigation: the daemon's own leader on any model provider (Anthropic or OpenAI API directly, local models), without the Cursor or Copilot SDK

Kept from task T-1681.

## Question

Can the daemon's lead (`hosts/vscode/daemon.ts`) run on any model provider, such as the Anthropic or OpenAI API directly or a local model, without the Cursor or Copilot SDK? What exists today, what would a provider-neutral lead runtime look like, what happens to workers, keys, safety and cost, and in what steps could it be built without changing today's behaviour?

## Answer

### Short answer

**Today the daemon's leader can't run on your own provider.** The daemon never loads any providers, and even where providers do work (the extension), the model calls still go through the Copilot CLI's runtime.

The smallest fix is one new file that does the same job as the Cursor and Copilot adapters (the `Sdk` interface in `hosts/vscode/sdk.ts`). It would call one common API shape, OpenAI-compatible chat completions with tools, using plain `fetch`. That one shape covers OpenAI, vLLM, LiteLLM, Ollama, LM Studio and Gemini. Anthropic's own Messages API would be a second, small adapter. My rough guess is 400–600 lines plus tests.

`leadChat` (lead.ts), the waking on board news and the engine would not change at all. Workers stay on Cursor or Copilot agents, or on `claude -p` later, because they need an agent that can edit files, not just a chat model. Each step is a new file, or a new value for `--agents`, so nothing that works today changes.

```
 owner (tmux / SSH, later Telegram)
        |
        v
 daemon.ts --agents direct --lead-model lab/qwen3   (new value only)
        |
   openCursorSession -> leadChat (lead.ts, unchanged: turns, queue, steer, wake 'now')
        |
        v
   directSdk  (NEW: an Sdk with no outside SDK)
     tool loop over TOOLS() + read/list/grep (read-only)
        |  fetch + streaming
        +--> OpenAI-compatible /v1/chat/completions  (OpenAI, vLLM, LiteLLM, Ollama, Gemini)
        +--> Anthropic /v1/messages                   (second adapter)
        |
   workers: sdkAgents on Cursor / Copilot (as today), later claude -p (engine/process)
```

### 1. What exists

**In the daemon: no, not on your own providers.**
- `hosts/vscode/daemon.ts:196` builds `modelsStore({ wait: false })`, and nothing in the daemon ever calls `models.set`. So the provider list is always empty. Only `main.ts:171` reads a "models" line, and only from the extension's stdin pipe. In the daemon, stdin is your chat.
- So `--agents copilot` with no GitHub sign-in fails with "GitHub Copilot isn't signed in" (`copilot.ts`, the `started()` function). `--agents cursor` needs Cursor's sign-in or key.
- `--agents` accepts only `cursor` or `copilot` (`daemon.ts`, `AGENT_IDS`).

**In the extension (`editor/serve.mjs`, from main.ts): yes, but only through the Copilot runtime.**
- With `--models stdin`, your providers and keys arrive on stdin. `copilotSdk({ capi: false })` (`daemon.ts:149`, `copilot.ts`) then runs agents on your models with no GitHub sign-in. `docs/clients.md` ("Your own models", around line 431) says the same: they "need the Copilot CLI ... but no GitHub sign-in".

**What it still needs from the Copilot CLI:** all of the actual work.
- The CLI process is the runtime. symcc starts it from `@microsoft/copilot-sdk` 2.0.2 (an optional dependency; its own runtime is about 200 MB), from `COPILOT_CLI_PATH`, or from your installed CLI.
- That runtime does the model calls to your provider (`inference: copilotInference(...)`), the tool loop, streaming, steering (`send({ mode: 'immediate' })`), compaction (`rpc.timeline.compact`) and the pre-tool hook where symcc's guard runs.
- The comment at the top of copilot.ts says the SDK marks running without a sign-in "experimental".

**Other things that exist:**
- **Lead tools:** `TOOLS()` (`engine/app/tools.ts:112`) is 21 tools, about 38.7k characters of schema (measured with a throwaway bun script). They are served to the lead through `leadTools` (`session.ts`, about lines 306–320). Each call goes through `toolCall`, which already checks who is calling.
- **What the lead uses besides symcc's tools:** today the lead disallows only `task` (`lead.ts`, `getAgent`). So it also gets the SDK's own shell, edit and read tools.
  - The guide expects some reading. For example, "Propose test commands by looking at the repo" (`engine/app/manual.ts:308`). It also says "Don't do the tasks' work yourself" (around line 357).
  - The guard lets the lead do anything. `toolCheck` returns undefined when there is no agentId (`engine/app/symcc.ts:211`), and `hosts/copilot/guard.ts` says "The lead may use any tool."
- **Waking:** `tellLead` (`engine/app/tell.ts:46–51`) groups news for 1.5 s and sends it when `wakeLead === 'now'`, which the daemon sets.
- **The MCP server (T-1679, `hosts/node/mcp.ts`):** it exists as commit 23f809fa on another branch. It is not in my copy of main, so I did not rely on it. It is not needed for this plan.

### 2. A provider-neutral leader runtime

A new `directSdk()` would do the same job as `cursorSdk` and `copilotSdk`. One "agent" is one message history kept in memory. Mapped onto the `Sdk` interface (sdk.ts):

| Need | How (hand-written) | Rough size (guess) |
|---|---|---|
| `create` / `send` / tool loop | POST with `stream: true` and the tools. Gather the tool calls from the stream, run each through `SdkTool.execute`, add the tool results, repeat until a reply has no tool calls. Cap the steps (say 50). | ~150 lines |
| Streaming → `SdkStep` | Text pieces become `kind: 'text'`. Each tool start and end becomes `kind: 'tool'` with a `callId`. | ~60 |
| `cancel` | One AbortController per run; `wait()` answers `cancelled`. | ~15 |
| `steer` | Queue the text and add it as a user message at the next step boundary (after the tool results). Answer `complete_delivered` while the loop still runs, else `revert_to_followup`. lead.ts already handles both answers. | ~30 |
| `summarize` | One call without tools ("summarize this conversation for yourself"), then replace the history with the system prompt plus that summary. lead.ts already shows the `summarized` event. | ~40 |
| Usage | Add up `usage` from each response (`stream_options.include_usage` on chat completions; `message_start` and `message_delta` on Anthropic) into `SdkUsage`. | ~20 |
| Guard | Each tool call first goes through `a.guard` (an `SdkToolGuard`), the same shape as today. | ~20 |
| Errors | Put the HTTP status and the body in `error`, so the existing `serviceError` / `serviceErrorText` (retry.ts) retries 5xx and 504 as it does today. Scrub keys out with `scrubbed` (models-config.ts). | ~20 |
| `models()` | `providerModelInfos(providers)` (providers.ts), which already exists. | ~5 |
| Anthropic Messages adapter | The same loop with a different request and stream shape (`tool_use` and `tool_result` blocks), plus `cache_control` on the system prompt and tools. | ~200 |

**One common shape?** Yes: OpenAI-compatible chat completions first.
- It covers vLLM, LiteLLM, LM Studio and Ollama (the templates in `providers.ts` already describe these as `/v1/chat/completions` servers).
- It covers OpenAI too. The template there prefers `wireApi: 'responses'`; I did not re-check that chat completions with tools stays fully supported at OpenAI, so treat that as a guess.
- It covers Gemini through `https://generativelanguage.googleapis.com/v1beta/openai/`. Google documents function calling and streaming there, and says it is "still in beta" ([Gemini OpenAI compatibility](https://aistudio.google.com/docs/openai)).
- Anthropic offers the same shape at `https://api.anthropic.com/v1/`, but says it "is not considered a long-term or production-ready solution". Prompt caching "is not supported" there, and `strict` tool schemas are ignored ([Anthropic OpenAI SDK compatibility](https://platform.claude.com/docs/en/api/openai-sdk)). An always-on lead needs caching, so Anthropic's own API should be the second adapter.
- Azure has different addresses and an `api-key` header. Leave it for later.

**A library or hand-written?** I recommend hand-writing it.
- The candidate is the Vercel AI SDK: `ai` 7.1.5 (npm `latest`) with `@ai-sdk/openai-compatible` 3.0.105 and `@ai-sdk/anthropic` 4.0.120. It has a tool loop (`stopWhen`, `prepareStep`) and even an experimental steering feature (`experimental_createSteering`, `steer(msg)` at the next step boundary) that matches `SdkRun.steer` ([AI SDK loop control](https://ai-sdk.dev/docs/agents/loop-control)).
- Why not use it:
  - `ai` is 8.8 MB unpacked.
  - It always pulls `@ai-sdk/gateway` (with `@vercel/oidc`) and `@workflow/serde`, which symcc doesn't need.
  - Its steering is marked experimental.
  - symcc keeps outside SDKs out of the bundle on purpose (the Cursor SDK is fetched at run time, Copilot's is optional).
  - The part we need is a few hundred lines that symcc's tests can fully drive with a fake server.
- If you would rather use a library, pin those three exact versions and use it only inside the new file.

**The lead's own tools on a direct API:** only symcc's `TOOLS()` plus three new read-only tools: `read`, `list` and `grep`, kept inside the project folder.
- They refuse symcc's live files (board.json, lead.json and so on), as the guide already asks.
- No shell and no edit at first. That is stricter than today, which is fine for new code, and it fits "don't do the tasks' work yourself". A read-only `git` (log, diff, show) could come later.

### 3. Workers

They are separate, and nothing changes for them.
- `openCursorSession` already takes `workerAgents` and `sdkFor` (session.ts around line 283; daemon `--worker-agents`). With `--agents direct`, the workers run on `cursor` or `copilot` as today.
- One trap: when `--worker-agents` isn't given, workers default to the lead's Sdk (`daemon.ts`, `workerCursor`; `sdkAgents`). A chat model can't edit files, so `--agents direct` must refuse to start without `--worker-agents`, or default the workers to `cursor`. That is an open choice below.
- Later: `claude -p` workers through `processAgents(claudeRunner)` (`engine/process/agents.ts:82`, `engine/process/claude-runner.ts`). That is already step 3 of the T-1660 plan. `codex exec` runners don't exist yet (T-1642 note).

### 4. Keys and safety

**Keys:**
- The daemon has no providers path today: its stdin is the chat, and providers come only through the extension's stdin line.
- Smallest safe option: a providers file with no keys in it, in the same JSON shape as `symcc.providers`, read with `providersFrom` (providers.ts). The keys come from the environment, one per provider, named something like `SYMCC_KEY_<ID>` (a name I made up).
- Ollama and local servers need no key.
- Every printed line already goes through `scrub` (`runDaemon`). The new Sdk must also scrub its error texts and never log request bodies.
- The rule in docs/clients.md ("never on its command line ... or in a file") was written for the extension. For a daemon in tmux, an environment variable is the usual way. The macOS keychain could come later.

**Safety:**
- The lead's symcc tool calls already go through `toolCall`, which refuses a stopped agent and anyone who isn't the lead.
- The new read, list and grep tools enforce the project folder themselves, and the guard is called on each one, the same as today.
- Without shell or edit, the lead can change things only through symcc's own tools. That is the same as or stricter than today's lead, which "may use any tool".

### 5. Cost

- **Per wake, about the same as today.** The waking rule is unchanged (grouped over 1.5 s), so a direct lead wakes exactly as often as today's daemon lead on Cursor or Copilot.
- **Each wake re-sends the fixed start of the conversation.** The tools alone are about 38.7k characters, roughly 10k tokens (my estimate at about 4 characters per token). The guide is extra; `manual.ts` is 63 KB of source. I did not measure the guide text itself; it is probably 10k+ tokens (a guess). On top of that comes the conversation so far.
- **Caching matters a lot.** Anthropic's native `cache_control` and OpenAI's automatic prefix caching make that repeated part much cheaper. Local models cost nothing per token.
- **What changes is the billing.** You pay per API token instead of through a Cursor or Copilot plan.
- **No numbers for today's leads.** `lead.usage` is `async () => ({})` in session.ts (line 418), and docs/data/symcc-stats.json has no tokens per role. So today's lead cost can't be compared with numbers yet. Adding up usage in the new Sdk (step 5) would give the first real numbers.
- **Note only, not designed:** a cheaper model for "quiet" updates (news that needs no decision) might be worth it later. `LeadChoice.model` already allows a per-turn model, but a change of runtime starts a new conversation.

### 6. The step plan

Each step is new code, or a new option value, with tests against a fake model server (a local HTTP server in the test that answers canned streams), so no quota is spent.

1. **The OpenAI-compatible direct Sdk.**
   - Files: `hosts/vscode/direct.ts` (new), `hosts/vscode/tests/direct.spec.ts` (new).
   - Tests: the tool loop with 2 tool calls, streamed steps, cancel during a turn, steer delivered vs `revert_to_followup`, summarize, usage summed, a 504 seen as a service error, keys scrubbed, the guard refusing a call.
   - Why it's safe: nothing imports the new file.
2. **The lead's read-only tools.**
   - Files: `hosts/vscode/direct-tools.ts` (new) and its spec.
   - Tests: refuses paths outside the project and symcc's live files; grep limits.
   - Why it's safe: new file only.
3. **Daemon option `--agents direct`.**
   - Files: `hosts/vscode/daemon.ts`, `hosts/vscode/tests/daemon.spec.ts`.
   - What it adds: a new value in `AGENT_IDS`, a providers file option, keys from the environment, and a refusal (or Cursor default) when `--worker-agents` is missing.
   - Tests: the existing daemon.spec tests stay as they are (cursor and copilot behave the same), plus a new test of one lead turn through the fake server.
   - **You can try this by hand:** `ollama serve`, then `bun hosts/vscode/daemon.ts --root <proj> --agents direct --lead-model ollama/<model> --worker-agents cursor`, type a message, and watch it wake on board news.
4. **The Anthropic Messages adapter.**
   - Files: `hosts/vscode/direct-anthropic.ts` (new) and its spec, with a fake server sending `tool_use` streams.
   - Why it's safe: new file, picked only by `type: 'anthropic'` providers under `--agents direct`.
   - **You can try this by hand** with an Anthropic key.
5. **Lead token use.**
   - Files: `hosts/vscode/session.ts` (fill in `lead.usage` from `SdkRun` results) and tests.
   - Why it's safe: today it answers `{}` for every runtime, so only the numbers change, and the existing tests prove the rest. This step is optional and could also be its own task.
6. **(Separate, from the T-1660 plan) `claude -p` workers in the daemon** through `processAgents`. It is not needed for the direct lead.

### 7. Open choices for you

1. **Hand-written vs the AI SDK.** I recommend hand-written: a small surface, no extra dependencies, and fully testable.
2. **Which API first.** I recommend OpenAI-compatible first (Ollama, vLLM, LiteLLM, OpenAI, Gemini), then native Anthropic.
3. **Where keys come from in the daemon.** I recommend environment variables per provider plus a providers file with no keys. The keychain could come later.
4. **Workers when `--agents direct` has no `--worker-agents`.** I recommend refusing with a one-line message (the least hidden behaviour).
5. **The lead's tools on a direct model.** I recommend symcc's tools plus read, list and grep only: no shell or edit for now.
6. **Should the extension get `direct` too** (provider leads without the Copilot CLI)? I recommend not yet: daemon first, then decide.

### Recommended next step

Add task step 1 (`hosts/vscode/direct.ts` with a fake-server spec). Then add step 3 with `after:` step 1, so you can try it by hand with Ollama.

## How it was found

- Read the daemon, the extension entry and the Sdk adapters in `hosts/vscode/` (`daemon.ts`, `main.ts`, `session.ts`, `lead.ts`, `sdk.ts`, `copilot.ts`, `providers.ts`, `retry.ts`, `models-config.ts`), the lead tools and guide in `engine/app/` (`tools.ts`, `manual.ts`, `symcc.ts`, `tell.ts`), `hosts/copilot/guard.ts`, `engine/process/` and [docs/clients.md](../../website/guide/clients.md).
- Measured the size of the lead tools' schema with a throwaway bun script (deleted afterwards).
- Checked package versions and sizes with `npm view`, and read the providers' own pages on OpenAI compatibility.
- No project files were changed.

Sources:
- [AI SDK loop control](https://ai-sdk.dev/docs/agents/loop-control)
- [Anthropic OpenAI SDK compatibility](https://platform.claude.com/docs/en/api/openai-sdk)
- [Gemini OpenAI compatibility](https://aistudio.google.com/docs/openai)
- Package versions and sizes from `npm view` (ai 7.1.5, @ai-sdk/openai-compatible 3.0.105, @ai-sdk/anthropic 4.0.120, @ai-sdk/gateway 4.0.167)

What could not be checked:
- I did not run any real model.
- The guide's exact token size and today's lead costs are unknown.
- I did not re-check that OpenAI chat completions with tools stays fully supported, or how Ollama tool calls behave for each model.
- The T-1679 MCP server was not merged in my copy.
