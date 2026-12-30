// T-600, T-632: organizational memory (org-mem) (core/org-mem.ts): "Learned:" suggestions from a report, cleaned and kept once; the
// lead's add / remove / replace / list; the limit; and org-mem shown in prompts.
import { expect, test } from 'claude-code/testing'
import { orgMemForProjects, addSuggestions, suggestedText, orgMemAdd, orgMemRemove, orgMemReplace, orgMemList, dropTaskIds, cleanLearned, orgMemSection, sameLesson, splitLearned, ORG_MEM_MAX_LINES, LEARNED_LINE_CHARS, LEARNED_ASK, DEBRIEF_TEXT, debriefLines, orgMemNotes, orgMemNoteHead, orgMemCount, orgMemAbout, deleteOrgMemNote, orgMemNoteKey, ORG_MEM_EMPTY, cleanTopic, orgMemSetTopic, orgMemTopics, TOPIC_MAX_CHARS, orgMemDetailsFile } from '../engine/core/org-mem'
import { orgMemForFiles, parseOrgMemTopics, orgMemTopicsText, orgMemSetFiles, orgMemTopicsProblem } from '../engine/core/org-mem-topics'
import { parseCommand } from '../engine/core/commands'
import { orgMemTool, orgMemText, deleteOrgMem, orgMemNow } from '../engine/app/org-mem'
import { S } from '../engine/app/state'
import { fakeHost, memoryFs } from './fake-host'
import { checkerVerdict, fillPrompt, scoutPrompt, PROMPT_KINDS, BUILT_IN_PROMPTS } from '../engine/board'
import { checkerPrompt } from '../engine/core/checker'
import { failAsks } from '../engine/core/failure'

const D = '2026-11-20'

/** A new note with topic `topic` (T-717). */
const n = (text: string, topic = 'tests') => ({ text, topic })

test('the "Learned:" section is split off the end of a report; none: nothing', () => {
  expect(splitLearned('did it')).toEqual({ body: 'did it', lines: [] })
  expect(splitLearned('did it\n\nLearned:\n- a\n- b')).toEqual({ body: 'did it', lines: ['- a', '- b'] })
  expect(splitLearned('did it\n**Learned:** one thing').lines).toEqual(['one thing'])
  expect(splitLearned('did it\n## Learned\n- x').lines).toEqual(['- x'])
  // a sentence that only starts with "Learned" is not a heading
  expect(splitLearned('Learned that the API is slow, so I cached it.').lines).toEqual([])
  // a checker that put OK last anyway keeps its OK
  expect(splitLearned('fine\nLearned:\n- x\nOK')).toEqual({ body: 'fine\n\nOK', lines: ['- x'] })
  expect(checkerVerdict('fine\nOK\n\nLearned:\n- x')).toEqual({ ok: true })
  expect(checkerVerdict('src/a.ts:1 breaks\n\nLearned:\n- x')).toEqual({ ok: false, report: 'src/a.ts:1 breaks' })
})

test('lines are cleaned: one line, list mark off, kept whole (T-1849), no secrets, no file contents, no "none", at most 3', () => {
  const long = 'x '.repeat(200)
  expect(cleanLearned(['-   run   tests with  npm test ', '1. second', '* third', '- fourth'])).toEqual(['run tests with npm test', 'second', 'third'])
  expect(cleanLearned([long])[0]).toBe(long.trim())
  expect(cleanLearned(['- API_KEY=abc123', '- token: sk-abcdefghijklmnop', '- ghp_abcdefghijklmnopqrstu', '- key is ' + 'aB3xK9qZ7mN2'.repeat(4), '```ts', '- none', 'n/a', '- ok line'])).toEqual(['ok line'])
  // T-1584: a name in front of the secret word (DB_PASSWORD=, MY_API_KEY:) or after it (SECRET_KEY_BASE=); token counts stay
  expect(cleanLearned(['- DB_PASSWORD=abc', '- set MY_API_KEY: abc', '- SECRET_KEY_BASE=abc', '- input_tokens: 100 and max_tokens=4096 are fine'])).toEqual(['input_tokens: 100 and max_tokens=4096 are fine'])
  // paths are not secrets
  expect(cleanLearned(['- see engine/app/prompt-values.ts and tests/scouts-settings-snapshot.ts'])).toHaveLength(1)
})

test('T-632: suggestions are kept once (exact repeats skipped), cleaned, and listed for the lead; none: nothing', () => {
  const one = addSuggestions(undefined, 'done\nLearned:\n- Run one test file with sh scripts/test-files.sh')
  expect(one).toEqual(['Run one test file with sh scripts/test-files.sh'])
  // an exact repeat (case and marks aside) is skipped; a new one is added after it
  expect(addSuggestions(one, 'done\nLearned:\n- run ONE test file with sh scripts/test-files.sh.\n- The guard refuses a repo in the project')).toEqual([...one, 'The guard refuses a repo in the project'])
  expect(addSuggestions(one, 'just a report')).toEqual(one)
  expect(suggestedText('T-5', [], 'symcc orgmem')).toBe('')
  const said = suggestedText('T-5', ['a', 'b'], 'symcc orgmem')
  expect(said).toContain('T-5: Suggested for org-mem')
  expect(said).toContain('symcc orgmem')
  expect(said.split('\n').slice(1)).toEqual(['- a', '- b'])
  expect(sameLesson('the guard refuses a repo made in the project', 'The guard refuses a repo made in the project folder')).toBe(true)
  expect(sameLesson('the guard refuses a repo', 'snapshots are in tests/')).toBe(false)
  // a correction that turns a note around is not a duplicate, so it gets in
  expect(sameLesson('use sh scripts/test-files.sh to run one test', "don't use sh scripts/test-files.sh to run one test")).toBe(false)
  expect(sameLesson('the guard allows a repo under /tmp', 'the guard does not allow a repo under /tmp')).toBe(false)
})

test('T-1849: a 130-character suggestion is kept whole and reaches the lead\'s update whole, marked over the limit', () => {
  const long = `${'word '.repeat(25)}abcde`
  expect(long.length).toBe(130)
  const [s] = addSuggestions(undefined, `done\n\nLearned:\n- ${long}`)
  expect(s).toBe(long)
  const said = suggestedText('T-5', [s!, 'short one'], 'symcc orgmem').split('\n')
  expect(said[1]).toBe(`- ${long} (130 chars, over 100)`)
  expect(said[2]).toBe('- short one')
  // a very long one is cut for display only, and the line says so
  const huge = 'y'.repeat(500)
  expect(suggestedText('T-5', [huge], 'x').split('\n')[1]).toBe(`- ${'y'.repeat(399)}… (500 chars, over 100; cut here at 400)`)
})

test('T-1849: add refuses a note over 100 characters and saves nothing; a 100-character note is saved whole; replace refuses one and keeps the old note', () => {
  const hundred = 'a'.repeat(95) + ' bcde'
  expect(hundred.length).toBe(100)
  const ok = orgMemAdd(null, [n(hundred)], D)
  expect(ok.added).toEqual([hundred])
  expect(ok.text).toBe(`- ${D} [tests] ${hundred}\n`)
  const over = hundred + 'f'
  const no = orgMemAdd(ok.text, [n('a fine short note'), n(over)], D)
  expect(no.long).toEqual(['note 2 is 101 characters; the limit is 100: shorten it and put the rest in details'])
  expect(no.added).toEqual([])
  expect(no.text).toBe(ok.text)
  const r = orgMemReplace(ok.text, 1, 'z'.repeat(123), D)
  expect(r.why).toBe('the new note is 123 characters; the limit is 100: shorten it and put the rest in details')
  expect(r.text).toBe(ok.text)
  // the file reader shows an old long line as it is
  const old = `- ${D} [tests] ${'q'.repeat(150)}`
  expect(orgMemSection(`${old}\n`, '.symcc/org-mem.md')).toContain(old)
})

