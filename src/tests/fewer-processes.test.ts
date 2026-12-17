// T-1247: fewer process starts per board change: the lock is linked and its temp file dropped by one `sh -c`,
// and the branch is read from .git/HEAD (git only when that file does not say).
import { expect } from 'claude-code/testing'
import { S } from '../engine/app/state'
import { takeLock, dropLock, change, safeWrite } from '../engine/app/store'
import { addTask, emptyBoard, lockText, LOCK_STALE_MS } from '../engine/board'
import { currentBranch, homeBranch } from '../engine/app/git'
import { inMergeLine } from '../engine/app/merge-line'
import { saveArchive } from '../engine/app/archive'
import { MERGE_LINE_FILE } from '../engine/board'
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
    if (argv[0] === 'ln') {
      const [tmp, lock] = [argv[1]!, argv[2]!]
      if (left-- > 0) return done({ exitCode: 1, stderr: 'File exists' })
      files.set(lock, files.get(tmp)!)
      return done()
    }
    if (argv[0] === 'rm') for (const a of argv.slice(1)) files.delete(a)
    return done()
  }
  return { host, files, calls }
}

test('T-1463: taking the lock runs ln then rm and leaves no temp file', async () => {
  S.root = ROOT
  const { host, files, calls } = lockWorld(0)
  const mine = await takeLock(host)
  expect(calls.map(c => c[0])).toEqual(['ln', 'rm'])
  expect([...files.keys()]).toEqual([`${ROOT}/${S.N.lockFile}`])
  await dropLock(host, mine)
})

test('T-1247: a failed ln leaves the temp file for the retry', async () => {
  S.root = ROOT
  const { host, files, calls } = lockWorld(1)
  const tmpSeen: boolean[] = []
  const run = host.run
  host.run = async argv => {
    if (argv[0] === 'ln') tmpSeen.push(files.has(argv[1]!))
    return run(argv)
  }
  await takeLock(host)
  // both tries found the temp file; the first failed, so nothing removed it; after the second took the lock, one rm removed it
  expect(tmpSeen).toEqual([true, true])
  expect(calls.filter(c => c[0] === 'ln').length).toBe(2)
  expect(calls.filter(c => c[0] === 'rm').length).toBe(1)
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
    if (argv[0] === 'ln') files.set(argv[2]!, files.get(argv[1]!)!)
    if (argv[0] === 'mv') {
      if (mvFails) return done({ exitCode: 1, stderr: 'disk full' })
      files.set(argv[3]!, files.get(argv[2]!)!)
      files.delete(argv[2]!)
    }
    if (argv[0] === 'rm') for (const a of argv.slice(2)) files.delete(a)
    return done()
  }
  return { host, files, calls, lock, board }
}

test('T-1463: one change runs no sh: ln, rm (temp), mv, rm (lock)', async () => {
  S.root = ROOT
  const { host, files, calls, lock, board } = changeWorld()
  await change(host, b => ({ ...b, name: 'one' })) // the first one also runs a one-time start-up probe
  calls.length = 0
  await change(host, b => ({ ...b, name: 'two' }))
  expect(calls.some(c => c[0] === 'sh')).toBe(false)
  expect(calls.filter(c => c[0] !== 'git').map(c => c[0])).toEqual(['ln', 'rm', 'mv', 'rm'])
  expect(calls[1]![2]!.includes('.tmp')).toBe(true)
  expect(calls[3]![2]).toBe(lock)
  expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
  expect(files.has(lock)).toBe(false)
  expect(files.has(board)).toBe(true)
})

test('T-1563: a change that leaves the board the same writes nothing and returns the value', async () => {
  S.root = ROOT
  const { host, files, board, calls } = changeWorld()
  await change(host, b => addTask(b, { title: 'a', origin: { why: 'w' } }, new Date().toISOString())[0])
  const text = files.get(board)
  calls.length = 0
  const v = await change(host, b => [b, 42] as [typeof b, number])
  expect(v).toBe(42)
  expect(calls.some(c => c[0] === 'mv')).toBe(false)
  expect(files.get(board)).toBe(text)
})

