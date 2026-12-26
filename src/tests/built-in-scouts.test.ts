// T-2014: the built-in scouts. org-mem-review and org-reflection ship in the plugin (src/scouts/), so every board has
// them, on their own timers (every day, every 2 days); a project's file with the same name replaces one and wins;
// reset removes that file and the built-in comes back; a built-in can't be removed (it is paused instead); and every
// board shows where each scout comes from.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { pause, entry } from './fakes'
import { turnNow } from './starts'
import { emptyBoard, leadText, parseCommand, scoutListRows, scoutListText, BUILT_IN_REMOVE_TEXT } from '../engine/board'
import { scoutButtons, scoutStateGroups } from '../engine/core/page-header'
import { scheduleScouts, setScoutPaused, runScoutNow } from '../engine/app/scouts'
import { leadScouts } from '../engine/app/scout-edit'
import { runCommand } from '../engine/app/slash-commands'
import { S, scoutState, scoutRuns, timers, leadQueue } from '../engine/app/state'
import { scoutsBody } from '../engine/board-view-scouts'
import type { ViewFile } from '../engine/board-view-file'
import { fakeHost } from './fake-host'
import { publish } from '../engine/app/lead'
import { load } from '../engine/app/store'

const ROOT = '/repo'
const MIN = 60_000
// Short stand-ins for the plugin's src/scouts/ files (tests can't read the plugin's files): the same names and the
// same pace; src/tests/example-scouts.sh checks the real files have every_minutes 1440 and 2880.
const BUILT_IN: Record<string, string> = {
  'org-mem-review.md': '---\nevery_minutes: 1440\nsummary: Checks every org-mem note against the code\n---\nCheck every org-mem note.\n',
  'org-reflection.md': '---\nevery_minutes: 2880\n---\nFirst: Count the finished (done) tasks with the board or stats tools, archived ones included. With fewer than 20, answer exactly NOTHING and stop.\n\nLook for patterns across tasks.\n',
}
// T-2029: the guide (website/guide/scouts.md) promises org-reflection answers NOTHING on a board with fewer than 20
// finished tasks; this is that rule, word for word as in src/scouts/org-reflection.md.
const REFLECTION_GATE = 'First: Count the finished (done) tasks with the board or stats tools, archived ones included. With fewer than 20, answer exactly NOTHING and stop.'
const MINE = `${ROOT}/.symcc/scouts/org-mem-review.md`

/** In-memory files: the plugin's built-in scouts, a board in auto mode driven by this session, and `own` (the
 *  project's scout files by name). What was started is in `spawns`, the timers set in `later`. */
