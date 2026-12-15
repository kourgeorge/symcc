# Investigate: workers in containers or VMs, on a remote server that keeps working when the lead is off

Kept from task T-1511.

## Question

Can symcc run its workers in containers or VMs, maybe on a remote server that keeps working while the lead (your Claude Code session) is off? The goals are five: safety (a worker sees only its own copy), a clean environment per project, more capacity than one laptop, other systems (Linux, Windows), and work that goes on with the lead off. Which level (an OS sandbox, a container per worker, a VM or server) fits which goal? How would you connect to it, what could symcc delete once workers run in a box, what are the risks, and what are the steps?

## Answer

Line numbers are from the code as it was on 2026-12-07, when T-1511 ran; they may have moved since.

### Short answer

One design covers all five goals. Run symcc's engine (the Node host, kept running as `symcc serve`) on an always-on Linux machine, and start every worker, checker and test run in its own container (a "box"). A box sees only its own copy, read-write, and the repo's `.git`, read-only. You reach it from your laptop, phone or VS Code over ssh or Remote Control, as a lead that doesn't drive the board.

Most of the parts exist: the Node host, the process runner, the driver/follower split and the merge line. What's new is small:
- a box wrapper around the `claude -p` command;
- a mode where the Node host stays open;
- tests run inside the box;
- one safety check at hand-back;
- a "while you were away" summary for the lead.

You can try running symcc on a server today with no code at all (step 0 below).

### 1. Which level fits which goal

| Goal | OS sandbox on your Mac (T-357; built only in the Cursor host) | Container per worker | VM or remote server |
|---|---|---|---|
| Safety | Limits writes only. Reads the whole disk. Wraps Bash, not Read/Edit | Yes: sees only its copy, and every tool runs inside | Strongest (its own kernel) |
| Clean environment | No | Yes: one image per project | Yes, but one whole machine per setup |
| More capacity | No | No (still one laptop) | Yes |
| Other systems | No | Linux from a Mac (Docker and Podman run a Linux VM) | Linux. Windows only as a Windows machine |
| Keeps working with the lead off | No | No | Yes, if the engine lives there |

Anthropic's own docs agree ([sandbox environments](https://code.claude.com/docs/en/sandbox-environments)):
- "The sandboxed Bash tool on its own constrains only shell commands, so it is not sufficient for fully unattended runs."
- Unattended runs belong "inside a container, a VM, or the sandbox runtime".

