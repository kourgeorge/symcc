// T-2051 (replaces T-2015's owner.md): the lead's rules (<board folder>/.symcc/lead.md: "Decide on your own", "Always
// ask", "How to work") go at the end of the lead's guide on every host (leadGuideText), read fresh each time; a missing
// file adds nothing; a long one is cut with a note; a multi-project board uses the board folder's file; owner.md is
// never read. Workers, checkers and scouts never get it. T-2052: the lead's rules tool lists and changes it, and keeps
// each change in .symcc/lead-rules-history.jsonl.
import { expect } from 'claude-code/testing'
import { emptyBoard, type Board } from '../engine/board'
import { S, toolName } from '../engine/app/state'
import { leadGuideText, sessionStart } from '../engine/app/symcc'
import { leadGuide, manual } from '../engine/app/manual'
import { runTool, TOOLS } from '../engine/app/tools'
import { saveBoard } from '../engine/app/store'
import { LEAD_RULES_MAX_CHARS, LEAD_RULES_PARTS, leadRulesCutNote, leadRulesHeading, leadRulesSection } from '../engine/core/lead-rules'
import { damGuideCore } from '../engine/core/dam'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'
const FILE = `${ROOT}/.symcc/lead.md`
const OLD_FILE = `${ROOT}/.symcc/owner.md`
const HEADING_START = '### Your rules (from .symcc/lead.md;'
const RULES = '## Decide on your own\n- When a worker asks for more time, give +30 min.\n\n## Always ask\n- Releases.\n\n## How to work\n- Short answers, no tables.\n'

async function lead(board: Board = emptyBoard()) {
  S.root = ROOT
  const files = new Map<string, string>()
  const w = fakeHost({
    fs: memoryFs(files),
    env: async () => undefined,
    session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT },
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
  })
  await saveBoard(w.host, board)
  await sessionStart(w.host)
  return { ...w, files, guide: async () => (await leadGuideText(w.host)) ?? '' }
}

test("T-2051: the lead's guide ends with its rules from .symcc/lead.md under one heading naming the three parts, read fresh each time", async () => {
  const heading = leadRulesHeading('.symcc')
  expect(heading.startsWith(HEADING_START)).toBe(true)
  expect([...LEAD_RULES_PARTS]).toEqual(['Decide on your own', 'Always ask', 'How to work'])
  for (const part of LEAD_RULES_PARTS) expect(heading).toContain(`"${part}": `)
  expect(heading).toContain('do it without asking')
  expect(heading).toContain('even in auto mode or where this guide says you may decide')
  const w = await lead()
  w.files.set(FILE, RULES)
  const guide = await w.guide()
  expect(guide).toContain(`${heading}\n\n${RULES.trim()}`)
  expect(guide.startsWith(leadGuide(w.host.features))).toBe(true)
  expect(guide.split(HEADING_START).length).toBe(2)
  // an edit counts from the next guide; an empty or removed file adds nothing
  w.files.set(FILE, '## How to work\n- Plain words only.\n')
  expect(await w.guide()).toContain(`${heading}\n\n## How to work\n- Plain words only.`)
  expect(await w.guide()).not.toContain('give +30 min')
  w.files.set(FILE, ' \n\n')
  expect(await w.guide()).not.toContain(HEADING_START)
  w.files.delete(FILE)
  expect(await w.guide()).not.toContain(HEADING_START)
})

test('T-2051: owner.md is never read: alone it adds nothing, and next to lead.md only lead.md is in the guide', async () => {
  const w = await lead()
  const plain = await w.guide()
  w.files.set(OLD_FILE, '## Replies\n- OLD-OWNER-LINE: long answers.\n')
  expect(await w.guide()).toBe(plain)
  w.files.set(FILE, RULES)
  const guide = await w.guide()
  expect(guide).toContain(RULES.trim())
  expect(guide).not.toContain('OLD-OWNER-LINE')
  expect(guide).not.toContain("The owner's preferences (from")
})

