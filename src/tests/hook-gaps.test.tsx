// Hooks of register.tsx that no other test reaches (T-168): a stopped worker or scout is refused every tool,
// the /symcc-task diff, approve and reject commands, and which prompts count as the owner's request.
// The plugin runs as loaded by the test kit; what lies beneath it (files, git, agents) is the fake world below.
// The plugin is loaded fresh for every test, so its state (stopped agents, the owner's last prompt) starts empty.
import { expect, mock, type Engine } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { type Board, LEAD_BEAT_MS, addTask, emptyBoard, patchTask } from '../engine/board'
import { runBy } from './agent-fixture'
import { statsUsage } from '../engine/core/stats'
import { ran, linkArgv } from './fakes'
import type { ProcessRunResult } from 'claude-code'
import { DAM_POST_LINE, chatPostLine } from '../engine/core/dam'
import { register } from '../../hooks/register'
import { isOwnAgentType } from '../hosts/claude/agent-types'
import { S } from '../engine/app/state'
import { ROUTINE_LEAD_WINDOW_MS } from '../engine/app/tell'
import { workerName, scoutAgentName } from '../engine/core/agents'
import { checkerName } from '../engine/app/checker'

const T0 = 1_800_000_000_000
const ISO = '2026-11-13T00:00:00.000Z'
const BOARD = '/.symcc/board.json'
const DIFF = ['diff --git a/src/b.md b/src/b.md', '--- a/src/b.md', '+++ b/src/b.md', '@@ -1 +1 @@', '-old line', '+new line'].join('\n')

type Res = ProcessRunResult
const ok = (stdout = ''): Res => ran({ stdout })

/**
 * Files in memory (keyed from "/.symcc/" on, so the project folder does not matter), a small fake git and
 * agent list, and what reached the bottom: tool calls (`tools`), prompts (`prompts`, with the context beside each: `contexts`), messages to agents (`sent`).
 * `agents` are listed as running until a message reaches them (then completed). `state.gitFails` makes `git diff` fail.
 * `env` answers $.env.get (any other name is unset).
 */
