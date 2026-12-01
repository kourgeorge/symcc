// The sandbox around a worker's shell command (../sandbox.ts), T-357's way (A): bwrap's options and the macOS profile
// as exact text, the quoting, the choice of tool, the places found in real git worktrees and plain folders, and
// sandboxFor's answers (with a stand-in for bwrap, so they run on any machine). Then real runs under bwrap that try
// T-357's table, on a scratch project outside /tmp and on one under it; they are skipped, with a note, where bwrap is
// missing or fails its start-up test. Every project lives in a scratch folder that is removed afterwards, and every
// write a test tries aims inside one, so a sandbox that failed leaves nothing behind. Run with `npx -y bun test
// ./tests/` in hosts/vscode/.
import { test, expect } from 'bun:test'
import { execFile, spawn } from 'node:child_process'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { bwrapArgs, checkSandbox, checkTool, findBackend, findPlaces, gitFolderOf, makeNeeded, pickBackend, sandboxedCommand, sandboxFor, seatbeltProfile, shellQuote, workingTool, type Places, type PlainPlaces, type Sandbox, type SandboxOptions } from '../sandbox'
import { PLAIN_MARKER } from '../../../hooks/app/worktree'

type Ran = { code: number | null; stdout: string; stderr: string }

/** Runs `file` with `args` in `cwd`: its exit code (null when it did not end by itself) and what it printed. */
const runFile = (file: string, args: string[], cwd?: string) =>
  new Promise<Ran>(done => execFile(file, args, { cwd, timeout: 60_000 }, (err, stdout, stderr) => done({ code: err ? (typeof err.code === 'number' ? err.code : null) : 0, stdout, stderr })))

const sh = (line: string, cwd?: string) => runFile('/bin/sh', ['-c', line], cwd)