test('T-2051: a missing or unreadable lead.md adds nothing to the guide, and the guide is still built', async () => {
  const w = await lead()
  const plain = await w.guide()
  expect(plain).toContain('you are the lead')
  expect(plain).not.toContain(HEADING_START)
  w.files.set(FILE, RULES)
  const fs = w.host.fs as { read: (p: string) => Promise<string> }
  const read = fs.read
  fs.read = async p => (p === FILE ? Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })) : read(p))
  expect(await w.guide()).toBe(plain)
})

test('T-2051: an over-long lead.md is cut at 4,000 characters with a note naming the file, never silently', async () => {
  expect(LEAD_RULES_MAX_CHARS).toBe(4000)
  const lines = ['## Decide on your own', ...Array.from({ length: 80 }, (_, i) => `- Rule ${i}: ${'x'.repeat(80)}`)]
  const w = await lead()
  w.files.set(FILE, lines.join('\n'))
  const guide = await w.guide()
  const heading = leadRulesHeading('.symcc')
  const section = guide.slice(guide.indexOf(heading))
  expect(section).toContain('- Rule 0: ')
  expect(section).not.toContain('- Rule 79: ')
  expect(section.trimEnd().endsWith('(cut: the rest is in .symcc/lead.md)')).toBe(true)
  const shown = section.slice(heading.length).replace('(cut: the rest is in .symcc/lead.md)', '').trim()
  expect(shown.length <= LEAD_RULES_MAX_CHARS).toBe(true)
  expect(shown.length > LEAD_RULES_MAX_CHARS - 200).toBe(true)
  // cut on a whole line
  expect(lines).toContain(shown.split('\n').at(-1)!)
  // one long line with no breaks is cut at the limit, and an emoji is never split in two
  const long = leadRulesSection(`${'a'.repeat(LEAD_RULES_MAX_CHARS - 1)}😀 and more`, '.symcc')
  expect(long.endsWith(`\n${leadRulesCutNote('.symcc')}`)).toBe(true)
  expect(long).not.toContain('😀')
  expect(long).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  // at the limit exactly: whole, no note
  expect(leadRulesSection('b'.repeat(LEAD_RULES_MAX_CHARS), '.symcc')).not.toContain('(cut:')
})

test("T-2051: on a board with several projects the board folder's lead.md is the one in the guide, not a project's", async () => {
  const w = await lead({ ...emptyBoard(), projects: { api: { path: '/elsewhere/api' } } } as Board)
  w.files.set('/elsewhere/api/.symcc/lead.md', '- Only the api repo says this.\n')
  expect(await w.guide()).not.toContain(HEADING_START)
  w.files.set(FILE, RULES)
  const guide = await w.guide()
  expect(guide).toContain(`${leadRulesHeading('.symcc')}\n\n${RULES.trim()}`)
  expect(guide).not.toContain('Only the api repo says this.')
})

test("T-2051: the lead's guide says \"Decide on your own\" rules replace asking and \"Always ask\" rules override deciding; org-reflection rules are asked Apply / Skip; the DAM core names the file", () => {
  const g = leadGuide()
  expect(g).not.toContain('owner.md')
  expect(g).toContain('Your rules are in .symcc/lead.md (short lines under three headings: "Decide on your own", "Always ask", "How to work"')
  expect(g).toContain('never workers, checkers or scouts')
  expect(g).toContain('A "Decide on your own" rule replaces asking: it counts as the owner having already clearly answered')
  expect(g).toContain('act on it and tell the owner in one line which rule you used')
  expect(g).toContain('An "Always ask" rule overrides deciding: ask the owner about it every time, even in auto mode and where this guide says you may decide yourself')
  expect(g).toContain('"Lead rules" section of an org-reflection report is a proposal: ask the owner Apply / Skip')
  expect(g).toContain(`add only the applied ones with ${toolName('rules')} (action add under the part it names`)
  expect(g).toContain(`only with ${toolName('rules')}, never by editing .symcc/lead.md by hand`)
  const dam = damGuideCore('symcc')
  expect(dam).toContain('.symcc/lead.md')
  expect(dam).not.toContain('owner.md')
})

