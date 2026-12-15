// T-1417: while a window's lead claim at start is still under way (claimLead may wait for the board lock, for old
// workers to end or for the reload settle), the board view must not say "another session drives". A window that follows
// a live other driver still gets that warning at once.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { emptyBoard, leadText } from '../engine/board'
import { S } from '../engine/app/state'
import { claimLead } from '../engine/app/lead'
import { saveBoard, aboutToWait } from '../engine/app/store'
import { sessionStart, sessionEnd } from '../engine/app/symcc'
import { everyMs } from '../engine/app/limits'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'

function world(session: { name?: () => Promise<string | undefined> } = {}) {
  S.root = ROOT
  const files = new Map<string, string>()
  const w = fakeHost({
    fs: memoryFs(files),
    run: async argv => {
      const [cmd, ...rest] = argv
      const args = rest.filter(a => !a.startsWith('-'))
      if (cmd === 'mv' || cmd === 'ln') {
        const [from, to] = args as [string, string]
        if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
        if (cmd === 'ln' && files.has(to)) return done({ exitCode: 1, stderr: 'File exists' })
        files.set(to, files.get(from)!)
        if (cmd === 'mv') files.delete(from)
        return done()
      }
      if (cmd === 'rm') for (const a of args) files.delete(a)
      return done()
    },
    session: { id: async () => 'me', repo: async () => ({ root: ROOT }), root: async () => ROOT, ...session },
  })
  return { ...w, files }
}

test('T-1417: while the start\'s lead claim waits, the view does not say another session drives; once it settles, this window drives', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const w = world({
    // claimLead asks for the session's name inside its lock: it waits here, as it does for old workers or the settle
    name: async () => {
      aboutToWait()
      await gate
      return undefined
    },
  })
  await saveBoard(w.host, emptyBoard())
  await sessionStart(w.host)
  const waiting = w.panel.view() as { driving?: boolean; driver?: unknown }
  expect(S.driving).toBe(false)
  expect(waiting.driving).toBe(true)
  expect(waiting.driver).toBe(undefined)
  release()
  for (let i = 0; i < 200 && !S.driving; i++) await Promise.resolve()
  expect(S.driving).toBe(true)
  expect((w.panel.view() as { driving?: boolean }).driving).toBe(true)
})

test('T-1417: a window that starts while another live window drives shows the warning at once', async () => {
  const w = world()
  w.files.set(`${ROOT}/${S.N.leadFile}`, leadText('other', Date.now()))
  await saveBoard(w.host, emptyBoard())
  await sessionStart(w.host)
  const v = w.panel.view() as { driving?: boolean; driver?: unknown }
  expect(S.driving).toBe(false)
  expect(v.driving).toBe(false)
  expect(v.driver === undefined).toBe(false)
})

test('T-1428: a failed claim at start leaves the view saying this window does not drive', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const w = world({
    name: async () => {
      aboutToWait()
      await gate
      return undefined
    },
  })
  const write = w.host.fs.write
  const leadName = S.N.leadFile
  w.host.fs.write = async (p, text) => {
    if (p.includes(leadName)) throw new Error('disk full')
    return write(p, text)
  }
  await saveBoard(w.host, emptyBoard())
  await sessionStart(w.host)
  expect((w.panel.view() as { driving?: boolean }).driving).toBe(true)
  release()
  for (let i = 0; i < 300 && S.claiming; i++) await Promise.resolve()
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(S.claiming).toBe(false)
  expect(S.driving).toBe(false)
  expect((w.panel.view() as { driving?: boolean }).driving).toBe(false)

  // later, lead.json names a live other session: the heartbeat's view says so
  w.files.set(`${ROOT}/${S.N.leadFile}`, leadText('other', Date.now()))
  await claimLead(w.host)
  const v = w.panel.view() as { driving?: boolean; driver?: unknown }
  expect(v.driving).toBe(false)
  expect(v.driver === undefined).toBe(false)
})

test('T-1417: sessionEnd cancels a merge heartbeat that is still running', async () => {
  let cancelled = 0
  const w = fakeHost({ clock: { every: () => ({ cancel: () => cancelled++ }) } })
  everyMs(w.host, 30_000, () => undefined)
  await sessionEnd(w.host)
  expect(cancelled).toBe(1)
})

test('T-1422: sessionEnd leaves a running merge\'s heartbeat alone, so a new copy does not merge the same branch again', async () => {
  let cancelled = 0
  const w = fakeHost({ clock: { every: () => ({ cancel: () => cancelled++ }) } })
  const beat = everyMs(w.host, 30_000, () => undefined, true)
  await sessionEnd(w.host)
  expect(cancelled).toBe(0)
  beat?.cancel()
  expect(cancelled).toBe(1)
})
