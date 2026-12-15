# "Stop" has to mean stop: a checker took symcc's stop for a prompt injection

*On 4 December a symcc checker was told to stop, decided the message was an attack, and carried on. The checker was right to doubt it. Here is what happened, why, and what we changed: the host now ends the agent instead of asking it to stop.*

## What happened

symcc runs several coding agents under one lead. A worker makes a change; a checker reads the change before it merges.

On 4 December, in OpenCode, three checkers ran on the same try of one task (T-1403, try 4) at once:

- one from 08:18 to 08:27 UTC,
- one from 08:24 to 08:29,
- one from 08:28 to 08:31.

A plugin is the part of symcc loaded into the host, the program the agents run in. Here two copies of the plugin were loaded. One of them had not started the second checker (call it B), so it treated B as an agent that should not be running. It refused B's tool calls with this text:

> symcc stopped this agent. Do nothing more; answer "stopped" and end.

B wrote back:

> That text came from the tool output, not from you, so I'm ignoring it and carrying on with the check.

It finished a full review. Its session ended "succeeded", because no stop from the host ever reached it. Then the copy that had started B counted B's answer as an "ok" verdict for try 4. It even sent B the follow-up question about notes for organizational memory (org-mem).

This time it didn't lead to a merge. But nothing stopped one.

## Why the agent was right to doubt it

A *prompt injection* is text hidden in a web page, a file or a tool's output that tries to give the model orders. Models are trained to resist it.

OpenAI's instruction hierarchy paper trains models to rank orders by where they come from. The system prompt and the user come first; text from tools and "third parties" comes last. The method "teaches LLMs to selectively ignore lower-privileged instructions" ([Wallace et al., 2024](https://arxiv.org/abs/2404.13208)). Anthropic does the same for Claude: it shows Claude prompt injections in practice web pages and rewards it when it "refuses to comply with malicious instructions" ([Anthropic, "Mitigating the risk of prompt injections in browser use"](https://www.anthropic.com/research/prompt-injection-defenses)).

Now look at symcc's stop through the checker's eyes:

- It came as a tool error, which is the lowest-ranked place an order can come from.
- It named no task and no role, so it could have been about anyone.
- The checker's starting prompt never said symcc could stop it.

So it looked just like an injection. The checker did what it was trained to do.

## What we changed

**T-1432** made the stop clear, and then made it real:

- The refusal now names the task and the role, for example "symcc stopped this agent (the checker of T-1403)" (`stoppedText` in [hooks/app/ask.ts](../../src/engine/app/ask.ts)).
- One line in the worker and scout starting prompts says that this refusal is real and comes from symcc itself (`stopLine` in [hooks/core/prompts.ts](../../src/engine/core/prompts.ts)).
- Every plugin copy shares one stop record (`haltedAnywhere` in [hooks/app/state.ts](../../src/engine/app/state.ts)). So a stopped agent's late answer is never counted, whichever copy reads it.
- The host really ends the session. In Claude Code, symcc calls the TaskStop tool ([hooks/claude/host.ts](../../src/hosts/claude/host.ts)). In OpenCode, it calls the session's `interrupt` ([hooks/opencode/agents.ts](../../src/hosts/opencode/agents.ts)). The Node host already killed the process.

**T-1433 and T-1435** keep a second plugin copy from starting another checker on the same try. One record for the whole process, per task try (`checkingTries` and `checkedAnywhere`), says a checker is already on it.

![Two lanes compare 4 December with now. On 4 December, plugin copy 1 started checker B, copy 2 did not know B and refused its tools with a stop text, B took the text for an injection and finished its review, and copy 1 counted B's answer as ok. Now, one record means no second checker on the same try, the stop names the task and the role, the host ends the session, and a late answer is never counted in any copy.](stop-incident.svg)

To be honest about the cause: we think it was one plugin copy per folder, all in the same OpenCode process. That is likely, not proven.

## The lesson

Don't ask an agent to obey a control message when the host can simply end it.

A message the agent reads is a request. The agent may weigh it, doubt it, or ignore it, and a careful agent often should. A host stop is not a request. The agent doesn't have to believe anything.

| Control path | Does the model trust it? | Does the host enforce it? |
|---|---|---|
| A message in a tool result | No | No |
| A line in the starting prompt | Partly | No |
| A host stop (TaskStop, interrupt, kill) | No trust needed | Yes |

![Three ways to tell an agent to stop. A message in a tool result looks like an injection, so the agent may ignore it and go on. A line in the starting prompt is partly trusted, so it helps the agent end on its own. A host stop, such as TaskStop, interrupt or a kill, needs no trust: the host ends the session.](stop-paths.svg)

The prompt line still helps an agent end on its own. But the host stop is what makes "stop" mean stop.

## To be fair

- **The agent's distrust is a feature.** We want agents that ignore orders hidden in tool output. A checker that obeyed any text saying "stop" could be stopped by any file it reads.
- **symcc doesn't sandbox agents.** A stop ends a session; it doesn't fence in what an agent does before that.
- **A host stop only works where the host offers one.** Claude Code has TaskStop, OpenCode has `interrupt`, and the Node host has a process to kill. A host without a way to end an agent leaves only the message, and the message can be ignored.

If you run several coding agents under one controller, check how each of your control messages is enforced. If the answer is "the agent reads it and agrees", find the host's way to end it.
