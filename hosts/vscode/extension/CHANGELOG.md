# Changelog

## Unreleased

## 0.6.10

- **symcc: Choose which symcc to use…**: Automatic (the newest that fits), every copy on this machine with where it
  came from and its state (in use, too old and why, or newer than the extension), a folder, or a new install. A
  harness's copy is kept as the new machine setting `symcc.source` (`auto`, `claude-code`, `copilot-cli`, `opencode`),
  since its folder changes with each update; a folder as `symcc.pluginPath`, which still wins. Nothing changes until
  you choose.
- **symcc: Update symcc** updates the copy in use, or the one too old to run, with its harness's commands (git pull in
  a clone), as a task in the terminal panel; once it worked, symcc restarts from the updated copy and the extension
  says what runs.
- **symcc: Install symcc…** installs symcc with Claude Code, Copilot CLI or OpenCode, or clones it into a folder, and
  says whether each command is on the PATH.
- The warnings about the symcc found have a button for the next step (update it, update the extension, install it,
  choose another), the Set up view links to these commands, the status bar's tooltip has Choose… and Update, and the
  board's Settings page shows the symcc in use with Choose… and Update.
- A folder in `symcc.pluginPath` that a harness installed is named for that harness, not for the setting.

## 0.6.9

- First release. The board, the sidebar and the lead's chat for the symcc you installed with Claude Code, Copilot CLI
  or OpenCode, on Cursor's agents or GitHub Copilot's.
- Finds the installed symcc by itself, or uses the folder in `symcc.pluginPath`.
- Speaks protocol 1 of symcc's editor contract.
