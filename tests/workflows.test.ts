// T-1288: the workflow registry, `workflow:` in kind files, and the workflow saved on a task.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { change, load } from '../hooks/app/store'
import { runTool } from '../hooks/app/tools'
import { S } from '../hooks/app/state'
import { readKind, kindFileText, find, isInvestigation, isErrand, parseBoard, addTask, emptyBoard, isAnswered, patchTask, investigationDone } from '../hooks/board'
import { WORKER_PROMPT } from '../hooks/app/workers'
import { WORKFLOWS, WORKFLOW_NAMES, workflowOf, workflowOfKind, hasCheckStep, workPromptOf, isWorkflowName } from '../hooks/core/workflows'
import { withWorkflow, fakeName, READER, FINISHER, SHIPPER } from './fake-workflow'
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

// ---------------- T-1299: a fake fourth workflow behaves by its traits, not by its name ----------------
// The fake workflows (tests/fake-workflow.ts) are put in the registry for one test only. A task of kind "investigation" or "errand" that
// saves a fake workflow shows it: a call site that still checked the kind name would act on the wrong workflow.

const FR = 'fake-reader'
const FF = 'fake-finisher'
const FS = 'fake-shipper'
const origin = { by: 'owner', why: 'test' } as const
const NOW = '2026-01-01T00:00:00Z'

test('T-1299: withWorkflow adds a workflow for one run and takes it out again, even when the run throws', async () => {
  expect(isWorkflowName(FR)).toBe(false)
  await withWorkflow(FR, READER, () => expect(workflowOf({ kind: 'bug', workflow: FR }).end).toBe('owner-reads'))
  expect(isWorkflowName(FR)).toBe(false)
  let thrown = ''
  await withWorkflow(FR, READER, () => { throw new Error('boom') }).catch(e => { thrown = (e as Error).message })
  expect(thrown).toBe('boom')
  expect(isWorkflowName(FR)).toBe(false)
  expect(Object.keys(WORKFLOWS)).toEqual(['code', 'investigation', 'errand'])
  // a saved workflow that is not in the registry (any more) falls back to the kind name's
  expect(workflowOf({ kind: 'errand', workflow: FR }).name).toBe('errand')
})

test('T-1299: addTask keeps absolute folders in files by the workflow trait writesOutside, not by kind name', async () => {
  const add = (kind: string, workflow: string) => addTask(emptyBoard(), { title: 'x', origin, kind, workflow: workflow as never, files: ['/tmp/out', 'src/a.ts'] }, NOW, '/proj')[1].files
  await withWorkflow(FR, READER, () => withWorkflow(FF, FINISHER, () => {
    expect(add('bug', FR)).toEqual(['/tmp/out', 'src/a.ts'])
    // kind named errand (the real one writes outside) with a fake workflow that does not
    expect(add('errand', FF)).toEqual(['src/a.ts'])
  }))
})

test('T-1299: isAnswered follows the end trait: waits in review for owner-reads and done, not for merge', async () => {
  const task = (workflow: string, status: 'review' | 'todo') => ({ kind: 'investigation', workflow, status }) as never
  await withWorkflow(FR, READER, () => withWorkflow(FF, FINISHER, () => withWorkflow(FS, SHIPPER, () => {
    expect(isAnswered(task(FR, 'review'))).toBe(true)
    expect(isAnswered(task(FF, 'review'))).toBe(true)
    expect(isAnswered(task(FS, 'review'))).toBe(false)
    expect(isAnswered(task(FR, 'todo'))).toBe(false)
  })))
})

test('T-1299: investigationDone words its note and timeline by the end trait; a merge workflow is refused as a change task', async () => {
  await withWorkflow(FR, READER, () => withWorkflow(FF, FINISHER, () => withWorkflow(FS, SHIPPER, () => {
    const board = (kind: string, workflow: string) => {
      const [b, t] = addTask(emptyBoard(), { title: 'x', origin, kind, workflow: workflow as never }, NOW, '/proj')
      return patchTask(b, t.id, { status: 'review', attempts: 1 }, NOW)
    }
    const reader = find(investigationDone(board('errand', FR), 'T-1', NOW), 'T-1')!
    expect(reader.status).toBe('done')
    expect(reader.note).toBe('answered')
    expect(reader.timeline.at(-1)?.text).toContain('the owner read the answer')
    const finisher = find(investigationDone(board('investigation', FF), 'T-1', NOW), 'T-1')!
    expect(finisher.note).toBe('done')
    expect(finisher.timeline.at(-1)?.text).toContain('the errand is finished')
    expect(() => investigationDone(board('investigation', FS), 'T-1', NOW)).toThrow('a change task')
    expect(() => investigationDone(board('investigation', FR), 'T-2', NOW)).toThrow('not on the board')
  })))
})

