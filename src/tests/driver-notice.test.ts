// T-952: a window that doesn't drive the board names the window that does: when it started driving (lead.json's
// `since`, kept across its heartbeats) and when it was last active (`active`: its owner's last prompt or turn end), else
// when it last checked in (the heartbeat, for an older lead.json). Following: "this window follows (…); /symcc-drive to
// drive from here". Shorter forms when narrow: "started …" goes first, then the commands get short.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { emptyBoard, leadText, parseLead, beatText, handRequest, noHandRequest, handedText, statusLine, statusRoom, offStatusLine, offHereAnswer, driveWarning } from '../engine/board'
import { agoShort, driverFacts, startedText } from '../engine/core/driver-notice'
import { claimLead, startHere, disableHere, driveHere } from '../engine/app/lead'
import { lastTitle, sessionName } from '../hosts/claude/lead-usage'
import { runCommand } from '../engine/app/symcc'
import { takeBoardUpdate } from '../engine/app/tell'
import { S } from '../engine/app/state'
import { saveBoard } from '../engine/app/store'
import { fakeHost, memoryFs, done } from './fake-host'

// local time, as the notice shows it
const SINCE = new Date(2026, 10, 23, 9, 26).getTime()
const NOW = SINCE + 9 * 3_600_000
const MIN = 60_000
const DRIVER = { heartbeat: NOW - 10_000, since: SINCE, active: NOW - 3 * MIN }
const OLD = { heartbeat: NOW - 10_000 }
const ROOM = statusRoom('symcc')

test('T-952: times read the way the owner says them', () => {
  expect(startedText(SINCE)).toBe('Nov 23 09:26')
  expect(agoShort(2_000)).toBe('just now')
  expect(agoShort(10_000)).toBe('10 s ago')
  expect(agoShort(3 * MIN)).toBe('3 min ago')
  expect(agoShort(125 * MIN)).toBe('2 h ago')
})

test('T-952: off here: the answer and the status line say so and how to turn it on', () => {
  expect(offHereAnswer('symcc')).toBe('symcc is off in this window. /symcc-enable turns it back on.')
  expect(offStatusLine('symcc', true, 'off')).toBe('symcc is off in this window · /symcc-enable')
})

test('T-952: an older lead.json with no since or active still works: only the heartbeat age shows', () => {
  const l = parseLead(leadText('a', NOW - 10_000))!
  expect(l.since).toBe(undefined)
  expect(l.active).toBe(undefined)
  expect(driverFacts(l)).toEqual(OLD)
  expect(driveWarning(false, [], NOW, 'symcc', Infinity, driverFacts(l))).toBe('⚠ this window follows (driver checked in 10 s ago); /symcc-drive to drive from here')
})

test('T-952: a following window: the band and board warning name the driver; the status line has the short forms', () => {
  expect(driveWarning(false, [], NOW, 'symcc', Infinity, DRIVER)).toBe('⚠ this window follows (driver started Nov 23 09:26, active 3 min ago); /symcc-drive to drive from here')
  expect(driveWarning(false, [], NOW, 'symcc', 85, DRIVER)).toBe('⚠ this window follows (driver active 3 min ago); /symcc-drive to drive from here')
  expect(driveWarning(false, [], NOW, 'symcc', 65, DRIVER)).toBe('⚠ this window follows (driver active 3 min ago) · /symcc-drive')
  expect(driveWarning(false, [], NOW, 'symcc', 30, DRIVER)).toBe('⚠ this window follows · /symcc-drive')
  // the status line: the mode in front, the notice in the room left
  const line = statusLine({ tasks: [{ id: 'T-1', status: 'doing' }], home_branch: 'main' }, false, { nowMs: NOW, width: ROOM, driver: DRIVER })!
  expect(line).toBe('⏵ auto merge · follows (driver active 3 min ago) · /symcc-drive · main')
  expect(line.length <= ROOM).toBe(true)
  expect(statusLine({ tasks: [{ id: 'T-1', status: 'doing' }] }, false, { nowMs: NOW, driver: DRIVER })).toBe('⏵ auto merge · this window follows (driver started Nov 23 09:26, active 3 min ago); /symcc-drive to drive from here · today ✓ 0')
})

