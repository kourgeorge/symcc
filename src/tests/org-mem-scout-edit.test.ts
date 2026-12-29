// T-2143: a scout whose file says `orgmem: edit` removes and replaces org-mem notes itself, through the
// "org-mem changes:" block at the end of its report; the engine applies it with the lead's checks, skips notes changed
// since the run started, tells the lead what it did, and the lead's orgmem action "undo" puts a change back.
// A scout without `orgmem: edit` changes nothing, whatever its report says.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { pause, entry } from './fakes'
import { withStarts } from './starts'
import { emptyBoard, leadText, parseScout } from '../engine/board'
import { runScout, scoutFinished, scheduleScouts } from '../engine/app/scouts'
import { orgMemTool } from '../engine/app/org-mem'
import { orgMemDetailsFile, ORG_MEM_MAX_LINES } from '../engine/core/org-mem'
import { type TurnEnd } from '../engine/app/limits'
import { parseOrgMemChanges, readOrgMemChanges } from '../engine/core/org-mem-changes'
import { S, scoutState, scoutRuns, timers, leadQueue } from '../engine/app/state'
import { fakeHost } from './fake-host'

const ROOT = '/repo'
const MEM = `${ROOT}/.symcc/org-mem.md`
const UNDO = `${ROOT}/.symcc/org-mem-undo.json`
const N1 = '- 2026-12-01 [tests] Run the old webview spec before every release, by hand.'
const N2 = '- 2026-12-02 [probes] Bun probes import worktree src/ by path.'
const N3 = '- 2026-12-03 [tests] Test repos commit with --no-verify.'
const N4 = '- 2026-12-04 [shell] Never pkill: stop only the pid you started.'
const NOTES = [N1, N2, N3, N4]
const text = (line: string) => line.replace(/^- \S+ \[[^\]]*\] /, '')
const details = (line: string) => `${ROOT}/${orgMemDetailsFile('.symcc', text(line))}`
const EDITOR = '---\nevery_minutes: 0\norgmem: edit\n---\nReview org-mem.\n'
const PLAIN = '---\nevery_minutes: 0\n---\nReview org-mem.\n'
const REPORT = [
  'Note #1 names a spec that is gone; #2 is vague; #3 is fine but I would drop it.',
  '',
  'org-mem changes:',
  '- remove #1',
  '- replace #2 with "Bun probes in /tmp import worktree src/ by path; import app/workers.ts first."',
  '- remove #3',
  '',
].join('\n')

