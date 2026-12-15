# symcc now lives inside Cursor and VS Code

*symcc, an agent organization for coding, used to need a terminal. Now it also runs as an extension in Cursor and VS Code.*

## The short version

You can now run symcc from inside your editor. The board, the chat with the lead, the settings and a guide all open as pages in the editor window. You do not need to leave it.

This is a new way in. Claude Code, OpenCode and Copilot CLI still work as before.

## What you see

Click the symcc icon in the activity bar, the thin strip at the edge of the editor. Or run the command **symcc: Open the board**. You get these things.

- **The board panel.** It has pages: Now, Board, Worktrees, Scouts and Memory. On the Board page, each task shows what its agent has done so far, how big the change is, a timeline of who wrote what, and the checker's report. A running task has Pause and Stop buttons on its row.
- **The lead's chat.** You tell the lead what you want. It puts the work on the board as tasks.
- **A sidebar.** It shows the board at a glance. Its badge counts what needs you.
- **The Settings page.** It looks like the editor's own Settings page: a search box, a list of sections, and the settings on the right. It edits the board's settings, the roles, the task types, the projects, the scouts and the test sets. It also holds the editor's own symcc settings, such as which agents to use and the safety switches.
- **The Guide page.** It is called "How symcc works". It shows the path a piece of work takes, in pictures with a sentence for each step. It also has a part named "What keeps your project safe". That part lists each safety layer and says whether it is on or off right now, for your settings as they are today. Next to each layer is a way to change it.

I will not describe the pictures in more detail here. Open the Guide and look. It also covers where things are on disk, how one board works across several repositories, and the words used on the board.

## How it differs from the terminal

| | In the terminal | In the editor extension |
|---|---|---|
| Where it lives | Inside Claude Code, OpenCode or Copilot CLI | An extension in Cursor or VS Code |
| The board | Drawn as text | A page you click |
| Changing settings | Typed commands, or asking the lead | A Settings page with fields, lists and reset buttons |
| Learning how it works | Docs | The Guide page, in the editor |
| Whose agents | Claude's, any model OpenCode knows, or Copilot's | Cursor's or GitHub Copilot's |
| What it needs | The harness you chose | symcc installed by one of those harnesses |

Two things in that table are worth a second look.

First, the extension brings no symcc of its own. It finds the symcc you installed with Claude Code, Copilot CLI or OpenCode, and it runs that copy. So the board, the rules and the tests are the same ones. The editor is another window onto them.

![Two ways in, one symcc: the terminal (Claude Code, OpenCode or Copilot CLI) and the editor extension (Cursor or VS Code) both point to the symcc you installed, with one board, the same rules and the same tests, while each brings its own agents.](one-symcc-many-windows.svg)

Second, the agents. The extension runs Cursor's agents, or GitHub Copilot's. If you want Claude's agents inside VS Code, use the Claude Code extension with the symcc plugin instead. You do not need this extension for that.

## Who it is for

It is for people who spend most of the day in an editor. If you already read diffs, run tests and open files in Cursor or VS Code, the board is now one tab away. You can watch a task, read its checker's report and change a setting without switching windows.

If you like the terminal, nothing forces you to move.

## What you need

- symcc installed with Claude Code, Copilot CLI or OpenCode, or a clone of the repository.
- git, and a project folder that is a git repository.
- Cursor's agents need a Cursor API key. Copilot's agents need the Copilot CLI and a login.
- VS Code 1.101 or newer, or a Cursor built on it.

In a new project, run **symcc: Set up symcc in this project**, then tell the lead what you want done.

## A note on getting it

The extension is **not published yet**. It is not in the VS Code Marketplace or on Open VSX. Today you build it from a clone of the repository as one `.vsix` file and install that file. The steps are in [Install the symcc extension in VS Code or Cursor](../guide/clients.md#install-the-symcc-extension-in-vs-code-or-cursor).

## Where to read more

- [Using symcc in VS Code and Cursor](../guide/clients.md#using-symcc-in-vs-code-and-cursor): how it finds symcc, the agents, and the settings.
- [Clients](../guide/clients.md): every program symcc runs in.
- [Architecture, "Engine and clients"](../../docs/architecture.md#engine-and-clients): why one engine can have many windows onto it. The editor extension is one more client.
