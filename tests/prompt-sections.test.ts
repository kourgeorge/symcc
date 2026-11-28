// T-851: a worker's prompt is sections in a fixed order (a registry), with an earlier-tries table, the owner's words,
// the lead's notes apart from the text, and {{task.<path>}} for any task fact. All of it is pure.
import { expect, test } from 'claude-code/testing'
import type { SymccTask } from '../types'
import { buildPrompt, PROMPT_SECTIONS, PROMPT_ORDER, promptTemplate, type PromptSection } from '../hooks/core/prompt-sections'
import { fillPlaceholders, taskValue } from '../hooks/core/prompt-fill'
import { fillPrompt, fillRole, ROLE_PLACEHOLDERS, promptSectionLines } from '../hooks/core/prompts'
import { roleSection, leadRoleText } from '../hooks/core/roles'
import { splitLeadNotes, leadNotesText, withOwnerAnswer } from '../hooks/core/lead-notes'
import { checkerEntry, checkerProblems } from '../hooks/core/checker'
import checkerText from '../prompts/checker'
import { firstFinding,triesRows,triesTable } from '../hooks/core/tries-table'
import { addDetailsText } from '../hooks/core/timeline'
import { hist } from './timeline-fixture'

const task = (over: Partial<SymccTask> = {}): SymccTask =>
  ({ id: 'T-7', title: 'Do it', details: 'Make it work.', files: ['src/a.ts', 'src/b.ts'], status: 'doing', note: '', priority: 1, after: [], attempts: 1, timeline: [], branch: null, created_at: '', updated_at: '', origin: { by: 'owner', why: 'the owner wants it', request: 'please make it work\nand fast', at: '' }, ...over }) as SymccTask

const values = (t: SymccTask): Record<string, string> => ({ name: 'symcc', task_id: t.id, title: t.title, details: t.details, branch: 'symcc/T-7', folder: '/w/T-7', kind: '\nThe task type is change.\n', kind_name: 'change', role_name: 'general', role: '', org_mem: '', learned: '', ask: 'ASK', files: 'F', test_command: 'TESTS', file_tools: 'Edit' })

