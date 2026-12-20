import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost } from './fake-host'
import { entry } from './fakes'
import { roleChoices, rolesLeadText, checkRole, parseRole } from '../engine/board'
import { S, leadQueue, skippedRoles } from '../engine/app/state'
import { runTool } from '../engine/app/tools'
import { leadGuide, manual } from '../engine/app/manual'


const ROOT = '/proj'
const MINE = `${ROOT}/.symcc/roles`
const PLUGIN = '/plugin'

/**
 * A fake $ with fake roles folders: `builtIn` is the plugin's src/roles/ folder, `mine` is the project's .symcc/roles (file name -> text).
 * fs.write and `rm -f` change `mine`, so what the roles tool writes or deletes is seen by the next read.
 * `touched` is every path written or deleted.
 */
function setup(mine: Record<string, string> = {}) {
  const builtIn: Record<string, string> = {
    'general.md': '---\ndescription: a plain worker\n---\n',
    'tester.md': '---\ndescription: writes tests\nmodel: sonnet\n---\n- cover errors\n',
    'docs.md': '---\ndescription: writes the docs\n---\n- plain words\n',
    'checker.md': '---\ndescription: checks a finished change\noff: true\n---\n- never edit\n',
  }
  const touched: string[] = []
  const where = (p: string): [Record<string, string>, string] | null => {
    if (p === MINE) return [mine, '']
    if (p.startsWith(`${MINE}/`)) return [mine, p.slice(MINE.length + 1)]
    if (p === `${PLUGIN}/src/roles`) return [builtIn, '']
    if (p.startsWith(`${PLUGIN}/src/roles/`)) return [builtIn, p.slice(PLUGIN.length + 11)]
    return null
  }
  const $ = fakeHost({
    plugin: { root: PLUGIN },
    fs: {
      exists: async (p: string) => {
        const w = where(p)
        return !!w && (w[1] === '' || w[1] in w[0])
      },
      list: async (p: string) => {
        const w = where(p)
        return w && w[1] === '' ? Object.keys(w[0]).map(name => entry(name)) : []
      },
      read: async (p: string) => {
        const w = where(p)
        if (!w || !(w[1] in w[0])) throw new Error('no file')
        return w[0][w[1]]!
      },
      write: async (p: string, text: string) => {
        touched.push(p)
        const w = where(p)
        if (w) w[0][w[1]] = String(text)
      },
    },
    run: async argv => {
      if (argv[0] === 'rm') {
        const p = argv[argv.length - 1]!
        touched.push(p)
        const w = where(p)
        if (w) delete w[0][w[1]]
      }
      return { exitCode: 0, stdout: '', stderr: '' }
    },
    ui: { refresh: () => undefined, toast: () => undefined, log: () => undefined, status: () => undefined },
    // A skipped role file tells the lead (through a timer); nothing is sent here.
    clock: { after: () => ({ cancel() {} }) },
  }).host
  S.root = ROOT
  S.roles = []
  return { $, builtIn, mine, touched }
}

/** Calls the lead's roles tool in this module (so it sees S.root and S.roles set here). */
const call = async ($: unknown, args: Record<string, unknown>) => String(await runTool($ as never, 'roles', args as never))

test('roles list shows every role and where it comes from; with name, one role in full', async () => {
  const { $ } = setup({ 'tester.md': '---\ndescription: my tests\n---\n- mine\n', 'mobile.md': '---\ndescription: phone apps\n---\n' })
  const list = await call($, {})
  expect(list).toContain('- general (built-in): a plain worker')
  expect(list).toContain('- docs (built-in): writes the docs')
  expect(list).toContain('- tester (replaced): my tests')
  expect(list).toContain('- mobile (added): phone apps')
  const one = await call($, { action: 'list', name: 'docs' })
  expect(one).toContain('docs (built-in): writes the docs')
  expect(one).toContain('description: writes the docs')
  expect(one).toContain('- plain words')
  expect(await call($, { name: 'nope' })).toContain('no role named nope')
})