// T-2052: the lead's rules tool (app/lead-rules.ts) lists and changes lead.md and keeps each change in lead-rules-history.jsonl.
const HISTORY = `${ROOT}/.symcc/lead-rules-history.jsonl`
const rules = (w: Awaited<ReturnType<typeof lead>>, a: Record<string, unknown>) => runTool(w.host, 'rules', a)
const changes = (w: Awaited<ReturnType<typeof lead>>) => (w.files.get(HISTORY) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l) as Record<string, string>)
/** Each part's lines (headings left out), so a test sees which rules are under which heading. */
function parts(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  let at = ''
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) out[(at = line.slice(3).trim())] = []
    else if (at && line.trim()) out[at]!.push(line)
  }
  return out
}

test('T-2052: rules add puts the rule under its part and keeps the other parts; each add writes one history line', async () => {
  const w = await lead()
  w.files.set(FILE, `Preamble the owner wrote.\n\n${RULES}`)
  expect(await rules(w, { action: 'add', part: 'Always ask', text: 'Deleting a branch.', reason: 'from Q-468' })).toContain('Added to .symcc/lead.md under "Always ask": "Deleting a branch."')
  const text = w.files.get(FILE)!
  expect(text.startsWith('Preamble the owner wrote.\n')).toBe(true)
  expect(parts(text)).toEqual({
    'Decide on your own': ['- When a worker asks for more time, give +30 min.'],
    'Always ask': ['- Releases.', '- Deleting a branch.'],
    'How to work': ['- Short answers, no tables.'],
  })
  expect(changes(w).length).toBe(1)
  const c = changes(w)[0]!
  expect([c.action, c.part, c.new, c.reason, c.old]).toEqual(['add', 'Always ask', 'Deleting a branch.', 'from Q-468', undefined])
  expect(Number.isNaN(Date.parse(c.at!))).toBe(false)
  // a part whose heading is missing gets one, in the three parts' order; an empty file gets its first part
  w.files.set(FILE, '## Decide on your own\n- A.\n\n## How to work\n- C.\n')
  await rules(w, { action: 'add', part: 'Always ask', text: 'B.' })
  expect(Object.keys(parts(w.files.get(FILE)!))).toEqual(['Decide on your own', 'Always ask', 'How to work'])
  expect(parts(w.files.get(FILE)!)['Always ask']).toEqual(['- B.'])
  w.files.delete(FILE)
  await rules(w, { action: 'add', part: 'How to work', text: 'Plain words.' })
  expect(w.files.get(FILE)).toBe('## How to work\n- Plain words.\n')
  expect(changes(w).length).toBe(3)
  // a part that isn't one of the three changes nothing
  expect(await rules(w, { action: 'add', part: 'Sometimes', text: 'X.' })).toContain('Not added: part must be one of')
  expect(changes(w).length).toBe(3)
})

test('T-2052: rules add refuses a rule that repeats one already there (any part, other case or spacing) and writes no history', async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  for (const [part, text] of [['Always ask', 'Releases.'], ['How to work', '  short answers,   NO tables. '], ['Decide on your own', '- When a worker asks for more time, give +30 min.']] as const) {
    const said = await rules(w, { action: 'add', part, text })
    expect(said.startsWith('Not added:')).toBe(true)
    expect(said).toContain('it repeats rule')
  }
  expect(w.files.get(FILE)).toBe(RULES)
  expect(w.files.has(HISTORY)).toBe(false)
})