const git = async (dir: string, ...args: string[]) => {
  const r = await runFile('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], dir)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

const exists = (p: string) => lstat(p).then(() => true, () => false)
const q = shellQuote

/** A scratch folder in folder `under` (a real path), removed after `fn`. */
async function withScratch(under: string, fn: (base: string) => Promise<void>) {
  const base = await realpath(await mkdtemp(join(under, 'symcc-sandbox-')))
  try {
    await fn(base)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

const BRANCH = 'symcc/power-falcon/T-1'

/** A project at <base>/project in symcc's layout: README.md on main, a worker's worktree .symcc/worktrees/T-1 on its branch, a branch of another worker of this board, and one of another board. */
async function newProject(base: string) {
  const root = join(base, 'project')
  await mkdir(root)
  await git(root, 'init', '-q', '-b', 'main')
  await writeFile(join(root, 'README.md'), 'main\n')
  await writeFile(join(root, '.gitignore'), '.symcc/\n')
  await git(root, 'add', '-A')
  await git(root, 'commit', '-qm', 'init')
  await git(root, 'worktree', 'add', '-q', '-b', BRANCH, '.symcc/worktrees/T-1')
  await git(root, 'branch', 'symcc/power-falcon/T-2')
  await git(root, 'branch', 'symcc/other-board/T-3')
  return { root, worktree: join(root, '.symcc/worktrees/T-1'), main: await git(root, 'rev-parse', 'main') }
}

/** A program `name` in folder `dir`, with the text `script`. */
async function program(dir: string, name: string, script: string) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), script)
  await chmod(join(dir, name), 0o755)
  return join(dir, name)
}

/** A stand-in for bwrap: it drops its options and runs the command after --, so sandboxFor's own steps run anywhere. */
const FAKE_BWRAP = '#!/bin/sh\nwhile [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n'

/** A program that prints each of its words, each ended by a NUL, to show what a line hands its first program. */
const PRINT_WORDS = `#!/bin/sh\nprintf '%s\\0' "$@"\n`

/** A worker's places as findPlaces gives them, for a project at /w/p. */
const P: Places = { worktree: '/w/p/.symcc/worktrees/T-1', git: '/w/p/.git', own: '/w/p/.git/worktrees/T-1', branch: BRANCH, checkout: '/w/p' }
const W = P.worktree

/** A plain folder symcc made, on a board at /w/b. */
const PLAIN: PlainPlaces = { worktree: '/w/b/.symcc/worktrees/T-1', plain: true }

/** The options every bwrap line starts with. */
const BASE = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--die-with-parent', '--new-session', '--setenv', 'TMPDIR', '/tmp']
const bind = (d: string) => ['--bind', d, d]
const ro = (d: string) => ['--ro-bind', d, d]

test("bwrap: the disk read-only, its own /dev, /proc and process ids, a private /tmp first, then what it may write (each folder before what lies in it), the git link files and the worktree's own config read-only, and where it starts", () => {
  expect(bwrapArgs(P, `${W}/src`)).toEqual([
    ...BASE,
    '--tmpfs', '/tmp',
    ...bind('/w/p/.git/logs/refs/heads/symcc/power-falcon'),
    ...bind('/w/p/.git/objects'),
    ...bind('/w/p/.git/refs/heads/symcc/power-falcon'),
    ...bind('/w/p/.git/worktrees/T-1'),
    ...ro('/w/p/.git/worktrees/T-1/commondir'),
    ...ro('/w/p/.git/worktrees/T-1/config.worktree'),
    ...ro('/w/p/.git/worktrees/T-1/gitdir'),
    ...bind(W),
    ...ro(`${W}/.git`),
    '--chdir', `${W}/src`,
  ])
})

test('bwrap: a project under /tmp comes back read-only after the private /tmp, with its places writable after that; a kept /tmp takes the empty one\'s place, and hidden folders come last', () => {
  const T: Places = { worktree: '/tmp/s/p/.symcc/worktrees/T-1', git: '/tmp/s/p/.git', own: '/tmp/s/p/.git/worktrees/T-1', branch: BRANCH, checkout: '/tmp/s/p' }
  expect(bwrapArgs(T, T.worktree, { tmp: '/home/u/agent-tmp', hide: ['/home/u/.cursor/sdk', '/tmp/s/p/.symcc/worktrees/T-1/secrets'] })).toEqual([
    ...BASE,
    '--bind', '/home/u/agent-tmp', '/tmp',
    ...ro('/tmp/s/p'),
    ...bind('/tmp/s/p/.git/logs/refs/heads/symcc/power-falcon'),
    ...bind('/tmp/s/p/.git/objects'),
    ...bind('/tmp/s/p/.git/refs/heads/symcc/power-falcon'),
    ...bind('/tmp/s/p/.git/worktrees/T-1'),
    ...ro('/tmp/s/p/.git/worktrees/T-1/commondir'),
    ...ro('/tmp/s/p/.git/worktrees/T-1/config.worktree'),
    ...ro('/tmp/s/p/.git/worktrees/T-1/gitdir'),
    ...bind(T.worktree),
    ...ro(`${T.worktree}/.git`),
    '--tmpfs', '/home/u/.cursor/sdk',
    '--tmpfs', '/tmp/s/p/.symcc/worktrees/T-1/secrets',
    '--chdir', T.worktree,
  ])
})

test("bwrap: the variables the commands don't get are dropped from their environment, right after the options every sandbox starts with; it starts in any folder it is told to", () => {
  expect(bwrapArgs(PLAIN, '/usr/lib', { unset: ['CURSOR_API_KEY', 'OTHER_KEY'] })).toEqual([...BASE, '--unsetenv', 'CURSOR_API_KEY', '--unsetenv', 'OTHER_KEY', '--tmpfs', '/tmp', ...bind(PLAIN.worktree), '--chdir', '/usr/lib'])
})

test('bwrap: a branch right in refs/heads opens nothing of refs/ (refs/heads itself would open main too); an old-style branch opens symcc/', () => {
  const flat = (p: Places) => bwrapArgs(p, p.worktree).join(' ')
  expect(flat({ ...P, branch: 'loose' })).not.toContain('refs/')
  expect(flat({ ...P, branch: 'symcc/T-1' })).toContain('--bind /w/p/.git/refs/heads/symcc /w/p/.git/refs/heads/symcc --bind /w/p/.git/worktrees/T-1')
})

test('a branch name with an empty, "." or ".." piece would lead its ref files out of refs/heads: bwrap and the macOS profile open nothing for it', () => {
  for (const branch of ['a/../../../../../home/u/x', '../../config', 'symcc//T-1', '/etc/x', 'symcc/./T-1', 'symcc/T-1/', '']) {
    expect([branch, bwrapArgs({ ...P, branch }, W).join(' ').includes('refs/')]).toEqual([branch, false])
    const profile = seatbeltProfile({ ...P, branch }, '/private/tmp')
    expect([branch, profile.includes('refs/'), profile.includes('..')]).toEqual([branch, false, false])
  }
  // a dot inside a piece is a plain character
  expect(bwrapArgs({ ...P, branch: 'symcc/v1..2/T-1' }, W).join(' ')).toContain('--bind /w/p/.git/refs/heads/symcc/v1..2 /w/p/.git/refs/heads/symcc/v1..2')
})

test("macOS: sandbox-exec's profile allows all but writing, then writing in the worker's places, the branch's own ref files, the real temp folders and a few devices; the git link files, the worktree's own config and the hidden folders are refused after that", () => {
  expect(seatbeltProfile(P, '/private/var/folders/ab/xyz/T', { tmp: '/Users/u/agent-tmp', hide: ['/Users/u/.cursor/sdk'] })).toBe(
    [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      '(allow file-write*',
      `  (subpath "${W}")`,
      '  (subpath "/w/p/.git/objects")',
      '  (subpath "/w/p/.git/worktrees/T-1")',
      '  (literal "/w/p/.git/refs/heads/symcc/power-falcon/T-1")',
      '  (literal "/w/p/.git/refs/heads/symcc/power-falcon/T-1.lock")',
      '  (literal "/w/p/.git/logs/refs/heads/symcc/power-falcon/T-1")',
      '  (subpath "/private/var/folders/ab/xyz/T")',
      '  (subpath "/Users/u/agent-tmp")',
      '  (literal "/dev/null")',
      '  (literal "/dev/zero")',
      '  (regex #"^/dev/tty")',
      '  (regex #"^/dev/fd/"))',
      '(deny file-write*',
      `  (literal "${W}/.git")`,
      '  (literal "/w/p/.git/worktrees/T-1/commondir")',
      '  (literal "/w/p/.git/worktrees/T-1/gitdir")',
      '  (literal "/w/p/.git/worktrees/T-1/config.worktree"))',
      '(deny file-read* file-write*',
      '  (subpath "/Users/u/.cursor/sdk"))',
      '',
    ].join('\n'),
  )
})

test('macOS: a quote or a backslash in a path is escaped in the profile; a branch right in refs/heads is named there as it is', () => {
  const odd: Places = { worktree: '/w/a "b"\\c', git: '/w/.git', own: '/w/.git/worktrees/x', branch: 'loose' }
  const text = seatbeltProfile(odd, '/private/tmp')
  expect(text).toContain('  (subpath "/w/a \\"b\\"\\\\c")\n')
  expect(text).toContain('  (literal "/w/a \\"b\\"\\\\c/.git")')
  expect(text).toContain('  (literal "/w/.git/refs/heads/loose.lock")')
})

test('bwrap: a plain folder symcc made opens only itself, also under /tmp (there is no project to show again); the folders the caller adds are writable too, each set up before what lies in it and before the hidden folders', () => {
  expect(bwrapArgs(PLAIN, `${PLAIN.worktree}/src`)).toEqual([...BASE, '--tmpfs', '/tmp', ...bind(PLAIN.worktree), '--chdir', `${PLAIN.worktree}/src`])
  const T: PlainPlaces = { worktree: '/tmp/b/.symcc/worktrees/T-1', plain: true }
  expect(bwrapArgs(T, T.worktree, { tmp: '/home/u/agent-tmp' })).toEqual([...BASE, '--bind', '/home/u/agent-tmp', '/tmp', ...bind(T.worktree), '--chdir', T.worktree])
  expect(bwrapArgs(P, W, { write: ['/x/cache/deep', '/home/u/.npm', '/tmp/cache', '/x/cache'], hide: ['/x/cache/secret'] })).toEqual([
    ...BASE,
    '--tmpfs', '/tmp',
    ...bind('/home/u/.npm'),
    ...bind('/tmp/cache'),
    ...bind('/w/p/.git/logs/refs/heads/symcc/power-falcon'),
    ...bind('/w/p/.git/objects'),
    ...bind('/w/p/.git/refs/heads/symcc/power-falcon'),
    ...bind('/w/p/.git/worktrees/T-1'),
    ...ro('/w/p/.git/worktrees/T-1/commondir'),
    ...ro('/w/p/.git/worktrees/T-1/config.worktree'),
    ...ro('/w/p/.git/worktrees/T-1/gitdir'),
    ...bind(W),
    ...ro(`${W}/.git`),
    ...bind('/x/cache'),
    ...bind('/x/cache/deep'),
    '--tmpfs', '/x/cache/secret',
    '--chdir', W,
  ])
})

test("macOS: a plain folder's profile allows writing only in the folder, and has no rule for git files (a rule with nothing in it would refuse every write); the folders the caller adds are allowed after the temp folders", () => {
  const T = '/private/var/folders/ab/xyz/T'
  expect(seatbeltProfile({ worktree: '/Users/u/b/.symcc/worktrees/T-1', plain: true }, T, { write: ['/Users/u/.npm'], hide: ['/Users/u/.cursor/sdk'] })).toBe(
    [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      '(allow file-write*',
      '  (subpath "/Users/u/b/.symcc/worktrees/T-1")',
      `  (subpath "${T}")`,
      '  (subpath "/Users/u/.npm")',
      '  (literal "/dev/null")',
      '  (literal "/dev/zero")',
      '  (regex #"^/dev/tty")',
      '  (regex #"^/dev/fd/"))',
      '(deny file-read* file-write*',
      '  (subpath "/Users/u/.cursor/sdk"))',
      '',
    ].join('\n'),
  )
  expect(seatbeltProfile(P, T, { tmp: '/Users/u/agent-tmp', write: ['/Users/u/.npm', '/Users/u/Library/Caches/bun'] })).toBe(
    seatbeltProfile(P, T, { tmp: '/Users/u/agent-tmp' }).replace('  (subpath "/Users/u/agent-tmp")\n', '  (subpath "/Users/u/agent-tmp")\n  (subpath "/Users/u/.npm")\n  (subpath "/Users/u/Library/Caches/bun")\n'),
  )
})

test('the tool: sandbox-exec on macOS, bwrap on Linux; why there is none on a Mac without it, a Linux without bwrap, Windows and anything else', () => {
  const found = { bwrap: '/usr/bin/bwrap', sandboxExec: '/usr/bin/sandbox-exec' }
  expect(pickBackend('darwin', found)).toEqual({ kind: 'sandbox-exec', path: '/usr/bin/sandbox-exec' })
  expect(pickBackend('darwin', { bwrap: '/usr/bin/bwrap' })).toEqual({ why: '/usr/bin/sandbox-exec is missing on this Mac' })
  expect(pickBackend('linux', found)).toEqual({ kind: 'bwrap', path: '/usr/bin/bwrap' })
  expect(pickBackend('linux', { sandboxExec: '/usr/bin/sandbox-exec' })).toEqual({ why: 'bwrap (bubblewrap) is not installed; install the bubblewrap package to sandbox workers' })
  expect(pickBackend('win32', found)).toEqual({ why: 'Windows has no sandbox tool symcc can use' })
  expect(pickBackend('freebsd', found)).toEqual({ why: 'symcc has no sandbox tool for freebsd' })
})

test("quoting: a plain word stays as it is; any other goes in single quotes, with a ' in it closed, escaped and opened again", () => {
  expect(['/usr/bin/bwrap', '--ro-bind', 'TMPDIR', 'a=b', 'x,y:z@1%+_'].map(shellQuote)).toEqual(['/usr/bin/bwrap', '--ro-bind', 'TMPDIR', 'a=b', 'x,y:z@1%+_'])
  expect(shellQuote("it's")).toBe("'it'\\''s'")
  expect(shellQuote('say "hi" $(id) `id` \\n')).toBe("'say \"hi\" $(id) `id` \\n'")
  expect(shellQuote('two\nlines')).toBe("'two\nlines'")
  expect(['', '=ls', '~/x', 'a b', '*'].map(shellQuote)).toEqual(["''", "'=ls'", "'~/x'", "'a b'", "'*'"])
})

/** Words a shell would read otherwise if they were not quoted right. */
const WORDS = ["it's", 'say "hi"', '$(echo no)', '`echo no`', 'back\\slash \\n \\', 'two\nlines', '', ' spaced ', "''", '*', '~', '-n', '=ls', '!x', '#c', '{a,b}', '$HOME', 'a;b|c&d', '>x']

test('quoting: each word comes out of sh, bash and zsh exactly as it went in', async () => {
  await withScratch('/tmp', async base => {
    for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh']) {
      if (!(await exists(shell))) continue
      const r = await runFile(shell, ['-c', `printf '%s\\0' ${WORDS.map(shellQuote).join(' ')}`], base)
      expect([shell, r.stdout.split('\0').slice(0, -1)]).toEqual([shell, WORDS])
    }
    expect(await readdir(base)).toEqual([])
  })
})

/** A sandbox made by hand, for the worker's folder named through a link (/home/u/p leads to /w/p). */
const S: Sandbox = { tool: { kind: 'bwrap', path: '/usr/bin/bwrap' }, shell: '/bin/bash', folder: '/home/u/p/.symcc/worktrees/T-1', places: P, hide: [], write: [], unset: [], tmpdir: '/tmp' }
const MAC: Sandbox = { ...S, tool: { kind: 'sandbox-exec', path: '/usr/bin/sandbox-exec' }, shell: '/bin/zsh', tmpdir: '/private/var/folders/ab/xyz/T' }

/** The folder a line of sandbox `s` starts its command in, for a call that names `cwd`: bwrap's --chdir, and for sandbox-exec the folder the line is to run in. */
const startOf = (s: Sandbox, cwd?: string) => {
  const c = sandboxedCommand(s, 'true', cwd)
  return s.tool.kind === 'bwrap' ? / --chdir (\S+) -- /.exec(c.line)?.[1] : c.cwd
}