test('T-1563: a change that edits the board in place still writes', async () => {
  S.root = ROOT
  const { host, files, board, calls } = changeWorld()
  await change(host, b => addTask(b, { title: 'a', origin: { why: 'w' } }, new Date().toISOString())[0])
  const text = files.get(board)
  calls.length = 0
  await change(host, b => {
    b.name = 'renamed in place'
    return b
  })
  expect(calls.some(c => c[0] === 'mv')).toBe(true)
  expect(files.get(board) === text).toBe(false)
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
})

test('T-1457: a link that fails with no lock present says why, not "busy"', async () => {
  S.root = ROOT
  const { host } = lockWorld(1000)
  const run = host.run
  host.run = async argv => (argv[0] === 'ln' ? done({ exitCode: 1, stderr: "ln: failed to create hard link 'x': Invalid argument" }) : run(argv))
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

// T-1781: a host with fs.link, rename and remove (node:fs) starts no ln, mv or rm; without them the same steps run as processes
type Mode = 'run' | 'fs'
const MODES: Mode[] = ['run', 'fs']

const fsError = (code: string, message: string) => Object.assign(new Error(`${code}: ${message}`), { code })

/** A board world for `mode`: `lnFails` link tries fail as "exists", `mvFails` makes every rename fail with that code (ENOSPC: disk full). */
function modeWorld(mode: Mode, o: { lnFails?: number; mvFails?: string } = {}) {
  let left = o.lnFails ?? 0
  const files = new Map<string, string>()
  const calls: string[][] = []
  const lock = `${ROOT}/${S.N.lockFile}`
  const board = `${ROOT}/${S.N.boardFile}`
  files.set(board, JSON.stringify(emptyBoard()))
  const fs = memoryFs(files)
  const link = (from: string, to: string) => {
    if (left-- > 0 || files.has(to)) return false
    files.set(to, files.get(from)!)
    return true
  }
  if (mode === 'fs') {
    fs.link = async (from, to) => {
      calls.push(['fs.link', from, to])
      if (!link(from, to)) throw fsError('EEXIST', `file already exists, link '${from}' -> '${to}'`)
    }
    fs.rename = async (from, to) => {
      calls.push(['fs.rename', from, to])
      if (o.mvFails) throw fsError(o.mvFails, o.mvFails === 'ENOSPC' ? 'disk full' : 'operation not permitted')
      files.set(to, files.get(from)!)
      files.delete(from)
    }
    fs.remove = async p => {
      calls.push(['fs.remove', p])
      files.delete(p)
    }
  }
  const { host } = fakeHost({ fs, session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT } })
  host.run = async argv => {
    calls.push([...argv])
    if (argv[0] === 'ln') return link(argv[1]!, argv[2]!) ? done() : done({ exitCode: 1, stderr: 'File exists' })
    if (argv[0] === 'mv') {
      if (o.mvFails === 'ENOSPC') return done({ exitCode: 1, stderr: 'disk full' })
      files.set(argv[3]!, files.get(argv[2]!)!)
      files.delete(argv[2]!)
    }
    if (argv[0] === 'rm') for (const a of argv.slice(2)) files.delete(a)
    return done()
  }
  const steps = () => calls.filter(c => c[0] !== 'git').map(c => c[0]!)
  return { host, files, calls, steps, lock, board }
}

test('T-1781: with fs.link, rename and remove one change runs no ln, mv or rm and leaves no lock or temp file', async () => {
  S.root = ROOT
  const { host, files, calls, steps, lock, board } = modeWorld('fs')
  await change(host, b => ({ ...b, name: 'one' }))
  calls.length = 0
  await change(host, b => ({ ...b, name: 'two' }))
  expect(calls.some(c => ['ln', 'mv', 'rm', 'sh'].includes(c[0]!))).toBe(false)
  expect(steps()).toEqual(['fs.link', 'fs.remove', 'fs.rename', 'fs.remove'])
  expect(calls[3]![1]).toBe(lock)
  expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
  expect(files.has(lock)).toBe(false)
  expect(JSON.parse(files.get(board)!).name).toBe('two')
})

test('T-1781: without them the same change runs ln, rm, mv, rm in that order', async () => {
  S.root = ROOT
  const { host, files, calls, steps, lock } = modeWorld('run')
  await change(host, b => ({ ...b, name: 'one' }))
  calls.length = 0
  await change(host, b => ({ ...b, name: 'two' }))
  expect(steps()).toEqual(['ln', 'rm', 'mv', 'rm'])
  expect(files.has(lock)).toBe(false)
})

for (const mode of MODES) {
  test(`T-1781 (${mode}): a lock that is held is waited for`, async () => {
    S.root = ROOT
    const { host, files, lock } = modeWorld(mode)
    const held = lockText('other:2', Date.now(), undefined)
    files.set(lock, held)
    host.clock.sleep = async () => {
      throw new Error('waited')
    }
    // a held lock is waited for (until "the board is busy"), never taken over or reported as a failed link
    expect(await takeLock(host).catch((e: Error) => e.message)).toBe('waited')
    expect(files.get(lock)).toBe(held)
    expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
  })

  test(`T-1781 (${mode}): a stale lock is taken over`, async () => {
    S.root = ROOT
    const { host, files, lock } = modeWorld(mode)
    const stale = lockText('other:2', Date.now() - LOCK_STALE_MS - 5_000, undefined)
    files.set(lock, stale)
    const mine = await takeLock(host)
    expect(files.get(lock)).toBe(mine)
    expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
    await dropLock(host, mine)
    expect(files.has(lock)).toBe(false)
  })

  test(`T-1781 (${mode}): a failed rename leaves the board, says "couldn't save" and drops the lock`, async () => {
    S.root = ROOT
    const { host, files, lock, board } = modeWorld(mode, { mvFails: 'ENOSPC' })
    const before = files.get(board)
    await expect(change(host, b => ({ ...b, name: 'x' }))).rejects.toThrow(/couldn't save the board: .*disk full/)
    expect(files.get(board)).toBe(before)
    expect(files.has(lock)).toBe(false)
    expect([...files.keys()].some(k => k.includes('.tmp'))).toBe(false)
    // and the next change still works
    const ok = modeWorld(mode)
    await change(ok.host, b => ({ ...b, name: 'y' }))
    expect(JSON.parse(ok.files.get(ok.board)!).name).toBe('y')
  })
}

test('T-1781: a link that fails with no lock present says why, not "busy"', async () => {
  S.root = ROOT
  const { host } = modeWorld('fs')
  host.fs.link = async () => {
    throw fsError('EINVAL', 'invalid argument, link')
  }
  const msg = await takeLock(host).catch((e: Error) => e.message)
  expect(msg).toContain(`couldn't create ${S.N.lockFile}`)
  expect(msg).toContain('EINVAL')
  expect(msg.includes('busy')).toBe(false)
})

test('T-1781: a rename refused as busy (Windows EPERM) is tried again, then left to mv', async () => {
  S.root = ROOT
  const { host, files, steps, board } = modeWorld('fs', { mvFails: 'EPERM' })
  await change(host, b => ({ ...b, name: 'saved' }))
  expect(steps().filter(s => s === 'fs.rename').length).toBe(4)
  expect(steps().includes('mv')).toBe(true)
  expect(JSON.parse(files.get(board)!).name).toBe('saved')
})

for (const mode of MODES) {
  test(`T-1783 (${mode}): emptying the merge queue and shrinking the archive files ${mode === 'fs' ? 'run no rm' : 'still run rm -f'}`, async () => {
    S.root = ROOT
    const { host, files, steps } = modeWorld(mode)
    const line = `${ROOT}/${S.N.dir}/${MERGE_LINE_FILE}`
    let inLine = false
    expect(await inMergeLine(host, 'T-1', async () => ((inLine = files.has(line)), 'ran'))).toBe('ran')
    expect(inLine).toBe(true)
    expect(files.has(line)).toBe(false)

    const base = `${ROOT}/${S.N.archiveFile}`
    const second = base.replace(/\.json$/, '-2.json')
    files.set(base, '{"version":1,"tasks":[]}')
    files.set(second, '{"version":1,"tasks":[]}')
    await saveArchive(host, { version: 1, tasks: [] })
    expect(files.has(base)).toBe(true)
    expect(files.has(second)).toBe(false)
    expect(steps().includes('rm')).toBe(mode === 'run')
  })
}