test('T-2052: rules remove takes out a rule by its number or text and keeps the other parts; one history line each', async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  const list = await rules(w, {})
  expect(list).toContain('1. When a worker asks for more time, give +30 min.')
  expect(list).toContain('2. Releases.')
  expect(list).toContain('3. Short answers, no tables.')
  expect(list.indexOf('Decide on your own') < list.indexOf('1.') && list.indexOf('Always ask') < list.indexOf('2.')).toBe(true)
  expect(await rules(w, { action: 'remove', which: '2', reason: 'the owner said so' })).toContain('Removed from .symcc/lead.md ("Always ask"): "Releases."')
  expect(parts(w.files.get(FILE)!)).toEqual({ 'Decide on your own': ['- When a worker asks for more time, give +30 min.'], 'Always ask': [], 'How to work': ['- Short answers, no tables.'] })
  await rules(w, { action: 'remove', which: 'Short answers, no tables.' })
  expect(parts(w.files.get(FILE)!)['How to work']).toEqual([])
  expect(parts(w.files.get(FILE)!)['Decide on your own']).toEqual(['- When a worker asks for more time, give +30 min.'])
  expect(changes(w).map(c => [c.action, c.part, c.old, c.reason])).toEqual([['remove', 'Always ask', 'Releases.', 'the owner said so'], ['remove', 'How to work', 'Short answers, no tables.', undefined]])
  // a rule that isn't there changes nothing and writes no history
  expect(await rules(w, { action: 'remove', which: '9' })).toContain('Nothing removed:')
  expect(await rules(w, { action: 'remove', which: 'Never there.' })).toContain('Nothing removed:')
  expect(changes(w).length).toBe(2)
})

test('T-2052: rules replace changes a rule in place or moves it to another part; refuses a repeat; one history line each', async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  expect(await rules(w, { action: 'replace', which: '1', by: 'When a worker asks for more time, give +45 min.', reason: 'org-reflection: +30 min in 21 of 21' })).toContain('"When a worker asks for more time, give +30 min." is now "When a worker asks for more time, give +45 min." under "Decide on your own"')
  expect(parts(w.files.get(FILE)!)).toEqual({
    'Decide on your own': ['- When a worker asks for more time, give +45 min.'],
    'Always ask': ['- Releases.'],
    'How to work': ['- Short answers, no tables.'],
  })
  expect(await rules(w, { action: 'replace', which: 'Releases.', by: 'Releases and tags.', part: 'Decide on your own' })).toContain('moved from "Always ask" to "Decide on your own"')
  expect(parts(w.files.get(FILE)!)).toEqual({
    'Decide on your own': ['- When a worker asks for more time, give +45 min.', '- Releases and tags.'],
    'Always ask': [],
    'How to work': ['- Short answers, no tables.'],
  })
  // the new text repeating another rule is refused, the file and history unchanged
  const before = w.files.get(FILE)
  expect(await rules(w, { action: 'replace', which: '3', by: 'releases and tags.' })).toContain('Not replaced:')
  expect(w.files.get(FILE)).toBe(before)
  const c = changes(w)
  expect(c.length).toBe(2)
  expect([c[0]!.action, c[0]!.part, c[0]!.old, c[0]!.new, c[0]!.reason, c[0]!.from]).toEqual(['replace', 'Decide on your own', 'When a worker asks for more time, give +30 min.', 'When a worker asks for more time, give +45 min.', 'org-reflection: +30 min in 21 of 21', undefined])
  expect([c[1]!.from, c[1]!.part, c[1]!.old, c[1]!.new]).toEqual(['Always ask', 'Decide on your own', 'Releases.', 'Releases and tags.'])
})

test('T-2052: rules history lists the changes newest first, with part, old and new text and reason; limit keeps the latest', async () => {
  const w = await lead()
  expect(await rules(w, { action: 'history' })).toContain('No rule changes yet')
  await rules(w, { action: 'add', part: 'Always ask', text: 'Releases.', reason: 'from Q-468' })
  await rules(w, { action: 'add', part: 'How to work', text: 'Short answers.' })
  await rules(w, { action: 'replace', which: 'Short answers.', by: 'Short answers, no tables.' })
  await rules(w, { action: 'remove', which: 'Releases.' })
  const h = (await rules(w, { action: 'history' })).split('\n')
  expect(h[0]).toBe('The latest 4 of 4 rule changes, newest first (.symcc/lead-rules-history.jsonl):')
  expect(h.slice(1).map(l => l.replace(/^\S+ \S+ UTC /, ''))).toEqual([
    'remove [Always ask] "Releases."',
    'replace [How to work] "Short answers." → "Short answers, no tables."',
    'add [How to work] "Short answers."',
    'add [Always ask] "Releases." (reason: from Q-468)',
  ])
  const two = (await rules(w, { action: 'history', limit: 2 })).split('\n')
  expect(two.length).toBe(3)
  expect(two[1]).toContain('remove [Always ask]')
  expect(two[2]).toContain('replace [How to work]')
  expect(changes(w).length).toBe(4)
})