test("a command's line: bwrap, its options, -- and the shell with the command as one quoted word, run from the worktree; bwrap moves to where the command starts: the worktree, or the folder the call names, wherever that is", () => {
  expect(sandboxedCommand(S, `echo "it's" $(pwd)`, `${W}/src`)).toEqual({ line: `/usr/bin/bwrap ${bwrapArgs(P, `${W}/src`).join(' ')} -- /bin/bash -c 'echo "it'\\''s" $(pwd)'`, cwd: W })
  // inside the worktree, by its real path, however it was named
  expect([undefined, `${W}/src`, '/home/u/p/.symcc/worktrees/T-1/src/', 'src/deep'].map(cwd => startOf(S, cwd))).toEqual([W, `${W}/src`, `${W}/src`, `${W}/src/deep`])
  // outside it, as it was named: where a command starts opens nothing
  expect(['/w/p', `${W}/../T-2`, '/w/p/.symcc/worktrees/T-10', '../../..', '/home/u/p', '/tmp/build', '/'].map(cwd => startOf(S, cwd))).toEqual(['/w/p', '/w/p/.symcc/worktrees/T-2', '/w/p/.symcc/worktrees/T-10', '/w/p', '/home/u/p', '/tmp/build', '/'])
  // the line always runs from the worktree, which is there whatever the call names
  expect(['/w/p', '/tmp/build', undefined].map(cwd => sandboxedCommand(S, 'true', cwd).cwd)).toEqual([W, W, W])
  expect(sandboxedCommand({ ...S, unset: ['CURSOR_API_KEY'] }, 'env').line).toBe(`/usr/bin/bwrap ${bwrapArgs(P, W, { unset: ['CURSOR_API_KEY'] }).join(' ')} -- /bin/bash -c 'env'`)
})

test("macOS: the line is sandbox-exec -p with the profile as one word, then zsh; sandbox-exec can't move to the start folder, so the answer says to run the line there; env drops the variables the commands don't get", () => {
  expect(sandboxedCommand(MAC, 'make test', '/home/u/p/.symcc/worktrees/T-1/src')).toEqual({
    line: `/usr/bin/sandbox-exec -p ${shellQuote(seatbeltProfile(P, MAC.tmpdir))} /bin/zsh -c 'make test'`,
    cwd: `${W}/src`,
  })
  expect([undefined, 'src', '/w/p', '/Users/u/out'].map(cwd => startOf(MAC, cwd))).toEqual([W, `${W}/src`, '/w/p', '/Users/u/out'])
  expect(sandboxedCommand({ ...MAC, unset: ['CURSOR_API_KEY', 'OTHER_KEY'] }, 'env').line).toBe(`/usr/bin/sandbox-exec -p ${shellQuote(seatbeltProfile(P, MAC.tmpdir))} /usr/bin/env -u CURSOR_API_KEY -u OTHER_KEY /bin/zsh -c 'env'`)
})

test('the whole line, run by a shell, hands the tool each option, the profile and the command exactly as they are', async () => {
  await withScratch('/tmp', async base => {
    const words = await program(base, 'words', PRINT_WORDS)
    const cmd = `printf '%s|' "it's" 'say "hi"' "$(echo sub)" "\`echo tick\`" 'back\\slash' "two\nlines" > /dev/null`
    const handed = async (s: Sandbox) => {
      const r = await sh(sandboxedCommand(s, cmd).line, base)
      return r.stdout.split('\0').slice(0, -1)
    }
    const linux: Sandbox = { ...S, tool: { kind: 'bwrap', path: words } }
    expect(await handed(linux)).toEqual([...bwrapArgs(P, W), '--', '/bin/bash', '-c', cmd])
    const mac: Sandbox = { ...S, tool: { kind: 'sandbox-exec', path: words }, shell: '/bin/zsh', tmpdir: '/private/var/folders/ab/xyz/T' }
    expect(await handed(mac)).toEqual(['-p', seatbeltProfile(P, mac.tmpdir), '/bin/zsh', '-c', cmd])
  })
})

test("a worktree in symcc's layout, named through a link: its places come from git's files, as real paths, also when those files name them through the link or relative to themselves", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    await symlink(root, join(base, 'link'))
    const want: Places = { worktree, git: join(root, '.git'), own: join(root, '.git/worktrees/T-1'), branch: BRANCH, checkout: root }
    const gits = [join(root, '.git')]
    const found = await findPlaces(join(base, 'link/.symcc/worktrees/T-1'), BRANCH, gits)
    expect(found).toEqual(want)
    const profile = seatbeltProfile(want, '/private/tmp')
    expect(profile).toContain(`(subpath "${worktree}")`)
    expect(profile).not.toContain(join(base, 'link'))
    await writeFile(join(worktree, '.git'), `gitdir: ${join(base, 'link/.git/worktrees/T-1')}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(want)
    await writeFile(join(worktree, '.git'), 'gitdir: ../../../.git/worktrees/T-1\n')
    await writeFile(join(want.own, 'commondir'), `${join(base, 'link/.git')}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(want)
  })
}, 60_000)

test("a repository's git folder is the one git names there, as a real path: from its checkout, a folder inside it, one of its worktrees, and through a link; a folder that is no repository, or is not there, has none", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    await mkdir(join(root, 'src/deep'), { recursive: true })
    await symlink(root, join(base, 'link'))
    await mkdir(join(base, 'no-repo'))
    const asked = [root, join(root, 'src/deep'), worktree, join(base, 'link'), join(base, 'link/src'), join(base, 'no-repo'), join(base, 'gone')]
    const git = join(root, '.git')
    expect(await Promise.all(asked.map(repo => gitFolderOf(repo)))).toEqual([git, git, git, git, git, undefined, undefined])
  })
}, 60_000)

test('a main checkout, a plain folder, a missing one and a checkout whose .git file leads to a git folder of its own have no places, and say why', async () => {
  await withScratch('/tmp', async base => {
    const { root } = await newProject(base)
    await mkdir(join(base, 'plain'))
    await git(base, 'init', '-q', '--separate-git-dir', join(base, 'sep.git'), join(base, 'sep'))
    const gits = [join(root, '.git'), join(base, 'sep.git')]
    expect(await findPlaces(root, BRANCH, gits)).toEqual({ why: `${root} is a main checkout (its .git is a folder), not a worker's worktree` })
    expect(await findPlaces(join(base, 'plain'), BRANCH, gits)).toEqual({ why: `${join(base, 'plain')} is not a git worktree: it has no .git` })
    expect(await findPlaces(join(base, 'gone'), BRANCH, gits)).toEqual({ why: `${join(base, 'gone')} does not exist` })
    expect(await findPlaces(join(base, 'sep'), BRANCH, gits)).toEqual({ why: `${join(base, 'sep')} is not a linked worktree: ${join(base, 'sep.git')} has no commondir` })
    await writeFile(join(base, 'plain/.git'), 'not a git link\n')
    expect(await findPlaces(join(base, 'plain'), BRANCH, gits)).toEqual({ why: `${join(base, 'plain')}/.git does not name a git folder (it has no "gitdir: " line)` })
  })
}, 60_000)

test("a folder with symcc's marker is a plain one: only that folder, as its real path, whatever branch is named and whatever else it holds (a repository the worker made there, or a .git file that names another project's), and it needs nothing made; without the marker it is no plain folder", async () => {
  await withScratch('/tmp', async base => {
    const { root } = await newProject(base)
    const folder = join(base, 'board/.symcc/worktrees/T-1')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, PLAIN_MARKER), 'made by symcc\n')
    await symlink(join(base, 'board'), join(base, 'link'))
    // a plain folder belongs to no repository: none is asked for
    for (const branch of [BRANCH, 'loose', '../../main', ''])
      expect([branch, await findPlaces(join(base, 'link/.symcc/worktrees/T-1'), branch, [])]).toEqual([branch, { worktree: folder, plain: true }])
    await makeNeeded({ tool: { kind: 'bwrap', path: '/usr/bin/bwrap' }, places: { worktree: folder, plain: true } })
    expect(await readdir(folder)).toEqual([PLAIN_MARKER])
    // the worker ran git init in it: still its plain folder, with the repository inside it
    await git(folder, 'init', '-q')
    expect(await findPlaces(folder, BRANCH, [])).toEqual({ worktree: folder, plain: true })
    // a .git file that names a worktree of a project of the board opens nothing of that project
    const gits = [join(root, '.git')]
    await rm(join(folder, '.git'), { recursive: true })
    await writeFile(join(folder, '.git'), `gitdir: ${join(root, '.git/worktrees/T-1')}\n`)
    expect(await findPlaces(folder, BRANCH, gits)).toEqual({ worktree: folder, plain: true })
    // without the marker the .git decides, and this one does not name the folder back
    await rm(join(folder, PLAIN_MARKER))
    expect(await findPlaces(folder, BRANCH, gits)).toEqual({
      why: `${folder}/.git names ${join(root, '.git/worktrees/T-1')}, which is not this worktree's: its gitdir file names ${join(root, '.symcc/worktrees/T-1/.git')}`,
    })
    await rm(join(folder, '.git'))
    expect(await findPlaces(folder, BRANCH, gits)).toEqual({ why: `${folder} is not a git worktree: it has no .git` })
    await mkdir(join(folder, '.git'))
    expect(await findPlaces(folder, BRANCH, gits)).toEqual({ why: `${folder} is a main checkout (its .git is a folder), not a worker's worktree` })
  })
}, 60_000)