test('roles add writes a valid role file; a taken name, a bad tool or no description is refused', async () => {
  const { $, mine } = setup()
  const out = await call($, { action: 'add', name: 'web_check', description: 'checks links', model: 'haiku', skills: ['review'], tools: ['Web'], checklist: '- check every link' })
  expect(out).toContain('added role web_check (.symcc/roles/web_check.md)')
  expect(parseRole('web_check', mine['web_check.md']!)).toMatchObject({ description: 'checks links', model: 'haiku', skills: ['review'], tools: ['web'], prompt: '- check every link' })
  expect(mine['web_check.md']).toContain('\ntools: web\n')
  expect(S.roles.some(r => r.name === 'web_check')).toBe(true)
  expect(await call($, { action: 'add', name: 'web_check', description: 'x' })).toContain('already exists')
  expect(await call($, { action: 'add', name: 'docs', description: 'x' })).toContain('already exists')
  expect(await call($, { action: 'add', name: 'shell', description: 'x', tools: ['Bash'] })).toContain('unknown tool "Bash"')
  // the old Claude Code names are not role tools any more
  expect(await call($, { action: 'add', name: 'old_web', description: 'x', tools: ['WebSearch'] })).toContain('unknown tool "WebSearch" in tools (a role may only add: web)')
  expect(await call($, { action: 'edit', name: 'web_check', tools: ['Agent'] })).toContain('unknown tool "Agent"')
  expect(await call($, { action: 'add', name: 'empty' })).toContain('description is missing')
  expect(Object.keys(mine)).toEqual(['web_check.md'])
})

const lines = (n: number) => Array.from({ length: n }, (_, i) => `- rule ${i + 1}`).join('\n')

test('a checklist of more than 15 non-blank lines is refused on add and edit; blank lines do not count; an unchanged long one is fine', async () => {
  const { $, mine, touched } = setup({ 'long.md': `---\ndescription: long one\n---\n${lines(20)}\n` })
  expect(await call($, { action: 'add', name: 'big', description: 'x', checklist: lines(16) })).toContain('the checklist has 16 lines (at most 15)')
  expect(await call($, { action: 'edit', name: 'docs', checklist: lines(16) })).toContain('the checklist has 16 lines (at most 15)')
  expect(touched).toEqual([])
  expect(Object.keys(mine)).toEqual(['long.md'])
  expect(await call($, { action: 'add', name: 'ok', description: 'x', checklist: `${lines(15)}\n\n\n` })).toContain('added role ok')
  expect(await call($, { action: 'edit', name: 'long', model: 'haiku' })).toContain('saved role long')
  expect(parseRole('long', mine['long.md']!)).toMatchObject({ model: 'haiku' })
  expect(S.roles.find(r => r.name === 'long')?.prompt.split('\n').length).toBe(20)
})

test("an owner's role file with the old Claude Code tool names is moved to tools: web once, on load, and then works", async () => {
  const { $, mine, touched } = setup({ 'links.md': '---\ndescription: checks links\ntools: WebSearch, WebFetch\n---\n- check every link\n' })
  const list = await call($, {})
  expect(list).toContain('- links (added): checks links · tools web')
  expect(mine['links.md']).toBe('---\ndescription: checks links\ntools: web\n---\n- check every link\n')
  expect(S.roles.find(r => r.name === 'links')?.tools).toEqual(['web'])
  expect(touched).toEqual([`${MINE}/links.md`])
  // already moved: read again, nothing is written
  await call($, {})
  expect(touched).toEqual([`${MINE}/links.md`])
})

test('roles edit changes what it is given and keeps the rest; editing a built-in makes a copy first', async () => {
  const { $, builtIn, mine } = setup({ 'mobile.md': '---\ndescription: phone apps\nmodel: sonnet\n---\n- test on a phone\n' })
  expect(await call($, { action: 'edit', name: 'mobile', description: 'phone and tablet apps' })).toContain('saved role mobile')
  expect(parseRole('mobile', mine['mobile.md']!)).toMatchObject({ description: 'phone and tablet apps', model: 'sonnet', prompt: '- test on a phone' })
  const before = builtIn['tester.md']
  const out = await call($, { action: 'edit', name: 'Tester', checklist: '- cover errors\n- no sleeps' })
  expect(out).toContain('copied the built-in role to .symcc/roles/tester.md first')
  expect(builtIn['tester.md']).toBe(before)
  expect(parseRole('tester', mine['tester.md']!)).toMatchObject({ description: 'writes tests', model: 'sonnet', prompt: '- cover errors\n- no sleeps' })
  expect(await call($, {})).toContain('- tester (replaced): writes tests')
  expect(await call($, { action: 'edit', name: 'nope', description: 'x' })).toContain('no role named nope')
})

test('a broken role file of the owner is never written over by edit, off or on; reset still deletes it', async () => {
  const broken = '---\nmodel: sonnet\n---\n- my own careful checklist\n- keep this\n'
  const { $, mine, touched } = setup({ 'tester.md': broken })
  for (const args of [{ action: 'edit', name: 'tester', checklist: '- other' }, { action: 'off', name: 'tester' }, { action: 'on', name: 'Tester' }]) {
    const out = await call($, args)
    expect(out).toContain(".symcc/roles/tester.md can't be read as a role: no description")
    expect(out).toContain('Fix the file, or use reset to go back to the built-in.')
    expect(out).not.toContain('copied the built-in')
    expect(mine['tester.md']).toBe(broken)
  }
  expect(touched).toEqual([])
  const reset = await call($, { action: 'reset', name: 'tester' })
  expect(reset).toContain('tester is the built-in role again')
  expect(reset).toContain('is deleted')
  expect(mine['tester.md']).toBeUndefined()
  leadQueue.splice(0)
  skippedRoles.clear()
})