function world(scouts: Record<string, string>) {
  const files = new Map<string, string>()
  files.set(`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto' }))
  files.set(`${ROOT}/.symcc/lead.json`, leadText('a', Date.now()))
  files.set(MEM, `${NOTES.join('\n')}\n`)
  files.set(details(N1), 'The spec was src/hosts/vscode/old.spec.ts.\n')
  files.set(details(N2), 'See src/engine/app/workers.ts.\n')
  for (const [name, t] of Object.entries(scouts)) files.set(`${ROOT}/.symcc/scouts/${name}.md`, t)
  const later: (() => void)[] = []
  // T-2151: answers an error text for an mv into `to` that should fail
  const fail: { mv?: (to: string) => string | undefined } = {}
  const w = fakeHost({
    session: { id: async () => S.me },
    fs: {
      exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async (p: string) => {
        if (!files.has(p)) throw new Error(`no file ${p}`)
        return files.get(p)!
      },
      write: async (p: string, t: string) => void files.set(p, t),
      list: async (d: string) => [...files.keys()].filter(k => k.startsWith(`${d}/`)).map(k => entry(k.slice(d.length + 1))),
    },
    run: async argv => {
      const args = argv.slice(1).filter(a => !a.startsWith('-'))
      if (argv[0] === 'mv') {
        const err = fail.mv?.(args[1]!)
        if (err) return { exitCode: 1, stdout: '', stderr: err }
        files.set(args[1]!, files.get(args[0]!)!)
        files.delete(args[0]!)
      }
      if (argv[0] === 'rm') for (const a of args) files.delete(a)
      return { exitCode: 0, stdout: argv[0] === 'git' ? 'main' : '', stderr: '' }
    },
    agents: { list: async () => [] },
    ui: { toast: () => undefined },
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
  return { ...w, files, later, fail }
}

/** Starts scout `name` (its file in the world) and ends it with `answer`; answers what the lead was told and the scout's prompt. */
async function runToEnd(w: ReturnType<typeof world>, name: string, answer: string, meanwhile?: () => Promise<unknown>, end: boolean | TurnEnd = false) {
  await scheduleScouts(w.host)
  const def = parseScout(name, w.files.get(`${ROOT}/.symcc/scouts/${name}.md`)!)!
  expect(await withStarts(w.host, runScout(w.host, def))).toBe('')
  const spawn = w.spawns.at(-1)!
  const id = `agent-${w.spawns.length}`
  if (meanwhile) await meanwhile()
  await scoutFinished(w.host, id, answer, end)
  const queued = [...leadQueue]
  for (const f of w.later.splice(0)) f()
  await pause(0)
  return { told: [...queued, ...w.toLead].join('\n'), prompt: JSON.stringify(spawn) }
}

const memLines = (w: ReturnType<typeof world>) => w.files.get(MEM)!.split('\n').filter(l => l.trim())

test('an `orgmem: edit` scout removes and replaces notes itself, the lead hears what changed, and undo puts each back', async () => {
  const w = world({ keeper: EDITOR })
  expect(parseScout('keeper', EDITOR)!.orgmem).toBe('edit')
  const { told, prompt } = await runToEnd(w, 'keeper', REPORT)
  // it saw org-mem numbered, and how to write the block
  expect(prompt).toContain('org-mem changes:')
  expect(prompt).toContain('#4 ')
  const lines = memLines(w)
  expect(lines.length).toBe(2)
  expect(lines.some(l => l.includes('Run the old webview spec'))).toBe(false)
  expect(lines.some(l => l.includes('[probes] Bun probes in /tmp import worktree src/ by path; import app/workers.ts first.'))).toBe(true)
  expect(lines.some(l => l === N3)).toBe(false)
  expect(lines.at(-1)).toBe(N4)
  // the removed note's details file is gone; the replaced one's details follow the new text
  expect(w.files.has(details(N1))).toBe(false)
  expect(w.files.has(details(N2))).toBe(false)
  expect(w.files.get(`${ROOT}/${orgMemDetailsFile('.symcc', 'Bun probes in /tmp import worktree src/ by path; import app/workers.ts first.')}`)).toBe('See src/engine/app/workers.ts.\n')
  expect(told).toContain('Org-mem: keeper removed #1 "Run the old webview spec before every release, by hand." [undo u1]')
  expect(told).toContain('replaced #2 "Bun probes import worktree src/ by path." → "Bun probes in /tmp import worktree src/ by path; import app/workers.ts first." [undo u2]')
  expect(told).toContain('removed #3 "Test repos commit with --no-verify." [undo u3]')
  expect(told).toContain('action "undo"')
  // undo, newest first: each old line comes back as it was, in its place, with its details
  expect(await orgMemTool(w.host, { action: 'undo' })).toContain('u3 (keeper')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u3' })).toContain('Undid u3')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u2' })).toContain('Undid u2')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('Undid u1')
  expect(memLines(w)).toEqual(NOTES)
  expect(w.files.get(details(N1))).toBe('The spec was src/hosts/vscode/old.spec.ts.\n')
  expect(w.files.get(details(N2))).toBe('See src/engine/app/workers.ts.\n')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('already undone')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u9' })).toContain('No change')
})

// T-2153: a removed note goes back after the note it followed, whatever order the changes are undone in
for (const order of [['u1', 'u2', 'u3'], ['u1', 'u3', 'u2'], ['u2', 'u3', 'u1'], ['u3', 'u1', 'u2']]) {
  test(`undo of a scout's changes in the order ${order.join(', ')} puts every note back in its place`, async () => {
    const w = world({ keeper: EDITOR })
    await runToEnd(w, 'keeper', REPORT)
    for (const id of order) expect(await orgMemTool(w.host, { action: 'undo', which: id })).toContain(`Undid ${id}`)
    expect(memLines(w)).toEqual(NOTES)
  })
}