function world(on: On, o: { agents?: { id: string; type: string }[]; env?: Record<string, string> } = {}) {
  const files = new Map<string, string>()
  const key = (p: string) => (p.includes('/.symcc/') ? p.slice(p.indexOf('/.symcc/')) : p)
  const tools: string[] = []
  const prompts: string[] = []
  const contexts: (readonly string[] | undefined)[] = []
  const sent: string[] = []
  const ended = new Set<string>()
  const toasts: string[] = []
  const spawned: string[] = []
  const state = { gitFails: false, dropPrompts: false, throwOnce: false }

  function git(args: string[]): Res {
    // a repo with a commit, so work can start
    if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true\n')
    if (args[0] !== 'diff') return ok()
    if (state.gitFails) return ran({ exitCode: 128, stderr: 'fatal: bad object symcc/T-1' })
    if (args.some(a => a.startsWith('--stat'))) return ok(' src/b.md | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n')
    // the diff of one file: only src/b.md, as git was asked for it (no leading ./)
    const i = args.indexOf('--')
    return ok(i < 0 || args[i + 1] === 'src/b.md' ? `${DIFF}\n` : `asked for ${args[i + 1]}\n`)
  }

  on('fs.exists', (_, e) => ({ value: files.has(key(e.path)) }))
  on('fs.read', (_, e) => (files.has(key(e.path)) ? { value: files.get(key(e.path))! } : Promise.reject(new Error(`no file ${e.path}`))))
  on('fs.write', (_, e) => (files.set(key(e.path), (e as unknown as { text: string }).text), { value: undefined }))
  on('fs.stat', (_, e) => (files.has(key(e.path)) ? { value: { mtimeMs: T0 } } : Promise.reject(new Error('no file'))) as never)
  on('fs.list', () => ({ value: [] }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  // the workers asked for (by name). This hook only sees a spawn about to happen; nothing in the test kit
  // really starts an agent, so each start then fails ("no implementation for agent.spawn").
  on('agent.spawn', (_, e) => ((e as unknown as { name?: string }).name === 'symcc-starter' || spawned.push(String((e as unknown as { name?: string }).name)), { model: 'sonnet' }) as never) // T-831: the hidden starter is no agent here
  on('process.run', (_, e) => {
    const [cmd, ...rest] = linkArgv((e as unknown as { argv: string[] }).argv)
    if (cmd === 'git') return { value: git(rest) }
    // the board's lock and its save through a temp file (see store.ts)
    if (cmd === 'ln') {
      if (files.has(key(rest[1]!))) return { value: ran({ exitCode: 1, stderr: 'File exists' }) }
      files.set(key(rest[1]!), files.get(key(rest[0]!)) ?? '')
    }
    if (cmd === 'mv') {
      const [, from, to, lock] = rest; if (lock) files.delete(key(lock))
      files.set(key(to!), files.get(key(from!)) ?? '')
      files.delete(key(from!))
    }
    if (cmd === 'rm') for (const p of rest.filter(x => !x.startsWith('-'))) files.delete(key(p))
    return { value: ok() }
  })
  on('tool.call', (_, e) => (tools.push(e.tool), { result: 'ran' }))
  // `throwOnce`: the next prompt.submit beneath the plugin throws (then the flag clears); the engine skips it and,
  // with nothing else beneath, the plugin's next() rejects (T-1049)
  on('prompt.submit', (_, e) => {
    if (!state.throwOnce) return (state.dropPrompts ? { drop: 'blocked by a settings hook' } : (prompts.push(e.text), contexts.push(e.context), { text: e.text, context: e.context })) as never
    state.throwOnce = false
    throw new Error('a lower prompt hook broke')
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('command.run', () => ({ text: 'not a symcc command' }))
  on('agent.list', () => ({ value: (o.agents ?? []).map(a => ({ ...a, status: ended.has(a.id) ? 'completed' : 'running' })) }) as never)
  on('session.send', (_, e) => {
    const to = (e as unknown as { to: string | { agentId: string } }).to
    const id = typeof to === 'string' ? to : to.agentId
    sent.push(id)
    ended.add(id)
    return { isDelivered: true } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('session.repo', () => ({ value: { root: '/repo' } }) as never)
  on('session.root', () => ({ value: '/repo' }) as never)
  on('session.id', () => ({ value: 'me' }) as never)
  on('env.get', (_, e) => ({ value: o.env?.[(e as unknown as { name: string }).name] }) as never)
  const clock = mock.clock(on, { now: T0 })
  return { files, tools, prompts, contexts, sent, toasts, spawned, state, clock, board: () => JSON.parse(files.get(BOARD)!) as Board }
}

type Eng = Engine

/** A board (mode review) with T-1 in review (files src/, branch symcc/T-1) and T-2 to do. */
function reviewBoard(): Board {
  const [b1] = addTask({ ...emptyBoard(), mode: 'review' }, { origin: { why: 'a test' }, title: 'Change b', files: ['src/'], merge_into: 'main' }, ISO)
  const [b2] = addTask(b1, { origin: { why: 'a test' }, title: 'Later', files: ['docs/'], merge_into: 'main' }, ISO)
  return patchTask(b2, 'T-1', { status: 'review', attempts: 1, branch: 'symcc/T-1' }, ISO)
}

const run = ($: Eng, command: string, args: string) => $.command.run({ command, args, origin: { kind: 'composer' }, presentation: 'text' } as never) as Promise<{ text?: string }>

// ---------------- a stopped worker or scout is refused ----------------

test('a scout the plugin stopped is refused a Write with the "stopped this agent" text, and the call never runs', async ($, on) => {
  const w = world(on, { agents: [{ id: 'a1', type: 'symcc:scout' }] })
  w.files.set(BOARD, JSON.stringify(emptyBoard())) // T-795: a project with a board
  // at session start the plugin stops scouts it does not know (left from before a reload): a1 is halted
  await $.session.start({ cwd: '/repo' } as never)
  expect(w.sent).toEqual(['a1'])
  const r = (await $.tool.call({ tool: 'Write', file_path: '/repo/src/x.ts', content: 'x', agentId: 'a1' } as never)) as { deny?: string }
  expect(r.deny).toBe('symcc stopped this agent. Do nothing more; answer "stopped" and end.')
  expect(w.tools).toEqual(['TaskStop']) // only the host stop; the Write never ran
})

test("a stopped agent is refused every tool, the plugin's own board tool too", async ($, on) => {
  const w = world(on, { agents: [{ id: 'a1', type: 'symcc:scout' }] })
  w.files.set(BOARD, JSON.stringify(emptyBoard())) // T-795: a project with a board
  await $.session.start({ cwd: '/repo' } as never)
  const bash = (await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' } as never)) as { deny?: string }
  const board = (await $.tool.call({ tool: 'mcp__symcc__board', agentId: 'a1' } as never)) as { deny?: string }
  expect(bash.deny).toContain('symcc stopped this agent')
  expect(board.deny).toContain('symcc stopped this agent')
  expect(w.tools).toEqual(['TaskStop'])
})

test('an agent that was not stopped, and the lead (no agentId), still get their tool calls through', async ($, on) => {
  const w = world(on, { agents: [{ id: 'a1', type: 'symcc:scout' }] })
  await $.session.start({ cwd: '/repo' } as never)
  const other = (await $.tool.call({ tool: 'Write', file_path: '/repo/src/x.ts', content: 'x', agentId: 'a2' } as never)) as { deny?: string; result?: string }
  const lead = (await $.tool.call({ tool: 'Write', file_path: '/repo/src/y.ts', content: 'y' } as never)) as { deny?: string; result?: string }
  expect(other.deny).toBeUndefined()
  expect(lead.deny).toBeUndefined()
  expect(other.result).toBe('ran')
  expect(lead.result).toBe('ran')
  expect(w.tools).toEqual(['Write', 'Write'])
})

// ---------------- /symcc-task diff, approve, reject ----------------

test('/symcc-task T-1 diff ./src/b.md shows the diff of that file (the leading ./ is dropped)', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  // the session start gives the plugin its project folder, where git runs
  await $.session.start({ cwd: '/repo' } as never)
  const r = await run($, 'symcc-task', 'T-1 diff ./src/b.md')
  expect(r.text).toBe(DIFF)
})

test('/symcc-task T-1 diff other.ts names the file it did not change and lists the ones it did', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  const r = await run($, 'symcc-task', 'T-1 diff other.ts')
  expect(r.text).toBe('T-1 did not change other.ts. Changed: src/b.md')
})

test("/symcc-task diff when git diff fails says it could not read the changes, with git's error", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  w.state.gitFails = true
  const r = await run($, 'symcc-task', 'T-1 diff src/b.md')
  expect(r.text?.startsWith('Could not read the changes of T-1:')).toBe(true)
  expect(r.text).toContain('fatal: bad object symcc/T-1')
})

test('/symcc-task diff of a task that is not in review is refused', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  const r = await run($, 'symcc-task', 'T-2 diff')
  expect(r.text).toBe('T-2 is not ready for review (it is to do); /symcc-task T-2 diff shows the changes of a task in review.')
})

test('/symcc-task T-2 approve with T-2 to do is refused and the board is not changed', async ($, on) => {
  const w = world(on)
  const before = JSON.stringify(reviewBoard())
  w.files.set(BOARD, before)
  const r = await run($, 'symcc-task', 'T-2 approve')
  expect(r.text).toBe('T-2 is not ready for review (it is to do).')
  expect(w.files.get(BOARD)).toBe(before)
})

test('/symcc-task approve of a task that is not on the board says so', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  const r = await run($, 'symcc-task', 'T-9 approve')
  expect(r.text).toBe('T-9 is not on the board.')
})

test('/symcc-task T-1 reject too big sends T-1 back to "todo" with the reason', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  const r = await run($, 'symcc-task', 'T-1 reject too big')
  expect(r.text).toBe('T-1 rejected: back to "todo"; a fresh worker picks it up with the reason')
  const t = w.board().tasks.find(x => x.id === 'T-1')!
  expect(t.status).toBe('todo')
  expect(t.note).toBe('rejected: too big')
})

test('/symcc-task reject puts "The owner rejected T-1" in the lead\'s notes, sent with the next board update', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await run($, 'symcc-task', 'T-1 reject too big')
  // the owner's own action waits for the next update sent for a real reason: a broken board.json is one
  w.files.set(BOARD, '{ not json')
  const r = await run($, 'symcc-task', 'T-1 diff')
  expect(r.text).toContain("board.json can't be read")
  await w.clock.advance(2000)
  const update = w.prompts.find(p => p.startsWith('[symcc] Board update:')) ?? ''
  expect(update).toContain('Meanwhile (nothing to answer):\n- The owner rejected T-1 ("too big"): T-1 rejected: back to "todo"')
})