test('T-1277: the driver name shows in the notice when lead.json has one; without it the text is as before', () => {
  const l = parseLead(beatText(null, 'a', NOW, null, 'api-refactor'))!
  expect(l.name).toBe('api-refactor')
  const named = driverFacts({ ...l, since: SINCE, active: NOW - 3 * MIN })
  expect(driveWarning(false, [], NOW, 'symcc', Infinity, named)).toBe('⚠ this window follows (driver "api-refactor" started Nov 23 09:26, active 3 min ago); /symcc-drive to drive from here')
  expect(driveWarning(false, [], NOW, 'symcc', Infinity, { ...DRIVER })).toBe('⚠ this window follows (driver started Nov 23 09:26, active 3 min ago); /symcc-drive to drive from here')
  expect(parseLead(beatText(null, 'a', NOW))!.name).toBe(undefined)
})

test('T-1277: a window that starts driving saves its session name in lead.json', async () => {
  S.root = '/repo'
  S.me = 'a'
  const a = world('a', 'api-refactor')
  await saveBoard(a.host, { ...emptyBoard(), tasks: [] })
  expect(await claimLead(a.host, true)).toBe(true)
  expect(parseLead(a.files.get(a.lead)!)?.name).toBe('api-refactor')
})

test('T-1277: Claude Code: the session name is the last customTitle in its log; none when it has none', async () => {
  const log = ['{"type":"user"}', '{"type":"custom-title","customTitle":"first"}', 'broken {', '{"type":"custom-title","customTitle":"api-refactor"}'].join('\n')
  expect(lastTitle(log)).toBe('api-refactor')
  expect(lastTitle('{"type":"user"}')).toBe(undefined)
  let argv: string[] = []
  const fs = { stat: async () => ({ kind: 'file', size: log.length, mtimeMs: 0, isLink: false }) }
  const $ = { env: async (n: string) => (n === 'HOME' ? '/h' : undefined), fs, run: async (a: string[]) => ((argv = a), done({ stdout: log })) }
  expect(await sessionName($ as never, '/my/repo', 'abc', new Map())).toBe('api-refactor')
  expect(argv[argv.length - 1]).toBe('/h/.claude/projects/-my-repo/abc.jsonl')
  const none = { env: $.env, fs, run: async () => done({ exitCode: 1 }) }
  expect(await sessionName(none as never, '/my/repo', 'abc', new Map())).toBe(undefined)
  // no log at all: no name, and nothing is run
  let ran = 0
  const missing = { env: $.env, fs: { stat: async () => Promise.reject(new Error('ENOENT')) }, run: async () => (ran++, done()) }
  expect(await sessionName(missing as never, '/my/repo', 'abc', new Map())).toBe(undefined)
  expect(ran).toBe(0)
})

/** A session log on a fake host whose runner does `sh -c 'tail -c +N "$path" | grep "customTitle"'` on it, recording each call's argv. */
function logHost(start: string) {
  const at = { text: start, fail: false }
  const calls: string[][] = []
  const $ = {
    env: async (n: string) => (n === 'HOME' ? '/h' : undefined),
    fs: { stat: async () => ({ kind: 'file', size: at.text.length, mtimeMs: 0, isLink: false }) },
    run: async (a: string[]) => {
      calls.push(a)
      if (at.fail) return Promise.reject(new Error('spawn failed'))
      expect(a.slice(0, 2)).toEqual(['sh', '-c'])
      // the path and offset are arguments: the shell text names neither
      expect(a[2]).toBe(`tail -c "+$1" "$2" | grep -h '"customTitle"'`)
      const from = Number(a[4]) - 1
      const hits = at.text.slice(from).split('\n').filter(l => l.includes('"customTitle"'))
      return hits.length ? done({ stdout: hits.join('\n') + '\n' }) : done({ exitCode: 1 })
    },
  }
  return { $, at, calls, offsets: () => calls.map(c => Number(c[4]) - 1) }
}

const title = (t: string) => `{"type":"custom-title","customTitle":"${t}"}\n`
const user = '{"type":"user","message":"hello"}\n'

