# Probe: do symcc's agents break when Claude Code agent teams are on?

Source: task T-1260 (kept as a note by T-1265). Claude Code 2.1.332.

## Question

Claude Code has an experimental "agent teams" mode, turned on with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`. In that mode some agents start as "teammates" (separate Claude sessions that work beside the lead) instead of normal background subagents. Does this change how symcc's workers, checkers, scouts and starter behave?

## Answer

**Short answer: yes, they break.** With agent teams on in an interactive session, every named agent symcc starts becomes a teammate. That covers workers, checkers, scouts and the hidden starter. Most things still run. But the lead's chat fills with reports symcc would normally mute, and finished agents never count as ended. The smallest fix is to turn the variable off just around symcc's own starts (see "The fix" below). A quick test showed this works.

## How symcc starts agents

- All agents go through `$.agent.spawn` in `claudeAgents` (`hosts/claude/host.ts:51-75`), always with a `name`:
  - workers are named `symcc-T-n` (`engine/app/workers.ts:238`),
  - checkers get `checkerName` (`engine/app/checker.ts:79`),
  - scouts get `scoutAgentName` (`engine/app/scouts.ts:291`),
  - the starter is `symcc-starter` (`hosts/claude/host.ts:66`).
- No `isolation` is passed. The type doesn't even accept it (`AgentSpawnArgs`, `.claude-plugin/types/claude-code/index.d.ts:250`).
- Workers and checkers also pass `cwd`.
- In Claude Code 2.1.332 the teammate rule sits inside the Agent tool code, and plugin starts go through the same code. It checks: teams on, a name, not a fork, no `isolation`, no `cwd`. This was found by searching the installed program. The docs give the same rule, without the `cwd` part: a named Agent call becomes a teammate "unless the call is a fork or passes `isolation`" ([agent teams docs](https://code.claude.com/docs/en/agent-teams.md#how-claude-starts-agent-teams)).

## What was run and what it showed

A small throwaway plugin ran in an interactive `claude` 2.1.332 in a temp git repo, with agent teams on for that one process only. The owner's own settings and symcc were not loaded (`--setting-sources project`).

1. **Named starts become teammates, even with `cwd`.** A named start without `cwd` and one with `cwd` both came back with a `teammateId` and `isTeammate: true`. An unnamed start stayed a normal subagent. The `agent.spawn` event showed `cwd=undefined` for all three: `$.agent.spawn` drops the `cwd` before the rule is checked.
2. **The folder is the same with teams on or off.** All three agents ran `pwd` in the session folder, not the `cwd` given. This looks like something already true today: a symcc worker's own `pwd` is the main repo, not its worktree. Workers already rely on the prompt and full paths, so teams don't change this.
3. **Hooks still work.** `tool.call` fires inside teammates with their `agentId`, so the file guard still sees them. `turn.complete` fires with the `agentId` and the answer, so hand-backs still reach symcc.
4. **Reports are no longer muted (breaks).** A normal subagent's hand-back reaches `prompt.submit` as `<agent-message from="...">`, which symcc drops (`hooks/register.tsx:121-124,136`). A teammate's report comes as an "idle notification" that never passes `prompt.submit`. Each one showed in the chat ("Teammate @probe-a finished") and woke a new lead turn.
5. **Finished agents stay "alive" (breaks).** After a teammate's turn ends, its status is `idle`, not `completed`, and it stays in `$.agent.list()`. symcc counts anything not `completed`, `failed` or `killed` as alive (`engine/host.ts:45`). Effects:
   - Worktrees are not removed while an old idle worker of the task is listed (`engine/app/worktree.ts:328,370,379`).
   - The doctor's in-use check reads tasks as in use (`engine/app/doctor.ts:51`).
   - Waiting for stopped orphan workers runs the full 20 seconds (`engine/app/workers.ts:364`).
   - Checkers look alive (`engine/app/workers.ts:1134`).
   - The time watch's "worker gone without handing back" check never fires (`engine/app/watch.ts:222`).
6. **Idle teammates pile up.** Starting again under a taken name gives `probe-a-2`. symcc's name matching already accepts that ending. But every finished worker, checker and scout stays idle in memory and in the agent panel for the whole session.
7. **A follow-up to a finished agent still works.** `$.session.send` to an idle teammate was delivered, and a new `turn.complete` came with the same `agentId`, so the T-1244 resume path is fine. A follow-up to a normal subagent resumed it as a normal subagent, even with teams on.
8. **The starter still works.** `TaskStop` stopped it and removed it from the list, and `turn.complete` fired with reason `aborted`.
9. **The fix works.** `$.env.set('CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', '0')` before a named start gave a normal subagent. Its hand-back came as `<agent-message from="probe-off">`, the form symcc mutes. After the old value was set back, the next named start was a teammate again.

## From the docs only (not tested)

Source: [Orchestrate teams of Claude Code sessions](https://code.claude.com/docs/en/agent-teams.md).

- Teammates start in the lead's permission mode, and there are no per-teammate modes at start ([Permissions](https://code.claude.com/docs/en/agent-teams.md#permissions)). So the worker type's `permissionMode: 'acceptEdits'` (`hosts/claude/registration.ts:24`) is ignored. A worker started while the lead is in plan mode would start in plan mode.
- In-process teammates get `SendMessage` added to their tools, and the Task tools too where the session has them ([Use subagent definitions for teammates](https://code.claude.com/docs/en/agent-teams.md#use-subagent-definitions-for-teammates)).
- For an in-process teammate, the agent definition's prompt is added on top of the default system prompt instead of replacing it (same section).
- Teammates are not brought back after `/resume` ([Limitations](https://code.claude.com/docs/en/agent-teams.md#limitations)).
- Not tested: a teammate that ends on an API error, and a teammate's Bash `run_in_background` (`hosts/claude/background.ts`). The docs say a teammate's `run_in_background` request fails, with an error or by running in the foreground ([Limitations](https://code.claude.com/docs/en/agent-teams.md#limitations)).

## The fix

Turn the variable off just around symcc's own starts. This is being added in a separate task. In `claudeAgents` (`hosts/claude/host.ts:51-75`), for both `spawn` and `startTrigger`:

1. Read the variable with `$.env.get`.
2. If it is `1`, set it to `0` with `$.env.set`.
3. Call `$.agent.spawn`.
4. Put the old value back in a `finally`.

`followUp` needs nothing. Two small leftovers:

- `env.set` can answer `{ deny }` when the organization's managed settings hold the variable. Then symcc could show a notice.
- An agent the lead starts itself in that brief moment would also come out as a normal subagent. That is harmless.

The simpler option, with no code, is a docs line: "keep `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` off while using symcc". The docs also say setting it to `0` in settings turns teammates back into subagents ([Claude spawns teammates instead of subagents](https://code.claude.com/docs/en/agent-teams.md#claude-spawns-teammates-instead-of-subagents)).
