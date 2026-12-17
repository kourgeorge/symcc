# Research: can the extension run Claude agents (`symcc.agents: claude`)?

Kept from task T-1764.

## Question

Can the VS Code and Cursor extension run Claude's agents as a third choice next to Cursor and Copilot, so that `symcc.agents: claude` (and per role, per scout and `symcc.workerAgents`) works? Where would it plug in, how would symcc's guard and sandbox work, what about login and licensing, and is reusing `claude -p` simpler?

## Answer

### Short answer

Yes. Claude can be a third provider next to Cursor and Copilot by using the Claude Agent SDK inside serve, behind the same `Sdk` interface. Once `claude` is a known choice, mixing per role and per scout works without new code. The code is not the hard part. Login is: Anthropic's SDK docs say a third-party product must not offer claude.ai (subscription) login, so this would be API key (or Bedrock, Vertex, Foundry) only. The work is about 3 to 4 tasks.

An earlier investigation already answered most of this: T-1429, kept in [Investigate a Claude choice for the symcc VS Code extension](investigate-a-claude-choice-for-the-symcc-vs-code-extension.md). Its conclusions still hold. This note adds what has changed since (per-role mixing, `workerAgents`, the daemon, the per-runtime sandbox), settles two of its open points from the SDK's type files, and flags one new sandbox trap.

Line numbers below are from the day of the investigation (2026-12-17) and go stale fast; search for the name first.

### 1. Is it feasible? Where it plugs in, and how big

- **Where it plugs in.** A new `src/hosts/vscode/claude.ts` with `claudeSdk(): Sdk`, built like `copilot.ts`.
  - `Sdk` is at `sdk.ts:102`: `create`, `models`, `close`, `guard`, `runtimeOf`.
  - `SdkAgent.send` maps to `query()` with streaming input. `SdkRun.steer` pushes another user message, `cancel` is `interrupt()`, and `summarize` sends `/compact`.
  - Plan turns use `setPermissionMode('plan')`, and the model is set with `setModel()`.
- **The `Query` methods are all there.** They were read in the SDK's `sdk.d.ts` (version 0.3.351, the newest on npm): `interrupt`, `setPermissionMode`, `setModel`, `supportedModels`, `streamInput`.
- **Code above `Sdk` that works unchanged:** `agents.ts` `sdkAgents()`, `lead.ts`, `session.ts`, the board.
- **Files to change:**
  - `main.ts:51` `AGENT_CHOICES` (add `{id:'claude', name:'Claude'}`) and `main.ts:65` `sdkFor()` (new branch). `resolveSdk` (`main.ts:184`) only accepts ids in `AGENT_CHOICES`.
  - `daemon.ts:29` `AGENT_IDS` and its `sdkFor` (around line 149).
  - `guard.ts`: a new `claudeGuard`.
  - `sdk.ts`: an optional `cost` on `SdkRunResult` (line 16).
  - `agents.ts`: `CLAUDE_MODEL_WORDS` (line 75) currently turns `opus`/`sonnet`/`haiku` into "the default model" when there is no model list. For Claude they should pass through. Also `tokensOf` (line 223), see point 4.
  - `providers.ts:27`: add `claude` to `RESERVED`.
  - `extension/webview/settings-controls.tsx:63-64` and `:742`: the safety rows and the default-model texts name only cursor and copilot.
  - `extension/package.json:210-228`: the setting texts.
  - `website/guide/clients.md`: lines 97 and 431 say "for Claude's agents use Claude Code instead", and lines 433, 454-457, 465, 485, 657 and 696 also name only cursor and copilot.
  - Tests: a new `src/hosts/vscode/tests/claude.spec.ts` with a fake SDK module.
- **Size:** about 1 new file and 10 to 12 changed ones.

### 2. Guard and sandbox

**Guard (`checkCalls`): yes, use a `PreToolUse` hook, not `canUseTool`.**

- Anthropic's permissions page says auto-approved calls "never reach `canUseTool`", and that a `PreToolUse` hook "runs for those calls too. A hook deny applies even in `bypassPermissions` mode." ([source](https://code.claude.com/docs/en/agent-sdk/permissions.md))
- The hook can deny with a reason (`permissionDecision: 'deny'`) or change the call (`updatedInput`, in `PreToolUseHookSpecificOutput` in `sdk.d.ts`). That matches `SdkToolVerdict` (`{deny}` or `{args}`) exactly.
- `claudeGuard` would work like `cursorGuard`:
  - `toolCall(host, 'claude:<tool>', …)` first, to stop a stopped agent.
  - Then `toolCheck(host, agentId, editTouch(tool, input))`. `editTouch` is in `src/hosts/claude/tools.ts:36`, the same check the Claude Code plugin runs (`hooks/register.tsx:209-213`).
  - Refuse any tool it can't read.
  - It could also reuse `inOwnFolder` (`register.tsx:184`, T-1512) and the background-Bash handling (`noteBackground`).

**Tool list (`toolList`).**

