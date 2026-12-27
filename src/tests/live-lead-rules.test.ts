// T-2053: the Live tab's Lead rules section, worked out once in core (core/live-lead-rules.ts) from .symcc/lead.md and
// .symcc/lead-rules-history.jsonl: the three parts with their rules, then the newest 5 changes with their date and
// reason; an empty file one line. The terminal boards (/symcc status, the panel the OpenCode TUI draws) draw it from the
// view's lead_rules; the rules tool puts a fresh one in the view.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'
import { emptyBoard } from '../engine/board'
import { S } from '../engine/app/state'
import { sessionStart } from '../engine/app/symcc'
import { saveBoard } from '../engine/app/store'
import { runTool } from '../engine/app/tools'
import { leadRulesNow } from '../engine/app/lead-rules'
import { LEAD_RULES_CHANGES_SHOWN, LEAD_RULES_LIVE_EMPTY, leadRulesIn, leadRulesLive, liveLeadRules, liveLeadRulesOf } from '../engine/core/live-lead-rules'
import { liveStatusText } from '../engine/core/live-text'
import { segText, LIVE_INDENT } from '../engine/core/live-seg'
import { textWidth } from '../engine/core/width'
import { panelLines, lineText, parseViewFile, viewFileText } from '../engine/board-view'
import { MEMORY_PAGE } from '../engine/board-view-live'
import { statusHeadings, statusSection } from './status-fixture'

const RULES = 'Some words the owner wrote.\n\n## Decide on your own\n- When a worker asks for more time, give +30 min.\n- Retry once on a test timeout.\n\n## Always ask\n- Releases.\n\n## How to work\n- Short answers, no tables.\n'
const change = (day: number, rest: Record<string, string>) => JSON.stringify({ at: `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z`, ...rest })
const HISTORY = [
  change(1, { action: 'add', part: 'Always ask', new: 'Releases.', reason: 'you said so' }),
  change(2, { action: 'add', part: 'How to work', new: 'Short answers.' }),
  change(3, { action: 'replace', part: 'How to work', old: 'Short answers.', new: 'Short answers, no tables.', reason: 'tables are hard to read' }),
  'not json',
  change(4, { action: 'add', part: 'Decide on your own', new: 'Retry once on a test timeout.' }),
  change(5, { action: 'remove', part: 'Always ask', old: 'Deleting a branch.', reason: 'it is fine now' }),
  change(6, { action: 'replace', from: 'Always ask', part: 'Decide on your own', old: 'More time.', new: 'When a worker asks for more time, give +30 min.' }),
].join('\n') + '\n'

test('T-2053: core builds the section from lead.md and its history: three parts in order with their rules, the newest 5 changes first with date and reason', () => {
  const x = leadRulesLive(RULES, HISTORY)
  expect(x.title).toBe('Lead rules')
  expect(x.empty).toBe('')
  expect(x.parts).toEqual([
    { name: 'Decide on your own', rules: ['When a worker asks for more time, give +30 min.', 'Retry once on a test timeout.'] },
    { name: 'Always ask', rules: ['Releases.'] },
    { name: 'How to work', rules: ['Short answers, no tables.'] },
  ])
  expect(LEAD_RULES_CHANGES_SHOWN).toBe(5)
  expect(x.changesLabel).toBe('Latest changes')
  expect(x.changes).toEqual([
    { date: '2026-12-06', what: 'moved from Always ask to Decide on your own: "More time." → "When a worker asks for more time, give +30 min."', reason: '' },
    { date: '2026-12-05', what: 'removed from Always ask: "Deleting a branch."', reason: 'it is fine now' },
    { date: '2026-12-04', what: 'added to Decide on your own: "Retry once on a test timeout."', reason: '' },
    { date: '2026-12-03', what: 'changed in How to work: "Short answers." → "Short answers, no tables."', reason: 'tables are hard to read' },
    { date: '2026-12-02', what: 'added to How to work: "Short answers."', reason: '' },
  ])
  // the date is the owner's local day: 12:00 UTC is the next day 14 hours east
  expect(leadRulesLive(RULES, HISTORY, 14 * 60).changes[0]!.date).toBe('2026-12-07')
  // a part with no rules says so
  const one = leadRulesLive('## Always ask\n- Releases.\n', '')
  expect(one.parts.map(p => p.rules.length)).toEqual([0, 1, 0])
  expect(one.none).toBe('(none yet)')
  expect(one.changes).toEqual([])
  // it survives the view file whole; something else there is no section
  expect(leadRulesIn(JSON.parse(JSON.stringify(x)))).toEqual(x)
  expect(leadRulesIn('x')).toBe(null)
  expect(leadRulesIn({ parts: 1 })).toBe(null)
})