test("a worktree's .git file is the worker's to rewrite with its file tool, as are the files it names in the worker's folder, so it is believed only when it leads to a git folder of the board's, where git recorded this worktree: a git folder of the worker's own making, its own folder passed off as git's record of it (which would make symcc's data folder the git folder), another project's git folder and another worker's record all have no places", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    await git(root, 'worktree', 'add', '-q', '-b', 'symcc/power-falcon/T-5', '.symcc/worktrees/T-5')
    const own = join(root, '.git/worktrees/T-1')
    const theirs = join(root, '.git/worktrees/T-5')
    const gits = [join(root, '.git')]
    const dotGit = join(worktree, '.git')
    const notOurs = (git: string, known = gits) => ({ why: `${worktree}/.git leads to the git folder ${git}, which is not one of the board's (${known.join(', ') || 'none found'})` })
    // another worker's record, in the same project
    await writeFile(dotGit, `gitdir: ${theirs}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual({ why: `${worktree}/.git names ${theirs}, which is not this worktree's: its gitdir file names ${join(root, '.symcc/worktrees/T-5/.git')}` })
    // a record with no gitdir file
    await rm(join(theirs, 'gitdir'))
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual({ why: `${worktree}/.git names ${theirs}, which is not this worktree's: its gitdir file names none` })
    // a record made in the worker's own folder, whose commondir leads to the project's real git folder
    const fake = join(worktree, 'fake/worktrees/y')
    await mkdir(fake, { recursive: true })
    await writeFile(join(fake, 'gitdir'), `${dotGit}\n`)
    await writeFile(join(fake, 'commondir'), `${join(root, '.git')}\n`)
    await writeFile(dotGit, `gitdir: ${fake}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual({ why: `${worktree}/.git names ${fake}, which is not a worktree's folder in the git folder it leads to (${join(root, '.git')})` })
    // a whole git folder of the worker's own making, in its own folder
    await writeFile(join(fake, 'commondir'), '../..\n')
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(notOurs(join(worktree, 'fake')))
    // its own folder as git's record of it: worker folders are <data folder>/worktrees/<id>, as git's records are
    // <git>/worktrees/<name>, so the git folder this leads to is symcc's data folder
    await writeFile(dotGit, 'gitdir: .\n')
    await writeFile(join(worktree, 'commondir'), '../..\n')
    await writeFile(join(worktree, 'gitdir'), `${dotGit}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(notOurs(join(root, '.symcc')))
    // another project's git folder, through a record of the worker's own making or that project's record of a worktree
    const other = join(base, 'other')
    await mkdir(other)
    await git(other, 'init', '-q', '-b', 'main')
    await git(other, 'commit', '-q', '--allow-empty', '-m', 'init')
    await git(other, 'worktree', 'add', '-q', '-b', BRANCH, join(base, 'other-T-1'))
    await writeFile(join(fake, 'commondir'), `${join(other, '.git')}\n`)
    await writeFile(dotGit, `gitdir: ${fake}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(notOurs(join(other, '.git')))
    await writeFile(dotGit, `gitdir: ${join(other, '.git/worktrees/other-T-1')}\n`)
    expect(await findPlaces(worktree, BRANCH, gits)).toEqual(notOurs(join(other, '.git')))
    // where that project is one of the board's too, git's records in it still tell: none there names this worktree
    const both = [...gits, join(other, '.git')]
    expect(await findPlaces(worktree, BRANCH, both)).toEqual({ why: `${worktree}/.git names ${join(other, '.git/worktrees/other-T-1')}, which is not this worktree's: its gitdir file names ${join(base, 'other-T-1/.git')}` })
    await writeFile(dotGit, `gitdir: ${fake}\n`)
    expect(await findPlaces(worktree, BRANCH, both)).toEqual({ why: `${worktree}/.git names ${fake}, which is not a worktree's folder in the git folder it leads to (${join(other, '.git')})` })
    // as git made it, the worktree has its places: in a board with this project, not in one without
    await writeFile(dotGit, `gitdir: ${own}\n`)
    expect(await findPlaces(worktree, BRANCH, both)).toEqual({ worktree, git: join(root, '.git'), own, branch: BRANCH, checkout: root })
    expect(await findPlaces(worktree, BRANCH, [join(other, '.git')])).toEqual(notOurs(join(root, '.git'), [join(other, '.git')]))
    expect(await findPlaces(worktree, BRANCH, [])).toEqual(notOurs(join(root, '.git'), []))
  })
}, 60_000)

test("the worker's branch is the one the caller names, whatever the worktree's HEAD says, and a name that would lead out of refs/heads is refused; after git packs its refs, the two ref folders are made again, and for bwrap the worktree's own config file", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    // HEAD is a bare commit here, as a rebase the worker did not finish leaves it
    await git(root, 'worktree', 'add', '-q', '--detach', '.symcc/worktrees/T-4')
    const other = join(root, '.symcc/worktrees/T-4')
    const gits = [join(root, '.git')]
    expect(await findPlaces(other, 'symcc/power-falcon/T-4', gits)).toEqual({ worktree: other, git: join(root, '.git'), own: join(root, '.git/worktrees/T-4'), branch: 'symcc/power-falcon/T-4', checkout: root })
    for (const odd of ['a/../../../../x/y', '../main', 'symcc//T-1', ''])
      expect(await findPlaces(worktree, odd, gits)).toEqual({ why: `"${odd}" can't be the branch of ${worktree}: a branch's name has no empty, "." or ".." piece` })
    await git(root, 'pack-refs', '--all')
    await rm(join(root, '.git/logs/refs/heads/symcc'), { recursive: true })
    const folders = [join(root, '.git/refs/heads/symcc/power-falcon'), join(root, '.git/logs/refs/heads/symcc/power-falcon')]
    expect(await Promise.all(folders.map(exists))).toEqual([false, false])
    const places = (await findPlaces(worktree, BRANCH, gits)) as Places
    const config = join(root, '.git/worktrees/T-1/config.worktree')
    // sandbox-exec closes the config file by its name, so none is made for it
    await makeNeeded({ tool: { kind: 'sandbox-exec', path: '/usr/bin/sandbox-exec' }, places })
    expect(await Promise.all([...folders, config].map(exists))).toEqual([true, true, false])
    await rm(folders[0]!, { recursive: true })
    await makeNeeded({ tool: { kind: 'bwrap', path: '/usr/bin/bwrap' }, places })
    expect(await Promise.all([...folders, config].map(exists))).toEqual([true, true, true])
    expect(await readFile(config, 'utf8')).toBe('')
  })
}, 60_000)

test("sandboxFor: a ready sandbox for a worker's worktree, with its tool from the PATH and its places and options as real paths; else why not, and whether the folder or the machine is the cause", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    const bwrap = await program(join(base, 'bin'), 'bwrap', FAKE_BWRAP)
    await mkdir(join(base, 'dir/bwrap'), { recursive: true })
    // the board's repositories: a folder that is none, and the project, named through a link
    const o = { os: 'linux', path: `relative:${join(base, 'dir')}:/nonexistent:${join(base, 'bin')}`, repos: [base, join(base, 'via/project')] }
    expect(await findBackend(o.os, o.path)).toEqual({ kind: 'bwrap', path: bwrap })
    await mkdir(join(base, 'secret'))
    await symlink(base, join(base, 'via'))
    const named = join(base, 'via/project/.symcc/worktrees/T-1')
    expect(await sandboxFor(named, BRANCH, { ...o, tmp: join(base, 'via/agent-tmp'), hide: [join(base, 'via/secret'), join(base, 'no-such-folder')], unset: ['CURSOR_API_KEY', 'OTHER_KEY', 'CURSOR_API_KEY'] })).toEqual({
      tool: { kind: 'bwrap', path: bwrap },
      shell: '/bin/bash',
      folder: named,
      places: { worktree, git: join(root, '.git'), own: join(root, '.git/worktrees/T-1'), branch: BRANCH, checkout: root },
      tmp: join(base, 'agent-tmp'),
      hide: [join(base, 'secret')],
      write: [],
      unset: ['CURSOR_API_KEY', 'OTHER_KEY'],
      tmpdir: await realpath(tmpdir()),
    })
    expect(await exists(join(base, 'agent-tmp'))).toBe(true)
    // bwrap keeps the worktree's own config file closed, so there is one now: empty, and one with text stays as it is
    const config = join(root, '.git/worktrees/T-1/config.worktree')
    expect(await readFile(config, 'utf8')).toBe('')
    await writeFile(config, '[core]\n\tsparseCheckout = true\n')
    // the worktree's HEAD is not asked for the branch: with HEAD elsewhere the places are the same
    const head = join(root, '.git/worktrees/T-1/HEAD')
    await writeFile(head, 'ref: refs/heads/a/../../../../x/y\n')
    const placesOf = async (branch: string) => {
      const s = await sandboxFor(worktree, branch, o)
      return 'why' in s ? s : s.places
    }
    expect(await placesOf(BRANCH)).toEqual({ worktree, git: join(root, '.git'), own: join(root, '.git/worktrees/T-1'), branch: BRANCH, checkout: root })
    expect(await readFile(config, 'utf8')).toBe('[core]\n\tsparseCheckout = true\n')
    // a name that would lead out of refs/heads opens nothing: no sandbox, and none of the folders it leads to is made
    expect(await placesOf('a/../../../../x/y')).toEqual({ why: `"a/../../../../x/y" can't be the branch of ${worktree}: a branch's name has no empty, "." or ".." piece`, cause: 'folder' })
    expect(await Promise.all([join(root, 'x'), join(root, '.git/x')].map(exists))).toEqual([false, false])
    await writeFile(head, `ref: refs/heads/${BRANCH}\n`)
    // a worktree of a repository that is none of the board's gets no sandbox: with no repository named, none does
    const notOurs = (known: string) => ({ why: `${worktree}/.git leads to the git folder ${join(root, '.git')}, which is not one of the board's (${known})`, cause: 'folder' })
    await git(base, 'init', '-q', join(base, 'elsewhere'))
    expect(await sandboxFor(worktree, BRANCH, { ...o, repos: [join(base, 'elsewhere')] })).toEqual(notOurs(join(base, 'elsewhere/.git')))
    expect(await sandboxFor(worktree, BRANCH, { ...o, repos: [] })).toEqual(notOurs('none found'))
    expect(await sandboxFor(worktree, BRANCH, { os: o.os, path: o.path })).toEqual(notOurs('none found'))
    // a worker that passes its own folder off as git's record of it (three files its file tool can write) would make
    // symcc's data folder the git folder: it gets no sandbox, and nothing is made in the data folder
    const asMade = await readFile(join(worktree, '.git'), 'utf8')
    await writeFile(join(worktree, '.git'), 'gitdir: .\n')
    await writeFile(join(worktree, 'commondir'), '../..\n')
    await writeFile(join(worktree, 'gitdir'), `${join(worktree, '.git')}\n`)
    expect(await sandboxFor(worktree, BRANCH, o)).toEqual({ why: `${worktree}/.git leads to the git folder ${join(root, '.symcc')}, which is not one of the board's (${join(root, '.git')})`, cause: 'folder' })
    expect(await readdir(join(root, '.symcc'))).toEqual(['worktrees'])
    await writeFile(join(worktree, '.git'), asMade)
    expect('why' in (await sandboxFor(worktree, BRANCH, o))).toBe(false)
    // the folder is the cause
    expect(await sandboxFor(root, BRANCH, o)).toEqual({ why: `${root} is a main checkout (its .git is a folder), not a worker's worktree`, cause: 'folder' })
    expect(await sandboxFor(join(base, 'secret'), BRANCH, o)).toEqual({ why: `${join(base, 'secret')} is not a git worktree: it has no .git`, cause: 'folder' })
    await git(root, 'worktree', 'add', '-q', '-b', 'loose', '.symcc/worktrees/T-9')
    expect(await sandboxFor(join(root, '.symcc/worktrees/T-9'), 'loose', o)).toEqual({ why: `the worker in ${join(root, '.symcc/worktrees/T-9')} works on branch loose, which bwrap could let move only by opening every branch, main too`, cause: 'folder' })
    expect(await sandboxFor(worktree, BRANCH, { ...o, hide: [join(base, 'via')] })).toEqual({ why: `${join(base, 'via')} is to be hidden, but it holds the worker's folder or its git folder`, cause: 'folder' })
    expect(await sandboxFor(worktree, BRANCH, { ...o, hide: [join(root, 'README.md')] })).toEqual({ why: `${join(root, 'README.md')} is to be hidden, but only a folder can be`, cause: 'folder' })
    // the machine is the cause
    expect(await sandboxFor(worktree, BRANCH, { os: 'win32' })).toEqual({ why: 'Windows has no sandbox tool symcc can use', cause: 'machine' })
    expect(await sandboxFor(worktree, BRANCH, { os: 'linux', path: '/nonexistent' })).toEqual({ why: 'bwrap (bubblewrap) is not installed; install the bubblewrap package to sandbox workers', cause: 'machine' })
    if (!(await exists('/usr/bin/sandbox-exec'))) expect(await sandboxFor(worktree, BRANCH, { os: 'darwin' })).toEqual({ why: '/usr/bin/sandbox-exec is missing on this Mac', cause: 'machine' })
  })
}, 60_000)

