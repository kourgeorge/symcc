# Research: what a colleague's container tool teaches symcc about remote workers

Kept from task T-1524.

## Question

T-1524 studied a colleague's internal container tool (studied 2026-12-07; it has no licence, so only ideas were taken). The tool runs coding agents in containers: on your own machine, on another machine over ssh, or on a Kubernetes cluster. What should symcc take from it for workers in containers (the `--box <image>` option of the Node host, from T-1515) and for workers on other machines? What should it skip, and which of its risks should symcc avoid?

## Short answer

Take ideas, not code. Three ideas are worth taking:

1. **Copy only a fixed list from `~/.claude` into a container**, never the whole folder.
2. **Check the image once**, before the first container starts.
3. **Treat another machine as the same container command behind `ssh -o BatchMode=yes`**, run detached, with the task folder copied there and back with tar, deletions included.

Most of the rest is skipped. The tool is built for a person who works inside each container for days. symcc runs short `claude -p` jobs, so it needs much less.

## Ideas taken

### 1. A fixed list from `~/.claude`, never the whole folder

A container gets only these from `~/.claude`, read-only, and only the ones that exist:

- `CLAUDE.md` (your global instructions; the tool's own list missed it)
- `settings.json` (its `env` block can hold a token, so it stays read-only)
- `agents/`
- `skills/`
- `commands/`

These must never go in:

- `.credentials.json`, the sign-in file. Copies of a login that refreshes can also log each other out.
- `projects/`, which holds your transcripts from every project.
- `history.jsonl` and `history`.
- `todos/`, `sessions/`, `session-env/`, `shell-snapshots/`, `file-history/`, `paste-cache/`, `backups/`, `cache/`, `downloads/`, `ide/`, `jobs/`, `telemetry/` and `daemon/`.

Anything not on the first list stays out.

Why: mounting the whole `~/.claude` read-only would show every worker your transcripts from all projects, your history and, on Linux, your sign-in file. A worker with open network could send them out. The sign-in still comes only from the token passed by name (`BOX_ENV` in `engine/process/box-runner.ts`).

One small extra: if `NODE_EXTRA_CA_CERTS` is set, mount that file read-only too, so `claude` works behind a company proxy.

### 2. Check the image once, before the first container

When a container image is set, run one short script in it at start (`podman run --rm -i <image> sh -s`, or `docker`). It checks:

- `claude --version` works;
- the flags symcc uses (`--output-format`, `--permission-mode`, `--allowedTools`) appear in `claude --help`. Write the help to a file first: through a pipe, Node's output can be cut short;
- `git --version` works;
- it doesn't run as root, and its home folder can be written.

A bad image stops the start at once and shows the failed lines. Without the check, every worker fails in its own strange way. No cache and no repair steps are needed.

### 3. Another machine is the same command behind ssh

- **Same command, with ssh in front.** Every container command runs as `ssh -o BatchMode=yes <host> '<the quoted command>'`: starting a container, `cleanup()`, and the check for podman or docker. One quoting function handles the ssh hop. `BatchMode=yes` makes a bad key fail at once instead of waiting for a password that never comes.
- **Run detached.** Today a worker *is* the `podman run -i` process whose output symcc reads. Over ssh, a laptop going to sleep would kill a 40-minute worker. So the container runs detached on the far machine, with a label naming its task. symcc reads its output with `logs` when it ends, then removes it. A restarted engine takes over a labelled container that still runs, instead of removing it.
- **No restart policy.** A `claude -p` run can't pick up where it stopped. A dead container is just a failed try, which symcc already handles.
- **The local task folder stays the one true copy.** Before the start, copy it to the host with tar over the same ssh. After the end, copy it back with deletions included: into a temporary folder first, then swap. Then today's hand-back runs unchanged (`git add -A`, the scope check, the nested-repo check, tests and merge).
- **Why tar.** This Mac's `rsync` is openrsync, which says it is "2.6.9 compatible" and is too old to rely on. Tar over ssh works everywhere. The tool's own copies never delete files, but symcc needs a worker's deletions to come back.
- **A container the engine can't reach** should show as "unknown" on the board, not "running".

Two further ideas from the answer, not checked: keep a bare git store on the host that only the engine writes, mounted read-only, so `git log` and `git diff` work in the container. And mount the copy at the same path inside the container as on your machine, so the worktree's `.git` pointer and today's mounts work as they are.

## Ideas skipped, and why

- **A session broker inside the container**, a program that holds each agent's input and output and brings sessions back after a crash. symcc's runs are short. The container program itself (detached, labelled, read with `logs`) is enough.
- **An ssh server in the image.** symcc never logs into a container. It only starts a process, writes its input, reads its output and copies files, and plain ssh to the host does all of that.
- **Edits to the user's ssh config.** Too invasive: the tool adds its own entries to your ssh config and turns off host-key checks for them.
- **Kubernetes, for now.** It needs the image in a registry the cluster can reach, the code sent over (no mounts from your disk), an image that runs as any user, the token in a Secret, a pod or job per agent, and quotas. Once other machines work (T-1523), a cluster is one more prefix in front of the command. It isn't worth building without a real need.
- **An inventory with an attention flag.** symcc's board already shows questions, waits and review.

## Risks seen there that symcc avoids

1. **Copying all ssh keys and git or gh logins into every container**, along with cluster and registry logins. A worker with open network could send them out or push anywhere. symcc puts only the Claude token in a container.
2. **Agents pushing to the real upstream**, with checkpoints force-pushed there. symcc never pushes from a worker. The upstream may also be behind your local `main`, so cloning from it wouldn't even give the right starting code.
3. **`--memory` without `--memory-swap`.** The container can then use as much again in swap. symcc's `BOX_LIMITS` in `engine/process/box-runner.ts` has exactly this today; the fix is to add `--memory-swap 4g`. Two more limits are hidden inside a container: `free` and `nproc` show the host's size, not the limit, so test runners may start too many processes; and running out of memory kills one process, maybe `claude` itself, which leaves no result line.
4. **The last bytes of a stream lost through `kubectl exec`.** symcc reads the last line of a worker's output for its result, so on a cluster the result must go to a file.
5. **Rootless podman on a remote host needs linger.** Without `loginctl enable-linger` (run once on that host), the container is killed when the ssh session ends. Containers also don't come back after a reboot unless `podman-restart.service` is on; symcc doesn't need them to, since a dead container is a failed try.

## symcc's own points

- **`-e NAME` is fine on a one-user machine; a file is better on a shared host.** Passing the token as `-e NAME` (`BOX_ENV`) keeps its value off the command line. But the value is still stored in the container's settings, and `inspect` shows it (this comes from Docker's docs; it wasn't tested here). On your own Mac or a one-user server, anyone who can run `inspect` already runs as you, so this isn't a real hole. On a shared Docker host or a cluster, put the token in a file only you can read, and switch only then.
- **Size.** The tool has hundreds of source files and a full protocol of its own. That is the opposite of symcc's rule of the least logic possible, so symcc takes the three ideas and nothing else.

## Tasks that act on it

- **T-1520** (the container setting, with your Claude settings mounted read-only): mount the fixed list instead of the whole `~/.claude`, plus the `NODE_EXTRA_CA_CERTS` file and `--memory-swap 4g`.
- **T-1526**: check the image once before the first container.
- **T-1523** (workers on another machine): the same command behind ssh, detached, with the folder copied there and back. It comes after T-1520 and T-1522 (`symcc serve`).

The wider plan for containers and remote servers is in [Investigate: workers in containers or VMs, on a remote server that keeps working when the lead is off](investigate-workers-in-containers-or-vms-on-a-remote-server.md).

## What wasn't checked

- Nothing from the tool was run, and no container was started.
- That `-e NAME` values show in `inspect` comes from Docker's docs, not a test.
- Whether a read-only `~/.claude` stops `claude -p` from writing its own session files is a guess.
