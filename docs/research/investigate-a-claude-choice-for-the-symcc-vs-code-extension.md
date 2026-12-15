# Investigate: a "claude" choice for the symcc VS Code extension's agents

Kept from task T-1429.

## Question

Can the `symcc.agents` setting of the symcc VS Code / Cursor extension get a "claude" choice, next to `cursor` and `copilot`, so the extension's agents run on Claude? If so, which way is best, what can be reused, and what are the limits?

## Answer

Yes, it can be done. The best way is the Claude Agent SDK (TypeScript), run inside symcc's own serve process as a third agent provider next to Cursor and Copilot. The provider interface is already shaped for it, and the SDK covers every point on the checklist: a check before each tool call, symcc's own tools, steering, stopping, and tokens plus cost.

The real limit is login, not code. Anthropic's SDK docs say products built on the SDK should use an API key (or Bedrock, Vertex or Foundry), not the user's Claude subscription. Rough size: 3 tasks, about 1 new file and 6 to 8 changed ones.

### 1. How the extension runs agents today

- **How it starts.** The extension (`hosts/vscode/extension/src/engine.ts`) starts the plugin's `editor/serve.mjs`, built from `hosts/vscode/main.ts`, and talks to it in JSON lines. It passes `--agents <name>` from the setting (`extension/src/extension.ts:56,66`). The setting is a free string with default `cursor` (`extension/package.json:210`).
- **The choice.** `hosts/vscode/main.ts` lists the choices in `AGENT_CHOICES` (cursor, copilot) at line 51. `sdkFor()` (lines 59-77) builds the provider: `cursorSdk()` from `sdk.ts`, or `copilotSdk()` from `copilot.ts`. Any other value is refused.
- **The interface a new provider implements** is `Sdk` in `hosts/vscode/sdk.ts`:
  - `Sdk = { name, defaultModel, create(o: SdkAgentOptions) => Promise<SdkAgent>, models?, close?, guard?, runtimeOf? }`
  - `SdkAgentOptions = { model, cwd, tools: Record<string, SdkTool>, disallowedTools, allowedTools?, settings?, guard?: SdkToolGuard }`
  - `SdkAgent = { id, send(text, {mode, model, images, onStep, force}) => Promise<SdkRun>, summarize?, close }`
  - `SdkRun = { steer?, cancel, wait() => SdkRunResult{status, result, usage, error} }`
  - `SdkStep` is what the board shows, step by step.
  - `SdkToolGuard = (call) => {deny} | {args} | undefined`
- **Shared code above the interface.** These files already work with any `Sdk`:
  - `hosts/vscode/agents.ts` `sdkAgents()`: workers, scouts and checkers, retries, the hand-back turns, follow-ups, `stopAll`.
  - `hosts/vscode/lead.ts` `leadChat()`: the lead chat.
  - `hosts/vscode/session.ts:261-328`: wiring, including the symcc tools sent to `toolCall` (line 292).
- **The guard.** Each provider has its own adapter in `hosts/vscode/guard.ts`. `copilotGuard` reuses `hosts/copilot/guard.ts`; `cursorGuard` reads the Cursor SDK's shell and edit calls. Both end up in the engine's `toolCall` and `toolCheck` (`engine/app/symcc.ts:195`).
- **Licensing precedent.** The Cursor SDK's license keeps it out of the bundle, so `hosts/vscode/sdk-fetch.ts` downloads it on first use (`build-editor.mjs:58` marks `@cursor/sdk` as external).
- **The docs.** `docs/clients.md:395-449` describes this. `docs/architecture.md:28-67` puts `hosts/vscode/` on the client side, so new code there must not be imported by the engine.

### 2. The three ways to run Claude