test("T-2052: rules is a lead tool on every host (in TOOLS, not an agent's), and says to change rules only on the owner's word or an applied org-reflection proposal", () => {
  const t = TOOLS().find(x => x.name === 'rules')!
  expect(t.description).toContain("Change a rule only on the owner's word")
  expect(t.description).toContain('or an org-reflection proposal the owner applied')
  expect(t.description).toContain('.symcc/lead-rules-history.jsonl')
  expect(t.description).toContain('"from Q-468"')
  expect(t.description).toContain('"org-reflection: +30 min in 21 of 21"')
  expect(JSON.stringify(t.inputSchema)).toContain('"enum":["list","add","remove","replace","history"]')
  expect(manual('lead')).toContain('rules lists and changes the lead\'s rules in .symcc/lead.md')
})

// T-2070: a rule is a repeat only with the same words as one there (case, spacing and punctuation left out), so a
// longer or narrower rule (an exception) is added; and the tool's guards against a lead.md or history it can't read.
test('T-2070: rules add takes an exception (a longer or narrower rule), in the same part or another; the same words are still refused', async () => {
  const w = await lead()
  const base = '## Decide on your own\n- Give workers +30 min when they ask for more time.\n\n## Always ask\n- Releases.\n\n## How to work\n- Short answers, no tables.\n'
  w.files.set(FILE, base)
  const exceptions = [
    ['Always ask', 'Give workers +30 min when they ask for more time on a security task.'],
    ['Decide on your own', 'Releases, but decide a patch release when every test set passes.'],
    ['How to work', 'Short answers, no tables, but a table when the owner asks to compare options.'],
  ] as const
  for (const [part, text] of exceptions) expect(await rules(w, { action: 'add', part, text })).toContain(`Added to .symcc/lead.md under "${part}": "${text}".`)
  expect(parts(w.files.get(FILE)!)).toEqual({
    'Decide on your own': ['- Give workers +30 min when they ask for more time.', `- ${exceptions[1][1]}`],
    'Always ask': ['- Releases.', `- ${exceptions[0][1]}`],
    'How to work': ['- Short answers, no tables.', `- ${exceptions[2][1]}`],
  })
  expect(changes(w).map(c => [c.action, c.part, c.new])).toEqual(exceptions.map(([p, t]) => ['add', p, t]))
  // a shorter rule held in a longer one is also not a repeat
  expect(await rules(w, { action: 'add', part: 'How to work', text: 'Short answers.' })).toContain('Added to')
  // the same words in another part, other case, spacing or punctuation: refused, nothing written
  const before = w.files.get(FILE)
  for (const [part, text] of [['How to work', 'give workers +30 min when they ask for more time'], ['Always ask', 'RELEASES'], ['Decide on your own', '  short   answers - no tables!! ']] as const) {
    const said = await rules(w, { action: 'add', part, text })
    expect(said.startsWith('Not added:')).toBe(true)
    expect(said).toContain('it repeats rule')
  }
  expect(w.files.get(FILE)).toBe(before)
  expect(changes(w).length).toBe(4)
  // replace: an exception is allowed, the same words as another rule are refused
  expect(await rules(w, { action: 'replace', which: 'Short answers.', by: 'Short answers in chat.' })).toContain('is now "Short answers in chat."')
  expect(await rules(w, { action: 'replace', which: 'Short answers in chat.', by: 'releases' })).toContain('Not replaced: the new text repeats rule')
  // the tool's description says the same rule
  const t = TOOLS().find(x => x.name === 'rules')!
  expect(t.description).toContain('one with the same words as a rule already there (letter case, spacing and punctuation left out), in any part, is refused')
  expect(t.description).toContain('a longer or narrower rule, such as an exception')
})

