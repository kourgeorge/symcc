// T-5: optional per-role and per-scout `agents` SDK/provider field across core, tools, and HostAgentStart.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost, memoryFs } from './fake-host'
import { entry, pause } from './fakes'
import type { HostAgentStart } from '../engine/host'
import { claudeRunner } from '../engine/process/claude-runner'
import { processAgents } from '../engine/process/agents'
import { turnNow, withStarts } from './starts'
import {
  cleanAgents,
  parseRole,
  roleFileText,
  leadRolesText,
  leadRoleText,
  type RoleDef,
} from '../engine/core/roles'
import { roleChanges, changeText } from '../engine/core/role-changes'
import { ROLE_COLS, defLayout, roleTableRow } from '../engine/core/def-table'
import {
  parseScout,
  scoutText,
  leadScoutText,
  scoutRow,
  scoutListRows,
  scoutListText,
} from '../engine/core/scouts'
import { parseCommand, defSaveFields, CLEARED_BY_NONE } from '../engine/core/commands'
import { addTask, emptyBoard, patchTask } from '../engine/board'
import { S, scoutState, scoutRuns, checkerRuns, workers } from '../engine/app/state'
import { runCommand } from '../engine/app/slash-commands'
import { runTool } from '../engine/app/tools'
import { saveBoard } from '../engine/app/store'
import { startWorker } from '../engine/app/workers'
import { runChecker, checkerFinished } from '../engine/app/checker'
import { runScoutNow, scheduleScouts } from '../engine/app/scouts'

const ROOT = '/proj'
const PLUGIN = '/plugin'
const ISO = '2026-12-02T00:00:00.000Z'

function memFs(files: Map<string, string>) {
  return {
    ...memoryFs(files),
    exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
    list: async (d: string) =>
      [...files.keys()]
        .filter(k => k.startsWith(`${d}/`) && !k.slice(d.length + 1).includes('/'))
        .map(k => entry(k.slice(d.length + 1))),
  }
}

function handleFsCmd(files: Map<string, string>, argv: readonly string[]) {
  const args = argv.slice(1).filter(a => !a.startsWith('-'))
  if (argv[0] === 'mv' && args.length >= 2) {
    files.set(args[1]!, files.get(args[0]!) ?? '')
    files.delete(args[0]!)
  }
  if (argv[0] === 'rm') for (const a of args) files.delete(a)
}

test('cleanAgents normalizes identifiers and treats empty, inherit, and default as unset', () => {
  expect(cleanAgents('  Copilot  ')).toBe('copilot')
  expect(cleanAgents('Cursor')).toBe('cursor')
  expect(cleanAgents('')).toBeUndefined()
  expect(cleanAgents('   ')).toBeUndefined()
  expect(cleanAgents('inherit')).toBeUndefined()
  expect(cleanAgents('DEFAULT')).toBeUndefined()
  expect(cleanAgents(undefined)).toBeUndefined()
  expect(cleanAgents(123)).toBeUndefined()
})

test('roles: parse, serialize, lead text, and omit agents when unset', () => {
  const withAgents = parseRole('tester', '---\ndescription: writes tests\nagents: "Cursor"\nmodel: sonnet\n---\n- cover errors\n')
  expect(withAgents?.agents).toBe('cursor')
  expect(withAgents?.model).toBe('sonnet')
  expect(roleFileText(withAgents!)).toBe('---\ndescription: writes tests\nagents: cursor\nmodel: sonnet\n---\n- cover errors\n')
  expect(leadRolesText([], [withAgents!], '.symcc/roles')).toContain('- tester (added): writes tests · agents cursor · model sonnet')
  expect(leadRoleText(withAgents!, 'added', '.symcc/roles/tester.md')).toContain('agents: cursor')

  // inherit / default / absent all normalize to unset and do not serialize an agents line
  for (const raw of ['agents: default\n', 'agents: inherit\n', 'agents: ""\n', '']) {
    const r = parseRole('plain', `---\ndescription: plain worker\n${raw}---\n`)!
    expect('agents' in r).toBe(false)
    expect(roleFileText(r)).not.toContain('agents:')
  }
})