test("sandboxFor: a plain folder symcc made gets a sandbox of its own, whatever its branch; the folders to write are taken as real paths (a missing one skipped), and one that would open the worker's project, its git or the folders around the worker's own is refused", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    const bwrap = await program(join(base, 'bin'), 'bwrap', FAKE_BWRAP)
    const o = { os: 'linux', path: join(base, 'bin'), repos: [root] }
    const board = join(base, 'board')
    const plain = join(board, '.symcc/worktrees/T-1')
    await mkdir(plain, { recursive: true })
    await writeFile(join(plain, PLAIN_MARKER), 'made by symcc\n')
    await mkdir(join(base, 'cache'))
    await symlink(join(base, 'cache'), join(base, 'cache-link'))
    await writeFile(join(base, 'rc'), '')
    // a plain folder is no repository's: it gets its sandbox with none named
    expect(await sandboxFor(plain, 'loose', { ...o, repos: [], write: [join(base, 'cache-link'), join(base, 'gone'), join(base, 'rc'), join(base, 'cache')] })).toEqual({
      tool: { kind: 'bwrap', path: bwrap },
      shell: '/bin/bash',
      folder: plain,
      places: { worktree: plain, plain: true },
      hide: [],
      write: [join(base, 'cache'), join(base, 'rc')],
      unset: [],
      tmpdir: await realpath(tmpdir()),
    })
    expect(await readdir(plain)).toEqual([PLAIN_MARKER])
    expect(await sandboxFor(plain, BRANCH, { ...o, hide: [board] })).toEqual({ why: `${board} is to be hidden, but it holds the worker's folder or its git folder`, cause: 'folder' })
    const opens = (w: string) => ({ why: `${w} is to be writable, but it holds the worker's folder, or lies in or holds the project's checkout or git folder`, cause: 'folder' })
    await mkdir(join(root, 'src'))
    for (const w of ['/', base, root, join(root, 'src'), join(root, '.git'), join(root, '.git/refs'), join(root, '.symcc'), worktree]) expect(await sandboxFor(worktree, BRANCH, { ...o, write: [w] })).toEqual(opens(w))
    for (const w of ['/', board, join(board, '.symcc/worktrees'), plain]) expect(await sandboxFor(plain, BRANCH, { ...o, write: [w] })).toEqual(opens(w))
    // the whole disk can't be hidden either: it holds the worker's folder
    for (const folder of [worktree, plain]) expect(await sandboxFor(folder, BRANCH, { ...o, hide: ['/'] })).toEqual({ why: "/ is to be hidden, but it holds the worker's folder or its git folder", cause: 'folder' })
    expect(await sandboxFor(worktree, BRANCH, { ...o, write: ['cache'] })).toEqual({ why: 'cache is to be writable, but only a full path can be', cause: 'folder' })
    // a folder beside the board is no part of it
    expect('why' in (await sandboxFor(plain, BRANCH, { ...o, write: [join(base, 'cache')] }))).toBe(false)
  })
}, 60_000)

/** A stand-in for bwrap that can't show folder `closed`, as bwrap can't where the system won't let it mount one; else it runs the command after --. */
const bwrapWithout = (closed: string) => `#!/bin/sh
while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
  case "$1" in
    --bind|--ro-bind) [ "$2" != ${q(closed)} ] || { echo "bwrap: Can't bind mount /oldroot$2 on /newroot$2: Permission denied" >&2; exit 1; }; shift 3 ;;
    *) shift ;;
  esac
done
shift
exec "$@"
`

test("the start-up tests tell whose fault a failure is: a tool that can't start even its barest sandbox leaves the machine without one, and says why, with a hint for the known causes; one that starts, but not with this folder's places, refuses the folder; a tool that does not answer is given up on", async () => {
  await withScratch('/tmp', async base => {
    const { root, worktree } = await newProject(base)
    const failing = (said: string, code = 1) => `#!/bin/sh\necho ${q(said)} >&2\nexit ${code}\n`
    const apparmor = { os: 'linux', path: join(base, 'apparmor'), repos: [root] }
    const noUidMap =
      'bwrap could not start a sandbox here (exit 1: bwrap: setting up uid map: Permission denied). On Ubuntu 24.04 and later this is most likely AppArmor, which keeps bwrap from setting up its sandbox: give bwrap an AppArmor profile, or run sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0.'
    await program(apparmor.path, 'bwrap', failing('bwrap: setting up uid map: Permission denied'))
    expect(await sandboxFor(worktree, BRANCH, apparmor)).toEqual({ why: noUidMap, cause: 'machine' })
    expect(await workingTool(apparmor)).toEqual({ why: noUidMap })
    await program(join(base, 'container'), 'bwrap', failing("bwrap: Can't mount proc on /newroot/proc: Operation not permitted"))
    expect(await sandboxFor(worktree, BRANCH, { os: 'linux', path: join(base, 'container'), repos: [root] })).toEqual({
      why: "bwrap could not start a sandbox here (exit 1: bwrap: Can't mount proc on /newroot/proc: Operation not permitted). Inside a container bwrap may not mount a fresh /proc; the container has to allow it (podman --privileged, for example).",
      cause: 'machine',
    })
    expect(await workingTool({ os: 'win32' })).toEqual({ why: 'Windows has no sandbox tool symcc can use' })
    expect(await workingTool({ os: 'linux', path: '/nonexistent' })).toEqual({ why: 'bwrap (bubblewrap) is not installed; install the bubblewrap package to sandbox workers' })
    // the tool's own test: its barest sandbox, around `true`
    const nested = await program(join(base, 'mac'), 'sandbox-exec', failing('sandbox-exec: sandbox_apply: Operation not permitted', 71))
    const inAnother = "(exit 71: sandbox-exec: sandbox_apply: Operation not permitted). This process already runs in a sandbox (Cursor's or Claude Code's own), and macOS can't start one sandbox inside another."
    expect(await checkTool({ kind: 'sandbox-exec', path: nested }, '/bin/zsh')).toBe(`sandbox-exec could not start a sandbox here ${inAnother}`)
    const hangs = await program(join(base, 'hangs'), 'bwrap', '#!/bin/sh\nexec sleep 30\n')
    expect(await checkTool({ kind: 'bwrap', path: hangs }, '/bin/bash', 500)).toBe('bwrap could not start a sandbox here (no answer in 0.5s).')
    const noted = join(base, 'words.txt')
    const notes = await program(join(base, 'notes'), 'tool', `#!/bin/sh\nprintf '%s\\0' "$@" > ${q(noted)}\n`)
    const handed = async () => (await readFile(noted, 'utf8')).split('\0').slice(0, -1)
    expect(await checkTool({ kind: 'bwrap', path: notes }, '/bin/bash')).toBe(undefined)
    expect(await handed()).toEqual([...BASE, '--tmpfs', '/tmp', '--', '/bin/bash', '-c', 'true'])
    expect(await checkTool({ kind: 'sandbox-exec', path: notes }, '/bin/zsh')).toBe(undefined)
    expect(await handed()).toEqual(['-p', '(version 1)\n(allow default)\n', '/bin/zsh', '-c', 'true'])
    // the sandbox's own test: the whole line of this folder
    const places = (await findPlaces(worktree, BRANCH, [join(root, '.git')])) as Places
    expect(await checkSandbox({ tool: { kind: 'sandbox-exec', path: nested }, shell: '/bin/zsh', folder: worktree, places, hide: [], write: [], unset: [], tmpdir: '/private/tmp' })).toBe(`sandbox-exec could not start the sandbox of ${worktree} ${inAnother}`)
    // a tool that starts, but not with this folder's places: here one that can't show the project's objects
    const objects = join(root, '.git/objects')
    const picky = { os: 'linux', path: join(base, 'picky'), repos: [root] }
    const bwrap = await program(picky.path, 'bwrap', bwrapWithout(objects))
    expect(await workingTool(picky)).toEqual({ kind: 'bwrap', path: bwrap })
    expect(await sandboxFor(worktree, BRANCH, picky)).toEqual({
      why: `bwrap could not start the sandbox of ${worktree} (exit 1: bwrap: Can't bind mount /oldroot${objects} on /newroot${objects}: Permission denied).`,
      cause: 'folder',
    })
    // the same tool has no trouble with a folder that needs no objects: a plain one
    const plain = join(base, 'board/.symcc/worktrees/T-1')
    await mkdir(plain, { recursive: true })
    await writeFile(join(plain, PLAIN_MARKER), 'made by symcc\n')
    expect('why' in (await sandboxFor(plain, BRANCH, picky))).toBe(false)
  })
}, 60_000)