test('the roles list shows broken files with why and the way out; add on a broken name says so', async () => {
  const { $ } = setup({ 'tester.md': '---\nmodel: sonnet\n---\n', 'mobile.md': 'no front matter\n' })
  const list = await call($, {})
  expect(list).toContain("- tester (your file can't be read: no description; .symcc/roles/tester.md): the built-in role is used meanwhile; fix the file, or action \"reset\" deletes it")
  expect(list).not.toContain('- tester (built-in)')
  expect(list).toContain("- mobile (your file can't be read: no front matter")
  expect(list).toContain('action "remove" deletes it')
  expect(await call($, { action: 'list', name: 'mobile' })).toContain("mobile (your file can't be read")
  expect(await call($, { action: 'add', name: 'mobile', description: 'x' })).toContain("is already there but can't be read: no front matter")
  expect(await call($, { action: 'remove', name: 'mobile' })).toContain('removed role mobile')
  leadQueue.splice(0)
  skippedRoles.clear()
})

test('roles reset brings the built-in back; an added role says to use remove, which deletes it', async () => {
  const { $, mine } = setup({ 'tester.md': '---\ndescription: my tests\n---\n', 'mobile.md': '---\ndescription: phone apps\n---\n' })
  expect(await call($, { action: 'reset', name: 'tester' })).toContain('tester is the built-in role again')
  expect(mine['tester.md']).toBeUndefined()
  expect(S.roles.find(r => r.name === 'tester')?.description).toBe('writes tests')
  expect(await call($, { action: 'reset', name: 'tester' })).toContain('already the built-in role')
  expect(await call($, { action: 'reset', name: 'mobile' })).toContain('use action "remove"')
  expect(await call($, { action: 'remove', name: 'docs' })).toContain('built-in role and can\'t be removed')
  expect(await call($, { action: 'remove', name: 'mobile' })).toContain('removed role mobile')
  expect(mine['mobile.md']).toBeUndefined()
  expect(await call($, {})).not.toContain('mobile')
})

test('an off role is not offered and not in the lead\'s roles; on brings it back; general can\'t be turned off', async () => {
  const { $, mine } = setup()
  const out = await call($, { action: 'off', name: 'docs' })
  expect(out).toContain('turned docs off')
  expect(out).toContain('copied the built-in role')
  expect(parseRole('docs', mine['docs.md']!)).toMatchObject({ description: 'writes the docs', off: true, prompt: '- plain words' })
  expect(await call($, {})).toContain('- docs (replaced, off): writes the docs')
  expect(roleChoices(S.roles)).toEqual(['general', 'tester'])
  expect(rolesLeadText(S.roles)).not.toContain('docs (writes the docs)')
  expect(leadGuide()).not.toContain('docs (writes the docs)')
  expect(() => checkRole(S.roles, 'docs')).toThrow('turned off')
  // a task that already has it still finds it, so its worker keeps running with the role
  expect(S.roles.find(r => r.name === 'docs')?.prompt).toBe('- plain words')
  expect(await call($, { action: 'off', name: 'docs' })).toContain('already off')
  expect(await call($, { action: 'off', name: 'general' })).toContain("general can't be turned off")
  expect(await call($, { action: 'on', name: 'docs' })).toContain('turned docs on again')
  expect(roleChoices(S.roles)).toEqual(['general', 'docs', 'tester'])
  expect(rolesLeadText(S.roles)).toContain('docs (writes the docs)')
})

test('the checker role can\'t be turned on or off (the checker setting runs it) and is never a task role, even when its file says on', async () => {
  const { $, mine } = setup()
  for (const action of ['on', 'off']) {
    const out = await call($, { action, name: 'checker' })
    expect(out).toContain("checker role can't be turned on or off")
    expect(out).toContain('checker setting (Settings → checker)')
  }
  expect(mine['checker.md']).toBeUndefined()
  expect(await call($, {})).toContain('- checker (built-in): checks a finished change')
  expect(roleChoices(S.roles)).not.toContain('checker')
  expect(rolesLeadText(S.roles)).not.toContain('checker')
  expect(() => checkRole(S.roles, 'checker')).toThrow('checker setting')
  // its checklist stays editable; an owner's copy without off: true is still not a task role
  expect(await call($, { action: 'edit', name: 'checker', checklist: '- try it for real' })).toContain('saved role checker')
  mine['checker.md'] = '---\ndescription: checks a finished change\n---\n- try it for real\n'
  await call($, {})
  expect(S.roles.find(r => r.name === 'checker')?.prompt).toBe('- try it for real')
  expect(roleChoices(S.roles)).not.toContain('checker')
  expect(rolesLeadText(S.roles)).not.toContain('checker')
  expect(leadGuide()).not.toContain('checker (checks a finished change)')
  expect(() => checkRole(S.roles, 'Checker')).toThrow('checker setting')
})