test("T-968: the owner's next prompt carries the Meanwhile line as its context, once; a later board update doesn't repeat it", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await run($, 'symcc-task', 'T-1 reject too big')
  await $.prompt.submit({ text: 'what now?', origin: { kind: 'composer' } } as never)
  const i = w.prompts.indexOf('what now?')
  expect(i >= 0).toBe(true)
  const context = (w.contexts[i] ?? []).join('\n')
  expect(context).toContain('Meanwhile (nothing to answer):\n- The owner rejected T-1 ("too big")')
  await $.prompt.submit({ text: 'and then?', origin: { kind: 'composer' } } as never)
  expect((w.contexts[w.prompts.indexOf('and then?')] ?? []).join('\n')).not.toContain('The owner rejected T-1')
  // a board update sent for a real reason (a broken board.json) doesn't carry it again
  w.files.set(BOARD, '{ not json')
  await run($, 'symcc-task', 'T-1 diff')
  await w.clock.advance(2000)
  expect(w.prompts.some(p => p.startsWith('[symcc] Board update:'))).toBe(true)
  expect(w.prompts.filter(p => p.includes('The owner rejected T-1')).length).toBe(0)
})

test("T-968: an owner's prompt that is dropped before the chat puts its Meanwhile lines back for the next board update", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await run($, 'symcc-task', 'T-1 reject too big')
  w.state.dropPrompts = true
  const r = (await $.prompt.submit({ text: 'what now?', origin: { kind: 'composer' } } as never)) as { drop?: string }
  expect(r.drop).toBe('blocked by a settings hook')
  expect(w.prompts).not.toContain('what now?')
  // the lines were put back: the next prompt that does reach the chat carries them, once
  w.state.dropPrompts = false
  await $.prompt.submit({ text: 'and now?', origin: { kind: 'composer' } } as never)
  expect((w.contexts[w.prompts.indexOf('and now?')] ?? []).join('\n')).toContain('The owner rejected T-1 ("too big")')
  await $.prompt.submit({ text: 'and then?', origin: { kind: 'composer' } } as never)
  expect((w.contexts[w.prompts.indexOf('and then?')] ?? []).join('\n')).not.toContain('The owner rejected T-1')
})

// T-1049: a prompt.submit beneath the plugin that throws (`throwOnce`). The engine skips the broken hook; with nothing else
// beneath to answer, the plugin's next() rejects, its catch puts the Meanwhile lines back, and passOn's next() replays that
// failure (the engine's replay-safe next), so this prompt never reaches the chat. The lines must wait for the next one.
const contextOf = (w: ReturnType<typeof world>, text: string) => (w.contexts[w.prompts.indexOf(text)] ?? []).join('\n')
const rejectedLines = (w: ReturnType<typeof world>) => w.contexts.filter(c => (c ?? []).join('\n').includes('The owner rejected T-1 ("too big")')).length