test('T-1299: workPromptOf and hasCheckStep read the steps; the worker prompt follows the work step prompt, not the kind name', async () => {
  await withWorkflow(FR, READER, () => withWorkflow(FS, SHIPPER, () => {
    expect([hasCheckStep(WORKFLOWS[fakeName(FR)]), hasCheckStep(WORKFLOWS[fakeName(FS)])]).toEqual([false, false])
    expect([workPromptOf(WORKFLOWS[fakeName(FR)]), workPromptOf(WORKFLOWS[fakeName(FS)])]).toEqual(['change', 'investigation'])
    // a workflow with no work step at all falls back to the change prompt
    expect(workPromptOf({ ...READER, name: fakeName(FR), steps: [] })).toBe('change')
    const [b0, t] = addTask(emptyBoard(), { title: 'Prompt it', origin, kind: 'investigation', workflow: FS as never }, NOW, '/proj')
    const prompt = (kind: string, workflow: string) => WORKER_PROMPT({ ...t, kind, workflow: workflow as never }, b0, '/proj')
    // kind "investigation" but the work step uses the change prompt: same as the code workflow's
    expect(prompt('investigation', FR)).toBe(prompt('investigation', 'code'))
    expect(prompt('investigation', FR)).not.toBe(prompt('investigation', 'investigation'))
    // kind "bug" but the work step uses the investigation prompt: same as the investigation workflow's
    expect(prompt('bug', FS)).toBe(prompt('bug', 'investigation'))
    expect(prompt('bug', FS)).not.toBe(prompt('bug', 'code'))
  }))
})

/** A board with one task T-1 in `status` of kind `kind` with saved workflow `workflow`. */
async function fakeTask(kind: string, workflow: string, status: 'todo' | 'review') {
  const { w } = await world()
  await change(w.host, b => patchTask(addTask(b, { title: 'x', origin, kind, workflow: workflow as never }, NOW, '/repo')[0], 'T-1', { status, attempts: 1 }, NOW))
  return w
}

test('T-1299: merged and move refuse a task whose workflow does not merge, whatever its kind name; a merge workflow gets past that check', async () => {
  await withWorkflow(FR, READER, () => withWorkflow(FF, FINISHER, () => withWorkflow(FS, SHIPPER, async () => {
    const msg = async (w: Awaited<ReturnType<typeof fakeTask>>, tool: string, args: Record<string, unknown>) => String(await runTool(w.host, tool, args).then(String, e => (e as Error).message))
    for (const flow of [FR, FF]) {
      const w = await fakeTask('bug', flow, 'review')
      expect(await msg(w, 'merged', { task: 'T-1' })).toContain('nothing to merge')
      expect(await msg(w, 'change', { task: 'T-1', stage: 'tests' })).toContain('no work to check, test or review')
    }
    // an "investigation" kind that saved a merge workflow is not refused for that reason
    const w = await fakeTask('investigation', FS, 'review')
    expect(await msg(w, 'merged', { task: 'T-1' })).not.toContain('nothing to merge')
    expect(await msg(w, 'change', { task: 'T-1', stage: 'tests' })).not.toContain('no work to check, test or review')
  })))
})

test('T-1299: approve is refused for an owner-reads task that is not answered yet, and ends an answered one with nothing merged', async () => {
  await withWorkflow(FR, READER, async () => {
    const todo = await fakeTask('bug', FR, 'todo')
    const refused = await runTool(todo.host, 'approve', { task: 'T-1' }).then(String, e => (e as Error).message)
    expect(refused).toContain('only a task in review can be approved')
    const answered = await fakeTask('bug', FR, 'review')
    expect(await runTool(answered.host, 'approve', { task: 'T-1' })).toContain('nothing was merged')
    expect(find(await load(answered.host), 'T-1')!.status).toBe('done')
  })
})

test('T-1299: on a workspace board the needsProject trait decides whether a task needs a project, not the kind name', async () => {
  await withWorkflow(FR, READER, () => withWorkflow(FF, FINISHER, async () => {
    const { w, files } = await world()
    await change(w.host, b => ({ ...b, projects: { api: { path: '/r/api' }, web: { path: '/r/web' } } }))
    // kind files that name the fake workflows (the kind "chore" is a plain change kind by name, "spike" is not an investigation by name here)
    files.set('/repo/.symcc/kinds/chore.md', file(`workflow: ${FR}\n`))
    files.set('/repo/.symcc/kinds/spike.md', file(`workflow: ${FF}\n`))
    S.kinds = [{ name: 'chore', description: 'x', body: '', workflow: fakeName(FR) }, { name: 'spike', description: 'x', body: '', workflow: fakeName(FF) }]
    // needsProject false: no project needed
    expect(await runTool(w.host, 'add', wish('One', 'chore'))).toContain('added T-1')
    // needsProject true: a project is required
    const refused = await runTool(w.host, 'add', wish('Two', 'spike')).then(String, e => (e as Error).message)
    expect(refused).toContain('Nothing added')
    expect(await runTool(w.host, 'add', { ...wish('Two', 'spike'), project: 'api' })).toContain('added T-2')
  }))
})
