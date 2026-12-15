// Checks symcc's Windows tool lookup on real Windows (T-1450): withWindowsTools must find Git for Windows' Unix tools
// (mkdir, mv, sh, rm) through `git --exec-path`. Run with bun: bun scripts/windows-check.ts [--any-toolchain]
// Not Windows: prints "not Windows: skipped" and exits 0. By default it also demands the ucrt64 toolchain folder
// (Git for Windows 2.56.1 x64), the case T-1449 fixed; --any-toolchain skips that.
import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Host, withWindowsTools } from '../src/engine/host'

const proc = (globalThis as unknown as { process: { platform: string; argv: string[]; exit(code: number): never } }).process

if (proc.platform !== 'win32') {
  console.log('not Windows: skipped')
  proc.exit(0)
}

// A real run: no shell; a program that can't start rejects, like the real hosts.
const safeRun: Host['run'] = (argv, init) =>
  new Promise((resolve, reject) => {
    const [cmd = '', ...args] = argv
    execFile(cmd, args, { cwd: init?.cwd, timeout: init?.timeoutMs ?? 60_000, encoding: 'utf8' }, (err, stdout, stderr) => {
      const code = (err as { code?: unknown } | null)?.code
      if (err && typeof code !== 'number') return reject(err)
      resolve({ exitCode: err ? (code as number) : 0, stdout, stderr })
    })
  })

const run = withWindowsTools(safeRun, 'win32')
const problems: string[] = []

const exec = await safeRun(['git', '--exec-path'], { timeoutMs: 15_000 })
console.log(`git --exec-path: ${exec.stdout.trim()}`)
if (!proc.argv.includes('--any-toolchain') && !/ucrt64/i.test(exec.stdout)) {
  console.error('FAIL: git --exec-path has no "ucrt64", so this is not the Git for Windows case under test (use --any-toolchain to skip this check)')
  proc.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'symcc-win-'))
const steps: string[][] = [
  ['mkdir', '-p', 'a b/c'],
  ['mv', 'a b', 'd'],
  ['sh', '-c', 'test -d d/c && echo ok'],
  ['rm', '-rf', 'd'],
]
for (const argv of steps) {
  try {
    const r = await run(argv, { cwd: dir, timeoutMs: 30_000 })
    const bad = r.exitCode !== 0 || (argv[0] === 'sh' && r.stdout.trim() !== 'ok')
    console.log(`${bad ? 'FAIL' : 'ok  '} ${JSON.stringify(argv)} exit ${r.exitCode}`)
    if (bad) problems.push(`${JSON.stringify(argv)} exit ${r.exitCode}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`)
  } catch (err) {
    problems.push(`${JSON.stringify(argv)} threw: ${(err as Error).message}`)
  }
}
const left = readdirSync(dir)
if (left.length > 0) problems.push(`folder not empty at the end: ${left.join(', ')}`)
rmSync(dir, { recursive: true, force: true })

if (problems.length > 0) {
  console.error(`FAIL:\n${problems.join('\n---\n')}`)
  proc.exit(1)
}
console.log('windows-check: all good')