test('role-changes: diffs agents between (default) and a value', () => {
  const base: RoleDef = { name: 'general', description: 'plain worker', skills: [], prompt: '' }
  const set: RoleDef = { ...base, agents: 'copilot' }
  const switched: RoleDef = { ...base, agents: 'cursor' }

  expect(roleChanges(base, set)).toEqual([{ field: 'agents', before: '(default)', after: 'copilot' }])
  expect(changeText(roleChanges(base, set)[0]!)).toBe('agents: (default) → copilot')

  expect(roleChanges(set, base)).toEqual([{ field: 'agents', before: 'copilot', after: '(default)' }])
  expect(roleChanges(set, switched)).toEqual([{ field: 'agents', before: 'copilot', after: 'cursor' }])
  expect(roleChanges(set, { ...set })).toEqual([])
})

test('def-table: AGENTS column appears only when any role sets agents and drops before MODEL when narrow', () => {
  const plain: RoleDef = { name: 'general', description: 'plain worker', skills: [], prompt: '' }
  const custom: RoleDef = { name: 'tester', description: 'writes tests', agents: 'copilot', model: 'sonnet', skills: [], prompt: '' }

  // Hidden when no role sets agents
  const noneRows = [roleTableRow(plain, 'built-in')]
  expect(defLayout(noneRows, ROLE_COLS, 100).cols).not.toContain('agents')

  // Shown when a role sets agents, and dropped before model when width gets tight
  const someRows = [roleTableRow(plain, 'built-in'), roleTableRow(custom, 'replaced')]
  const wide = defLayout(someRows, ROLE_COLS, 100)
  expect(wide.cols).toContain('agents')
  expect(wide.cols).toContain('model')

  // Narrow enough to drop agents, while keeping model
  let droppedAgentsFirst = false
  for (let w = 80; w >= 30; w--) {
    const cols = defLayout(someRows, ROLE_COLS, w).cols
    if (!cols.includes('agents') && cols.includes('model')) {
      droppedAgentsFirst = true
      break
    }
  }
  expect(droppedAgentsFirst).toBe(true)
})

test('scouts: parse, serialize, preserve/clear in scoutText, list rows and narrow drop order', () => {
  const parsed = parseScout('gaps', '---\nevery_minutes: 30\nagents: "Copilot"\nmodel: sonnet\n---\nLook for gaps.\n')!
  expect(parsed.agents).toBe('copilot')
  expect(parsed.model).toBe('sonnet')

  const unset = parseScout('plain', '---\nevery_minutes: 30\nagents: inherit\n---\nLook.\n')!
  expect('agents' in unset).toBe(false)

  // scoutText: set, preserve when omitted, clear with "" / "default"
  const added = scoutText(null, { every_minutes: 30, agents: 'Cursor', model: 'sonnet' }, 'Look.')
  expect(added).toContain('agents: cursor\n')
  const preserved = scoutText(added, { every_minutes: 60, model: 'sonnet' }, 'Look.')
  expect(preserved).toContain('agents: cursor\n')
  const cleared = scoutText(added, { every_minutes: 60, agents: '', model: 'sonnet' }, 'Look.')
  expect(cleared).not.toContain('agents:')
  const clearedDefault = scoutText(added, { every_minutes: 60, agents: 'default', model: 'sonnet' }, 'Look.')
  expect(clearedDefault).not.toContain('agents:')

  // leadScoutText, scoutRow, scoutListRows
  const sc = { name: 'gaps', every_minutes: 30, last_run: null, agents: 'copilot', model: 'sonnet', running: false, prompt: 'Look.' }
  expect(leadScoutText(sc, Date.now(), true)).toContain('agents: copilot')
  expect(scoutRow(sc, Date.now()).agents).toBe('copilot')
  expect('agents' in scoutRow({ name: 'plain', every_minutes: 30, last_run: null, running: false }, Date.now())).toBe(false)

  const wideRow = scoutListRows([sc], Date.now(), 120)[0]!
  expect(scoutListText(wideRow)).toContain('copilot')
  expect(scoutListText(wideRow)).toContain('sonnet')

  // Drops agents before model as width shrinks
  let droppedBeforeModel = false
  for (let w = 80; w >= 20; w--) {
    const line = scoutListText(scoutListRows([sc], Date.now(), w)[0]!)
    if (!line.includes('copilot') && line.includes('sonnet')) {
      droppedBeforeModel = true
      break
    }
  }
  expect(droppedBeforeModel).toBe(true)
})

