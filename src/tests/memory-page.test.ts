// T-2084: the Memory page (core/memory-page.ts), worked out once in core for every board: "Lead rules" first (the three
// parts of lead.md and the latest changes, as T-2053 builds them), then "Organizational memory" (org-mem's newest notes,
// topics and [all]); and the old Live tab summary line, "Memory: 12 rules · 58 notes" (T-2110: no board draws it now).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { leadRulesLive } from '../engine/core/live-lead-rules'
import { orgMemNotes } from '../engine/core/org-mem'
import { leadRulesCount, liveMemorySegs, MEMORY_PARTS, memoryPage, memorySummary } from '../engine/core/memory-page'
import * as engine from '../engine/engine'

const RULES = '## Decide on your own\n- Retry once on a test timeout.\n- Merge when every set passes.\n\n## Always ask\n- Releases.\n\n## How to work\n'
const HISTORY = [
  JSON.stringify({ at: '2026-12-01T12:00:00.000Z', action: 'add', part: 'Always ask', new: 'Releases.', reason: 'you said so' }),
  JSON.stringify({ at: '2026-12-02T12:00:00.000Z', action: 'add', part: 'Decide on your own', new: 'Retry once on a test timeout.' }),
].join('\n')
const ORG = ['- 2026-12-01 [tests] Run one file at a time.', '- 2026-12-02 [git] Never force a push.', '- 2026-12-03 [tests] Pin the clock.', '- 2026-12-04 [ui] Fit text by cells.'].join('\n')

test('T-2084: the Memory page from a lead.md, its history and org-mem: Lead rules first, then Organizational memory, and the Live summary line', () => {
  const notes = orgMemNotes(ORG)
  const page = memoryPage(leadRulesLive(RULES, HISTORY), notes)
  expect(page.title).toBe('Memory')
  expect(page.parts.map(p => [p.key, p.title, p.about])).toEqual([
    ['lead-rules', 'Lead rules', 'How the lead works with you'],
    ['org-mem', 'Organizational memory', 'What every agent knows'],
  ])
  const [lead, org] = page.parts
  expect(lead.rules.parts.map(p => [p.name, p.rules.length])).toEqual([
    ['Decide on your own', 2],
    ['Always ask', 1],
    ['How to work', 0],
  ])
  expect(lead.rules.changesLabel).toBe('Latest changes')
  expect(lead.rules.changes.map(c => c.date)).toEqual(['2026-12-02', '2026-12-01'])
  expect(lead.count).toBe(3)
  expect(org.count).toBe(4)
  expect(org.newest.map(n => n.text)).toEqual(['Fit text by cells.', 'Pin the clock.', 'Never force a push.'])
  expect(org.topics).toEqual([
    { topic: 'tests', count: 2 },
    { topic: 'git', count: 1 },
    { topic: 'ui', count: 1 },
  ])
  expect(org.all).toBe('all')
  expect(page.summary).toBe('Memory: 3 rules · 4 notes')
  // the hosts get it through engine.ts
  expect(engine.memoryPage).toBe(memoryPage)
  expect(engine.MEMORY_PARTS).toBe(MEMORY_PARTS)
})

test('T-2084: no lead.md and no notes: the lead part says there are no rules yet, the org part has its empty line, the summary counts 0', () => {
  const page = memoryPage(null, [])
  expect(page.parts.map(p => p.key)).toEqual(['lead-rules', 'org-mem'])
  expect(page.parts[0].rules.empty).toBe('No rules yet: the lead adds them when you say so.')
  expect(page.parts[1].empty).toBe('No notes yet.')
  expect(page.parts[1].newest).toEqual([])
  expect(page.summary).toBe('Memory: 0 rules · 0 notes')
  // one of each reads singular; many read plural
  expect(memorySummary(1, 1)).toBe('Memory: 1 rule · 1 note')
  expect(memorySummary(12, 58)).toBe('Memory: 12 rules · 58 notes')
  expect(leadRulesCount(undefined)).toBe(0)
  const many = Array.from({ length: 60 }, (_, i) => `- 2026-11-${String((i % 28) + 1).padStart(2, '0')} [t${i % 7}] Note ${i}.`).join('\n')
  const big = memoryPage(leadRulesLive(RULES, ''), orgMemNotes(many))
  expect(big.parts[1].count).toBe(60)
  expect(big.parts[1].newest.length).toBe(3)
  expect(big.summary).toBe('Memory: 3 rules · 60 notes')
})

test('T-2085: the old Live tab Memory line (T-2110: no board draws it now) keeps the dim "y opens" when it fits and drops it whole (never cut) when it does not', () => {
  const s = memorySummary(12, 58)
  expect(liveMemorySegs(s).map(x => x.text).join('')).toBe('Memory: 12 rules · 58 notes  y opens')
  expect(liveMemorySegs(s, 36).map(x => x.text).join('')).toBe('Memory: 12 rules · 58 notes  y opens')
  expect(liveMemorySegs(s, 35).map(x => x.text)).toEqual([s])
  expect(liveMemorySegs(s, 29).map(x => x.text)).toEqual([s])
})
