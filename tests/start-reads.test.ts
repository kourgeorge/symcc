// T-1464: a session start reads each archive file at most once and takes the board lock only for the lead claim
// (the one-time scout origin fix of T-712 is gone).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { emptyBoard } from '../hooks/board'
import { S } from '../hooks/app/state'
import { saveBoard } from '../hooks/app/store'
import { sessionStart } from '../hooks/app/symcc'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'

test('a session start reads each archive file at most once and takes the board lock once', async () => {
  S.root = ROOT
  const files = new Map<string, string>()
  const mem = memoryFs(files)
  const reads = new Map<string, number>()
  let locks = 0
  const w = fakeHost({
    fs: { ...mem, read: async (p: string) => { reads.set(p, (reads.get(p) ?? 0) + 1); return mem.read(p) } },
    run: async argv => {
      const [cmd, ...rest] = argv
      const args = rest.filter(a => !a.startsWith('-'))
      if (cmd === 'mv' || cmd === 'ln') {
        const [from, to] = args as [string, string]
        if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
        if (cmd === 'ln' && files.has(to)) return done({ exitCode: 1, stderr: 'File exists' })
        if (cmd === 'ln') locks++
        files.set(to, files.get(from)!)
        if (cmd === 'mv') files.delete(from)
        return done()
      }
      if (cmd === 'rm') for (const a of args) files.delete(a)
      return done()
    },
    session: { id: async () => 'me', repo: async () => ({ root: ROOT }), root: async () => ROOT },
  })
  await saveBoard(w.host, { ...emptyBoard(), name: 'noble-planet' })
  files.set(`${ROOT}/${S.N.archiveFile}`, JSON.stringify({ version: 1, tasks: [] }))
  locks = 0
  reads.clear()
  await sessionStart(w.host)
  for (let i = 0; i < 300; i++) await Promise.resolve()
  const archiveReads = [...reads].filter(([p]) => p.includes('archive'))
  expect(archiveReads.length).toBe(1)
  for (const [, n] of archiveReads) expect(n).toBeLessThan(2)
  // the lead claim takes the lock twice (the claim itself, then putting this session's "doing" tasks back); nothing else does
  expect(locks).toBe(2)
})