const eacces = () => Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
type Fs = { read: (p: string) => Promise<string>; write: (p: string, t: string) => Promise<void>; exists: (p: string) => Promise<boolean> }

test("T-2070: lead.md that can't be read: add, remove and replace change nothing and write no history; list shows no rules", async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  const fs = w.host.fs as Fs
  const read = fs.read
  fs.read = async p => (p === FILE ? eacces() : read(p))
  for (const a of [{ action: 'add', part: 'Always ask', text: 'Deleting a branch.' }, { action: 'remove', which: '1' }, { action: 'replace', which: '1', by: 'Something else.' }]) {
    const said = await rules(w, a)
    expect(said.startsWith('Nothing changed: .symcc/lead.md can\'t be read')).toBe(true)
  }
  expect(w.files.get(FILE)).toBe(RULES)
  expect(w.files.has(HISTORY)).toBe(false)
  const list = await rules(w, {})
  expect(list).toContain("can't be read")
  expect(list).toContain('no rules shown')
  // once it reads again, the tool works
  fs.read = read
  expect(await rules(w, { action: 'add', part: 'Always ask', text: 'Deleting a branch.' })).toContain('Added to')
  expect(changes(w).length).toBe(1)
})

test("T-2070: a history file that can't be read is never written over: the rule is still changed, the answer says it wasn't kept", async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  const old = '{"at":"2026-12-01T10:00:00.000Z","action":"add","part":"Always ask","new":"Releases."}\nnot json'
  w.files.set(HISTORY, old)
  const fs = w.host.fs as Fs
  const read = fs.read
  fs.read = async p => (p === HISTORY ? eacces() : read(p))
  const said = await rules(w, { action: 'add', part: 'Always ask', text: 'Deleting a branch.' })
  expect(said).toContain('Added to .symcc/lead.md under "Always ask": "Deleting a branch."')
  expect(said).toContain("(not kept in .symcc/lead-rules-history.jsonl: it can't be read")
  expect(parts(w.files.get(FILE)!)['Always ask']).toEqual(['- Releases.', '- Deleting a branch.'])
  expect(w.files.get(HISTORY)).toBe(old)
  expect(await rules(w, { action: 'history' })).toContain("can't be read")
})

test('T-2070: a history write that fails: the rule is still added and the answer says it was not kept', async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  const fs = w.host.fs as Fs
  const write = fs.write
  fs.write = async (p, t) => (p.startsWith(HISTORY) ? Promise.reject(new Error('ENOSPC: no space left')) : write(p, t))
  const said = await rules(w, { action: 'add', part: 'How to work', text: 'Plain words.' })
  expect(said).toContain('Added to')
  expect(said).toContain('(not kept in .symcc/lead-rules-history.jsonl')
  expect(parts(w.files.get(FILE)!)['How to work']).toEqual(['- Short answers, no tables.', '- Plain words.'])
  expect(w.files.has(HISTORY)).toBe(false)
})

test("T-2070: a read error with no code while the file is there counts as can't be read: add is refused, the file unchanged", async () => {
  const w = await lead()
  w.files.set(FILE, RULES)
  const fs = w.host.fs as Fs
  const read = fs.read
  fs.read = async p => (p === FILE ? Promise.reject(new Error('something odd')) : read(p))
  expect(await fs.exists(FILE)).toBe(true)
  const said = await rules(w, { action: 'add', part: 'Always ask', text: 'Deleting a branch.' })
  expect(said.startsWith("Nothing changed: .symcc/lead.md can't be read")).toBe(true)
  expect(w.files.get(FILE)).toBe(RULES)
  expect(w.files.has(HISTORY)).toBe(false)
})