**A. Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`, version 0.3.336 on npm at the time) inside serve.** Recommended.

How it works: `query({prompt: AsyncIterable<SDKUserMessage>, options})` returns a `Query` stream. The SDK "runs the Claude Code binary", which ships as a platform package of about 410 MB (`@anthropic-ai/claude-agent-sdk-darwin-arm64`, unpacked size from `npm view`). The main package is about 5 MB and needs Node 18.14 or newer. Setting `pathToClaudeCodeExecutable` to the user's installed `claude` avoids the large download.

How each checklist point works with it:

- **Login.**
  - What works: `ANTHROPIC_API_KEY`, or `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX` or `CLAUDE_CODE_USE_FOUNDRY`.
  - The docs say: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."
  - The key could reuse the extension's existing "Set an API key" and secret storage, the way the Cursor key is handled (`cursorKey`), and reach the SDK through its `env` option.
- **Permissions and the tool guard.** `hooks.PreToolUse` callbacks run in our process for every tool, MCP tools included. They can answer `permissionDecision: 'deny'` with a reason, or `updatedInput` to change the call. That fits `SdkToolGuard` directly.
  - A new `claudeGuard` in `guard.ts` can reuse `editTouch()` from `hosts/claude/tools.ts:36`. It only imports a type, and it already turns Claude's Edit, Write and Bash calls into what `toolCheck` reads. This is the same check the Claude Code plugin runs.
  - The `tools` option sets the only built-in tools an agent gets (for `allowedFor`). Plain names in `disallowedTools` remove a tool, for example `Agent` and `AskUserQuestion`.
  - `settingSources: []` keeps the user's own hooks and settings out.
- **Workers in their own git worktrees.** The `cwd` option; the engine already makes the worktrees.
- **symcc's tools (the lead's tools, a worker's ask_owner, a scout's board tools).** `createSdkMcpServer({tools:[tool(...)]})` runs an MCP server inside our process, so the tools are named `mcp__symcc__<tool>` and go through the existing `onTool` / `toolCall` path.
  - Open point: the TypeScript `tool()` is documented with a Zod schema. symcc's tool lists use JSON Schema. A conversion may be needed; it was not confirmed whether TypeScript takes JSON Schema directly.
- **Questions to the owner.** Through ask_owner as above, so no new path is needed.
- **Tokens and cost.** The result message has `usage` (input, output, cache read, cache write) and `total_cost_usd`. `engine/process/claude-runner.ts` `claudeResult` already reads exactly these fields from the CLI.
  - `SdkRunResult` has no cost field today. `AgentRunEnd` does (`engine/app/symcc.ts:207`), so this is a small addition.
- **Steering, stopping and other controls.**
  - Steer: push one more user message into the streaming input.
  - Stop: `interrupt()`, then `close()`.
  - Plan turns: `setPermissionMode('plan')`.
  - Model switch: `setModel()`.
  - Model menu: `supportedModels()`.
  - Summarize: send `/compact`.
  - Open point: whether a message pushed mid-turn reaches the running turn or waits for the next one. `SdkRun.steer` expects to be told which; this was not tested.
- **Sandbox.** symcc's sandbox wraps only Cursor's shell. For Claude, either start with `runtimeOf().sandboxed = false` (the board then says "not sandboxed", as it does for own-provider models), or rewrite Bash commands through `updatedInput`. The SDK also has a `sandbox` option of its own; it was not checked.

**B. Spawning `claude -p --input-format stream-json --output-format stream-json`.** Possible, but more work for less.

- `engine/process/agents.ts` plus `claude-runner.ts`, used by the Node host, already do the one-shot version. That version has no steering, none of symcc's tools, and no check before each call: it relies on Claude's own `--allowedTools` / `--disallowedTools` rules with `dontAsk`, and the merge-time check backs that up.
- To match route A, serve would need:
  - a local MCP server for symcc's tools, passed with `--mcp-config`;
  - a PreToolUse command hook passed with `--settings` that calls back into serve (hooks don't run under `--bare`);
  - its own handling of interrupts and steering over stdin.
- That rebuilds the SDK's own protocol. Login is the same as A, since both run the same binary. Stop is SIGINT or SIGTERM. Tokens and cost come from the result line.

**C. Reusing Anthropic's Claude Code VS Code extension.** Not possible.

- The installed `anthropic.claude-code-2.1.335` lists only UI commands in its `package.json`: `claude-vscode.editor.open`, `newConversation`, `acceptProposedDiff`, `addToChat`, and so on.
- It documents only a `vscode://anthropic.claude-code/open` link. There is no documented API for other extensions.
- Its code is marked "© Anthropic PBC. All rights reserved."
- Its `activate()` was not run to check what it returns.

### 3. What can be reused

- `hosts/claude/tools.ts` `editTouch`, for the guard.
- `engine/process/claude-runner.ts`:
  - the usage and cost field names (`claudeResult`);
  - `gitDeniedRules` and `editRule`, which could be added as extra scoped `disallowedTools` rules on top of the guard;
  - `FOLLOW_UP_ALLOWED` / `FOLLOW_UP_DENIED`, for read-only follow-ups.
- Everything above `Sdk` in `hosts/vscode/` (agents.ts, lead.ts, session.ts, board, view, worktrees, retry) works unchanged.
- What does not carry over: the Node host's process runner and session (`hosts/node/`) are only needed for route B. The rest of the Claude Code host (`hosts/claude/`, `hooks/register.tsx`) is tied to Claude Code's plugin API and can't run in serve.
- One small fix: `agents.ts` `CLAUDE_MODEL_WORDS` turns `opus`, `sonnet` and `haiku` into "the default model". For Claude they should be passed through as they are.

### 4. Risks and limits