test('T-2053: an empty or missing lead.md shows one line saying no rules yet and that the lead adds them when you say so', () => {
  for (const text of [null, '', ' \n\n', 'Only words, no part headings.\n']) {
    const x = leadRulesLive(text, null)
    expect(x.parts).toEqual([])
    expect(x.empty).toBe(LEAD_RULES_LIVE_EMPTY)
    expect(LEAD_RULES_LIVE_EMPTY).toBe('No rules yet: the lead adds them when you say so.')
    expect(liveLeadRules(x, 80).lines.map(segText)).toEqual([LEAD_RULES_LIVE_EMPTY])
  }
  // the history still shows under it (all rules removed)
  const gone = leadRulesLive('', HISTORY)
  expect(liveLeadRules(gone, 80).lines.map(segText).slice(0, 2)).toEqual([LEAD_RULES_LIVE_EMPTY, 'Latest changes'])
})

test('T-2053: the terminal lines: each part, its rules as "• …", "Latest changes", one line per change; long text wraps inside the width, at 30, 40, 64 and 100 columns', () => {
  const s = liveLeadRules(leadRulesLive(RULES, HISTORY), 100)
  expect(segText(s.head).startsWith('─── ❯ LEAD RULES')).toBe(true)
  const lines = s.lines.map(segText)
  expect(lines.slice(0, 8)).toEqual(['Decide on your own', '  • When a worker asks for more time, give +30 min.', '  • Retry once on a test timeout.', 'Always ask', '  • Releases.', 'How to work', '  • Short answers, no tables.', 'Latest changes'])
  // a change: its date, what changed and the reason; a long one goes on under the change, not under the date
  expect(lines.find(l => l.includes('removed from'))).toBe('  2026-12-05 removed from Always ask: "Deleting a branch." — it is fine now')
  const moved = lines.findIndex(l => l.includes('moved from'))
  expect(lines[moved]!.startsWith('  2026-12-06 moved from Always ask to Decide on your own')).toBe(true)
  expect(lines[moved + 1]!.startsWith(' '.repeat(13) + 'more time')).toBe(true)
  expect(lines.filter(l => /^  2026-12-0\d /.test(l)).length).toBe(5)
  const long = 'A very long rule '.repeat(30) + 'https://example.com/' + 'x'.repeat(200) + ' 🎉🎉🎉'
  const big = leadRulesLive(`## Always ask\n- ${long}\n`, change(7, { action: 'add', part: 'Always ask', new: long, reason: long }))
  for (const w of [20, 30, 40, 64, 100]) {
    const out = liveLeadRules(big, w)
    for (const l of out.lines) expect(textWidth(LIVE_INDENT + segText(l)) <= w).toBe(true)
    // nothing is lost when it wraps
    const words = out.lines.map(segText).join(' ').replace(/[•\s]+/g, '')
    expect(words.includes(long.replace(/\s+/g, ''))).toBe(true)
  }
})