test('commands: parse /symcc-scout and /symcc-settings role agents edits and clearing with none', () => {
  expect(CLEARED_BY_NONE).toContain('agents')
  expect(parseCommand('symcc-scout', 'gaps agents copilot')).toEqual({ kind: 'scout-edit', name: 'gaps', field: 'agents', value: 'copilot' })
  expect(parseCommand('symcc-scout', 'gaps agents none')).toEqual({ kind: 'scout-edit', name: 'gaps', field: 'agents', value: '' })
  expect(parseCommand('symcc-settings', 'role tester edit agents cursor')).toEqual({ kind: 'def-edit', def: 'role', name: 'tester', field: 'agents', value: 'cursor' })
  expect(parseCommand('symcc-settings', 'role tester edit agents none')).toEqual({ kind: 'def-edit', def: 'role', name: 'tester', field: 'agents', value: '' })
  expect(defSaveFields('role', '{"agents":"copilot","model":"sonnet"}')).toEqual({ agents: 'copilot', model: 'sonnet' })
  expect(defSaveFields('role', '{"agents":""}')).toEqual({ agents: '' })
})

test('tools: roles and scouts tools add, edit, preserve, and clear agents on disk', async () => {
  const files = new Map<string, string>([
    [`${PLUGIN}/src/roles/general.md`, '---\ndescription: plain worker\n---\n'],
    [`${PLUGIN}/src/roles/checker.md`, '---\ndescription: checks a finished change\noff: true\n---\n- check\n'],
  ])
  const { host } = fakeHost({
    plugin: { root: PLUGIN },
    fs: memFs(files),
    run: async argv => {
      handleFsCmd(files, argv)
      return { exitCode: 0, stdout: '', stderr: '' }
    },
    clock: { after: () => ({ cancel() {} }) },
  })
  S.root = ROOT
  S.roles = []

  // roles add -> list -> edit (preserve) -> edit (clear)
  await runTool(host, 'roles', { action: 'add', name: 'reviewer', description: 'reviews PRs', agents: 'Copilot', model: 'sonnet' })
  expect(files.get(`${ROOT}/.symcc/roles/reviewer.md`)).toContain('agents: copilot')
  expect(await runTool(host, 'roles', { action: 'list', name: 'reviewer' })).toContain('agents copilot')

  await runTool(host, 'roles', { action: 'edit', name: 'reviewer', description: 'reviews PRs carefully' })
  expect(files.get(`${ROOT}/.symcc/roles/reviewer.md`)).toContain('agents: copilot')

  await runTool(host, 'roles', { action: 'edit', name: 'reviewer', agents: '' })
  expect(files.get(`${ROOT}/.symcc/roles/reviewer.md`)).not.toContain('agents:')

  // scouts add -> edit (preserve) -> edit (clear)
  const addScout = await runTool(host, 'scouts', { action: 'add', name: 'gaps', every_minutes: 0, agents: 'Cursor', prompt: 'Look for gaps.' })
  expect(addScout).toContain('agents cursor')
  expect(files.get(`${ROOT}/.symcc/scouts/gaps.md`)).toContain('agents: cursor')

  await runTool(host, 'scouts', { action: 'edit', name: 'gaps', every_minutes: 30 })
  expect(files.get(`${ROOT}/.symcc/scouts/gaps.md`)).toContain('agents: cursor')

  await runTool(host, 'scouts', { action: 'edit', name: 'gaps', agents: '' })
  expect(files.get(`${ROOT}/.symcc/scouts/gaps.md`)).not.toContain('agents:')

  // slash commands: /symcc-scout NAME agents <sdk|none> and /symcc-settings role NAME edit agents <sdk|none>
  await saveBoard(host, emptyBoard())
  S.enabledNow = true
  S.fresh = false
  const scoutSet = await runCommand(host, 'symcc-scout', 'gaps agents copilot')
  expect(scoutSet?.text).toContain('agents copilot')
  expect(files.get(`${ROOT}/.symcc/scouts/gaps.md`)).toContain('agents: copilot')
  await runCommand(host, 'symcc-scout', 'gaps agents none')
  expect(files.get(`${ROOT}/.symcc/scouts/gaps.md`)).not.toContain('agents:')

  await runCommand(host, 'symcc-settings', 'role reviewer edit agents cursor')
  expect(files.get(`${ROOT}/.symcc/roles/reviewer.md`)).toContain('agents: cursor')
  await runCommand(host, 'symcc-settings', 'role reviewer edit agents none')
  expect(files.get(`${ROOT}/.symcc/roles/reviewer.md`)).not.toContain('agents:')
})