- **Subscription login.**
  - The [legal page](https://code.claude.com/docs/en/legal-and-compliance.md) says "Developers ... including those using the Agent SDK, should use API key authentication." It also says it does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription."
  - Press reports (not official, unconfirmed) quote an Anthropic engineer saying personal use of the SDK on your own subscription is fine. They also report that since 2026-04-04 subscription limits no longer cover third-party harnesses.
  - In practice the binary may just pick up the user's saved login, but symcc should not offer or advertise that. This is the owner's call.
- **License.**
  - The npm license says "SEE LICENSE IN README". The [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview.md) says use is governed by Anthropic's Commercial Terms.
  - Bundling it into `editor/serve.mjs` is doubtful, so do what Cursor's SDK does: fetch it at runtime, or load the user's install.
  - Naming rule from the same page: the menu may say "Claude Agent" or "Claude", but not "Claude Code".
- **Size.** About 410 MB per platform for the native binary, unless symcc points to the user's own `claude`.
- **Unconfirmed points.** Whether `tool()` takes JSON Schema, whether a pushed message reaches the running turn, and how the SDK's own sandbox behaves. None of these were tested.
- **Overlap.** Claude Code users already get Claude's agents today through Claude Code plus the symcc plugin, with the board in Claude Code's panel. This adds a second way, which runs against the owner's "simplify" direction.
- **A partial option that already exists.** An own "Anthropic" provider (`providers.ts` template `anthropic`) already runs Claude models with an API key, but on Copilot's runtime and harness, not Claude Code's.

### 5. Recommendation and size

Go with route A (the Agent SDK) only if API-key or cloud-provider login is acceptable. If the owner wants it on their Claude subscription, it's not worth building: keep pointing VS Code users to Claude Code plus the plugin.

About 3 tasks:

1. **A small trial in /tmp.** Run one `query()` with an in-process MCP tool that uses a JSON Schema, a PreToolUse deny, a message pushed mid-turn, `interrupt()`, and reading the result's usage and cost. This settles the open points.
2. **The provider itself.**
   - New `hosts/vscode/claude.ts` (`claudeSdk()`), following `copilot.ts`.
   - `claudeGuard` in `hosts/vscode/guard.ts`.
   - `AGENT_CHOICES` and the `sdkFor` branch in `hosts/vscode/main.ts`.
   - A cost field in `SdkRunResult` (`sdk.ts`) passed through `runEnd`, and the model-word fix, both in `agents.ts`.
   - Loading: a `sdk-fetch.ts`-style download, or the user's `claude` path; the external entry in `build-editor.mjs`.
   - Tests: a new `hosts/vscode/tests/claude.spec.ts` with a fake module, plus checks in `cursor-host.spec.ts` and the editor bundle test.
3. **Extension side and docs.**
   - Anthropic key in "Set an API key" (`extension/src/extension.ts`, `contract.ts`, `models-config.ts`; this may bump the contract number).
   - The setting text in `extension/package.json`.
   - `docs/clients.md` "The agents", and `docs/guide.md` / `site/` if the menu changes.
   - Whether the sandbox is off or wrapped for Claude.

Next step: answer the login question first (API key only, or not at all). If the answer is API key, start with the trial task.

## How it was found

The T-1429 agent read the code only; nothing in the project was changed. File and line numbers are as of that task and may have moved since.

- **Code read:** `hosts/vscode/sdk.ts`, `agents.ts`, `main.ts`, `copilot.ts`, `guard.ts`, `lead.ts`, `session.ts`, `providers.ts`, `sdk-router.ts`, `extension/package.json`, `extension/src/engine.ts`, `extension/src/extension.ts`, `engine/process/agents.ts`, `engine/process/claude-runner.ts`, `hosts/claude/tools.ts`, `hosts/node/*.ts`, `docs/clients.md:395-449`, `docs/architecture.md:28-67`.
- **Package facts:** `npm view @anthropic-ai/claude-agent-sdk`, and the `package.json` of the locally installed Claude Code VS Code extension (`anthropic.claude-code-2.1.335-darwin-arm64`).
- **Anthropic docs:**
  - [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview.md) (login note, license and terms, naming rules)
  - [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript.md) (`query`, Options, Query methods, bundled binary)
  - [Quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart.md) (login env vars)
  - [Hooks](https://code.claude.com/docs/en/agent-sdk/hooks.md) (PreToolUse deny and `updatedInput`)
  - [Custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools.md) (`createSdkMcpServer`, `mcp__server__tool` names, `tools` versus `allowedTools`)
  - [Headless / `claude -p`](https://code.claude.com/docs/en/headless.md) (stream-json, `--bare` skips hooks and the subscription login, SIGTERM and SIGINT, cost)
  - [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md)
  - [Claude Code in VS Code](https://code.claude.com/docs/en/vs-code)
- **Press on the subscription rules (not official):** [The New Stack](https://thenewstack.io/anthropic-agent-sdk-confusion), [daily.dev](https://daily.dev/posts/anthropic-clarifies-ban-on-third-party-tool-access-to-claude-vor3aub97), [Hacker News](https://news.ycombinator.com/item?id=47633568), [Engineer's Codex](https://www.engineerscodex.com/anthropic-claude-subscription-switcharoo), [MindStudio](https://www.mindstudio.ai/blog/anthropic-openclaw-ban-oauth-authentication).