test('T-1947: sessionName searches only the bytes added since its last call; the newest name wins', async () => {
  const seen = new Map()
  const w = logHost(user + title('first') + user)
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('first')
  const size1 = w.at.text.length
  expect(w.offsets()).toEqual([0])
  // more lines, a newer name among them: only the new bytes are read
  w.at.text += user + title('second') + user
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('second')
  expect(w.offsets()).toEqual([0, size1])
  expect(w.calls[1]![w.calls[1]!.length - 1]).toBe('/h/.claude/projects/-my-repo/abc.jsonl')
  // new lines with no name: the last name stays; nothing new: nothing is run
  const size2 = w.at.text.length
  w.at.text += user
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('second')
  expect(w.offsets()).toEqual([0, size1, size2])
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('second')
  expect(w.calls.length).toBe(3)
})

test('T-1947: a session log that got shorter is searched again from the start', async () => {
  const seen = new Map()
  const w = logHost(user + user + title('old') + user)
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('old')
  w.at.text = title('new')
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('new')
  expect(w.offsets()).toEqual([0, 0])
  // rewritten with no name: none, as a fresh log would give
  w.at.text = user
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe(undefined)
  expect(w.offsets()).toEqual([0, 0, 0])
})

test('T-1947: a log with no name gives none; a search that fails keeps the name and the next call reads those bytes again', async () => {
  const seen = new Map()
  const w = logHost(user + user)
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe(undefined)
  w.at.text += title('named') + user
  const size1 = (user + user).length
  w.at.fail = true
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe(undefined)
  w.at.fail = false
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('named')
  expect(w.offsets()).toEqual([0, size1, size1])
  // after a failure with a name known, the name stays
  w.at.text += user
  w.at.fail = true
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('named')
  w.at.fail = false
  expect(await sessionName(w.$ as never, '/my/repo', 'abc', seen)).toBe('named')
})

test('T-1947: the heartbeat asks the session name before it takes the board lock', async () => {
  S.root = '/repo'
  S.me = 'a'
  const steps: string[] = []
  const a = world('a', 'api-refactor', steps)
  await saveBoard(a.host, { ...emptyBoard(), tasks: [] })
  steps.length = 0
  expect(await claimLead(a.host, true)).toBe(true)
  expect(parseLead(a.files.get(a.lead)!)?.name).toBe('api-refactor')
  const lock = steps.indexOf('lock')
  expect(lock >= 0).toBe(true)
  expect(steps.indexOf('name') >= 0 && steps.indexOf('name') < lock).toBe(true)
  // a later heartbeat too
  steps.length = 0
  expect(await claimLead(a.host)).toBe(true)
  expect(steps.slice(0, 2)).toEqual(['name', 'lock'])
})

test('T-1277: /symcc-drive names the driving session when lead.json has a name', async () => {
  S.root = '/repo'
  S.me = 'b'
  const w = world('b')
  await saveBoard(w.host, { ...emptyBoard(), tasks: [] })
  w.files.set(w.lead, leadText('a', Date.now(), { since: Date.now(), name: 'api-refactor' }))
  expect(await driveHere(w.host)).toContain('Asked session "api-refactor" (a) to hand over')
  expect(await driveHere(w.host)).toContain('Already asked session "api-refactor" (a) to hand over')
  // no name saved: as before
  w.files.set(w.lead, leadText('a', Date.now(), { since: Date.now() }))
  expect(await driveHere(w.host)).toContain('Asked session a to hand over')
})

test('T-952: lead.json keeps `since` across heartbeats and saves the newest `active`; a claim starts a new `since`', () => {
  const t0 = NOW - 60 * MIN
  // nobody drove: a's first heartbeat claims the board now
  const first = beatText(null, 'a', t0)
  expect(parseLead(first)).toEqual({ session: 'a', heartbeat: t0, since: t0 })
  // later heartbeats keep it; the owner's activity is saved and never goes back
  const second = beatText(first, 'a', t0 + 30_000, t0 + 20_000)
  expect(parseLead(second)).toEqual({ session: 'a', heartbeat: t0 + 30_000, since: t0, active: t0 + 20_000 })
  const third = beatText(second, 'a', t0 + 60_000, null)
  expect(parseLead(third)).toEqual({ session: 'a', heartbeat: t0 + 60_000, since: t0, active: t0 + 20_000 })
  // an older lead.json of the same session (no since yet): since starts now
  expect(parseLead(beatText(leadText('a', t0), 'a', t0 + 30_000))?.since).toBe(t0 + 30_000)
  // another window's ask to drive and its cancel keep the driver's times
  expect(parseLead(handRequest(third, 'b', t0 + 61_000))).toMatchObject({ session: 'a', since: t0, active: t0 + 20_000, handTo: 'b' })
  expect(parseLead(noHandRequest(handRequest(third, 'b', t0 + 61_000)))).toEqual(parseLead(third))
  // b takes over (handed to it, or the old driver went stale): b's own since starts, a's activity is not b's
  expect(parseLead(beatText(handedText('b', 'a', t0 + 62_000), 'b', t0 + 90_000))).toEqual({ session: 'b', heartbeat: t0 + 90_000, since: t0 + 90_000 })
  expect(parseLead(beatText(third, 'b', t0 + 900_000))).toEqual({ session: 'b', heartbeat: t0 + 900_000, since: t0 + 900_000 })
})