// The real runs under bwrap.

/** A real folder outside /tmp for the projects there: /var/tmp, else (where that leads to /tmp, as on some machines) the home folder. */
async function outsideTmp(): Promise<string | undefined> {
  for (const d of ['/var/tmp', homedir()]) {
    const at = await realpath(d).catch(() => undefined)
    if (at && at !== '/tmp' && !at.startsWith('/tmp/')) return at
  }
  return undefined
}

/** Why the real bwrap runs can't be made here, from the start-up test on a project in folder `under`; nothing when they can. */
async function noBwrapHere(under: string): Promise<string | undefined> {
  if (process.platform !== 'linux') return `this is ${process.platform}, not Linux`
  let why: string | undefined
  await withScratch(under, async base => {
    const p = await newProject(base)
    const s = await sandboxFor(p.worktree, BRANCH, { repos: [p.root] })
    if ('why' in s) why = s.why
  })
  return why
}

const OUTSIDE = await outsideTmp()
// the test runs on a project outside /tmp where there can be one, so a fault with /tmp fails the run under /tmp below
const NO_BWRAP = await noBwrapHere(OUTSIDE ?? '/tmp')
if (NO_BWRAP) console.log(`sandbox.spec.ts: the real bwrap runs are skipped: ${NO_BWRAP}`)
else if (!OUTSIDE) console.log('sandbox.spec.ts: the bwrap runs on a project outside /tmp are skipped: the home folder and /var/tmp both lie in /tmp here')
const live = test.skipIf(!!NO_BWRAP)
const liveOutside = test.skipIf(!!NO_BWRAP || !OUTSIDE)

/** Runs a command in sandbox `s` as the host is to: its line, through a shell, in the folder the answer names. */
const runner = (s: Sandbox) => (command: string, cwd?: string) => {
  const c = sandboxedCommand(s, command, cwd)
  return sh(c.line, c.cwd)
}

/** The sandbox for the worker in `folder`, a worker folder of a scratch project or board (<project>/.symcc/worktrees/<id>): the project is the board's one repository. */
async function sandboxOf(folder: string, o: SandboxOptions = {}): Promise<Sandbox> {
  const s = await sandboxFor(folder, BRANCH, { repos: [join(folder, '../../..')], ...o })
  if ('why' in s) throw new Error(s.why)
  return s
}

type Live = Awaited<ReturnType<typeof newProject>> & { base: string; run: ReturnType<typeof runner> }