test('T-632, T-717: the lead adds notes as "- date [topic] lesson" (no task id); a near repeat is refused; an add past 60 lines adds nothing', () => {
  const one = orgMemAdd(null, [n('Run one test file with sh scripts/test-files.sh')], D)
  expect(one).toEqual({ text: `- ${D} [tests] Run one test file with sh scripts/test-files.sh\n`, added: ['Run one test file with sh scripts/test-files.sh'], repeats: [], bad: [], noTopic: [], full: false })
  const again = orgMemAdd(one.text, ['run ONE test file with `sh scripts/test-files.sh`.', '- The guard refuses a repo in the project', 'API_KEY=abc123'].map(x => n(x, 'git')), D)
  expect(again.added).toEqual(['The guard refuses a repo in the project'])
  expect(again.repeats).toEqual(['run ONE test file with `sh scripts/test-files.sh`.'])
  expect(again.bad).toEqual(['API_KEY=abc123'])
  expect(again.text).toBe(`${one.text}- ${D} [git] The guard refuses a repo in the project\n`)
  // two near-same notes in one add: only the first
  expect(orgMemAdd('', [n('snapshots are in tests/'), n('Snapshots are in tests/.')], D).added).toEqual(['snapshots are in tests/'])
  // a note copied from an old line keeps no task id (or old date)
  expect(orgMemAdd('', [n('- T-12 2026-11-19: copied old note'), n('T-3 another old note')], D).text).toBe(`- ${D} [tests] copied old note\n- ${D} [tests] another old note\n`)
  const full = Array.from({ length: ORG_MEM_MAX_LINES }, (_, i) => `- ${D}: lesson number ${i} about thing${i}`).join('\n') + '\n'
  const r = orgMemAdd(full, [n('brand new trap in the merge line')], D)
  expect(r.full).toBe(true)
  expect(r.added).toEqual([])
  expect(r.text).toBe(full)
  // one line short of the limit: one more fits
  const less = full.split('\n').slice(1).join('\n')
  expect(orgMemAdd(less, [n('brand new trap in the merge line')], D).text.trim().split('\n')).toHaveLength(ORG_MEM_MAX_LINES)
})

test('T-632: the lead removes and replaces a note by number or text, and lists them oldest first', () => {
  const g = `- 2026-11-18: run one test file with sh scripts/test-files.sh\n- by hand: with a colon\n- ${D}: the type check is separate from the tests\n`
  expect(orgMemList(g, '.symcc/org-mem.md')).toBe(`.symcc/org-mem.md: 3 notes (at most ${ORG_MEM_MAX_LINES}), oldest first:\n#1 2026-11-18 [unsorted] run one test file with sh scripts/test-files.sh\n#2 [unsorted] by hand: with a colon\n#3 ${D} [unsorted] the type check is separate from the tests\nTopics (1): unsorted 3`)
  expect(orgMemList('', '.symcc/org-mem.md')).toContain('no notes yet')
  expect(orgMemRemove(g, 2).text).toBe(`- 2026-11-18: run one test file with sh scripts/test-files.sh\n- ${D}: the type check is separate from the tests\n`)
  expect(orgMemRemove(g, '#3').removed?.text).toBe('the type check is separate from the tests')
  expect(orgMemRemove(g, 'The type check is separate from the tests.').removed?.n).toBe(3)
  expect(orgMemRemove(g, 9)).toEqual({ text: g, removed: null })
  const r = orgMemReplace(g, 1, 'run one test file: sh scripts/test-files.sh tests/x.test.ts', D)
  expect(r.why).toBe(undefined)
  expect(r.text.split('\n')[0]).toBe(`- ${D} [unsorted] run one test file: sh scripts/test-files.sh tests/x.test.ts`)
  expect(r.text.split('\n').slice(1).join('\n')).toBe(g.split('\n').slice(1).join('\n'))
  // the new note repeats another one: refused
  expect(orgMemReplace(g, 1, 'The type check is separate from the tests', D).why).toContain('repeats note 3')
  expect(orgMemReplace(g, 7, 'x y z', D).why).toBe('no such note')
})

test('T-632: the one-time conversion takes the task ids off old lines and leaves other lines alone', () => {
  expect(dropTaskIds(`- T-611 ${D}: a\n- written by hand T-5\n- T-7 2026-11-18: b\n`)).toEqual({ text: `- ${D}: a\n- written by hand T-5\n- 2026-11-18: b\n`, changed: true })
  expect(dropTaskIds(`- ${D}: a\n`)).toEqual({ text: `- ${D}: a\n`, changed: false })
})

test('prompts: workers, checkers and scouts get the guide under a heading, and are asked for "Learned:" lines; empty guide: nothing', () => {
  // T-632: the ask is for suggestions the lead decides on: surprising, for other tasks, short, not already there
  for (const words of ['suggested notes', 'the lead reads your suggestions', 'useful to agents working on other tasks in this project', 'true beyond this task', 'one short plain sentence', 'not already in the org-mem notes shown above (not even in other words)', 'no task ids', 'Leaving the section out is the normal case']) expect(LEARNED_ASK).toContain(words)
  expect(orgMemSection(null, '.symcc/org-mem.md')).toBe('')
  expect(orgMemSection(' \n\n', '.symcc/org-mem.md')).toBe('')
  const g = orgMemSection(`- ${D}: a\n`, '.symcc/org-mem.md')
  expect(g).toContain('Organizational memory (org-mem): notes earlier agents left about this project')
  expect(g).toContain(`- ${D}: a`)
  for (const k of PROMPT_KINDS) {
    expect(BUILT_IN_PROMPTS[k]).toContain('{{org_mem}}')
    const p = fillPrompt(k, { org_mem: g, learned: LEARNED_ASK })
    expect(p).toContain(g.trim())
    expect(p).toContain('"Learned:" section')
    expect(fillPrompt(k, { org_mem: '', learned: LEARNED_ASK })).not.toContain('notes earlier agents')
  }
  const c = { name: 'symcc', task_id: 'T-1', title: 'a', details: 'b', branch: 'symcc/T-1', folder: '/w', into: 'main', role: '', diff: '', changed_files: '', tests: '' }
  expect(checkerPrompt({ ...c, org_mem: g })).toContain(`- ${D}: a`)
  expect(checkerPrompt(c)).not.toContain('{{')
  // T-656: the ask is only there when given (a host with no debrief)
  expect(checkerPrompt(c)).not.toContain('"Learned:" section')
  expect(checkerPrompt({ ...c, learned: LEARNED_ASK })).toContain('"Learned:" section')
  expect(scoutPrompt({ scout: 's', root: '/p', instructions: 'Go.', open: [], guide: g })).toContain(`- ${D}: a`)
  expect(scoutPrompt({ scout: 's', root: '/p', instructions: 'Go.', open: [] })).not.toContain('notes earlier agents')
})

