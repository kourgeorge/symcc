import { expect, test } from 'claude-code/testing'
import { SETTINGS, SETTING_GROUPS, SETTING_NAMES, SETTING_PAGES, emptyBoard, leadSettingsText, settingsText, settingDots, settingsRuleWidth, settingInfo, settingRowText, settingsHelpOf, settingValue } from '../hooks/board'

test('T-1055: both boards share the Settings dot leaders and rule width: every value starts in one column', () => {
  const ends = [...SETTINGS.map(x => x.label), 'Roles', 'Task types'].map(l => (l + settingDots(l)).length)
  expect(new Set(ends).size).toBe(1)
  expect(settingDots('Task types').trim().length).toBeGreaterThanOrEqual(2)
  expect([0, 30, 100].map(settingsRuleWidth)).toEqual([10, 28, 60])
  expect(settingInfo('max_parallel')?.label).toBe(SETTINGS.find(s => s.name === 'max_parallel')!.label)
})

test('every setting is in exactly one category (a new setting needs one), and so are the Roles and Task types pages', () => {
  const all = SETTING_GROUPS.flatMap(g => g.items)
  for (const name of [...SETTING_NAMES, ...SETTING_PAGES]) expect(all.filter(x => x === name)).toHaveLength(1)
  expect(all).toHaveLength(SETTING_NAMES.length + SETTING_PAGES.length)
  expect(SETTING_GROUPS.map(g => g.title)).toEqual(['Work', 'Checks before merging', 'Workers', 'Scouts', 'Board and alerts'])
})

/** The heading lines of a listing and the setting names under each, in order. */
function sections(text: string, isHeading: (l: string) => string | null, nameOf: (l: string) => string | null) {
  const out: [string, string[]][] = []
  for (const l of text.split('\n')) {
    const h = isHeading(l)
    if (h !== null) out.push([h, []])
    else if (out.length) {
      const n = nameOf(l)
      if (n) out.at(-1)![1].push(n)
    }
  }
  return out
}

const expected = SETTING_GROUPS.map(g => [g.title, g.items.filter(x => (SETTING_NAMES as readonly string[]).includes(x))] as [string, string[]])

test("the lead's settings listing shows the same headings, each with its settings under it", () => {
  const text = leadSettingsText(emptyBoard(), { sound: true, voice: false })
  const got = sections(text, l => (l.startsWith('## ') ? l.slice(3) : null), l => /^(\w+): /.exec(l)?.[1] ?? null)
  expect(got.map(([t, names]) => [t, names.filter(n => n !== 'roles')])).toEqual(expected)
  expect(text).toContain('roles and task types: use the roles and kinds tools')
})

test("the owner's settings text (when the panel can't be shown) is grouped the same way", () => {
  const text = settingsText(emptyBoard(), 'crew')
  const got = sections(text, l => (/^\S.*:$/.test(l) ? l.slice(0, -1) : null), l => /^ {2}(\w+)\s/.exec(l)?.[1] ?? null)
  expect(got.map(([t, names]) => [t, names.filter(n => n !== 'roles')])).toEqual(expected)
})

test('T-800: the owner reads approve merge in the settings text; the lead sees the stored values', () => {
  const line = (t: string, start: RegExp) => t.split('\n').find(l => start.test(l)) ?? ''
  const owner = line(settingsText({ mode: 'review' }), /^ {2}mode\s/)
  expect(owner).toContain('approve merge')
  expect(owner).not.toMatch(/\breview\b/)
  const lead = line(leadSettingsText({ mode: 'review' }, { sound: false, voice: false }), /^mode:/)
  expect(lead).toContain('mode: review (default auto, can be paused / review / auto)')
})

const LONG = [
  'PYTHONPATH=core python -m pytest core/tests/test_[a-h]*.py -q -n auto --basetemp "$(mktemp -d)" -k "not test_check_py_reports_ok and not test_other"',
  'PYTHONPATH=core python -m pytest core/tests/test_[i-o]*.py -q -n auto --basetemp "$(mktemp -d)"',
  'PYTHONPATH=core python -m pytest core/tests/test_[p-z]*.py -q -n auto --basetemp "$(mktemp -d)"',
]

