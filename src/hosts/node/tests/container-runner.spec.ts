// T-1515: containerRunner builds `podman run` (else `docker run`) around claude's command; a fake `podman` script shows a contained
// run starts, returns its answer, and is stopped with its containers removed by label.
import { test, expect } from 'bun:test'
import { readFile, mkdtemp, mkdir, rm, readdir, writeFile, chmod, realpath } from 'node:fs/promises'
import { runCommand, PLUGIN_ROOT } from '../host'
import { containerRunner, imageChecker, containerCommand, containerProgram, outsideMounts, CONTAINER_ENV } from '../../../engine/process/container-runner'
import { claudeRunner } from '../../../engine/process/claude-runner'
import { processAgents } from '../../../engine/process/agents'
import type { ProcessSystem } from '../../../engine/process/system'
import { nodeProcessSystem } from '../system'

const base = { prompt: 'do it', description: 'd' }

/** a ProcessSystem whose `run` answers from `answers` (by the command's words) and records every call */
function fakeSys(have: { podman: boolean; git?: string }) {
  const calls: string[][] = []
  const sys: Pick<ProcessSystem, 'run' | 'env'> = {
    run(argv) {
      calls.push([...argv])
      if (argv[0] === 'podman' && argv[1] === 'info') return { status: have.podman ? 0 : null, stdout: '' }
      if (argv[0] === 'git' && argv[1] === 'rev-parse') return { status: have.git ? 0 : 1, stdout: have.git ?? '' }
      return { status: 1, stdout: '' }
    },
    env: () => undefined,
  }
  return { sys, calls }
}