test('the file name is the role\'s name: a name: line is ignored with a warning, and every action works on that file only', async () => {
  const qaTester = '---\nname: qa\ndescription: my tests\n---\n- mine\n'
  const { $, mine, touched } = setup({ 'tester.md': qaTester })
  const warning = "name: qa is ignored; the role's name is its file name, tester"
  expect(parseRole('tester', qaTester)).toMatchObject({ name: 'tester', description: 'my tests', warning })
  expect(parseRole('tester', '---\nname: tester\ndescription: my tests\n---\n')?.warning).toBeUndefined()
  const list = await call($, {})
  expect(list).toContain(`- tester (replaced): my tests · warning: ${warning}`)
  expect(list).not.toContain('- qa')
  expect(S.roles.find(r => r.name === 'tester')?.description).toBe('my tests')
  expect(S.roles.some(r => r.name === 'qa')).toBe(false)
  expect(await call($, { action: 'list', name: 'qa' })).toContain('no role named qa')
  expect(await call($, { action: 'remove', name: 'qa' })).toContain('no role named qa')
  expect(await call($, { action: 'edit', name: 'qa', description: 'x' })).toContain('no role named qa')
  expect(await call($, { action: 'list', name: 'tester' })).toContain(warning)
  // one role in full also says where it goes and which placeholders its checklist can use
  const one = await call($, { action: 'list', name: 'tester' })
  expect(one).toContain('fills the {{role}} slot of the built-in worker prompt')
  expect(one).toContain('  {{files}}: the "Files you may change" lines')
  expect(one).toContain('  {{test_command}}: ')
  expect(await call($, { action: 'off', name: 'tester' })).toContain('turned tester off')
  expect(parseRole('tester', mine['tester.md']!)).toMatchObject({ description: 'my tests', off: true, prompt: '- mine' })
  expect(await call($, { action: 'on', name: 'tester' })).toContain('turned tester on again')
  expect(await call($, { action: 'edit', name: 'tester', description: 'my own tests' })).toContain('saved role tester (.symcc/roles/tester.md)')
  expect(parseRole('tester', mine['tester.md']!)).toMatchObject({ name: 'tester', description: 'my own tests', prompt: '- mine' })
  expect(Object.keys(mine)).toEqual(['tester.md'])
  expect(await call($, { action: 'reset', name: 'tester' })).toContain('tester is the built-in role again')
  expect(mine['tester.md']).toBeUndefined()
  expect(new Set(touched)).toEqual(new Set([`${MINE}/tester.md`]))
  expect(S.roles.find(r => r.name === 'tester')?.description).toBe('writes tests')
})

test('roles refuses a name that could reach outside the roles folder, for every action', async () => {
  const { $, mine, touched } = setup({ 'mobile.md': '---\ndescription: phone apps\n---\n' })
  for (const bad of ['../x', '../../README', 'a/b', '..', '.', '/etc/passwd', 'a\\b', 'a b'])
    for (const action of ['list', 'add', 'edit', 'reset', 'remove', 'off', 'on']) expect(await call($, { action, name: bad, description: 'x' })).toContain('not a valid role name')
  expect(await call($, { action: 'edit' })).toContain('say which role to edit')
  expect(touched).toEqual([])
  expect(Object.keys(mine)).toEqual(['mobile.md'])
})

test('the lead\'s instructions and the help list name the roles tool', async () => {
  expect(leadGuide()).toContain('symcc roles')
  expect(manual('lead')).toContain('roles lists, adds, edits, resets')
})

test("the lead's instructions say when to add an investigation, that it always waits for the owner, and what to offer when it is answered", () => {
  const g = leadGuide()
  expect(g).toContain('add an investigation when the owner wants an answer, or input for a decision')
  expect(g).toContain('"is it possible ...", "should we ...", "how does X work"')
  expect(g).toContain('Add a change when a lasting result is needed')
  expect(g).toContain('A researcher task is an investigation unless you give kind: change.')
  expect(g).toContain('An investigation always waits for the owner to read its answer, even in mode auto')
  expect(g).toContain('Tell the owner the answer in the chat')
  expect(g).toContain('offer the four choices as numbered plain chat text (1 Done, 2 Analyze by leader, 3 Keep as a note in repo, 4 Ask more)')
  expect(rolesLeadText([parseRole('researcher', '---\ndescription: finds things out\n---\n')!])).toContain('A researcher task is an investigation unless you add it with kind: change')
})