test('a fenced code block in the section is dropped whole, fences and the code between them (no file contents)', () => {
  const r = addSuggestions(undefined, 'done\n\nLearned:\n- the config looks like this:\n```json\n{ "apiUrl": "x" }\n```\n- run sh scripts/test-files.sh')
  expect(r).toEqual(['the config looks like this:', 'run sh scripts/test-files.sh'])
  // an unclosed fence drops the rest
  expect(splitLearned('done\nLearned:\n- a\n```\nsecret file text').lines).toEqual(['- a'])
})

test('the section ends at its first blank line or non-list line: a question or "NEED FILES:" after it stays in the report', () => {
  expect(failAsks('did it\n\nLearned:\n- a\n\nShould I also change b.ts?')).toContain('Should I also change b.ts?')
  expect(failAsks('did it\n\nLearned:\n- a\n\nNEED FILES: b.ts')).toContain('more files: b.ts')
  expect(failAsks('did it\n\nLearned:\n- a\nNEED FILES: b.ts')).toContain('more files: b.ts')
  expect(addSuggestions(undefined, 'did it\n\nLearned:\n- a trap here\n\nShould I also change b.ts too?')).toEqual(['a trap here'])
  expect(splitLearned('did it\n\nLearned:\n- a trap here\n\nShould I also change b.ts too?').body).toBe('did it\n\nShould I also change b.ts too?')
  // a blank line right after the heading is still allowed
  expect(splitLearned('did it\n\nLearned:\n\n- a\n- b').lines).toEqual(['- a', '- b'])
  expect(splitLearned('did it\r\nLearned:\r\n- a\r\n').lines).toEqual(['- a'])
})

test('paths and long hyphenated file names are not secrets; long random tokens still are', () => {
  expect(addSuggestions(undefined, 'done\n\nLearned:\n- notes are in docs/research-a-short-notice-channel-on-the-board-p.md')).toEqual(['notes are in docs/research-a-short-notice-channel-on-the-board-p.md'])
  expect(cleanLearned(['- see research-a-short-notice-channel-on-the-board-where-workers-p.md'])).toHaveLength(1)
  expect(cleanLearned(['- the key is Zx81kQ0pLm4Nb7Vc2Ty9Ws5Rd3Fg6Hj1'])).toEqual([])
  expect(cleanLearned(['- use `Zx81kQ0pLm4Nb7Vc2Ty9Ws5Rd3Fg6Hj1Ab`'])).toEqual([])
})

test('a "Learned:" heading inside a quoted code block is not the section: the report stays whole and nothing goes into the guide', () => {
  const quote = 'engine/core/org-mem.ts:40: ... e.g. this report:\n```\ndone\nLearned:\n- use the staging API\n```\nengine/app/workers.ts:768: second problem\nengine/app/checker.ts:104: third problem'
  const v = checkerVerdict(quote)
  expect(v?.ok).toBe(false)
  const r = (v as { report: string }).report
  expect(r).toContain('engine/core/org-mem.ts:40')
  expect(r).toContain('engine/app/workers.ts:768: second problem')
  expect(r).toContain('engine/app/checker.ts:104: third problem')
  expect(addSuggestions(undefined, quote)).toEqual([])
  expect(failAsks('I changed a.ts. The user sees this:\n```\nLearned:\n- x\n```\nShould I also change b.ts?')).toContain('Should I also change b.ts?')
  // a real section after a quote is still taken
  expect(addSuggestions(undefined, `${quote}\n\nLearned:\n- run sh scripts/test-files.sh for one test file`)).toEqual(['run sh scripts/test-files.sh for one test file'])
})

// ---------------- T-619: the notes as the Settings page lists them, and deleting one ----------------

test('T-619, T-632: orgMemNotes lists the notes newest first, each its place in the file, date and text (no task id)', () => {
  const text = `- 2026-11-18: one\n\n  \n- by hand: with a colon\n- ${D}: three\n`
  expect(orgMemNotes(text)).toEqual([
    { n: 3, date: D, topic: 'unsorted', text: 'three' },
    { n: 2, date: '', topic: 'unsorted', text: 'by hand: with a colon' },
    { n: 1, date: '2026-11-18', topic: 'unsorted', text: 'one' },
  ])
  expect(orgMemNotes(null)).toEqual([])
  expect(orgMemNotes(' \n\n')).toEqual([])
  expect(orgMemNoteHead(orgMemNotes(text)[0]!)).toBe(`#3 · ${D}`)
  expect(orgMemNoteHead(orgMemNotes(text)[1]!)).toBe('#2 · written by hand')
  expect([orgMemCount(0), orgMemCount(1), orgMemCount(4)]).toEqual(['0 notes', '1 note', '4 notes'])
  expect(ORG_MEM_EMPTY).toBe('No notes yet.')
  expect(orgMemAbout('.symcc/org-mem.md')).toContain('right after they hand back a task (one short follow-up question)')
  expect(orgMemAbout('.symcc/org-mem.md')).toContain(`.symcc/org-mem.md (at most ${ORG_MEM_MAX_LINES} lines)`)
  expect(orgMemAbout('.symcc/org-mem.md')).toContain('the lead decides what goes in')
})

test('T-619: deleteOrgMemNote takes out exactly that line; a wrong number or a changed line takes out nothing', () => {
  const text = `- 2026-11-18: one\n\n- two\n- ${D}: three\n`
  const r = deleteOrgMemNote(text, 2)
  expect(r.text).toBe(`- 2026-11-18: one\n\n- ${D}: three\n`)
  expect(r.removed).toEqual({ n: 2, date: '', topic: 'unsorted', text: 'two' })
  expect(deleteOrgMemNote(text, 3).text).toBe('- 2026-11-18: one\n\n- two\n')
  expect(deleteOrgMemNote(text, 1, 'one').text).toBe(`\n- two\n- ${D}: three\n`)
  for (const [n, expect_] of [[0, undefined], [4, undefined], [1, 'not what it says']] as const) {
    const bad = deleteOrgMemNote(text, n, expect_)
    expect(bad).toEqual({ text, removed: null })
  }
  expect(deleteOrgMemNote(`- ${D}: only\n`, 1).text).toBe('')
})

test('T-619: /symcc-settings orgmem delete N is read as a delete of note N; anything else gets the usage line', () => {
  expect(parseCommand('symcc-settings', 'orgmem delete 3')).toEqual({ kind: 'orgmem-delete', n: 3 })
  expect(parseCommand('symcc-settings', 'OrgMem DELETE 12')).toEqual({ kind: 'orgmem-delete', n: 12 })
  expect(parseCommand('symcc-settings', 'orgmem delete 3 A1B2C3')).toEqual({ kind: 'orgmem-delete', n: 3, key: 'a1b2c3' })
  for (const args of ['orgmem', 'orgmem delete', 'orgmem delete 0', 'orgmem delete x', 'orgmem remove 2', 'orgmem delete 2 3', 'orgmem delete 2 abc123 x']) {
    const c = parseCommand('symcc-settings', args)
    expect(c?.kind, args).toBe('bad')
    expect((c as { message: string }).message, args).toContain('/symcc-settings orgmem delete <n>')
  }
})