// T-2155: a note whose earlier neighbour is still removed goes back where that neighbour would go
const N5 = '- 2026-12-05 [tests] Give slow host tests a set timeout.'
for (const order of [['u1', 'u3', 'u2'], ['u3', 'u1', 'u2'], ['u2', 'u1', 'u3']]) {
  test(`undo of three removed neighbours in the order ${order.join(', ')} gives back all five notes in order`, async () => {
    const w = world({ keeper: EDITOR })
    const five = [...NOTES, N5]
    w.files.set(MEM, `${five.join('\n')}\n`)
    await runToEnd(w, 'keeper', 'Three are gone.\n\norg-mem changes:\n- remove #2\n- remove #3\n- remove #4\n')
    expect(memLines(w)).toEqual([N1, N5])
    for (const id of order) expect(await orgMemTool(w.host, { action: 'undo', which: id })).toContain(`Undid ${id}`)
    expect(memLines(w)).toEqual(five)
  })
}

test('a still-removed neighbour is placed by its newest remove, not a stale one from an earlier run', async () => {
  const w = world({ keeper: EDITOR })
  await runToEnd(w, 'keeper', 'One gone.\n\norg-mem changes:\n- remove #2\n')
  const order = [N1, N3, N2, N4]
  w.files.set(MEM, `${order.join('\n')}\n`)
  await runToEnd(w, 'keeper', 'Two gone.\n\norg-mem changes:\n- remove #3\n- remove #4\n')
  expect(memLines(w)).toEqual([N1, N3])
  for (const id of ['u3', 'u2']) expect(await orgMemTool(w.host, { action: 'undo', which: id })).toContain(`Undid ${id}`)
  expect(memLines(w)).toEqual(order)
})

test('undo of two removed neighbours, oldest first, keeps their order', async () => {
  const w = world({ keeper: EDITOR })
  await runToEnd(w, 'keeper', 'Both are gone.\n\norg-mem changes:\n- remove #1\n- remove #2\n')
  expect(memLines(w)).toEqual([N3, N4])
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('Undid u1')
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u2' })).toContain('Undid u2')
  expect(memLines(w)).toEqual(NOTES)
})

test('a scout without `orgmem: edit` changes nothing in org-mem, whatever its report says', async () => {
  const w = world({ plain: PLAIN })
  expect(parseScout('plain', PLAIN)!.orgmem).toBeUndefined()
  const { told, prompt } = await runToEnd(w, 'plain', REPORT)
  expect(prompt).not.toContain('org-mem changes:')
  expect(memLines(w)).toEqual(NOTES)
  expect(w.files.has(UNDO)).toBe(false)
  expect(told).not.toContain('Org-mem:')
})

test('a note changed after the scout started is skipped and reported; the others still apply by their text', async () => {
  const w = world({ keeper: EDITOR })
  // meanwhile the lead removes note #1 and changes note #3: the scout's #2 is now the first line, its #3 is gone
  const { told } = await runToEnd(w, 'keeper', REPORT, async () => {
    await orgMemTool(w.host, { action: 'remove', which: 1 })
    await orgMemTool(w.host, { action: 'replace', which: 2, note: 'Test repos commit with git commit --no-verify: the hook is slow.' })
  })
  const lines = memLines(w)
  expect(lines.length).toBe(3)
  expect(lines[0]).toContain('Bun probes in /tmp import worktree src/ by path; import app/workers.ts first.')
  expect(lines[1]).toContain('Test repos commit with git commit --no-verify: the hook is slow.')
  expect(lines[2]).toBe(N4)
  expect(told).toContain('skipped: #1 "Run the old webview spec before every release, by hand." (changed since it started), #3 "Test repos commit with --no-verify." (changed since it started)')
  expect(told).toContain('replaced #2 "Bun probes import worktree src/ by path."')
})

test("a scout's block is read only from its last heading, with the lead's limits still applied", async () => {
  expect(parseOrgMemChanges('org-mem changes:\n- remove #1\n\nMore text.\n\n**Org-mem changes:**\n- remove #4\n- replace #2 with “x y”\n- add "new"\nafter')).toEqual([
    { action: 'remove', n: 4 },
    { action: 'replace', n: 2, text: 'x y' },
  ])
  const w = world({ keeper: EDITOR })
  const long = `- replace #2 with "${'x'.repeat(140)}"`
  const { told } = await runToEnd(w, 'keeper', `Long one.\n\norg-mem changes:\n${long}\n- replace #3 with "Never pkill: stop only the pid you started."\n`)
  expect(memLines(w)).toEqual(NOTES)
  expect(told).toContain('skipped: #2')
  expect(told).toContain('#3')
  expect(told).toContain('changed nothing in org-mem')
})

