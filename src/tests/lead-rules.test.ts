// T-2051 (replaces T-2015's owner.md): the lead's rules (<board folder>/.symcc/lead.md: "Decide on your own", "Always
// ask", "How to work") go at the end of the lead's guide on every host (leadGuideText), read fresh each time; a missing
// file adds nothing; a long one is cut with a note; a multi-project board uses the board folder's file; owner.md is
// never read. Workers, checkers and scouts never get it.
import { expect } from 'claude-code/testing'
import { emptyBoard, type Board } from '../engine/board'
import { S } from '../engine/app/state'
import { leadGuideText, sessionStart } from '../engine/app/symcc'
import { leadGuide } from '../engine/app/manual'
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
  expect(g).toContain('write only the applied ones into .symcc/lead.md')
  const dam = damGuideCore('symcc')
  expect(dam).toContain('.symcc/lead.md')
  expect(dam).not.toContain('owner.md')
})