test('T-619: a delete by number with the note\'s check word deletes nothing when the numbers moved (a note before it was removed)', () => {
  const D = '2026-11-20'
  let g = Array.from({ length: ORG_MEM_MAX_LINES }, (_, i) => `- ${D}: lesson number ${i + 1}`).join('\n') + '\n'
  const shown = orgMemNotes(g).find(x => x.n === 30)!
  expect(shown.text).toBe('lesson number 30')
  const key = orgMemNoteKey(shown.text)
  expect(key).toMatch(/^[0-9a-f]{6}$/)
  expect(orgMemNoteKey('lesson number 31')).not.toBe(key)
  g = orgMemRemove(g, 1).text
  expect(deleteOrgMemNote(g, 30, undefined, key)).toEqual({ text: g, removed: null })
  // the note's new number with its check word still deletes it, and only it
  const r = deleteOrgMemNote(g, 29, undefined, key)
  expect(r.removed?.text).toBe('lesson number 30')
  expect(orgMemNotes(r.text).map(x => x.text)).not.toContain('lesson number 30')
  expect(orgMemNotes(r.text)).toHaveLength(ORG_MEM_MAX_LINES - 2)
})

test('T-656: the debrief asks for 0-3 short facts for other agents under "Suggested for org-mem:"; its answer\'s lines are kept, "none" gives nothing', () => {
  for (const words of ['help other agents on other tasks in this project', 'how to test or check something quickly', 'a trap or a refusal', 'Suggest 0-3, under "Suggested for org-mem:"', 'at most ~20 words', 'not already in the org-mem notes above (not even in other words)', 'no task ids, file contents or secrets', 'The lead decides what goes in', 'answer "none"', 'change no files and run nothing']) expect(DEBRIEF_TEXT).toContain(words)
  expect(LEARNED_LINE_CHARS).toBe(100)
  expect(debriefLines('none')).toEqual([])
  expect(debriefLines('None.')).toEqual([])
  expect(debriefLines('Suggested for org-mem:\n- a\n- b')).toEqual(['- a', '- b'])
  expect(debriefLines('**Suggested for org-mem:**\n- a')).toEqual(['- a'])
  expect(debriefLines('- only a list')).toEqual(['- only a list'])
  expect(debriefLines('I think nothing here.\n- maybe this')).toEqual([])
  expect(addSuggestions(['x'], 'Suggested for org-mem:\n- Run one test with sh scripts/test-files.sh.', true)).toEqual(['x', 'Run one test with sh scripts/test-files.sh.'])
  expect(addSuggestions(['x'], 'none', true)).toEqual(['x'])
  // any "no" answer after the heading is nothing, with or without a list mark and words after it
  for (const no of ['Suggested for org-mem: none — nothing here is true beyond this task.', 'Suggested for org-mem: No new facts.', 'Suggested for org-mem: nothing to add', 'Suggested for org-mem:\n- None from this task.', 'Suggested for org-mem:\n- N/A here', 'Suggested for org-mem:\n- no facts beyond this task', 'Suggested for org-mem: No.', 'Suggested for org-mem: No, nothing to add.', 'Suggested for org-mem:\n- No suggestions.', 'Suggested for org-mem:\n- No notes to add.']) expect(addSuggestions(undefined, no, true)).toEqual([])
  expect(addSuggestions(undefined, 'Suggested for org-mem:\n- Nonetheless, one test file runs fast.\n- Note the slow step.\n- No new facts.', true)).toEqual(['Nonetheless, one test file runs fast.', 'Note the slow step.'])
})

// ---------------- T-717: one topic label per note ----------------

test('T-717: old lines (no [topic]) read as "unsorted"; a [topic] after the date is the note\'s topic, not its text', () => {
  const g = `- 2026-11-18: old note\n- ${D} [tests] run one file\n- [git] by hand with a topic\n- by hand without\n- ${D} [Not A Topic!] odd\n`
  expect(orgMemNotes(g).reverse().map(x => [x.n, x.date, x.topic, x.text])).toEqual([
    [1, '2026-11-18', 'unsorted', 'old note'],
    [2, D, 'tests', 'run one file'],
    [3, '', 'unsorted', '[git] by hand with a topic'],
    [4, '', 'unsorted', 'by hand without'],
    [5, D, 'unsorted', '[Not A Topic!] odd'],
  ])
})

test('T-717: an old "date:" line or a markdown link line starting with "[word]" is "unsorted", and relabelling keeps the word', () => {
  const g = '- 2026-11-20: [WIP] something\n- [link](http://x) see this\n'
  expect(orgMemNotes(g).reverse().map(x => [x.topic, x.text])).toEqual([
    ['unsorted', '[WIP] something'],
    ['unsorted', '[link](http://x) see this'],
  ])
  const r = orgMemSetTopic(g, '1,2', 'tests', undefined, D)
  expect(r.text).toBe(`- 2026-11-20 [tests] [WIP] something\n- ${D} [tests] [link](http://x) see this\n`)
  expect(orgMemNotes(r.text).reverse().map(x => [x.topic, x.text])).toEqual([
    ['tests', '[WIP] something'],
    ['tests', '[link](http://x) see this'],
  ])
  expect(orgMemReplace(g, 1, 'something done', D).text.split('\n')[0]).toBe(`- ${D} [unsorted] something done`)
})

test('T-717: a hand-written line without a date never has a topic: "- [WIP] x" is unsorted with "[WIP]" kept, also after relabelling', () => {
  const g = '- [WIP] the merge queue is slow on big diffs\n'
  expect(orgMemNotes(g).map(x => [x.date, x.topic, x.text])).toEqual([['', 'unsorted', '[WIP] the merge queue is slow on big diffs']])
  expect(orgMemTopics(orgMemNotes(g))).toEqual([{ topic: 'unsorted', count: 1 }])
  const r = orgMemSetTopic(g, '1', 'git', undefined, D)
  expect(r.text).toBe(`- ${D} [git] [WIP] the merge queue is slow on big diffs\n`)
  expect(orgMemNotes(r.text).map(x => [x.topic, x.text])).toEqual([['git', '[WIP] the merge queue is slow on big diffs']])
  expect(orgMemReplace(g, 1, 'the merge queue is slow on big diffs, split them', D, 'git').text).toBe(`- ${D} [git] the merge queue is slow on big diffs, split them\n`)
})

test('T-717: add and replace keep a leading "[WIP]" or "[link](url)" of the note text itself', () => {
  const r = orgMemAdd('', [n('[link](http://x) is the doc', 'docs'), n('[WIP] marker means unfinished', 'docs')], D)
  expect(r.text).toBe(`- ${D} [docs] [link](http://x) is the doc\n- ${D} [docs] [WIP] marker means unfinished\n`)
  expect(orgMemNotes(r.text).reverse().map(x => x.text)).toEqual(['[link](http://x) is the doc', '[WIP] marker means unfinished'])
  expect(orgMemAdd(r.text, [n('[WIP] marker means unfinished', 'other')], D).repeats).toEqual(['[WIP] marker means unfinished'])
  expect(orgMemReplace(`- ${D} [a] x y z\n`, 1, '[WIP] means not done', D).text).toBe(`- ${D} [a] [WIP] means not done\n`)
})