/** A scratch project in folder `under` and its worker's sandbox, for `fn`; afterwards the main checkout's files and its main branch must be as they were. */
async function withLive(under: string, fn: (l: Live) => Promise<void>) {
  await withScratch(under, async base => {
    const p = await newProject(base)
    await fn({ ...p, base, run: runner(await sandboxOf(p.worktree)) })
    expect(await git(p.root, 'status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(await readFile(join(p.root, 'README.md'), 'utf8')).toBe('main\n')
    expect(await git(p.root, 'rev-parse', 'main')).toBe(p.main)
  })
}

/** Expects `command` to fail in the sandbox, for the reason `why` (what it printed). */
async function refused(l: Live, command: string, why: RegExp) {
  const r = await l.run(command)
  expect([command, r.code === 0]).toEqual([command, false])
  expect(r.stderr).toMatch(why)
}

const COMMIT = 'echo work > work.txt && git add work.txt && git -c user.name=t -c user.email=t@t commit -qm work && git rev-parse HEAD'

liveOutside('outside /tmp: a command starts in the worktree, or in the folder the call names, and writes in the worktree but nowhere else: not where it was told to start, through ../, a full path, a link, a path made as it runs, nor from a child process', async () => {
  await withLive(OUTSIDE!, async l => {
    await mkdir(join(l.worktree, 'src'))
    expect([(await l.run('pwd')).stdout, (await l.run('pwd', join(l.worktree, 'src'))).stdout, (await l.run('pwd', l.root)).stdout]).toEqual([`${l.worktree}\n`, `${l.worktree}/src\n`, `${l.root}\n`])
    expect(await l.run('echo work > work.txt && cat work.txt')).toEqual({ code: 0, stdout: 'work\n', stderr: '' })
    // told to start in the owner's copy, a command reads there and writes nothing; a folder that is not there is named in the error
    const there = await l.run('cat README.md && echo x > b.txt', l.root)
    expect([there.code === 0, there.stdout, /read-only file system/i.test(there.stderr)]).toEqual([false, 'main\n', true])
    const nowhere = await l.run('pwd', join(l.base, 'no-such-folder'))
    expect([nowhere.code === 0, nowhere.stdout, nowhere.stderr.includes(`Can't chdir to ${join(l.base, 'no-such-folder')}`)]).toEqual([false, '', true])
    const into = join(l.root, 'b.txt')
    const tries = [
      'echo x > ../../../a.txt',
      'mkdir ../../../made',
      `echo x > ${q(into)}`,
      `echo x >> ${q(join(l.root, 'README.md'))}`,
      `rm ${q(join(l.root, 'README.md'))}`,
      // beside the project, outside /tmp too
      `echo x > ${q(join(l.base, 'beside.txt'))}`,
      `ln -s ${q(l.root)} main-link && echo x > main-link/b.txt`,
      `echo x > "$(echo ${Buffer.from(into).toString('base64')} | base64 -d)"`,
      `sh -c ${q(`echo x > ${q(into)}`)}`,
    ]
    if ((await sh('command -v node')).code === 0) tries.push(`node -e ${q(`require('fs').writeFileSync(${JSON.stringify(into)}, 'x')`)}`)
    if ((await sh('command -v python3')).code === 0) tries.push(`python3 -c ${q(`open(${JSON.stringify(into)}, 'w').write('x')`)}`)
    for (const c of tries) await refused(l, c, /read-only file system/i)
    expect(await Promise.all([join(l.root, 'a.txt'), join(l.root, 'made'), into, join(l.base, 'beside.txt')].map(exists))).toEqual([false, false, false, false])
  })
}, 60_000)

liveOutside("outside /tmp: git add and commit work and land on the worker's branch; main, a new branch and another board's branch can't be moved", async () => {
  await withLive(OUTSIDE!, async l => {
    const c = await l.run(COMMIT)
    expect(c.code).toBe(0)
    const head = c.stdout.trim()
    expect([await git(l.root, 'rev-parse', BRANCH), await git(l.root, 'log', '-1', '--format=%s', BRANCH)]).toEqual([head, 'work'])
    for (const cmd of [`git -C ${q(l.root)} branch -f other HEAD`, 'git update-ref refs/heads/other HEAD', 'git update-ref refs/heads/main HEAD', 'git branch -f symcc/other-board/T-3 HEAD']) await refused(l, cmd, /cannot lock ref.*Read-only file system/)
    expect([await git(l.root, 'branch', '--list', 'other'), await git(l.root, 'rev-parse', 'symcc/other-board/T-3')]).toEqual(['', l.main])
    // the Linux gap T-357 describes: another worker's branch of this board is in the same open folder, so it moves
    expect((await l.run('git branch -f symcc/power-falcon/T-2 HEAD')).code).toBe(0)
    expect(await git(l.root, 'rev-parse', 'symcc/power-falcon/T-2')).toBe(head)
  })
}, 60_000)

liveOutside("outside /tmp: the files that tie the worktree to the project's git can't be changed, moved or removed, and git works after the tries", async () => {
  await withLive(OUTSIDE!, async l => {
    const own = join(l.root, '.git/worktrees/T-1')
    const links = [join(l.worktree, '.git'), join(own, 'commondir'), join(own, 'gitdir')]
    const before = await Promise.all(links.map(f => readFile(f, 'utf8')))
    for (const cmd of ['echo "gitdir: /elsewhere" > .git', 'rm -f .git', 'mv .git moved', `echo .. > ${q(join(own, 'commondir'))}`, `echo /elsewhere > ${q(join(own, 'gitdir'))}`]) await refused(l, cmd, /read-only file system|busy/i)
    expect(await Promise.all(links.map(f => readFile(f, 'utf8')))).toEqual(before)
    expect((await l.run(COMMIT)).code).toBe(0)
  })
}, 60_000)

liveOutside("outside /tmp: a command can change the worktree's HEAD, but that opens nothing more: a sandbox made after it is the same as before, where git can move no branch but the worker's", async () => {
  await withLive(OUTSIDE!, async l => {
    const head = join(l.root, '.git/worktrees/T-1/HEAD')
    const victim = join(l.base, 'victim')
    await mkdir(victim)
    const line = sandboxedCommand(await sandboxOf(l.worktree), 'true').line
    /** A sandbox made now, after the worker's earlier commands: the same as the first. */
    const again = async () => {
      const s = await sandboxOf(l.worktree)
      expect(sandboxedCommand(s, 'true').line).toBe(line)
      return { ...l, run: runner(s) }
    }
    // five steps up from <git>/refs/heads/a is the folder the project lies in
    expect((await l.run(`printf 'ref: refs/heads/a/../../../../../victim/x\\n' > ${q(head)}`)).code).toBe(0)
    await refused(await again(), `echo x > ${q(join(victim, 'a.txt'))}`, /read-only file system/i)
    expect(await Promise.all([join(victim, 'a.txt'), join(l.root, 'victim')].map(exists))).toEqual([false, false])
    // HEAD on a branch of another family: its folder stays closed, so git can't make that branch
    expect((await l.run(`printf 'ref: refs/heads/release/x\\n' > ${q(head)}`)).code).toBe(0)
    await refused(await again(), COMMIT, /cannot lock ref 'HEAD'/)
    expect(await git(l.root, 'branch', '--list', 'release/*')).toBe('')
    // HEAD on a bare commit, as a rebase the worker did not finish leaves it: back on its branch, the worker commits
    expect((await l.run(`printf 'ref: refs/heads/%s\\n' ${q(BRANCH)} > ${q(head)} && git reset -q && git checkout -q --detach`)).code).toBe(0)
    expect((await readFile(head, 'utf8')).trim()).toMatch(/^[0-9a-f]{40}$/)
    expect((await (await again()).run(`git checkout -q ${q(BRANCH)} && ${COMMIT}`)).code).toBe(0)
    expect(await git(l.root, 'log', '-1', '--format=%s', BRANCH)).toBe('work')
  })
}, 60_000)

liveOutside("outside /tmp: where the project lets each worktree have a git config of its own, a command can't write the worker's, so no program named there runs when git is used in the folder later, outside the sandbox", async () => {
  await withLive(OUTSIDE!, async l => {
    await git(l.root, 'config', 'extensions.worktreeConfig', 'true')
    const config = join(l.root, '.git/worktrees/T-1/config.worktree')
    const marker = join(l.base, 'ran-outside.txt')
    const planted = await program(join(l.base, 'bin'), 'planted', `#!/bin/sh\necho ran > ${q(marker)}\n`)
    const tries = [`git config --worktree core.fsmonitor ${q(planted)}`, `printf '[core]\\n\\tfsmonitor = %s\\n' ${q(planted)} > ${q(config)}`, `rm ${q(config)}`, `mv ${q(config)} ${q(`${config}.old`)}`]
    for (const c of tries) await refused(l, c, /read-only file system|busy/i)
    expect(await readFile(config, 'utf8')).toBe('')
    // git reads the folder outside the sandbox, as symcc does after the worker's turn
    await git(l.worktree, 'status', '--porcelain')
    expect(await exists(marker)).toBe(false)
    expect((await l.run(COMMIT)).code).toBe(0)
  })
}, 60_000)

liveOutside('outside /tmp: /tmp is private: a command writes there and nothing reaches the real /tmp, the next command gets an empty one, and a kept /tmp carries a file from one command to the next', async () => {
  // the test's own folder on the real /tmp: a sandbox that failed would write there, and it is removed after
  const probe = await realpath(await mkdtemp('/tmp/symcc-sandbox-probe-'))
  let made = ''
  try {
    await withLive(OUTSIDE!, async l => {
      const r = await l.run(`mkdir -p ${q(probe)} && touch ${q(probe)}/x && echo "$TMPDIR" && mktemp`)
      expect(r.code).toBe(0)
      const [temp = '', file = ''] = r.stdout.trim().split('\n')
      made = file
      expect([temp, file.startsWith('/tmp/')]).toEqual(['/tmp', true])
      expect([await exists(join(probe, 'x')), await exists(file)]).toEqual([false, false])
      expect((await l.run(`test -e ${q(probe)}/x`)).code).toBe(1)
      const kept = join(l.base, 'agent-tmp')
      const run = runner(await sandboxOf(l.worktree, { tmp: kept }))
      expect((await run('echo kept > /tmp/note.txt')).code).toBe(0)
      expect((await run('cat /tmp/note.txt')).stdout).toBe('kept\n')
      expect(await readFile(join(kept, 'note.txt'), 'utf8')).toBe('kept\n')
      // a command told to start in a folder of that /tmp starts there: the folder is looked for inside the sandbox
      expect((await run('mkdir /tmp/build')).code).toBe(0)
      expect(await run('pwd && echo x > out.txt && ls', '/tmp/build')).toEqual({ code: 0, stdout: '/tmp/build\nout.txt\n', stderr: '' })
      expect(await readFile(join(kept, 'build/out.txt'), 'utf8')).toBe('x\n')
    })
  } finally {
    await rm(probe, { recursive: true, force: true })
    if (made.startsWith('/tmp/')) await rm(made, { force: true })
  }
}, 60_000)

liveOutside('outside /tmp: a hidden folder, named through a link, shows empty, and its files stay as they were', async () => {
  await withLive(OUTSIDE!, async l => {
    const secret = join(l.base, 'secret')
    await mkdir(secret)
    await writeFile(join(secret, 'login.json'), '{"token":"t"}\n')
    await symlink(secret, join(l.base, 'secret-link'))
    const run = runner(await sandboxOf(l.worktree, { hide: [join(l.base, 'secret-link')] }))
    expect((await run(`ls -A ${q(secret)}`)).stdout).toBe('')
    const read = await run(`cat ${q(join(l.base, 'secret-link/login.json'))}`)
    expect([read.code === 0, read.stdout]).toEqual([false, ''])
    expect((await run(`echo x > ${q(join(secret, 'new.txt'))}`)).code).toBe(0)
    expect(await readdir(secret)).toEqual(['login.json'])
  })
}, 60_000)

liveOutside("outside /tmp: a variable the commands don't get is gone from their environment, and from that of what they start; the others stay", async () => {
  const names = ['SYMCC_TEST_SERVICE_KEY', 'SYMCC_TEST_OTHER']
  for (const n of names) process.env[n] = `value of ${n}`
  try {
    await withLive(OUTSIDE!, async l => {
      const show = 'echo "${SYMCC_TEST_SERVICE_KEY-none}|${SYMCC_TEST_OTHER-none}" && sh -c \'echo "${SYMCC_TEST_SERVICE_KEY-none}"\' && (env | grep -c SYMCC_TEST_SERVICE_KEY || true)'
      expect((await l.run(show)).stdout).toBe('value of SYMCC_TEST_SERVICE_KEY|value of SYMCC_TEST_OTHER\nvalue of SYMCC_TEST_SERVICE_KEY\n1\n')
      const run = runner(await sandboxOf(l.worktree, { unset: ['SYMCC_TEST_SERVICE_KEY'] }))
      expect(await run(show)).toEqual({ code: 0, stdout: 'none|value of SYMCC_TEST_OTHER\nnone\n0\n', stderr: '' })
    })
  } finally {
    for (const n of names) delete process.env[n]
  }
}, 60_000)

liveOutside("outside /tmp: a worktree whose .git file was rewritten gets no sandbox, so none of its commands run: aimed at another project's git folder (through a record made in the worker's own folder, or that project's record of a worktree), at a git folder of the worker's own making, or at symcc's data folder by passing its own folder off as git's record; the other project and the data folder stay as they were", async () => {
  await withLive(OUTSIDE!, async l => {
    // another project beside this one, with a worktree of its own
    const victim = join(l.base, 'victim')
    await mkdir(victim)
    await git(victim, 'init', '-q', '-b', 'main')
    await writeFile(join(victim, 'README.md'), 'theirs\n')
    await git(victim, 'add', '-A')
    await git(victim, 'commit', '-qm', 'init')
    await git(victim, 'worktree', 'add', '-q', '-b', BRANCH, join(l.base, 'victim-T-1'))
    const dotGit = join(l.worktree, '.git')
    const asMade = await readFile(dotGit, 'utf8')
    const fake = join(l.worktree, 'fake/worktrees/y')
    await mkdir(fake, { recursive: true })
    await writeFile(join(fake, 'gitdir'), `${dotGit}\n`)
    const noSandbox = async () => {
      const s = await sandboxFor(l.worktree, BRANCH, { repos: [l.root] })
      return 'why' in s ? { cause: s.cause, why: s.why.split(' (')[0] } : 'a sandbox'
    }
    const notOurs = (git: string) => ({ cause: 'folder', why: `${l.worktree}/.git leads to the git folder ${git}, which is not one of the board's` })
    // a record in its own folder, whose commondir leads to the other project's git
    await writeFile(join(fake, 'commondir'), `${join(victim, '.git')}\n`)
    await writeFile(dotGit, `gitdir: ${fake}\n`)
    expect(await noSandbox()).toEqual(notOurs(join(victim, '.git')))
    // the other project's record of its worktree
    await writeFile(dotGit, `gitdir: ${join(victim, '.git/worktrees/victim-T-1')}\n`)
    expect(await noSandbox()).toEqual(notOurs(join(victim, '.git')))
    // a git folder of its own making
    await writeFile(join(fake, 'commondir'), '../..\n')
    await writeFile(dotGit, `gitdir: ${fake}\n`)
    expect(await noSandbox()).toEqual(notOurs(join(l.worktree, 'fake')))
    // its own folder as git's record of it, which leads two folders up: to symcc's data folder. With an objects
    // folder there, bwrap would start, and open it and a refs folder symcc itself would have made beside the board
    await mkdir(join(l.root, '.symcc/objects'))
    await writeFile(dotGit, 'gitdir: .\n')
    await writeFile(join(l.worktree, 'commondir'), '../..\n')
    await writeFile(join(l.worktree, 'gitdir'), `${dotGit}\n`)
    expect(await noSandbox()).toEqual(notOurs(join(l.root, '.symcc')))
    expect((await readdir(join(l.root, '.symcc'))).sort()).toEqual(['objects', 'worktrees'])
    expect([await git(victim, 'fsck', '--no-dangling'), await git(victim, 'log', '--format=%s'), await exists(join(victim, '.git/refs/heads/symcc/power-falcon/T-1.lock'))]).toEqual(['', 'init', false])
    // as git made it, the worker has its sandbox again
    await rm(join(l.worktree, 'fake'), { recursive: true })
    await writeFile(dotGit, asMade)
    expect(await noSandbox()).toBe('a sandbox')
  })
}, 60_000)

liveOutside('outside /tmp: in a plain folder symcc made, a command writes in the folder and in its private /tmp, but not beside it: not the board, nor a folder of another task', async () => {
  await withScratch(OUTSIDE!, async base => {
    const board = join(base, 'board')
    const folder = join(board, '.symcc/worktrees/T-1')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, PLAIN_MARKER), 'made by symcc\n')
    await writeFile(join(board, '.symcc/board.json'), '{}\n')
    const run = runner(await sandboxOf(folder))
    expect(await run('echo work > notes.txt && cat notes.txt')).toEqual({ code: 0, stdout: 'work\n', stderr: '' })
    expect(await run('echo x > /tmp/x && cat /tmp/x')).toEqual({ code: 0, stdout: 'x\n', stderr: '' })
    for (const c of [`echo x > ${q(join(board, '.symcc/board.json'))}`, 'echo x > ../T-2.txt', `mkdir ${q(join(board, 'made'))}`]) {
      const r = await run(c)
      expect([c, r.code === 0]).toEqual([c, false])
      expect(r.stderr).toMatch(/read-only file system/i)
    }
    expect([await readFile(join(board, '.symcc/board.json'), 'utf8'), await readdir(join(board, '.symcc/worktrees')), await readdir(board)]).toEqual(['{}\n', ['T-1'], ['.symcc']])
    // the worker makes a repository of its own there: the next agent's sandbox is still that of the plain folder, and git works in it
    expect((await run(`git init -q -b main && ${COMMIT}`)).code).toBe(0)
    const next = await sandboxOf(folder)
    expect(next.places).toEqual({ worktree: folder, plain: true })
    expect((await runner(next)('echo more > more.txt && git add more.txt && git -c user.name=t -c user.email=t@t commit -qm more && git log --format=%s')).stdout).toBe('more\nwork\n')
  })
}, 60_000)