test("T-1049: a prompt a lower hook throws on doesn't reach the chat, and the next prompt carries its Meanwhile line exactly once", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await run($, 'symcc-task', 'T-1 reject too big')
  w.state.throwOnce = true
  await expect($.prompt.submit({ text: 'what now?', origin: { kind: 'composer' } } as never)).rejects.toThrow('prompt.submit')
  expect(w.prompts).toEqual([])
  // the line was put back: the next prompt that gets through carries it, once
  await $.prompt.submit({ text: 'and now?', origin: { kind: 'composer' } } as never)
  const context = contextOf(w, 'and now?')
  expect(context).toContain('The owner rejected T-1 ("too big")')
  expect(context.split('The owner rejected T-1').length - 1).toBe(1)
})

test('T-1049: after a lower hook throws on a prompt, only the first of two later prompts carries the Meanwhile line (not put back twice, not lost)', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await run($, 'symcc-task', 'T-1 reject too big')
  w.state.throwOnce = true
  await expect($.prompt.submit({ text: 'what now?', origin: { kind: 'composer' } } as never)).rejects.toThrow('prompt.submit')
  await $.prompt.submit({ text: 'and now?', origin: { kind: 'composer' } } as never)
  await $.prompt.submit({ text: 'and then?', origin: { kind: 'composer' } } as never)
  expect(w.prompts).toEqual(['and now?', 'and then?'])
  expect(contextOf(w, 'and now?')).toContain('The owner rejected T-1 ("too big")')
  expect(contextOf(w, 'and then?')).not.toContain('The owner rejected T-1')
  expect(rejectedLines(w)).toBe(1)
})

// ---------------- commands with a broken board.json ----------------

test('/symcc-help still shows the manual when board.json is broken', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, '{ not json')
  const r = await run($, 'symcc-help', '')
  expect(r.text).toContain('/symcc-')
  expect(r.text).not.toContain("can't be read")
  expect(w.files.get(BOARD)).toBe('{ not json')
})

test('/symcc-disable and /symcc-task T-1 approve answer that board.json can\'t be read, and leave it as it was', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, '{ not json')
  const off = await run($, 'symcc-disable', '')
  expect(off.text).toContain("board.json can't be read")
  const ok = await run($, 'symcc-task', 'T-1 approve')
  expect(ok.text).toContain("board.json can't be read")
  expect(w.files.get(BOARD)).toBe('{ not json')
})

// ---------------- symcc's own agent types are hidden from the main chat ----------------

test("symcc's worker, scout, checker and starter types are not offered in the main chat; other agents pass on unchanged", async ($, on) => {
  world(on)
  on('agent.offer', () => ({ isOffered: true, from: 'below' }) as never)
  for (const agent of ['symcc:worker', 'symcc:worker-web', 'symcc:scout', 'symcc:checker', 'symcc:starter'])expect(await $.agent.offer({ agent } as never)).toEqual({ isOffered: false })
  expect(await $.agent.offer({ agent: 'general-purpose' } as never)).toEqual({ isOffered: true, from: 'below' })
})

// ---------------- which prompts count as the owner's request ----------------

const say = ($: Eng, text: string, more: Record<string, unknown> = {}) => $.prompt.submit({ text, origin: { kind: 'composer' }, ...more } as never)

test("T-837: the starter's hand-back is dropped before the lead sees it; a worker's passes", async ($, on) => {
  world(on)
  const frame = (name: string) => `<agent-message from="${name}">\n[Subagent hand-back] OK\n</agent-message>`
  const starter = (await $.prompt.submit({ text: frame('symcc-starter'), isMeta: true, origin: { kind: 'peer' } } as never)) as { drop?: string }
  expect(starter.drop).toBe('▸ agent started')
  const worker = (await $.prompt.submit({ text: frame('symcc-worker'), isMeta: true, origin: { kind: 'peer' } } as never)) as { drop?: string; text?: string }
  expect(worker.drop).toBeUndefined()
  const quoting = (await $.prompt.submit({ text: `<agent-message from="symcc-worker">\nSaw this: ${frame('symcc-starter')}\n</agent-message>`, isMeta: true, origin: { kind: 'peer' } } as never)) as { drop?: string }
  expect(quoting.drop).toBeUndefined()
  const prefixed = (await $.prompt.submit({ text: `Another Claude session sent a message:\n${frame('symcc-starter')}`, isMeta: true, origin: { kind: 'peer' } } as never)) as { drop?: string }
  expect(typeof prefixed.drop).toBe('string')
})

test('T-1173: a symcc agent report is muted while symcc is on; owner and other messages are not', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(emptyBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  const frame = (name: string) => `<agent-message from="${name}">\n[Subagent hand-back] done\n</agent-message>`
  const peer = (text: string) => $.prompt.submit({ text, isMeta: true, origin: { kind: 'peer' } } as never) as Promise<{ drop?: string }>
  for (const name of ['symcc-T-5', 'symcc-T-3-2', 'symcc-T-3-checker-2', 'symcc-T-5-checker','symcc-scout-board-review']) expect((await peer(frame(name))).drop).toBe('▸ agent report')
  expect((await peer(`Another Claude session sent a message:\n${frame('symcc-T-5')}`)).drop).toBe('▸ agent report')
  // the name decides, not a claim inside the text; a real cross-session message passes
  expect((await peer(frame('other-session'))).drop).toBeUndefined()
  expect((await peer(`<agent-message from="symcc-T-5x">\nhi\n</agent-message>`)).drop).toBeUndefined()
  const owner = (await say($, frame('symcc-T-5'))) as { drop?: string }
  expect(owner.drop).toBeUndefined()
  expect(((await say($, 'what is stuck?')) as { drop?: string }).drop).toBeUndefined()
})