test('T-717: cleanTopic: short, lower case, letters, digits, spaces, · and -', () => {
  expect(cleanTopic('  Tests  ')).toBe('tests')
  expect(cleanTopic('board ·  ui')).toBe('board · ui')
  expect(cleanTopic('git-guard 2')).toBe('git-guard 2')
  for (const bad of ['', '   ', 'a/b', '[x]', 'x'.repeat(TOPIC_MAX_CHARS + 1), 'tests!', 3]) expect(cleanTopic(bad)).toBe('')
})

test('T-717: add writes "[topic]" and refuses a note without a good topic; the duplicate check ignores topics', () => {
  const r = orgMemAdd('', [n('one trap here', 'Board UI'), n('the topic is missing', ''), n('bad topic', 'a/b')], D)
  expect(r.text).toBe(`- ${D} [board ui] one trap here\n`)
  expect(r.noTopic).toEqual(['the topic is missing', 'bad topic'])
  // the same lesson under another topic is still a repeat, also against an old line without a topic
  expect(orgMemAdd(r.text, [n('One trap here.', 'tests')], D).repeats).toEqual(['One trap here.'])
  expect(orgMemAdd(`- ${D}: one trap here\n`, [n('One trap here.', 'tests')], D).repeats).toEqual(['One trap here.'])
})

test('T-717: replace keeps the note\'s topic, or changes it when given; a bad topic is refused', () => {
  const g = `- 2026-11-18 [tests] run one test file\n- 2026-11-18: an old note without topic\n`
  expect(orgMemReplace(g, 1, 'run one test file with test-files.sh', D).text.split('\n')[0]).toBe(`- ${D} [tests] run one test file with test-files.sh`)
  expect(orgMemReplace(g, 1, 'run one test file with test-files.sh', D, 'Scripts').text.split('\n')[0]).toBe(`- ${D} [scripts] run one test file with test-files.sh`)
  expect(orgMemReplace(g, 2, 'an old note, now better', D).text.split('\n')[1]).toBe(`- ${D} [unsorted] an old note, now better`)
  const bad = orgMemReplace(g, 1, 'x y z', D, 'no/slash')
  expect(bad.why).toContain('a topic is a short name')
  expect(bad.text).toBe(g)
})

test('T-717: the topic action relabels several notes at once (keeping dates and texts), renames a topic with from, and refuses a bad name', () => {
  const g = `- 2026-11-18: a\n- ${D} [git] b\n\n- by hand c\n- ${D} [git] d\n`
  const r = orgMemSetTopic(g, '1, #3 9', 'Tests', undefined, D)
  expect(r.why).toBe(undefined)
  expect(r.missing).toEqual(['9'])
  expect(r.changed.map(x => x.n)).toEqual([1, 3])
  expect(r.text).toBe(`- 2026-11-18 [tests] a\n- ${D} [git] b\n\n- ${D} [tests] by hand c\n- ${D} [git] d\n`)
  // rename / merge: every note of topic git
  const m = orgMemSetTopic(r.text, undefined, 'workflow', 'git')
  expect(m.text).toBe(`- 2026-11-18 [tests] a\n- ${D} [workflow] b\n\n- ${D} [tests] by hand c\n- ${D} [workflow] d\n`)
  expect(orgMemTopics(orgMemNotes(m.text))).toEqual([{ topic: 'tests', count: 2 }, { topic: 'workflow', count: 2 }])
  for (const bad of ['', 'no/slash', 'x'.repeat(30)]) {
    const b = orgMemSetTopic(g, '1', bad)
    expect(b.why).toContain('a topic is a short name')
    expect(b.text).toBe(g)
  }
  expect(orgMemSetTopic(g, '9', 'tests').why).toContain('names no note')
  expect(orgMemSetTopic(g, undefined, 'tests', 'nope').why).toContain('no note has topic "nope"')
})

test('T-717: list shows each note with its number and topic, then the topics with their counts (biggest first)', () => {
  const g = `- 2026-11-18: a\n- ${D} [git] b\n- ${D} [git] c\n`
  expect(orgMemList(g, '.symcc/org-mem.md')).toBe(`.symcc/org-mem.md: 3 notes (at most ${ORG_MEM_MAX_LINES}), oldest first:\n#1 2026-11-18 [unsorted] a\n#2 ${D} [git] b\n#3 ${D} [git] c\nTopics (2): git 2, unsorted 1`)
  // a topic disappears when its last note goes
  expect(orgMemList(orgMemRemove(g, 1).text, '.symcc/org-mem.md')).toContain('Topics (1): git 2')
})

test('T-1230: org-mem notes follow their repo: a topic starting with the project name', () => {
  const g = `- ${D} [tests] general\n- ${D} [api · tests] api one\n- ${D} [web · ui] web one\n- ${D} [my-app] dotted\n- ${D}: old line\n`
  const all = ['api', 'web', 'my_app']
  const lines = (s: string | null | undefined) => String(s ?? '').split('\n').filter(Boolean).map(l => l.replace(/^- \S+:? (\[[^\]]*\] )?/, ''))
  // a worker on api: general notes and api's, not web's
  expect(lines(orgMemForProjects(g, all, ['api']))).toEqual(['general', 'api one', 'old line'])
  // "." and "_" in a project name read as "-"
  expect(lines(orgMemForProjects(g, all, ['my_app']))).toEqual(['general', 'dotted', 'old line'])
  // a scout on two repos
  expect(lines(orgMemForProjects(g, all, ['api', 'web']))).toEqual(['general', 'api one', 'web one', 'old line'])
  // no project, or a board with no projects: everything, as written
  expect(orgMemForProjects(g, all, undefined)).toBe(g)
  expect(orgMemForProjects(g, all, [])).toBe(g)
  expect(orgMemForProjects(g, [], ['api'])).toBe(g)
})

test('T-1499: the debrief and the report ask for checklist suggestions; such a line is kept whole and reaches the lead', () => {
  for (const text of [DEBRIEF_TEXT, LEARNED_ASK]) {
    expect(text).toContain('"Your role" in your prompt')
    expect(text).toContain('checklist <role>: add "<line>" | checklist <role>: replace "<old line>" with "<new line>" | checklist <role>: remove "<line>"')
    expect(text).toContain('one line at a time')
  }
  const line = 'checklist general: add "Check the OpenCode side"'
  const kept = addSuggestions(undefined, `Suggested for org-mem:\n- ${line}\n- none`, true)
  expect(kept).toEqual([line])
  expect(suggestedText('T-5', kept, 'symcc orgmem')).toContain(`- ${line}`)
  const long = `checklist general: replace "${'old '.repeat(20).trim()}" with "${'new '.repeat(20).trim()}"`
  expect(long.length).toBeGreaterThan(LEARNED_LINE_CHARS)
  expect(addSuggestions(undefined, `Learned:\n- ${long}`)).toEqual([long])
})

test('T-1678: a hand-edited org-mem line over 400 characters is cut to 400 with "…", and a cut on a space drops the space', () => {
  const line = `- ${D} [tests] ${'x'.repeat(377)} yyyyyyyyyyyyyyyyyy`
  const shown = orgMemSection(`${line}\n`, '.symcc/org-mem.md').split('\n').find(l => l.startsWith(`- ${D}`)) ?? ''
  expect(shown.length).toBeLessThan(400)
  expect(shown.endsWith('x…')).toBe(true)
})