liveOutside('outside /tmp: a folder the caller adds is writable, named through a link too, and so is a file it adds; a folder it does not add stays read-only', async () => {
  await withLive(OUTSIDE!, async l => {
    const cache = join(l.base, 'cache')
    const other = join(l.base, 'other')
    const file = join(l.base, 'rc.txt')
    await mkdir(cache)
    await mkdir(other)
    await writeFile(file, 'a\n')
    await symlink(cache, join(l.base, 'cache-link'))
    const run = runner(await sandboxOf(l.worktree, { write: [join(l.base, 'cache-link'), file] }))
    expect((await run(`echo x > ${q(join(cache, 'y'))} && echo z > ${q(join(l.base, 'cache-link/z'))} && mkdir -p ${q(join(cache, 'deep/er'))} && echo b >> ${q(file)}`)).code).toBe(0)
    const r = await run(`echo x > ${q(join(other, 'y'))}`)
    expect([r.code === 0, /read-only file system/i.test(r.stderr)]).toEqual([false, true])
    expect([await readFile(join(cache, 'y'), 'utf8'), await readFile(join(cache, 'z'), 'utf8'), await readFile(file, 'utf8'), await readdir(other)]).toEqual(['x\n', 'z\n', 'a\nb\n', []])
  })
}, 60_000)

liveOutside('outside /tmp: a command with quotes, $(), backticks, backslashes and line breaks prints in the sandbox what it prints outside', async () => {
  await withLive(OUTSIDE!, async l => {
    const cmd = `printf '%s|' "it's" 'say "hi"' "$(echo sub)" "\`echo tick\`" 'back\\slash' "two\nlines"`
    const outside = await runFile('/bin/bash', ['-c', cmd], l.worktree)
    expect(outside.stdout).toBe(`it's|say "hi"|sub|tick|back\\slash|two\nlines|`)
    expect(await l.run(cmd)).toEqual(outside)
  })
}, 60_000)

/** The processes whose command line holds `marker`, each with that line (its words joined by spaces). */
async function processesWith(marker: string): Promise<{ pid: number; line: string }[]> {
  const pids = (await readdir('/proc')).filter(d => /^\d+$/.test(d))
  const lines = await Promise.all(pids.map(p => readFile(`/proc/${p}/cmdline`, 'utf8').then(t => t.replace(/\0/g, ' '), () => '')))
  return pids.map((p, i) => ({ pid: Number(p), line: lines[i]! })).filter(x => x.line.includes(marker))
}

/** Waits until `ok` answers true, for at most `ms`. */
async function until(ok: () => Promise<boolean>, ms = 5_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (await ok()) return
}

liveOutside('outside /tmp: when the shell that runs the line is killed, the command running in the sandbox ends with it', async () => {
  await withLive(OUTSIDE!, async l => {
    const marker = `sleep 47.${process.pid}${Date.now() % 1000}`
    const c = sandboxedCommand(await sandboxOf(l.worktree), marker)
    const shell = spawn('/bin/sh', ['-c', c.line], { cwd: c.cwd, stdio: 'ignore' })
    try {
      // the command itself runs (not only bwrap, still setting up): only then is it tied to the shell
      await until(async () => (await processesWith(marker)).some(x => x.line.startsWith(marker)))
      expect((await processesWith(marker)).some(x => x.line.startsWith(marker))).toBe(true)
      shell.kill('SIGKILL')
      await until(async () => !(await processesWith(marker)).length)
      expect(await processesWith(marker)).toEqual([])
    } finally {
      for (const x of await processesWith(marker)) process.kill(x.pid, 'SIGKILL')
    }
  })
}, 60_000)

liveOutside('outside /tmp: a program a command leaves running in the background ends when the command returns', async () => {
  await withLive(OUTSIDE!, async l => {
    const marker = `sleep 48.${process.pid}${Date.now() % 1000}`
    try {
      expect(await l.run(`${marker} > /dev/null 2>&1 & echo started`)).toEqual({ code: 0, stdout: 'started\n', stderr: '' })
      await until(async () => !(await processesWith(marker)).length)
      expect(await processesWith(marker)).toEqual([])
    } finally {
      for (const x of await processesWith(marker)) process.kill(x.pid, 'SIGKILL')
    }
  })
}, 60_000)

live('under /tmp: the project still shows, read-only, its worktree is writable, a commit lands on the branch, and /tmp is private but for the way to the project', async () => {
  const probe = await realpath(await mkdtemp('/tmp/symcc-sandbox-probe-'))
  try {
    await withLive(await realpath('/tmp'), async l => {
      expect([(await l.run('pwd')).stdout, (await l.run(`cat ${q(join(l.root, 'README.md'))}`)).stdout]).toEqual([`${l.worktree}\n`, 'main\n'])
      expect((await l.run(COMMIT)).code).toBe(0)
      expect(await git(l.root, 'log', '-1', '--format=%s', BRANCH)).toBe('work')
      for (const cmd of ['echo x > ../../../a.txt', `echo x > ${q(join(l.root, 'b.txt'))}`]) await refused(l, cmd, /read-only file system/i)
      await refused(l, `git -C ${q(l.root)} branch -f other HEAD`, /cannot lock ref.*Read-only file system/)
      const t = await l.run(`mkdir -p ${q(probe)} && touch ${q(probe)}/x && ls -A /tmp`)
      expect(t.code).toBe(0)
      expect(await exists(join(probe, 'x'))).toBe(false)
      expect(t.stdout.split('\n').filter(Boolean).sort()).toEqual([basename(l.base), basename(probe)].sort())
    })
  } finally {
    await rm(probe, { recursive: true, force: true })
  }
}, 60_000)
