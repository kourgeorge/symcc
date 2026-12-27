# Architecture

For people who change symcc itself: where the code is, the line between the engine and the clients, how to test it, how to rename the plugin, and how the team picture is made. If you only want to use symcc, see [Get started](../website/guide/get-started.md).

## For developers: where the code is

The source is in [`src/`](../src/): the engine in [`src/engine/`](../src/engine/), each client in its own folder under [`src/hosts/`](../src/hosts/), and next to them `src/kinds/`, `src/prompts/`, `src/roles/`, `src/scouts/` (the built-in scouts every board has; a project's own `.symcc/scouts/<name>.md` of the same name replaces one, as for roles), `src/types/` and the tests in `src/tests/`. The folders a program loads from the repo's root stay there: `.claude-plugin/`, `.github/`, `hooks/` (only what Claude Code's loader needs: `hooks.json` and `register.tsx`), `opencode/` (OpenCode's entries), `copilot/` (Copilot CLI's entry and bundle) and `editor/` (the built files the VS Code extension runs). `examples/`, `scripts/`, `docs/`, `site/` and `video/` are not plugin source and stay at the root too.

| File or folder | What's in it |
|---|---|
| [`hooks/register.tsx`](../hooks/register.tsx) | Only the wiring: the `on(...)` calls that hand Claude Code events to the modules below |
| [`src/engine/core/`](../src/engine/core/) | The board as plain data (`board-file.ts`, `task.ts`, `review.ts`, `banner.ts`, `scouts.ts`, ...). No Claude Code calls, so it's easy to test |
| [`src/engine/board.ts`](../src/engine/board.ts) | A barrel: it only re-exports `src/engine/core/*`, so tests and other files import from one place |
| [`src/engine/app/`](../src/engine/app/) | What symcc does, with no Claude Code in it (it talks to the host through `Host` in [`src/engine/host.ts`](../src/engine/host.ts)): the lead's tools (`tools.ts`; its change and drop tools are in `change-tool.ts`, the retry, ask, pause, resume, reject and run-now tools in `task-tools.ts`, the input readers in `tool-args.ts`), workers (`workers.ts`), git (`git.ts`), worker folders (`worktree.ts`), review and merge, scouts, roles (the built-in worker prompts they go in are in [`src/prompts/`](../src/prompts/)). Finding the project folder and worker folders is in `project-root.ts`, storing the board in `store.ts`. Shared state is the `S` object in `state.ts`; the entry points are in `symcc.ts` |
| [`src/hosts/claude/`](../src/hosts/claude/) | The Claude Code adapter: the `Host` made from Claude Code's `$` (`host.ts`), the tool registrations, the agent types and the panel atoms (`panel.ts`) |
| [`src/hosts/claude/ui/`](../src/hosts/claude/ui/) | The panel pages and the part above the prompt (`list.tsx`, `task-page.tsx`, `scouts-page.tsx`, `settings.tsx`, `roles-page.tsx` (its Roles and Task types pages), ...) |
| [`src/engine/name.ts`](../src/engine/name.ts) | Everything made from the plugin's name |
| [`src/types/index.d.ts`](../src/types/index.d.ts) | The shapes of a task, a try, a scout |
| [`src/tests/`](../src/tests/) | The tests: one file per area (the board logic, the panel, merging, scouts, stats, and so on) |
| [`src/hosts/node/`](../src/hosts/node/) | symcc with no Claude Code: a `Host` made of plain Node/Bun calls (`host.ts`), the running of agents as `claude -p` processes (shared code in [`src/engine/process/`](../src/engine/process/): `agents.ts`, `claude-runner.ts`, `container-runner.ts` (the same command inside a podman or docker container, with the `container` setting), `record.ts`, `system.ts`; the Node version of the system calls is `system.ts` here), a tiny command line (`main.ts`), and an MCP server (`mcp.ts`, new in T-1679: the lead's tools over stdio for any MCP client). See "Running symcc without Claude Code" below |
| [`src/hosts/opencode/`](../src/hosts/opencode/), [`opencode/`](../opencode/) | symcc in OpenCode 2.x: the plugin's setup and which copy runs the board (`plugin.ts`), its `Host` (`host.ts`), the edit guard (`guard.ts`), workers and scouts as OpenCode sessions (`agents.ts`), the lead (`lead.ts`), symcc's tools and slash commands (`tools.ts`), the view file for the TUI (`view.ts`), what the TUI draws (engine code: [`src/engine/board-view.ts`](../src/engine/board-view.ts) and its `board-view-*.ts` parts) and how (`tui.ts`), and the plugin entries OpenCode loads (`opencode/server.ts`, `opencode/tui.ts`). See [Using symcc in OpenCode](../website/guide/clients.md#using-symcc-in-opencode) |

**Where to add a new feature:** pure logic goes in `src/engine/core/`; what symcc does goes in `src/engine/app/`; Claude Code wiring goes in `src/hosts/claude/`; panel pages go in `src/hosts/claude/ui/`. `src/engine/app/` and `src/engine/core/` must not import `claude-code` or `node:` modules, or name Claude Code's tools: `sh src/tests/host-free.sh` (run by `sh scripts/typecheck.sh`) checks this.

**The lead's rules (T-2051, replacing T-2015's `owner.md`):** `leadGuideText` (`src/engine/app/symcc.ts`), which every client uses for the lead's guide (Claude Code, Copilot, OpenCode, VS Code/Cursor, the MCP `guide` tool), ends with the board folder's `.symcc/lead.md` (three parts: Decide on your own, Always ask, How to work) under one heading that says what each part means, read fresh each time through the host's fs and cut at 4,000 characters with a note (`src/engine/core/lead-rules.ts`); `.symcc/owner.md` is no longer read, and worker, checker and scout prompts never get the rules.

**The lead's `rules` tool (T-2052):** a lead-only tool in `TOOLS()` (`src/engine/app/tools.ts`, so every client registers it: Claude Code, MCP, OpenCode, VS Code/Cursor, Copilot) runs `leadRulesTool` (`src/engine/app/lead-rules.ts`): list, add, remove, replace and history over `.symcc/lead.md`, with the parsing and changes in `src/engine/core/lead-rules.ts` (a repeated rule is refused). Each change is saved with `safeWrite` under `oneAtATime` and appends one JSON line (`at`, `action`, `part`, `from`, `old`, `new`, `reason`) to `.symcc/lead-rules-history.jsonl`.

**Two rules the loader needs:**

- A function that takes `$` and is imported from another file must be a `function` declaration, not an arrow `const`.
- Panel atoms (`read` / `update`) must be used in the file that declares them. From other files, use the `readX` / `updateX` helpers in `src/engine/app/state.ts` (they reach the atoms in `src/hosts/claude/panel.ts` through the `Host`).

## Engine and clients

For people who change symcc's code. symcc is split into two sides: the **engine** (the part that does the work) and the **clients** (the parts that plug the engine into one program). **Why split it:** symcc runs in more than one program today (Claude Code, OpenCode, and a Node command line), and the board logic should exist once, not once per program. See [Using symcc in OpenCode](../website/guide/clients.md#using-symcc-in-opencode) and [Running symcc without Claude Code](#running-symcc-without-claude-code). This section says where the line is, the rule that keeps it, and which checks watch it. The plan behind it is section 12 of [the standalone app note](research/standalone-app.md).

### The boundary

| Side | What it is | Where it lives |
|---|---|---|
| Engine | Board logic, prompts, the entry functions, the `Host` interface, the process runner, and the screen helpers that need no host | `src/engine/core/`, `src/engine/app/`, `src/engine/process/`, `src/engine/host.ts`, `src/engine/board.ts`, `src/engine/name.ts`, `src/prompts/`, `src/kinds/`, `src/types/`, `src/engine/board-view.ts` (and its `board-view-*.ts` parts), and `src/engine/engine.ts` |
| Client (host adapter) | Code that knows one program: its tools, screens, hooks and plugin files | `src/hosts/claude/`, `hooks/register.tsx`, `src/hosts/opencode/`, `opencode/`, `src/hosts/node/`, `src/hosts/vscode/` (built into `editor/`; its `daemon.ts` is the editor-free entry), `src/hosts/copilot/` |

`src/hosts/copilot/` is the GitHub Copilot CLI host (started in T-957, not usable yet): an extension that joins the Copilot session with symcc's lead tools and `/symcc` commands, shows the text board with `session.log`, and wakes the lead with `session.send`. Its file, command and timer parts are given in, so it imports no Node and is type-checked with the engine; its tests are `src/tests/copilot-host.test.ts`. Agents, the edit guard, the band and the bundled `extension.mjs` come later.

`src/hosts/node/mcp.ts` is one more client of the same engine: it serves the lead's tools (plus `guide` and `command`) over MCP on stdio, so any MCP client can be the lead; it never drives the board (T-1698): it only talks to a long-lived `main.ts serve` session that drives it and writes `lead-news.jsonl` (it opens its session with `follow: true`); see [Use symcc as an MCP server](../website/guide/clients.md#use-symcc-as-an-mcp-server).

`src/engine/board-view.ts` and its parts are the text board's screen helpers. They hold no OpenCode code, so they are engine: OpenCode's TUI draws with them, and a later client can too.

`Host['fs']` has optional `link`, `rename` and `remove` (T-1781): the Node host's `nodeFs` (so the Node CLI, VS Code/Cursor and OpenCode) gives them with `node:fs`, and the board lock and saves then start no process; a host without them (Claude Code) gets `ln`, `mv` and `rm` through `run`, in the same order (`linkFile`, `renameFile`, `removeFile` in `src/engine/app/store.ts`).

### The rule

- The engine never imports a host. No import of anything in `src/hosts/` (`src/hosts/claude/`, `src/hosts/opencode/`, `src/hosts/node/`, `src/hosts/vscode/`, `src/hosts/copilot/`), `opencode/`, `hooks/register.tsx`, `claude-code`, OpenCode, a Node built-in or Bun. Comments that only name a host are fine. Only imports count.
- Hosts reach the engine through `src/engine/engine.ts` only. Their tests may still import engine files directly. The one exception is the extension's webview (`src/hosts/vscode/extension/`): it is built for the browser, and all of `src/engine/engine.ts` would pull in Node code there.

### src/engine/engine.ts

`src/engine/engine.ts` is a list: it only re-exports names, it holds no code. It lists every engine name the hosts' code (not their tests) imports, from all the client folders in the table above. Every host imports the engine from it. When a host needs a new engine name, add it here; the type check fails until you do.

Each name is listed from the file the hosts import it from. A few names reach the hosts through two files, because one file passes the other's names on (`src/engine/board.ts` passes on most of `src/engine/core/`); those are listed once, from the file that declares them.

### The checks

- `.github/workflows/windows.yml` (GitHub Actions, real Windows with Git for Windows 2.56.1 x64) runs `scripts/windows-check.ts`: symcc must find and run Git's mkdir, mv, sh and rm through `git --exec-path` when it names `ucrt64`. `scripts/windows-board-check.ts` (same job) then runs real board work (init, add, settings, board) through the Node host, whose `run` goes through `withWindowsTools` like OpenCode's, and checks `board.json`, that `board.lock` is gone and that no `*.tmp` is left in `.symcc/`.
- `src/tests/host-free.sh` (run by `sh scripts/typecheck.sh`) fails when the engine imports a host, and when a host file (not a test, not the extension's webview) imports an engine file directly instead of `src/engine/engine.ts`. It prints the file, the line and the fix.
- `src/tests/engine-names.mjs` (run by `src/tests/host-free.sh`) notes the names in `src/engine/engine.ts` that no host imports any more. A note never fails the tests; it fails only when `src/engine/engine.ts` holds something other than re-exports. `src/tests/engine-drift.sh` checks it.
- `src/tests/engine.test.ts` checks that each name in `src/engine/engine.ts` is the same value as in its source file.

Run the first one alone with `sh src/tests/host-free.sh`.

For the editor entry:

- `src/tests/editor-contract.sh` (run by `sh scripts/typecheck.sh`) fails when `src/hosts/vscode/contract.ts` changed and its
  number wasn't reconsidered (see [The contract and its number](#the-contract-and-its-number)).
- `src/tests/editor-bundle.sh` builds `editor/` into a scratch folder and checks it: serve imports only Node, starts with
  the ready line, and answers the webview on both kinds of agents.
- `sh scripts/typecheck-extension.sh` installs the extension's packages and type-checks `src/hosts/vscode/` and
  `src/hosts/vscode/extension/`, as the extension release does (`scripts/typecheck.sh` doesn't cover them).
- `sh scripts/build-editor.sh --check` says whether the committed `editor/` is up to date. `sh scripts/typecheck.sh`
  prints it as a note and never fails on it, so an engine change doesn't force a rebuild in every task.

### The editor extension

The VS Code and Cursor extension (`src/hosts/vscode/extension/`) is a client of the plugin. It holds no engine and no
board. It finds the symcc a harness installed (`src/hosts/vscode/extension/src/find.ts`), starts that copy's
`editor/serve.mjs`, and shows that copy's `editor/webview/` in its panel and sidebar. It passes lines between the
webview and serve without reading them. It only does what needs the editor: open a file at a line, diffs, terminals,
open a folder, reveal a file, the clipboard, confirms and notifications, the status bar and the badge, read-only
session documents, the proxy settings, restart, and the log. It is released on its own track
([Releasing](releasing.md)). How to use it: [Using symcc in VS Code and Cursor](../website/guide/clients.md#using-symcc-in-vs-code-and-cursor).

![How the extension and symcc talk: the board page and the extension in the editor window; editor/webview/, editor/serve.mjs, the engine and the agents in the installed symcc; and the five steps when the board opens](editor-parts.svg)

`editor/` is the plugin's built editor entry. It is committed, like the Copilot CLI host's `extension.mjs`:

| File | What it is |
|---|---|
| `editor/serve.mjs` | `src/hosts/vscode/main.ts` built into one file that imports only Node: the engine, serve's board logic and the agents |
| `editor/serve.json` | the contract's number, `{"protocol":1}` |
| `editor/webview/` | `src/hosts/vscode/extension/webview/` built: `webview.js`, `webview.css` and the codicons |
| `editor/THIRD-PARTY-NOTICES.md` | the licenses of the packages built in |

`src/hosts/vscode/daemon.ts` is not part of that build: symcc's own lead and engine with no editor, driven by lines in and out (`bun src/hosts/vscode/daemon.ts --root <project>`). It is the client the standalone plan starts from (T-1660, T-1664).

`src/hosts/vscode/direct.ts` is the lead's runtime on an OpenAI-compatible `/v1/chat/completions` endpoint (an `Sdk` with a tool loop); `src/hosts/vscode/direct-tools.ts` is the read-only `read_file`, `list_dir` and `grep` it gets next to symcc's tools. Only `daemon.ts --agents direct` uses them (T-1681).

`sh scripts/build-editor.sh` rebuilds it. The Cursor SDK isn't in it: its license keeps it out of symcc, so serve
fetches it from npm on first use (`src/hosts/vscode/sdk-fetch.ts`). For Copilot, serve runs the owner's `copilot` CLI.

In development (F5 in this repository), the extension runs the clone's `src/hosts/vscode/dist/engine.mjs` and its own
webview build instead.

### The contract and its number

`src/hosts/vscode/contract.ts` is all the extension and serve agree on: serve's command line and environment, its ready
line, the lines each side writes, the files in `editor/`, and the page the webview fills. What the webview and serve
say to each other is internal (`src/hosts/vscode/protocol.ts`), and can change in any plugin release.

The contract has a number, `PROTOCOL`. serve's ready line carries it with symcc's version,
`{"event":"ready","version":"0.5.42","protocol":1}`, and `editor/serve.json` repeats it, so the extension can choose a
copy without starting it. The extension says which range it speaks and runs only a copy in that range.

Raise the number when an extension that speaks the current one couldn't follow the change: a field, action or line
renamed or removed, a new line the extension must answer, or a change to the files in `editor/` or to the page. Keep
it when such an extension can still follow: a new editor action that needs no answer (the extension ignores actions it
doesn't know), a new optional field, or a comment.

`src/hosts/vscode/contract.sha256` records the number and the file's hash it was last looked at with.
`src/tests/editor-contract.sh` fails when the file changed and the record didn't, so each change makes someone decide.
Either way, write the line it prints into the record. How to release a raised number: [Releasing](releasing.md#the-protocol-number).

### What is done and what is next

Done now (no code moves, nothing the owner sees changes): the `host-free` check also covers `src/engine/process/`, `board-view.ts` and `src/engine/engine.ts`, and `src/engine/engine.ts` exists as a list of every engine name the hosts use. Each host imports the engine only through `src/engine/engine.ts` (S4), and `src/tests/host-free.sh` fails when a host file imports an engine file directly (S5). The engine has its own folder, `src/engine/`, and every client is under `src/hosts/` (T-1701), with the screen helpers (`board-view.ts`) moved out of the OpenCode folder (S1 in the note).

### The export list

This is the list in `src/engine/engine.ts`, by the file each name comes from (paths are relative to the project folder; `src/engine/app/ask` means `src/engine/app/ask.ts`). A name marked `type` is a type only.

**`src/engine/app/answer`**: `ANSWER_COMMAND`, `answerCommand`, `answerTask`

**`src/engine/app/approve`**: `mergeOutcome`

**`src/engine/app/ask`**: `type AgentKindOf`, `ASK_TOOL_DEF`, `hookFailed`, `inOwnFolder`, `listedKind`, `readAllowed`

**`src/engine/app/board-mode`**: `setBoardMode`, `stopForQuit`

**`src/engine/app/branches`**: `taskBranchFacts`

**`src/engine/app/changes`**: `changedFiles`, `folderDiff`, `mergedChanges`, `mergedDiff`

**`src/engine/app/dam`**: `damOwnerPrompt`

**`src/engine/app/evidence`**: `logsWritten`

**`src/engine/app/git`**: `git`, `projectNames`, `recheckGit`, `setupGit`, `workspaceNow`

**`src/engine/app/kinds`**: `changeKind`, `kindDraftOf`, `kindLists`, `kindView`, `loadKinds`, `newKindFile`, `saveKindDraft`

**`src/engine/app/lead`**: `driveHere`, `publish`

**`src/engine/app/lead-news`**: `leadNewsSince`, `leadNewsWritten`, `onLeadNews`

T-1680: each update built for the lead goes to every onLeadNews listener in memory, in order, and is appended to .symcc/lead-news.jsonl with an increasing id; leadNewsSince catches up after a restart or a late start. Delivery to the lead itself is unchanged.

**`src/engine/app/limits`**: `everyMs`, `type TurnEnd`

**`src/engine/app/logo`**: `logoNow`, `noteLogoWidth`

**`src/engine/app/open`**: `openPane`, `paneArgs`, `type PaneTab`, `resetPane`

**`src/engine/app/org-mem`**: `deleteOrgMem`, `orgMemNow`, `orgMemView`, `resetOrgMemView`

**`src/engine/app/plan`**: `seePlan`

**`src/engine/app/project-root`**: `findRoot`, `isAbsolute`, `isWorkerFolder`, `normalPath`, `projectRoot`

**`src/engine/app/projects`**: `addProject`

**`src/engine/app/questions`**: `answerOnBoard`, `boardAnswered`, `popupCall`

**`src/engine/app/roles`**: `changeRole`, `loadRoles`, `newRoleFile`, `type RoleDraft`, `roleDraftOf`, `roleFileDay`, `roleLists`, `roleView`, `saveRoleDraft`

**`src/engine/app/scout-edit`**: `cancelScoutEdit`, `editScout`, `newScout`, `resetScout`, `saveScout`

**`src/engine/app/scouts`**: `loadScoutResults`, `loadScoutRunHistory`, `readScoutRunReport`, `runScoutNow`, `scoutPlace`, `scoutPlaceValue`, `setScoutPaused`

**`src/engine/app/search-parts`**: `loadSearchParts`, `searchMore`

**`src/engine/app/session-start`**: `refreshFresh`

**`src/engine/app/settings-save`**: `ownerSettings`, `saveSettings`

**`src/engine/app/starts`**: `drainStarts`, `leadTurn`, `StartCancelled`, `starterEnded`

**`src/engine/app/state`**: `approving`, `changesCache`, `checkerRuns`, `finishing`, `onHere`, `openCall`, `openDays`, `type PaneView`, `queuedWorkers`, `S`, `saveProblem`, `scoutRuns`, `scoutState`, `starting`, `toolName`, `useName`, `type Worker`, `workers`

**`src/engine/app/store`**: `boardMtime`, `load`, `path`, `safeWrite`, `startingText`, `taskWithParts`

**`src/engine/app/symcc`**: `agentFinished`, `type AgentRunEnd`, `BOARD_OPENED`, `type CommandAnswer`, `COMMANDS`, `guardStart`, `isSymccTool`, `leadGuideText`, `leadUpdate`, `otherToolDone`, `ownerTyped`, `runCommand`, `sessionCleared`, `sessionEnd`, `sessionStart`, `sessionStarting`, `toolCall`, `toolCallFailed`, `toolCheck`, `toolCheckFailed`

**`src/engine/app/tell`**: `brief`, `isOwnUpdate`, `leadTurnEnded`, `meanwhileForPrompt`, `noteForLead`, `ownerTurnStarted`, `tellLead`

**`src/engine/app/test-sets`**: `closeTestSetPage`, `deleteOpenTestSet`, `openTestSet`, `resetTestSetsView`, `saveRawTestSets`, `saveTestSetPage`, `startNewTestSet`, `startRawTestSets`, `testSetsView`

**`src/engine/app/tools`**: `runTool`, `TOOLS`

**`src/engine/app/voice`**: `playBoardSound`

**`src/engine/app/workers`**: `agentOnBoard`, `mergingNow`, `pump`

**`src/engine/app/worktree`**: `PLAIN_MARKER`, `removeWorktree`

**`src/engine/board`**: `ALL_CLEAR`, `answerChoices`, `answerText`, `archivedNote`, `archivedOf`, `askedForYou`, `BACKLOG_SHOWN`, `backlogMoreLabel`, `BAND_INDENT`, `bandBrand`, `bandClosedHint`, `bandFronts`, `type BandItem`, `bandItems`, `bandNote`, `bandSummary`, `type BandSummaryView`, `bandWhere`, `bannerCounts`, `bannerLines`, `bannerRule`, `type BannerTone`, `bestNotify`, `type Board`, `type BoardPage`, `type BoardTask`, `boxHint`, `canMarkMerged`, `canPickRole`, `canPickWorkflow`, `cantPlayNotify`, `type ChangeSize`, `checkerOn`, `choiceLines`, `containerOf`, `copyToast`, `cutDiff`, `type DefEditField`, `defEditFields`, `type DetailRow`, `detailRows`, `DIFF_COLOR`, `DIFF_LINES`, `type DiffFile`, `diffKeys`, `diffKinds`, `DRIVE_HERE_LABEL`, `driveNoticeParts`, `driveWarning`, `editTestSets`, `emptyBoard`, `everyMinutesOf`, `everyText`, `failAsks`, `failNext`, `fieldEditText`, `fileWaitText`, `find`, `findKind`, `findRole`, `fitRow`, `fmtTotal`, `foldedRow`, `folderName`, `footerRule`, `gitNotice`, `groupHint`, `groupLabel`, `groupSettings`, `groupSummaryParts`, `hintLines`, `intoOf`, `isAnswered`, `isCheckerRole`, `isFinished`, `isNothing`, `isScoutRunReport`, `isSettingPage`, `isTimelineKind`, `type KeyHint`, `type KindDef`, `kindMark`, `kindOf`, `kindsKeys`, `kindTag`, `LEAD_STALE_MS`, `LIST_TONE`, `listKeys`, `liveFinishedLanes`, `liveIdleLine`, `type LiveView`, `localOffset`, `mergeKinds`, `mergeRoles`, `MODE_MEANING`, `MODE_NAME`, `modeButton`, `modeLabel`, `modeOf`, `needsYou`, `NEW_KIND_TEMPLATE`, `NEW_ROLE_TEMPLATE`, `NEW_SCOUT_EVERY`, `newestFirst`, `nextMode`, `notSetUpAnswer`, `offStatusLine`, `offStatusParts`, `onDemand`, `openAfter`, `outOfScope`, `type OwnerQuestion`, `ownersTurn`, `packRows`, `panelSections`, `parseBoard`, `parseCommand`, `parseLead`, `parseScoutRuns`, `parseSettingsCommand`, `parseSettingValue`, `parseTestSetId`, `pickHint`, `planBandText`, `projectsWithoutTests`, `projectTestsList`, `promptsOfRole`, `questionsLabel`, `replaceTestSets`, `ROLE_PLACEHOLDERS`, `ROLE_PROMPTS`, `ROLE_SLOT`, `roleChoices`, `roleEditKeys`, `roleKeys`, `roleOf`, `rolePromptKeys`, `type RolePromptKind`, `rolesKeys`, `rowCell`, `rowExtra`, `rowMark`, `rowStates`, `rowTitle`, `safeScoutFile`, `SCOUT_FILE_NAME`, `type ScoutEditField`, `scoutEditKeys`, `scoutFile`, `scoutFileNameError`, `scoutFileText`, `scoutHowTo`, `scoutKeys`, `scoutLastRunProblem`, `scoutListKeys`, `type ScoutListRow`, `scoutListRows`, `scoutOutcomeTone`, `scoutProjectNames`, `scoutProjectsHint`, `scoutProjectsLine`, `scoutRow`, `scoutRunLine`, `scoutRunsFile`, `scoutRunTasks`, `scoutSourceText`, `scoutSourceTone`, `SEARCH_WORDS`, `searchBoxHint`, `searchLine`, `searchTasks`, `SECTION_LABEL`, `sessionNote`, `setsCountText`, `setsOfScope`, `SETTING_GROUPS`, `SETTING_NAMES`, `settingChoices`, `settingDots`, `type SettingInfo`, `settingInfo`, `type SettingName`, `type SettingPage`, `settingRowRoom`, `settingRowText`, `settingRowValue`, `SETTINGS`, `settingsHelpOf`, `settingShown`, `type SettingsInput`, `settingsKeys`, `settingsRuleWidth`, `settingValue`, `shownStatus`, `showsAnswer`, `showsDriveButton`, `showsHeader`, `sizeText`, `sortScouts`, `stateText`, `STATUS_WORD`, `statusCell`, `statusLine`, `statusMark`, `statusRoom`, `statusWordOf`, `sumRuns`, `type TaskAction`, `type TaskActionId`, `taskActions`, `taskAsks`, `taskCopyText`, `taskKeys`, `taskReports`, `type TestSetEdit`, `testSetFieldRefusal`, `testSetsRawText`, `testSetsShort`, `TIMELINE_KINDS`, `TITLE_ROOM`, `updateNoticeParts`, `versionMark`, `viewAsBoard`, `type ViewScout`, `WAITS_FOR`, `whyFailed`, `workflowOf`, `YOUR_EDITS`

**`src/engine/core/agents`**: `isOwnAgentName`, `isStarterName`

**`src/engine/core/ask`**: `ASK_TOOL`

**`src/engine/core/banner`**: `shortHome`

**`src/engine/core/board-file`**: `byRunOrder`, `hasMergedChanges`, `messageTasks`, `normId`

**`src/engine/core/board-parts`**: `joinedText`, `PARTS_KEY`, `safePartsFile`, `viewMarks`, `viewStubFilled`, `viewTask`, `withViewParts`

**`src/engine/core/days`**: `when`

**`src/engine/core/def-files`**: `type BrokenDef`, `brokenLabel`, `brokenNamed`, `defNamed`, `type DefSource`, `defSource`, `sourceLabel`

**`src/engine/core/def-table`**: `brokenTableRow`, `CODE_PICK_HINT`, `CODE_PICK_LABEL`, `CODE_PICKS`, `type CodePick`, `codePickOf`, `CURSOR_MARK`, `DEF_COL_HEADS`, `type DefCell`, `defCells`, `defCellTone`, `type DefCol`, `defLayout`, `defLineText`, `type DefRow`, `defsCountText`, `defWord`, `KIND_COLS`, `kindTableRow`, `newDefText`, `ROLE_COLS`, `roleTableRow`, `roleWritesLine`, `TABLE_GAP`, `TABLE_INDENT`, `WORKFLOW_HINT`, `workflowFixedText`

**`src/engine/core/dep-facts`**: `type DepFact`, `depFacts`, `type DepState`

**`src/engine/core/details`**: `type Seg`, `STATUS_MARK`, `wrapSegs`

**`src/engine/core/driver-notice`**: `driverFacts`

**`src/engine/core/failure`**: `isUsageLimit`

**`src/engine/core/live`**: `laneLines`, `laneRight`, `LIVE_AGENT_MARK`, `LIVE_IDLE`, `LIVE_RUN_MARK`, `LIVE_TABS`, `liveBold`, `liveColumns`, `liveIdle`, `liveIdleFacts`, `liveKeys`, `liveLabelSegs`, `type LiveLane`, `liveLanes`, `type LiveLayout`, `liveLayout`, `liveLegend`, `liveNeeds`, `liveNowSegs`, `type LiveStation`, `liveTaskLanes`, `liveTrains`, `tabRow`, `trainRows`

**`src/engine/core/live-branches`**: `liveBranchBlocks`

**`src/engine/core/live-orgmem`**: `liveOrgMem`

**`src/engine/core/live-lead-rules`**: `liveLeadRules`, `liveLeadRulesOf`

**`src/engine/core/memory-page`**: `leadRulesCount`, `liveMemorySegs`, `memoryCounts`, `MEMORY_KEY`, `memoryKeys`, `MEMORY_PAGE_TITLE`, `MEMORY_PARTS`, `type MemoryPage`, `memoryPage`, `type MemoryPartKey`, `memorySummary`

**`src/engine/core/live-seg`**: `LIVE_INDENT`, `LIVE_SECTIONS`, `LIVE_TONE`, `liveHeading`, `liveIndented`, `liveInner`, `type LiveSeg`, `segText`

**`src/engine/core/live-today`**: `liveTodayLines`, `liveTodayRows`, `nextRange`, `TODAY_RANGES`, `todayHeading`, `type TodayRange`

**`src/engine/core/logo`**: `isDoubleClick`, `LOGO_FRAME_MS`, `type LogoFrame`, `singFrames`

**`src/engine/core/model-pick`**: `type ModelPick`, `type ModelRef`, `pickModel`

**`src/engine/core/org-mem`**: `ORG_MEM_EMPTY`, `ORG_MEM_MAX_LINES`, `ORG_MEM_SUBTITLE`, `ORG_MEM_TITLE`, `orgMemAbout`, `orgMemDeleteAsk`, `orgMemFile`, `orgMemFind`, `orgMemKeys`, `type OrgMemNote`, `orgMemNoteHead`, `orgMemNoteKey`, `orgMemOfTopic`, `orgMemPageCount`, `orgMemPageTitle`, `orgMemTopicCounts`, `orgMemTopicEmpty`

**`src/engine/core/origin`**: `ORIGIN_MARK`

**`src/engine/core/page-header`**: `BACK_ARROW`, `backText`, `defActions`, `groupSegLines`, `type HeaderButton`, `headerRule`, `inGroups`, `ITEM_GAP`, `NAV_KEYS`, `navHint`, `navRow`, `packGroups`, `type PageFrom`, `PILL_COLOR`, `pillText`, `type Place`, `placeIn`, `roleButtons`, `scoutAbout`, `scoutButtons`, `scoutListNames`, `scoutStateGroups`, `sizeSegs`, `TASK_ID_COLOR`, `taskPlace`, `taskStateGroups`, `titleLines`, `whereLine`

**`src/engine/core/patch-files`**: `patchFiles`, `patchOddHeader`, `patchOddText`

**`src/engine/core/path-guard`**: `type PathLookup`, `realPathOf`, `spawnFailedText`

**`src/engine/core/process-shared`**: `isMap`, `isString`, `processShared`

**`src/engine/core/prompts`**: `basePromptFor`, `SCOUT_BASE`, `WORKER_BASE`

**`src/engine/core/questions`**: `closedAsks`, `isMultiPick`, `isOpenQuestion`, `joinPicks`, `MULTI_PICK_MAX`, `PICK_MARK`, `SEND_PICKS`

**`src/engine/core/role-changes`**: `CHANGED_HEADING`, `changeLines`, `changesOfRole`, `type RolePageFacts`, `roleStateGroups`

**`src/engine/core/roles`**: `ROLE_TOOL_WORDS`, `type RoleDef`

**`src/engine/core/run-now`**: `canRunNow`, `RUN_NOW_NO`, `RUN_NOW_YES`, `runNowQuestion`, `runNowWaits`

**`src/engine/core/runs`**: `addTokens`, `billedTokens`, `cleanTokens`, `fmtCost`, `fmtDuration`, `fmtTokenKinds`, `fmtTokens`, `sumTokens`, `TOKEN_KINDS`, `tokenCount`

**`src/engine/core/scout-settings`**: `SCOUT_PAUSE_LABEL`, `SCOUT_SETTINGS`, `scoutCronError`, `scoutCronOf`, `type ScoutSetting`, `type ScoutSettingId`, `scoutSettingLabel`, `scoutSettingsFor`, `scoutSettingValue`

**`src/engine/core/scouts`**: `SCOUT_BOARD_TOOLS`, `SCOUT_LIST_TOOL`

**`src/engine/core/search-parts`**: `searchParts`

**`src/engine/core/setting-notes`**: `choiceNote`, `pickBoxParts`, `settingAbout`, `wrapWords`

**`src/engine/core/stages`**: `LANE_STAGE_LABEL`, `LANE_STAGES`, `STAGE_AGENT_MARK`, `STAGE_FALLBACK`, `STAGE_IDS`, `STAGE_LABEL_SETS`, `type StageId`, `stageOfPhase`

**`src/engine/core/stats`**: `BILLED_FOOTNOTE`, `countingText`, `durOr`, `failedShown`, `type FailReason`, `type LeadCall`, `pctText`, `rangeSpan`, `rangeText`, `scoutResultsText`, `type SpreadRow`, `type Stage`, `type StatsData`, `type StatsGroup`, `type StatsRange`, `type StatsScout`, `type StatsTop`, `tokOr`, `unlinkedText`

**`src/engine/core/stats-text`**: `failedCountsNote`, `statsDataOf`, `unreadText`

**`src/engine/core/task-sections`**: `checkerReportOf`, `type ReportPick`, `resolveReport`, `runLines`, `type SectionLine`, `type TaskSection`, `taskSections`

**`src/engine/core/test-sets-page`**: `deleteTestSetAsk`, `NEW_TEST_SET_TEXT`, `newTestSetId`, `NO_TEST_SETS_TEXT`, `RAW_TEST_SETS_TEXT`, `TEST_SET_FIELD_HELP`, `TEST_SET_FIELD_LABEL`, `TEST_SET_FIELDS`, `TEST_SETS_ABOUT`, `TEST_SETS_HEADS`, `TEST_SETS_TITLE`, `testSetCells`, `testSetCellTone`, `testSetCursorScope`, `type TestSetField`, `type TestSetGroup`, `testSetGroups`, `testSetId`, `testSetIds`, `testSetsCountText`, `testSetsKeys`, `testSetsLayout`

**`src/engine/core/text`**: `jsonObj`, `plural`, `shellQuote`, `shQuote`

**`src/engine/core/timeline`**: `TIMELINE_COLOR`, `timelineEvent`, `timelineTime`

**`src/engine/core/tries-table`**: `triesRows`, `type TryRow`

**`src/engine/core/view-slim`**: `slimView`, `slimViewStep`, `trimNote`, `VIEW_MAX_CHARS`, `VIEW_TARGET_CHARS`

**`src/engine/core/width`**: `cutTitle`, `padWidth`, `textWidth`

**`src/engine/core/workflows`**: `WORKFLOW_NAMES`, `type WorkflowName`

**`src/engine/host`**: `ALL_FEATURES`, `etimeArgv`, `type FileTouch`, `gitRepoRoot`, `holderFromPs`, `type Host`, `type HostAgent`, `type HostAgentKind`, `type HostAgentStart`, `type HostFeatures`, `type HostFileEntry`, `type HostFileStat`, `type HostLead`, `type HostProcess`, `type HostProcesses`, `type HostRunResult`, `type HostWords`, `type LeadSend`, `type LeadUsage`, `manifestVersion`, `noUi`, `type PanelValues`, `startFromEtime`, `SYMCC_WORDS`, `windowsToolMapper`, `withWindowsTools`

**`src/engine/name`**: `cleanName`, `dataDir`, `DEFAULT_NAME`, `ICON`, `namesFor`

**`src/engine/board-view`**: `actionCommand`, `answerOptions`, `approveInProgress`, `type ApproveSent`, `approveSent`, `BACKLOG_MORE_ID`, `bandDraw`, `type BandHit`, `boardPageOf`, `branchIdTask`, `CHOICE_KEYS`, `type ChoiceKey`, `dayId`, `dayOfId`, `DEF_EDIT_BOXES`, `type DefDraft`, `defDraftOf`, `defPageId`, `draftChanges`, `draftError`, `EDIT_CANCEL_ID`, `EDIT_FIRST_BOX`, `EDIT_SAVE_ID`, `editBoxId`, `editOf`, `groupId`, `groupOf`, `GROUPS_OPEN`, `hasPage`, `LETTER_KEYS`, `type LetterKey`, `type Line`, `LIVE_MEMORY_ID`, `LIVE_OM_ALL_ID`, `liveNoteId`, `liveTopicId`, `MEMORY_PAGE`, `moveCursor`, `NEW_OPEN_MS`, `newNameError`, `ORG_MEM_PAGE`, `orgMemIn`, `orgMemNoteOf`, `orgMemPageId`, `orgMemPageTopic`, `OWN_ANSWER`, `pagePlace`, `PANEL_MARK`, `PANEL_TABS`, `type PanelAction`, `type PanelChoice`, `type PanelDraw`, `type PanelGroup`, `type PanelHit`, `type PanelKey`, `panelKeys`, `panelLines`, `panelRoleChoices`, `type PanelTab`, `panelTaskActions`, `parseViewFile`, `removeAsk`, `reportPickId`, `reportPickOf`, `resetAsk`, `rolePromptId`, `type ScoutRuns`, `scoutRunsIn`, `settingGroupId`, `settingGroupOf`, `SETTINGS_OPEN`, `settingsPlace`, `SETUP_GIT_ASK`, `TASK_ACTION_COMMANDS`, `TEST_SETS_PAGE`, `VIEW_FILE`, `VIEW_RUNS_KEPT`, `type ViewChanges`, `type ViewDef`, `viewDefs`, `type ViewFile`, `viewFileText`

**`src/engine/process/agents`**: `type AgentRunner`, `type ProcessAgents`, `processAgents`

**`src/engine/process/claude-runner`**: `claudeRunner`

**`src/engine/process/container-runner`**: `containerRunner`, `imageChecker`

**`src/engine/process/record`**: `PROCESSES_FILE`

**`src/engine/process/system`**: `type ProcessSystem`

**`src/types`**: `type SymccMode`, `type SymccScout`, `type SymccStatus`, `type SymccTask`, `type SymccTokens`, `type SymccView`

## Working on symcc

- **Type-check:** `sh scripts/typecheck.sh` works from a clean checkout or VS Code/Cursor worktree with no Claude Code setup needed: it runs strict host-neutral checks via the committed `tsconfig.json`, plus `src/tests/host-free.sh` and `src/tests/editor-contract.sh`, using a pinned TypeScript cached via `bun` or `npm`. When Claude Code's generated types exist at `.claude-plugin/types/tsconfig.json`, it also runs `tsconfig.claude.json` to strictly type-check `src/hosts/claude/`, `hooks/register.tsx`, `src/types/claude.d.ts`, and `src/tests/`.
- **Run the tests:** `claude plugin test .` from the project folder.
- **Where tests live:** in `src/tests/`, one file per area (for example `board.test.ts` for the board logic and `pane.test.tsx` for the panel).
- **Layout:** `src/engine/core/` holds the logic you can test (plain data, no Claude Code calls). `src/engine/app/` holds what symcc does, also with no Claude Code. `src/hosts/claude/` and `src/hosts/claude/ui/` do the wiring to Claude Code, and `hooks/register.tsx` only connects events. Put new logic in `src/engine/core/` when you can. See the code map above.
- **Test the Node host:** `sh scripts/test-node-host.sh` (bun test, not `claude plugin test`: it needs files and processes).
- **Test the OpenCode plugin:** `sh scripts/test-opencode-host.sh` (bun test with a fake OpenCode context; OpenCode itself is not needed).
- **Rebuild the SVG pictures:** the pictures are made by scripts, so don't edit them by hand. The steps are in [How to change the picture](#how-to-change-the-picture) below (for `architecture.svg`), in [`demo.md`](demo.md) (for `demo.svg`) and in [`editor-pictures.md`](editor-pictures.md) (for the `editor-*.svg` pictures of the VS Code and Cursor extension).

### Running symcc without Claude Code

`src/hosts/node/` runs the same engine (`src/engine/app/` and `src/engine/core/`) from a plain command line, with each worker as its own `claude -p` process. It has no board panel, no band and no plan mode. It is a small test of the idea, not a full client. Each command is one session:

```
bun src/hosts/node/main.ts --root <project> tool settings '{"test_sets":[{"name":"always","commands":["npm test"]}]}'
bun src/hosts/node/main.ts --root <project> add "Say hello" "Create hello.txt" --files hello.txt
bun src/hosts/node/main.ts --root <project> [--model haiku] tick     # starts ready tasks, waits for their tests and merges
bun src/hosts/node/main.ts --root <project> board
bun src/hosts/node/main.ts --root <project> cmd symcc-settings mode review    # any slash command
```

What the lead would be told is printed after each answer, under `[lead]`. A worker's file list is handed to `claude -p` as its own permission rules (`--permission-mode dontAsk`, with `Edit(...)` and `Write(...)` rules for the task's files, and git writes denied). There is no symcc hook guard there, so those rules are the only check on git. They come from the same deny list as the hook guard (`src/engine/core/git-guard.ts`): a worker may run any git that only changes its own branch, index and files (commit, any merge, cherry-pick, revert, restore, reset, add, rm, clean, bisect, rebase of its own branch, fetch...), while `checkout`, `switch`, `branch`, `rebase`, `reset`, `update-ref`, `symbolic-ref`, `cherry-pick`, `revert`, `restore`, `tag`, `push`, `pull` and `fetch` naming main or master (`WORKER_NODE`; also `checkout main -- <file>` and `--source main`, because a rule that matches how a command starts can't tell them apart), a forced, deleting or mirror push, stash, config and worktree are refused; a checker or scout may not change git at all. Claude Code's rules match the start of a command, not the folder it acts on, so every git call that starts with an option (`git -C <dir> ...`, `git --git-dir=...`, `git -c ...`) is refused, as are `env git`, `xargs git` and the like. Reading with git (`status`, `diff`, `log`, `show`, `blame`, `grep`) still works. A command that hides git inside another program (`sh -c "git push"`, a script) is not caught by these rules. The scope check at merge time still stands behind it. A `claude -p` worker has no `ask_owner` tool, and it can't be sent messages while it runs: to stop it, its process is ended. Every running worker, scout or checker process is written to `.symcc/processes.json` (its pid, task, folder and start time) and removed when it ends; on a fresh start symcc stops the ones an earlier run left alive and clears the rest.

## Renaming the plugin

The name comes from one place: `"name"` in `.claude-plugin/plugin.json`. Everything else is
made from it: the data folder (`.<name>/`), task branches (`<name>/T-1`), the commit author,
the agent types (`<name>:worker`, `<name>:scout`), the tool names (`mcp__<name>__add`), the
slash commands (`/<name>`, `/<name>-mode`, `/<name>-help`, ...) and all the text on the board.
To rename it:

1. Change `"name"` in `.claude-plugin/plugin.json`, and `DEFAULT_NAME` in `src/engine/name.ts`.
2. Change the name in the `atom({ plugin: ... })` lines near the top of
   `src/hosts/claude/panel.ts` (`opened`, `tab`, `scout`, `view`) and under `PluginState` in `src/types/claude.d.ts`. Claude Code reads
   which values a plugin keeps before it runs, so these must be written out as text.
3. Move the old data folder in each project, e.g. `mv .symcc .crew`. Nothing is moved for
   you, and nothing tells you: until you move it, the plugin starts a new, empty board.
4. Update `.gitignore` to ignore the new folder (`.crew/`).

Task branches are `symcc/<board-name>/T-n`; a board from before board names has its open `symcc/T-n` branches renamed once.

### Adding a blog post to the site

Put one Markdown file in `website/blog/`, named `YYYY-MM-DD-<slug>.md` (the date comes from the file
name). Start it with a `# Title` line; the paragraph right after it is the summary shown in the
blog list and the RSS feed. The site build (`website/build.ts`) makes `blog/<slug>.html`,
the list `blog/index.html` (newest first) and `blog/rss.xml`, and adds a Blog link to the header.
With no files in `website/blog/`, there is no Blog link and no blog pages.

## Workflows

A workflow is how a task runs from work to its end. They are a fixed registry in `src/engine/core/workflows.ts`: `code`, `investigation` and `errand`. Each entry lists its steps and has a one-line `summary` and traits (`end`, `writesOutside`, `needsProject`). Engine code asks a trait (`workflowOf(task).end`, `hasCheckStep(w)`), never a workflow's name. Each task type (kind) names its workflow with a `workflow:` line; the task saves it when its kind is set. To add a fourth workflow: add its name to `WorkflowName`, one entry to `WORKFLOWS` (with a `summary`), and the prompt texts its agent steps name. The lead text, the kinds tool and its error text list the names from the registry, so they need no change.

## The team picture

This part is for people who want to change the team animation.

`docs/architecture.svg` is the moving picture in [How it works](../website/guide/how-it-works.md#pictures-and-the-video).
It shows who does what in symcc: you (the owner), the lead, the board, the workers, the checker, the test stage and the scouts.
It is one SVG file with SMIL animation only: no JavaScript, no outside fonts or images, so
GitHub plays it inside an `<img>` tag. It is 900x656, loops every 52 seconds, and uses the
same colors and rounded dark card as `docs/logo.svg`, so it looks the same in light and dark mode.

### Who is in the picture

| Role | Where | How it looks |
|---|---|---|
| You, the owner | top left | a person figure |
| The lead (your Claude Code chat) — plans and supervises | below you | an orange robot |
| The board | middle | a card with task rows T-1 … T-4 and their status: todo, doing, review, done |
| Worker agents | bottom | three blue robots, each in its own dashed box: "worker 1 · worktree T-1" and so on, so they work apart and don't collide |
| Scouts | right side | green robots with a clock: "scout: tests · every 30 min" (wakes up) and "scout: docs · every day" (keeps sleeping) |
| Checker (optional) | below the workers, left | a yellow robot in a box: "checker · tries to break it", with an "optional" label. A finished task passes through it: "checking…", then "OK ✓" or "sent back ✗" with the reason |
| Test stage | below the workers, right | a box: "tests · your test commands" (merge queue). Each task shows "testing…", then "✓ passed"; then it waits for your approve and merges |
| main branch | very bottom | a line that grows one dot each time a task is merged |

### What happens when

| Time (s) | Caption | What happens |
|---|---|---|
| 0–4.5 | 1/6 You say what you want | Your speech bubble: "add search, nicer errors, and dark mode" |
| 4.5–9 | 2/6 The lead breaks it into tasks | The lead says "3 tasks: T-1, T-2, T-3"; three cards fly from the lead onto the board as `todo` |
| 9–14 | 3/6 Workers pick up tasks in parallel | Each card flies to its own worker's box ("worktree T-1/2/3"); the workers bob and type; the board says `doing` |
| 14–21.5 | 4/6 Every change is checked and tested | In each box: "own files only ✓", "tests pass ✓" (the worker's own run). Then each task goes to the checker: T-1 and T-2 get "OK ✓"; T-3 is "sent back ✗" ("dark mode hides the save button"), goes back to worker 3, is fixed, and passes later. Then each task runs the tests in the test stage ("✓ passed") and the board says `review` |
| 21.5–31.5 | 5/6 You supervise and approve | The lead tells you "T-1 ready for review"; you press "approve T-1"; the card goes into main (new dot), T-1 is `done`. The same for T-2, and for T-3 after its second round |
| 31.5–46.4 | 6/6 Scouts look ahead on their own | The tests scout wakes up (its clock rings), looks at `search.ts` through its telescope, and sends the lead a note: "src/search.ts:42 has no tests". The lead adds T-4 to the board; free worker 1 picks it up in "worktree T-4"; checker OK; tests passed; review; you approve; it is merged (dot T-4) |
| 46.4–52 | (end card) | "You direct. The lead plans. Workers build. Scouts find what's next. Everything on one board." |

### How to change the picture

Don't edit the SVG by hand; change the script below and run it again. Every piece is shown
in time windows `[start, end]` in seconds (`show(...)`) and moved with `move(...)`. The
story times are in `tasks`, `workers` and `captions`; `T` is the loop length.

From the project folder:

```bash
mkdir -p /tmp/symcc-arch
sed -n '/^```js$/,/^```$/p' docs/architecture.md | sed '1d;$d' > /tmp/symcc-arch/gen.js
node /tmp/symcc-arch/gen.js > docs/architecture.svg
xmllint --noout docs/architecture.svg
```

Then open `docs/architecture.svg` in a browser to watch it.

### The picture's script

```js
// docs/architecture.svg generator. Every piece is shown in time windows [start, end]
// (seconds) inside one loop of T seconds. Run: node gen.js > docs/architecture.svg
const T = 52
const W = 900, H = 656
const D = 7.5 // the scouts part starts D seconds later than it used to, to make room for checker and tests
const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace"
const C = {
  bg1: '#1b1f2a', bg2: '#2a2233', edge: '#3a3f4f', line: '#4a5063', panel: '#222634',
  text: '#f5f5f7', dim: '#b8bccb', peach: '#f2a58a', orange: '#d97757',
  grey: '#8b90a3', blue: '#7aa7f0', yellow: '#e8c66a', green: '#7fd18b',
  worker: '#9fb6e0', scout: '#8fd1b0', eye: '#1b1f2a',
}
const STATUS = { todo: C.grey, doing: C.blue, review: C.yellow, done: C.green }

// ---------- animation helpers ----------
function anim(tag, attr, frames, extra = '') {
  let fr = frames.map(([t, v]) => [Math.max(0, Math.min(T, t)), v])
  if (fr[0][0] > 0) fr.unshift([0, fr[0][1]])
  if (fr[fr.length - 1][0] < T) fr.push([T, fr[fr.length - 1][1]])
  for (let i = 1; i < fr.length; i++) if (fr[i][0] <= fr[i - 1][0]) fr[i][0] = fr[i - 1][0] + 0.002
  fr = fr.filter(([t], i) => i === 0 || t < T || i === fr.length - 1)
  fr[fr.length - 1][0] = T
  const kt = fr.map(([t]) => +(t / T).toFixed(6)).join(';')
  const vs = fr.map(([, v]) => v).join(';')
  return `<${tag} attributeName="${attr}" dur="${T}s" repeatCount="indefinite" ${extra}values="${vs}" keyTimes="${kt}"/>`
}
// opacity frames for windows [[a,b],...]
function showFrames(win, f = 0.25) {
  const fr = []
  for (const [a, b] of win) {
    if (a <= 0) fr.push([0, 1]); else fr.push([a, 0], [a + f, 1])
    if (b < T) fr.push([b, 1], [Math.min(T, b + f), 0])
  }
  return fr
}
const show = (win, body, f) => {
  const fr = showFrames(win, f)
  return `<g opacity="${fr[0][0] <= 0 ? fr[0][1] : 0}">${anim('animate', 'opacity', fr)}${body}</g>`
}
const move = (frames, body) =>
  `<g>${anim('animateTransform', 'transform', frames.map(([t, x, y]) => [t, `${x} ${y}`]), 'type="translate" ')}${body}</g>`
// fast back-and-forth during windows (for "working" wiggles)
function wiggle(win, a, b, step = 0.25) {
  const fr = [[0, a]]
  for (const [s, e] of win) {
    fr.push([s, a])
    let k = 0
    for (let t = s + step; t < e; t += step) fr.push([t, k++ % 2 ? a : b])
    fr.push([e, a])
  }
  return fr
}
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size || 14}" fill="${o.fill || C.text}"${o.bold ? ' font-weight="700"' : ''}${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.mono ? MONO : SANS}">${s}</text>`

// ---------- figures ----------
function person(cx, cy) {
  return `<circle cx="${cx}" cy="${cy - 14}" r="13" fill="${C.peach}"/>` +
    `<path d="M${cx - 22} ${cy + 28} Q${cx - 22} ${cy + 4} ${cx} ${cy + 4} Q${cx + 22} ${cy + 4} ${cx + 22} ${cy + 28} Z" fill="${C.peach}"/>`
}
// robot; eyes: 'open' or windows when awake (closed otherwise)
function robot(cx, cy, color, awake = null) {
  const eyesOpen = `<circle cx="${cx - 7}" cy="${cy - 10}" r="3.5" fill="${C.eye}"/><circle cx="${cx + 7}" cy="${cy - 10}" r="3.5" fill="${C.eye}"/>`
  const eyesShut = `<g stroke="${C.eye}" stroke-width="2.5" stroke-linecap="round"><line x1="${cx - 10}" y1="${cy - 9}" x2="${cx - 4}" y2="${cy - 9}"/><line x1="${cx + 4}" y1="${cy - 9}" x2="${cx + 10}" y2="${cy - 9}"/></g>`
  let eyes = eyesOpen
  if (awake) {
    const asleep = []; let p = 0
    for (const [a, b] of awake) { if (a > p) asleep.push([p, a]); p = b }
    if (p < T) asleep.push([p, T])
    eyes = show(awake, eyesOpen, 0.1) + show(asleep, eyesShut, 0.1)
  }
  return `<line x1="${cx}" y1="${cy - 22}" x2="${cx}" y2="${cy - 31}" stroke="${color}" stroke-width="2.5"/>` +
    `<circle cx="${cx}" cy="${cy - 32}" r="3.5" fill="${color}"/>` +
    `<rect x="${cx - 18}" y="${cy - 22}" width="36" height="26" rx="8" fill="${color}"/>` + eyes +
    `<rect x="${cx - 14}" y="${cy + 7}" width="28" height="22" rx="6" fill="${color}" opacity="0.8"/>`
}
function clock(cx, cy, color) {
  return `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="${color}" stroke-width="2.2"/>` +
    `<path d="M${cx} ${cy - 6} V${cy} H${cx + 5}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`
}
const check = (x, y, label) => text(x, y, `${label} <tspan fill="${C.green}" font-weight="700">✓</tspan>`, { fill: C.green, size: 14 })

// ---------- story data ----------
const LEAD = [56, 206]
const rowY = i => 112 + i * 46
const BX = [40, 320, 600]
const DX = [200, 320, 440, 560]
// path: [leave worker, in checker, leave checker, in tests, leave tests, in main]
// (T-3 is sent back once: its path has the way back to the worker and a second round)
// ck: checker marks [start, end, kind]; ts: test marks [start, end, kind]
const tasks = [
  { id: 'T-1', title: 'search', w: 0, fly: [5, 9.5], land: [5.8, 10.3],
    st: { todo: 5.8, doing: 10.3, review: 21.2, done: 24.2 },
    path: [16.6, 17.4, 19.2, 20.0, 23.2, 24.2],
    ck: [[17.4, 18.6, 'look'], [18.6, 19.2, 'ok']], ts: [[20.0, 21.2, 'run'], [21.2, 23.2, 'pass']] },
  { id: 'T-2', title: 'nicer errors', w: 1, fly: [5.8, 10], land: [6.6, 10.8],
    st: { todo: 6.6, doing: 10.8, review: 21.8, done: 26.6 },
    path: [17.2, 18.0, 19.8, 20.6, 25.6, 26.6],
    ck: [[18.0, 19.2, 'look'], [19.2, 19.8, 'ok']], ts: [[20.6, 21.8, 'run'], [21.8, 25.6, 'pass']] },
  { id: 'T-3', title: 'dark mode', w: 2, fly: [6.6, 10.5], land: [7.4, 11.3],
    st: { todo: 7.4, doing: 11.3, review: 29.0, done: 31.0 },
    back: { hand: 17.8, ck: 18.6, leave: 20.4, wk: 21.2 },
    path: [24.6, 25.4, 27.0, 27.8, 30.0, 31.0],
    ck: [[18.6, 19.8, 'look'], [19.8, 20.4, 'back'], [25.4, 26.6, 'look'], [26.6, 27.0, 'ok']],
    ts: [[27.8, 29.0, 'run'], [29.0, 30.0, 'pass']] },
  { id: 'T-4', title: 'tests for search', w: 0, fly: [29 + D, 30.2 + D], land: [29.8 + D, 31 + D],
    st: { todo: 29.8 + D, doing: 31 + D, review: 44.0, done: 45.9 },
    path: [40.2, 40.9, 42.3, 43.0, 45.0, 45.9],
    ck: [[40.9, 41.9, 'look'], [41.9, 42.3, 'ok']], ts: [[43.0, 44.0, 'run'], [44.0, 45.0, 'pass']] },
]
// what each worker box shows: [start, end, task index or null], plus work and check windows
const workers = [
  { slots: [[10.3, 16.6, 0], [31 + D, 40.2, 3]], work: [[10.3, 14.5], [31 + D, 39.4]],
    own: [[14.5, 16.6], [39.4, 40.2]], tests: [[15.2, 16.6], [39.7, 40.2]] },
  { slots: [[10.8, 17.2, 1]], work: [[10.8, 15.3]], own: [[15.3, 17.2]], tests: [[16, 17.2]] },
  { slots: [[11.3, 17.8, 2], [21.2, 24.6, 2]], work: [[11.3, 16], [21.2, 23.2]],
    own: [[16, 17.8], [23.2, 24.6]], tests: [[16.7, 17.8], [23.9, 24.6]] },
]
const captions = [
  [0, 4.5, 'You say what you want'],
  [4.5, 9, 'The lead breaks it into tasks'],
  [9, 14, 'Workers pick up tasks in parallel'],
  [14, 21.5, 'Every change is checked and tested'],
  [21.5, 24 + D, 'You supervise and approve'],
  [24 + D, 46.4, 'Scouts look ahead on their own'],
]
const END = 46.4
const SCOUT_WAKE = 24.5 + D

// ---------- build ----------
const out = []
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="How symcc works: you are the owner. You tell the lead agent what you want; it breaks the work into tasks on the board; worker agents build them in parallel, each in its own worktree; every change is checked by an optional checker agent and tested before the merge; you approve and it is merged into main. Scouts wake up on a timer, find the next job and report it to the lead, which adds a task for a free worker.">`)
out.push(`<title>How symcc works</title>`)
out.push(`<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.bg1}"/><stop offset="1" stop-color="${C.bg2}"/></linearGradient></defs>`)
out.push(`<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="url(#bg)" stroke="${C.edge}" stroke-width="2"/>`)

// captions
captions.forEach(([a, b, s], i) => out.push(show([[a, b]],
  `<text x="${W / 2}" y="46" text-anchor="middle" font-size="21" font-family="${SANS}"><tspan fill="${C.orange}" font-weight="700">${i + 1}/6  </tspan><tspan fill="${C.text}" font-weight="700">${s}</tspan></text>`)))

// you and the lead
out.push(person(90, 92))
out.push(text(125, 100, `<tspan font-weight="700" fill="${C.peach}">You</tspan> — the owner`, { size: 16 }))
out.push(robot(90, 232, C.orange))
out.push(text(125, 228, 'The lead', { size: 16, bold: true, fill: C.orange }))
out.push(text(125, 248, 'plans and supervises', { fill: C.dim }))

// board
out.push(`<rect x="330" y="70" width="290" height="240" rx="14" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5"/>`)
out.push(text(346, 96, 'Board', { size: 16, bold: true }))
out.push(text(604, 96, 'one place for every task', { size: 13, fill: C.dim, anchor: 'end' }))
tasks.forEach((t, i) => {
  const y = rowY(i)
  let body = `<rect x="344" y="${y}" width="262" height="36" rx="8" fill="${C.bg1}" stroke="${C.edge}"/>` +
    text(356, y + 23, t.id, { mono: true, bold: true, size: 14 }) + text(398, y + 23, t.title, { size: 14 })
  const order = ['todo', 'doing', 'review', 'done']
  order.forEach((s, k) => {
    const end = k < 3 ? t.st[order[k + 1]] : T
    body += show([[t.st[s], end]],
      `<rect x="528" y="${y + 8}" width="68" height="21" rx="10.5" fill="${STATUS[s]}" opacity="0.22"/>` +
      `<rect x="528" y="${y + 8}" width="68" height="21" rx="10.5" fill="none" stroke="${STATUS[s]}"/>` +
      text(562, y + 23, s, { size: 13, fill: STATUS[s], anchor: 'middle', bold: true }), 0.15)
  })
  out.push(show([[t.st.todo, T]], body))
})

// scouts
out.push(`<rect x="636" y="70" width="240" height="240" rx="14" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5"/>`)
out.push(text(652, 96, 'Scouts', { size: 16, bold: true }))
out.push(text(860, 96, 'look ahead', { size: 13, fill: C.dim, anchor: 'end' }))
// scout 1 (wakes up)
out.push(robot(680, 148, C.scout, [[SCOUT_WAKE, T]]))
const clockShake = []
for (let t = SCOUT_WAKE, k = 0; t < SCOUT_WAKE + 1.2; t += 0.1, k++) clockShake.push([t, `${k % 2 ? -18 : 18} 718 120`])
clockShake.unshift([SCOUT_WAKE - 0.01, '0 718 120']); clockShake.push([SCOUT_WAKE + 1.25, '0 718 120'])
out.push(`<g>${anim('animateTransform', 'transform', clockShake, 'type="rotate" ')}${clock(718, 120, C.scout)}</g>`)
out.push(show([[0, SCOUT_WAKE]], `<g>${anim('animate', 'opacity', wiggle([[0, SCOUT_WAKE]], 1, 0.35, 0.8))}${text(702, 152, 'z z', { size: 14, fill: C.dim, bold: true })}</g>`))
// telescope + the file it looks at
out.push(show([[SCOUT_WAKE + 0.5, T]],
  `<g transform="rotate(-12 700 140)"><rect x="700" y="134" width="34" height="11" rx="3" fill="${C.orange}"/><rect x="730" y="131" width="10" height="17" rx="3" fill="${C.peach}"/></g>`))
const scan = [[0, 0]]
for (let t = 25.5 + D, k = 0; t <= 27.5 + D; t += 0.5, k++) scan.push([t, k % 2 ? 0 : 30])
out.push(show([[25.2 + D, 28.6 + D]],
  `<rect x="770" y="110" width="88" height="64" rx="6" fill="${C.bg1}" stroke="${C.edge}"/>` +
  text(778, 126, 'search.ts', { size: 13, mono: true, fill: C.dim }) +
  `<g fill="${C.line}"><rect x="778" y="136" width="60" height="5" rx="2"/><rect x="778" y="148" width="44" height="5" rx="2"/><rect x="778" y="160" width="66" height="5" rx="2"/></g>` +
  move(scan.map(([t, y]) => [t, 0, y]), `<rect x="772" y="132" width="84" height="12" rx="3" fill="${C.yellow}" opacity="0.35"/>`)))
out.push(text(652, 200, 'scout: tests · every 30 min', { size: 14, fill: C.scout }))
out.push(show([[0, SCOUT_WAKE]], text(652, 218, 'asleep', { size: 13, fill: C.dim })))
out.push(show([[SCOUT_WAKE, 28.5 + D]], text(652, 218, 'awake: reading the code…', { size: 13, fill: C.yellow })))
out.push(show([[28.5 + D, T]], text(652, 218, 'reported 1 thing to the lead', { size: 13, fill: C.green })))
// scout 2 (stays asleep)
out.push(robot(680, 270, C.scout, [[T + 1, T + 2]]))
out.push(clock(718, 242, C.scout))
out.push(`<g>${anim('animate', 'opacity', wiggle([[0, T]], 1, 0.35, 0.8))}${text(702, 274, 'z z', { size: 14, fill: C.dim, bold: true })}</g>`)
out.push(text(738, 266, 'scout: docs', { size: 14, fill: C.scout }))
out.push(text(738, 284, 'every day', { size: 13, fill: C.dim }))

// workers
workers.forEach((wk, w) => {
  const bx = BX[w]
  out.push(`<rect x="${bx}" y="322" width="260" height="140" rx="14" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5" stroke-dasharray="6 4"/>`)
  // header: free or own worktree
  const free = []; let p = 0
  for (const [a, b] of wk.slots) { free.push([p, a]); p = b }
  free.push([p, T])
  out.push(show(free, text(bx + 14, 344, `worker ${w + 1} · <tspan fill="${C.dim}">free</tspan>`, { size: 14, bold: true })))
  for (const [a, b, ti] of wk.slots) {
    const t = tasks[ti]
    out.push(show([[a, b]], text(bx + 14, 344, `worker ${w + 1} · <tspan fill="${C.peach}">worktree ${t.id}</tspan>`, { size: 14, bold: true })))
    out.push(show([[a, b]],
      `<rect x="${bx + 100}" y="354" width="148" height="26" rx="6" fill="${C.bg1}" stroke="${C.peach}"/>` +
      text(bx + 110, 372, `<tspan font-weight="700">${t.id}</tspan> · ${t.title}`, { size: 13 })))
  }
  // the robot bobs while it works
  out.push(move(wiggle(wk.work, 0, -4).map(([t, v]) => [t, 0, v]), robot(bx + 50, 412, C.worker)))
  // typing lines while working
  const lines = [0, 1, 2].map(k =>
    `<rect x="${bx + 100}" y="${392 + k * 13}" height="6" rx="3" fill="${C.worker}" width="40">` +
    anim('animate', 'width', wiggle(wk.work, 40 + k * 20, 120 - k * 25, 0.3 + k * 0.07)).replace('<animate', '<animate') + `</rect>`).join('')
  out.push(show(wk.work, lines))
  out.push(show(wk.own, check(bx + 100, 408, 'own files only')))
  out.push(show(wk.tests, check(bx + 100, 432, 'tests pass')))
})

// checker and tests (between the workers and main)
const CK = '#e8c66a', BAD = '#f08a7a'
const ckX = w => 112 + w * 108, tsX = w => 476 + w * 128, STAGE_Y = 504
out.push(`<rect x="40" y="472" width="400" height="100" rx="14" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5"/>`)
out.push(robot(72, 522, CK))
out.push(text(112, 494, 'checker · tries to break it', { size: 14, bold: true, fill: CK }))
out.push(`<rect x="366" y="480" width="62" height="19" rx="9.5" fill="none" stroke="${C.dim}"/>` + text(397, 494, 'optional', { size: 12, fill: C.dim, anchor: 'middle' }))
out.push(text(450, 530, '→', { size: 22, bold: true, fill: C.dim, anchor: 'middle' }))
out.push(`<rect x="460" y="472" width="400" height="100" rx="14" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5"/>`)
out.push(text(476, 494, 'tests · your test commands', { size: 14, bold: true, fill: C.blue }))
out.push(text(846, 494, 'merge queue', { size: 13, fill: C.dim, anchor: 'end' }))
out.push(text(476, 563, 'then it waits for your approve, then merges', { size: 12, fill: C.dim }))
const MARK = {
  look: ['checking…', C.yellow], ok: ['OK ✓', C.green], back: ['sent back ✗', BAD],
  run: ['testing…', C.yellow], pass: ['✓ passed', C.green],
}
tasks.forEach(t => {
  for (const [list, x] of [[t.ck, ckX(t.w)], [t.ts, tsX(t.w)]])
    for (const [a, b, k] of list)
      out.push(show([[a, b]], text(x + 32, 546, MARK[k][0], { size: 13, bold: true, fill: MARK[k][1], anchor: 'middle' }), 0.15))
})
out.push(show([[19.8, 22.4]], text(112, 563, 'sent back: dark mode hides the save button', { size: 12, fill: BAD })))

// main branch
const mergeAt = tasks.map(t => t.st.done)
const MY = 606
out.push(text(40, MY + 5, 'main', { size: 16, mono: true, bold: true, fill: C.peach }))
const grow = [[0, 100]]
mergeAt.forEach((m, i) => grow.push([m - 0.4, i ? DX[i - 1] : 100], [m, DX[i]]))
out.push(`<line x1="100" y1="${MY}" x2="100" y2="${MY}" stroke="${C.peach}" stroke-width="4" stroke-linecap="round">${anim('animate', 'x2', grow)}</line>`)
out.push(`<circle cx="100" cy="${MY}" r="7" fill="${C.peach}"/>`)
mergeAt.forEach((m, i) => out.push(show([[m, T]],
  `<circle cx="${DX[i]}" cy="${MY}" r="8" fill="${C.orange}" stroke="${C.peach}" stroke-width="2"/>` +
  text(DX[i], MY + 28, tasks[i].id, { size: 13, anchor: 'middle', fill: C.dim, mono: true }), 0.15)))
out.push(text(860, MY + 5, 'one new dot for each merged task', { size: 13, fill: C.dim, anchor: 'end' }))

// flying task cards: lead -> board -> worker, then worker -> checker -> tests -> main
const card = t => `<rect x="0" y="0" width="64" height="24" rx="6" fill="${C.peach}"/>` +
  text(32, 17, t.id, { size: 14, mono: true, bold: true, fill: C.bg1, anchor: 'middle' })
tasks.forEach((t, i) => {
  const row = [351, rowY(i) + 6], wk = [BX[t.w] + 100, 355], ck = [ckX(t.w), STAGE_Y], ts = [tsX(t.w), STAGE_Y], main = [DX[i] - 32, MY - 12]
  const fr = [[t.fly[0], ...LEAD], [t.land[0], ...row], [t.fly[1], ...row], [t.land[1], ...wk]]
  out.push(show([[t.fly[0], t.land[0]], [t.fly[1], t.land[1] - 0.15]], move(fr, card(t)), 0.15))
  const [h, a, l, b, m, e] = t.path
  let fr2 = [[h, ...wk], [a, ...ck], [l, ...ck], [b, ...ts], [m, ...ts], [e, ...main]]
  let win = [[h, e - 0.15]]
  if (t.back) {
    const k = t.back
    fr2 = [[k.hand, ...wk], [k.ck, ...ck], [k.leave, ...ck], [k.wk, ...wk], ...fr2]
    win = [[k.hand, k.wk - 0.15], [h, e - 0.15]]
  }
  out.push(show(win, move(fr2, card(t)), 0.15))
})

// bubbles from you / the lead
const bubble = (x, y, w, h, tail, s, color) =>
  `<path d="${tail}" fill="${C.text}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${C.text}"/>` +
  text(x + 14, y + h / 2 + 5, s, { size: 15, fill: color || C.bg1, bold: true })
const youSays = s => bubble(130, 118, 400, 34, 'M146 118 L170 118 L108 96 Z', s)
const leadSays = (s, w) => bubble(130, 148, w || 188, 34, 'M146 182 L168 182 L112 208 Z', s)
out.push(show([[0.5, 4.5]], youSays('“add search, nicer errors, and dark mode”')))
out.push(show([[4.6, 8.5]], leadSays('3 tasks: T-1, T-2, T-3', 196)))
out.push(show([[21.6, 24.0]], leadSays('T-1 ready for review')))
out.push(show([[24.4, 26.8]], leadSays('T-2 ready for review')))
out.push(show([[29.2, 31.2]], leadSays('T-3 ready for review')))
out.push(show([[29 + D, 30.4 + D]], leadSays('added T-4 to the board', 196)))
out.push(show([[44.2, 45.9]], leadSays('T-4 ready for review')))
// approve button: shown, then pressed
const button = (s, a, click, b) => {
  const w = 22 + s.length * 8
  return show([[a, click]], `<rect x="125" y="110" width="${w}" height="26" rx="13" fill="none" stroke="${C.green}" stroke-width="2"/>` + text(125 + w / 2, 128, s, { size: 14, bold: true, fill: C.green, anchor: 'middle' }), 0.15) +
    show([[click, b]], `<rect x="125" y="110" width="${w}" height="26" rx="13" fill="${C.green}"/>` + text(125 + w / 2, 128, s + ' ✓', { size: 14, bold: true, fill: C.bg1, anchor: 'middle' }), 0.1)
}
out.push(button('approve T-1', 22.4, 23.0, 24.2))
out.push(button('approve T-2', 25.0, 25.6, 26.6))
out.push(button('approve T-3', 29.6, 30.0, 31.0))
out.push(button('approve T-4', 44.6, 45.0, 45.9))

// the scout's note to the lead
out.push(show([[27.5 + D, 30.6 + D]], move([[27.5 + D, 650, 160], [28.5 + D, 40, 270]],
  `<rect x="0" y="0" width="262" height="32" rx="6" fill="${C.yellow}"/>` +
  text(12, 21, 'src/search.ts:42 has no tests', { size: 13, mono: true, fill: C.bg1, bold: true }))))

// end card
out.push(show([[END, T]],
  `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="url(#bg)" stroke="${C.edge}" stroke-width="2"/>` +
  text(W / 2, 170, `<tspan fill="${C.peach}">You</tspan> direct.`, { size: 36, bold: true, anchor: 'middle' }) +
  text(W / 2, 222, `The <tspan fill="${C.orange}">lead</tspan> plans.`, { size: 36, bold: true, anchor: 'middle' }) +
  text(W / 2, 274, `<tspan fill="${C.worker}">Workers</tspan> build.`, { size: 36, bold: true, anchor: 'middle' }) +
  text(W / 2, 326, `<tspan fill="${C.scout}">Scouts</tspan> find what’s next.`, { size: 36, bold: true, anchor: 'middle' }) +
  text(W / 2, 378, `Everything on <tspan fill="${C.orange}">one board</tspan>.`, { size: 36, bold: true, anchor: 'middle' }) +
  text(W / 2, 436, 'symcc', { size: 28, bold: true, mono: true, fill: C.text, anchor: 'middle' }) +
  text(W / 2, 468, 'ORGANIZED · SUPERVISED · PROACTIVE', { size: 16, fill: C.orange, anchor: 'middle' }), 0.4))

out.push('</svg>')
console.log(out.join('\n'))
```