function world(own: Record<string, string> = {}) {
  const files = new Map<string, string>()
  for (const [f, t] of Object.entries(BUILT_IN)) files.set(`/plugin/src/scouts/${f}`, t)
  files.set(`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto' }))
  files.set(`${ROOT}/.symcc/lead.json`, leadText('a', Date.now()))
  for (const [n, t] of Object.entries(own)) files.set(`${ROOT}/.symcc/scouts/${n}.md`, t)
  const later: (() => void)[] = []
  const w = fakeHost({
    session: { id: async () => S.me },
    fs: {
      exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async (p: string) => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p: string, t: string) => void files.set(p, t),
      list: async (d: string) => [...files.keys()].filter(k => k.startsWith(`${d}/`) && !k.slice(d.length + 1).includes('/')).map(k => entry(k.slice(d.length + 1))),
    },
    run: async argv => {
      const args = argv.slice(1).filter(a => !a.startsWith('-'))
      if (argv[0] === 'mv') {
        files.set(args[1]!, files.get(args[0]!)!)
        files.delete(args[0]!)
      }
      if (argv[0] === 'ln' && !files.has(args[1]!)) files.set(args[1]!, files.get(args[0]!) ?? '')
      if (argv[0] === 'rm') for (const a of args) files.delete(a)
      return { exitCode: 0, stdout: argv[0] === 'git' ? 'main' : '', stderr: '' }
    },
    clock: { after: (_ms, f) => (later.push(f), { cancel() {} }) },
    lead: { send: async () => undefined },
  })
  S.root = ROOT
  S.me = 'a'
  S.driving = true
  S.gitState = 'ok'
  S.enabledNow = true
  S.leadTimer = null
  scoutState.clear()
  scoutRuns.clear()
  timers.splice(0)
  leadQueue.splice(0)
  return { ...w, files, later }
}

/** The board panel's view file as OpenCode's panel reads it (scoutsBody draws its Scouts tab from it). */
const viewFile = (w: ReturnType<typeof world>): ViewFile => ({ root: ROOT, home: '/home', name: 'symcc', version: '0', written_at: Date.now(), view: w.panel.view() as ViewFile['view'] })
const shown = (lines: { text: string }[][]) => lines.map(l => l.map(s => s.text).join(''))

test('a board with no scouts folder has org-mem-review and org-reflection as built-in, and runs them on their timers', async () => {
  const w = world()
  const defs = await scheduleScouts(w.host)
  expect(defs.map(d => [d.name, d.source, d.every_minutes])).toEqual([['org-mem-review', 'built-in', 1440], ['org-reflection', 'built-in', 2880]])
  // each has a timer: never ran, so soon after the start, spread apart
  const at = (n: string) => Date.parse(scoutState.get(n)?.next_run ?? '')
  expect(Number.isFinite(at('org-mem-review')) && Number.isFinite(at('org-reflection'))).toBe(true)
  expect(w.later.length).toBe(2)
  // the timers go off: both start (this session drives the board)
  for (const f of w.later.splice(0)) f()
  for (let i = 0; i < 200 && w.spawns.length < 2; i++) await turnNow(w.host), await pause(2)
  expect(w.spawns.map(s => s.name).sort()).toEqual(['symcc-scout-org-mem-review', 'symcc-scout-org-reflection'])
  expect(w.spawns.find(s => s.name === 'symcc-scout-org-reflection')!.prompt).toContain('Look for patterns across tasks.')
  // its first step is the young-board rule: under 20 finished tasks it answers NOTHING
  expect(w.spawns.find(s => s.name === 'symcc-scout-org-reflection')!.prompt).toContain(REFLECTION_GATE)
  // the next run counts from this one: a day and 2 days later
  for (const [n, every] of [['org-mem-review', 1440], ['org-reflection', 2880]] as const) {
    const st = scoutState.get(n)!
    expect(Date.parse(st.next_run!) - Date.parse(st.last_run!)).toBe(every * MIN)
  }
  // the board's view carries the source, and the lead's list says it
  expect(w.panel.view()!.scouts.map(s => [s.name, (s as { source?: string }).source])).toEqual([['org-mem-review', 'built-in'], ['org-reflection', 'built-in']])
  expect(await leadScouts(w.host, {})).toContain('org-reflection: every 2 days')
  expect(await leadScouts(w.host, {})).toContain('source: built-in')
})

test("a project file with a built-in's name shows as replaced and wins; reset removes it and the built-in comes back", async () => {
  const w = world({ 'org-mem-review': '---\nevery_minutes: 60\n---\nMy own org-mem check.\n', gaps: '---\nevery_minutes: 0\n---\nLook for gaps.\n' })
  const defs = await scheduleScouts(w.host)
  expect(defs.map(d => [d.name, d.source])).toEqual([['gaps', 'added'], ['org-mem-review', 'replaced'], ['org-reflection', 'built-in']])
  expect(scoutState.get('org-mem-review')).toMatchObject({ every_minutes: 60, prompt: 'My own org-mem check.', source: 'replaced' })
  // remove is refused for a built-in one (replaced or not), with the hint; the file stays
  expect(await leadScouts(w.host, { action: 'remove', name: 'org-mem-review' })).toContain(BUILT_IN_REMOVE_TEXT)
  expect(await leadScouts(w.host, { action: 'remove', name: 'org-reflection' })).toBe(BUILT_IN_REMOVE_TEXT)
  expect((await runCommand(w.host, 'symcc-scout', 'org-reflection remove'))?.text).toContain(BUILT_IN_REMOVE_TEXT)
  expect(w.files.has(MINE)).toBe(true)
  // reset: the project's file goes, the built-in is back (same name, so its runs file stays)
  expect(parseCommand('symcc-scout', 'org-mem-review reset')).toEqual({ kind: 'scout-reset', name: 'org-mem-review' })
  expect((await runCommand(w.host, 'symcc-scout', 'org-mem-review reset'))?.text).toContain('reset scout org-mem-review to the built-in one')
  expect(w.files.has(MINE)).toBe(false)
  expect(scoutState.get('org-mem-review')).toMatchObject({ every_minutes: 1440, prompt: 'Check every org-mem note.', source: 'built-in' })
  expect(await leadScouts(w.host, { action: 'reset', name: 'org-mem-review' })).toBe('org-mem-review is already the built-in scout')
  expect(await leadScouts(w.host, { action: 'reset', name: 'gaps' })).toContain('gaps is not a built-in scout')
  // an added scout is still removed as before
  expect(await leadScouts(w.host, { action: 'remove', name: 'gaps' })).toContain('removed scout gaps')
})

test('changing a built-in scout writes its own copy, which then replaces it; pausing a built-in stops its timer', async () => {
  const w = world()
  await scheduleScouts(w.host)
  expect((await runCommand(w.host, 'symcc-scout', 'org-mem-review every 120'))?.text).toContain('now replacing the built-in one')
  // the copy keeps the built-in's front matter and instructions, with the new pace
  expect(w.files.get(MINE)).toContain('every_minutes: 120')
  expect(w.files.get(MINE)).toContain('summary: Checks every org-mem note against the code')
  expect(w.files.get(MINE)).toContain('Check every org-mem note.')
  expect(scoutState.get('org-mem-review')).toMatchObject({ every_minutes: 120, source: 'replaced' })
  // a built-in one is paused like any scout: its timer doesn't start it; run now still does
  expect(await setScoutPaused(w.host, 'org-reflection', true)).toContain('org-reflection paused')
  w.later.splice(0)
  await scheduleScouts(w.host)
  for (const f of w.later.splice(0)) f()
  for (let i = 0; i < 50; i++) await turnNow(w.host), await pause(2)
  expect(w.spawns.map(s => s.name)).toEqual(['symcc-scout-org-mem-review'])
  expect(await runScoutNow(w.host, 'org-reflection')).toBe('scout org-reflection is starting')
})

test("every board shows where a scout comes from: the list's FROM cell, the page's state line, and Reset only on a replaced one", async () => {
  const w = world({ 'org-mem-review': '---\nevery_minutes: 60\n---\nMine.\n', gaps: '---\nevery_minutes: 0\n---\nLook for gaps.\n' })
  await scheduleScouts(w.host)
  await publish(w.host, await load(w.host))
  const scouts = [...scoutState.values()]
  // Claude Code's terminal list and its VS Code look draw these rows (core's scoutListRows)
  const rows = scoutListRows(scouts, Date.now(), 100, 2)
  expect(scouts.map((s, i) => [s.name, rows[i]!.from.trim(), rows[i]!.fromTone])).toEqual([['gaps', 'added', 'success'], ['org-mem-review', 'replaced', 'suggestion'], ['org-reflection', 'built-in', 'inactive']])
  expect(scoutListText(rows[2]!)).toMatch(/^ {2}◎ org-reflection\s+built-in\s+every 2 days/)
  // at the narrowest width the source goes before "last:" and the state, and the name stays
  const narrow = scoutListRows(scouts, Date.now(), 24, 2)
  expect(narrow.map(r => r.from)).toEqual(['', '', ''])
  expect(narrow[2]!.name.trim()).toBe('org-reflection')
  // a scout's page: the state line names its source; Reset only for the replaced one
  const seg = (n: string) => scoutStateGroups(scoutState.get(n)!, Date.now()).flat().map(s => s.text)
  expect(seg('org-reflection')).toContain('built-in')
  expect(seg('org-mem-review')).toContain('replaced')
  expect(seg('gaps')).toContain('added')
  const ids = (n: string) => scoutButtons(scoutState.get(n)!).map(b => b.id)
  expect(ids('org-mem-review')).toContain('scout-reset')
  expect(ids('org-reflection')).not.toContain('scout-reset')
  expect(ids('gaps')).not.toContain('scout-reset')
  // OpenCode's panel (board-view-scouts.ts) draws the same words from the view file
  const f = viewFile(w)
  const list = shown(scoutsBody(f, { tab: 'scouts', opened: '', cursor: 0 } as never, Date.now(), 100).lines)
  expect(list.find(l => l.includes('org-reflection'))).toContain('built-in')
  expect(list.find(l => l.includes('org-mem-review'))).toContain('replaced')
  const page = shown(scoutsBody(f, { tab: 'scouts', opened: 'org-mem-review', cursor: 0 } as never, Date.now(), 100).lines).join('\n')
  expect(page).toContain('[Reset to built-in]')
  expect(page).toContain('replaced')
  const builtInPage = shown(scoutsBody(f, { tab: 'scouts', opened: 'org-reflection', cursor: 0 } as never, Date.now(), 100).lines).join('\n')
  expect(builtInPage).not.toContain('[Reset to built-in]')
  expect(builtInPage).toContain('src/scouts/org-reflection.md (in the plugin; Edit copies it to .symcc/scouts/org-reflection.md)')
})

test("a plugin folder that can't be read gives no built-in scouts and no error; with only the project's own scouts the list has no source column", async () => {
  const w = world({ gaps: '---\nevery_minutes: 0\n---\nLook for gaps.\n' })
  for (const f of Object.keys(BUILT_IN)) w.files.delete(`/plugin/src/scouts/${f}`)
  const defs = await scheduleScouts(w.host)
  expect(defs.map(d => [d.name, d.source])).toEqual([['gaps', 'added']])
  expect(scoutListRows([...scoutState.values()], Date.now(), 100, 2).map(r => r.from)).toEqual([''])
  expect((await runCommand(w.host, 'symcc-scout', ''))?.text).toMatch(/^gaps: on demand/)
})