test('T-1173: with symcc off, an agent report is not muted', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify({ ...emptyBoard(), enabled: false }))
  await $.session.start({ cwd: '/repo' } as never)
  const r = (await $.prompt.submit({ text: '<agent-message from="symcc-T-5">\n[Subagent hand-back] done\n</agent-message>', isMeta: true, origin: { kind: 'peer' } } as never)) as { drop?: string }
  expect(r.drop).toBeUndefined()
})

/** The registered prompt.submit hook with the plugin named `name` (as plugin.json would): what it answers to a peer's message `text`. */
async function submitAs(name: string, text: string): Promise<{ drop?: string }> {
  const hooks = new Map<string, (...a: unknown[]) => unknown>()
  register(((event: string, ...rest: unknown[]) => (hooks.set(event, rest[rest.length - 1] as never), { catch: () => {} })) as never, {} as never)
  S.enabledNow = true
  const $ = { plugin: { name, root: '/plugin' } }
  return (await hooks.get('prompt.submit')!($, { text, isMeta: true, origin: { kind: 'peer' } }, (e: { text: string }) => ({ text: e.text }))) as { drop?: string }
}

const reportFrom = (from: string) => `<agent-message from="${from}">\n[Subagent hand-back] done\n</agent-message>`

test('T-1408: with a "." in the plugin name, agent reports named as agentSafeName makes them are muted', async () => {
  for (const from of ['my-plugin-T-5', 'my-plugin-T-5-checker', 'my-plugin-scout-bugs', 'my-plugin-T-5-2']) expect((await submitAs('my.plugin', reportFrom(from))).drop).toBe('▸ agent report')
  expect((await submitAs('my.plugin', `Another Claude session sent a message:\n${reportFrom('my-plugin-T-5')}`)).drop).toBe('▸ agent report')
  expect((await submitAs('my.plugin', reportFrom('my-plugin-starter'))).drop).toBe('▸ agent started')
})

test('T-1408: with a "." in the plugin name, other senders are not muted', async () => {
  for (const from of ['my.plugin-T-5x', 'my.plugin-T-5', 'my-plugin-T-5x', 'my-plugin-T-', 'my-plugin-scout-', 'other-T-5']) expect((await submitAs('my.plugin', reportFrom(from))).drop).toBeUndefined()
})

test('T-1408: a plugin name of 60 characters, so the name is cut at 64, is still muted', async () => {
  const name = 'p'.repeat(60)
  for (const from of [workerName(name, 'T-1234'), checkerName(name, 'T-1234'), scoutAgentName(name, 'bugs')]) expect((await submitAs(name, reportFrom(from))).drop).toBe('▸ agent report')
  expect((await submitAs(name, reportFrom('other-T-1234'))).drop).toBeUndefined()
})

/** The lead adds a task from the owner's request; returns the evidence the plugin put next to it. */
async function ownerAdd($: Eng, w: ReturnType<typeof world>, request: string): Promise<string> {
  const r = (await $.tool.call({ tool: 'mcp__symcc__add', title: `Do: ${request.slice(0, 40)}`, why: 'the owner asked', origin_by: 'owner', request, files: ['src/'] } as never)) as { result?: string }
  expect(String(r.result ?? '')).not.toMatch(/^error/)
  const tasks = w.board().tasks
  return String(tasks[tasks.length - 1]!.origin?.evidence ?? '')
}

test("a composer prompt counts as the owner's request, trimmed: the next owner task quotes it", async ($, on) => {
  const w = world(on)
  await say($, '  fix the login bug  ')
  const ev = await ownerAdd($, w, 'fix the login bug')
  expect(ev).toContain('“fix the login bug”')
  expect(ev).not.toContain('not word for word')
})

test("a prompt from the phone or web bridge counts as the owner's request too", async ($, on) => {
  const w = world(on)
  await say($, 'add dark mode', { origin: { kind: 'bridge' } })
  expect(await ownerAdd($, w, 'add dark mode')).toContain('“add dark mode”')
})

test("T-922: an sdk prompt (a Slack message through DAM) counts as the owner's request; symcc's own board update does not", async ($, on) => {
  const w = world(on)
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  await say($, '[symcc] Board update:\n\nT-1 merged.', { origin: { kind: 'sdk' } })
  expect(await ownerAdd($, w, 'add a search box')).toContain('“add a search box”')
})

const agentMsg = (name: string, body: string) => `<agent-message from="${name}">\n${body}\n</agent-message>`
const PREFIX = 'Another Claude session sent a message:\n'

