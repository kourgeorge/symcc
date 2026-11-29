// T-1288: the workflow registry, `workflow:` in kind files, and the workflow saved on a task.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { change, load } from '../hooks/app/store'
import { runTool } from '../hooks/app/tools'
import { S } from '../hooks/app/state'
import { readKind, kindFileText, find, isInvestigation, isErrand, parseBoard, addTask, emptyBoard, isAnswered } from '../hooks/board'
import { WORKFLOWS, WORKFLOW_NAMES, workflowOf, workflowOfKind, hasCheckStep, workPromptOf } from '../hooks/core/workflows'
import { ROLE_PROMPTS } from '../hooks/core/prompts'
import { BUILT_IN_KIND_TEXTS } from '../kinds'
import { fakeHost, memoryFs, done } from './fake-host'

const file = (extra: string) => `---\ndescription: a test kind\n${extra}---\nbody\n`

test('readKind: workflow missing means code; the three names are read; quotes, comments and case are tolerated', () => {
  expect(readKind('spike', file(''))).toMatchObject({ workflow: 'code' })
  expect(readKind('spike', file('workflow: code\n'))).toMatchObject({ workflow: 'code' })
  expect(readKind('spike', file('workflow: investigation\n'))).toMatchObject({ workflow: 'investigation' })
  expect(readKind('spike', file('workflow: "Errand"  # nothing merged\n'))).toMatchObject({ workflow: 'errand' })
})

test('readKind: a bad workflow value makes the file a broken kind', () => {
  expect(readKind('spike', file('workflow: merge\n'))).toBe('bad workflow "merge" (use code, investigation or errand)')
  expect(readKind('spike', file('workflow:\n'))).toBe('bad workflow "" (use code, investigation or errand)')
})

test('readKind: change, investigation and errand keep the workflow of their own name', () => {
  expect(readKind('investigation', file(''))).toBe('investigation always uses workflow investigation')
  expect(readKind('investigation', file('workflow: errand\n'))).toBe('investigation always uses workflow investigation')
  expect(readKind('errand', file('workflow: investigation\n'))).toBe('errand always uses workflow errand')
  expect(readKind('change', file('workflow: errand\n'))).toBe('change always uses workflow code')
  expect(readKind('investigation', file('workflow: investigation\n'))).toMatchObject({ workflow: 'investigation' })
})

test('the built-in investigation and errand kind files carry their workflow; kindFileText writes the line only when it is not code', () => {
  expect(readKind('investigation', BUILT_IN_KIND_TEXTS.investigation!)).toMatchObject({ workflow: 'investigation' })
  expect(readKind('errand', BUILT_IN_KIND_TEXTS.errand!)).toMatchObject({ workflow: 'errand' })
  expect(kindFileText({ description: 'x', body: '', workflow: 'code' })).not.toContain('workflow')
  expect(kindFileText({ description: 'x', body: '', workflow: 'errand' })).toContain('workflow: errand')
})

test('the registry: traits per workflow, and the old name checks answer the same', () => {
  expect(WORKFLOW_NAMES).toEqual(['code', 'investigation', 'errand'])
  expect(WORKFLOWS.code).toMatchObject({ end: 'merge', needsProject: true, writesOutside: false })
  expect(WORKFLOWS.investigation).toMatchObject({ end: 'owner-reads' })
  expect(WORKFLOWS.errand).toMatchObject({ end: 'done', writesOutside: true })
  expect(WORKFLOW_NAMES.map(n => [hasCheckStep(WORKFLOWS[n]), workPromptOf(WORKFLOWS[n])])).toEqual([[true, 'change'], [false, 'investigation'], [false, 'investigation']])
  expect(WORKFLOWS.code.steps.map(s => `${s.name}:${s.kind}`)).toEqual(['work:agent', 'prep:deterministic', 'check:agent', 'tests:deterministic', 'merge:deterministic'])
  expect([workflowOf({}).name, workflowOf({ kind: 'bug' }).name, workflowOf({ kind: 'investigation' }).name, workflowOf({ kind: 'errand' }).name]).toEqual(['code', 'code', 'investigation', 'errand'])
  expect(workflowOf({ kind: 'spike', workflow: 'investigation' }).name).toBe('investigation')
  expect(workflowOf({ kind: 'spike', workflow: 'nonsense' }).name).toBe('code')
  expect(isInvestigation({ kind: 'spike', workflow: 'errand' })).toBe(true)
  expect(isErrand({ kind: 'spike', workflow: 'errand' })).toBe(true)
  expect(isErrand({ kind: 'spike', workflow: 'investigation' })).toBe(false)
  expect(workflowOfKind([{ name: 'spike', workflow: 'errand' }], 'Spike').name).toBe('errand')
  expect(workflowOfKind([], 'investigation').name).toBe('investigation')
  expect(workflowOfKind([], 'spike').name).toBe('code')
})

test('every agent step of every workflow names a prompt that exists; a deterministic step has none', () => {
  for (const n of WORKFLOW_NAMES) {
    expect(WORKFLOWS[n].steps.filter(s => s.name === 'work').length).toBe(1)
    for (const s of WORKFLOWS[n].steps) {
      if (s.kind === 'agent') expect(typeof ROLE_PROMPTS[s.prompt]).toBe('string')
      else expect('prompt' in s).toBe(false)
    }
  }
})

