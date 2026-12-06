// Real board work on Windows through the Node host (T-1455): init, add, settings, board. Run with bun:
//   bun scripts/windows-board-check.ts
// Not Windows: prints "not Windows: skipped" and exits 0. No workers start and no tick runs.
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const proc = (globalThis as unknown as { process: { platform: string; env: Record<string, string | undefined>; exit(code: number): never; stderr: { write(s: string): unknown } } }).process

if (proc.platform !== 'win32') {
  console.log('not Windows: skipped')
  proc.exit(0)
}

const { openSession, leadTool, slashCommand, closeSession, settle } = await import('../hosts/node/session')
const { claudeRunner } = await import('../hooks/process/claude-runner')
const { nodeProcessSystem } = await import('../hosts/node/system')

// T-1457: probes that only print (never fail): what Git's sh receives and whether `ln` works, through the same wrapped run
{
  const { withWindowsTools } = await import('../hooks/host')
  const plain = (argv: readonly string[]) =>
    new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
      const [cmd = '', ...args] = argv
      execFile(cmd, args, { timeout: 60_000, encoding: 'utf8' }, (err, stdout, stderr) => {
        const code = (err as { code?: unknown } | null)?.code
        if (err && typeof code !== 'number') return reject(err)
        resolve({ exitCode: err ? (code as number) : 0, stdout, stderr })
      })
    })
  const probeRun = withWindowsTools(plain, 'win32')
  const pdir = mkdtempSync(join(tmpdir(), 'symcc-winprobe-'))
  const file = join(pdir, 'f.txt')
  writeFileSync(file, 'x')
  mkdirSync(join(pdir, '.symcc'))
  const lockTmp = `${pdir}/.symcc/board.lock.probe.tmp`
  writeFileSync(lockTmp, 'lock text')
  const slashes = (p: string) => p.split('\\').join('/')
  const probes: [string, string[]][] = [
    ['a: what sh receives', ['sh', '-c', 'echo "[$1]" "[$2]"', 'sh', `${pdir}\\a b.txt`, `${pdir}/c`]],
    ['b: ln with positional args', ['sh', '-c', 'ln "$1" "$2"', 'sh', file, join(pdir, 'b-link.txt')]],
    ['c: ln with literal names', ['sh', '-c', `ln ${slashes(file)} ${slashes(join(pdir, 'c-link.txt'))}`]],
    ['d: the takeLock command', ['sh', '-c', 'ln "$1" "$2" && rm -f "$1"', 'sh', lockTmp, `${pdir}/.symcc/board.lock`]],
  ]
  for (const [name, argv] of probes) {
    try {
      const r = await probeRun(argv)
      console.log(`probe ${name}: exit ${r.exitCode}\n  stdout: ${r.stdout.trim()}\n  stderr: ${r.stderr.trim()}`)
    } catch (err) {
      console.log(`probe ${name}: could not run: ${(err as Error).message}`)
    }
  }
  rmSync(pdir, { recursive: true, force: true })
}

const root = mkdtempSync(join(tmpdir(), 'symcc-winboard-'))
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' })
git('init', '-b', 'main')
git('commit', '--allow-empty', '-m', 'first')

const dir = join(root, '.symcc')
const stderr: string[] = []
const answers: string[] = []
const problems: string[] = []
const files = () => (existsSync(dir) ? readdirSync(dir).join(', ') : '(no .symcc folder)')

const s = await openSession({ root, runner: claudeRunner(nodeProcessSystem, {}), say: l => void stderr.push(l) })
const step = async (name: string, f: () => Promise<string>) => {
  try {
    const r = await f()
    await settle(s, false)
    console.log(`ok   ${name}: ${r.split('\n')[0]}`)
    answers.push(`${name}: ${r}`)
    if (/^(refused|error|.* is not one of)/i.test(r) || /\b(failed|could not)\b/i.test(r.split('\n')[0] ?? '')) problems.push(`${name}: the answer looks like an error:\n${r}`)
    return r
  } catch (err) {
    problems.push(`${name} threw: ${(err as Error).message}`)
    return ''
  }
}

await step('/symcc-init', () => slashCommand(s, 'symcc-init', ''))
await step('add', () => leadTool(s, 'add', { title: 'Windows check task', details: 'Windows check task', files: [], why: 'windows board check', origin_by: 'owner', request: 'Windows check task' }))
await step('settings', () => leadTool(s, 'settings', { max_parallel: 2 }))
const board = await step('board', () => leadTool(s, 'board', {}))
if (!board.includes('Windows check task')) problems.push(`board does not show the task:\n${board}`)
await closeSession(s).catch(err => void problems.push(`closeSession threw: ${(err as Error).message}`))

try {
  const text = readFileSync(join(dir, 'board.json'), 'utf8')
  if (!text.includes('Windows check task')) problems.push('board.json has no task "Windows check task"')
  if (!/"max_parallel"\s*:\s*2/.test(text)) problems.push('board.json has no max_parallel 2')
} catch (err) {
  problems.push(`board.json can't be read: ${(err as Error).message}`)
}
if (existsSync(join(dir, 'board.lock'))) problems.push('board.lock is still there')
const tmps = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.tmp')) : []
if (tmps.length > 0) problems.push(`left over .tmp files: ${tmps.join(', ')}`)

// T-1461: one test-set command, started the way the merge starts it (/bin/sh -c in the board's folder)
try {
  const { withWindowsTools } = await import('../hooks/host')
  const plain = (argv: readonly string[], init?: { cwd?: string; env?: Record<string, string> }) =>
    new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
      const [cmd = '', ...args] = argv
      execFile(cmd, args, { cwd: init?.cwd, env: { ...proc.env, ...init?.env }, timeout: 60_000, encoding: 'utf8' }, (err, stdout, stderr) => {
        const code = (err as { code?: unknown } | null)?.code
        if (err && typeof code !== 'number') return reject(err)
        resolve({ exitCode: err ? (code as number) : 0, stdout, stderr })
      })
    })
  const r = await withWindowsTools(plain, 'win32')(['/bin/sh', '-c', 'echo test-ok'], { cwd: root })
  if (r.exitCode !== 0 || !r.stdout.includes('test-ok')) problems.push(`test command: exit ${r.exitCode}, stdout "${r.stdout.trim()}", stderr "${r.stderr.trim()}"`)
  else console.log('ok   test command: test-ok')
} catch (err) {
  problems.push(`test command threw: ${(err as Error).message}`)
}

if (problems.length > 0) {
  console.error(`FAIL:\n${problems.join('\n---\n')}\n\nanswers:\n${answers.join('\n---\n')}\n\nstderr:\n${stderr.join('\n')}\n\nfiles in .symcc/: ${files()}`)
  proc.exit(1)
}
rmSync(root, { recursive: true, force: true })
console.log('windows-board-check: all good')