- The SDK's `allowedTools`/`disallowedTools` take Claude's names (`Bash`, `Edit`, `Write`, `Agent`, `AskUserQuestion`, `WebSearch`, …). The tool input types are in `sdk-tools.d.ts`.
- So `disallowedFor`/`allowedFor` (`agents.ts`), which use Cursor's names, need a name map like Copilot's `COPILOT_TOOLS` (`copilot.ts:144`).
- Workers should not get `Agent`, `AskUserQuestion`, `Cron*`, `Monitor` or `ScheduleWakeup`.
- Use `settingSources: []` so the owner's own hooks and settings stay out.

**Undo check (`undoCheck`).** This is engine-side (`handBack` in `agents.ts`) and works unchanged.

**symcc's sandbox: possible, but there is a trap.**

- `agents.ts:463` gives a worker the sandbox only when `runtimeOf().sandboxed` is true (or the SDK is named "Cursor").
- The sandbox wrapper (`sandboxes.ts:174-177`) only rewrites calls whose `toolName === 'shell'` with `command`/`workingDirectory`. A Claude `Bash` call would pass through unwrapped, with no error.
- So either:
  - mark Claude `sandboxed: false` (the board then says "not sandboxed", as it does for own-provider models), or
  - have `claudeGuard` translate `Bash` to the shell shape and back, putting the folder into the command line, because Claude's `Bash` has no working-directory field.
- The SDK also has its own `sandbox` option (`Options.sandbox: SandboxSettings`, `sdk.d.ts:2485`). That would be a second sandbox design. It was not tested.
- In both cases, `main.ts:212-216` and `daemon.ts` (the `workerCursor` lines) need updating: they treat only `cursor` as sandboxable. `SDK_KEYS` (`sandboxes.ts:89`) should also hide `ANTHROPIC_API_KEY` from workers' commands.

### 3. Login and licensing

**Login.**

- The SDK overview says: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods…" ([source](https://code.claude.com/docs/en/agent-sdk/overview))
- The supported ways are `ANTHROPIC_API_KEY`, or Bedrock, Vertex or Foundry. `CLAUDE_CODE_OAUTH_TOKEN` is the subscription token, so symcc shouldn't offer it.
- The key could go in the extension's "Set an API key" store, like the Cursor key (`cursorKey`), and reach the SDK through its `env` option.
- The launched binary may quietly pick up a saved Claude login if no key is set. That is a guess, not tested. symcc shouldn't rely on it or advertise it.
- Container mode today uses `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` with `claude -p` (`container-agents.ts:17`). That is the owner running their own CLI, which is a different case from the extension offering a login.

**License.**