/** A fake Host on in-memory files (mv/ln/rm done on them), recording the status line. */
function world(me: string, sessionName?: string, steps?: string[]) {
  const files = new Map<string, string>()
  const status: (string | undefined)[] = []
  const w = fakeHost({
    session: { id: async () => me, repo: async () => null, root: async () => '/', usage: async () => ({}), ...(sessionName ? { name: async () => (steps?.push('name'), sessionName) } : {}) },
    fs: memoryFs(files),
    run: async argv => {
      const [cmd, ...rest] = argv
      const args = rest.filter(a => !a.startsWith('-'))
      if (cmd === 'ln' && args[1]?.endsWith(S.N.lockFile)) steps?.push('lock')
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
    ui: { status: t => void status.push(t) },
  })
  return { ...w, files, status, lead: `/repo/${S.N.leadFile}` }
}

test('T-952: the driving window saves since and active in lead.json; a following window shows them in its view and status line', async () => {
  S.root = '/repo'
  S.me = 'a'
  const a = world('a')
  await saveBoard(a.host, { ...emptyBoard(), tasks: [] })
  expect(await claimLead(a.host, true)).toBe(true)
  const since = parseLead(a.files.get(a.lead)!)!.since!
  expect(typeof since).toBe('number')
  // the owner types a prompt there; the next heartbeat keeps since and saves active
  S.activeAt = since + 1_000
  expect(await claimLead(a.host)).toBe(true)
  expect(parseLead(a.files.get(a.lead)!)).toMatchObject({ session: 'a', since, active: since + 1_000 })
  // another window, following: same files, symcc on, not driving
  S.me = 'b'
  S.driving = false
  S.activeAt = null
  const b = world('b')
  for (const [p, t] of a.files) b.files.set(p, t)
  expect(await claimLead(b.host, true)).toBe(false)
  expect((b.panel.view() as { driver?: unknown }).driver).toMatchObject({ since, active: since + 1_000 })
  const line = b.status.at(-1) ?? ''
  expect(line).toContain('follows (driver active ')
  expect(line).toContain('/symcc-drive')
  // lead.json is the driver's, unchanged by the follower
  expect(parseLead(b.files.get(b.lead)!)).toMatchObject({ session: 'a', since, active: since + 1_000 })
})

test('T-952: /symcc-drive in a following window asks to drive; one turned off on purpose stays off', async () => {
  S.root = '/repo'
  S.me = 'b'
  const b = world('b')
  await saveBoard(b.host, emptyBoard())
  b.files.set(b.lead, leadText('a', Date.now()))
  await startHere(b.host)
  expect(S.offHere).toBe(false)
  const r = await runCommand(b.host, 'symcc-drive', '')
  expect(S.offHere).toBe(false)
  expect(r?.text).toContain('Asked session a to hand over')
  expect(parseLead(b.files.get(b.lead)!)).toMatchObject({ session: 'a', handTo: 'b' })
  takeBoardUpdate()
  // /symcc-disable here: /symcc-drive keeps the window off and says how to turn it on
  await disableHere(b.host)
  const off = await runCommand(b.host, 'symcc-drive', '')
  expect(S.offHere).toBe(true)
  expect(off?.text).toBe('symcc is off in this window because you ran /symcc-disable here, so /symcc-drive leaves it off. /symcc-enable turns it on here; then /symcc-drive can make this window drive.')
})