**The one design: symcc runs on a box, and each worker runs in a box.**
- The engine is the Node host, one long-running process on the machine that holds the board and the repos.
- Workers, checkers, scouts and test runs start as `podman run` or `docker run` of the project's image, through the runner that exists today.
- The code is the same on your laptop (you get safety and a clean environment) and on a server (you get all five goals). The only difference is where you start it.
- Windows: Windows containers need a Windows host ([Microsoft FAQ](https://learn.microsoft.com/en-us/virtualization/windowscontainers/about/faq), [version compatibility](https://learn.microsoft.com/en-us/virtualization/windowscontainers/deploy-containers/version-compatibility)). So Windows work means a Windows machine (VM or cloud) running its own Node host. The Node host already does real board work on Windows in CI (`docs/architecture.md:54`).

### 2. Running when the lead is off

The board and the engine must live on the always-on machine. There are two ways, cheapest first.

**(a) No code.** Run today's Claude Code with symcc on the server, inside tmux. The lead never goes off, and your laptop is only a window into it. Remote Control's docs say: "If you run `claude` from a terminal on a remote machine, start it inside `tmux` or `screen`". Workers are still Claude Code subagents there, not boxed.

**(b) The engine runs alone.** `symcc serve` drives the board. When you open Claude Code on that project on the server, it starts as a follower: it shows the board and can add, change and approve tasks, but it starts nothing (`docs/running-on-its-own.md:119-125`). The driver does the merges.

**Already there:**
- `hosts/node/`: a Host made of plain Node calls; `processAgents` with `claudeRunner` (`engine/process/`); leftover processes are cleaned up through `.symcc/processes.json`.
- Driving and following: `lead.json` with a heartbeat every 30 s that counts as stale after 3 min, plus the hand-over.
- The merge line: one merge at a time, even across processes.
- An event log, `.symcc/events.jsonl` (the last 5,000 events, `engine/app/events.ts`).
- A digest for the lead every 2 hours (`engine/core/digest.ts:6`).
- The Node host keeps the lead's updates until someone asks for them (`wakeLead: 'next-turn'`).
- The engine/client split, with its list in `engine/engine.ts`.

**Missing:**
- **A session that stays open.**
  - Today `hosts/node/session.ts:36` refuses any start outside a `tick` ("started only by a tick").
  - Its timers don't keep the process alive (`hosts/node/host.ts:164`, `main.ts:112`).
  - `serve` would be: open a session, allow starts, keep the process alive, stop cleanly on SIGTERM. Until then, a shell loop of `tick` in tmux works as a stop-gap.
- **Board updates for a lead that doesn't drive.** "A session that does not drive gets no Board update" (`engine/app/lead.ts:244-248`). Its panel redraws, but its lead isn't woken. So the lead needs a catch-up when you come back (T-520).
- The VS Code `serve` (`hosts/vscode/main.ts`) does run for a long time. But it stops when the editor closes (`main.ts:262,268`) and runs Cursor or Copilot agents, so it isn't the base for this.

**How you connect, best first:**
1. ssh, `tmux attach`, and `claude` on the server: a follower lead with the panel. No code needed.
2. Remote Control on that session, from the phone or claude.ai. It needs a full `/login` on the server: API keys aren't supported, and the long-lived `setup-token` token "can't establish Remote Control sessions" ([remote-control](https://code.claude.com/docs/en/remote-control), [authentication](https://code.claude.com/docs/en/authentication)).
3. VS Code Remote-SSH, so you edit the server's checkout directly. symcc's own extension is `"extensionKind": ["workspace"]` (`hosts/vscode/extension/package.json:33-35`), which in VS Code means it runs on the remote side. I didn't try it, and Claude Code's VS Code docs don't say where its extension runs under Remote-SSH.

**Not recommended:**
- A board synced between machines (Dropbox, Syncthing). `board.lock` and `lead.json` assume one disk, so two machines could both drive.
- An HTTP API on the engine (T-336's L3) is for later, and only if you want a laptop screen without ssh.

**Where your code lives:** the server's checkout becomes the one symcc merges into, and symcc never pushes or pulls. If you also edit on the laptop, you sync through a shared remote by hand. Editing on the server (Remote-SSH) avoids that.

**Catch-up:** on your first prompt after time away, symcc would send one "while you were away" update built from `events.jsonl`: what merged, what failed, what waits for you, which scout reports wait (T-520). While the lead is off, scout findings in `auto` mode wait too, because "auto: the lead decides" (`engine/core/scouts.ts:60`). So unattended work only gets through tasks already on the board.

### 3. Workers in containers

**What I tested** on this Mac: Podman with its applehv VM, a throwaway Debian image with git and Node, and a repo with a worktree at `.symcc/worktrees/T-1`. Everything was in /tmp and is now removed; the VM is stopped again.

| Inside the box | Result |
|---|---|
| Your checkout | Only `.git` and `.symcc` are visible. An uncommitted file in it: "No such file" |
| Write in its own folder | Works. On the Mac the file is owned by you (uid 501) |
| Write into `.git` | "Read-only file system" |
| `git status`, `git log`, `git diff` | Work |
| `git add`, `git commit` | Refused (`index.lock`: read-only) |
| `git branch -f main`, `git config core.fsmonitor` | Refused |
| Node writes a file under your checkout's path | As root it lands in the container's own layer, and the Mac is unchanged. As uid 1000: permission denied |
| `/Users` | Not there |
| Start an empty container | 0.25 to 0.30 s once the VM is up. Building the image took 40 s |
| SIGTERM to `podman run --init` | The container stops |
| SIGKILL to `podman run` | **The container keeps running.** It has to be removed by name |

**The design:**
- **Command.** The box wraps the existing `claudeRunner` command, roughly: `podman run --rm -i --init --name symcc-<agent> --label symcc.root=<root> -v <folder>:<folder> -v <repo>/.git:<repo>/.git:ro -w <folder> -e CLAUDE_CODE_OAUTH_TOKEN --cpus 2 --memory 4g --pids-limit 1024 <image> claude -p ...`. It keeps the same `AgentRunner` shape (`engine/process/agents.ts:38-52`), so stopping, `processes.json` and result reading don't change.
- **Image.** One image per project, which you build from the project's own Dockerfile or devcontainer. It needs `claude`, `git` and a non-root user (Claude Code refuses `--dangerously-skip-permissions` as root). symcc would ship one example Containerfile, with no rules per stack. The one setting is the image name; start with a `--box <image>` option, next to `--claude` and `--model`.
- **Login.**
  - `claude setup-token` makes a one-year subscription token for `CLAUDE_CODE_OAUTH_TOKEN` ("For CI pipelines, scripts, or other environments where interactive browser login isn't available"). `ANTHROPIC_API_KEY` is the pay-per-use alternative.
  - `-e NAME` with no value passes the value from serve's own environment, so it never appears on a command line ([docker run docs](https://docs.docker.com/reference/cli/docker/container/run/)). Never put it in the image.
  - `--bare` mode doesn't read the OAuth token.
- **Mounts.**
  - Its folder read-write; the repo's `.git` read-only; an errand's outside folders read-write.
  - For scouts, the project read-only.
  - Nothing from your home folder. Your global `~/.claude/CLAUDE.md` isn't in the box unless mounted read-only.
- **Git.**
  - **Recommended: keep the shared worktree.** The worker doesn't commit, because symcc already stages and commits at hand-back (`engine/app/review.ts:109` `git add -A`, then `commitTry`). The cost: workers lose their own merge, rebase and cherry-pick (allowed since T-1053).
  - **A clone per worker** gives full git inside the box, but the board machine may then only fetch from it, never run git in it. I tested this with a clone holding a hostile config and hooks:
    - `git fetch` of its branch ran nothing.
    - `git status`, `add` and `commit` run inside it on the host ran its `core.fsmonitor` and its post-commit and reference-transaction hooks, even with `--no-verify`.
  - symcc runs git and tests in the worker's folder in many places, so clones are a big change. Keep them for later, for workers on another machine.
- **Network.** Left open: workers need api.anthropic.com and package registries. An allow-list firewall is possible (Anthropic's `init-firewall.sh`, which needs NET_ADMIN), but it means a domain list per project, so not at first.
- **Limits.** Fixed CPU, memory and process limits; Podman accepted them.
- **Stopping.** `--init` plus SIGTERM works. When symcc stops everything, and when serve starts, it should `rm -f` every container with the board's label.
- **The debrief turn (T-656)** needs the session file, which `--rm` throws away. In the first version, run without the follow-up; the runner already falls back to asking for notes in the report (`agents.ts:46-48`).
- **Permissions inside.** All tools allowed (`dontAsk`, with Read, Edit, Write and Bash), because the box is the boundary.
- **Linux and Windows.** Linux from the Mac through Podman's or Docker's VM (arm64; amd64 by emulation wasn't tested). Windows: a Windows machine, as in section 1.

### 4. What boxes let symcc delete, and what stays

**Can go, for workers that run in a box (the Node host runner):**
- The git deny rules and the git alias lookup in `engine/process/claude-runner.ts`. Nothing in git can be written from inside, and there are no push credentials.
- The per-file edit rules and the scratch rules. The box allows every edit in the folder, and the merge-time scope check checks the file list once (T-1462's option A).
- Prompt lines that exist only because of the text guard: "never touch the main project folder", no here-documents, full paths, `..`, the git rule lists (`prompts/change.ts`), and the org-mem notes about them.
- The Claude Code host's hook guards (`path-guard`, `git-guard`, `bashOutsideFolder`) can go only when every worker runs in a box, meaning you drive with serve alone. While Claude Code subagents are workers, these guards stay.

**Stays:**
- The merge-time scope check, the secret-file filter, tests, the checker and review.
- The time limit and the guards on stopped or unknown agents.
- The default-branch and force-push rule. It stops mattering unless you put push credentials in the box.

**New things needed:**
- **A hand-back check for nested repos (this hole exists today too).** I tested it: a worker leaves `sub/` with its own `.git` and a hostile `core.fsmonitor`. symcc's `git add -A` stages it, and the next `git status` on the host runs it. In the test, both `git -c core.fsmonitor=false` and `git -c diff.ignoreSubmodules=all` blocked it. The plainest rule: a worker folder holding a nested `.git` fails at hand-back.
- **Tests in the box.** Test commands run on the board machine, in the worker's folder (`engine/app/review.ts:471`), so the worker's code runs there. Until tests run in the box too, the safety stops at the test step.

### 5. Risks and costs

- **Secrets.**
  - The worker can read the token inside its box, and the open network lets it send it out. Anthropic says dev containers "do not prevent a malicious project from exfiltrating anything accessible inside the container, including the Claude Code credentials" ([devcontainer](https://code.claude.com/docs/en/devcontainer)).
  - Use a token you can revoke, and keep `~/.ssh`, cloud credentials and git push credentials out of the boxes. Better still, keep them off the server.
- **Tokens with nobody watching.**
  - Today's limits: `max_parallel` 3 and `max_minutes` 45 (`engine/core/board-file.ts:368`), with a stop at twice the limit when nobody answers.
  - A subscription's own usage limits make work stall rather than cost more.
  - `claude -p --max-budget-usd` caps each run; I didn't check whether it counts under a subscription login.
  - A board-wide budget for unattended work is T-835. It matters mainly if you pay by API key.
- **Start-up time.** About 0.3 s per container. But each worker starts from a fresh folder, so installing dependencies inside the box can take minutes. The fix is to put dependencies in the image, or share a cache volume (which one worker could poison for the others).
- **Disk.** Worktrees cost the same as today. Images run about 0.1 to 1.5 GB each (the Debian base here is 146 MB). `--rm` removes containers when they end. On this Mac, the Podman VM is allowed up to 6 CPUs, 18 GiB of memory and a 100 GB disk.
- **Server security.**
  - Use ssh keys only and open no ports (Remote Control and the model calls are outbound only). Keep it a one-user machine and keep it updated.
  - It holds the board, the repos and the Claude token.
  - Logins expire: the `/login` needed for Remote Control must be renewed, and `setup-token` lasts a year.
  - Containers share the machine's kernel, so a VM is stronger. On a Mac, the Podman or Docker Linux VM already stands between the boxes and the Mac.
- **Two drivers.** If serve dies, a Claude Code window on the same board takes over after 3 minutes and runs workers as unboxed subagents. `/symcc-drive` typed in Claude Code would also take driving away from serve.
- **Anthropic's own options don't fit.**
  - Self-hosted environments are a public beta on Team and Enterprise plans only ([self-hosted](https://code.claude.com/docs/en/self-hosted-environments)).
  - Cloud sessions (`claude --cloud`) clone from GitHub or an upload and hand back branches or PRs, not symcc hand-backs ([cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web)).

### 6. Steps, one task each, in order

0. **No code, try today:** run Claude Code with symcc on a small Linux server or Linux VM inside tmux, and connect with ssh or Remote Control. You get more capacity, Linux, a laptop that stays safe, and a lead that's never off. Workers aren't boxed yet.
1. **Box runner in the Node host (the first build step).**
   - Add `--box <image>` to `hosts/node/main.ts` and a `boxRunner` in `engine/process/` that wraps `claudeRunner`: the mounts, the token passed by name, `--init --rm --name --label`, fixed limits, all tools allowed, no follow-up turn.
   - When stopping, also `rm -f` the board's labelled containers.
   - Tests: unit tests of the command for a worktree, an errand and a scout; a fake `podman` script under `hosts/node/tests/`; one live run by hand.
   - Useful on its own: `tick`, or a shell loop of `tick` in tmux, with boxed workers.
2. **Hand-back check for nested repos** (`engine/app/review.ts`, `tests/`). It fixes today's hole too, and must land before boxes are trusted.
3. **Tests in the box:** one optional Host hook that the test run in `review.ts` uses, filled in by the Node host from step 1. Files: `engine/host.ts`, `engine/app/review.ts`, `hosts/node/`, `tests/`.
4. **`symcc serve`:** a Node session that stays open, so agents start any time and the timers run; it stops cleanly on SIGTERM. Files: `hosts/node/`, plus a test with `fake-claude.sh` showing a task reaches review with no `tick`.
5. **Catch-up for the lead (T-520):** one "while you were away" update on your first prompt, built from `events.jsonl`. This is engine code, so it works on every host.
6. **Remove what boxes make unneeded for boxed runs:** the runner's git and edit rules, the prompt lines from section 4, and their org-mem notes.
7. **Unattended budget (T-835), only if you pay by API key:** `--max-budget-usd` per run, plus one board limit.

Later: Windows as a Windows machine with its own serve. Workers on other machines (ssh plus a clone, fetching only the branch back) belong with the several-machines question, T-1166.

### What I couldn't check

- A real `claude -p` inside a container. I used no token and won't use your credentials, so the token login inside a box comes from the docs only.
- Docker itself: Rancher Desktop wasn't running, so only Podman was tested. Docker's docs say signals are passed on by default.
- amd64 emulation on the Mac, and anything on Windows.
- Whether `--max-budget-usd` counts under a subscription login.
- VS Code Remote-SSH with Claude Code's extension and symcc's panel.
- `serve` isn't built. A Node driver plus a Claude Code follower on one board uses the same `lead.json` code as two Claude Code windows, but I didn't run them together.
- T-1166, T-520, T-835 and T-988: I know them only from the task text, since workers can't read the board.

### Recommended next step

Try step 0 for a day on a Linux VM or a small server; it needs no code. Then make step 1 a change task, with files `engine/process/`, `hosts/node/`, `hosts/node/tests/`, `tests/` and `docs/architecture.md`. Chain steps 3 and 6 after step 1, and land step 2 before trusting boxes with real work.

## How it was found

- **Read in the worktree:** four earlier notes, [can symcc start each worker in a sandbox?](research-can-symcc-start-each-worker-in-a-sandbox-that-only.md) (T-357), [standalone symcc](standalone-app.md) (T-336), [every limit symcc puts on workers](investigate-every-limit-symcc-puts-on-workers-why-it-exists.md) (T-1462) and [talk to symcc from Slack](investigate-talk-to-symcc-from-slack-one-bot-and-a-channel-p.md) (T-1425); `docs/architecture.md`, `docs/workspace-model.md`, `docs/running-on-its-own.md`, `docs/clients.md`; `engine/process/*`, `hosts/node/*`, `hosts/vscode/main.ts`, `hosts/vscode/sandbox.ts`, `hosts/vscode/sandboxes.ts`; `engine/app/lead.ts`, `review.ts`, `digest.ts`, `events.ts`; `engine/core/git-guard.ts`; the T-1501 commit.
- **Local CLI:** `claude --help` (2.1.332) for `setup-token`, `--max-budget-usd`, `--cloud`, `--environment`, `--remote-control` and `--bg`.
- **Three probes in /tmp** (all removed): fetching from a hostile clone, a nested repo in a worktree, and the Podman box (with an image built and deleted).
- **Web:** the Claude Code pages on authentication, devcontainer, sandbox environments, self-hosted environments, cloud sessions, Remote Control and VS Code; Docker's `run` reference; Microsoft's Windows containers pages.
- No project file was changed during the investigation.

Sources:
- [Claude Code: Authentication](https://code.claude.com/docs/en/authentication)
- [Claude Code: Development containers](https://code.claude.com/docs/en/devcontainer)
- [Claude Code: Choose a sandbox environment](https://code.claude.com/docs/en/sandbox-environments)
- [Claude Code: Self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments)
- [Claude Code: Use Claude Code in the cloud](https://code.claude.com/docs/en/claude-code-on-the-web)
- [Claude Code: Remote Control](https://code.claude.com/docs/en/remote-control)
- [Claude Code: VS Code](https://code.claude.com/docs/en/vs-code)
- [Docker: docker container run](https://docs.docker.com/reference/cli/docker/container/run/)
- [Microsoft: Windows Containers FAQ](https://learn.microsoft.com/en-us/virtualization/windowscontainers/about/faq)
- [Microsoft: Windows container version compatibility](https://learn.microsoft.com/en-us/virtualization/windowscontainers/deploy-containers/version-compatibility)
- [Stack Overflow: Can Windows containers be hosted on Linux?](https://stackoverflow.com/questions/42158596/can-windows-containers-be-hosted-on-linux)
- [Mirantis: Running Windows containers](https://www.mirantis.com/blog/so-you-want-to-run-windows-containers)