// T-2145: a fenced block, CRLF line ends and `remove 12` are read; a list line it cannot read is reported to the lead, not dropped silently
test('"org-mem changes:" in a ``` fence right under its heading is applied', async () => {
  const w = world({ keeper: EDITOR })
  const { told } = await runToEnd(w, 'keeper', 'Done.\n\norg-mem changes:\n```\n- remove #1\n- replace #2 with "Bun probes in /tmp import src/ by path."\n```\n')
  expect(memLines(w).length).toBe(3)
  expect(memLines(w)[0]).toContain('Bun probes in /tmp import src/ by path.')
  expect(told).toContain('removed #1')
  expect(told).not.toContain('not understood')
})

test('"org-mem changes:" with CRLF line ends and `remove 12` without # is applied', async () => {
  const w = world({ keeper: EDITOR })
  const { told } = await runToEnd(w, 'keeper', 'Done.\r\n\r\norg-mem changes:\r\n- remove 1\r\n- replace #2 with "Bun probes in /tmp import src/ by path."\r\n- remove #3\r\n')
  expect(memLines(w).length).toBe(2)
  expect(memLines(w)[0]).toContain('Bun probes in /tmp import src/ by path.')
  expect(memLines(w)[1]).toBe(N4)
  expect(told).toContain('removed #1')
  expect(told).toContain('removed #3')
  expect(parseOrgMemChanges('org-mem changes:\n- remove 12\n- `remove note 7`')).toEqual([{ action: 'remove', n: 12 }, { action: 'remove', n: 7 }])
})

test('a list line the block cannot read is not applied, and the lead hears it was not understood', async () => {
  const w = world({ keeper: EDITOR })
  const { told } = await runToEnd(w, 'keeper', 'Done.\n\norg-mem changes:\n- remove #1\n- replace #2 with new text\n')
  expect(memLines(w)).toEqual([N2, N3, N4])
  expect(told).toContain('removed #1')
  expect(told).toContain('org-mem changes: 1 line not understood, not applied: "replace #2 with new text"')
  // only unreadable lines: nothing applied, still told, long lines cut short
  const w2 = world({ keeper: EDITOR })
  const r = await runToEnd(w2, 'keeper', `org-mem changes:\n- replace #45 with new text\n- wipe ${'x'.repeat(500)}\n`)
  expect(memLines(w2)).toEqual(NOTES)
  const line = r.told.split('\n').find(l => l.startsWith('org-mem changes: 2 lines'))!
  expect(line).toContain('"replace #45 with new text", "wipe x')
  expect(line).not.toContain('x'.repeat(100))
  expect(line.length < 400).toBe(true)
})

test('a remove line takes a short list of numbers or one number with a reason; any other remove line is not understood', () => {
  const rm = (...ns: number[]) => ns.map(n => ({ action: 'remove', n }))
  const read = (line: string) => readOrgMemChanges(`org-mem changes:\n${line}\n`)
  for (const line of ['- remove #12, #13', '- remove #12 and #13', '- remove #12 #13', '- remove 12, 13', '- remove 12 and 13', '- remove notes #12, #13 — both stale'])
    expect(read(line)).toEqual({ found: true, changes: rm(12, 13), unread: [], dropped: [] })
  for (const line of ['- remove #12 — same as #32', '- remove 12', '- remove #12 (stale)', '- remove #12: stale', '- remove #12 - stale', '- remove #12 – stale'])
    expect(read(line)).toEqual({ found: true, changes: rm(12), unread: [], dropped: [] })
  for (const line of ['- remove 3 stale notes', '- remove #12 because old', '- remove #12, stale', '- remove #0, #3'])
    expect(read(line)).toEqual({ found: true, changes: [], unread: [line.slice(2)], dropped: [] })
  expect(read('- remove #1, #2, #1, #3').changes).toEqual(rm(1, 2, 3))
  expect(read('- remove #1, #2, #1, #3').dropped).toEqual([{ line: 'remove #1', reason: 'note #1 already changed in this block' }])
})

