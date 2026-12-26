// T-2028: Reset to built-in on a replaced built-in scout's page deletes the project's .symcc/scouts/<name>.md, and
// .symcc/ isn't in git, so on Claude Code (terminal and the VS Code pane) it asks first, in OpenCode's words.
import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { inProject } from './project'
import { ran, readText, entry } from './fakes'

const OWN = '/.symcc/scouts/org-mem-review.md'
const BUILT_IN = '/src/scouts/org-mem-review.md'
const QUESTION = 'Reset scout org-mem-review to the built-in one and delete .symcc/scouts/org-mem-review.md?'

/** The plugin's built-in org-mem-review and the project's own copy of it (so it is replaced); `rm -f` deletes it. */
function setup(on: On) {
  const files: Record<string, string | null> = {
    [OWN]: '---\nevery_minutes: 60\n---\nMy own org-mem check.\n',
    [BUILT_IN]: '---\nevery_minutes: 1440\n---\nThe built-in org-mem check.\n',
    '/scouts.json': null,
    '/board.json': JSON.stringify({ tasks: [] }),
    '/board.lock': null,
  }
  const removed: string[] = []
  const fileOf = (p: string) => Object.keys(files).find(f => p.endsWith(f))
  on('fs.exists', (_, e, next) => (fileOf(e.path) ? { value: files[fileOf(e.path)!] !== null } : /\/scouts$/.test(e.path) ? { value: true } : next(e)))
  on('fs.list', (_, e, next) => {
    for (const dir of ['/.symcc/scouts', '/src/scouts'])
      if (e.path.endsWith(dir)) return { value: Object.keys(files).filter(f => f.startsWith(`${dir}/`) && files[f] !== null).map(f => entry(f.slice(dir.length + 1))) }
    return next(e)
  })
  on('fs.read', (_, e, next) => (fileOf(e.path) ? readText(files[fileOf(e.path)!]) : next(e)))
  on('fs.write', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const argv = (e as { argv?: string[] }).argv ?? []
    if (argv[0] === 'rm') {
      const p = argv[argv.length - 1]!
      removed.push(p)
      if (p.endsWith(OWN)) files[OWN] = null
    }
    return { value: ran() }
  })
  // the board panel on the Scouts tab with org-mem-review (replaced) open
  const seed: Record<string, unknown> = {
    tab: 'scouts',
    scout: 'org-mem-review',
    view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [{ name: 'org-mem-review', every_minutes: 60, last_run: null, running: false, prompt: 'My own org-mem check.', source: 'replaced' }], mode: 'auto' } },
  }
  on('state.get', (_, e, next) => (e.key in seed ? { value: { value: seed[e.key], version: 1 } } : next(e)))
  inProject(on)
  mock.clock(on, { now: Date.now() })
  return { files, removed }
}

const PANE = { plugin: 'symcc', component: 'Pane', requestId: 'symcc-panel', surface: 'terminal', props: { title: 'symcc board', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const

for (const surface of ['terminal', 'vscode'] as const)
  test(`T-2028: on ${surface}, the first Reset to built-in press only asks; Cancel keeps the file, Yes, reset removes it`, async ($, on) => {
    const { files, removed } = setup(on)
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect(await ui.find({ key: 'scout-reset' })).toBeDefined()
    expect(JSON.stringify(await ui.drawn())).not.toContain(QUESTION)
    await ui.press({ key: 'scout-reset' })
    expect(JSON.stringify(await ui.drawn())).toContain(QUESTION)
    expect(await ui.find({ key: 'scout-reset-yes' })).toBeDefined()
    expect(removed).toEqual([])
    expect(files[OWN]).not.toBe(null)
    if (surface === 'terminal') {
      // Cancel: the question goes, the file stays; ask again for Yes, reset
      await ui.press({ key: 'scout-reset-cancel' })
      expect(JSON.stringify(await ui.drawn())).not.toContain(QUESTION)
      expect(removed).toEqual([])
      await ui.press({ key: 'scout-reset' })
    }
    await ui.press({ key: 'scout-reset-yes' })
    expect(removed.length).toBe(1)
    expect(removed[0]!.endsWith(OWN)).toBe(true)
    expect(files[OWN]).toBe(null)
    await ui.unmount()
  })