- The package's `LICENSE.md` reads: "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements…". The overview says use falls under Anthropic's Commercial Terms.
- So, as with Cursor's SDK, don't bundle it into `editor/serve.mjs`. Fetch it at run time with `sdk-fetch.ts` (pinned versions, sha512 checks).
- The main package is about 5.4 MB. Its peer dependencies are `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk` and `zod`, which the fetch would also need to pin.
- The native Claude binary comes as a platform package: `darwin-arm64` is about 329 MB (`npm view`, and the SDK's `manifest.json`).
- Better: point `pathToClaudeCodeExecutable` at the owner's installed `claude`, the way Copilot uses the owner's `copilot` CLI.

**Naming.** The UI may say "Claude" or "Claude Agent", but not "Claude Code" (same overview page).

### 4. Mixing per role and per scout, ask_owner, tokens, models

- **Mixing.** `agents.ts:443-463` already picks the SDK per agent: the role's or scout's `agents`, then `workerAgents`, then the lead's. Each agent gets its chosen SDK's guard (`session.ts`, `guardFor`). Once `claude` is in `AGENT_CHOICES` and `sdkFor`, `agents: claude` works per role, scout and checker, and as `symcc.workerAgents`.
- **ask_owner and symcc's tools.** `createSdkMcpServer` + `tool()` serve them from inside serve, through the existing `onTool` path.
  - T-1429's open point is settled: `tool()` takes a Zod object shape, not JSON Schema (`tool<Schema extends AnyZodRawShape>` in `sdk.d.ts`).
  - symcc's tool lists use JSON Schema, so they need converting. Zod 4.6.7, which symcc already fetches for Cursor, has `z.fromJSONSchema` (`from-json-schema.d.ts` in the Cursor SDK copy that symcc keeps in its cache folder). Not tried.
  - The tools appear to the agent as `mcp__<server>__ask_owner`, while prompts name them bare. That is probably fine, not confirmed.
- **Steering.** The types describe a "queued user message folded in mid-turn" and a `priority: 'now'|'next'|'later'` on `SDKUserMessage`. That suggests a pushed message reaches the running turn. Not tested.
- **Tokens and cost.**
  - The result message has `usage` and `total_cost_usd`; `claudeResult` in `engine/process/claude-runner.ts` already reads these fields.
  - But `tokensOf` (`agents.ts:223`) assumes cache tokens are counted inside `inputTokens` and subtracts them. Claude's `input_tokens` doesn't include them, so the adapter must add them in first, or counts come out wrong.
  - `SdkRunResult` has no `cost` yet; `AgentRunEnd` does.
  - The SDK notes `total_cost_usd` is cumulative across turns, so take the latest value and don't add them up.
- **Model lists.** `Query.supportedModels()` returns `ModelInfo` (`value`, `displayName`, `supportedEffortLevels`, …), which maps onto `SdkModelInfo`. A default model is needed, for example `sonnet`.

### 5. Is reusing `claude -p` through processAgents simpler?

It is simpler to wire, but you get much less:

- `processAgents` can't message a running agent (`engine/process/agents.ts:117` throws).
- It has none of symcc's tools, so no ask_owner (`container-agents.ts:8`).
- Its guard is fixed permission flags (`claudePermissions`), with no symcc check before each call. Only the merge-time check backs it up.
- It is a whole `Host['agents']`, not an `Sdk`, so it can't be chosen per role inside `sdkAgents`.
- It can't be the lead.
- Matching the SDK route would mean rebuilding the SDK's own protocol: an MCP config for the tools, a `--settings` hook that calls back into serve, and stdin control.

Login and licensing are the same either way (same binary), so it saves nothing there. It could serve as a quick stopgap for workers only (for example `symcc.workerAgents: claude` mapped to `claudeRunner`), but the recommendation is not to build it.

### 6. Risks, and a suggested split

**Risks:**

- **Login.** API key only means paying per token; it can't run on the owner's subscription.
- **Overlap.** Claude Code plus the plugin already gives VS Code users Claude's agents (`clients.md:97, 431`). This adds a second way, which goes against "simplify".
- **The sandbox trap** in point 2.
- **Version coupling.** SDK 0.3.351 is paired with CLI 2.1.351 (`claudeCodeVersion` in its `package.json`), but the installed `claude` was 2.1.332. Whether a newer SDK works with an older CLI was not tested.
- **Size.** About 330 MB if the binary is fetched rather than taken from the owner's install.
- **Still unconfirmed:** steering delivery, JSON Schema conversion, and the SDK's own sandbox.

**Suggested split:**

1. **Trial (investigation, in /tmp):** one `query()` with an API key, `pathToClaudeCodeExecutable` set to the installed `claude`, an in-process MCP tool built through `z.fromJSONSchema`, a `PreToolUse` deny and an `updatedInput` rewrite of a Bash command, a message pushed mid-turn, `interrupt()`, and reading `usage`/`total_cost_usd`. This settles the open points and the version question.
2. **Provider:** `claude.ts` (`claudeSdk`, loaded through `sdk-fetch.ts` or the owner's `claude`), `claudeGuard` in `guard.ts`, the tool name map, `AGENT_CHOICES`/`sdkFor` in `main.ts` and `daemon.ts`, `cost` in `SdkRunResult`, the `tokensOf` and `CLAUDE_MODEL_WORDS` fixes, `RESERVED`, Claude marked unsandboxed at first, and `claude.spec.ts`.
3. **Extension and docs:** the Anthropic key in "Set an API key" (`extension/src/extension.ts`, `contract.ts`, `models-config.ts`; may need a protocol bump), `extension/package.json` texts, `settings-controls.tsx`, `website/guide/clients.md` "The agents", and `site/` if the menu changes.
4. **Optional:** symcc's sandbox for Claude workers (translate `Bash` in the guard, add `ANTHROPIC_API_KEY` to `SDK_KEYS`), or a decision to use the SDK's own `sandbox` instead.

### Next step

The owner decides on login first. If an API key (or a cloud provider) is acceptable, start with the trial task (1). If it should run on the Claude subscription, don't build it, and keep pointing VS Code users to Claude Code plus the plugin.

## How it was found

- **Code read:** in `src/hosts/vscode/`: `sdk-router.ts`, `sdk.ts`, `copilot.ts`, `agents.ts`, `guard.ts`, `sandbox.ts`, `sandboxes.ts`, `sdk-fetch.ts`, `settings.ts`, `daemon.ts`, `main.ts`, `session.ts`, `extension/package.json`. Also `src/hosts/claude/tools.ts`, `hooks/register.tsx`, `src/engine/app/container-agents.ts`, `src/engine/process/agents.ts`, `src/engine/process/claude-runner.ts`, `src/engine/app/symcc.ts`, `website/guide/clients.md`, and the T-1429 note.
- **SDK files:** `npm view` and `npm pack @anthropic-ai/claude-agent-sdk@0.3.351` into /tmp, then reading its `sdk.d.ts`, `sdk-tools.d.ts`, `package.json`, `manifest.json` and `LICENSE.md`. The installed CLI reported `claude --version` 2.1.332.
- **Web:** [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) and [Configure permissions](https://code.claude.com/docs/en/agent-sdk/permissions.md).
- **Not done:** no live SDK session was run, since that would have spent the owner's account or key. No project files were changed.