test('a saved workflow other than code survives loading the board; a bad or code one is dropped', () => {
  const t = { id: 'T-1', title: 't', details: 'd', files: [], status: 'todo', note: '', priority: 0, after: [], attempts: 0, timeline: [], created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }
  const b = parseBoard(JSON.stringify({ tasks: [{ ...t, kind: 'spike', workflow: 'investigation' }, { ...t, id: 'T-2', workflow: 'merge' }, { ...t, id: 'T-3', workflow: 'code' }], next_id: 4 }))
  expect(find(b, 'T-1')!.workflow).toBe('investigation')
  expect(find(b, 'T-2')!.workflow).toBe(undefined)
  expect(find(b, 'T-3')!.workflow).toBe(undefined)
})

async function world() {
  const files = new Map<string, string>()
  const w = fakeHost({
    fs: {
      ...memoryFs(files),
      exists: async (p: string) => files.has(p) || p === '/repo/.symcc/kinds',
      list: async (p: string) => (p === '/repo/.symcc/kinds' ? [...files.keys()].filter(f => f.startsWith(`${p}/`)).map(f => ({ name: f.slice(p.length + 1), kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false })) : []),
    },
    run: async ([cmd, ...a]) => {
      const [x, y] = a.filter(v => !v.startsWith('-'))
      if (cmd === 'ln') return files.has(y!) ? done({ exitCode: 1 }) : (files.set(y!, files.get(x!)!), done())
      if (cmd === 'mv') return (files.set(y!, files.get(x!)!), files.delete(x!), done())
      if (cmd === 'rm') for (const f of a.filter(v => !v.startsWith('-'))) files.delete(f)
      return done()
    },
  })
  S.root = '/repo'
  S.writing = Promise.resolve()
  S.enabledNow = true
  S.kinds = [
    { name: 'spike', description: 'a probe', body: '', workflow: 'investigation' },
    { name: 'chore', description: 'upkeep', body: '', workflow: 'code' },
  ]
  files.set('/repo/.symcc/kinds/spike.md', file('workflow: investigation\n'))
  files.set('/repo/.symcc/kinds/chore.md', file(''))
  await change(w.host, b => b)
  return { w, files }
}

const wish = (title: string, kind: string) => ({ title, details: 'd', why: 'asked', origin_by: 'owner', request: 'do it', kind })

test('adding a task of a kind with workflow investigation saves the workflow; editing the kind file later does not code it', async () => {
  const { w, files } = await world()
  await runTool(w.host, 'add', wish('Probe it', 'spike'))
  await runTool(w.host, 'add', wish('Tidy', 'chore'))
  let b = await load(w.host)
  expect(find(b, 'T-1')!.workflow).toBe('investigation')
  expect(find(b, 'T-2')!.workflow).toBe(undefined)
  // the kind files are edited the other way round
  files.set('/repo/.symcc/kinds/spike.md', file(''))
  files.set('/repo/.symcc/kinds/chore.md', file('workflow: investigation\n'))
  await runTool(w.host, 'kinds', { action: 'list' })
  b = await load(w.host)
  expect(isInvestigation(find(b, 'T-1')!)).toBe(true)
  expect(isInvestigation(find(b, 'T-2')!)).toBe(false)
  // changing the title (a retry-like edit) keeps it
  await runTool(w.host, 'change', { task: 'T-1', title: 'Probe it again' })
  expect(find(await load(w.host), 'T-1')!.workflow).toBe('investigation')
})

test('changing a task to a kind sets its workflow from the kind; a code kind clears it', async () => {
  const { w } = await world()
  await runTool(w.host, 'add', wish('Tidy', 'chore'))
  await runTool(w.host, 'change', { task: 'T-1', kind: 'spike' })
  expect(find(await load(w.host), 'T-1')!.workflow).toBe('investigation')
  await runTool(w.host, 'change', { task: 'T-1', kind: 'chore' })
  expect(find(await load(w.host), 'T-1')!.workflow).toBe(undefined)
})

test('T-1289: engine call sites read the workflow traits, not the kind name', () => {
  // a kind named "spike" that saved workflow errand: absolute folders are kept (writesOutside), and the report ends done
  const [b0, errand] = addTask(emptyBoard(), { title: 'x', origin: { by: 'owner', why: 'test' }, kind: 'spike', workflow: 'errand', files: ['/tmp/out-folder'] }, '2026-01-01T00:00:00Z', '/proj')
  expect(errand.files).toEqual(['/tmp/out-folder'])
  const [, code] = addTask(b0, { title: 'y', origin: { by: 'owner', why: 'test' }, kind: 'spike', workflow: 'code', files: ['/tmp/out-folder'] }, '2026-01-01T00:00:00Z', '/proj')
  expect(code.files).toEqual([])
  const [, inv] = addTask(emptyBoard(), { title: 'z', origin: { by: 'owner', why: 'test' }, kind: 'spike', workflow: 'investigation' }, '2026-01-01T00:00:00Z', '/proj')
  expect(isAnswered({ ...inv, status: 'review' })).toBe(true)
  expect(isAnswered({ ...code, status: 'review' })).toBe(false)
})
