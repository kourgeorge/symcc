# Clients

symcc runs inside a program you already use: Claude Code (in the terminal or VS Code), OpenCode, Copilot CLI, VS Code or Cursor through the symcc extension, any MCP client such as Codex, and it can be reached from chat apps. One section each.

## Install

Pick the program you use. Each section below has the same five parts: what you need first, the commands, how to start symcc and see the board, how to update, and the most common trouble. Every way needs **git**. On Windows that means [Git for Windows](https://git-scm.com/download/win), whose tools (`mkdir`, `rm`, `mv`, `sh`) symcc runs.

| Where you work | Whose agents | Steps |
|---|---|---|
| Claude Code in the terminal | Claude | [Install in Claude Code](#install-in-claude-code) |
| Claude Code in VS Code (the Claude Code extension) | Claude | [Install in Claude Code in VS Code](#install-in-claude-code-in-vs-code) |
| OpenCode | any model OpenCode knows | [Install in OpenCode](#install-in-opencode) |
| Copilot CLI | GitHub Copilot's | [Install in Copilot CLI](#install-in-copilot-cli) |
| VS Code or Cursor, with the symcc extension | Cursor's or GitHub Copilot's | [Install the symcc extension in VS Code or Cursor](#install-the-symcc-extension-in-vs-code-or-cursor) |
| Codex or another MCP client | Claude (`claude -p` workers) | [Use symcc as an MCP server](#use-symcc-as-an-mcp-server) |

After any of them, keep the board out of git in each project: `echo ".symcc/" >> .gitignore`.

### Install in Claude Code

- **You need first:** Claude Code (symcc is built and tested with **2.1.319**; `claude --version` tells you yours) and git. There is no build step.
- **Commands** (in any folder):

  ```bash
  claude plugin install symcc --marketplace kourgeorge/symcc
  ```

  To try it from a clone instead, with nothing installed, see [the reference](reference.md#install-other-ways-and-fixes).
- **Start it and see the board:** `cd` into your project and run `claude`. Type `/symcc-init` once in the folder you want the board in; it makes the board and opens the panel. Later, `/symcc` opens the board again.
- **Update** (then start Claude Code again): type `/symcc-update` in Claude Code, or run:

  ```bash
  claude plugin marketplace update symcc && claude plugin update symcc@symcc
  ```

- **Common trouble:** no panel? The terminal is too narrow: make it wider, or run `/symcc`. More fixes: [Troubleshooting](reference.md#troubleshooting).

### Install in Claude Code in VS Code

Use this to run Claude's agents inside VS Code. You need only the Claude Code extension and the symcc plugin; you do **not** need the symcc editor extension.

- **You need first:** VS Code with Anthropic's Claude Code extension, the `claude` command (Claude Code itself) and git. The extension runs the real Claude Code, so it loads the same plugins as the `claude` command.
- **Commands** (in VS Code's terminal, in any folder):

  ```bash
  claude plugin install symcc --marketplace kourgeorge/symcc
  ```

- **Start it and see the board:** open your project folder in VS Code, open the Claude Code panel, and type `/symcc-init` once (later, `/symcc`). The board there is clicked, not typed: see [In VS Code](#in-vs-code).
- **Update:** type `/symcc-update`, or the same as in the terminal, `claude plugin marketplace update symcc && claude plugin update symcc@symcc`, then reload the VS Code window.
- **Common trouble:** `/symcc` is unknown? The plugin was installed after the panel started: reload the window (**Developer: Reload Window**).

### Install in OpenCode

- **You need first:** OpenCode **2.3 or newer** and git. Homebrew's `opencode` is the old 1.x line, which can't load symcc; get 2.x with `npm install -g @opencode/cli`, and check with `opencode --version`.
- **Commands:** pick **one** of the two ways.

  With no clone (in any folder):

  ```bash
  opencode plugin add github:kourgeorge/symcc
  ```

  Or from a clone (in the folder you want the clone in; the script links it into OpenCode's plugins folder):

  ```bash
  git clone https://github.com/kourgeorge/symcc && sh symcc/scripts/install-opencode.sh
  ```

- **Start it and see the board:** `cd` into your project, run `opencode`, open a session and type `/symcc-init` once. The board panel opens next to the session; "symcc board" in the command palette (ctrl+p) opens or closes it later.
- **Update:** type `/symcc-update`, or run `opencode plugin update` for the first way; `git pull` in the clone for the second. Then restart OpenCode.
- **Common trouble:** "Plugin failed": check `opencode --version` says 2.3 or higher. More in [Install details in OpenCode](#install-details-in-opencode).

### Install in Copilot CLI

- **You need first:** GitHub Copilot CLI (`npm install -g @github/copilot`, then `copilot login` once) and git. symcc was tried with Copilot CLI 1.0.114.
- **Commands** (in any folder):

  ```bash
  copilot plugin marketplace add kourgeorge/symcc
  copilot plugin install symcc@symcc
  ```

- **Start it and see the board:** `cd` into your project and run `copilot --experimental` (extensions are still experimental; without it symcc does not load). Say yes when Copilot asks you to trust the folder, then type `/symcc-init` once. There is no board panel yet: `/symcc` prints the board as text in the chat.
- **Update:** type `/symcc-update`, or run:

  ```bash
  copilot plugin marketplace update symcc
  copilot plugin update symcc@symcc
  ```

- **Common trouble:** no `symcc_*` tools and no `/symcc` commands? You started Copilot without `--experimental`, or said no to the folder trust question. More in [Install details in Copilot CLI](#install-details-in-copilot-cli).

### Install the symcc extension in VS Code or Cursor

**First, choose.** The symcc editor extension runs **Cursor's** or **GitHub Copilot's** agents. If you want **Claude's** agents in VS Code, you don't need this extension: use [Claude Code in VS Code](#install-in-claude-code-in-vs-code) instead.

**Where to get it.** In VS Code, install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kourgeorge.symcc): search for symcc in the Extensions view, or run `code --install-extension kourgeorge.symcc`. Cursor's Extensions view searches Open VSX, where the extension is not yet, so in Cursor install its `.vsix` file (one file that holds the whole extension): download `symcc-<version>.vsix` from the [GitHub release](https://github.com/kourgeorge/symcc/releases) of `vscode-v<version>` when it has one, then run `cursor --install-extension <that file>`, or build the file from a clone as below.

- **You need first:**
  - symcc installed by one of the programs above (Claude Code, Copilot CLI or OpenCode), or a clone of symcc. The extension brings no symcc of its own; it finds and runs that copy. **symcc: Install symcc…** runs the install commands for you, in the editor's terminal.
  - VS Code 1.101 or newer, or a Cursor built on it.
  - git, and Node and npm only to build the file yourself.
  - For the agents, one of these. Cursor's (the `symcc.agents` setting is `"cursor"`, the default): set `CURSOR_API_KEY`, or have a saved Cursor login. GitHub Copilot's (`"symcc.agents": "copilot"`): install the Copilot CLI (`npm install -g @github/copilot`) and run `copilot login` once.
- **Build the file yourself** (only when you can't install it as above). Clone symcc if you have no clone yet (`git clone https://github.com/kourgeorge/symcc`). Then, with `<symcc clone>` being that clone's folder:

  ```bash
  cd <symcc clone>/src/hosts/vscode && npm ci
  cd extension && npm ci && npx -y @vscode/vsce@4.1.1 package --out symcc.vsix
  ```

  That writes `symcc.vsix` in `<symcc clone>/src/hosts/vscode/extension`. Install it from that same folder, or give the full path from anywhere:

  ```bash
  code --install-extension <symcc clone>/src/hosts/vscode/extension/symcc.vsix
  ```

  In Cursor, use `cursor --install-extension` with the same full path. On a Mac, don't add `--omit=optional` to `npm ci`: it leaves out esbuild's Mac program, and the build fails with "Expected 0.25.12 but got 0.21.5".
- **Start it and see the board:** open a project folder that is a git repository and click the symcc icon in the activity bar. Run **symcc: Set up symcc in this project** (or tell the lead `/symcc-init`) once.
- **Update:** the extension from the Marketplace updates on its own. **symcc: Update symcc** (or **Update** in the status bar's tooltip or on the board's Settings page) updates the symcc it runs with the program that installed it, in the editor's terminal, then restarts symcc. When a newer symcc is out (the extension looks where your copy updates from when it starts and every 6 hours), an **Update** button shows next to Settings at the top of the board and the sidebar; it says **Reload** when a newer copy is installed already and only a restart is missing. `/symcc-update` tells you when a newer symcc is out and prints the steps for an extension built from a clone (it builds nothing here): pull the clone (`git pull` in `<symcc clone>`), build and install the `.vsix` again as above, then run **symcc: Restart symcc**. When you update the symcc plugin yourself, run **symcc: Restart symcc** too.
- **Common trouble:** the sidebar says symcc is not installed? Run **symcc: Install symcc…**, or install it with one of the programs above, or point `symcc.pluginPath` at your clone, then run **symcc: Look for the installed symcc again**. The extension says symcc is too old? **Update it** in that message runs your harness's update. **symcc: Choose which symcc to use…** lists every copy on the machine, where it came from and whether the extension can run it. More in [Using symcc in VS Code and Cursor](#using-symcc-in-vs-code-and-cursor).

## Claude Code

Claude Code is where symcc started, and where it has the most: the board panel, the band above the prompt, plan mode, sounds and voice. Install it as in [Install in Claude Code](#install-in-claude-code); the [board](board.md) and [tasks](tasks.md) pages describe it.

## In VS Code

This is the board in the Claude Code extension (install it as in [Install in Claude Code in VS Code](#install-in-claude-code-in-vs-code)). In the Claude Code extension's side panel, letter keys and ↑↓ do nothing: you click a button
(or Tab to it and press Enter). So the board there has its own layout; the terminal's is
unchanged.

- **Header**: the symcc logo (the clef, in the accent color) with one line beside it: the
  name, version and folder, then the board mode as plain bold words (`⏵ auto merge`).
  When another window drives the board, one notice row (no border) says so
  ("⚠ this window follows; /symcc-drive to drive from here"); click `/symcc-drive` to drive
  from this window. Under it the counts (`● 2 doing · ● 6 to do · ● 1 waiting for you`), each
  dot in its status color. Every line wraps, never cut. The setup facts (what the mode
  means, the branch, the tests and limits) are in the Live tab's **Status** section.
- **Tabs**: one line of text: `Live`, `Tasks 20`, `Scouts 1`, `Settings`. The tab shown is
  bold; the others are links, with their counts as plain words. No bar, no pill, no rule
  under them. Click a link to switch.
- **Style**: only real actions are buttons (Approve, Retry, Save, Send, ...), with at most
  one main (primary) button on a page. Going somewhere is a link. Headings are plain bold
  words, counts are plain dim words, and there are no pills, rules or hint lines. Only the
  Tasks list's Backlog, Done and Dropped headings still fold. The labels of a label and value list share one column, 11 characters wide.
  A link in a row sits in a cell of a set width, so it never drops onto a line of its own.
- **Live tab**: plain bold headings (`Status`, `Tasks 17 backlog`, `Branches`, `Today`) with
  the count as plain dim words. Nothing folds: no chevrons. One thin dim line
  separates each section from the next (none above the first or below the last, and a hidden
  section leaves no extra line). No blank rows.
  - **Status**: one row each. Mode (`⏵ auto merge · agents 0/3 busy`, with `change` as a link
    that switches the mode), Scouts (the running ones, a link to the Scouts tab; "none running"
    otherwise), Branch (and which window drives), Tests (short, then the time limit and retries).
  - **Tasks**: what needs you first, then the running lanes, **three lines each**: the mark
    (`▶`, or `✓` for a just-merged one), the id (a link that opens the task) and the whole title
    (cut with `…` only when the panel is too narrow), then, indented under the title, the train
    drawn with real lines and the time at the right (`3m`, `#2` in the queue, `merged 3m ago`). `try 2 · 3m` shows the try
    only when it is above 1. Under it a dim numbers line (`try 1/3 · ⌀ 2.7M (1.4×median)`, as in the terminal, without the time) with the task type at the right end, lined up with the time; the type is dropped when the row is too narrow. The station names ("work check queue tests done", with "you" when
    a task waits for you) are drawn once above all the lanes, so every train lines up under
    them. There is no legend line. A waiting task hangs under its lane as one line. When nothing
    runs it says why; when all is done: "✓ All done · last merged T-93 20h ago", then **Up next
    from the backlog** with the first 3 backlog tasks (each opens its page) and "14 more in the
    backlog" (a link that opens the Tasks tab with Backlog open). The one main button, `Tell the
    lead what to do next`, puts "Next task: " in the prompt box.
  - **Branches**: one line each, no graph: the id (a link that opens the task) in a cell of a set
    width, then its figures. `main` shows its newest commit and age (`c1c1c1c · 2 min ago`), a task
    its state and `+3 commits · 1 behind`, a merged one `merged 3m ago`. A figure that does not fit
    is cut with `…`, never wrapped onto a second line.
  - **Today**: label and value rows: Results (`✓ 0 merged · ↺ 0 sent back · ✗ 0 failed`, in
    green, yellow and red), Tokens (all of today's, then who spent them, all in one color),
    Agent time (and the cost when known), Per task, Hours (the day's token bars and the busiest
    hour), Yesterday, and 7 days.
  - **Organizational memory** `2 / 60`: one line, with an `All notes` link that opens the page
    of notes.
- **Tasks**: grouped under headings (Questions for you, Waiting for you, Review, Failed), each with
  its colored mark and its count as plain dim words (`? Questions for you 2`); doing and to-do tasks follow as one
  list with no heading (the task page's
  status is plain bold words in its color too), a blank line
  between them. Each task is one line: the ID (a link), its state cell (`▶ 2m`,
  `? waiting for 5m`, `✗ failed 3m ago`, lined up in one column per group), the whole title
  (cut with `…` only when the panel is too narrow), then dim words (the task type or role, the
  try, the question or why it failed). The search box is at the top; there is no mode switch
  here (it is on Live). A task that needs you starts with a `●` and has a
  bold title. The lead's questions look the same, in the warning color. Backlog, Done and
  Dropped are folded headings (`▸ Backlog  3 `), closed until you click them. With nothing
  open the list says "All clear" and has one main button, `Tell the lead what to do next`,
  which puts "Next task: " in the prompt box (only when the box is empty).
- **Footer**: on the VS Code Tasks tab there is no mode switch (it is on Live) and no search
  box (the search is at the top of the list, filters as you type, with `Clear search` while a
  search is on). No key hints and no hint line on any page; buttons drop the key marks
  (`Back`, not `Back (b)`).
- **A task's page** reads like a card. It uses the whole panel width and wraps every line,
  never cutting it with "…". From the top: the page header (see [the task page and the scout
  page](board.md#the-task-page-and-the-scout-page)): `‹` and a `Tasks` button back to the list, the
  `‹ 2 of 6 ›` pager, the task ID and title as a heading, the state as words (the mark in its
  color, then dim words: `◆` in green, then `answered: read it`, for an answered investigation), the action buttons in their groups (one
  style, no red; the one main action, such as `Approve`, `Retry` or `Pause`, is the primary
  button; needs review a button too), no divider. A scout's page does the same: `Run now`
  is its primary button.
  What needs you comes next, each under a bold heading with its mark in its color (no box, no
  border): the **Question for you** (yellow `?`) with its answers as numbered links and a
  box for your own answer (a file request has `Allow files` and `Don't allow`); **Why it
  failed** (red `✗`); **Waiting for your files** (yellow). The Run now question and the role
  list have no box either. Only a text box you type in keeps its own frame.
  Then the sections, each under a plain bold heading: **Details**, the same labelled rows as the
  terminal and OpenCode task pages (Stages, Added, Role, Type, From, Why, Files, Into,
  After, …, Tries, Priority) as a label and value list that wraps (its labels share the 11 character column), each task it waits for a link that
  opens it; the **Branch** (the task's branch against main, as on the terminal, in the
  monospaced font); the **Answer** of an investigation; **What to do** (the details, drawn as
  Markdown); the **Changes** of a task in review (and, once merged, of a done task); **Timeline**, a list with the newest
  first (a mark on one line down the left, when it happened, then the whole line; merges in
  green, failures in red), the newest 10 with `Show all` for the rest; then one fold, closed
  until you click it, with the sum of the tries (as the Runs heading on the terminal):
  `▸ Time and cost 2 tries · 40m · 11.6k tokens`; and last the latest **Report** as Markdown:
  its first lines, with `Show all` for the rest and a button for each try.
- **Scouts**: one row per scout, with the same parts in the same order as the terminal list:
  its icon, its name (a link that opens it), how often it runs, its state (`running now`,
  `paused`, `next in 3h`, `on demand`), `last:` with the start of its last report
  (`last: found 2: …`, `last: nothing`) and its model. A row never wraps: its end is cut with
  "…" to fit. Under the list: `+ New scout`. With no scouts yet, a short how-to
  as plain text (no box) and `+ New scout` as the main button.
- **A scout's page**: the page header: `‹` and a `Scouts` button, and the pager; the name and its
  summary; when it runs, the next run, its model and the last run as plain words (no pills); buttons `Run now`
  (the main button; not while it runs), `Edit`, and `Pause` or `Resume` (`⏸ paused` beside it while paused);
  then its **Instructions** as Markdown, its **Runs** (one line per run, its time a link that opens its report), its **Results**, and its **File** (headings are plain bold text).
- **Settings**: every group is a plain bold heading (Work, Checks before merging, Workers, Board
  and alerts) with its settings under it, each on its own row. The setting names share one label
  column, and the value sits beside it. A setting with a fixed set of choices (mode, notify, checker,
  tests_with_changes, open_on_start, enabled) is a drop-down: pick a value and it is
  saved at once. Numbers are boxes: type and press `Save` (a wrong value says
  why and saves nothing). Test sets is a link row that opens the Test sets page. Under each row, one dim line says
  what the setting does (no default or range). Roles and Task types are link rows with their count
  beside them; they open their pages. No help sentence under the list, no key hints.
- **Roles and Task types**: the page title is plain bold text (not blue), then the table. Where a
  role or task type comes from and `off` are plain dim words, not pills: the table's FROM column says
  `built-in`, `changed`, `added by you` or `off`, and a task type's own page says `built-in`,
  `replaced`, `added` or `off`. Remove asks inline, with no box: the question, a `Yes, remove` button and a `Cancel`
  link on one line.

## Use symcc as an MCP server

`src/hosts/node/mcp.ts` serves symcc's lead tools over MCP (stdio), so Codex or any MCP client can be the lead. Besides every lead tool (`board`, `add`, `settings`, ...) it has `guide` (the lead's guide; read it first) and `command` (a slash command, e.g. name `symcc-settings`, args `mode review`). It works in two pieces: `symcc serve` does the work, and the MCP server only talks. The MCP server never drives the board (T-1698), because a client such as `codex exec` closes it when its turn ends, and a server that drove would stop every worker with it. With no `symcc serve` running, the tools still change the board, but nothing starts, and `news`, `board` and the server's instructions say so.

Set it up:

1. Start the work in a terminal or tmux, and leave it running:

       bun <symcc>/src/hosts/node/main.ts --root <project> serve

2. Add the talk-only server to Codex:

       codex mcp add symcc -- bun <symcc>/src/hosts/node/mcp.ts --root <project>

3. Codex refuses every symcc tool call ("MCP tool call requires approval, but approval policy is never") until the server's tools are approved. `codex mcp add` has no flag for it, so add this line under `[mcp_servers.symcc]` in `~/.codex/config.toml`:

       default_tools_approval_mode = "approve"

   For a one-off run, pass it on the command line instead: `-c mcp_servers.symcc.default_tools_approval_mode="approve"`.

Now Codex turns can come and go while the work goes on. Every tool works through the MCP server (they change the board through the normal lock); `add` creates a task that the serve session starts, checks and merges. The server starts no work itself, and closing it never touches serve's workers or its lead claim. `serve` writes each update for the lead to `.symcc/lead-news.jsonl`; the `news` tool reads that file, and the server also sends a notification when a new one appears. Codex does not act on notifications, so the lead must call `news` at the start of each turn (the server's instructions say so). Actions that run work (`approve`, Merge now, `run` and a scout run) are handed to serve the same way: the tool writes a request on the board and answers at once ("T-5: approve sent to symcc serve; see news"), serve does it, and the outcome arrives as news. With no serve running, the tool says so and sends nothing. A note-only `change` (`add_details`) to a running task and "Stop it" to a "more time?" question are handed to serve too: the note is saved in the task's details and serve sends it (or "time is up") to its own worker with no restart; if serve has no such worker or the send fails, the task restarts with the note, and the news says so. Actions that stop work (`pause`, `drop`, `ask`, a `change` that restarts a task, `settings mode paused`) only change the board; serve notices within a few seconds (its pump compares its own workers and checks with the board) and stops what no longer belongs, and the answer says so. A drop's folder is removed by serve after it has stopped the task's agents. Stop the work with Ctrl-C or SIGTERM in the serve session.

Other clients, in their JSON config (start `symcc serve` the same way):

    {"mcpServers": {"symcc": {"command": "bun", "args": ["<symcc>/src/hosts/node/mcp.ts", "--root", "<project>"]}}}

The only option is `--root`; `--claude <bin>` and `--model <model>` belong to `symcc serve`. Any other option, or a `--root` that is not a folder, makes the server print one error line and exit with code 2 before it opens a session. Logs go to stderr; stdout holds only MCP messages.

News (T-1680): each update the lead would be told is sent to the client as a `notifications/resources/updated` for the resource `symcc://news` (the plainest push the MCP spec offers; the server also answers `resources/subscribe`, but sends it to every client). It is also kept in `.symcc/lead-news.jsonl` with an id. The `news` tool, `{since?: number}`, returns the updates after that id (oldest first, at most 20) and `last`, the id to pass next time; with no `since` it returns the latest few. The server's instructions tell the lead to call `news` at the start of each turn and after a notification. Serve takes the waiting updates and writes the log, and the server watches the log file for new ids.

What is missing: a client that does not show server notifications only sees news when it calls `news`. serve runs agents in containers when the board's container setting has an image.

## Using symcc in OpenCode

symcc also runs in [OpenCode](https://opencode.ai) 2.x (2.3 or newer). The older 1.x line has a different plugin system and is not supported (`opencode --version` tells you which one you have). This is a first version: the board, the lead, workers, scouts and the guard work; a few things are missing or differ from Claude Code (see [What differs from Claude Code](#what-differs-from-claude-code)). The Claude Code plugin is not changed by any of this, and both can be used on the same project.

### Install details in OpenCode

The short steps are in [Install in OpenCode](#install-in-opencode). The details:

**What you need:** OpenCode 2.3 or newer, git, and a copy of symcc. Nothing else is installed: symcc's `opencode/` folder has no packages of its own. Its board screen (the panel and the strip above the prompt) is drawn with Solid and OpenTUI, and OpenCode's window gives those to its plugins itself, so the board uses the very same copies as OpenCode's window (two copies of Solid would not work together).

**Getting OpenCode 2.x:** install it from npm, `npm install -g @opencode/cli` (the command is still `opencode`). Homebrew's `opencode` is the old 1.x line, which has a different plugin system and can't load symcc. Run `opencode --version` to see which one is on your PATH: it should say 2.3 or higher. The install script warns when it finds an older one.

From a copy of symcc on your machine (a clone, or the folder you already work in), one command:

```bash
git clone https://github.com/kourgeorge/symcc && sh symcc/scripts/install-opencode.sh
```

The script links symcc's `opencode/` folder into OpenCode's plugins folder for you, `~/.config/opencode/plugins/symcc` (or `$XDG_CONFIG_HOME/opencode/plugins/symcc`), so OpenCode loads it in every project. Nothing is copied or downloaded and there is no build step: OpenCode runs symcc's TypeScript files as they are, so a `git pull` in that folder updates symcc (restart OpenCode after it).

- **For one project only:** `sh symcc/scripts/install-opencode.sh --project <your project>` puts the link in `<your project>/.opencode/plugins/symcc` instead. Add `.opencode/plugins/` to that project's `.gitignore`, since the link points into your own machine.
- **Check it:** start OpenCode in your project and run `opencode plugin list`. OpenCode 2.3 lists the linked folder with no ID of its own (`ID: -   VERSION: local   SOURCE: <config>/opencode/plugins/symcc`), so `symcc` shows only in the folder path.
- **If OpenCode says "Plugin failed"** for symcc's folder: check `opencode --version` first (symcc needs 2.3 or newer). The board screen's error names the package it couldn't get from OpenCode (`solid-js` or `@opentui/solid`); OpenCode's log has it (`~/.local/share/opencode/log/`). Only the board screen stops then: the lead, its tools and the workers run in OpenCode's server part, which loads on its own.
- **Remove it:** the same command with `--remove` (and `--project <folder>` if you used it).
- **Keep the board local,** as in Claude Code: `echo ".symcc/" >> .gitignore`.

**Or with OpenCode's own command,** with no clone:

```bash
opencode plugin add github:kourgeorge/symcc
```

`opencode plugin add` takes an npm package or a git address with a `package.json` at its top. symcc's repository has one at its root (it only points OpenCode at `opencode/server.ts` and `opencode/tui.ts`; it installs nothing, and the Claude Code plugin doesn't use it). This works: in a scratch run with OpenCode 2.3.2, it printed `Plugin "github:kourgeorge/symcc" installed and added to ~/.config/opencode/opencode.json`, adding `"plugins": ["github:kourgeorge/symcc"]` there, and put symcc's files in OpenCode's cache, `~/.cache/opencode/npm/git-symcc-<hash>/<number>/node_modules/symcc`. OpenCode then loaded `opencode/server.ts` from there with no "Plugin failed", and `opencode plugin list` showed `symcc  932aaf3  github:kourgeorge/symcc` (the version is the commit it fetched).

- **The first `opencode plugin list` can say "No plugins found":** it starts OpenCode's background service, which is still loading plugins then. Run it again.
- **Updates:** this copy doesn't follow `git pull`; `opencode plugin check` and `opencode plugin update` fetch a newer one. Remove it with `opencode plugin remove github:kourgeorge/symcc`.
- **Use one way, not both:** with the script's link and this entry both in place, OpenCode can load two copies of symcc (not tried).

### The lead in OpenCode

The lead is the OpenCode session you type in, in your project's folder (or a folder inside it). There is nothing to start: talk to it as you would in Claude Code ("add a dark mode toggle", "what's going on?"). symcc gives it its guide on every request, and its tools as normal OpenCode tools (`symcc_board`, `symcc_add` and so on). Board updates come into its chat as a message: a normal one waits until its turn ends, and an urgent one (a worker needs you, or its time is up) is taken in mid-turn. When one of symcc's agents ends, OpenCode also posts its own "subagent completed" message; the lead is told to act on symcc's update only.

The slash commands are the same as in Claude Code: `/symcc` (the board), `/symcc-drive`, `/symcc-settings`, `/symcc-stats`, `/symcc-disable`, `/symcc-help` and the rest. They work the same in OpenCode's terminal and in its web page (`opencode web`). A command you type answers in a normal chat message, so its full text shows in both (OpenCode would show a quieter note only as a one-line label, and the web page's compact timeline hides those). That message also starts a short lead turn, and it tells the lead no reply is needed. The board panel's own key presses (approve, pause, answer...) stay quiet: their answer is a note that doesn't wake the lead. Opening the board panel (the command palette's "symcc board", and the panel opening after `/symcc-enable`) works only in the terminal; on the web page `/symcc` shows the board as text.

symcc's board runs in OpenCode's server, not in its window. By default the window uses OpenCode's background server (`opencode --standalone` starts a private one that ends with the window), so the board and its workers can keep running after you close the window. `opencode service stop` stops the background server, and the board with it; the next start picks the board up again.

### How workers run in OpenCode

Workers, scouts and checkers are OpenCode sessions of their own. Each one is a child of the lead's session and works in its task's own folder (a git worktree, as in Claude Code). The same checks guard them: an edit outside the task's files is refused, a shell command that writes into your own copy is refused (judged by the command's text, since OpenCode can't tell which files a command writes), and an agent symcc stopped is refused anything. Stopping a worker interrupts its session.

**The model per role.** Each role picks its model in its `model:` line, as in Claude Code (the built-in roles in `src/roles/`, your own in `.symcc/roles/<name>.md`; a scout in its scout file; a checker in the `checker` role). The shared picker uses this rule: no name, `inherit` or `default` means the lead's model; an exact listed model is used; a family name (`opus`, `sonnet`, `haiku` or `fable`) picks the newest listed model in that family, preferring the lead's provider (date stamps in ids are ignored). A listed id ending in `/name` also matches. If nothing matches, it uses the lead's model or the first listed model and logs why.

- **Claude Code and Node (`symcc serve`):** have no model list, so pass the name to Claude Code as written. Claude Code knows `sonnet`, `opus` and `haiku`; other names fail at the first model call.
- **OpenCode:** uses its model list. With no role model, it uses the lead's model when known; otherwise it uses its worker, scout or checker default.
- **Cursor / VS Code:** use the SDK's model list when available.
- **Copilot:** uses its model list when available; `SYMCC_COPILOT_MODELS` mappings take precedence. With no role model, Copilot chooses its own default.

**About the Claude login.** Whether using your Claude subscription login through OpenCode's Claude Agent provider is allowed is **not settled by Anthropic**. The Agent SDK's own docs say other products may not offer a claude.ai login unless Anthropic approved it, while a Claude Code team member later said nothing changed for Agent SDK use with Max plans; nobody has said publicly whether OpenCode's provider is fine. See the notes in the [OpenCode spike](../../docs/research/opencode-spike-can-a-small-symcc-plugin-refuse-edits-start-a.md#is-the-claude-login-allowed-not-settled). Other models avoid the question: give your roles and scouts `provider/model` names (with that provider's own key). Or use symcc in Claude Code itself for Claude workers.

### The board panel and the strip

The board opens by itself in OpenCode's session panel, next to the session, the first time a session is shown, as in Claude Code at session start; turn the `open_on_start` setting off (`/symcc-settings open_on_start off`) to stop that. "symcc board" in OpenCode's command palette (ctrl+p) also opens it (run it again to close it; on OpenCode's home page, with no session open, a message says to open or start one first): the banner, then the tasks grouped as in Claude Code (Questions for you, NEEDS YOU, what runs and waits, the backlog, and Done and Dropped as counts), with the same marks, short states and times. The backlog shows its first 5 tasks and then "… N more (Enter to show all)": Enter or a click on that row lists the whole backlog. Open, Done lists today's finished tasks, then one folded row per older day ("▸ Yesterday · 6 done", "▸ Sun 15 Nov · 1 done"): Enter or a click on a day row opens or folds it. ↑/↓ (or k/j, on every page, a task's page too) move, Enter opens a task or a question, b goes back, [ and ] go to the previous and the next task (or scout) of the list on its page, Esc closes the panel. On a task in review, a approves and x rejects (it asks for the reason); on a waiting task or a question, a answers (pick a choice, or Answer… to type your own). A task's page has the same sections as Claude Code's task page, with the same headings: ▍Why it failed (a failed task), ▍Answer (an answered investigation), ▍Details, ▍Branch (its branch against main, see [the Branch section](board.md#the-branch-section)), ▍Changes (a task in review: its changed files; a done change task: the files its merge brought into main, read from the repository; a click on one shows the changes, like d), ▍What to do, ▍Timeline, ▍Runs (the sum of its tries, then each try and its agents) and ▍Report (the latest try's, read from its file when you open the page). A task whose finished work waits only for your files shows ▍⧗ Waiting for your files (in yellow) above them: which files, "commit or stash them, it merges on its own", and that r (Merge now) merges it now. A question's page starts with "Q-3 Question for you" and a dim "asked by the lead · <when>" line, then Back, the question and its choices. A long timeline or report is cut after its first lines with "… (n more lines)" (the whole report stays in its file); the mouse wheel scrolls the page. A task's and a scout's page start with the same header as in Claude Code ([the task page and the scout page](board.md#the-task-page-and-the-scout-page)), which stays at the top while the page scrolls, and its thin rule sets it apart from the text. It offers the same actions as in Claude Code, with the same keys (p pause, u resume, r retry, o move to todo, z stash to backlog, v keep as a note (a button with no key on the Claude Code board), l role, h already merged, x drop, n needs review on/off); drop asks for an optional reason and role lets you pick from the roles. Only Copy and Watch worker are not there. These are sent as slash commands in your session (`/symcc-task T-5 approve`, `/symcc-task T-5 reject <reason>`, `/symcc-task T-5 pause` and the other `/symcc-task` words, `/symcc-answer T-5 <answer>` or `Q-3 <answer>`). You can type them yourself too, and they all work in every client, `/symcc-answer` included (Claude Code, Copilot CLI, VS Code/Cursor and the Node CLI as well). You can also answer a waiting task or a question on the board (a on its page), or by telling the lead in the chat.

As in Claude Code, the panel has five tabs under the banner: Live, Tasks, Scouts, Memory and Settings (it opens on Live). l, t, s, y and c switch between them from any tab (or click a tab). Every screen has the same buttons as Claude Code's panel, and a click on one presses its key: the tab row, the list's mode (m) and search (f) buttons, Back (b) on the list pages (on a task's or scout's page, its header's `[Tasks]` or `[Scouts]`) and the buttons of a task's, scout's, role's or task type's page. The Tasks search works as in Claude Code: done and dropped tasks are found by words in their details and request too (read from their saved files while a search is on), and a task page opened from a search counts (`1 of 3`) and steps with [ and ] through only the matches. The header (banner, tabs and rule) shows only on the list pages (Tasks, Live, Scouts, Memory, Settings); an opened page has just its own buttons and text. **Live** (l) shows the same railway lanes as [the Live tab in Claude Code](board.md#live-tab), in the same sections: NEEDS YOU first (only while something waits for you), then TASKS (the lanes, with the waiting trains under them), BRANCHES and TODAY (today's numbers). The arrow keys reach the NEEDS YOU rows first, then the lanes, trains and Branches rows, and Enter (or a click) opens that row's task, question or page (there is no `w` key to watch a worker). Back (b) from a task opened on Live returns to Live, on its lane. **Memory** (y) is the Memory page, as in Claude Code: **Lead rules** first (Decide on your own, Always ask, How to work and the latest 5 changes; read-only), then **Organizational memory** (the count, the 3 newest notes and the topics with their counts): the arrow keys reach its notes and topics, Enter on a topic opens only that topic's notes, Enter on a newest note opens all notes with the cursor on it, and Enter (or a click) on the `[all]` button next to `newest` opens all notes. There, x deletes the note under the cursor after a yes (sent as `/symcc-settings orgmem delete N`), and b returns to the Memory page; b on the Memory tab returns to Tasks. **Scouts** lists each scout with how often it runs, whether it is paused or when it runs next, and its last result; Enter opens a scout's page: its instructions, its recent runs (newest first, with the tasks made from them) and its file. On it, r runs the scout now and p pauses or resumes it (sent as `/symcc-scout <name>` and `/symcc-scout <name> pause` or `resume`), and e opens "Change scout <name>", a pick list of [the scout settings every client shares](scouts.md#scouts) (How often, Cron, Model, Projects on a board with projects, Instructions, each with its value now): pick one, then pick or type the new value. It is sent as `/symcc-scout <name> every|cron|model|projects|prompt <value>` (for example `/symcc-scout <name> every 30`), and `none` clears the cron, the model (back to the session's model) or the projects (every project). The rest of the scout's file is kept, and longer instructions are easier to write in the file itself. Enter on a run shows its report, and b goes back. **Settings** shows every setting in the same groups and the same clean list as Claude Code: a row is the setting's plain name, dots, then its value ("Workers at once ..... 3", "Time per worker ..... 45 min"), and a closed group is its title with its values in short after it (on a narrow panel "▸ Work · auto · 3 at once"). Under a thin rule, the row under the cursor is explained: its name, what it does, then the name to use in `/symcc-settings`, its default and its range (a group heading shows a line about the group). Enter (or a click) changes the one under the cursor: on/off settings flip, mode, notify and tests_with_changes are picked from a list, and the rest are typed; it is sent as `/symcc-settings <name> <value>`. Under Workers, the Roles and Task types rows (with how many there are, and how many are off) open their pages, as in Claude Code: a table of the roles or task types, one line each (NAME, FROM, and for a role MODEL, WEB and WRITES, then WHAT IT'S FOR, cut to fit; the cursor's line marked `❯`), and a file that can't be read says why. Enter opens one: its description, what a role writes (`Writes: code ...`), a role's model, skills and tools, its checklist (a role) or body (a task type), a role's placeholders (the `{{placeholders}}` its checklist may use, and what each becomes), and its file. On it, o turns it off or on and r resets it to the built-in one (when you changed a built-in); these are sent as `/symcc-settings role <name> off` (or `on`, `reset`; `type <name> ...` for a task type). general, the checker role, change and investigation can't be turned off. As in Claude Code, a role's page has the shared page header (‹ [Roles], [ and ] for the role before or after it, its state such as `replaced · 1 change`, and the buttons [Edit] (e; its edit page has Save and Cancel), [Prompt] (p), [Turn off] or [Turn on] (o), [Reset to built-in] (r; it asks first) and [Remove] (d; it asks first, and only for ones you added)), then its **Changed from built-in** section; a task type's page has Back, Edit, Turn off or Turn on, Reset to built-in and Remove. The list pages have **+ New role (n)** / **+ New task type (n)**, a role's edit page has a **Writes** box that Enter switches between code and prose only (sent as `code` with the save), and the Scouts page has **+ New scout** (n). They are sent as `/symcc-settings role <name> add`, `edit <field> <value>`, `save {...}` and `remove` (the same for `type`), and `/symcc-scout <name> new <instructions>`. When the folder is a repo with no commit yet, the banner shows **Set up git (g)**, which asks for a yes and sends `/symcc-settings git setup`. When git is not installed it shows the install step and **Check again (g)** (`/symcc-settings git check`); while git is missing symcc does not try git again by itself (on a Mac, each try would bring up Apple's install pop-up), so press it after installing git. With no commits, symcc looks again every 2 minutes, so a `git init` and a first commit by hand clear the notice. Opening the panel sends nothing into the chat. A change you make in a file yourself shows in the panel at the next board change (OpenCode tells symcc of no finished edit). b goes back one page.

Above the prompt of an open session, a strip shows the header line and the questions and tasks that need you or run, as the band does in Claude Code. It is there by itself; there is nothing to turn on. Click its header line to open the board panel (click again to close it), or click a task's or question's row to open its page. While the board panel is closed, the header ends with a dim "board closed · ctrl+p or click here" when there is room (dropped first when the line is short); with the panel open the hint is gone. A board with no tasks and no questions shows just that header line while the panel is closed, so the way to open the board is always in view; with symcc turned off in this window the strip shows nothing, and with no board in the folder it says "no board here · /symcc-init".

The panel reads `.symcc/view.json` once a second; the board writes that file on every change (also when the lead's roles or task types tool changes one), with each scout's recent runs, the roles and task types, and the changed files of each task in review (a run's or a task's report is read from its own file when you open it). Plain `/symcc` prints the board as text in the chat, as in a window without the panel; `/symcc tasks` prints the short task list and `/symcc status` the Live tab as text, as in Claude Code.

**If you see no strip and no panel:** open a session first (the strip and the panel belong to a session, not to OpenCode's home page), and restart OpenCode's window after updating symcc. If the board screen can't start or draw, a red message from symcc says why, and `/plugins` lists symcc as failed with the error; the lead, its tools and the workers keep running either way.

### What differs from Claude Code

- **Cost shows 0 on subscription and free models.** OpenCode reports a cost of 0 for them, so the stats show tokens only.
- **The lead's tokens.** `/symcc-stats` with no range counts the lead session's whole total, as OpenCode tells it. A ranged one (`7d`, `T-100..T-130`) counts each answer of the lead's session with its own tokens, at the time it finished, if it falls inside the range. OpenCode lists only the answers since the session's last compaction, so after a compaction the tokens from before it have no dates: a ranged call leaves them out and says how many there are ("from before the last compaction, not dated"), next to where the lead's tokens come from. If OpenCode can't list the answers, a ranged call leaves the lead out and says why.
- **No hooks for some things.** symcc doesn't follow OpenCode's Plan agent (there is no plan mode for it to see), it can't open the panel by itself when OpenCode starts (use the command palette's "symcc board"), and it judges a shell command only by its text. The lead asks you its questions with OpenCode's `question` tool, a form with a short header (the task id), the choices as buttons and a box for your own words; closing the form puts nothing in, and the question stays on the board; answer the same question on the board first and symcc closes the form for you ([more](tasks.md#on-opencode-the-question-form)). Workers, checkers and scouts can't use `question` (nobody watches their sessions to answer it); a worker asks with `symcc_ask_owner`, as in Claude Code.
- **Not built yet:** workers as separate `claude -p` or `codex exec` processes.
- **When OpenCode stops.** OpenCode 2.3 lets symcc clean up when its server is stopped normally (also with Ctrl-C or `kill`), so the next start, in OpenCode or in Claude Code, drives the board at once. If it was killed hard or crashed, `.symcc/lead.json` stays behind; the next start then follows until that file is 3 minutes old, and takes over by itself, as after a Claude Code crash.

### How it works inside

- **One copy runs the board.** OpenCode starts the plugin once for each folder a session works in, workers' folders too. Only the copy for the project's main folder runs symcc's engine: it takes the lead (`.symcc/lead.json`, the same lock as in Claude Code), starts the timers and seeds the scouts. The copies in workers' folders only guard. If two copies point at the same real folder (on macOS, `/tmp/...` and `/private/tmp/...`), the first one runs the board and the other takes over when the first is unloaded.
- **Edits are guarded** through OpenCode's permission check, with symcc's usual checks. A tool-call hook stays behind it as a backstop: it reads OpenCode 2.3's own tools that change files (`edit` and `write` with a `path`, `patch` with its patch text, and `shell` with its command and folder), plus a `multiedit` tool if a plugin adds one. So far these refusals are covered by symcc's tests with a stand-in for OpenCode's session API; a check in a real OpenCode run (a worker's folder copy refusing an edit outside its files, and a real `patch` call) is still to be done.
- **Starting a worker.** symcc makes the session a child of the lead's (the last session in your project folder you typed in), moves it into its task's folder and waits until OpenCode shows it there (a child session first opens in its parent's folder), and only then gives it its prompt, once the board names it, so the guard in that folder knows it. When it ends, symcc reads its final answer and its tokens.
- **The lead** is never a child session or one of symcc's own. symcc remembers it for the project while OpenCode runs, also across plugin reloads. As in Claude Code, reports close together go in one update, your own board actions wait as "Meanwhile" lines, and starting a worker sends nothing. An update sent before you have typed anywhere waits for your first prompt.
- **Tools per session.** Each session is offered only what it may use: a worker only `symcc_ask_owner`, a scout or a checker only `symcc_board` and `symcc_stats`; a call of anything else is refused. The tools are normal OpenCode tools, not hidden in OpenCode's Code Mode. A command's answer meant only for you comes as a normal chat message (it starts a short lead turn), or, for a board panel key press, as a note that doesn't wake the model. Where the TUI part doesn't take `/symcc`, `/symcc-help` leaves out the Claude panel's keys and lines.
- **The panel** runs in OpenCode's TUI, apart from the server part, so it draws from `.symcc/view.json`. It takes Solid and OpenTUI from OpenCode: OpenCode 2.3 swaps the plain names `solid-js` and `@opentui/solid` in a plugin's files for its own copies, so `opencode/tui.ts` writes them out in its `import()` calls (a name kept in a variable isn't swapped and fails with "Cannot find package 'solid-js'"), and `loadTuiRuntime` in `src/hosts/opencode/tui.ts` gives an error naming the package when one is missing.

The code is in `src/hosts/opencode/` and `opencode/`; `sh scripts/test-opencode-host.sh` runs its tests (with a stand-in for OpenCode; OpenCode itself is not needed).

## Using symcc in Copilot CLI

symcc also runs in [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) as an extension (tried with Copilot CLI 1.0.114). This is a first version: the lead's tools, the `/symcc` commands, the board as text, workers, scouts and checkers work; there is no board panel yet. The Claude Code and OpenCode plugins are not changed by it.

### Install details in Copilot CLI

The short steps are in [Install in Copilot CLI](#install-in-copilot-cli). The details:

Copilot extensions are still experimental, so start Copilot with `copilot --experimental` (or turn it on once inside Copilot with `/settings experimental on`). Without it, symcc is installed but doesn't load.

Add symcc's repository as a marketplace, then install the plugin from it:

```bash
copilot plugin marketplace add kourgeorge/symcc
copilot plugin install symcc@symcc
```

The marketplace file is `.github/plugin/marketplace.json`, and the plugin's manifest is `.github/plugin/plugin.json`. The plugin is the whole repository: its extension, `copilot/extensions/symcc/extension.mjs`, reads symcc's roles, task types and example scouts from the folders beside it. Copilot can also install straight from the repository (`copilot plugin install kourgeorge/symcc`), but it warns that such direct installs will stop working in a later release, so use the marketplace. For a local copy (a clone you work in), `copilot plugin marketplace add <folder>` works too: Copilot then loads symcc live from that folder, with nothing copied.

- **Check it:** `copilot plugin list` shows `symcc@symcc`. In a session, ask the lead to call `symcc_board`: in a folder with no board yet it answers "no symcc board in this folder · /symcc-init to create one here".
- **The first start in a folder** asks you to trust it ("Confirm folder trust"). Say yes, or Copilot loads no extension there.
- **Updates:** `copilot plugin marketplace update symcc`, then `copilot plugin update symcc@symcc`. Remove it with `copilot plugin uninstall symcc@symcc`.
- **Keep the board local,** as in Claude Code: `echo ".symcc/" >> .gitignore`.

### Show symcc's status line in Copilot's terminal

Copilot CLI can draw a status line under its prompt from a command you name. symcc ships one, `src/hosts/copilot/band.ts`, that prints the same one line Claude Code shows (for example `symcc: ⏵ auto merge · ...`). It needs [bun](https://bun.sh); plain Node can't run it.

Add this to `~/.copilot/settings.json`, with `<plugin folder>` being the folder symcc is in (your clone, or where Copilot installed it):

```json
"statusLine": { "type": "command", "command": "bun <plugin folder>/src/hosts/copilot/band.ts" }
```

The command looks for `.symcc/board.json` in the folder Copilot runs it from, then in each folder above. Outside a symcc project it prints nothing. Two optional environment variables change what it shows:

- `SYMCC_ROOT=<project folder>`: use this project when Copilot runs the command from some other folder.
- `SYMCC_SESSION=<session id>`: this window's session id. With it, a window that doesn't drive the lead shows who does. Without it, the line always says this window drives.

For example: `"command": "SYMCC_ROOT=/path/to/project bun <plugin folder>/src/hosts/copilot/band.ts"`.

Limits:

- It never shows when the next scout starts ("next scout X in Nm"): those times live only inside the running symcc, not in files on disk.
- The branch comes only from a plain `.git` folder (its `.git/HEAD` file). Where `.git` is a file, as in a git worktree, no branch is shown.
- It shows in Copilot's terminal only, not in the Copilot desktop app.

### Your own model provider (BYOK)

- The `COPILOT_PROVIDER_*` and `COPILOT_MODEL` variables you start Copilot with reach symcc's workers, scouts and checkers too (each runs in a copilot process of its own, started with the extension's environment).
- Copilot keeps secret variables away from extensions. When `COPILOT_PROVIDER_API_KEY` or `COPILOT_PROVIDER_BEARER_TOKEN` is set, Copilot asks once whether symcc may have them, so its agents can use your provider. If you say no, Copilot doesn't load symcc at all.
- A role's or scout's `model:` line is mapped by `SYMCC_COPILOT_MODELS` first when there is a match; otherwise Copilot's model list is used when available, or the name is passed as written. For example, set `SYMCC_COPILOT_MODELS="sonnet=<id>,haiku=<id>"` to map symcc's names to your own model ids. With no `model:` line, Copilot picks the model (or uses `COPILOT_MODEL`).

### What works and what doesn't yet

- **Works:** the lead's tools (`symcc_board`, `symcc_add` and the rest), board updates that wake the lead (a normal one when it is idle or at the end of its turn, an urgent one at its next tool call), workers, scouts and checkers as Copilot sessions of their own, each in its task's worktree with symcc's guard on its edits and shell commands.
- **No board panel:** the status line is opt-in (see [Show symcc's status line in Copilot's terminal](#show-symccs-status-line-in-copilots-terminal)). `/symcc` prints the board as text in the chat, `/symcc tasks` the short list and `/symcc status` the Live tab.
- **`copilot -p` needs `--allow-all`:** in `-p` mode there is nobody to approve an extension, so Copilot loads no extension at all, symcc included: no `symcc_*` tools and no `/symcc` commands. It prints "Denied, no one to approve extension permission (plugin:symcc:symcc)". Add `--allow-all` (or `--allow-all-tools`), for example `copilot --experimental --allow-all -p "Call the symcc_board tool"`; then the tools work. Even then, a `/symcc ...` prompt in `-p` goes to the model as plain text, so ask the lead in words ("show the board"). The interactive CLI needs neither.
- **After `/clear`** Copilot restarts the extension; the board and the lead's lock are on disk, so symcc picks up where it was.
- **Check that a worker's shell runs in its worktree:** symcc rewrites each of an agent's shell commands to run from the agent's own folder. A worker told to run `cd / ; pwd` should still print its worktree's path (`.symcc/worktrees/T-n`), not `/`.

### Building the extension

Copilot runs one JavaScript file per extension, so symcc's TypeScript is bundled: `sh scripts/build-copilot.sh` builds `copilot/entry.ts` (which gives the Node parts and the Copilot SDK to `src/hosts/copilot/`) into `copilot/extensions/symcc/extension.mjs`. The SDK (`@microsoft/copilot-sdk` and `@microsoft/copilot-sdk/extension`) is left out of the bundle: Copilot gives it to every extension. The built file is committed, since an install from GitHub copies the repository as it is and runs no build step. So rebuild it after engine changes, before a release: `sh scripts/build-copilot.sh --check` says whether the committed file is out of date. `sh src/tests/copilot-bundle.sh` builds it into a scratch folder, runs it against a stand-in SDK, and checks the manifest and the marketplace file. The manifest's `"hooks": "copilot/hooks.json"` points Copilot at an empty hooks file; without it Copilot would read Claude Code's `hooks/hooks.json` and log "Invalid hooks config" on every start. Paths in `.github/plugin/plugin.json` are read from the repository root.

## Using symcc in VS Code and Cursor

The symcc extension (`kourgeorge.symcc`) shows the board, a sidebar and the lead's chat in VS Code or Cursor. The agents are Cursor's or GitHub Copilot's; for Claude's agents in VS Code, use [Claude Code in VS Code](#install-in-claude-code-in-vs-code) instead. The extension brings no symcc of its own: it runs the symcc you installed with Claude Code, Copilot CLI or OpenCode. Nothing changes for those harnesses.

A role's or scout's `agents:` line (`cursor` or `copilot`) is read only by this extension; every other client ignores it. In the extension, a value it doesn't have shows a status step on the agent and runs on the lead's agents. An empty value, `inherit` or `default` clears it.

![symcc in VS Code and Cursor: the extension finds and starts the symcc a harness installed, and that symcc runs the agents](../../docs/editor-extension.svg)

VS Code installs it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kourgeorge.symcc). Cursor's Extensions view searches Open VSX, where it is not yet, so Cursor installs its `.vsix` file, as in [Install the symcc extension in VS Code or Cursor](#install-the-symcc-extension-in-vs-code-or-cursor).

It needs VS Code 1.101 or newer, or a Cursor built on it: symcc needs Node 22.13 or newer, and these editors bring it. With an older editor, set `symcc.nodePath` to a Node 22.13 or newer.

### How it finds symcc

- First the folder in `symcc.pluginPath`, when you set one.
- Else the copies the harnesses installed: Claude Code's installed plugins, Copilot CLI's installed plugins and a folder you added as its marketplace, then OpenCode's plugin link and its plugin cache. With `symcc.source` set to a harness (`claude-code`, `copilot-cli` or `opencode`; `auto` by default), only that harness's copies count.
- It runs the newest copy whose editor files speak its protocol number (see [The contract and its number](../../docs/architecture.md#the-contract-and-its-number)). The status bar item's tooltip says which, for example "symcc 0.5.42 from Claude Code", with **Choose…** and **Update** links. **symcc: Show the log** lists every copy it found.
- **symcc: Choose which symcc to use…** lists **Automatic**, every copy on this machine with where it came from and whether the extension can run it, a folder, and a new install. Choosing a harness's copy sets `symcc.source` to that harness, since a harness puts each update in a new folder; choosing a folder sets `symcc.pluginPath`. The board's Settings page shows the symcc in use, with **Choose…** and **Update**.
- When it finds none, the sidebar shows **Install symcc**, the install commands, **Look again**, and **Choose the symcc folder**.
- When the copy is too old (from before symcc had editor files) or too new for the extension, one message says what to update, with a button that does it: **Update it** runs your harness's update command in the editor's terminal; for a copy newer than the extension, update the extension.

**symcc: Update symcc** restarts symcc once the update worked. After you update symcc yourself, run **symcc: Restart symcc**.

### The agents

- **Cursor's** (`"symcc.agents": "cursor"`, the default): set `CURSOR_API_KEY`, or use a login the Cursor SDK saved in `~/.cursor/sdk/auth.json`. The Cursor SDK's license keeps it out of symcc, so the first run downloads it from npm (pinned versions, each checked against its hash) into a cache folder: `~/.cache/symcc` on Linux, `~/Library/Caches/symcc` on macOS, `%LOCALAPPDATA%\symcc\Cache` on Windows. `SYMCC_CACHE` moves it, and `SYMCC_NPM_REGISTRY` names an npm mirror.
- **GitHub Copilot's** (`"symcc.agents": "copilot"`): install the Copilot CLI and run `copilot login` once (or set `GH_TOKEN`). symcc runs that CLI. If the CLI speaks another protocol than symcc's Copilot SDK, symcc says so, with the command that updates the CLI or symcc.
- **Mixing agents per role or scout:** `symcc.agents` picks the lead's SDK (and the fallback for workers); `symcc.workerAgents` (empty by default) picks a separate default SDK for workers, checkers and scouts. Each role (including `checker`, in `.symcc/roles/<name>.md`) and each scout (in `.symcc/scouts/<name>.md`) can also set its own `agents` (`cursor` or `copilot`) and `model` from the board's **Settings** page — role/scout `agents` overrides `symcc.workerAgents`, which overrides `symcc.agents`, and each worker runs with the guard and sandbox of its chosen SDK.
- You can also pick the lead's agents in the board's model menu. symcc restarts with them.
- Behind a proxy: `symcc.proxy`, else the editor's `http.proxy`, else `HTTPS_PROXY`.

### Your own models

- Add a model provider of your own with **symcc: Add a model provider…**, or in **This editor → Models** on the board's Settings page: an OpenAI-compatible server (vLLM, LiteLLM, LM Studio, a gateway), OpenAI, Azure OpenAI, Anthropic, Google Gemini or Ollama, with its address and its models. There, **Fetch models** asks the server for its list, and **Test connection** has one of its models answer a line.
- The providers are kept in `symcc.providers`, a machine setting, so a project's settings can't send your requests elsewhere. Their keys are not: **symcc: Set an API key…** (or **Set key** on the Settings page) asks in the editor's masked input and keeps each key in the editor's secret storage. symcc gets the providers and the keys on its stdin, never on its command line, in its environment, in a log or in a file.
- The board's model menus list your models under the provider's name, for the lead and for each role. A setting names one as `<provider id>/<model id>`, such as `lab/qwen3`.
- They run on GitHub Copilot's runtime, with `"symcc.agents": "cursor"` too, since the Cursor SDK takes no endpoint of your own. So they need the Copilot CLI (`npm install -g @github/copilot`), but no GitHub sign-in: without one, `"symcc.agents": "copilot"` lists only your models. symcc's sandbox wraps Cursor's agents only, so a worker on one of your models runs its shell commands without it, and the board says so.
- **Set each custom model's context window (`contextTokens`).** Leaving `contextTokens` blank leaves `maxContextWindowTokens` unset on the Copilot runtime, so Copilot cannot tell when to compact proactively before the server rejects a prompt as too long. **Fetch models** fills `contextTokens` automatically when the endpoint reports it (`max_model_len`, `context_length`, `context_window`, `inputTokenLimit`, etc.); if your server does not report it, enter the model's real context limit in **Settings → This editor → Models** (or `symcc.providers`).
- **Cursor API key**, in **symcc: Set an API key…**, runs Cursor's agents on another Cursor account than the one you signed in with.
- A change restarts nothing: the agents that start after it use it, and the running ones keep theirs. An older symcc doesn't take them, and the extension says so, with **Update it**.

### Using it

- **symcc: Set up symcc in this project** (or `/symcc-init` to the lead) creates the board. Then tell the lead what you want done.
- The panel has the Chat, Tasks, Worktrees, Scouts and Memory pages. The Chat page is the lead's chat with the Now pane beside it (Needs you, Running, Branches, Today, then one line such as "Memory: 12 rules · 58 notes" that opens the Memory page). The Memory page is what the organization learned, in two parts: **Lead rules** (how the lead works with you: Decide on your own, Always ask, How to work, and the latest 5 changes; read-only) and then **Organizational memory** (what every agent knows: its notes, topics and delete). On a phone the web board has Memory under More. Its title-bar buttons open Settings and the guide (How symcc works). The sidebar shows the board at a glance, and its badge counts what needs you.
- The Settings page has the other clients' categories, in their order: **Work**, **Checks before merging** (the checks a change passes before it merges are there too), **Workers** (**Roles** and **Task types**) and **Board and alerts**. Then come the parts only the editor has: **Projects and scouts** (**Projects**, **Scouts**) and **This editor** (**Agents**, **Models**, **Safety**, **Connection and advanced**). The contents list on the left shows them in two levels, and a click there jumps to one. The search looks through all of them. Each setting is one line: its name and what it does on the left, and its control (a dropdown, a number, a switch or a text box) on the right. A list, such as test sets, sandbox folders or providers, goes under its name, and so does every control on a narrow screen.
- On the Tasks page, a click on a task (or Enter on its row) opens the task on a page of its own in place of the list, as Claude Code's task page does. The header has `‹ Tasks` (back to the list), the task's id and title, its state, and `‹ 4 of 194 ›`: the task's place in the list, with `‹` and `›` to step to the task before and after it in the list's order and search. They show only when the task is in that list. The `[` and `]` keys step too. Under it, the task shows what it has done so far, its change size, its details (no Stages row: the Progress bar above already shows the way to the merge), branch, what to do, its timeline with who wrote each line, its checker's report and its actions. Back (`‹ Tasks`, b or Esc) returns to the list with the same search and open groups, on that task's row. A task clicked anywhere else (the Now pane, Needs you, the chat) opens its page in the Tasks tab the same way. The list ends with a folding Dependencies view, the graph of every task's dependencies whatever the search; a click on a task there opens its page too. The page updates as the task changes, and says so when the task is archived. The web board works the same.
- When another window drives the board, the header says so. **Drive here** makes this window drive it.
- Each chat message shows the tasks it is about as small chips at its top (`T-1888` `T-1895`): a board news line's own task, and every task on the board or in the archive that the message names. A click on a chip opens that task's page. The filter button next to a chip shows only the messages about that task, under a "Showing messages about T-n · Show all" bar; Show all brings the whole chat back. You can still write to the lead while the chat is filtered. Older messages get chips too.
- Every question for you also shows as a card in the chat, at the time it was asked, as Claude Code shows its question pop-up: the lead's questions and notices (Q-3) and a task's (a worker's question, a file or git command request, "more time?", a review, an investigation's answer), with the task's chip. The card has the same buttons as its row under Needs you (a pick-several question's ticks and Send picks too) and the box for your own words, and an answer there is the same as on Needs you. Once it is answered, here, on the board, in another window or by the lead, the card says "answered: …" and has no buttons (a review or "more time?" card goes instead, and the chat's board line says what happened).
- While the lead works, Enter sends your message into its running turn. Alt+Enter keeps it for after the turn. Esc or the Stop button stops the lead.
- The chat has its own commands: `/model` (pick the lead's model), `/plan` and `/agent` (the lead's mode), `/summarize` (condense the chat to free the lead's memory), `/stop` (stop the lead's turn) and `/clear` (stop the lead's turn if one runs, empty the chat and start the lead on a new conversation; the board, tasks, notes and settings stay, and board updates waiting for the lead go to the new conversation).
- A running task has Pause and Stop on its row. Stop asks first, then drops the task.
- When the agent service cuts a run off (an HTTP 504, for example), symcc sends it on after 15 seconds, 45 seconds and 2 minutes before the try fails.
- When an SDK worker hits a model's context window limit (for example `context_length_exceeded` or `prompt is too long`, distinct from transient `429`/`5xx` service or rate-limit errors), symcc compacts the worker's conversation and continues the same task in its existing worktree, keeping all edits and summing tokens across the original turn, compaction, and continuation (capped at 2 automatic compactions per turn).
  - **Provider & SDK capabilities:** Cursor SDK workers compact via `agent.summarize()`; GitHub Copilot and custom-provider workers compact via `rpc.timeline.compact()`. Compaction can still fail if the runtime does not expose compaction, if the server rejects the compaction request itself (for example on a very small window or an endpoint without `contextTokens` set), or if the task hits the limit again after 2 compactions.
  - **When compaction is unavailable or fails:** the try fails explicitly with the exact provider error (and compaction error, if any) instead of looping. The worktree and branch changes so far are kept, so **Retry** starts a fresh worker that continues safely from where the previous try stopped.
- **symcc: Message the lead** sends the lead a message from anywhere.
- The settings are `symcc.agents`, `symcc.workerAgents`, `symcc.leadModel`, `symcc.workerModel`, `symcc.source`, `symcc.pluginPath`, `symcc.nodePath`, `symcc.proxy`, `symcc.notify`, `symcc.safety.toolList`, `symcc.safety.checkCalls`, `symcc.safety.undoCheck`, `symcc.safety.sandbox`, `symcc.safety.sandboxWritable` and `symcc.providers`.
- The three switches `symcc.safety.toolList`, `symcc.safety.checkCalls` and `symcc.safety.undoCheck` are on by default. Off, Cursor's agents get all of the Cursor SDK's tools but a few (as symcc 0.6.7 did), the agents' shell commands and file writes run without symcc's check before them (the checks when a worker hands back and before the merge stay), and a worker with changes outside its task's files hands back without a turn to undo them (the merge then refuses its try). An older symcc keeps all three on, and the extension says so.
- `symcc.safety.sandbox` (off by default) runs each worker's shell commands in a sandbox where they can write only in the worker's own folder and `/tmp` (Cursor's agents, on Linux with bubblewrap and on macOS). It limits where they write, not what they read or reach on the network; where the machine has no sandbox, symcc warns the owner when it starts and the commands run as before. `symcc.safety.sandboxWritable` lists more folders they may write, such as `~/.npm`.

### Building it

The extension runs the plugin's `editor/serve.mjs` and shows its `editor/webview/`. Both are built from `src/hosts/vscode/` and committed, like the Copilot CLI extension: `sh scripts/build-editor.sh` rebuilds them, and `--check` says whether the committed files are out of date. To work on the extension, open the repository in VS Code or Cursor and press F5 (**symcc: Cursor extension**): it runs this clone's `src/hosts/vscode/dist/engine.mjs` and its own webview build. How the extension and the plugin are released: [Releasing](../../docs/releasing.md).

## Chat apps

You can also talk to the lead from a chat app instead of the terminal.

### Using symcc from Slack through DAM

DAM runs a Claude Code session from a Slack thread (one thread is one session). DAM sets
`PLATFORM_HARNESS=claude-code` everywhere in its image, terminal windows too, so that alone
is not enough: symcc treats a session as a Slack session only when it also runs through
DAM's chat program (`CLAUDE_CODE_EXECUTABLE` ends in `harness-claude`), or once a Slack
message from you has arrived in it. A DAM terminal window gets plain board updates.

What works:

- **Board news reaches Slack.** DAM only sends to Slack what the lead posts with DAM's own
  tools; a plain reply is dropped. So in a DAM session every board update (merges, failures,
  and every "needs you": a worker's question, a review, more time, an answered
  investigation) ends with a line telling the lead to post its short reply to the Slack
  thread with DAM's reply tool (or DAM's post tool when there is no thread).
- **The lead knows its job.** DAM may skip the hook that gives the lead its guide, so each
  board update there also carries a short core of it: the reply shape and the main rules.
- **Your Slack messages count as yours.** A task the lead adds after your Slack message
  links back to your words, like a message typed at the terminal.
- **A window that doesn't drive still takes tasks.** If another window drives the board,
  the lead in this one still adds, changes, drops, approves and answers tasks as usual; the
  driving window runs the workers, scouts and merges. Use /symcc-drive only when you want
  this window to run the work itself.

What doesn't work yet: while DAM's session sleeps between messages, nothing runs on its
own there: no scouts and no two-minute check. Work moves on when the next message wakes it.

### From a chat app

When you talk to the lead from a chat app (a Claude Code channel such as Telegram, Discord or
Slack), symcc notices it from your message and switches to chat mode (DAM's Slack sessions use
the same mode):

- **Your messages count as yours**, like a message typed at the terminal.
- **Board news reaches the chat.** A chat only sees what the lead sends with that chat's reply
  tool, so every board update that wants a reply (and the lead's guide) ends with a line telling
  the lead to post its short reply with the reply tool of that server (for example telegram).
- **Questions are numbered text.** The lead never opens a pop-up there (you can't see it): it asks
  in one sentence, numbers the choices and says "reply with the number or your own words".
  The question is still on the board too.
- **Short views.** The tasks list, the status, the board text and one task's page use one short
  shape there: plain lines (no columns, rules or bars), one task per line like
  `T-5 running: test, try 2, 12m: title`, "Needs you" first, the backlog only as a count, and at
  most 3,500 characters. A long text is split into pages: a "+N more" line says what is left, and when you say "more" (or "more tasks") the lead asks for the next page and posts it. For one task, `/symcc-task T-5 more` (or `page 2`) gives the next page. A long question is shortened with "…", but it always keeps every numbered choice.
- **Plain words work.** Slash commands may not reach symcc from a chat app, so the lead has the
  same views as a tool: ask "status", "tasks", "what's running" or "show T-5" and it posts the same
  text as `/symcc status`, `/symcc tasks` or `/symcc-task T-5`.
- **The board as a picture.** Ask for the board as a picture and the lead makes one web page
  (`.symcc/board.html`, no scripts or outside files, fine on a phone, light and dark) with the board tool's
  `view: "html"` and sends the file with the chat's reply tool (Telegram's reply takes files). On the
  computer, `/symcc html` writes the same page and opens it (on the web board, it answers a link that opens it in the browser).
- **Back at the terminal.** When you next type at the terminal, chat mode goes off.

## From your phone

You can check on symcc, answer its questions and steer the work from your phone today, with no
new code. symcc keeps running on your computer; the phone is only a window into it, so the
computer must stay on and the session must keep running. The ways below are ranked best first.
Nobody has tried them with symcc on a phone yet: what follows comes from the tools' docs and
symcc's code. The research behind it: [Talk to symcc from Slack](../../docs/research/investigate-talk-to-symcc-from-slack-one-bot-and-a-channel-p.md).

### 1. Claude Code Remote Control with push (recommended)

Remote Control shows your running Claude Code session in the Claude app on your phone (or at
claude.ai/code). To set it up:

1. In the session that runs symcc, run `/remote-control`. Or, to connect every session, open
   `/config` and turn on **Enable Remote Control for all sessions**.
2. In `/config`, turn on **Push when actions required**, so questions and permission prompts
   send a push to your phone.
3. On the phone, open the Claude app, tap **Code** and pick the session (a green dot means it's
   online).

What works:

- The whole chat with the lead.
- symcc's questions arrive as real questions. They stay open until you answer and send a push.
- Re-prioritizing and steering in plain words, like "make T-103 urgent" or "tell the worker on
  T-5 to look at caching".
- Probably the board panel too: symcc draws a mobile version of it, but nobody has seen it on a
  phone yet (unverified).

Limits:

- It needs a claude.ai login (Pro, Max, Team or Enterprise). It doesn't work with an API key,
  Bedrock, or an `ANTHROPIC_BASE_URL` gateway or proxy.
- One remote session per running `claude`.
- Whether plugin slash commands such as `/symcc tasks` work from the phone is unconfirmed. The
  plain words in option 2 ("status", "show T-5") work either way.

Source: [Remote Control](https://code.claude.com/docs/en/remote-control).

### 2. Claude Code Channels with Telegram or iMessage

A channel brings chat messages into your running session, and the lead answers back in the same
chat. Telegram and iMessage are official channel plugins, so they need no "dangerously" flag
(iMessage needs no bot either, only a Mac). Install the plugin, then start Claude Code with it,
for example:

    claude --channels plugin:telegram@claude-plugins-official

At your first chat message symcc switches to [chat mode](#from-a-chat-app), which gives you:

- board news posted to the chat
- numbered questions you answer with a number or your own words
- short views
- plain words: "status", "tasks", "show T-5", "more"
- the board as a picture

Limits: a bot reaches one running session, and there is no board panel. Channels are a research
preview; Team and Enterprise orgs must turn them on first.

Source: [Channels](https://code.claude.com/docs/en/channels).

### 3. Slack through a community channel plugin

There is no official Slack channel. Community projects exist, none of them checked by us:
[jeremylongshore/claude-code-slack-channel](https://github.com/jeremylongshore/claude-code-slack-channel),
[Reef-Digital/claude-code-slack](https://github.com/Reef-Digital/claude-code-slack),
[eric108lucas/claude-code-slack-channel](https://github.com/eric108lucas/claude-code-slack-channel)
and [pleaseai/claude-channels](https://github.com/pleaseai/claude-channels). Running one needs
`--dangerously-load-development-channels`, and you are trusting third-party code with your
session. Chat mode works the same as in option 2.

### 4. OpenCode: the web UI or the app

OpenCode has a built-in web UI and a phone app. Run `opencode pair --remote` and open the link
(or scan the QR code with the OpenCode app) to reach your session from anywhere. Chat with the
lead works. Source: [OpenCode web](https://opencode.ai/docs/web/).

### 5. Copilot CLI: GitHub Mobile

Start Copilot CLI with `copilot --remote` (or run `/remote on` in a session), then follow it
from GitHub Mobile or github.com. Chat with the lead works. Source:
[GitHub discussion](https://github.com/orgs/community/discussions/192947).

### 6. Fallback: SSH and tmux

Run symcc inside `tmux` on the computer, then connect from a phone terminal app (such as Blink or
Termius) with SSH and `tmux attach`. Everything works, the panel and slash commands too, but it's
hard to use on a small screen.

### 7. The web board in your phone's browser

The web board is the VS Code board in a plain browser tab, with no editor. To start it, type `/symcc-web`
in Claude Code, OpenCode, Copilot CLI or VS Code chat. It starts the board for this project in the background
(its log is `.symcc/web.log`) and answers with its links. It stops on its own when the session that started it
ends; type `/symcc-web keep` to keep it running after that (also on a board that already runs). Type
`/symcc-web` again later, even in a new session, and you get the same links; `/symcc-web stop` stops it and keeps
the link, so the next start has the same one (only New link or `serve-web --new-link` changes it, see below). Typed on
the web board itself, `/symcc-web stop` and `/symcc-update` are refused with one line, as they would close the page you
are on: run them on the computer. `/symcc-web bind` is refused there too, as the page already is a web board: run it
on the computer, in VS Code, Cursor or Claude Code. The other `/symcc-web` words (no word, `tunnel on|off`) work there. It needs Node, not bun. Which Node it uses depends on the
client:

- **VS Code and Cursor:** the editor's own Node, or the `symcc.nodePath` setting's Node when you set one.
- **Claude Code, OpenCode and Copilot CLI:** `node` from the PATH. These clients don't need Node themselves, so
  you may have none: if `/symcc-web` says "node was not found", install Node from
  [nodejs.org](https://nodejs.org), then run `/symcc-web` again.

You can also start it yourself in a terminal; `--root` defaults to the folder you run it in:

```sh
node <symcc folder>/editor/serve-web.mjs --port 8123
```

`editor/serve-web.mjs` is `src/hosts/web/serve-web.ts` built for Node; bun can run the `.ts` file as it is.

#### The `symcc web` command

For one short command with no client at all, link symcc's `bin/symcc` script into a folder on your PATH once:

```sh
ln -s <symcc folder>/bin/symcc ~/.local/bin/symcc
```

Then, from any terminal:

```sh
symcc web               # the board for the folder you are in
symcc web ~/code/app    # the board for another folder
```

It starts the web board for that folder, prints its links and opens the one for this computer
(`http://127.0.0.1:…`) in your default browser. It never opens the Wi-Fi or Cloudflare link. Ctrl-C stops it.
`--local` keeps it on this computer, `--tunnel` adds the link from anywhere for this start, and `--no-open` opens no
browser. The script finds the symcc folder by itself, through the link. It needs `node` on the PATH and says so
when there is none. `serve-web.mjs` takes the same `--open` when you run it yourself.

It prints one link for this computer (`http://127.0.0.1:8123/?token=…`) and one for each of its network
addresses (such as `http://192.168.1.5:8123/?token=…`). On a phone on the same Wi-Fi, open the
192.168… link. Each project keeps the same link from one start to the next: its token and port are saved in
`.symcc/web-link.json` (mode 0600) on the first start and used again, so a link saved on your phone keeps
working. If another program holds that port, the board takes a free one, saves it and logs one line that the
link changed. A fixed `--port` (or a token you give) is used instead of the saved one.

To shut out a phone that has the link, press **New link** in the board's Settings › Web board (or the phone's ⋯
menu), or run `serve-web --new-link`: it makes a new token on the same port and saves it, and every page with
the old link loses access. Open the newly printed link. This works on a board bound to VS Code, Cursor or Claude Code
too: it shows New link, and it takes a token `--new-link` wrote within a second. Stopping a board, any kind, never
changes its link: only New link or `--new-link` does.

Only a request with the link's token gets in, and only when it names this computer by one of its own
addresses or its hostname, so another web site can't reach the board through your browser. Still, anyone on
your network who has the link can control the board. To keep it on this computer only, add `--local`: it
then listens on 127.0.0.1 and prints just that link.

The board is plain http: the link, token and all, travels unencrypted over your network. Use it on your own
Wi-Fi. To reach it from outside, use a VPN such as [Tailscale](https://tailscale.com) and open the link with
the computer's VPN address; don't open a port on your router.

For a link that opens from any device, anywhere, with no sign-in and no account, turn on the `tunnel`
machine setting with `/symcc-web tunnel on` (`/symcc-web tunnel off` turns it off; the terminal has
`serve-web --set-tunnel on|off`), or start once with `/symcc-web --tunnel`. It needs [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
installed (`brew install cloudflared` on a Mac). Every start, `/symcc-web bind` and **symcc: Open this chat on the web**, then
also runs a Cloudflare Quick Tunnel for the board's port and adds its `https://….trycloudflare.com/?token=…`
link last, marked "(anywhere, via Cloudflare)". The board waits at most 20 s for that address; without
cloudflared it still starts on Wi-Fi and says how to install it. cloudflared stops with the board; if it
crashes it is started again and the new link is printed (or posted in the chat). Anyone with this link can
run your agents, so don't share it. To keep it safer: only that exact trycloudflare name is let in; the first
open moves the token into a Secure, HttpOnly cookie and drops it from the address bar; each wrong token waits a
little longer, and after 10 wrong tries in a minute through the tunnel that address gets 429 (opens on this
machine and Wi-Fi are never held back). Tunnel pages long-poll by themselves.
Tailscale stays an option when you'd rather not go through Cloudflare.

The page gets its updates over an event stream. Where a link can't carry one (some tunnels and proxies),
add `&poll=1` to it: the page then asks for updates with long polls instead. It also switches by itself when
the stream fails to open twice.

When symcc notifies (a task merged, or something needs you), the page plays it too, as the
[`notify` setting](board.md) says: `voice` speaks "symcc: T-3 done" in the browser, `sound N` plays a short
chime (one for done, another for needs you, per set), `off` nothing; the computer driving the board still plays
as before. A browser plays sound only after you touch the page, so the first tap or click turns it on. It plays
only while the page is on screen, not while its tab is hidden or the phone is locked, and what it missed is not
played later. **Sound on this device** (on/off, in the ⋯ menu on a phone and under Settings → Board and alerts;
on by default, kept in that browser) mutes one browser, e.g. a board open on the computer that already plays.

Pages symcc writes as files open in the browser too, on the device you're using: a task's formatted
report (**Open formatted**), and `/symcc html` (the board as one page) and `/symcc-stats html` (the stats
with charts) typed in the board's chat. Those answer an **Open** link instead of a path on the computer, and
it opens the page in a new tab. Only those pages are served (`.symcc/board.html`, `.symcc/stats.html` and
`.symcc/reports/`), with no scripts allowed; they don't need any.

#### A host of its own

The web board is a client of its own, like Claude Code, OpenCode or VS Code. It is not a window onto the
client that started it: it has its own lead chat and agents, and it keeps running when that client closes. The one exception is
`/symcc-web bind`, which shows a client's own chat instead (see the two parts after this one).

- **Its settings:** the same machine settings the VS Code extension has: lead and worker agents, lead and
  worker models, proxy, Node path and the safety switches. You change them on the web board's Settings page.
  They are kept on this computer in `~/.symcc/web-settings.json`, which is made on your first change
  (`--settings <file>` picks another file). A change restarts the web board's symcc, so the next lead turn
  uses it. Which symcc runs and editor notifications stay set in VS Code or Cursor.
- **Its agents when you set none:** the starting client's. Claude Code gives `claude`, which needs
  `ANTHROPIC_API_KEY`; with no key, the chat says so. Copilot CLI gives `copilot`. VS Code and Cursor give
  the window's `symcc.agents`. OpenCode, or a start by hand, gives Cursor's agents, and the chat says why.
  Once you pick agents in Settings, your choice wins. The page always shows the agents in use.
- **Keys:** you never type a key in the browser, because the page may travel as plain http. The agents read
  their keys from the environment the web board started in (`ANTHROPIC_API_KEY`, `CURSOR_API_KEY` or the
  Cursor sign-in, the GitHub sign-in for Copilot). Your own model providers are set in the VS Code extension.
- **Its chat** is saved in `.symcc/web/`, so it is still there after a restart.
- **Driving:** the normal lead rules apply, as between any two clients open on the same project. While
  another client drives, the web board follows. When that client is gone (no heartbeat for 3 minutes), any
  open client may take over, the web board included.

#### VS Code's own chat on the web

To continue VS Code's or Cursor's own chat from your phone, run **symcc: Open this chat on the web** from the
command palette, or type `/symcc-web bind` in the VS Code or Cursor chat (it does the same). It asks nothing: the
window serves the web board itself, for this machine and for a phone on the same Wi-Fi, and posts a **Board** note in
the chat with its links, token included, each on its own line with a **Copy** button, then **Open** and the network
warning above. If it can't (no web board in the symcc in use, or the port fails), it says so in a warning, and in the
chat too when you typed the command there. There is no second symcc:

- **Shared:** one lead, one chat and one queue. A message typed in a browser tab is yours in the panel's chat,
  and the lead's answer shows in both. A tab opened later gets the whole chat. The board, settings, agents and
  keys are the window's.
- **Questions:** while a browser tab is open, a question symcc asks first (such as removing a worktree) goes
  to the tabs too. VS Code then asks with a notice instead of a dialog. The first answer counts and later
  answers are dropped; when a tab answers first, the status bar says so (close the notice yourself).
- **When VS Code closes:** the board stops with the window, and its `.symcc/web.json` is removed. To stop it
  sooner, run **symcc: Stop web board**.
- **One board per project:** a board `/symcc-web` started is stopped first, and you are told. `/symcc-web` on a
  bound board shows its links and says it is bound to VS Code. `/symcc-web stop` never stops it: it tells you
  to run **symcc: Stop web board** in VS Code.
- **In Settings:** the **Web board** part, at the top of Settings' **This editor → Connection and advanced** part, shows the
  same. When the board is off it shows **Start**, which does the same as the command. When it is on, it shows since
  when, how many browser tabs are connected now, and each link (this computer, Wi-Fi or phone, and anywhere when the
  tunnel is on) with **Copy** and **Open**. Under the links are **Stop** and the network warning. The part updates by
  itself when the board starts or stops and when a tab connects or leaves. Search Settings for "web board" or "phone
  link" to find it. On the web board itself, the part says that this page is the web board and shows **New link**.

The page comes from the symcc copy in use (`src/hosts/web/page.html`). If that copy has none, update it first.

#### Claude Code's own chat on the web

`/symcc-web bind` also works in Claude Code. There, the web board's chat is this terminal session's own chat:
what you type on the page goes to the session as your message, and the lead's answers show on the page. In
VS Code and Cursor, bind shows the extension's chat instead (see above). In OpenCode and Copilot CLI, bind
answers that it doesn't work there yet.

- **Start:** type `/symcc-web bind` in Claude Code. It starts a small helper program
  (`editor/claude-bind.mjs`, run with Node; in a copy of symcc that has no built file yet, bun runs
  `src/hosts/vscode/claude-bind.ts`). It answers "Bound this Claude Code session's chat to the web board" with
  the links, token included, and the network warning. If a board you started with `/symcc-web` is running, it is
  stopped first, and the answer says so. If another Claude Code session is bound, it tells you to stop that one
  first with `/symcc-web stop`.
- **What the page shows:** a badge "Bound to Claude Code · <folder> — the same chat as the terminal". The chat
  opens with this session's history. A message you send shows in the terminal as "From the web board: …",
  once. If Claude Code is in the middle of a turn, the message waits and runs as its own turn after that one.
  The board, its tasks, answers to symcc's questions and scout runs work as on any web board.
- **Stop:** `/symcc-web stop` stops only the helper; Claude Code keeps running. The helper also stops by itself
  when the Claude Code session ends. The page then says "Claude Code closed — this board was bound to its
  chat."

What stays in the terminal:

- **Permission prompts.** When Claude Code asks whether a tool may run, answer in the terminal. The page
  doesn't show the question.
- **The chat's own commands.** `/model`, `/plan`, `/agent`, `/stop`, `/clear` and `/summarize` are not offered
  on the page, and neither are the matching buttons (the Plan/Agent chip, the model picker and "Lead
  session"). If you type one, the page answers "… is not in Claude Code's web board: type it in the
  terminal."
- **Settings.** The Settings page shows them read-only, marked "set in Claude Code". Change them there, for
  example with `/symcc-settings`.
- **Live typing.** The page reads the answers from the session's log, so each reply shows once it is written
  there, one message at a time, not word by word.

**The tunnel.** Bind uses the same `tunnel` setting as every web board (`/symcc-web tunnel on|off`; bind takes
no `--tunnel`). When the link from anywhere is on, the answer starts with a warning: anyone who has that link
can type into this Claude Code session, with its permissions (the token in the link is still needed). Keep the
link to yourself; `/symcc-web stop` ends it.

### Run symcc's own lead without an editor

symcc's own daemon, `src/hosts/vscode/daemon.ts`, runs the engine and its own lead (on the Cursor or
GitHub Copilot SDK, or on your own OpenAI-compatible model with `--agents direct`, see
[Your own model as the leader](#your-own-model-as-the-leader)) with no editor open. A line you type goes to the lead, `/<command> [args]`
runs a slash command (such as `/symcc-init` or `/symcc`), and `/quit` ends it. The lead also
wakes by itself when the board has news. It prints the lead's answers, errors and short notices
(`* ...`), and one line `T-5 needs you: <title>` when a task starts to need you.

1. **Sign in first**, as in [The agents](#the-agents): for Cursor's agents (the default), set
   `CURSOR_API_KEY` or use the login the Cursor SDK saved in `~/.cursor/sdk/auth.json`; for
   GitHub Copilot's, run `copilot login` once.
2. **Start it inside tmux** on the computer, from a clone of symcc:

   ```sh
   tmux new -s symcc
   bun ~/code/symcc/src/hosts/vscode/daemon.ts --root ~/code/myproject
   ```

   Options (any other `--name` is refused with "unknown option"): `--root` (the project folder; one that isn't an existing folder is refused with "is not a folder"),
   `--agents cursor|copilot|direct`, `--providers` (with `direct`), `--worker-agents cursor|copilot` (other agents for the
   workers than the lead's; without it the workers use the lead's agents), `--lead-model`, `--worker-model`, `--sandbox on` (with
   `--sandbox-writable`). It prints a line like
   `symcc daemon on Cursor, project /Users/you/code/myproject. Type to the lead; /<command> [args], /quit.`
3. **From the phone**, SSH in with a key (not a password), run `tmux attach -t symcc`, and type
   to the lead.

The daemon asks for no board panel, so `/symcc` prints the text board (no "Board opened"). If
another session already drives the board, it says so and ends, as `bun src/hosts/node/main.ts serve`
does.

#### Your own model as the leader

`--agents direct` runs symcc's own lead on any OpenAI-compatible server (Ollama, LM Studio, vLLM,
OpenAI) with no Cursor or Copilot sign-in. The lead gets symcc's tools and three read-only ones
(`read_file`, `list_dir`, `grep`, inside the project). The workers must edit files, so
`--worker-agents cursor` (or `copilot`) is required; without it the daemon refuses to start.

- When the chat history no longer fits the model's context, the lead starts a new conversation and gets its guide again.
- `--providers <file>`: a JSON list in the shape of the extension's `symcc.providers` (id, type
  `openai`, `baseUrl`, `models`), with **no keys** in it.
- `--lead-model <provider id>/<model id>`: which one the lead uses. An unknown provider or model is
  refused with one line.
- Keys come from the environment only, and only from `SYMCC_KEY_<PROVIDER ID>` (upper case, `-`
  as `_`, so `my-ollama` is `SYMCC_KEY_MY_OLLAMA`). `OPENAI_API_KEY` is not read, so your OpenAI
  key never goes to another server; for api.openai.com set `SYMCC_KEY_OPENAI` (if that is the
  provider id). A key is never printed. Ollama and other local servers need none.

With Ollama:

```sh
ollama serve
echo '[{"id":"ollama","type":"openai","baseUrl":"http://localhost:11434/v1","models":[{"id":"qwen3"}]}]' > providers.json
bun src/hosts/vscode/daemon.ts --root <proj> --providers providers.json --agents direct --lead-model ollama/qwen3 --worker-agents cursor
```

What doesn't work yet in this mode:

- Your own model providers (BYOK) work only for the lead (`--agents direct`); the workers are Cursor's or Copilot's.
- The workers are the SDK's agents (Cursor's or Copilot's), not Claude's.
- Each board update wakes the lead, and each wake is a lead turn you pay for.
- A Mac that goes to sleep pauses it all; nothing runs until it wakes.
- While it drives the board, a VS Code or Claude Code window on the same project doesn't.

### What's not there yet

- One bot with a channel per project.
- A Connected or Offline status for each project.
- Projects on several computers behind one bot.

### Who may command the session

Only you. Anyone who can write to the session can steer the lead, and with a permission relay
can approve tool calls. So keep any sender allowlist to your own user id (Telegram's
`/telegram:access policy allowlist` after pairing; iMessage lets only your own messages through
by default).
