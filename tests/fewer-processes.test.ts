// T-1247: fewer process starts per board change: the lock is linked and its temp file dropped by one `sh -c`,
// and the branch is read from .git/HEAD (git only when that file does not say).
import { expect } from 'claude-code/testing'
import { S } from '../hooks/app/state'
import { takeLock, dropLock } from '../hooks/app/store'
import { currentBranch, homeBranch } from '../hooks/app/git'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'

function lockWorld(failures: number) {
  let left = failures
  const files = new Map<string, string>()
  const calls: string[][] = []
  const { host } = fakeHost({ fs: memoryFs(files), session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT } })
  host.run = async argv => {
    calls.push([...argv])
    if (argv[0] === 'sh') {
      const [tmp, lock] = [argv[4]!, argv[5]!]
      if (left-- > 0) return done({ exitCode: 1, stderr: 'File exists' })
      files.set(lock, files.get(tmp)!)
      files.delete(tmp)
      return done()
    }
    if (argv[0] === 'rm') for (const a of argv.slice(1)) files.delete(a)
    return done()
  }
  return { host, files, calls }
}

test('T-1247: taking the lock runs one process and leaves no temp file', async () => {
  S.root = ROOT
  const { host, files, calls } = lockWorld(0)
  const mine = await takeLock(host)
  expect(calls.length).toBe(1)
  expect(calls[0]![0]).toBe('sh')
  expect([...files.keys()]).toEqual([`${ROOT}/${S.N.lockFile}`])
  await dropLock(host, mine)
})

test('T-1247: a failed ln leaves the temp file for the retry', async () => {
  S.root = ROOT
  const { host, files, calls } = lockWorld(1)
  const tmpSeen: boolean[] = []
  const run = host.run
  host.run = async argv => {
    if (argv[0] === 'sh') tmpSeen.push(files.has(argv[4]!))
    return run(argv)
  }
  await takeLock(host)
  // both tries found the temp file; the first failed, so nothing removed it; the second one took the lock and its sh removed it
  expect(tmpSeen).toEqual([true, true])
  expect(calls.filter(c => c[0] === 'sh').length).toBe(2)
  expect(calls.filter(c => c[0] === 'rm').length).toBe(0)
  expect([...files.keys()]).toEqual([`${ROOT}/${S.N.lockFile}`])
})

function branchWorld(files: Record<string, string>) {
  const gitCalls: string[][] = []
  const { host } = fakeHost({
    fs: { ...memoryFs(new Map(Object.entries(files))) },
    run: async argv => {
      gitCalls.push([...argv])
      return done({ stdout: 'from-git\n' })
    },
  })
  return { host, gitCalls }
}

test('T-1247: the branch comes from .git/HEAD with no git call', async () => {
  S.root = ROOT
  const { host, gitCalls } = branchWorld({ [`${ROOT}/.git/HEAD`]: 'ref: refs/heads/feature/x\n' })
  expect(await currentBranch(host, ROOT)).toBe('feature/x')
  expect(await homeBranch(host, ROOT)).toBe('feature/x')
  expect(gitCalls.length).toBe(0)
})

test('T-1247: a detached HEAD, a missing file and a .git file ask git', async () => {
  S.root = ROOT
  const cases: Record<string, string>[] = [{ [`${ROOT}/.git/HEAD`]: 'a'.repeat(40) + '\n' }, {}, { [`${ROOT}/.git`]: 'gitdir: /elsewhere\n' }]
  for (const files of cases) {
    const { host, gitCalls } = branchWorld(files)
    expect(await currentBranch(host, ROOT)).toBe('from-git')
    expect(gitCalls.length).toBe(1)
    expect(gitCalls[0]!.includes('symbolic-ref')).toBe(true)
  }
})