test('T-1850: a note whose topic has file patterns reaches only tasks whose files match; a topic without patterns, a scout and a task with no files get every note', () => {
  const g = `- ${D} [ui · surfaces] vscode only\n- ${D} [css] css only\n- ${D} [tests] for everyone\n`
  const topics = parseOrgMemTopics(orgMemTopicsText({ 'ui · surfaces': ['src/hosts/vscode/'], css: ['src/**/*.css'] }))
  expect(topics).toEqual({ css: ['src/**/*.css'], 'ui · surfaces': ['src/hosts/vscode/'] })
  const texts = (s: string | null | undefined) => orgMemNotes(s).map(x => x.text).reverse()
  expect(texts(orgMemForFiles(g, topics, ['src/hosts/vscode/view.ts']))).toEqual(['vscode only', 'for everyone'])
  expect(texts(orgMemForFiles(g, topics, ['src/engine/core/']))).toEqual(['for everyone'])
  expect(texts(orgMemForFiles(g, topics, ['src/hosts/vscode/extension/webview/scouts.css']))).toEqual(['vscode only', 'css only', 'for everyone'])
  // a task's folder that holds a topic's folder gets its notes too
  expect(texts(orgMemForFiles(g, topics, ['src/hosts/']))).toEqual(['vscode only', 'for everyone'])
  // T-1863: a glob whose fixed folder holds a topic's folder gets its notes; one elsewhere does not
  expect(texts(orgMemForFiles(g, topics, ['src/**/*.ts']))).toEqual(['vscode only', 'for everyone'])
  expect(texts(orgMemForFiles(g, topics, ['src/hosts/vscode/ext/**/*.ts']))).toEqual(['vscode only', 'for everyone'])
  expect(texts(orgMemForFiles(g, topics, ['docs/**/*.md']))).toEqual(['for everyone'])
  // no files (a scout, a task with none): every note, as written
  expect(orgMemForFiles(g, topics, undefined)).toBe(g)
  expect(orgMemForFiles(g, topics, [])).toBe(g)
  expect(orgMemForFiles(g, {}, ['src/engine/core/'])).toBe(g)
  // setting and clearing a topic's patterns; a broken file reads as none
  expect(orgMemSetFiles(topics, 'css', [])).toEqual({ 'ui · surfaces': ['src/hosts/vscode/'] })
  expect(orgMemSetFiles({}, 'css', [' src/a/ ', '', 'src/a/'])).toEqual({ css: ['src/a/'] })
  expect(parseOrgMemTopics('not json')).toEqual({})
  expect(parseOrgMemTopics('{"Bad/Name": ["x"], "ok": [], "fine": ["src/", 3]}')).toEqual({ fine: ['src/'] })
  expect(orgMemList(g, '.symcc/org-mem.md', { topics })).toContain('ui · surfaces 1 (files: src/hosts/vscode/)')
})

test('T-1850: a note keeps a headline in org-mem.md and its details go in their own file; the prompt shows the headline with the path; a suggestion\'s indented lines are its details', () => {
  const long = 'Why: '.concat('the vscode webview needs a rebuild after each change. '.repeat(40))
  const r = orgMemAdd('', [{ text: 'Rebuild the webview before its spec.', topic: 'ui', details: `${long}\r\n  second line  \n` }, { text: 'A plain note without more.', topic: 'ui' }], D)
  expect(r.text).toBe(`- ${D} [ui] Rebuild the webview before its spec.\n- ${D} [ui] A plain note without more.\n`)
  expect(r.withDetails).toEqual([{ text: 'Rebuild the webview before its spec.', details: `${long.trimEnd()}\n  second line` }])
  const file = orgMemDetailsFile('.symcc', 'Rebuild the webview before its spec.')
  expect(file).toBe(`.symcc/org-mem/${orgMemNoteKey('Rebuild the webview before its spec.')}.md`)
  const p = orgMemSection(r.text, '.symcc/org-mem.md', { has: t => (t.startsWith('Rebuild') ? file : undefined), folder: '.symcc/org-mem/' })
  expect(p).toContain(`- ${D} [ui] Rebuild the webview before its spec. → details: ${file}\n`)
  expect(p).toContain(`- ${D} [ui] A plain note without more.\n`)
  expect(p).toContain('Details of these notes are in .symcc/org-mem/; open one when its headline matters for your task.')
  expect(orgMemSection(r.text, '.symcc/org-mem.md')).not.toContain('Details of these notes')
  // a headline over 100 is still refused, with the hint
  expect(orgMemAdd('', [{ text: 'x'.repeat(101), topic: 'ui', details: 'more' }], D).long).toEqual(['note 1 is 101 characters; the limit is 100: shorten it and put the rest in details'])
  // a suggestion with indented lines under it keeps them as its details, and they reach the lead whole
  const reason = 'A long reason. '.repeat(30).trim()
  const kept = addSuggestions(undefined, `done\n\nLearned:\n- Rebuild the webview first.\n    It reads editor/webview/webview.js, built by scripts/build-editor.sh.\n    ${reason}\n- A second one.`)
  expect(kept).toEqual([`Rebuild the webview first.\nIt reads editor/webview/webview.js, built by scripts/build-editor.sh.\n${reason}`, 'A second one.'])
  const said = suggestedText('T-5', kept, 'symcc orgmem')
  expect(said).toContain("indented lines under one are its details, for add's details")
  expect(said).toContain(`- Rebuild the webview first.\n    It reads editor/webview/webview.js, built by scripts/build-editor.sh.\n    ${reason}\n- A second one.`)
  expect(addSuggestions(undefined, 'Suggested for org-mem:\n- One.\n  its details', true)).toEqual(['One.\nits details'])
  expect(addSuggestions(undefined, '- One.\n  its details\n- Two.', true)).toEqual(['One.\nits details', 'Two.'])
})

/** T-1851: a fake host with org-mem files in memory (rename included), the project at /repo. */
function memHost() {
  S.root = '/repo'
  S.projects = {}
  const files = new Map<string, string>()
  const fs = memoryFs(files)
  const host = fakeHost({ fs: { ...fs, rename: async (a: string, b: string) => void (files.set(b, files.get(a)!), files.delete(a)) } }).host
  return { host, files }
}

