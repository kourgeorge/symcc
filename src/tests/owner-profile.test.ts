// T-2015: the owner's profile (<board folder>/.symcc/owner.md, the preferences the owner confirmed) goes at the end of
// the lead's guide on every host (leadGuideText), read fresh each time; a missing file adds nothing; a long one is cut
// with a note; a multi-project board uses the board folder's file. Workers, checkers and scouts never get it.
import { expect } from 'claude-code/testing'
import { emptyBoard, type Board } from '../engine/board'
import { S } from '../engine/app/state'
import { leadGuideText, sessionStart } from '../engine/app/symcc'
import { leadGuide } from '../engine/app/manual'
import { saveBoard } from '../engine/app/store'
import { OWNER_PROFILE_MAX_CHARS, ownerProfileCutNote, ownerProfileHeading, ownerProfileSection } from '../engine/core/owner-profile'
import { damGuideCore } from '../engine/core/dam'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'

const ROOT = '/repo'
const FILE = `${ROOT}/.symcc/owner.md`
const HEADING = "### The owner's preferences (from .symcc/owner.md; the owner confirmed each; take them into account when you plan, recommend, write tasks and talk to the owner)"
const PROFILE = '## Replies\n- Short answers, no tables.\n\n## Tasks\n- Ask before adding a scout.\n'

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

test("T-2015: the lead's guide ends with the owner's preferences from .symcc/owner.md, read fresh each time", async () => {
  expect(ownerProfileHeading('.symcc')).toBe(HEADING)
  const w = await lead()
  w.files.set(FILE, PROFILE)
  const guide = await w.guide()
  expect(guide).toContain(`${HEADING}\n\n${PROFILE.trim()}`)
  expect(guide.startsWith(leadGuide(w.host.features))).toBe(true)
  expect(guide.split(HEADING).length).toBe(2)
  // an edit counts from the next guide; an empty or removed file adds nothing
  w.files.set(FILE, '- Plain words only.\n')
  expect(await w.guide()).toContain(`${HEADING}\n\n- Plain words only.`)
  expect(await w.guide()).not.toContain('Short answers, no tables.')
  w.files.set(FILE, ' \n\n')
  expect(await w.guide()).not.toContain("The owner's preferences (from")
  w.files.delete(FILE)
  expect(await w.guide()).not.toContain("The owner's preferences (from")
})

test('T-2015: a missing or unreadable owner.md adds nothing to the guide, and the guide is still built', async () => {
  const w = await lead()
  const plain = await w.guide()
  expect(plain).toContain('you are the lead')
  expect(plain).not.toContain("The owner's preferences (from")
  w.files.set(FILE, PROFILE)
  const fs = w.host.fs as { read: (p: string) => Promise<string> }
  const read = fs.read
  fs.read = async p => (p === FILE ? Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })) : read(p))
  expect(await w.guide()).toBe(plain)
})

test('T-2015: an over-long owner.md is cut with a note naming the file, never silently', async () => {
  const lines = Array.from({ length: 80 }, (_, i) => `- Preference ${i}: ${'x'.repeat(80)}`)
  const w = await lead()
  w.files.set(FILE, lines.join('\n'))
  const guide = await w.guide()
  const section = guide.slice(guide.indexOf(HEADING))
  expect(section).toContain('- Preference 0: ')
  expect(section).not.toContain('- Preference 79: ')
  expect(section.trimEnd().endsWith('(cut: the rest is in .symcc/owner.md)')).toBe(true)
  const shown = section.slice(HEADING.length).replace('(cut: the rest is in .symcc/owner.md)', '').trim()
  expect(shown.length).toBeLessThanOrEqual(OWNER_PROFILE_MAX_CHARS)
  // cut on a whole line
  expect(lines).toContain(shown.split('\n').at(-1)!)
  // one long line with no breaks is cut at the limit, and an emoji is never split in two
  const long = ownerProfileSection(`${'a'.repeat(OWNER_PROFILE_MAX_CHARS - 1)}😀 and more`, '.symcc')
  expect(long.endsWith(`\n${ownerProfileCutNote('.symcc')}`)).toBe(true)
  expect(long).not.toContain('😀')
  expect(long).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  // at the limit exactly: whole, no note
  expect(ownerProfileSection('b'.repeat(OWNER_PROFILE_MAX_CHARS), '.symcc')).not.toContain('(cut:')
})

test("T-2015: on a board with several projects the board folder's owner.md is the one in the guide, not a project's", async () => {
  const w = await lead({ ...emptyBoard(), projects: { api: { path: '/elsewhere/api' } } } as Board)
  w.files.set('/elsewhere/api/.symcc/owner.md', '- Only the api repo says this.\n')
  expect(await w.guide()).not.toContain("The owner's preferences (from")
  w.files.set(FILE, PROFILE)
  const guide = await w.guide()
  expect(guide).toContain(`${HEADING}\n\n${PROFILE.trim()}`)
  expect(guide).not.toContain('Only the api repo says this.')
})

test("T-2015: the lead's guide says what owner.md is and that an org-reflection preference line is asked Apply / Skip; the DAM core names the file", () => {
  const g = leadGuide()
  expect(g).toContain("The owner's preferences are in .symcc/owner.md")
  expect(g).toContain('never workers, checkers or scouts')
  expect(g).toContain('"Owner\'s preferences" section of an org-reflection report is a proposal: ask the owner Apply / Skip')
  expect(g).toContain('write only the applied ones into .symcc/owner.md')
  expect(damGuideCore('symcc')).toContain('.symcc/owner.md')
})