const CLAUDE = ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk', '--allowedTools', 'Read', 'Edit', 'Write', 'Bash']
const LIMITS = ['--cpus', '2', '--memory', '4g', '--memory-swap', '4g', '--pids-limit', '1024']
// an agent container's fresh writable HOME, and HOME set to it
const TMP = ['--tmpfs', '/tmp/symcc-home:rw,mode=1777', '--tmpfs', '/tmp/symcc-home/.claude:rw,mode=1777']
const HOME = ['-e', 'HOME=/tmp/symcc-home']
const ENVS = ['-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'ANTHROPIC_API_KEY']

test('T-1515: a worktree worker gets its folder read-write, the repo .git read-only, the label, name, login names and limits', () => {
  const { sys } = fakeSys({ podman: true, git: '/repo/.git' })
  const r = containerRunner(sys, { image: 'img:1', root: '/repo', unique: () => 'u1' })
  const c = r.command({ ...base, kind: 'worker', name: 'symcc-worker-T-5', cwd: '/repo/.symcc/worktrees/T-5', files: ['src/a.ts'] })
  expect(c.argv).toEqual([
    'podman', 'run', '--rm', '-i', '--init', '--name', 'symcc-symcc-worker-T-5-u1', '--label', 'symcc.root=/repo', ...TMP,
    '-v', '/repo/.symcc/worktrees/T-5:/repo/.symcc/worktrees/T-5', '-v', '/repo/.git:/repo/.git:ro',
    '-w', '/repo/.symcc/worktrees/T-5', ...HOME, ...ENVS, ...LIMITS, 'img:1', ...CLAUDE,
  ])
  expect(c.stdin).toBe('do it')
  // no value of a login ever on the command line, and no per-file edit or git rules inside the container
  expect(c.argv.join(' ')).not.toContain('=sk-')
  expect(CONTAINER_ENV).toEqual(['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'])
  expect(c.argv).not.toContain('--disallowedTools')
})

test('T-1515: an errand mounts its outside folders read-write; a scout gets the project read-only; docker when podman is missing', () => {
  const { sys } = fakeSys({ podman: false, git: '/repo/.git' })
  const r = containerRunner(sys, { image: 'img', root: '/repo', model: 'opus', unique: () => 'u2' })
  const e = r.command({ ...base, kind: 'worker', name: 'w', cwd: '/repo/.symcc/worktrees/T-6', files: ['/other/dir/', '/elsewhere/file.txt', 'rel.ts'] })
  expect(e.argv.slice(0, 2)).toEqual(['docker', 'run'])
  const mounts = e.argv.flatMap((a, i) => (e.argv[i - 1] === '-v' ? [a] : []))
  expect(mounts).toEqual(['/repo/.symcc/worktrees/T-6:/repo/.symcc/worktrees/T-6', '/repo/.git:/repo/.git:ro', '/other/dir:/other/dir', '/elsewhere/file.txt:/elsewhere/file.txt'])
  expect(e.argv).toContain('--model')
  const { sys: sys2 } = fakeSys({ podman: true, git: '/repo/.git' })
  const s = containerRunner(sys2, { image: 'img', root: '/repo', unique: () => 'u3' }).command({ ...base, kind: 'scout', name: 'symcc-scout-bugs', cwd: '/repo' })
  expect(s.argv).toEqual(['podman', 'run', '--rm', '-i', '--init', '--name', 'symcc-symcc-scout-bugs-u3', '--label', 'symcc.root=/repo', ...TMP, '-v', '/repo:/repo:ro', '-w', '/repo', ...HOME, ...ENVS, ...LIMITS, 'img', ...CLAUDE])
})

test('T-1515: without the container setting the claude command is unchanged, with its edit and git rules', () => {
  const { sys } = fakeSys({ podman: true })
  const c = claudeRunner(sys, { bin: 'claude' }).command({ ...base, kind: 'worker', name: 'w', cwd: '/x', files: ['a.ts'] })
  expect(c.argv).toContain('--disallowedTools')
  expect(c.argv).toContain('Edit(./a.ts)')
  const contained = containerRunner(sys, { image: 'i', root: '/r' })
  expect('followUp' in contained).toBe(false)
  expect('session' in contained).toBe(false)
})

test('T-1515: a contained run through a fake podman starts, answers, and a stop removes its containers by label', async () => {
  const dir = await mkdtemp('/tmp/symcc-container-')
  const state = `${dir}/state`
  const work = `${dir}/work`
  await mkdir(work, { recursive: true })
  await mkdir(`${dir}/bin`, { recursive: true })
  await writeFile(`${dir}/bin/podman`, `#!/bin/sh\nexec sh '${PLUGIN_ROOT}/src/hosts/node/tests/fake-podman.sh' "$@"\n`)
  await chmod(`${dir}/bin/podman`, 0o755)
  const names = async () => (await readdir(`${state}/containers`, { withFileTypes: true })).map(d => d.name)
  const old = { path: process.env.PATH, fp: process.env.FAKE_PODMAN, log: process.env.FAKE_LOG }
  process.env.PATH = `${dir}/bin:${old.path}`
  process.env.FAKE_PODMAN = state
  process.env.FAKE_LOG = `${dir}/claude`
  process.env.FAKE_EDIT = 'hello.txt'
  try {
    await runCommand(['git', 'init', '-q', work])
    const runner = { ...containerRunner(nodeProcessSystem, { image: 'fake-image', root: work, session: 's0' }) }
    const ends: string[] = []
    const agents = processAgents(runner, (_id, end) => void ends.push(end.answer), { system: nodeProcessSystem })
    await agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-9', cwd: work })
    for (const end = Date.now() + 10_000; !ends.length && Date.now() < end; await new Promise<void>(r => void setTimeout(r, 50)));
    expect(ends.length).toBe(1)
    expect(await readFile(`${work}/hello.txt`, 'utf8')).toContain('hello from the fake worker')
    const args = (await readFile(`${state}/run.args`, 'utf8')).split('\n')
    expect(args).toContain('--label')
    expect(args).toContain(`symcc.root=${work}`)
    // the fake container is still there (as after a killed `podman run`); stopAll removes it by label
    expect((await names()).length).toBe(1)
    await agents.stopAll(500)
    expect(await names()).toEqual([])
    expect((await readFile(`${state}/rm.log`, 'utf8')).trim().split('\n').length).toBe(1)
  } finally {
    process.env.PATH = old.path
    delete process.env.FAKE_PODMAN
    delete process.env.FAKE_LOG
    delete process.env.FAKE_EDIT
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

test('T-1520: an agent container mounts the existing settings.json, CLAUDE.md, skills, agents and commands read-only, never sign-in files or projects', () => {
  // a fake home with the sign-in file, transcripts, history, todos and sessions beside the settings
  const have = new Set(['/home/me/.claude/settings.json', '/home/me/.claude/skills', '/home/me/.claude/agents', '/home/me/.claude/.credentials.json', '/home/me/.claude/projects', '/home/me/.claude/history.jsonl', '/home/me/.claude/todos', '/home/me/.claude/sessions'])
  const sys: Pick<ProcessSystem, 'run' | 'env'> = {
    run(argv) {
      if (argv[0] === 'test') return { status: have.has(argv[2]!) ? 0 : 1, stdout: '' }
      if (argv[0] === 'podman') return { status: 0, stdout: '' }
      return { status: 1, stdout: '' }
    },
    env: n => (n === 'HOME' ? '/home/me' : n === 'NODE_EXTRA_CA_CERTS' ? '/etc/corp-ca.pem' : undefined),
  }
  const c = containerRunner(sys, { image: 'img', root: '/repo', unique: () => 'u' }).command({ ...base, kind: 'worker', name: 'w', cwd: '/repo/w' })
  const mounts = c.argv.flatMap((a, i) => (c.argv[i - 1] === '-v' ? [a] : []))
  const H = '/tmp/symcc-home/.claude'
  expect(mounts).toEqual(['/repo/w:/repo/w', `/home/me/.claude/settings.json:${H}/settings.json:ro`, `/home/me/.claude/skills:${H}/skills:ro`, `/home/me/.claude/agents:${H}/agents:ro`, '/etc/corp-ca.pem:/etc/corp-ca.pem:ro'])
  // a fresh writable HOME, and the real home never named
  expect(c.argv).toContain('HOME=/tmp/symcc-home')
  expect(c.argv.filter(a => a === '--tmpfs').length).toBe(2)
  expect(c.argv.join(' ')).not.toContain('=/home/me')
  for (const x of ['credentials', 'projects', 'history', 'todos', 'sessions']) expect(c.argv.join(' ')).not.toContain(x)
  // the certificate variable is passed by name only
  expect(c.argv).toContain('NODE_EXTRA_CA_CERTS')
  expect(c.argv.join(' ')).not.toContain('NODE_EXTRA_CA_CERTS=')
})

test('T-1520: containerCommand builds the one container command', () => {
  expect(containerCommand({ prog: 'docker', image: 'i', name: 'n', root: '/r', mounts: [{ path: '/a', mode: 'rw' }, { path: '/g', mode: 'ro' }, { path: '/a', mode: 'rw' }], cwd: '/a', env: [], run: ['/bin/sh', '-c', 'x'] })).toEqual([
    'docker', 'run', '--rm', '-i', '--init', '--name', 'n', '--label', 'symcc.root=/r', '-v', '/a:/a', '-v', '/g:/g:ro', '-w', '/a', ...LIMITS, 'i', '/bin/sh', '-c', 'x',
  ])
})

/** a folder with a `podman` that is the fake one, and PATH set to find it; `done` puts the environment back */
async function withFakePodman() {
  const dir = await mkdtemp('/tmp/symcc-container-')
  const state = `${dir}/state`
  await mkdir(`${dir}/bin`, { recursive: true })
  await mkdir(`${state}/containers`, { recursive: true })
  await writeFile(`${dir}/bin/podman`, `#!/bin/sh\nexec sh '${PLUGIN_ROOT}/src/hosts/node/tests/fake-podman.sh' "$@"\n`)
  await chmod(`${dir}/bin/podman`, 0o755)
  const old = { path: process.env.PATH }
  process.env.PATH = `${dir}/bin:${old.path}`
  process.env.FAKE_PODMAN = state
  process.env.FAKE_LOG = `${dir}/claude`
  const names = async () => (await readdir(`${state}/containers`, { withFileTypes: true })).map(d => d.name).sort()
  return {
    dir, state, names,
    async done() {
      process.env.PATH = old.path
      delete process.env.FAKE_PODMAN
      delete process.env.FAKE_LOG
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('T-1532: another session\'s board command removes nothing; a take-over removes the old containers; a stop removes only its own', async () => {
  const f = await withFakePodman()
  try {
    const work = `${f.dir}/work`
    await mkdir(work, { recursive: true })
    await runCommand(['git', 'init', '-q', work])
    const wait = async (ends: string[], n: number) => {
      for (const end = Date.now() + 10_000; ends.length < n && Date.now() < end; await new Promise<void>(r => void setTimeout(r, 50)));
    }
    const mk = (session: string) => {
      const ends: string[] = []
      const runner = containerRunner(nodeProcessSystem, { image: 'fake-image', root: work, session })
      const agents = processAgents(runner, (_id, end) => void ends.push(end.answer), { system: nodeProcessSystem })
      return { ends, agents, runner }
    }
    const a = mk('sess-a')
    await a.agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-1', cwd: work })
    await wait(a.ends, 1)
    expect((await f.names()).length).toBe(1)
    // session B only runs `board` (a command that never drives): its stop removes its own containers, which are none
    const b = mk('sess-b')
    await b.agents.stopAll(200)
    expect((await f.names()).length).toBe(1)
    // B starts its own worker; a stop removes B's and leaves A's
    await b.agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-2', cwd: work })
    await wait(b.ends, 1)
    expect((await f.names()).length).toBe(2)
    await b.agents.stopAll(200)
    const left = await f.names()
    expect(left.length).toBe(1)
    expect(left[0]).toContain('symcc-worker-T-1')
    // C takes over driving (looks for leftovers): the old session's container goes
    const c = mk('sess-c')
    await c.agents.stopLeftovers()
    expect(await f.names()).toEqual([])
  } finally {
    await f.done()
  }
}, 60_000)

test('T-1532: the cleanup does not depend on the container setting: with it cleared, a stop still removes this session\'s container', async () => {
  const f = await withFakePodman()
  try {
    const work = `${f.dir}/work`
    await mkdir(work, { recursive: true })
    await runCommand(['git', 'init', '-q', work])
    const ends: string[] = []
    const on = containerRunner(nodeProcessSystem, { image: 'fake-image', root: work, session: 's1' })
    const agents = processAgents({ ...on, cleanup: all => containerRunner(nodeProcessSystem, { image: '', root: work, session: 's1' }).cleanup?.(all) }, (_id, end) => void ends.push(end.answer), { system: nodeProcessSystem })
    await agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-3', cwd: work })
    for (const end = Date.now() + 10_000; !ends.length && Date.now() < end; await new Promise<void>(r => void setTimeout(r, 50)));
    expect((await f.names()).length).toBe(1)
    // the setting is cleared now (image ''): the stop still finds the labelled container
    await agents.stopAll(200)
    expect(await f.names()).toEqual([])
  } finally {
    await f.done()
  }
}, 60_000)

test('T-1532: an errand mounts only the files it names, never their folders; a named home folder is skipped and said so', () => {
  const sys: Pick<ProcessSystem, 'run' | 'env'> = { run: () => ({ status: 0, stdout: '' }), env: n => (n === 'HOME' ? '/home/me' : undefined) }
  const r = containerRunner(sys, { image: 'img', root: '/home/me/proj', unique: () => 'u' })
  const c = r.command({ ...base, kind: 'worker', name: 'w', cwd: '/home/me/proj/.symcc/worktrees/T-7', files: ['~/.zshrc', '/home/me/code/notes.md', '/notes.txt', '~/', '/home/me/code/', '/'] })
  const mounts = c.argv.flatMap((a, i) => (c.argv[i - 1] === '-v' ? [a] : []))
  expect(mounts).toContain('/home/me/.zshrc:/home/me/.zshrc')
  expect(mounts).toContain('/home/me/code/notes.md:/home/me/code/notes.md')
  expect(mounts).toContain('/notes.txt:/notes.txt')
  expect(mounts).toContain('/home/me/code:/home/me/code')
  for (const bad of ['/home/me:/home/me', '/:/']) expect(mounts).not.toContain(bad)
  // the home folder and "/" are skipped, and the prompt says so
  expect(c.stdin).toContain('~/')
  expect(c.stdin).toContain('skipped')
  expect(outsideMounts(['/home/', '/home/me/proj/x.txt', '/home/me/other/'], '/home/me', '/home/me/proj', ['/home/me/other']).mounts).toEqual([])
})

test('T-1532: podman is used only when `podman info` works, else docker', () => {
  expect(containerProgram(fakeSys({ podman: false }).sys)).toBe('docker')
  expect(containerProgram(fakeSys({ podman: true }).sys)).toBe('podman')
})

test('T-1532: a run whose container program fails gives that error as the end\'s error', async () => {
  const f = await withFakePodman()
  try {
    await writeFile(`${f.state}/run.fail`, '')
    const work = `${f.dir}/work`
    await mkdir(work, { recursive: true })
    await runCommand(['git', 'init', '-q', work])
    let got: { answer: string; end: { reason: string; error?: string } } | undefined
    const agents = processAgents(containerRunner(nodeProcessSystem, { image: 'fake-image', root: work, session: 's' }), (_id, end) => void (got = end), { system: nodeProcessSystem })
    await agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-4', cwd: work })
    for (const end = Date.now() + 10_000; !got && Date.now() < end; await new Promise<void>(r => void setTimeout(r, 50)));
    expect(got?.end.reason).toBe('error')
    expect(got?.end.error).toContain('no space left')
  } finally {
    await f.done()
  }
}, 60_000)

/** T-1526: a fake image's tools ($state/imgbin is its whole PATH): grep, id and rm, and claude and git unless left out */
async function fakeImage(state: string, o: { claude?: boolean; git?: boolean; uid?: string; options?: string }) {
  const bin = `${state}/imgbin`
  await mkdir(bin, { recursive: true })
  await runCommand(['ln', '-s', '/usr/bin/grep', `${bin}/grep`])
  await runCommand(['ln', '-s', '/bin/rm', `${bin}/rm`])
  const script = async (n: string, text: string) => {
    await writeFile(`${bin}/${n}`, `#!/bin/sh\n${text}\n`)
    await chmod(`${bin}/${n}`, 0o755)
  }
  await script('id', `echo ${o.uid ?? '1000'}`)
  if (o.claude !== false) await script('claude', `if [ "$1" = --version ]; then echo 1.0; else echo '${o.options ?? '--output-format --verbose --permission-mode --allowedTools --disallowedTools --resume --model'}'; fi`)
  if (o.git !== false) await script('git', 'echo git version 2')
}

/** the message of a start through a fake podman whose image is as `o` says, and whether a container started */
async function startWith(o: Parameters<typeof fakeImage>[1]) {
  const f = await withFakePodman()
  try {
    await fakeImage(f.state, o)
    const work = `${f.dir}/work`
    await mkdir(work, { recursive: true })
    await runCommand(['git', 'init', '-q', work])
    const ends: string[] = []
    const check = imageChecker(nodeProcessSystem)
    const agents = processAgents(containerRunner(nodeProcessSystem, { image: 'fake-image', root: work, session: 's', check }), (_id, end) => void ends.push(end.answer), { system: nodeProcessSystem })
    let message = ''
    await agents.spawn({ ...base, kind: 'worker', name: 'symcc-worker-T-1', cwd: work }).catch((e: Error) => void (message = e.message))
    if (!message) for (const end = Date.now() + 10_000; !ends.length && Date.now() < end; await new Promise<void>(r => void setTimeout(r, 50)));
    const started = await readFile(`${f.state}/run.args`, 'utf8').then(() => true, () => false)
    return { message, started }
  } finally {
    await f.done()
  }
}

test('T-1526: an image with everything starts the agent as before, and shows nothing', async () => {
  expect(await startWith({})).toEqual({ message: '', started: true })
}, 60_000)

test('T-1526: an image without claude, an option, git, or running as root starts nothing and names that check', async () => {
  const no = await startWith({ claude: false })
  expect(no.started).toBe(false)
  expect(no.message).toBe("the container image fake-image can't be used: claude is missing")
  expect((await startWith({ options: '--output-format --verbose --model --allowedTools --disallowedTools --resume' })).message).toBe("the container image fake-image can't be used: claude --help lacks --permission-mode")
  expect((await startWith({ options: '--output-format --verbose --permission-mode --allowedTools --model' })).message).toBe("the container image fake-image can't be used: claude --help lacks --disallowedTools; claude --help lacks --resume")
  expect((await startWith({ git: false })).message).toBe("the container image fake-image can't be used: git is missing")
  const root = await startWith({ uid: '0', git: false })
  expect(root.started).toBe(false)
  expect(root.message).toBe("the container image fake-image can't be used: git is missing; it runs as root")
}, 60_000)

test('T-1526: the check runs once for several starts and again after the image changes', async () => {
  const f = await withFakePodman()
  try {
    await fakeImage(f.state, {})
    const check = imageChecker(nodeProcessSystem)
    const count = async () => (await readFile(`${f.state}/check.count`, 'utf8').catch(() => '')).split('\n').filter(Boolean).length
    expect(await Promise.all([check('fake-image'), check('fake-image')])).toEqual([undefined, undefined])
    expect(await check('fake-image')).toBe(undefined)
    expect(await count()).toBe(1)
    expect(await check('other-image')).toBe(undefined)
    expect(await count()).toBe(2)
  } finally {
    await f.done()
  }
}, 60_000)

/** a system whose container program is podman and whose image check runs `script` in sh instead */
function checkSys(script: string): Pick<ProcessSystem, 'run' | 'spawn' | 'sleep'> {
  return {
    run: (argv, cwd) => (argv[0] === 'podman' && argv[1] === 'info' ? { status: 0, stdout: '' } : nodeProcessSystem.run(argv, cwd)),
    // a timed-out check's `podman rm -f NAME` (T-2102: spawned) does nothing here
    spawn: (_prog, args, o) => nodeProcessSystem.spawn('sh', ['-c', args[0] === 'rm' ? 'true' : script], o),
    sleep: ms => nodeProcessSystem.sleep(ms),
  }
}

test('T-1543: an image check that hangs is stopped at its time limit, not kept, and a failed one names its first error line', async () => {
  const slow = imageChecker(checkSys('exec sleep 30'), 300)
  const t0 = Date.now()
  expect(await slow('img')).toBe("the container image img can't be checked: the check did not run (it took over 1 minute)")
  expect(Date.now() - t0 < 10_000).toBe(true)
  const t1 = Date.now()
  await slow('img')
  expect(Date.now() - t1 >= 250).toBe(true)
  const bad = imageChecker(checkSys('echo >&2; echo "Error: image not known" >&2; echo more >&2; exit 125'))
  expect(await bad('img')).toBe("the container image img can't be checked: the check did not run (Error: image not known)")
}, 60_000)

test('T-2093: a failed check names the error line after pull progress, else the first line', async () => {
  const podman = imageChecker(checkSys('echo "Trying to pull x..." >&2; echo "Error: denied" >&2; exit 125'))
  expect(await podman('img')).toBe("the container image img can't be checked: the check did not run (Error: denied)")
  const docker = imageChecker(checkSys(`echo "Unable to find image 'x:latest' locally" >&2; echo "docker: Error response from daemon: pull access denied." >&2; exit 125`))
  expect(await docker('img')).toBe("the container image img can't be checked: the check did not run (docker: Error response from daemon: pull access denied.)")
  const plain = imageChecker(checkSys('echo >&2; echo "no such thing" >&2; echo more >&2; exit 125'))
  expect(await plain('img')).toBe("the container image img can't be checked: the check did not run (no such thing)")
}, 60_000)

test('T-2093: the check container is named and labelled, and removed by name when it runs out of time', async () => {
  const calls: string[][] = []
  const sys = checkSys('exec sleep 30')
  const spy: Pick<ProcessSystem, 'run' | 'spawn' | 'sleep'> = {
    run: (argv, cwd) => (calls.push([...argv]), sys.run(argv, cwd)),
    spawn: (prog, args, o) => (calls.push([prog, ...args]), sys.spawn(prog, args, o)),
    sleep: sys.sleep,
  }
  const check = imageChecker(spy, 300, { root: '/p', session: 's-1', unique: () => 'u1' })
  expect(await check('img')).toBe("the container image img can't be checked: the check did not run (it took over 1 minute)")
  const lines = calls.map(c => c.join(' '))
  expect(lines).toContain('podman run --rm -i --name symcc-check-u1 --label symcc.root=/p --label symcc.session=s-1 img sh -s')
  expect(lines).toContain('podman rm -f symcc-check-u1')
}, 60_000)

test('T-1711: the CLI gives the container runner the project\'s top folder when started with --root .', async () => {
  const f = await withFakePodman()
  try {
    const repo = await realpath(await mkdtemp('/tmp/symcc-t1711-'))
    const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
    await git('init', '-q', '-b', 'main')
    await writeFile(`${repo}/.gitignore`, '.symcc/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    const main = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
    const cli = (cwd: string, ...args: string[]) => runCommand(['bun', main, '--root', '.', '--claude', `${PLUGIN_ROOT}/src/hosts/node/tests/fake-claude.sh`, ...args], { cwd, timeoutMs: 120_000 })
    await cli(repo, 'cmd', 'symcc-init')
    await cli(repo, 'tool', 'settings', JSON.stringify({ container: 'fake-image' }))
    // a container an earlier run left, labelled with the project's top folder
    await writeFile(`${f.state}/containers/old-one`, `symcc.root=${repo}\n`)
    const tick = await cli(repo, 'tick')
    expect(tick.exitCode).toBe(0)
    // the take-over's cleanup found it by that label (the raw "." would have matched nothing)
    expect(await f.names()).toEqual([])
    await rm(repo, { recursive: true, force: true })
  } finally {
    await f.done()
  }
}, 120_000)

test("T-1543: processAgents passes on its runner's container session label (a merge test's container carries it); a runner with none gives none", () => {
  const runner = containerRunner(fakeSys({ podman: true }).sys, { image: 'img', root: '/p', session: 'cli-run-1' })
  expect(processAgents({ ...runner, containerSession: 'cli-run-1' }, () => {}, { system: nodeProcessSystem }).containerSession).toBe('cli-run-1')
  expect('containerSession' in processAgents(runner, () => {}, { system: nodeProcessSystem })).toBe(false)
})