// T-2150: changes past the 10 limit and later changes to a note already changed are reported to the lead, not dropped silently
test('a block of 12 removes and a replace of a removed note applies 10, and the lead hears which were not applied and why', async () => {
  const w = world({ keeper: EDITOR })
  const many = Array.from({ length: 13 }, (_, i) => `- 2026-12-${String(i + 10)} [tests] Filler note number ${i + 1}.`)
  w.files.set(MEM, `${many.join('\n')}\n`)
  const block = [...Array.from({ length: 12 }, (_, i) => `- remove #${i + 1}`), '- replace #3 with "Filler three, again."'].join('\n')
  const { told, prompt } = await runToEnd(w, 'keeper', `Tidy.\n\norg-mem changes:\n${block}\n`)
  expect(prompt).toContain('At most 10 changes a run, and one change per note')
  expect(memLines(w)).toEqual(many.slice(10))
  expect(told).toContain('removed #10')
  expect(told).not.toContain('removed #11')
  const line = told.split('\n').find(l => l.startsWith('org-mem changes: 3 not applied:'))!
  expect(line).toContain('"remove #11" (over the 10-change limit)')
  expect(line).toContain('"remove #12" (over the 10-change limit)')
  expect(line).toContain('"replace #3 with "Filler three, again."" (note #3 already changed in this block)')
})

// T-2146: undo refuses rather than overwrite or duplicate a note, and a run that did not end with an answer changes nothing
const NEW2 = 'Bun probes in /tmp import worktree src/ by path; import app/workers.ts first.'
const undoOpen = (w: ReturnType<typeof world>, id: string) => (JSON.parse(w.files.get(UNDO)!) as { id: string; undone?: true }[]).some(e => e.id === id && !e.undone)

test('undo of a replace whose new text the lead changed since is refused and leaves org-mem and the undo log as they are', async () => {
  const w = world({ keeper: EDITOR })
  await runToEnd(w, 'keeper', REPORT)
  expect(memLines(w)[0]).toContain(NEW2)
  await orgMemTool(w.host, { action: 'replace', which: 1, note: 'Bun probes import src/ by path; the lead says so.' })
  const before = w.files.get(MEM)
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u2' })).toContain('no longer in org-mem')
  expect(w.files.get(MEM)).toBe(before)
  expect(undoOpen(w, 'u2')).toBe(true)
})

test('undo of a remove when org-mem is full is refused and the note is not put back', async () => {
  const w = world({ keeper: EDITOR })
  await runToEnd(w, 'keeper', REPORT)
  const full = Array.from({ length: ORG_MEM_MAX_LINES }, (_, i) => `- 2026-12-10 [tests] Filler note number ${i + 1}.`)
  w.files.set(MEM, `${full.join('\n')}\n`)
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('org-mem is full')
  expect(memLines(w).length).toBe(ORG_MEM_MAX_LINES)
  expect(memLines(w).some(l => l.includes(text(N1)))).toBe(false)
  expect(undoOpen(w, 'u1')).toBe(true)
})

test('undo of a remove whose text was already added back by hand is refused, with no duplicate line', async () => {
  const w = world({ keeper: EDITOR })
  await runToEnd(w, 'keeper', REPORT)
  w.files.set(MEM, `${[N1, ...memLines(w)].join('\n')}\n`)
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('is already in org-mem')
  expect(memLines(w).filter(l => l.includes(text(N1))).length).toBe(1)
  expect(memLines(w).length).toBe(3)
})

for (const [how, end] of [['was stopped', true], ['ended on an error', { reason: 'error', error: 'API error' }]] as const) {
  test(`an \`orgmem: edit\` scout run that ${how} applies no "org-mem changes:" block and tells the lead nothing of org-mem`, async () => {
    const w = world({ keeper: EDITOR })
    const { told } = await runToEnd(w, 'keeper', REPORT, undefined, end)
    expect(memLines(w)).toEqual(NOTES)
    expect(w.files.has(UNDO)).toBe(false)
    expect(told).not.toContain('Org-mem:')
  })
}