test('HostAgentStart: workers, checkers, and scouts pass agents when set and omit it when unset', async () => {
  // 1. Worker start (with role.agents set vs unset)
  {
    const files = new Map<string, string>([
      [`${PLUGIN}/src/roles/general.md`, '---\ndescription: plain worker\n---\n'],
      [`${ROOT}/.symcc/roles/custom.md`, '---\ndescription: custom sdk worker\nagents: copilot\nmodel: sonnet\n---\n'],
    ])
    const [b1, t1] = addTask(emptyBoard(), { origin: { why: 'test' }, title: 'With sdk', details: 'd', files: ['a.ts'], role: 'custom' }, ISO)
    const [b2, t2] = addTask(b1, { origin: { why: 'test' }, title: 'Default sdk', details: 'd', files: ['b.ts'], role: 'general' }, ISO)
    const w = fakeHost({
      plugin: { root: PLUGIN },
      session: { id: async () => S.me },
      features: { startQueue: false },
      fs: memFs(files),
      run: async argv => {
        handleFsCmd(files, argv)
        const s = argv.join(' ')
        if (s.includes('rev-parse') && s.includes('refs/heads/symcc/')) return { exitCode: 1, stdout: '', stderr: '' }
        if (s.includes('rev-parse --show-toplevel')) return { exitCode: 0, stdout: ROOT, stderr: '' }
        if (s.includes('rev-parse') && s.includes('HEAD')) return { exitCode: 0, stdout: 'a'.repeat(40), stderr: '' }
        if (s.includes('rev-parse') && s.includes('main')) return { exitCode: 0, stdout: 'a'.repeat(40), stderr: '' }
        if (s.includes('merge-base --is-ancestor')) return { exitCode: 1, stdout: '', stderr: '' }
        return { exitCode: 0, stdout: 'main', stderr: '' }
      },
      clock: { after: () => ({ cancel() {} }) },
    })
    S.root = ROOT
    S.me = 'lead-1'
    S.startupDone = true
    S.driving = true
    S.gitRoot = 'ok'
    S.gitState = 'ok'
    S.enabledNow = true
    await saveBoard(w.host, { ...b2, mode: 'auto' })
    await startWorker(w.host, t1.id)
    await startWorker(w.host, t2.id)
    const s1 = w.spawns.find(s => s.name.endsWith(t1.id))!
    const s2 = w.spawns.find(s => s.name.endsWith(t2.id))!
    expect(s1.kind).toBe('worker')
    expect(s1.agents).toBe('copilot')
    expect(s1.model).toBe('sonnet')
    expect(s2.kind).toBe('worker')
    expect('agents' in s2).toBe(false)
    workers.clear()
  }

  // 2. Checker start (with checker role agents set vs unset)
  {
    const files = new Map<string, string>([
      [`${PLUGIN}/src/roles/checker.md`, '---\ndescription: checks\noff: true\n---\n- verify\n'],
      [`${ROOT}/.symcc/roles/checker.md`, '---\ndescription: checks\nagents: cursor\nmodel: haiku\noff: true\n---\n- verify\n'],
    ])
    const [b0, t] = addTask(emptyBoard(), { origin: { why: 'test' }, title: 'Check me', details: 'd', files: ['a.ts'] }, ISO)
    const b = patchTask(b0, t.id, { status: 'doing', attempts: 1 }, ISO)
    const w = fakeHost({
      plugin: { root: PLUGIN },
      fs: memFs(files),
      run: async argv => {
        handleFsCmd(files, argv)
        return { exitCode: 0, stdout: '+line', stderr: '' }
      },
      clock: { after: () => ({ cancel() {} }) },
    })
    S.root = ROOT
    S.me = 'lead-1'
    S.driving = true
    S.enabledNow = true
    await saveBoard(w.host, b)

    const p1 = withStarts(w.host, runChecker(w.host, t, b, `${ROOT}/.symcc/worktrees/T-1`))
    while (checkerRuns.size === 0) await new Promise<void>(r => (globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown }).setTimeout(r, 1))
    checkerFinished([...checkerRuns.keys()][0]!, 'OK', false)
    await p1
    expect(w.spawns[0]!.kind).toBe('checker')
    expect(w.spawns[0]!.agents).toBe('cursor')
    expect(w.spawns[0]!.model).toBe('haiku')

    files.delete(`${ROOT}/.symcc/roles/checker.md`)
    const p2 = withStarts(w.host, runChecker(w.host, t, b, `${ROOT}/.symcc/worktrees/T-1`))
    while (checkerRuns.size === 0) await new Promise<void>(r => (globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown }).setTimeout(r, 1))
    checkerFinished([...checkerRuns.keys()][0]!, 'OK', false)
    await p2
    expect(w.spawns[1]!.kind).toBe('checker')
    expect('agents' in w.spawns[1]!).toBe(false)
  }

  // 3. Scout start (with scout agents set vs unset)
  {
    const files = new Map<string, string>([
      [`${ROOT}/.symcc/board.json`, JSON.stringify({ ...emptyBoard(), mode: 'auto' })],
      [`${ROOT}/.symcc/scouts/with-sdk.md`, '---\nevery_minutes: 0\nagents: copilot\nmodel: sonnet\n---\nLook.\n'],
      [`${ROOT}/.symcc/scouts/default-sdk.md`, '---\nevery_minutes: 0\n---\nLook.\n'],
    ])
    const w = fakeHost({
      session: { id: async () => S.me },
      fs: {
        exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
        read: async (p: string) => {
          if (!files.has(p)) throw new Error(`no file ${p}`)
          return files.get(p)!
        },
        write: async (p: string, text: string) => void files.set(p, text),
        list: async (d: string) => [...files.keys()].filter(k => k.startsWith(`${d}/`)).map(k => entry(k.slice(d.length + 1))),
      },
      run: async () => ({ exitCode: 0, stdout: 'main', stderr: '' }),
      clock: { after: () => ({ cancel() {} }) },
      lead: { send: async () => undefined },
    })
    S.root = ROOT
    S.me = 'lead-1'
    S.driving = true
    S.gitState = 'ok'
    S.enabledNow = true
    scoutState.clear()
    scoutRuns.clear()

    await scheduleScouts(w.host)
    expect(scoutState.get('with-sdk')?.agents).toBe('copilot')
    expect('agents' in (scoutState.get('default-sdk') ?? {})).toBe(false)

    // runScoutNow doesn't wait for the start (it only queues it, after reading org-mem for the prompt): play turns until each agent starts
    const started = async (name: string) => {
      for (let i = 0; i < 500 && !w.spawns.some(s => s.name.endsWith(name)); i++) {
        await turnNow(w.host)
        await pause(1)
      }
    }
    await withStarts(w.host, runScoutNow(w.host, 'with-sdk'))
    await started('with-sdk')
    await withStarts(w.host, runScoutNow(w.host, 'default-sdk'))
    await started('default-sdk')
    const a1 = w.spawns.find(s => s.name.endsWith('with-sdk'))!
    const a2 = w.spawns.find(s => s.name.endsWith('default-sdk'))!
    expect(a1.kind).toBe('scout')
    expect(a1.agents).toBe('copilot')
    expect(a1.model).toBe('sonnet')
    expect(a2.kind).toBe('scout')
    expect('agents' in a2).toBe(false)
  }
})

