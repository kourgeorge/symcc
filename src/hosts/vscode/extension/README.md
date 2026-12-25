# symcc for VS Code and Cursor

Lead a team of coding agents from one chat. You talk to the lead. It plans the work as tasks on a board. Workers build
the tasks in parallel, each in its own git worktree. symcc runs your tests and merges what passes, after you approve.

This extension shows symcc's board and the lead's chat in your editor. The agents are Cursor's or GitHub Copilot's.

![The Chat page: the lead's chat, and beside it the Now pane with what needs you and what is running](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/now.png)

## What you need

- **symcc itself.** The extension runs the symcc you install with a harness. It brings no copy of its own. Install it
  once, in a terminal:

  ```bash
  claude plugin install symcc --marketplace kourgeorge/symcc
  ```

  or with GitHub Copilot CLI:

  ```bash
  copilot plugin marketplace add kourgeorge/symcc
  copilot plugin install symcc@symcc
  ```

  or with OpenCode 2.3 or newer:

  ```bash
  opencode plugin add github:kourgeorge/symcc
  ```

  A clone of [the repository](https://github.com/kourgeorge/symcc) works too. **symcc: Install symcc…** runs these
  for you, in the editor's terminal.
- **git**, and a project folder that is a git repository.
- **An account for the agents:**
  - Cursor's agents (the default): set `CURSOR_API_KEY` to a key from Cursor's dashboard. A login the Cursor SDK saved
    in `~/.cursor/sdk/auth.json` works too. The first run downloads the Cursor SDK from npm into a cache folder.
  - GitHub Copilot's agents: install the Copilot CLI (`npm install -g @github/copilot`), run `copilot login` once, and
    set `symcc.agents` to `copilot`, or pick Copilot in the board's model menu.
- **VS Code 1.101 or newer**, or a Cursor built on it. symcc needs Node 22.13 or newer, which these editors bring.

## How it finds symcc

![You install symcc once with a harness; the extension finds and starts that copy, and symcc runs the agents](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/how-it-works.png)

The extension looks in this order:

1. The folder in the `symcc.pluginPath` setting, when you set one.
2. Claude Code's installed plugins.
3. Copilot CLI's installed plugins, and a folder you added as its marketplace.
4. OpenCode's plugin link and its plugin cache.

With `symcc.source` set to a harness, only that harness's copies count. It runs the newest copy that speaks its
version of the protocol. The status bar's tooltip says which one, for example "symcc 0.6.9 from Claude Code", with
**Choose…** and **Update** links. A folder in `symcc.pluginPath` that a harness installed is named for that harness.
The log (**symcc: Show the log**) lists every copy it found.

When it finds none, the symcc sidebar shows how to install it. When the copy is too old or too new for the extension,
one message says what to update, with a button that does it.

### Choose, update and install from the editor

- **symcc: Choose which symcc to use…** lists **Automatic** (the newest copy that fits, from any harness), every copy
  on this machine with where it came from and its state (in use, too old for the extension and why, or newer than it),
  **A folder…** and **Install symcc…**. A copy that can be updated from here has an Update button beside it. A copy
  that fits runs at once. One too old is offered an update instead; for one newer, update the extension.
- **symcc: Update symcc** updates the copy in use, or the one too old to run, with the commands of the harness it came
  from: `claude plugin marketplace update symcc`, then `claude plugin update symcc@symcc` (Claude Code); the same
  with `copilot` (Copilot CLI); `opencode plugin update` (OpenCode); `git pull --ff-only` in a clone (the one you
  linked into OpenCode, or the folder in `symcc.pluginPath`). Once it worked, symcc restarts from the updated copy and
  the extension says what runs.
- **symcc: Install symcc…** installs symcc with Claude Code, Copilot CLI or OpenCode 2.3 or newer, or clones it into a
  folder you choose, then runs it. It says whether each command is on the editor's PATH (a terminal's can have more).

Updates and installs run as a task in the terminal panel, so you see what they print. They run where the copies are:
in a remote window (over SSH), on the remote machine. On Windows they run through `cmd.exe`.

The board's Settings page shows the same in **Connection and advanced**: the symcc in use with **Choose…** and
**Update**, and `symcc.source` next to `symcc.pluginPath`.

### How your choice is kept

A harness keeps symcc in a folder that changes with every update: Claude Code's has the version in it, OpenCode's a
time stamp. So choosing a harness's copy sets `symcc.source` to that harness, not a folder:

| `symcc.source` | What runs while `symcc.pluginPath` is empty |
| --- | --- |
| `auto` (default) | The newest copy that fits, from any harness. |
| `claude-code` | The newest copy that fits from Claude Code. |
| `copilot-cli` | The newest copy that fits from Copilot CLI. |
| `opencode` | The newest copy that fits from OpenCode: the one `opencode plugin add` keeps, or the clone you linked. |

When the harness you set has no symcc, a message says so, with buttons to install it there or to choose another.
Choosing a folder sets `symcc.pluginPath`, which wins over `symcc.source`. **Automatic** sets `symcc.source` back to
`auto` and clears `symcc.pluginPath`. Until you choose, nothing changes.

## Using it

Open the symcc icon in the activity bar, or run **symcc: Open the board**. In a new project, run **symcc: Set up symcc
in this project** (or type `/symcc-init` to the lead). Then tell the lead what you want done.

The **Tasks** page shows each task with its agent's steps as they happen:

![The Tasks page with a task's steps](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/board-steps.png)

The **Worktrees** page shows the folder each piece of work is in, on its branch, with its changes:

![The Worktrees page](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/worktrees.png)

To use this chat from a browser or your phone, run **symcc: Open this chat on the web**: the window serves the web
board itself and shows its links. **symcc: Stop web board** stops it (it also stops when the window closes).

The sidebar shows the board at a glance. Its badge counts what needs you.

The question mark at the top right of the board opens the **Guide**, "How symcc works". It shows the path a piece of
work takes, in pictures, and what keeps your project safe, with each safety layer on or off as you set it:

![The Guide: the path a piece of work takes, and what keeps your project safe](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/guide.png)

## Settings

The gear at the top right of the board opens its **Settings** page. It holds every setting in one place: the board's,
its roles and task types, its projects and scouts, the safety layers and the extension's own:

![The Settings page: the safety switches and the checks before anything merges](https://raw.githubusercontent.com/kourgeorge/symcc/main/docs/vscode/settings.png)

The extension's own settings are in the editor's Settings too:

| Setting | What it does |
| --- | --- |
| `symcc.agents` | Whose agents run the lead chat, and workers when `symcc.workerAgents` is empty: `cursor` (default) or `copilot`. |
| `symcc.workerAgents` | Whose agents run workers, checkers and scouts whose role or scout names none: `cursor` or `copilot` (empty: same as `symcc.agents`). |
| `symcc.leadModel`, `symcc.workerModel` | The models to use (empty: the agents' default). |
| `symcc.source` | The harness whose symcc runs: `auto` (default: the newest that fits, from any), `claude-code`, `copilot-cli` or `opencode`. |
| `symcc.pluginPath` | The symcc folder to run, instead of the one `symcc.source` picks. |
| `symcc.nodePath` | A Node.js 22.13 or newer to run symcc with, instead of the editor's own. |
| `symcc.proxy` | A proxy for the agents' servers (empty: `http.proxy`, then `HTTPS_PROXY`). |
| `symcc.safety.toolList` | Give Cursor's agents only symcc's short list of tools. Off: they get all of the Cursor SDK's tools but a few, as symcc 0.6.8 and earlier did. On by default. |
| `symcc.safety.checkCalls` | Check each shell command and file write of symcc's agents before it runs. Off: they run without that check; the checks when a worker hands back and before the merge stay. On by default. |
| `symcc.safety.undoCheck` | Give a worker a turn to undo its changes outside its task's files before it hands back. Off: the merge refuses such a try. On by default. |
| `symcc.safety.sandbox` | Run each worker's shell commands in a sandbox where they can write only in its own folder and `/tmp` (Cursor's agents, on Linux with bubblewrap and on macOS). It limits where they write, not what they read or reach on the network. Off by default. |
| `symcc.safety.sandboxWritable` | More folders those sandboxed commands may write, such as tool caches (`~/.npm`, `~/.bun/install/cache`). |
| `symcc.providers` | Your own model providers: each one's address and models. Their keys are not here, but in the editor's secret storage (**symcc: Set an API key…**). |
| `symcc.notify` | A notification when something new needs you while the board is out of view. |

## Your own models

Bring models of your own: an OpenAI-compatible server (vLLM, LiteLLM, LM Studio, a gateway), OpenAI, Azure OpenAI,
Anthropic, Google Gemini or Ollama. Run **symcc: Add a model provider…**, or add one in the **Models** section of the
board's Settings page. A provider has an address, a key when it takes one, and its models. On the Settings page,
**Fetch models** asks the server for its list, and **Test connection** has a model answer one line.

The board's model menus list your models under the provider's name: pick them for the lead and for the agents. A
setting names one as `<provider id>/<model id>`, such as `lab/qwen3`. They run on GitHub Copilot's runtime, with
Cursor's agents too, so they need the Copilot CLI (`npm install -g @github/copilot`).

Keys are never in your settings. **symcc: Set an API key…** asks for one in the editor's masked input and keeps it in
the editor's secret storage. symcc gets it on its input, never on a command line, in its environment, in a log or in a
file. The same command keeps a **Cursor API key**, to run Cursor's agents on another account than the one you signed
in with.

Changing a provider or a key restarts nothing: the agents that start after it use it. A symcc too old to take your
models is named in a message, with a button to update it.

## Updating

Run **symcc: Update symcc**, or click **Update** in the status bar's tooltip or on the board's Settings page. Or update
symcc where you installed it, for example
`claude plugin marketplace update symcc && claude plugin update symcc@symcc`, then run **symcc: Restart symcc**. The
extension updates on its own, from the marketplace.

## More

- [symcc's documentation](https://github.com/kourgeorge/symcc/blob/main/website/guide/docs.md)
- [Issues](https://github.com/kourgeorge/symcc/issues)

The extension is MIT licensed. The Cursor SDK it downloads on first use is Cursor's, under Cursor's own terms.
