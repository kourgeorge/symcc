// T-1247: fewer process starts per board change: the lock is linked and its temp file dropped by one `sh -c`,
// and the branch is read from .git/HEAD (git only when that file does not say).
import { expect } from 'claude-code/testing'
import { S } from '../hooks/app/state'
import { takeLock, dropLock, change, safeWrite } from '../hooks/app/store'
import { addTask, emptyBoard, lockText } from '../hooks/board'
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

// T-1446: the board's rename and the lock release are one process
function changeWorld(mvFails = false) {
  const files = new Map<string, string>()
  const calls: string[][] = []
  const lock = `${ROOT}/${S.N.lockFile}`
  const board = `${ROOT}/${S.N.boardFile}`
  files.set(board, JSON.stringify(emptyBoard()))
  const { host } = fakeHost({ fs: memoryFs(files), session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT } })
  host.run = async argv => {
    calls.push([...argv])
    if (argv[0] === 'sh' && argv[2]!.startsWith('mv -f')) {
      if (mvFails) return done({ exitCode: 1, stderr: 'disk full' })
      files.set(argv[5]!, files.get(argv[4]!)!)
      files.delete(argv[4]!)
      files.delete(argv[6]!)
      return done()
    }
    if (argv[0] === 'sh') {
      files.set(argv[5]!, files.get(argv[4]!)!)
      files.delete(argv[4]!)
      return done()
    }
    if (argv[0] === 'mv') {
      files.set(argv[3]!, files.get(argv[2]!)!)
      files.delete(argv[2]!)
    }
    if (argv[0] === 'rm') for (const a of argv.slice(2)) files.delete(a)
    return done()
  }
  return { host, files, calls, lock, board }
}

test('T-1446: one change runs two processes (take the lock; rename and release)', async () => {
  S.root = ROOT
  const { host, files, calls, lock, board } = changeWorld()
  calls.length = 0
  await change(host, b => b)
  expect(calls.filter(c => c.some(a => a.includes('/.symcc/'))).length).toBe(2)
  expect(files.has(lock)).toBe(false)
  expect(files.has(board)).toBe(true)
})

test('T-1446: a failed rename leaves the board, reports the error and the normal release drops the lock', async () => {
  S.root = ROOT
  const { host, files, calls, lock, board } = changeWorld(true)
  const before = files.get(board)
  await expect(change(host, b => addTask(b, { title: 'x', origin: { why: 'w' } }, new Date().toISOString())[0])).rejects.toThrow(/couldn't save the board: disk full/)
  expect(files.get(board)).toBe(before)
  expect(files.has(lock)).toBe(false)
  expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
  expect(calls.some(c => c[0] === 'rm' && c.includes(lock))).toBe(true)
})

test('T-1446: a lock another holder took meanwhile is left alone', async () => {
  S.root = ROOT
  const { host, files, calls, lock } = changeWorld()
  await change(host, b => {
    files.set(lock, 'someone else')
    return addTask(b, { title: 'x', origin: { why: 'w' } }, new Date().toISOString())[0]
  })
  expect(files.get(lock)).toBe('someone else')
  expect(calls.some(c => c[0] === 'rm' && c.includes(lock))).toBe(false)
  expect(calls.some(c => c[0] === 'sh' && c[2]!.startsWith('mv -f'))).toBe(false)
})

test('T-1457: a link that fails with no lock present says why, not "busy"', async () => {
  S.root = ROOT
  const { host } = lockWorld(1000)
  const run = host.run
  host.run = async argv => (argv[0] === 'sh' ? done({ exitCode: 1, stderr: "ln: failed to create hard link 'x': Invalid argument" }) : run(argv))
  const t0 = Date.now()
  const msg = await takeLock(host).catch((e: Error) => e.message)
  expect(msg).toContain("ln: failed to create hard link 'x': Invalid argument")
  expect(msg.includes('busy')).toBe(false)
  expect(Date.now() - t0 < 1000).toBe(true)
})

test('T-1457: a lock that exists and is held still says busy', async () => {
  S.root = ROOT
  const { host, files } = lockWorld(1000)
  const lock = `${ROOT}/${S.N.lockFile}`
  files.set(lock, lockText('other:2', Date.now(), undefined))
  host.clock.sleep = async () => {
    throw new Error('waited')
  }
  // a real lock is waited for (never reported as a failed link)
  expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
})

test('T-1457: a failed mv in safeWrite reports its stderr', async () => {
  S.root = ROOT
  const { host } = lockWorld(0)
  const run = host.run
  host.run = async argv => (argv[0] === 'mv' ? done({ exitCode: 1, stderr: 'mv: cannot move: Permission denied' }) : run(argv))
  const msg = await safeWrite(host, `${ROOT}/.symcc/x.json`, '{}', 'x').catch((e: Error) => e.message)
  expect(msg).toContain('Permission denied')
})