test('T-2112: the claude runner\'s follow-up only reads (Node): processAgents says so on its agents; a contained runner has no follow-up', () => {
  const sys = { run: () => ({ status: 0, stdout: '' }), env: () => undefined }
  const r = claudeRunner(sys, {})
  expect(r.followUpReadsOnly).toBe(true)
  expect(processAgents(r, () => undefined, { system: {} as never }).followUpReadsOnly).toBe(true)
  const { followUpReadsOnly: _r, ...free } = r
  expect('followUpReadsOnly' in processAgents(free, () => undefined, { system: {} as never })).toBe(false)
  expect(claudeRunner(sys, { contained: true }).followUp).toBeUndefined()
})

test('T-1758: a role or scout with model inherit or default (any case) starts with no model; the claude runner then uses serve\'s --model or none, a real name passes', async () => {
  const sys = { run: () => ({ status: 0, stdout: '' }), env: () => undefined }
  const modelArg = (a: HostAgentStart, model?: string): (string | undefined)[] => {
    const r = claudeRunner(sys, model ? { model } : {})
    const words = (argv: readonly string[]) => (argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : undefined)
    return [words(r.command(a).argv), words(r.followUp!('s1', 'more', a).argv), words(claudeRunner(sys, { ...(model ? { model } : {}), contained: true }).command(a).argv)]
  }
  // 1. workers: Inherit, DEFAULT, inherit and a real name
  const roles: [string, string | undefined][] = [['up', 'Inherit'], ['dflt', 'DEFAULT'], ['low', 'inherit'], ['real', 'claude-opus-4-5']]
  const files = new Map<string, string>(roles.map(([r, m]) => [`${ROOT}/.symcc/roles/${r}.md`, `---\ndescription: ${r}\nmodel: ${m}\n---\n`]))
  let b = emptyBoard()
  const ids: string[] = []
  for (const [r] of roles) {
    const [nb, t] = addTask(b, { origin: { why: 'test' }, title: r, details: 'd', files: [`${r}.ts`], role: r }, ISO)
    b = nb
    ids.push(t.id)
  }
  const w = fakeHost({
    plugin: { root: PLUGIN },
    session: { id: async () => S.me },
    features: { startQueue: false },
    fs: memFs(files),
    run: async argv => {
      handleFsCmd(files, argv)
      const s = argv.join(' ')
      if (s.includes('rev-parse') && s.includes('refs/heads/symcc/')) return { exitCode: 1, stdout: '', stderr: '' }
      if (s.includes('rev-parse --show-toplevel')) return { exitCode: 0, stdout: ROOT, stderr: '' }
      if (s.includes('rev-parse') && s.includes('HEAD')) return { exitCode: 0, stdout: 'a'.repeat(40), stderr: '' }
      if (s.includes('rev-parse') && s.includes('main')) return { exitCode: 0, stdout: 'a'.repeat(40), stderr: '' }
      if (s.includes('merge-base --is-ancestor')) return { exitCode: 1, stdout: '', stderr: '' }
      return { exitCode: 0, stdout: 'main', stderr: '' }
    },
    clock: { after: () => ({ cancel() {} }) },
  })
  S.root = ROOT
  S.me = 'lead-1'
  S.startupDone = true
  S.driving = true
  S.gitRoot = 'ok'
  S.gitState = 'ok'
  S.enabledNow = true
  await saveBoard(w.host, { ...b, mode: 'auto' })
  for (const id of ids) await startWorker(w.host, id)
  for (const [i, id] of ids.entries()) {
    const s = w.spawns.find(x => x.name.endsWith(id))!
    if (i < 3) {
      expect('model' in s).toBe(false)
      expect(modelArg(s, 'serve-model')).toEqual(['serve-model', 'serve-model', 'serve-model'])
      expect(modelArg(s)).toEqual([undefined, undefined, undefined])
    } else {
      expect(s.model).toBe('claude-opus-4-5')
      expect(modelArg(s, 'serve-model')).toEqual(['claude-opus-4-5', 'claude-opus-4-5', 'claude-opus-4-5'])
    }
  }
  workers.clear()

  // 2. a checker role with model DEFAULT
  files.set(`${ROOT}/.symcc/roles/checker.md`, '---\ndescription: checks\nmodel: DEFAULT\noff: true\n---\n- verify\n')
  const t = patchTask(b, ids[0]!, { status: 'doing', attempts: 1 }, ISO).tasks.find(x => x.id === ids[0])!
  const before = w.spawns.length
  const p = withStarts(w.host, runChecker(w.host, t, b, `${ROOT}/.symcc/worktrees/${ids[0]}`))
  while (checkerRuns.size === 0) await pause(1)
  checkerFinished([...checkerRuns.keys()][0]!, 'OK', false)
  await p
  const c = w.spawns[before]!
  expect(c.kind).toBe('checker')
  expect('model' in c).toBe(false)
  expect(modelArg(c)).toEqual([undefined, undefined, undefined])

  // 3. a scout with model Inherit
  files.set(`${ROOT}/.symcc/scouts/up.md`, '---\nevery_minutes: 0\nmodel: Inherit\n---\nLook.\n')
  scoutState.clear()
  scoutRuns.clear()
  await scheduleScouts(w.host)
  await withStarts(w.host, runScoutNow(w.host, 'up'))
  const sc = w.spawns.find(x => x.kind === 'scout' && x.name.endsWith('up'))!
  expect('model' in sc).toBe(false)
  expect(modelArg(sc, 'serve-model')).toEqual(['serve-model', 'serve-model', 'serve-model'])
})
