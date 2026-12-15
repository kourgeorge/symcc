// T-1282: on Windows, Unix tools (mkdir, rm, mv, sh) start from Git for Windows' usr\bin; git and other systems are unchanged.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { withWindowsTools } from '../engine/host'

const GIT = 'C:\\Program Files\\Git'
const fake = (execPath: string) => {
  const calls: string[][] = []
  const run = async (argv: readonly string[]) => {
    calls.push([...argv])
    if (argv[0] === 'git') return { exitCode: 0, stdout: execPath + '\n', stderr: '' }
    return { exitCode: 0, stdout: '', stderr: '' }
  }
  return { calls, run }
}

test('windows: Unix tools run from Git usr\\bin with the same args', async () => {
  const f = fake(`${GIT}\\mingw64\\libexec\\git-core`)
  const run = withWindowsTools(f.run, 'win32')
  await run(['mkdir', '-p', 'C:\\a b\\c'])
  await run(['rm', '-rf', 'x'])
  await run(['mv', 'a', 'b'])
  await run(['ln', 'a', 'b'])
  await run(['sh', '-c', 'true'])
  await run(['git', 'status'])
  expect(f.calls.filter(c => c[0] !== 'git' || c[1] !== '--exec-path')).toEqual([
    [`${GIT}\\usr\\bin\\mkdir.exe`, '-p', 'C:\\a b\\c'],
    [`${GIT}\\usr\\bin\\rm.exe`, '-rf', 'x'],
    [`${GIT}\\usr\\bin\\mv.exe`, 'a', 'b'],
    [`${GIT}\\usr\\bin\\ln.exe`, 'a', 'b'],
    [`${GIT}\\usr\\bin\\sh.exe`, '-c', 'true'],
    ['git', 'status'],
  ])
  expect(f.calls.filter(c => c[1] === '--exec-path').length).toBe(1)
})

test('windows: ucrt64 exec path with forward slashes resolves to usr\\bin', async () => {
  const f = fake('C:/Program Files/Git/ucrt64/libexec/git-core')
  const run = withWindowsTools(f.run, 'win32')
  await run(['mkdir', 'x'])
  expect(f.calls.filter(c => c[1] !== '--exec-path')).toEqual([[`${GIT}\\usr\\bin\\mkdir.exe`, 'x']])
})

test('windows: exec path without libexec/git-core gives the plain message', async () => {
  const f = fake('C:/Program Files/Git/ucrt64/bin')
  const run = withWindowsTools(f.run, 'win32')
  let msg = ''
  await run(['mkdir', 'x']).catch(e => { msg = e.message })
  expect(msg).toBe("symcc on Windows needs Git for Windows' tools (mkdir, rm, mv, sh); install Git for Windows")
})

test('windows: no Git usr\\bin gives the plain message', async () => {
  const f = fake('')
  const run = withWindowsTools(f.run, 'win32')
  let msg = ''
  await run(['mkdir', 'x']).catch(e => { msg = e.message })
  expect(msg).toBe("symcc on Windows needs Git for Windows' tools (mkdir, rm, mv, sh); install Git for Windows")
})

test('not windows: nothing changes', async () => {
  const f = fake('')
  const run = withWindowsTools(f.run, 'darwin')
  await run(['mkdir', '-p', 'x'])
  expect(f.calls).toEqual([['mkdir', '-p', 'x']])
})

test('windows: POSIX paths to Unix tools map by the last part', async () => {
  const f = fake(`${GIT}\\mingw64\\libexec\\git-core`)
  const run = withWindowsTools(f.run, 'win32')
  await run(['/bin/sh', '-c', 'x'])
  await run(['/usr/bin/rm', '-f', 'y'])
  await run(['/opt/other', 'z'])
  expect(f.calls.filter(c => c[1] !== '--exec-path')).toEqual([
    [`${GIT}\\usr\\bin\\sh.exe`, '-c', 'x'],
    [`${GIT}\\usr\\bin\\rm.exe`, '-f', 'y'],
    ['/opt/other', 'z'],
  ])
})

test('windows: tools get Git usr\\bin first on PATH, keeping the caller env', async () => {
  const envs: (Record<string, string> | undefined)[] = []
  const run = withWindowsTools(async (argv, init) => {
    if (argv[0] === 'git') return { exitCode: 0, stdout: `${GIT}\\mingw64\\libexec\\git-core\n`, stderr: '' }
    envs.push(init?.env)
    return { exitCode: 0, stdout: '', stderr: '' }
  }, 'win32')
  await run(['sh', '-c', 'true'], { env: { PATH: 'C:\\x', A: '1' } })
  expect(envs[0]?.PATH).toBe(`${GIT}\\usr\\bin;C:\\x`)
  expect(envs[0]?.A).toBe('1')
})

test('windows: a failed Git lookup is asked again after a pause', async () => {
  let asked = 0
  let clock = 1_000
  const run = withWindowsTools(async argv => {
    if (argv[0] === 'git') {
      asked++
      if (asked === 1) throw new Error('timed out')
      return { exitCode: 0, stdout: `${GIT}\\mingw64\\libexec\\git-core\n`, stderr: '' }
    }
    return { exitCode: 0, stdout: 'ok', stderr: '' }
  }, 'win32', () => clock)
  let threw = false
  await run(['mkdir', 'x']).catch(() => { threw = true })
  expect(threw).toBe(true)
  clock = 5_000
  await run(['mkdir', 'x']).catch(() => {})
  expect(asked).toBe(1)
  clock = 11_000
  const r = await run(['mkdir', 'x'])
  expect(r.stdout).toBe('ok')
  expect(asked).toBe(2)
})