test("T-925: an sdk agent-message is not taken as the owner's words; the earlier owner prompt stays the request", async ($, on) => {
  const w = world(on)
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  await say($, agentMsg('symcc-worker', '[Subagent hand-back] done'), { origin: { kind: 'sdk' } })
  expect(await ownerAdd($, w, 'add a search box')).toContain('“add a search box”')
})

test("T-925: an sdk agent-message with the \"Another Claude session sent a message:\" prefix is not taken as the owner's words either", async ($, on) => {
  const w = world(on)
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  await say($, PREFIX + agentMsg('symcc-worker', '[Subagent hand-back] done'), { origin: { kind: 'sdk' } })
  expect(await ownerAdd($, w, 'add a search box')).toContain('“add a search box”')
})

test("T-1993: an sdk agent-message whose prefix has no newline before the frame is not taken as the owner's words", async ($, on) => {
  const w = world(on)
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  await say($, 'Another Claude session sent a message:' + agentMsg('symcc-worker', '[Subagent hand-back] done'), { origin: { kind: 'sdk' } })
  expect(await ownerAdd($, w, 'add a search box')).toContain('“add a search box”')
})

test("T-925: the starter's OK sent with origin sdk is dropped, with and without the prefix", async ($, on) => {
  world(on)
  const ok = agentMsg('symcc-starter', '[Subagent hand-back] OK')
  const bare = (await say($, ok, { origin: { kind: 'sdk' } })) as { drop?: string }
  expect(bare.drop).toBe('▸ agent started')
  const prefixed = (await say($, PREFIX + ok, { origin: { kind: 'sdk' } })) as { drop?: string }
  expect(prefixed.drop).toBe('▸ agent started')
})

// T-943: in a DAM image (PLATFORM_HARNESS set, but not DAM's harness-claude chat program), only an owner's sdk prompt turns on the Slack line
const DAM_IMAGE = { PLATFORM_HARNESS: 'claude-code' }

const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as never

/** Whether the lead's guide in the system prompt ends with the post-to-Slack line (S.chat is "dam" in the plugin). */
async function slackLine($: Eng): Promise<boolean> {
  const lead = (await $.prompt.compose(COMPOSE)).sections.find(x => x.id === 'symcc:lead')
  expect(lead).toBeDefined()
  return lead!.text.endsWith(DAM_POST_LINE)
}