const headings = (p: string) => [...p.matchAll(/^#{1,2} (.*)$/gm)].map(m => m[1]!)

test('(a) a change prompt has its sections in the fixed order, and an empty section is left out', () => {
  const t = task({ timeline: hist('try 1: Fixed it. → tests failed: 2 failed') , test_output: '$ npm test (exit 1)\nboom' })
  const p = fillPrompt('change', { ...values(t), org_mem: 'Organizational memory (org-mem): notes\n- a', role: '## Your role: tester\n- check' }, t)
  expect(headings(p)).toEqual(['Task T-7: Do it', "Why, in the owner's words", 'What to do', 'Your role: tester', 'Files you may change', 'Where you work', 'Earlier tries', 'Last failure in full', 'Tests', 'Rules', 'Notes from earlier agents', "When you're done"])
  // no lead notes, no commits, no org-mem, no failure, no tries, no role: those sections are not there at all (no empty heading)
  const bare = task({ origin: undefined })
  const q = fillPrompt('change', values(bare), bare)
  expect(headings(q)).toEqual(['Task T-7: Do it', 'What to do', 'Files you may change', 'Where you work', 'Tests', 'Rules', "When you're done"])
  expect(q).not.toMatch(/^## .*\n\n(##|$)/m)
})

test('(b) the tries table gives one row per try with its ending and reason, and has no lead note', () => {
  const t = task({
    attempts: 3,
    timeline: [
      ...hist('created by the lead because x', 'try 1: Added the parser. Then more words. → the checker found problems: the save button is never enabled'),
      { kind: 'checker-problems', text: 'try 1: checker found problems: Problem: the save button is never enabled. Also no test.', try: 1 },
      ...hist('try 2: Fixed the button. → tests failed: 2 failed in a.test.ts', 'try 3: Merged main by hand. → conflicts with the latest main (after 1 automatic retry)'),
      { kind: 'note', text: 'the lead added a note: “NOTE-SECRET”' },
      { kind: 'stage', text: 'try 3: checker started', try: 3, step: 'checker' },
    ],
  })
  const rows = triesRows(t)
  expect(rows.map(r => [r.try, r.ended])).toEqual([[1, 'sent back by the checker'], [2, 'tests failed'], [3, 'clash with main']])
  expect(rows[0]!.said).toBe('Added the parser.')
  expect(rows[0]!.finding).toBe('the save button is never enabled.')
  expect(rows[1]!.reason).toBe('tests failed: 2 failed in a.test.ts')
  expect(rows[2]!.reason).toContain('conflicts with the latest main')
  const table = triesTable(t)!
  expect(table.split('\n')).toHaveLength(5)
  expect(table).not.toContain('NOTE-SECRET')
  expect(table).not.toContain('…')
  // only the last 5 tries
  const many = task({ timeline: hist(...[1, 2, 3, 4, 5, 6, 7].map(n => `try ${n}: said ${n}. → tests failed: x${n}`)) })
  expect(triesRows(many).map(r => r.try)).toEqual([3, 4, 5, 6, 7])
  expect(triesTable(task())).toBeNull()
})

test('(c) the lead\'s notes are split from "What to do" and listed oldest first under their heading', () => {
  let d = 'Make it work.\n\nDone when: it works.'
  d = addDetailsText(d, 'first note', '2026-11-20')
  d = addDetailsText(d, 'second note', '2026-11-21')
  expect(splitLeadNotes(d)).toEqual({ text: 'Make it work.\n\nDone when: it works.', notes: [{ day: '2026-11-20', text: 'first note' }, { day: '2026-11-21', text: 'second note' }] })
  expect(leadNotesText([])).toBeNull()
  const t = task({ details: d })
  const p = fillPrompt('change', values(t), t)
  const what = p.slice(p.indexOf('## What to do'), p.indexOf('## Notes from the lead'))
  expect(what).toContain('Done when: it works.')
  expect(what).not.toContain('Note (lead')
  const notes = p.slice(p.indexOf('## Notes from the lead'), p.indexOf('## Files you may change'))
  expect(notes).toContain('Where a note and the text above differ, the newest note wins.')
  expect(notes.indexOf('first note')).toBeGreaterThan(0)
  expect(notes.indexOf('second note')).toBeGreaterThan(notes.indexOf('first note'))
  // the owner's answer stays in the text
  expect(splitLeadNotes(`A\n\nNote (lead, 2026-11-20): n\n\nOwner's answer: yes`).text).toBe("A\n\nOwner's answer: yes")
})

test('withOwnerAnswer adds the answer as a paragraph that splitLeadNotes keeps in the text', () => {
  expect(withOwnerAnswer('Do it.  \n', 'yes')).toBe("Do it.\n\nOwner's answer: yes")
  expect(withOwnerAnswer('Do it.', 'Use Foo', 'Which name?')).toBe(`Do it.\n\nOwner's answer to "Which name?": Use Foo`)
  expect(withOwnerAnswer('Do it.', 'yes', '')).toBe("Do it.\n\nOwner's answer: yes")
  const d = withOwnerAnswer('Do it.\n\nNote (lead, 2026-11-20): n', 'Use Foo', 'Which name?')
  expect(splitLeadNotes(d)).toEqual({ text: `Do it.\n\nOwner's answer to "Which name?": Use Foo`, notes: [{ day: '2026-11-20', text: 'n' }] })
})

test("(d) the owner's request and the why line come under \"Why, in the owner's words\"", () => {
  const t = task()
  const p = fillPrompt('change', values(t), t)
  const why = p.slice(p.indexOf("## Why, in the owner's words"), p.indexOf('## What to do'))
  expect(why).toContain('the owner wants it')
  expect(why).toContain('> please make it work\n> and fast')
})

test('(e) {{task.<path>}} fills any task field in a prompt and in a role checklist; a missing path is empty; details text is never filled', () => {
  const t = task({ details: 'see {{task.title}} and {{files}}' })
  expect(taskValue(t, 'origin.request')).toBe('please make it work\nand fast')
  expect(taskValue(t, 'files')).toBe('src/a.ts\nsrc/b.ts')
  expect(taskValue(t, 'origin')).toContain('why: the owner wants it')
  expect(taskValue(t, 'nope.deeper')).toBe('')
  expect(taskValue(t, '__proto__')).toBe('')
  expect(taskValue(t, 'constructor.name')).toBe('')
  // in a built-in prompt (a section's fixed words) and in the details
  const sections: PromptSection[] = [{ name: 'extra', kinds: ['change'], heading: 'Extra', about: 'x', template: () => '', text: c => fillPlaceholders('R: {{task.origin.request}} / F: {{task.files}} / M: [{{task.nope}}]', c.values, c.values, c.task) }]
  const p = buildPrompt({ kind: 'change', values: values(t), task: t }, sections, { ...PROMPT_ORDER, change: ['extra'] })
  expect(p).toBe('## Extra\n\nR: please make it work\nand fast / F: src/a.ts\nsrc/b.ts / M: []')
  // in a role checklist (a role needs no code to pull in a task fact)
  const role = { name: 'tester', description: 'd', skills: [], prompt: '- ask: {{task.origin.request}}\n- files: {{task.files}}\n- none: [{{task.nope}}]' }
  const rs = roleSection(role, values(t), t)
  expect(rs).toBe('## Your role: tester\n- ask: please make it work\nand fast\n- files: src/a.ts\nsrc/b.ts\n- none: []')
  expect(fillRole('{{task.title}}', {}, t)).toBe('Do it')
  expect(fillRole('{{task.title}}', {})).toBe('{{task.title}}')
  // the details text is never filled in, even through the whole prompt
  const full = fillPrompt('change', values(t), t)
  expect(full).toContain('see {{task.title}} and {{files}}')
  expect(Object.keys(ROLE_PLACEHOLDERS)).toContain('task.<path>')
})

test('(f) a section added to the registry shows up in its place', () => {
  const t = task({ timeline: [] })
  const extra: PromptSection = { name: 'priority', kinds: ['change'], heading: 'How urgent', about: 'urgency', template: () => '{{task.priority}}', text: c => `priority ${c.task?.priority}` }
  const order = { ...PROMPT_ORDER, change: PROMPT_ORDER.change.flatMap(n => (n === 'files' ? ['priority', n] : [n])) }
  const p = buildPrompt({ kind: 'change', values: values(t), task: t }, [...PROMPT_SECTIONS, extra], order)
  const hs = headings(p)
  expect(hs.indexOf('How urgent')).toBe(hs.indexOf('Files you may change') - 1)
  expect(p).toContain('## How urgent\n\npriority 1')
  expect(promptTemplate('change', [...PROMPT_SECTIONS, extra], order)).toContain('## How urgent\n\n{{task.priority}}')
  // without a place in the order it is not in the prompt
  expect(buildPrompt({ kind: 'change', values: values(t), task: t }, [...PROMPT_SECTIONS, extra])).not.toContain('How urgent')
})

test('(g) the investigation and checker prompts get their sections too', () => {
  const t = task({ kind: 'investigation' } as Partial<SymccTask>)
  const v = { ...values(t), kind_name: 'investigation' }
  const q = fillPrompt('investigation', { ...v, ask_more: '' }, t)
  expect(headings(q)).toEqual(['Task T-7: Do it', "Why, in the owner's words", 'What to do', 'Where you work', 'Rules', "When you're done"])
  const c = buildPrompt({ kind: 'checker', task: t, values: { ...v, into: 'main', diff: 'D', changed_files: '  a.ts', tests: 'T' } })
  expect(headings(c)).toEqual(['Task T-7: Do it', "Why, in the owner's words", 'What to do', 'What to look for', 'Where you work', 'Files it changed', 'Tests', 'The change', 'Rules', "When you're done"])
  expect(c).toContain('## The change\n\nThe change (from where it left main')
  // the Roles page lists the sections
  expect(promptSectionLines('change')[0]).toContain('who the agent is')
  const role = { name: 'tester', description: 'd', skills: [], prompt: '- x' }
  expect(leadRoleText(role, 'built-in', 'roles/tester.md')).toContain('{{task.<path>}}')
  expect(leadRoleText(role, 'built-in', 'roles/tester.md')).toContain('Files you may change: ')
})

test('T-851: an owner follow-up question after a lead note stays in the text; a finding is the first problem, not the opening sentence; "stopped" keeps its reason', () => {
  const d = `Find out why X is slow.\n\nNote (lead, 2026-11-21): look in hooks/y.ts first\n\nFollow-up question (owner, 2026-11-22): And W?\nThe earlier answer (try 1): ok`
  const s = splitLeadNotes(d)
  expect(s.notes).toEqual([{ day: '2026-11-21', text: 'look in hooks/y.ts first' }])
  expect(s.text).toContain('Follow-up question (owner, 2026-11-22)')
  const t = task({ timeline: [({ kind: 'checker-problems', text: 'try 1: checker found problems: I probed it carefully. Problems:\n- hooks/a.ts:12 crashes on empty input; run X.', try: 1 }), ({ kind: 'stopped', text: 'try 2: stopped before finishing', try: 2, reason: 'stopped' })] as never })
  const rows = triesRows(t)
  expect(rows[0]!.finding).toBe('hooks/a.ts:12 crashes on empty input; run X.')
  expect(rows[1]!.reason).toBe('stopped before finishing')
})

test('T-859: the old-line fallback strips all list and bold marks after "problems:"', () => {
  const t = task({ timeline: [({ kind: 'checker-problems', text: 'try 1: checker found problems: x **Problems:** - a.ts:1 bad', try: 1 })] as never })
  expect(triesRows(t)[0]!.finding).toBe('a.ts:1 bad')
  const u = task({ timeline: [({ kind: 'checker-problems', text: 'try 1: checker found problems: x Problems: 1. * b.ts:2 worse', try: 1 })] as never })
  expect(triesRows(u)[0]!.finding).toBe('b.ts:2 worse')
})

test('T-859: an old squashed line with only list items and no problem text gives an empty finding; abbreviations do not cut a sentence', () => {
  const report = 'I read the diff and ran probes in /tmp.\n\n**What works:**\n- **Band line:** `bandSummary` gives the right text\n- hooks/core/b.ts:4 is fine'
  const squashed = report.replace(/\s+/g, ' ')
  const t = task({ timeline: [({ kind: 'checker-problems', text: `try 1: checker found problems: ${squashed}`, try: 1 })] as never })
  expect(triesRows(t)[0]!.finding).toBe('')
  const u = task({ timeline: [({ kind: 'failed', text: 'try 1: Changed X (e.g. the Y part) and Z. Then more. → tests failed: x', try: 1, result: 'tests failed: x', reason: 'tests' })] as never })
  expect(triesRows(u)[0]!.said).toBe('Changed X (e.g. the Y part) and Z.')
})

const T800 = 'I found one real problem: the /symcc-settings text still shows the stored mode value.\n\n**What works:**\n- **Band line:** `bandSummary` gives the right text\n- Tests pass\n\nProblems:\n- src/settings.ts:40 still shows the stored mode value; run /symcc-settings'

test('T-859: a T-800 shaped report gives its problem, not a "what works" bullet', () => {
  expect(checkerProblems(T800)).toEqual(['src/settings.ts:40 still shows the stored mode value; run /symcc-settings'])
  const flat = `try 1: checker found problems: ${T800.replace(/\s+/g, ' ')}`
  const t = task({ timeline: [({ kind: 'checker-problems', text: flat, try: 1 })] as never })
  expect(triesRows(t)[0]!.finding).toBe('the /symcc-settings text still shows the stored mode value.')
})

test('T-859: a recorded checker result saves its problems on the entry and the table reads them', () => {
  const [kind, text, facts] = checkerEntry('try 1', { ok: false, report: T800 }, '', 1)
  expect(kind).toBe('checker-problems')
  expect(facts!.problems).toEqual(['src/settings.ts:40 still shows the stored mode value; run /symcc-settings'])
  expect(checkerProblems('Looked.\n\nProblems:\n- a.ts:1 bad\n- b.ts:2 worse')).toEqual(['a.ts:1 bad', 'b.ts:2 worse'])
  const t = task({ timeline: [({ kind, text, try: 1, ...facts })] as never })
  expect(triesRows(t)[0]!.finding).toBe('src/settings.ts:40 still shows the stored mode value; run /symcc-settings')
})

test('T-859: only the final "Problems:" block counts; other shapes before it are ignored; no block saves nothing', () => {
  expect(checkerProblems('Mostly fine.\n\n**What works:**\n- one\n- two')).toEqual([])
  for (const pre of ['I found two problems:', '## Problems\n', 'No other problems found.', '```\n- fenced\n```', '**What works:**\n- a\n- b'])
    expect(checkerProblems(`${pre}\n- x.ts:1 not this\n\nProblems:\n- hooks/x.ts:12 X is wrong\n- y.ts:2 Y too`)).toEqual(['hooks/x.ts:12 X is wrong', 'y.ts:2 Y too'])
  expect(checkerProblems('Problems:\n' + [1, 2, 3, 4, 5, 6, 7].map(i => `- p${i}`).join('\n'))).toHaveLength(5)
  expect(checkerProblems('Looked.\n\n## Problems\n- a.ts:1 bad')).toEqual([])
})

test('T-859: the Problems heading may have bold or italic marks and trailing spaces', () => {
  for (const h of ['Problems:', '**Problems:**', '__Problems:__', '*Problems:*', '_Problems:_', '**Problems:**  '])
    expect(checkerProblems(`x\n\n${h}\n- a.ts:1 bad`)).toEqual(['a.ts:1 bad'])
})

test('T-859: an empty "- " item does not end the block', () => {
  expect(checkerProblems('Problems:\n- \n- b.ts:2 bad')).toEqual(['b.ts:2 bad'])
})

test('T-859: the old-line fallback keeps numbers and versions', () => {
  expect(firstFinding('I found one real problem: 2.5 seconds lost')).toBe('2.5 seconds lost')
  expect(firstFinding('problem: 0.5.30 bump missing')).toBe('0.5.30 bump missing')
  expect(firstFinding('Problems: 1. a.ts:1 bad')).toBe('a.ts:1 bad')
})

test('T-859: the checker prompt asks for the fixed Problems block', () => {
  expect(checkerText).toContain('a line that is only "Problems:"')
})