test('T-1852: a headline edited by hand in org-mem.md cuts it off its details file, and orgmem list names that file with its first line', async () => {
  const { host, files } = memHost()
  host.fs.list = async (dir: string) =>
    [...files.keys()].filter(p => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(p => ({ name: p.slice(dir.length + 1), kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false }))
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webveiw before its spec.', topic: 'ui', details: 'Run bun run build first.\nThen the spec.' }] })).toContain('details in')
  const old = `/repo/${orgMemDetailsFile('.symcc', 'Rebuild the webveiw before its spec.')}`
  expect(files.has(old)).toBe(true)
  expect(await orgMemTool(host, { action: 'list' })).not.toContain('Details files with no note')
  files.set('/repo/.symcc/org-mem.md', files.get('/repo/.symcc/org-mem.md')!.replace('webveiw', 'webview'))
  const list = await orgMemTool(host, { action: 'list' })
  expect(list).toContain(`Details files with no note: ${old.slice('/repo/'.length)} (first line: Run bun run build first.)`)
  expect(list).toContain('Rebuild the webview before its spec.')
  // reattached with replace and its details, the old file is no longer listed once deleted
  expect(await orgMemTool(host, { action: 'replace', which: 1, by: 'Rebuild the webview before its spec.', details: files.get(old)! })).toContain('details in')
  files.delete(old)
  expect(await orgMemTool(host, { action: 'list' })).not.toContain('Details files with no note')
})

test('T-1851: renaming a topic with from moves its file patterns to the new name; the old name is gone from the topic files', async () => {
  const { host, files } = memHost()
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webview before its spec.', topic: 'ui' }] })).toContain('Added to')
  expect(await orgMemTool(host, { action: 'topic', topic: 'ui', when: ['src/hosts/vscode/'] })).toContain('now reaches only tasks whose files match src/hosts/vscode/')
  const said = await orgMemTool(host, { action: 'topic', topic: 'ui · surfaces', from: 'ui' })
  expect(said).toContain('Topic "ui"\'s files (src/hosts/vscode/) moved to "ui · surfaces"')
  expect(said).toContain('Set topic "ui · surfaces" on note 1')
  expect(parseOrgMemTopics(files.get('/repo/.symcc/org-mem-topics.json'))).toEqual({ 'ui · surfaces': ['src/hosts/vscode/'] })
  // (1) a task on other files no longer gets the note; one on the topic's files still does
  expect(await orgMemText(host, undefined, { files: ['src/tests/x.ts'] })).not.toContain('Rebuild the webview')
  expect(await orgMemText(host, undefined, { files: ['src/hosts/vscode/view.ts'] })).toContain('Rebuild the webview')
  // (2) list shows the patterns on the new topic and no "ui" left with files but no notes
  const list = await orgMemTool(host, { action: 'list' })
  expect(list).toContain('ui · surfaces 1 (files: src/hosts/vscode/)')
  expect(list).not.toContain('Topics with files but no notes')
  // the next call still works
  expect(await orgMemTool(host, { action: 'topic', topic: 'ui', from: 'ui · surfaces' })).toContain('moved to "ui"')
})

test('T-1851: merging a topic with from into one that has its own file patterns keeps the target\'s and says the old ones were dropped', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webview before its spec.', topic: 'ui' }, { text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  await orgMemTool(host, { action: 'topic', topic: 'ui', when: ['src/hosts/vscode/'] })
  await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })
  const said = await orgMemTool(host, { action: 'topic', topic: 'surfaces', from: 'ui' })
  expect(said).toContain('Topic "ui"\'s files (src/hosts/vscode/) were dropped: "surfaces" keeps its own (src/engine/core/).')
  expect(parseOrgMemTopics(files.get('/repo/.symcc/org-mem-topics.json'))).toEqual({ surfaces: ['src/engine/core/'] })
  const list = await orgMemTool(host, { action: 'list' })
  expect(list).toContain('surfaces 2 (files: src/engine/core/)')
  expect(list).not.toContain('Topics with files but no notes')
})

test('T-1854: a from rename that changes no note leaves the topic files alone too', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  await orgMemTool(host, { action: 'topic', topic: 'ui', when: ['src/hosts/vscode/'] })
  await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })
  const said = await orgMemTool(host, { action: 'topic', topic: 'surfaces', from: 'ui' })
  expect(said).toContain('Topics not changed')
  expect(said).not.toContain('were dropped')
  expect(parseOrgMemTopics(files.get('/repo/.symcc/org-mem-topics.json'))).toEqual({ ui: ['src/hosts/vscode/'], surfaces: ['src/engine/core/'] })
  // the next call still works
  expect(await orgMemTool(host, { action: 'topic', topic: 'ui', when: [] })).toContain('Topic "ui" has no files now')
})

test('T-1856: a topics file with a JSON mistake is reported and never written over; prompts still ignore it', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webview before its spec.', topic: 'ui' }, { text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  const broken = '{\n  "ui": ["src/hosts/vscode/"],\n}\n'
  files.set('/repo/.symcc/org-mem-topics.json', broken)
  const notes = files.get('/repo/.symcc/org-mem.md')
  // (1) when is refused and the file is left as it is
  const a = await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })
  expect(a).toContain("Topics not changed: .symcc/org-mem-topics.json can't be read (")
  expect(a).toContain('fix or delete it first.')
  expect(files.get('/repo/.symcc/org-mem-topics.json')).toBe(broken)
  // (2) a from move is refused too, and the notes keep their topics
  const b = await orgMemTool(host, { action: 'topic', topic: 'ui · surfaces', from: 'ui' })
  expect(b).toContain('Topics not changed')
  expect(files.get('/repo/.symcc/org-mem-topics.json')).toBe(broken)
  expect(files.get('/repo/.symcc/org-mem.md')).toBe(notes)
  // (3) list says it can't be read; a prompt still gets every note
  expect(await orgMemTool(host, { action: 'list' })).toContain("org-mem-topics.json can't be read: its file patterns are ignored.")
  expect(await orgMemText(host, undefined, { files: ['src/tests/x.ts'] })).toContain('Rebuild the webview')
  // a missing file: no warning, and the next call works again
  files.delete('/repo/.symcc/org-mem-topics.json')
  expect(await orgMemTool(host, { action: 'list' })).not.toContain("can't be read")
  expect(await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })).toContain('now reaches only tasks')
})

test('T-1874: a topics file with a bad entry is reported and never written over', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webview before its spec.', topic: 'ui' }, { text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  const bad = '{"ui":"src/","tests":["src/tests/"]}'
  files.set('/repo/.symcc/org-mem-topics.json', bad)
  const list = await orgMemTool(host, { action: 'list' })
  expect(list).toContain("org-mem-topics.json can't be read: its file patterns are ignored.")
  expect(list).toContain('"ui": expected a list of patterns')
  const a = await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })
  expect(a).toContain('Topics not changed: ')
  expect(a).toContain('"ui": expected a list of patterns')
  expect(files.get('/repo/.symcc/org-mem-topics.json')).toBe(bad)
  // a bad topic name and a list with a non-string are named too
  files.set('/repo/.symcc/org-mem-topics.json', '{"Bad/Name":["x"],"fine":["src/",3]}')
  const l2 = await orgMemTool(host, { action: 'list' })
  expect(l2).toContain('"Bad/Name": not a good topic name')
  expect(l2).toContain('"fine": expected a list of patterns')
  // an empty list is no problem, and writes work again
  files.set('/repo/.symcc/org-mem-topics.json', '{"x": []}')
  expect(await orgMemTool(host, { action: 'list' })).not.toContain("can't be read")
  expect(await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })).toContain('now reaches only tasks')
})

test('T-1879: two topic names that clean to one topic are reported and the file is never written over', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Rebuild the webview before its spec.', topic: 'ui' }, { text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  const dup = '{"ui":["a/"],"UI":["b/"]}'
  files.set('/repo/.symcc/org-mem-topics.json', dup)
  expect(orgMemTopicsProblem(dup)).toBe('"UI": same topic as "ui"')
  const list = await orgMemTool(host, { action: 'list' })
  expect(list).toContain('"UI": same topic as "ui"')
  const a = await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })
  expect(a).toContain('Topics not changed: ')
  expect(a).toContain('"UI": same topic as "ui"')
  expect(files.get('/repo/.symcc/org-mem-topics.json')).toBe(dup)
  // the file fixed by hand: writes work again
  files.set('/repo/.symcc/org-mem-topics.json', '{"ui":["a/"]}')
  expect(await orgMemTool(host, { action: 'topic', topic: 'surfaces', when: ['src/engine/core/'] })).toContain('now reaches only tasks')
})

