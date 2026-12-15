# Codex as the lead: a hands-on guide

*Keep the chat you like. symcc's board, parallel workers, tests and merges run behind it.*

## The idea

In symcc, the lead is just a chat that plans and decides. It turns what you ask into tasks, sets their order, and decides what to do when something fails. It doesn't do the work itself, and it doesn't own the board. It changes the board only through symcc's tools, such as `add`, `board` and `approve`.

So the lead doesn't have to be Claude Code. Any MCP client can be the lead. (MCP, the Model Context Protocol, is a standard way for a chat app to call outside tools.) What you get: you keep Codex, or another MCP client, as your chat. Behind it, symcc runs the board, workers in parallel, the checks, the tests and the merges.

[Plug in your own leader](2026-12-14-plug-in-your-own-leader.md) explains why this works. This post is the hands-on part: how to set it up with Codex, step by step.

## How it splits

There are two pieces:

- **`symcc serve`** runs the work. It starts workers, runs checks and tests, and merges. You leave it running in a terminal.
- **The MCP server** (`src/hosts/node/mcp.ts`) only talks. It gives Codex symcc's lead tools. It never drives the board.

Why two pieces? A client such as `codex exec` closes its MCP servers when its turn ends. If the MCP server ran the work, every worker would stop with it. Because only serve runs the work, a Codex turn ending never stops your workers.

Who talks to whom:

```
you  <->  Codex (the lead)
            |  MCP tools: guide, news, board, add, approve, ...
            v
        MCP server  --- reads and changes --->  the board (.symcc/)
                                                   ^
        symcc serve --- watches and drives --------+
            |
            v
        workers (claude -p), checks, tests, merges
```

serve also writes each update for the lead to `.symcc/lead-news.jsonl`. The `news` tool reads that file.

## Step by step

Below, `<symcc>` is your copy of symcc and `<project>` is the folder of the project you want to work on.

**1. Start serve.** Open a terminal (or tmux) and leave this running:

```bash
bun <symcc>/src/hosts/node/main.ts --root <project> serve
```

It prints `symcc serve: driving the board; stop it with SIGTERM or Ctrl-C`.

**2. Add the MCP server to Codex:**

```bash
codex mcp add symcc -- bun <symcc>/src/hosts/node/mcp.ts --root <project>
```

**3. Let Codex run symcc's tools.** Codex refuses every symcc tool call until the tools are approved, and `codex mcp add` has no flag for it. Add this line under `[mcp_servers.symcc]` in `~/.codex/config.toml`:

```toml
default_tools_approval_mode = "approve"
```

For a one-off run, pass it on the command line instead:

```bash
-c mcp_servers.symcc.default_tools_approval_mode="approve"
```

**4. Your first prompt.** Ask Codex to call `guide` first. It is the lead's guide: how the board works and which tools to use. Then tell it to call `news` at the start of each turn. For example:

> You are symcc's lead. Call the guide tool first. At the start of every turn, call news and pass the `last` id it gave you as `since`.

The server's own instructions say the same, but saying it once helps.

**5. Add a task.** Ask in plain words, for example "add a task to fix the broken link in the README". Codex calls `add`. serve sees the new task and starts a worker. The same goes for `approve`, `run` and a scout run: the tool answers at once ("T-5: approve sent to symcc serve; see news") and serve does the work, so a Codex turn ending never cuts a merge off.

**6. Watch it run.** Ask "what's on the board?" (Codex calls `board`) or "any news?" (Codex calls `news`). You hear when a task is done, failed, or has a question for you.

**7. Approve in review mode.** If you want to see each change before it merges, ask Codex to switch to review mode. It calls the `command` tool with name `symcc-settings` and args `mode review`. Now a finished task that passes waits as "ready for review". Look at its branch, then tell Codex to approve it (the `approve` tool) or reject it with your reason (a fresh worker redoes it).

**8. Stop.** Press Ctrl-C in the serve terminal (SIGTERM works too). serve ends its agents and puts their tasks back to "todo".

## What to expect

- **Quick pick-up.** serve starts work within about 2 seconds of a change Codex makes (T-1715), not up to 30 seconds as before.
- **News is pulled, not pushed.** The server sends a notification when news arrives, but Codex doesn't act on notifications. So the lead reads `news` at the start of each turn. Between your turns, nobody reads it.
- **Workers are still Claude.** Only the lead changes. Workers run as `claude -p`, so you still need Claude Code installed. To pick the binary or the model, pass `--claude <bin>` and `--model <model>` to `symcc serve` (step 1); the MCP server takes only `--root`.
- **Typos are refused.** Any other option, or a `--root` that isn't a folder, makes the server print one error line and exit with code 2. `main.ts` refuses unknown options too (`unknown option --file`).
- **Containers work.** serve runs agents in containers when the board's container setting has an image.
- **Not built yet:** a client that hides notifications sees news only when it calls `news`.

## Troubleshooting

**"MCP tool call requires approval, but approval policy is never."** Codex is refusing the tools. Add the `default_tools_approval_mode = "approve"` line from step 3, or pass the `-c` option.

**Tasks are added but nothing starts.** serve isn't running for that project. The tools still change the board, but nothing starts, and `news`, `board` and the server's instructions say "no `symcc serve` is running here". Start serve (step 1).

**The board looks empty, or serve never sees Codex's tasks.** The two `--root` values point at different folders. Use the same `<project>` for serve and for `codex mcp add`. In `~/.codex/config.toml`, the `--root` value is in the `args` of `[mcp_servers.symcc]`.

The full reference is in [Use symcc as an MCP server](../guide/clients.md#use-symcc-as-an-mcp-server).
