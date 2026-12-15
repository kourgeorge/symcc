# Plug in your own leader

*Any MCP client, or a model on your own machine, can plan the work*

The leader (the lead) is the agent that plans: it turns what you ask into tasks, sets the order, and decides what to do when something fails. It should not be locked to one app or one vendor. Now you can pick it: any MCP client can be the lead, and so can a model you run yourself, such as one in Ollama. The board, the rules and the checks stay the same.

This post explains why that works, how to set up each path, and what is still missing.

## Why the planner shouldn't be locked in

In symcc, the engine owns everything that matters: the board, the rules on files and git, the organizational memory (org-mem, the notes agents leave for each other), the checks and the merges. The lead doesn't own any of it. It changes the board only through symcc's tools, such as `add`, `change` and `board` (see [The engine, the leader, the host and the agents](2026-12-13-engine-leader-host-agents.md)).

So you can swap the lead and nothing else moves. Whatever plans the work, every task still gets its own folder, its allowed files, the checker and your tests before it merges. That gives you three things:

- **Use the agent you already like.** If you live in Codex or another MCP client, it can drive your board.
- **Keep planning on your machine.** A local model can be the lead, so your plans don't have to go to a hosted service.
- **Try a new model without risk.** A weaker lead can make worse plans, but it can't skip the checks.

## Path one: any MCP client as the lead

MCP (the Model Context Protocol) is a common way for an AI app to call tools from another program. [hosts/node/mcp.ts](../../src/hosts/node/mcp.ts) is a small MCP server that talks over stdio (plain input and output). It offers every lead tool (`board`, `add`, `settings` and the rest), plus two more: `guide`, the lead's guide, which the lead should read first, and `command`, which runs a slash command (for example name `symcc-settings`, args `mode review`).

While a client is connected, the server also runs the engine on your project: tasks start, get checked and merge, and scouts run.

To add it to Codex:

    codex mcp add symcc -- bun <symcc>/hosts/node/mcp.ts --root <project>

Other clients take a JSON line in their config:

    {"mcpServers": {"symcc": {"command": "bun", "args": ["<symcc>/hosts/node/mcp.ts", "--root", "<project>"]}}}

Here `<symcc>` is your copy of symcc and `<project>` is your project folder. If another session already drives that board (say, a Claude Code window), the server still answers tools but starts no work, and says so. The full details are in [Use symcc as an MCP server](../guide/clients.md#use-symcc-as-an-mcp-server).

## The hard part: a lead that only thinks when it gets a turn

A lead in Claude Code is woken when news arrives: a task finished, a worker has a question. An MCP client is different. It thinks only when it gets a turn, and a server can't start a turn for it.

symcc does the best the protocol allows, in two layers:

1. **A push.** Each update for the lead is sent as a `notifications/resources/updated` message for the resource `symcc://news`. This is the plainest push the [MCP resources spec](https://modelcontextprotocol.io/specification/2025-06-18/server/resources) offers: it tells a client that a resource has changed.
2. **A record you can't lose.** Every update is also kept, with an id, in `.symcc/lead-news.jsonl`. The `news` tool takes `since` (an id) and returns the updates after it, oldest first, at most 20, plus `last`, the id to pass next time. The server's instructions tell the lead to call `news` at the start of each turn and after a notification.

So even if a push is missed, nothing is lost: the next `news` call catches up.

To be fair: a client that doesn't show server notifications to its model only sees news when it calls `news`. Until then, a finished task or a worker's question just waits.

## Path two: your own model as the lead

symcc's daemon, [hosts/vscode/daemon.ts](../../src/hosts/vscode/daemon.ts), runs the engine and a lead with no editor open. With `--agents direct`, that lead runs on any OpenAI-compatible server: Ollama, LM Studio, vLLM or OpenAI itself. No Cursor or Copilot sign-in is needed for the lead.

The lead gets symcc's tools and three read-only ones: `read_file`, `list_dir` and `grep`, all inside the project. It can look at your code, but it can't change it.

With Ollama:

```sh
ollama serve
echo '[{"id":"ollama","type":"openai","baseUrl":"http://localhost:11434/v1","models":[{"id":"qwen3"}]}]' > providers.json
bun hosts/vscode/daemon.ts --root <proj> --providers providers.json --agents direct --lead-model ollama/qwen3 --worker-agents cursor
```

The workers still need to edit files, so they run on Cursor's or Copilot's agents. That is why `--worker-agents cursor` (or `copilot`) is required: without it, the daemon refuses to start. The full list of options is in [Your own model as the leader](../guide/clients.md#your-own-model-as-the-leader).

## Keys go only where you send them

A key for one provider should never reach another. So symcc reads each key from one place only: the environment variable `SYMCC_KEY_<PROVIDER ID>`, in upper case with `-` as `_`. A provider with the id `my-ollama` reads `SYMCC_KEY_MY_OLLAMA`.

`OPENAI_API_KEY` is never read, so your OpenAI key can't leak to some other server by mistake. For api.openai.com, set `SYMCC_KEY_OPENAI` (if `openai` is the provider id). The providers file holds no keys, and a key is never printed. Ollama and other local servers need none.

## Costs and limits

Both paths are new, and each has catches:

- **Each update wakes the lead.** With a hosted model, each wake is a lead turn you pay for.
- **Local models are often weaker at long plans.** Planning means many tool calls in a row, and smaller models lose track more often. A strong hosted lead is still the safer choice for hard planning.
- **Ollama can't force a tool call.** Its OpenAI endpoint supports `tools` but not `tool_choice`, so the server can't make the model pick a tool ([Ollama's OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)).
- **Your own models are for the lead only.** Workers on the daemon are Cursor's or Copilot's agents.
- **On the MCP path, workers are Claude Code processes.** The server starts them with Claude Code (`--claude <bin>` and `--model <model>` choose which). So you still need Claude Code installed for the work itself.
- **The MCP path hasn't been tried end to end with a real Codex session yet.** The server is tested on its own; a full run inside Codex is still to come.
- **A Mac that goes to sleep pauses everything.** Nothing runs until it wakes.

| Path | What plans | What runs the workers | How news arrives | What's missing |
|---|---|---|---|---|
| MCP server (`hosts/node/mcp.ts`) | Your MCP client (for example Codex) | Claude Code | A `symcc://news` notification, and the `news` tool | Clients that hide notifications see news only when they call `news`; not yet tried end to end with Codex |
| Daemon with `--agents direct` (`hosts/vscode/daemon.ts`) | Your model on an OpenAI-compatible server | Cursor's or Copilot's agents | The daemon wakes the lead itself | Own models can't be workers; local models plan less well; each wake costs a turn |

The idea is the same on both paths: the lead is a part you can swap. Pick the one that fits how you work, and let the engine keep the rules.