test('T-2053, T-2085: /symcc status has one MEMORY summary line; the board panel\'s Live tab its Memory line, and its Memory page draws LEAD RULES above ORGANIZATIONAL MEMORY, from the view', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  const lead_rules = leadRulesLive(RULES, HISTORY)
  const text = liveStatusText({ tasks: [], mode: 'paused', lead_rules } as never, [], now)
  expect(statusHeadings(text)).toEqual(['TASKS', 'TODAY', 'MEMORY'])
  expect(statusSection(text, 'MEMORY')).toEqual([' 4 rules · 0 notes'])
  expect(statusSection(liveStatusText({ tasks: [], mode: 'paused' } as never, [], now), 'MEMORY')).toEqual([' 0 rules · 0 notes'])
  expect(liveLeadRulesOf(undefined, 80)).toBe(null)
  expect(liveLeadRulesOf(lead_rules, 80)).toEqual(liveLeadRules(lead_rules, 80))
  // the panel (what OpenCode's TUI draws): the view file keeps the section; the Live tab has only its Memory line
  const f = parseViewFile(viewFileText({ view: { tasks: [], working: [], scouts: [], mode: 'paused', lead_rules } } as never))!
  expect(f.view.lead_rules).toEqual(lead_rules)
  const ll = panelLines(f, { tab: 'live', opened: '', cursor: 0 }, now, 100).lines.map(lineText)
  expect(ll.some(l => l.includes('LEAD RULES') || l.includes('ORGANIZATIONAL MEMORY'))).toBe(false)
  expect(ll.some(l => l.slice(1).startsWith('Memory: 4 rules · 0 notes  m opens'))).toBe(true)
  // the Memory page: Lead rules first, then Organizational memory
  const mm = panelLines(f, { tab: 'live', opened: MEMORY_PAGE, cursor: 0 }, now, 100).lines.map(lineText)
  const head = mm.findIndex(l => l.startsWith('─── ❯ LEAD RULES'))
  const om = mm.findIndex(l => l.startsWith('─── ❯ ORGANIZATIONAL MEMORY'))
  expect(head >= 0).toBe(true)
  expect(om > head).toBe(true)
  expect(mm.slice(head + 1, om).some(l => l === '   • When a worker asks for more time, give +30 min.')).toBe(true)
  const broken = parseViewFile(viewFileText({ view: { tasks: [], working: [], scouts: [], mode: 'paused', lead_rules: 'x' } } as never))!
  expect(broken.view.lead_rules).toBe(undefined)
  expect(panelLines(broken, { tab: 'live', opened: MEMORY_PAGE, cursor: 0 }, now, 100).lines.map(lineText).some(l => l.includes(' No rules yet'))).toBe(true)
})

test('T-2053: leadRulesNow reads both files fresh; the rules tool puts the changed section in the published view', async () => {
  const ROOT = '/repo'
  S.root = ROOT
  const files = new Map<string, string>()
  // safeWrite saves through a temp file and mv (as lead-rules.test.ts's fake does)
  const run = async (argv: readonly string[]) => {
    const [cmd, ...rest] = argv
    const [from, to] = rest.filter(a => !a.startsWith('-'))
    if (cmd === 'mv' && from && to && files.has(from)) (files.set(to, files.get(from)!), files.delete(from))
    return done()
  }
  const w = fakeHost({ fs: memoryFs(files), env: async () => undefined, run, session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT } })
  await saveBoard(w.host, emptyBoard())
  await sessionStart(w.host)
  expect((await leadRulesNow(w.host)).empty).toBe(LEAD_RULES_LIVE_EMPTY)
  files.set(`${ROOT}/.symcc/lead.md`, RULES)
  files.set(`${ROOT}/.symcc/lead-rules-history.jsonl`, HISTORY)
  expect(await leadRulesNow(w.host, Date.parse('2026-12-07T12:00:00Z'))).toEqual(leadRulesLive(RULES, HISTORY, new Date('2026-12-07T12:00:00Z').getTimezoneOffset() * -1))
  const said = await runTool(w.host, 'rules', { action: 'add', part: 'Always ask', text: 'Deleting a branch.', reason: 'from Q-1' })
  expect(String(said)).toContain('Added to')
  const v = w.panel.view() as { lead_rules?: { parts: { name: string; rules: string[] }[]; changes: { what: string; reason: string }[] } }
  expect(v.lead_rules!.parts[1]!.rules).toEqual(['Releases.', 'Deleting a branch.'])
  expect([v.lead_rules!.changes[0]!.what, v.lead_rules!.changes[0]!.reason]).toEqual(['added to Always ask: "Deleting a branch."', 'from Q-1'])
  expect(v.lead_rules!.changes.length).toBe(5)
})
