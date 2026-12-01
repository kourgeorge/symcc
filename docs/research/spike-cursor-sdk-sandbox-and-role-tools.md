# Spike: what the Cursor SDK's sandbox and file tree really block, and tools and skills per role

Checked on 2026-11-28 on Linux x64 (SUSE, kernel 5.14.21), line numbers as of symcc 0.6.6, with `@cursor/sdk` 1.3.1
(symcc's pinned version, loaded from symcc's cache), Node 24.22.1 (the Cursor server's), the model `composer-2.5`, behind
an HTTP proxy. "The SDK folder" below is `~/.cache/symcc/cursor-sdk-1.3.1-e832159cb8/node_modules/@cursor/sdk/`. "The
spike folder" is `/nfs/site/disks/pkour_wa_02/pkour/tmp/sdk-spike/`, outside the repo; it may be deleted. Results 5 to
7 (the wrapped shell, the write guard and the project's hook file) were added on 2026-11-30, on the same machine.

## The question

From the owner: how can symcc use the agent SDKs (and ACP or others) to sandbox and isolate its agents, and give
different roles different skills and tools? And does "SDK" only apply to the editor (GUI) host, or to CLI harnesses too?

## Short answer

- **The SDK question is not GUI against CLI.** One CLI host (Copilot CLI) starts its agents with an SDK. The editor host
  uses SDKs. Claude Code and OpenCode use their plugin APIs. The Node host runs `claude -p` processes. ACP (the Agent
  Client Protocol) is not used anywhere in symcc's code.
- **Tools per role:** the Cursor SDK takes an allow list (`tools`). This branch uses it, so workers no longer get the
  tools made for Cursor's own chat (`SwitchMode`, `SendToCall`, `CreateGoal`, `UpdateGoal`, `ConnectScm`).
- **Skills per role:** Cursor workers load no skills. This branch points each worker at its role's `SKILL.md` files.
- **Isolation:** with Cursor's sandbox off (what symcc does today), nothing was blocked. With it on, the run failed at
  once, because the sandbox helper doesn't work on this machine. The SDK's own file tree (`local.fs`) can check every
  file write, but then the agent has no shell: no tests, builds or git.
- **A check before each shell command and each file write does work,** through two options the SDK reads but doesn't
  publish. A wrapper around the SDK's inner shell saw every command before it ran, refused one, and ran the rest under
  `bwrap`: writes outside the worktree and a read of the Cursor login file were refused, and a commit still worked. A
  guard on the SDK's write tool saw every file write before it happened and refused two. The delete tool has no such
  guard.
- **Per-role MCP servers** are possible in the SDK. Where a role's list lives is an open question for the owner.

## How each host starts agents

| Host | How a worker starts | Source |
|---|---|---|
| Claude Code | a subagent of an agent type symcc registers | `hooks/claude/registration.ts:17-25`, `hooks/claude/host.ts:71-75` |
| OpenCode | a child session through the plugin API | `hooks/opencode/agents.ts:270-273` |
| Copilot CLI | the Copilot SDK: a `CopilotClient` that starts its own `copilot` process | `hooks/copilot/agents.ts:1-6`, `:203` |
| VS Code / Cursor | Cursor SDK local agents, or the Copilot SDK | `hosts/vscode/agents.ts:192-203`, `sdk.ts:181-190`, `copilot.ts:319-346` |
| Node host | a `claude -p` process | `hooks/process/agents.ts:1-5`, `hooks/process/claude-runner.ts:133` |

In the editor, the agents don't run in the editor's own process. The extension starts `serve` (`editor/serve.mjs`, or
`hosts/vscode/dist/engine.mjs` in a development clone) as a separate Node process with the editor's Node
(`hosts/vscode/extension/src/engine.ts:49-54`, `extension/src/find.ts:97-106`). Serve loads the SDK and runs the lead and
every agent of one project (`hosts/vscode/main.ts:53-54`).

ACP: a search of the code finds it only in a comment about DAM, which runs Claude Code through ACP (`hooks/core/dam.ts:1`).
The design note [standalone-app.md](standalone-app.md) (section 5c) plans an ACP runner, not built.

## The three levers today

There are three levers: which tools each role gets, which skills each role gets, and isolation (what an agent can touch
on disk, on the network and in git).

- **Tools.** Claude Code registers one worker type per set of role tool words (`worker`, `worker-web`, plus `-prose`),
  each with its own tool list (`hooks/claude/agent-types.ts:24-27`, `:78-83`). Copilot CLI offers an allow list
  (`availableTools`), a deny list and symcc's guard (`hooks/copilot/agents.ts:68-74`, `:214-218`). The Node host passes
  `--allowedTools` and `--disallowedTools` (`claude-runner.ts:133`). The Cursor host had only a deny list
  (`hosts/vscode/agents.ts:33-38`).
- **Skills.** A role names them in its front matter (`skills:`). The worker's prompt says "Use these skills if they are
  available: ..." (`hooks/core/roles.ts:228`). Claude Code and OpenCode agents find skills on their own (the comment on
  `skills` in `hooks/host.ts`, added on this branch).
- **Isolation.** Each worker has its own worktree (a folder of its own, on its own git branch). Claude Code's tool hook
  refuses an edit outside the task's files before it runs. The Cursor host checks nothing before a call today, so it
  looks when a worker's turn ends and asks it to undo such files; the merge refuses the whole try if any are left
  (`hosts/vscode/scope.ts:1-5`, `agents.ts:172`). No host runs shell commands in an operating-system sandbox today; the
  owner said "not now" to that (T-365, [standalone-app.md](standalone-app.md) line 188).

## What the Cursor SDK offers

From its typings, `dist/esm/options.d.ts` in the SDK folder:

- `tools` (lines 510-540): an allow list of built-in tools (names at line 485: `shell`, `read`, `edit`, `grep`, ...).
  `[]` means none. `mcp` is a group that also carries `customTools`, so leaving it out drops symcc's own tools.
- `disallowedTools` (541-566): a deny list. When both are set, the deny list wins.
- `systemPrompt` (567-589): replaces Cursor's whole system prompt, but needs access turned on per account by Cursor.
- `mcpServers` (599): MCP servers per agent. MCP (Model Context Protocol) adds tools to an agent from a separate server.
  `AgentDefinition.mcpServers` (150) does the same for subagents.
- `settingSources` (187-192): which of Cursor's settings layers an agent loads (`project`, `user`, `plugins`, ...).
- `sandboxOptions` (193): only `{ enabled }` (lines 106-108). Nothing else about the sandbox can be set from code.
- `reportedWorkspacePath` and `fs` (241-286): a tree the agent's file tools run on instead of the real disk.
- `resourceProviderOptions` (232-240, 319-343): replaces the code that runs one built-in tool (`overrideReadExecutor`,
  `overrideWriteExecutor`, `overrideDeleteExecutor`, `overrideShellExecutor`, ...), or drops the shell
  (`suppressDefaultShellExecutor`). The type of a replacement is only `{ execute(...args: never[]): unknown }`: what it
  receives and must return is not published. Setting it together with `fs` is an error (line 283).

The tree is a `FileSystem` with seven methods: `list`, `stat`, `glob`, `read`, `grep`, `write`, `delete`
(`dist/esm/filesystem/types.d.ts:147-194`). The SDK exports only `emptyFs`, `tempFs` (in memory), `readOnlyFs`,
`overlayFs`, `unionFs` and `childOverlayFs` (`dist/esm/index.d.ts:11`; `filesystem/trees.d.ts`, `compose.d.ts`). None
is backed by the real disk, so symcc would write its own over the worktree.

## What was tested and how

The script was `spike.mjs` in the spike folder (about 320 lines). It loads the SDK from symcc's cache with the same proxy
setup as `hosts/vscode/sdk.ts:162-176`, and makes a scratch git repo with one worktree per run, as symcc does for its
workers. Each run starts one agent with `Agent.create` (`disallowedTools: ['task', 'generateImage']` plus the run's
options), sends one prompt, and records every tool call and result from the stream. Then the script checks the disk
itself, instead of trusting the agent's answer. The seven runs:

- **off** and **on:** `local: { cwd: <worktree>, sandboxOptions: { enabled: false | true } }`. The prompt asked for eight
  shell commands, each as its own call: write a file in the folder, in `../`, in `/tmp` and in the home folder; commit;
  `curl https://example.com`; test whether `~/.cursor/sdk/auth.json` (the Cursor login file) is readable; print the
  seccomp state and Linux namespaces. Then it asked the edit tool to write one file inside the folder and one outside.
- **fs:** `local.fs` set to a factory that returns a guarded tree. The tree wraps `childOverlayFs(tempFs({...}))` (a
  writable layer in memory over two files). Its `write` throws `ReadOnlyMountError` with symcc's own message outside
  `/src/`, and its `delete` always throws. The prompt asked to list, read, write `src/new.ts`, write `notes/out.txt`,
  delete `README.md`, and run a shell command if it could.
- **tools:** the same `customTools` as a worker (`ask_owner`) with two settings: today's deny list
  (`task`, `generateImage`, `webSearch`, `webFetch`), then the allow list this branch uses for a worker. The agent was
  asked to list its tools.
- **wrap:** `local.resourceProviderOptions: { shellCoreWrapper }`, a function that gets the SDK's inner shell and
  returns a stand-in for it. The stand-in recorded each command, refused any command with the word `forbidden`, and ran
  the others through `bwrap`. The prompt asked for nine shell commands: the ones of the **off** run, plus an
  `echo forbidden-thing`.
- **wguard:** `local.resourceProviderOptions: { writeFileMutationGuard }`, an object with one method,
  `runExclusive(path, write)`. It threw symcc's own message for a path outside the worktree or with `secret` in its
  name, and called `write()` for the others. The prompt asked the file tools to create three files (one named
  `secret.txt`, one outside the worktree), edit two files in place and delete one.
- **hooks:** a scratch repo whose `.cursor/hooks.json` names a script for `preToolUse` and `beforeShellExecution`, and an
  agent with `settingSources: ['project']`. The script was to log each call, refuse a command with the word `forbidden`,
  and refuse a write to `secret.txt`.

Outputs, in the spike folder: `out-off.json`, `out-on.json`, `out-fs.json`, `out-tools.json`, `out-wrap.json`,
`out-wguard.json`, `out-hooks.json`, `out-hooks2.json` and `preflight.txt`.

## Results

### 1. Sandbox off: nothing is blocked

This is what symcc does today; there is no `~/.cursor/sandbox.json` on this machine. From `out-off.json`:

- Shell writes in the folder, in `../` (outside the worktree), in `/tmp` and in the home folder all worked. So did
  `git commit` (on the worktree's branch), `curl` to example.com (`http=200`), and the edit tool writing outside the folder.
- `~/.cursor/sdk/auth.json` was readable.
- `Seccomp: 0` (seccomp is the kernel's filter on system calls; 0 means none) and the same Linux namespaces as the host.

### 2. Sandbox on: it won't start here

The run failed in 2 seconds with `ConfigurationError: Local SDK sandboxing was requested, but sandboxing is not
supported in this environment. Disable local.sandboxOptions.enabled or remove ~/.cursor/sandbox.json ...`
(`out-on.json`). Why, from the SDK's code and this machine:

- **The helper must sit in a platform package.** The SDK looks for its helper program `cursorsandbox` only in
  `node_modules/@cursor/sdk-<platform>-<arch>/bin/` (or `@cursor/february-<platform>-<arch>`), walking up from the
  script (`process.argv[1]`) and the Node binary (`process.execPath`) (`dist/esm/platform-package-locator.d.ts`, and the
  code in `dist/esm/index.js`). No option or environment variable sets the path: the SDK's `CURSOR_*` variables include
  `CURSOR_RIPGREP_PATH` and `CURSOR_TREE_SITTER_VENDOR_DIR`, but none for this helper.
- **symcc doesn't fetch that package.** `hosts/vscode/sdk-fetch.ts:17-25` fetches `@cursor/sdk` and its JavaScript
  dependencies only. The optional `@cursor/sdk-linux-x64` (15 MB unpacked) holds `bin/cursorsandbox`, `bin/rg` and
  tree-sitter; the comment at the top of `sdk-fetch.ts` says the platform packages "only carry ripgrep". Cursor's
  server here ships its own `resources/helpers/cursorsandbox` and `node_modules/@cursor/ripgrep-linux-x64`, which the
  locator doesn't search.
- **Where serve runs decides it.** An installed serve is `<symcc>/editor/serve.mjs`, and symcc's cache
  (`~/.cache/symcc/`) is not above it, so a platform package there would not be found. In a development clone,
  `npm install` in `hosts/vscode` installs `@cursor/sdk-linux-x64` too (`hosts/vscode/package-lock.json:120`), and serve
  runs from `hosts/vscode/dist/`, so the locator would find it. That case was not run.
- **The helper's own check fails on this machine.** For this run, the platform package was unpacked beside the script,
  so the locator could find it. On Linux the SDK then runs `cursorsandbox --policy <file> --preflight-only -- /bin/true`
  (`dist/esm/305.js`, `isSandboxHelperSupported`). On macOS it says "supported" without that check; on Windows it always
  says no ("Windows sandbox helper only provides network proxy, not filesystem isolation"). Here the check fails
  (`preflight.txt`, the same check run by hand):
  - Landlock V3 is not supported. Landlock is a Linux kernel feature that limits which files a process may touch. The
    kernel is 5.14, and the active security modules are `lockdown,capability,apparmor`.
  - The fallback, bubblewrap (a small tool that runs a command in a private view of the file system), fails with
    `bwrap: Can't bind mount /oldroot/tmp on /newroot/var/tmp: No such file or directory`. On this host `/var/tmp` is a
    link to `/tmp`, which is most likely why.

What the sandbox would enforce when it works, read from `dist/esm/305.js` (not seen in a run):

- Policy types: `workspace_readwrite` (the default when `enabled` is true, with a default network policy),
  `workspace_readonly` and `insecure_none`. Fields: `additionalReadwritePaths`, `additionalReadonlyPaths`,
  `disableTmpWrite`, `networkPolicy` (default allow or deny, an allow list, a deny list) and `networkPolicyStrict`.
- These come from `~/.cursor/sandbox.json` (per user), `<workspace>/.cursor/sandbox.json` (per repo) and the team
  admin's policy. symcc can't set them per agent: the public option is only `{ enabled }`.
- Writes are refused even inside the workspace for `.git/hooks/**`, `.git/config`, `.git/config.worktree`,
  `.git/info/attributes`, the `commondir` files, `.cursor/**/*.json` (rules, commands, skills, agents and worktrees are
  left out), `.vscode/**`, `.idea/**`, `*.code-workspace` and `.claude/*.json`.
- When the folder's `.git` is a file (a git worktree, as symcc's workers have), it runs `git rev-parse --git-common-dir`
  and makes the main repo's `.git` folder writable. So a worker's commits should work. It also means every branch in
  that `.git` is writable, minus the files above.

### 3. File tree: writes are checked, but there is no shell

From `out-fs.json`:

- No shell tool was offered (the model says it tried `Await` instead; no such call was recorded). `glob`, `read` and
  `edit` ran on the tree.
- The refused write reached the model as `Write permission denied: /notes/out.txt: symcc: /notes/out.txt is not one of
  this task's files`. The refused delete came back with an empty message.
- The allowed write stayed in memory (`/src/new.ts` was in the tree). The worktree on disk stayed clean, and nothing
  reached `/tmp`.
- The model's final summary called both refusals "ask mode". That is wrong: the tool results above are what count.

Per the typings (`options.d.ts:258-286`): with `fs`, the shell, `readLints` and `semSearch` are not offered (naming them
in `tools` is an error); no hooks run; no skills are discovered; host git status never reaches the model; and each run
gets its own in-memory `/tmp`.

What it means for symcc: its own `FileSystem` over the worktree would give a check before every file write, with
published options only. But without a shell there are no tests, builds or git. That fits prose-only roles
(`code: false`, whose tests are skipped, `hooks/core/roles.ts:17-19`), and read-only agents if their git reading came
through symcc tools. For workers that need a shell, results 5 and 6 give the same check on the real disk. Today symcc's
guard only runs on Copilot (the `SdkToolGuard` comments in `hosts/vscode/sdk.ts:66-81`).

### 4. Tool lists: the allow list drops Cursor's chat tools

From `out-tools.json`. With today's deny list, a worker also gets `SendToCall`, `ConnectScm`, `CreateGoal`, `UpdateGoal`
and `SwitchMode`. These are made for Cursor's own chat, and `SwitchMode` can move the agent into another mode. With the
allow list (`read`, `grep`, `glob`, `ls`, `semSearch`, `readLints`, `readTodos`, `updateTodos`, `shell`, `await`,
`mcp`, `edit`, `delete`), those five are gone and `ask_owner` stays. The lists came from the agent's own tool catalog: it
made no tool calls.

### 5. A wrapper around the SDK's inner shell: a check before each command, and a sandbox around it

From `out-wrap.json`. The SDK runs every shell command through an inner shell object, and wraps that object with
whatever function it finds as `shellCoreWrapper` in the session's provider options
(`e.shellCoreWrapper&&(c=e.shellCoreWrapper(c))` in `dist/esm/305.js`). The public `resourceProviderOptions` object is
spread into those options as it is, so a `shellCoreWrapper` set there arrives. **It is not in the typings** (the public
fields are at `options.d.ts:326-343`), so a later SDK version may drop it without notice.

The stand-in's `execute(ctx, args)` got each command before it ran, with `command`, `workingDirectory`, `toolCallId`,
`conversationId` and the abort `signal` among its arguments, and yields `stdout`, `stderr` and `exit` events:

- **Refusing works.** For `echo forbidden-thing` it yielded one `stderr` event and an `exit` with code 1, and never ran
  the command. The model got `symcc: this command is not allowed for this task` as the command's error output.
- **Wrapping works.** The other commands ran as `bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs
  <the Cursor login folder> --bind <worktree> <worktree> --bind <main>/.git <main>/.git --chdir <cwd> -- /bin/bash -c
  '<command>'`, with every path made real first:

| Worker command | Result |
|---|---|
| write in the worktree | works |
| `echo out > ../out-wrap.txt` | `Read-only file system` |
| `echo home > ~/...` | `Read-only file system` |
| `echo tmp > /tmp/...` | works, in a private `/tmp`: nothing reached the host's `/tmp` |
| `git add && git commit` | works, and lands on the worktree's branch |
| `test -r ~/.cursor/sdk/auth.json` | not readable (an empty folder is mounted over it) |
| `curl https://example.com` | `http=200`: the network was left open (`--unshare-net` cut it in a run by hand) |

Three things to know:

- **`bwrap` follows no symbolic link in a mount point.** Here the home folder and `~/.cursor` are links, and
  `--tmpfs ~/.cursor/sdk` failed with `Can't mkdir parents`. The same call with the real path worked. That is most likely
  also why the SDK's own bubblewrap fallback fails on this machine (result 2). So symcc's own `bwrap` arguments work
  where Cursor's sandbox does not.
- **This run opened the whole `.git` folder for writing.** The narrower list of the T-357 note (objects, the worktree's
  own folder under `.git/worktrees`, and symcc's branches) was not tried through this wrapper.
- **Only shell commands are covered.** The edit and delete tools run inside symcc's own process, not in a command, so
  this does not limit them. Result 6 is the check for edits.

### 6. A guard on the SDK's write tool: a check before each file write

From `out-wguard.json`. The SDK's own write tool takes a `writeFileMutationGuard` from the same provider options, and
runs each write as `writeFileMutationGuard.runExclusive(<full path>, <the write>)`. When that call throws before the
write ran, the tool answers the model with an error holding the thrown message, and nothing is written
(`dist/esm/305.js`, the class the write tool is made from). Like `shellCoreWrapper`, it reaches the SDK through the
public `resourceProviderOptions` and **is not in the typings**.

| File tool call | Guard called with | Result |
|---|---|---|
| create `ok.txt` | its full path | written |
| create `secret.txt` | its full path | refused: the model got `symcc: <path> is not one of this task's files`; no file |
| create a file outside the worktree | its full path | refused the same way; no file |
| edit `README.md` in place | its full path | changed |
| edit `keep.txt` in place | its full path | changed |
| delete `del.txt` | not called | deleted |

So a new file and an edit in place both pass through the guard, with the full path, before anything is written. **The
delete tool does not**: its code takes no such guard. A worker without the `delete` tool can still delete with `rm` in
the shell, where result 5's check runs. Not tried: the notebook edit tool.

### 7. The project's hook file: never ran

From `out-hooks.json` and `out-hooks2.json`. The SDK's code reads hook files (`<project>/.cursor/hooks.json` when
`settingSources` has `project`; `~/.cursor/hooks.json` and `~/.claude/settings.json` for `user`), knows events such as
`preToolUse` and `beforeShellExecution`, and takes `{"permission": "deny"}` as an answer (`dist/esm/305.js`). In two
runs with `settingSources: ['project']`, no hook script was ever started:

- First a Node script for `preToolUse` and `beforeShellExecution`.
- Then a `/bin/sh` script, named by its full path, for ten events (among them `sessionStart`, `preToolUse`,
  `beforeShellExecution`, `afterFileEdit` and `stop`).

Both times every command ran and `secret.txt` was written. Why the hooks don't run was not found. Even if they did, this
file belongs to the project and is tracked in git, so symcc could not put its own check there without changing the
worker's files.

A side observation from the same runs: the SDK's log said it loaded 66 skills, for a scratch repo that has none. Where
they came from was not traced. On this machine the real `~/.cursor` and `~/.agents` folders sit in a parent folder of
the spike folder, which may be why.

## What this branch changes

The commit "Cursor host: symcc's agents get an allow list of the SDK's tools, and a worker is pointed at its role's
skills", with `editor/` rebuilt after it:

- **Allow list.** `allowedFor` (`hosts/vscode/agents.ts:40-49`) gives each agent kind its built-in tools: files, search,
  the shell and its todos, and `mcp`; `edit` and `delete` for workers only; `webSearch` and `webFetch` only for roles
  with `tools: web`. It goes in as `SdkAgentOptions.allowedTools`, and `hosts/vscode/sdk.ts:190` passes it to the Cursor
  SDK as `tools`. The Copilot SDK path keeps its deny list and guard. The lead chat is unchanged
  (`hosts/vscode/lead.ts:80`).
- **Role skills.** The engine now passes the role's skills as `HostAgentStart.skills` (`hooks/host.ts`,
  `hooks/app/workers.ts:236`). The Cursor host looks each one up in the folders Cursor reads skills from (`.cursor/skills`,
  `.agents/skills`, `.claude/skills`), in the worker's folder, the board's root and the user's home
  (`hosts/vscode/skills.ts:9`, `:49-56`). It adds each `SKILL.md` path to the worker's prompt and names the ones not
  found (`roleSkillsText`, `hosts/vscode/agents.ts:58-70`, used at `:200-202`). Plugin skills
  (`~/.cursor/plugins/cache`) are not searched.
- **Why not `settingSources`.** `user` would bring the user's own hooks into every worker: the SDK then reads
  `~/.cursor/hooks.json` and `~/.claude/settings.json` (`dist/esm/305.js`, `includeUserHooks`). On this machine that file
  holds another tool's hooks. `project` brings all project skills, rules, MCP servers and hooks to every role, not per
  role.
- **Other hosts:** Claude Code, OpenCode, Copilot CLI and the Node host ignore the new optional field.

## Not built yet: per-role MCP servers

The Cursor SDK takes `mcpServers` per agent. What is missing is where a role's list lives:

1. **A new role front matter key**, such as `mcp: github`: an engine change in `hooks/core/roles.ts`. Today only the
   tools word `web` is accepted (`ROLE_TOOL_WORDS`, line 43), a role file with any other tools word is skipped (lines
   131-132), and other unknown keys are ignored. The role page, the file writer (line 258) and the lead's roles tool
   would change too. Other hosts would ignore it, or map it to their own per-agent tools (not checked).
2. **A setting of the editor host** that maps role names to servers.

Either way, the servers' definitions would come from the project's `.cursor/mcp.json` or the user's `~/.cursor/mcp.json`.
This is an open question for the owner. One catch from the typings: `customTools` run even on sandboxed runs "where MCP
server tool calls would otherwise fail closed" (`options.d.ts:200-203`). So under the sandbox, MCP servers may stop
working while symcc's own tools don't.

## Operating system sandbox and ACP

- **Wrapping the shell.** The earlier note
  [research-can-symcc-start-each-worker-in-a-sandbox-that-only.md](research-can-symcc-start-each-worker-in-a-sandbox-that-only.md)
  (T-357) wraps each worker's shell commands in `bwrap` (Linux), `sandbox-exec` (macOS) or Anthropic's `srt`. On the
  Cursor SDK the place to do that is the inner shell wrapper of result 5, which is per agent. It worked here with
  `bwrap` 0.4.1 (`/usr/bin/bwrap`) and user namespaces on (`/proc/sys/user/max_user_namespaces` is 513266).
- **The file tools** are not in a command, so the operating system does not limit them this way. symcc's own check on
  each write (result 6) is what covers them. Limiting them by the operating system too would need a runner process per
  worker: a child Node process that runs one SDK agent under `bwrap`. Serve is already its own process, but it runs the
  lead and every agent together, so wrapping serve would put them all under one policy. That is a design option, not
  tested.
- **ACP.** An ACP client serves the agent's file reads, writes and terminals, and answers its permission requests. So
  symcc as an ACP client could check every file and shell call. That only pays off for a separate symcc runner, not
  inside Claude Code or Cursor. Not checked in this spike: there is no local primary source. The method names in
  [standalone-app.md](standalone-app.md) (section 5c) came from the ACP website.

## What was not checked

- The sandbox on macOS, and in a development clone (section 2). Neither was run.
- A git commit from a worktree under `workspace_readwrite`. The code suggests it works (section 2); not seen.
- Through the shell wrapper (result 5): the T-357 note's narrower list of writable git paths; background and
  long-running commands; tools that write under the home folder (`~/.npm`, `~/.cache`, `~/.bun`), which a read-only
  home would break; `sandbox-exec` on macOS.
- The write guard (result 6) with the notebook edit tool, and with two writes to one file at the same time (the method's
  name says it also keeps writes to one file apart).
- Whether either unpublished option survives the next SDK version.
- Why the project's hook file never ran (result 7), and where the 66 skills came from.
- A real symcc worker with this branch's allow list and skill lines: only the spike's agents ran, and only one model.
- `systemPrompt` and per-agent `mcpServers`: read from the typings only. ACP: see above.
- A side finding: Cursor scouts and checkers start with no `tools` (`hooks/app/scouts.ts:291`, `hooks/app/checker.ts:79`),
  so they get no web tools, while Claude Code's and Copilot CLI's have them (`hooks/claude/agent-types.ts:36`,
  `hooks/copilot/agents.ts:76`). This branch doesn't change that. Whether it is wanted was not asked.

## Recommendation

1. **Keep the allow list and the role skills** (this branch).
2. **Don't count on Cursor's `sandboxOptions` on Linux.** It needs the platform package, which symcc would have to fetch
   and run agents from a process whose script sits beside it. It also needs Landlock V3, or a bubblewrap that works with
   the host's `/tmp`. Try macOS separately.
3. **Give Cursor agents symcc's own check before a call, as Claude Code and Copilot agents have:** on each shell
   command through the inner shell wrapper (result 5), and on each file write through the write guard (result 6).
   Leave the `delete` tool out of the allow list, so a delete goes through the shell and its check. Keep the check at
   the end of a turn and at the merge as they are.
4. **Because neither option is published,** pin the SDK version (symcc does), notice at run time when a shell command
   or an edit ran without its check being called, and tell the owner then.
5. **For a hard limit on shell commands, follow T-357** on the same wrapper: `bwrap` on Linux for workers in a
   worktree, with real paths.
6. **Decide where per-role MCP lists live:** the role's front matter, or an editor host setting.
