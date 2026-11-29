# Can Node, Cursor and Copilot report the lead's token usage?

Kept from task T-1294.

## Question

Can the Node, Cursor (VS Code) and Copilot hosts report how many tokens the lead used?

## Answer

Copilot: yes. Cursor: partly. Node: no.

### Copilot (`hooks/copilot/`): yes, the cheapest

- The lead is the owner's own Copilot CLI chat session, which the extension joins (`hooks/copilot/lead.ts:1-6`). Copilot writes `~/.copilot/session-state/<session-id>/events.jsonl` for each session.
- The log has a `session.usage_record` event for each model call:
  - Id: `data.usage.accounting.usageId`, plus `sequence` and `sourceSessionId`.
  - Time: the top-level `timestamp`.
  - Tokens: `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens`, plus model, cost and duration.
- `session.shutdown` has totals per model, but no times.
- Live SDK `assistant.usage` events (used in `hosts/vscode/copilot.ts:197-201`) carry `agentId` for sub-agents (`hooks/copilot/sdk.ts:86`). We did not confirm that `usage_record` marks sub-agents the same way. Filter on that, so worker calls are not counted as the lead's.
- To build it: fill `usage` in `copilotLead` (`hooks/copilot/lead.ts:33`). The extension knows its session id, so it can open that session's `events.jsonl`. About 60-80 lines, modelled on `hooks/claude/lead-usage.ts`, plus a fixture test.
- Reading the file is better than listening live, because live events miss calls from before an extension restart (such as after `/clear`).
- Risks: the log format is not a public contract. The log also holds prompts and replies, so read only the usage lines. A big log may need chunked reads (the read size limit on this host was not checked).

### Cursor / VS Code (`hosts/vscode/`): partly

- The lead is a Cursor SDK local agent that symcc runs itself (`hosts/vscode/lead.ts:1-5`), so its calls go through the SDK in our own process.
- The SDK run result has `usage` (read at `hosts/vscode/sdk.ts:134`; type `SdkUsage` at `sdk.ts:11`: input, output, cache read and cache write tokens). It is one total per turn, not per call, with no provider id or time. We could use the run's end time and our own run id. It is not confirmed that the lead's runs fill `usage`; `lead.ts` does not handle usage today.
- To build it: when each lead run ends, append `{id, atMs, tokens}` to a small file and return it from `lead.usage` (`hosts/vscode/session.ts:271`). About 40-60 lines.
- Limits: it only counts runs while symcc runs (the owner's Cursor chat outside symcc is invisible). A turn cut off by an error may give no usage.
- Result: daily totals yes, per-call no.

### Node (`hosts/node/`): no

- There is no lead model. The Node host is a CLI runner (`hosts/node/main.ts`); `lead.send` only prints `[lead] ...` (`hosts/node/host.ts:180`). Whatever model drives the CLI is invisible to symcc.
- `session.usage` only passes an optional dollar cost (`host.ts:174-177`).
- Nothing sensible to build. Keep `leadUsage` off.

## Recommended order (cheapest first)

1. Copilot: read the session log per call, filter out sub-agent calls, add a fixture test.
2. Cursor: first run one real lead turn and confirm `usage` is filled. If so, record one entry per turn.
3. Node: do nothing. Stats should say "not available on this host".

## How it was found

By reading files only, with no model calls. The findings come from local code and one real Copilot log (a single sample).

Not checked:

- Only one Copilot log: no sub-agent or multi-model log, no older versions, and no `assistant.usage` in a log file.
- The Cursor SDK was not run, so whether `usage` is filled is unconfirmed. Cursor databases (such as `~/.cursor/ai-tracking/ai-code-tracking.db`) were not opened.
- The Copilot and Cursor SDK docs online were not read.