test('T-1874: a topics file that is there but can\'t be read is reported and never written over; a missing one is fine', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Terminal text is cut by width.', topic: 'surfaces' }] })
  const kept = '{"surfaces":["src/engine/core/"]}'
  files.set('/repo/.symcc/org-mem-topics.json', kept)
  const read = host.fs.read
  host.fs.read = async p => (p.endsWith('org-mem-topics.json') ? Promise.reject(new Error('EACCES: permission denied')) : read(p))
  const a = await orgMemTool(host, { action: 'topic', topic: 'ui', when: ['src/hosts/vscode/'] })
  expect(a).toContain("Topics not changed: .symcc/org-mem-topics.json can't be read (EACCES: permission denied)")
  expect(files.get('/repo/.symcc/org-mem-topics.json')).toBe(kept)
  expect(await orgMemTool(host, { action: 'list' })).toContain('Why: EACCES: permission denied.')
  // the read works again: so does the next call
  host.fs.read = read
  expect(await orgMemTool(host, { action: 'topic', topic: 'ui', when: ['src/hosts/vscode/'] })).toContain('now reaches only tasks')
  files.delete('/repo/.symcc/org-mem-topics.json')
  expect(await orgMemTool(host, { action: 'list' })).not.toContain("can't be read")
})

test('T-1905: an org-mem.md that is there but can\'t be read is never written over by add, replace, remove or topic; list says why', async () => {
  const { host, files } = memHost()
  await orgMemTool(host, { action: 'add', notes: [{ text: 'Terminal text is cut by width.', topic: 'surfaces' }, { text: 'Rebuild the webview first.', topic: 'ui' }] })
  const F = '/repo/.symcc/org-mem.md'
  const kept = files.get(F)!
  const read = host.fs.read
  host.fs.read = async p => (p === F ? Promise.reject(new Error('EACCES: permission denied')) : read(p))
  const before = new Map(files)
  const why = ".symcc/org-mem.md can't be read (EACCES: permission denied); fix it first"
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'A new lesson here.', topic: 'tests', details: 'More about it.' }] })).toContain(`Nothing changed: ${why}`)
  expect(await orgMemTool(host, { action: 'replace', which: 1, by: 'Terminal text is cut by cells.' })).toContain(`Nothing changed: ${why}`)
  expect(await orgMemTool(host, { action: 'remove', which: 1 })).toContain(`Nothing changed: ${why}`)
  expect(await orgMemTool(host, { action: 'topic', which: '1,2', topic: 'misc' })).toContain(`Nothing changed: ${why}`)
  expect(await deleteOrgMem(host, 1)).toEqual({ ok: false, text: `Nothing changed: ${why}.` })
  expect(files).toEqual(before)
  expect(files.get(F)).toBe(kept)
  expect([...files.keys()].some(f => f.startsWith('/repo/.symcc/org-mem/'))).toBe(false)
  expect(await orgMemTool(host, { action: 'list' })).toContain(".symcc/org-mem.md can't be read (EACCES: permission denied)")
  expect(await orgMemText(host)).toBe('')
  // the read works again: add appends after the old notes
  host.fs.read = read
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'A new lesson here.', topic: 'tests' }] })).toContain('Added to')
  expect(files.get(F)!.startsWith(kept)).toBe(true)
  expect(files.get(F)).toContain('A new lesson here.')
  expect(await orgMemTool(host, { action: 'remove', which: 1 })).toContain('Removed note 1')
})

test('T-1905: a missing org-mem.md in a project path holding "permission" or "eio" is no notes; its first add works', async () => {
  const { host, files } = memHost()
  S.root = '/Users/x/permissions-eio'
  const read = host.fs.read
  host.fs.read = async p => (files.has(p) ? read(p) : Promise.reject(Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: 'ENOENT' })))
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'A lesson about things.', topic: 'tests' }] })).toContain('Added to')
  expect(files.get('/Users/x/permissions-eio/.symcc/org-mem.md')).toContain('A lesson about things.')
  // no code: the message start says ENOENT, the path in it is not read as a reason
  files.delete('/Users/x/permissions-eio/.symcc/org-mem.md')
  host.fs.read = async p => (files.has(p) ? read(p) : Promise.reject(new Error(`ENOENT: no such file or directory, open '${p}'`)))
  expect(await orgMemTool(host, { action: 'add', notes: [{ text: 'Another lesson here.', topic: 'tests' }] })).toContain('Added to')
  // a code that says the file is there still refuses
  host.fs.read = async p => (p.endsWith('/org-mem.md') ? Promise.reject(Object.assign(new Error(`open '${p}'`), { code: 'EACCES' })) : read(p))
  expect(await orgMemTool(host, { action: 'remove', which: 1 })).toContain("can't be read")
  expect(files.get('/Users/x/permissions-eio/.symcc/org-mem.md')).toContain('Another lesson here.')
})

test('T-2171: orgMemNow lists the details folder once and reads details only for notes with a file there: at most 2 + (notes with details) fs calls', async () => {
  const { host, files } = memHost()
  const notes = Array.from({ length: 57 }, (_, i) => `- 2026-11-20 [tests] note number ${i + 1}`)
  files.set('/repo/.symcc/org-mem.md', `${notes.join('\n')}\n`)
  const withD = ['note number 3', 'note number 40']
  for (const t of withD) files.set(`/repo/${orgMemDetailsFile('.symcc', t)}`, `More on ${t}.\n\n`)
  // a stray file and a folder in the details folder are no note's details
  files.set('/repo/.symcc/org-mem/stray.md', 'x')
  let calls = 0
  const fs = host.fs
  const counted = (f: (...a: never[]) => unknown) => (...a: never[]) => (calls++, f(...a))
  host.fs = { ...fs, read: counted(fs.read) as typeof fs.read, exists: counted(fs.exists) as typeof fs.exists, stat: counted(fs.stat) as typeof fs.stat,
    list: counted(async (dir: string) => [...files.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => ({ name: p.slice(dir.length + 1), kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false })).concat([{ name: 'sub', kind: 'dir' as never, size: 0, mtimeMs: 0, isLink: false }])) as typeof fs.list }
  const om = await orgMemNow(host)
  expect(om.notes.length).toBe(57)
  expect(om.notes.filter(n => n.details).map(n => [n.text, n.details]).sort()).toEqual(withD.map(t => [t, `More on ${t}.`]).sort())
  expect(calls).toBe(2 + withD.length)
  // a details folder that can't be listed (missing, no permission): no details, the notes as before, and the next call works
  calls = 0
  const list = host.fs.list
  host.fs.list = async () => Promise.reject(Object.assign(new Error('no folder'), { code: 'ENOENT' }))
  const none = await orgMemNow(host)
  expect([none.notes.length, none.notes.some(n => n.details)]).toEqual([57, false])
  host.fs.list = list
  expect((await orgMemNow(host)).notes.filter(n => n.details).length).toBe(2)
  // no notes (the file is gone): its read and the check that it is missing, no listing
  files.delete('/repo/.symcc/org-mem.md')
  calls = 0
  expect((await orgMemNow(host)).notes).toEqual([])
  expect(calls).toBe(2)
})