// T-2151: a save that fails partway keeps the undo entries of the changes already made, and the lead hears what was applied
test('a save into org-mem that fails on the second change keeps u1 in the undo log, and the lead hears what was applied and skipped', async () => {
  const w = world({ keeper: EDITOR })
  let saves = 0
  w.fail.mv = to => (to === MEM && ++saves === 2 ? 'disk full' : undefined)
  const { told } = await runToEnd(w, 'keeper', REPORT)
  expect(memLines(w)).toEqual([N2, N3, N4])
  expect(told).toContain('Org-mem: keeper removed #1 "Run the old webview spec before every release, by hand." [undo u1]')
  expect(told).toContain('skipped: #2 "Bun probes import worktree src/ by path." (couldn\'t save: the organizational memory (org-mem): disk full), #3 (not tried after a failed save)')
  expect(told).not.toContain('changed nothing')
  expect(told).not.toContain('skipped: all')
  const log = JSON.parse(w.files.get(UNDO)!) as { id: string }[]
  expect(log.map(e => e.id)).toEqual(['u1'])
  expect(await orgMemTool(w.host, { action: 'undo', which: 'u1' })).toContain('Undid u1')
  expect(memLines(w)).toEqual(NOTES)
  expect(w.files.get(details(N1))).toBe('The spec was src/hosts/vscode/old.spec.ts.\n')
})

test('only the undo log save failing still tells the lead the applied changes and that the undo log could not be saved', async () => {
  const w = world({ keeper: EDITOR })
  w.fail.mv = to => (to === UNDO ? 'read-only file system' : undefined)
  const { told } = await runToEnd(w, 'keeper', REPORT)
  expect(memLines(w).length).toBe(2)
  expect(told).toContain('Org-mem: keeper removed #1')
  expect(told).toContain('replaced #2')
  expect(told).toContain('removed #3')
  expect(told).toContain("skipped: undo log couldn't be saved: org-mem's undo log: read-only file system")
  expect(w.files.has(UNDO)).toBe(false)
})

// T-2157: an undo log that can't be read is never written over (its ids would start again at u1), and the lead is told
for (const [how, bad] of [['is not JSON', '{not json'], ['is not a list', '{"id":"u1"}']] as const) {
  test(`an undo log that ${how} stops a scout's org-mem changes, is left as it is, and undo says it can't be read`, async () => {
    const w = world({ keeper: EDITOR })
    w.files.set(UNDO, bad)
    const { told } = await runToEnd(w, 'keeper', 'Drop it.\n\norg-mem changes:\n- remove #1\n')
    expect(memLines(w)).toEqual(NOTES)
    expect(w.files.get(UNDO)).toBe(bad)
    expect(w.files.get(details(N1))).toBe('The spec was src/hosts/vscode/old.spec.ts.\n')
    expect(told).toContain("skipped: all 1 (.symcc/org-mem-undo.json can't be read: ")
    expect(told).toContain('fix or delete it)')
    for (const which of ['u1', undefined]) {
      const said = await orgMemTool(w.host, { action: 'undo', which })
      expect(said).toContain("undo log .symcc/org-mem-undo.json can't be read")
      expect(said).not.toContain('No change')
    }
    expect(w.files.get(UNDO)).toBe(bad)
  })
}

test("an undo log that can't be read (a read error, not a missing file) is not written over", async () => {
  const w = world({ keeper: EDITOR })
  w.files.set(UNDO, '[]')
  const read = w.host.fs.read
  w.host.fs.read = async (p: string) => {
    if (p === UNDO) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    return read(p)
  }
  const { told } = await runToEnd(w, 'keeper', 'Drop it.\n\norg-mem changes:\n- remove #1\n')
  expect(memLines(w)).toEqual(NOTES)
  expect(w.files.get(UNDO)).toBe('[]')
  expect(told).toContain("all 1 (.symcc/org-mem-undo.json can't be read: EACCES")
})

test("with no undo log (ENOENT) a scout's change is applied and u1 is made", async () => {
  const w = world({ keeper: EDITOR })
  const read = w.host.fs.read
  w.host.fs.read = async (p: string) => {
    if (p === UNDO) throw Object.assign(new Error(`ENOENT: no such file, open '${p}'`), { code: 'ENOENT' })
    return read(p)
  }
  expect(w.files.has(UNDO)).toBe(false)
  const { told } = await runToEnd(w, 'keeper', 'Drop it.\n\norg-mem changes:\n- remove #1\n')
  expect(memLines(w)).toEqual([N2, N3, N4])
  expect(told).toContain('[undo u1]')
  expect((JSON.parse(w.files.get(UNDO)!) as { id: string }[]).map(e => e.id)).toEqual(['u1'])
})