/** A session started with a board in a DAM image (or with `env`): no Slack line until an owner's sdk prompt arrives. */
async function damStart($: Eng, on: On, env: Record<string, string> = DAM_IMAGE) {
  const w = world(on, { env })
  on('prompt.compose', () => ({ sections: [] }))
  w.files.set(BOARD, JSON.stringify(emptyBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  expect(await slackLine($)).toBe(false)
  return w
}

test("T-943: in a DAM image, an owner's sdk prompt through prompt.submit turns the Slack line on (S.chat)", async ($, on) => {
  await damStart($, on)
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(true)
})

test('T-943: in a DAM image, a composer prompt leaves the Slack line off', async ($, on) => {
  await damStart($, on)
  await say($, 'add a search box')
  expect(await slackLine($)).toBe(false)
})

test('T-943: in a DAM image, a bridge prompt leaves the Slack line off', async ($, on) => {
  await damStart($, on)
  await say($, 'add a search box', { origin: { kind: 'bridge' } })
  expect(await slackLine($)).toBe(false)
})

test("T-943: in a DAM image, symcc's own board update sent with origin sdk leaves the Slack line off", async ($, on) => {
  await damStart($, on)
  await say($, '[symcc] Board update:\n\nT-1 merged.', { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(false)
})

test("T-1061: in a DAM image, the health check's own update sent with origin sdk leaves the Slack line off", async ($, on) => {
  await damStart($, on)
  await say($, '[symcc health check] Triage needed (an automatic check, not a scout or a worker): found a problem:\n- T-1 waits.', { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(false)
})

test("T-943: in a DAM image, a worker's agent-message sent with origin sdk leaves the Slack line off, with and without the prefix", async ($, on) => {
  await damStart($, on)
  await say($, agentMsg('symcc-worker', '[Subagent hand-back] done'), { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(false)
  await say($, PREFIX + agentMsg('symcc-worker', '[Subagent hand-back] done'), { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(false)
})

test('T-943: in a DAM image, an sdk slash command leaves the Slack line off', async ($, on) => {
  await damStart($, on)
  await say($, '/symcc-stats', { origin: { kind: 'sdk' }, command: { name: 'symcc-stats', args: '' } })
  expect(await slackLine($)).toBe(false)
})

test('T-943: in a DAM image, a hidden (isMeta) sdk prompt leaves the Slack line off', async ($, on) => {
  await damStart($, on)
  await say($, 'a hidden reminder', { origin: { kind: 'sdk' }, isMeta: true })
  expect(await slackLine($)).toBe(false)
})

test("T-943: with no PLATFORM_HARNESS, an owner's sdk prompt leaves the Slack line off", async ($, on) => {
  await damStart($, on, {})
  await say($, 'add a search box', { origin: { kind: 'sdk' } })
  expect(await slackLine($)).toBe(false)
})

test('with no owner prompt seen, an owner task says so', async ($, on) => {
  const w = world(on)
  expect(await ownerAdd($, w, 'fix the login bug')).toBe('no owner prompt was seen by the plugin in this session')
})

test("a slash command, a hidden (isMeta) prompt, another origin and a spaces-only prompt do not replace the owner's request", async ($, on) => {
  const w = world(on)
  await say($, 'fix the login bug')
  await say($, '/symcc-stats', { command: { name: 'symcc-stats', args: '' } })
  await say($, 'a hidden reminder', { isMeta: true })
  await say($, 'words from another plugin', { origin: { kind: 'plugin', name: 'other' } })
  await say($, 'a scheduled prompt', { origin: { kind: 'scheduled-trigger' } })
  await say($, '    ')
  const ev = await ownerAdd($, w, 'fix the login bug')
  expect(ev).toContain('“fix the login bug”')
  for (const not of ['symcc-stats', 'hidden reminder', 'another plugin', 'scheduled prompt']) expect(ev).not.toContain(not)
})

test('a 3000-character prompt is kept as its first 2000 characters', async ($, on) => {
  const w = world(on)
  // MARKONE ends before character 2000, MARKTWO starts after it
  const text = `${'a'.repeat(1980)} MARKONE ${'b'.repeat(500)} MARKTWO `.padEnd(3000, 'c')
  expect(text.length).toBe(3000)
  await say($, text)
  // the request is checked against the kept text: inside it, no note; past the cut, "not word for word"
  expect(await ownerAdd($, w, 'MARKONE')).not.toContain('not word for word')
  expect(await ownerAdd($, w, 'MARKTWO')).toContain('(the quoted request is not word for word in it)')
})

// ---------------- a broken board.json at session start ----------------

test("session.start with a board.json that isn't JSON finishes quietly, tells the owner once and leaves the file alone; once fixed, the heartbeat asks for a worker", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, '{ not json')
  // it does not throw (S.startupDone, inside the loaded plugin, is shown true below: pump runs, and it returns early while it is false)
  await $.session.start({ cwd: '/repo' } as never)
  expect([...w.files.keys()].filter(k => k.startsWith(`${BOARD}.broken-`)).length).toBe(1)
  expect(w.toasts.filter(t => /board\.json can't be read/.test(t)).length).toBe(1)
  expect(w.files.get(BOARD)).toBe('{ not json')
  expect(w.spawned).toEqual([])
  // fixed: the next heartbeat pumps, and a worker is asked for the task to do
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Change b', files: ['src/'], merge_into: 'main' }, ISO)
  w.files.set(BOARD, JSON.stringify(b))
  await w.clock.advance(LEAD_BEAT_MS)
  // a timer never starts an agent (T-391): the worker is queued, and the idle lead is woken with a board update
  expect(w.spawned).toEqual([])
  await w.clock.advance(ROUTINE_LEAD_WINDOW_MS)
  expect(w.prompts.filter(p => p.includes('Starting worker symcc-T-1 ')).length).toBe(1)
  // the wake-up's turn starts it
  await $.turn.start({ text: '', turnId: 'wake' } as never)
  await w.clock.settle()
  expect(w.spawned.length).toBe(1)
  expect(w.spawned[0]).toContain('T-1')
})

// ---------------- /symcc-settings mode back on after off (T-213) ----------------

/** A board in auto mode with T-1 "doing" for this session, worked on by the live worker a1. */
function doingBoard(): Board {
  const [b] = addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'Change b', files: ['src/'], merge_into: 'main' }, ISO)
  return patchTask(b, 'T-1', { status: 'doing', attempts: 1, live: { session: 'me' }, branch: 'symcc/T-1', runs: [runBy('a1', ISO)] }, ISO)
}

test('/symcc-settings mode paused then review: work starts again, T-1 gets a worker, and the lead hears the owner set review', async ($, on) => {
  const w = world(on, { agents: [{ id: 'a1', type: 'symcc:worker' }] })
  w.files.set(BOARD, JSON.stringify(doingBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  const off = await run($, 'symcc-settings', 'mode paused')
  expect(off.text).not.toContain('work starts again')
  expect(w.sent).toContain('a1')
  expect(w.board().tasks[0]!.status).toBe('todo')
  const before = w.spawned.length
  const review = await run($, 'symcc-settings', 'mode review')
  expect(review.text).toContain('work starts again')
  await w.clock.advance(ROUTINE_LEAD_WINDOW_MS)
  // queued (T-391): it starts at the lead's next turn
  await $.turn.start({ text: '', turnId: 'wake' } as never)
  await w.clock.settle()
  expect(w.spawned.slice(before).some(n => n.includes('T-1'))).toBe(true)
  const update = w.prompts.find(p => p.startsWith('[symcc] Board update:')) ?? ''
  expect(update).toContain('The owner changed the settings: mode set to approve merge')
})

test('/symcc-settings mode auto with a task in review says it still waits for approve or reject, and it stays in review', async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, JSON.stringify(reviewBoard()))
  await $.session.start({ cwd: '/repo' } as never)
  const r = await run($, 'symcc-settings', 'mode auto')
  expect(r.text).toContain('1 already in review still waits for approve or reject')
  expect(r.text).not.toContain('work starts again')
  await w.clock.advance(ROUTINE_LEAD_WINDOW_MS)
  expect(w.board().tasks.find(t => t.id === 'T-1')!.status).toBe('review')
})

// ---------------- /symcc-stats errors (T-231) ----------------

const stats = ($: Eng, args: string) => $.command.run({ command: 'symcc-stats', args, origin: { kind: 'composer' }, presentation: 'text' } as never) as Promise<{ text?: string; isTextDisplayOnly?: boolean }>

test("/symcc-stats with a board.json that isn't JSON says it could not build the stats because board.json can't be read, and leaves the file alone", async ($, on) => {
  const w = world(on)
  w.files.set(BOARD, '{ not json')
  const r = await stats($, '')
  expect(r.text?.startsWith('Could not build the stats:')).toBe(true)
  expect(r.text).toContain("board.json can't be read")
  expect(r.isTextDisplayOnly).toBe(true)
  expect(w.files.get(BOARD)).toBe('{ not json')
})

test('/symcc-stats 7x answers with the usage line for a bad range, and the board is not changed', async ($, on) => {
  const w = world(on)
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Done one', files: ['src/'], merge_into: 'main' }, ISO)
  const before = JSON.stringify(patchTask(b, 'T-1', { status: 'done' }, ISO))
  w.files.set(BOARD, before)
  const r = await stats($, '7x')
  expect(r.text).toBe(statsUsage('symcc'))
  expect(r.isTextDisplayOnly).toBe(true)
  expect(w.files.get(BOARD)).toBe(before)
})

// ---------------- a lead tool that throws (T-231) ----------------

test('mcp__symcc__change for a task not on the board answers "error: ..." naming it, and the board is not changed', async ($, on) => {
  const w = world(on)
  const before = JSON.stringify(emptyBoard())
  w.files.set(BOARD, before)
  const r = (await $.tool.call({ tool: 'mcp__symcc__change', task: 'T-99', title: 'x' } as never)) as { result?: string }
  expect(r.result?.startsWith('error: ')).toBe(true)
  expect(r.result).toContain('T-99')
  expect(w.files.get(BOARD)).toBe(before)
})

test('mcp__symcc__approve for a task to do answers "error: T-1 is not ready for review", and T-1 stays to do', async ($, on) => {
  const w = world(on)
  const [b] = addTask({ ...emptyBoard(), mode: 'review' }, { origin: { why: 'a test' }, title: 'Change b', files: ['src/'], merge_into: 'main' }, ISO)
  w.files.set(BOARD, JSON.stringify(b))
  const r = (await $.tool.call({ tool: 'mcp__symcc__approve', task: 'T-1' } as never)) as { result?: string }
  expect(r.result).toBe('error: T-1 is not ready for review (it is to do); only a task in review can be approved')
  expect(w.board().tasks[0]!.status).toBe('todo')
})

test('T-1098: a prompt from a chat channel is the owner\'s words and turns chat mode on; the next composer prompt turns it off', async ($, on) => {
  const w = await damStart($, on, {})
  await say($, 'add a search box', { origin: { kind: 'channel', server: 'telegram' } })
  const lead = (await $.prompt.compose(COMPOSE)).sections.find(x => x.id === 'symcc:lead')
  expect(lead!.text.endsWith(chatPostLine('telegram'))).toBe(true)
  expect(lead!.text).not.toContain('AskUserQuestion')
  void w
  await say($, 'and a filter')
  const after = (await $.prompt.compose(COMPOSE)).sections.find(x => x.id === 'symcc:lead')
  expect(after!.text.includes('reply tool')).toBe(false)
})

test('T-1508: a worker option picked on the task page reaches the lead as a board update, not as a Meanwhile line', async ($, on) => {
  const w = world(on)
  const [b] = addTask(emptyBoard(), { origin: { why: 'a test' }, title: 'Pick the color', files: ['a.ts'], merge_into: 'main' }, ISO)
  const board = patchTask(b, 'T-1', { status: 'waiting', attempts: 1, ask: { by: 'worker', text: 'Red or blue?', asked_at: ISO, options: ['Red', 'Blue'] } }, ISO)
  w.files.set(BOARD, JSON.stringify(board))
  await $.session.start({ cwd: '/repo' } as never)
  const ui = await $.ui.mount({ plugin: 'symcc', component: 'Pane', requestId: 'symcc-panel', surface: 'terminal', props: { title: 'symcc board', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as never)
  await ui.press({ key: 'live-need:T-1' })
  await ui.press({ key: 'choice-2' })
  await w.clock.advance(ROUTINE_LEAD_WINDOW_MS)
  const update = w.prompts.find(p => p.includes('The owner answered T-1')) ?? ''
  expect(update).toContain('The owner answered T-1 ("Blue")')
  expect(update).not.toContain('Meanwhile')
  await ui.unmount()
})

test('T-1822: isOwnAgentType is true for symcc\'s worker, scout, checker and starter types and false for any other', async () => {
  for (const name of [undefined, 'myplug']) {
    const p = name ?? 'symcc'
    for (const t of ['worker', 'worker-web', 'scout', 'checker', 'starter']) expect(isOwnAgentType(`${p}:${t}`, name)).toBe(true)
  }
  expect(isOwnAgentType('symcc:scout', 'myplug')).toBe(false)
  for (const t of ['general-purpose', 'Explore', 42, undefined]) expect(isOwnAgentType(t)).toBe(false)
})