test('T-1390: the test commands row is a short summary, never the JSON list', () => {
  for (const cmds of [[LONG[0]!], LONG]) {
    const row = settingRowText({ ...emptyBoard(), test_commands: cmds }, 'test_commands', 40)
    expect(row.length).toBeLessThanOrEqual(40)
    expect(row).not.toContain('["')
    expect(row).not.toContain('\\"')
    expect(row).toContain('…')
  }
  expect(settingRowText({ ...emptyBoard(), test_commands: LONG }, 'test_commands', 60)).toMatch(/^3 commands: PYTHONPATH=core python/)
  expect(settingRowText({ ...emptyBoard(), test_commands: [] }, 'test_commands')).toBe('none')
  expect(settingRowText({ ...emptyBoard(), test_commands: ['npm test'] }, 'test_commands')).toBe('npm test')
  expect(settingRowText({ ...emptyBoard(), test_commands: ['npm test', 'npm run lint'] }, 'test_commands', 60)).toBe('2 commands: npm test…')
  expect(settingRowText({ ...emptyBoard(), max_minutes: 45 }, 'max_minutes')).toBe('45 min')
})

test('T-1390: the help under the list shows every test command on its own numbered line, unescaped', () => {
  const lines = settingsHelpOf({ setting: 'test_commands' }, { ...emptyBoard(), test_commands: LONG }, 50).lines.slice(2)
  expect(lines).toHaveLength(3)
  lines.forEach((l, i) => {
    expect(l.startsWith(`${i + 1}. PYTHONPATH=core`)).toBe(true)
    expect(l.length).toBeLessThanOrEqual(50)
    expect(l).not.toContain('\\"')
    expect(l).not.toMatch(/[[\]]"|",$/)
  })
  const wide = settingsHelpOf({ setting: 'test_commands' }, { ...emptyBoard(), test_commands: ['npm test', 'npm run lint'] }, 80).lines.slice(2)
  expect(wide).toEqual(['1. npm test', '2. npm run lint'])
  expect(settingsHelpOf({ setting: 'test_commands' }, emptyBoard()).lines).toHaveLength(2)
  expect(settingsHelpOf({ setting: 'mode' }, { ...emptyBoard(), test_commands: ['a'] }).lines).toHaveLength(2)
})

test('T-1390: test sets show their names on the row and one line per set in the help; the edit value stays the JSON list', () => {
  const sets = [
    { name: 'code', commands: ['sh tests/a.sh'] },
    { name: 'site', when: ['site/', 'docs/'], commands: ['sh tests/build-site.sh', 'sh tests/b.sh'] },
  ]
  const b = { ...emptyBoard(), test_sets: sets }
  expect(settingRowText(b, 'test_sets')).toBe('2 sets: code, site')
  expect(settingRowText({ ...b, test_sets: [sets[0]!] }, 'test_sets')).toBe('1 set: code')
  expect(settingRowText(emptyBoard(), 'test_sets')).toBe('none')
  expect(settingsHelpOf({ setting: 'test_sets' }, b, 80).lines.slice(2)).toEqual(['code [always]: sh tests/a.sh', 'site [site/, docs/]: sh tests/build-site.sh ; sh tests/b.sh'])
  expect(settingValue(b, 'test_sets')).toBe(JSON.stringify(sets))
  expect(settingValue({ ...emptyBoard(), test_commands: LONG }, 'test_commands')).toBe(JSON.stringify(LONG))
})

test('T-1390: a narrow row never overflows its room', () => {
  for (const room of [12, 14, 20]) expect(settingRowText({ ...emptyBoard(), test_commands: LONG }, 'test_commands', room).length).toBeLessThanOrEqual(room)
})

test('T-1390: /settings text and the lead\'s settings list several test commands one per line, no JSON', () => {
  const sets = [{ name: 'code', commands: ['sh a.sh'] }, { name: 'site', when: ['site/'], commands: ['sh b.sh'] }]
  const b = { ...emptyBoard(), test_commands: ['a "x" b', 'npm run lint'], test_sets: sets }
  for (const text of [settingsText(b), leadSettingsText(b, { sound: true, voice: false })]) {
    expect(text).not.toContain('["')
    expect(text).not.toContain('\\"')
    expect(text).toContain('    1. a "x" b\n    2. npm run lint')
  }
  const owner = settingsText(b)
  expect(owner).toContain('    code [always]: sh a.sh\n    site [site/]: sh b.sh')
  expect(owner).not.toContain('"commands"')
  expect(settingsText({ ...emptyBoard(), test_commands: ['npm test'] })).toMatch(/test_commands {2,}npm test {2}\(default/)
})
