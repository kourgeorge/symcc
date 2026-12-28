// The Cursor host (src/hosts/vscode/) with a fake Cursor SDK (./fake-sdk.ts): symcc's engine runs a task end to end with
// its worker as an SDK agent, a running worker takes messages, its question tool reaches the board, and the lead chat
// wakes at once for an update. Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import type { AgentRunEnd } from '../../../engine/app/symcc'
import { HAND_BACK_TURNS, MAX_CONTEXT_RECOVERIES, agentToolDefs, allowedFor, contextLimitError, contextLimitErrorText, disallowedFor, roleSkillsText, runEnd, sdkAgents, withCursorPrompt } from '../agents'
import { serviceError } from '../retry'
import { failNext, failedHow, whyFailed } from '../../../engine/core/failure'
import { leadChat, type LeadEvent } from '../lead'
import { actionCommand, openCursorSession } from '../session'
import type { PanelSize, PanelStep, PanelView } from '../protocol'
import { PROTOCOL } from '../contract'
import { LEAD_AGENT, addStep, readSteps, sessionMarkdown, turnSteps } from '../steps'
import { CHECKER_SHOWN_CHARS, TIMELINE_SHOWN, panelView, taskSessions } from '../view'
import { askedWorkers, finishing, workers, type PaneView } from '../../../engine/app/state'
import { debriefing } from '../../../engine/app/debrief'
import { tellLead } from '../../../engine/app/tell'
import { type BoardTask, driveWarning, timelineTime } from '../../../engine/board'
import { modelInfos, type SdkRunResult, type SdkStep, type SdkToolVerdict } from '../sdk'
import { claudeGuard, copilotGuard, cursorGuard, shellFolder } from '../guard'
import { skillOf } from '../skills'
import { parseLog, parseNumstat, parseWorktreeList } from '../worktrees'
import { SLOW_MS, SLOW_TEST_MS, fakeSdk, until, type Turn } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

/** A scratch git repo whose test checks that hello.txt holds the fake worker's greeting. */
async function scratchRepo(): Promise<string> {
  const repo = await mkdtemp('/tmp/symcc-cursor-host-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/check.sh`, 'test "$(cat hello.txt)" = "hello from the fake worker"\n')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  // --no-verify: a machine's own commit hooks (a global hooks folder) can take seconds per commit and aren't under test
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  return repo
}

type BoardFile = { tasks: BoardTask[] }
const board = async (repo: string): Promise<BoardFile> => JSON.parse(await readFile(`${repo}/.symcc/board.json`, 'utf8').catch(() => '{"tasks":[]}')) as BoardFile

/** Which of symcc's agents a fake turn belongs to, by the tools it was given. */
const isLead = (t: Turn) => 'add' in t.agent.tools
const isWorker = (t: Turn) => 'ask_owner' in t.agent.tools

test('one task end to end on Cursor: the worker is an SDK agent in its worktree, it merges, and the lead is told at once', async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isLead(t)) return { status: 'finished', result: 'Noted.' }
    // the follow-up after a hand-back (T-656) only reads
    if (t.mode === 'plan') return { status: 'finished', result: 'none' }
    if (isWorker(t)) {
      await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
      return { status: 'finished', result: 'Wrote hello.txt with a greeting.', usage: { inputTokens: 100, outputTokens: 20 } }
    }
    return { status: 'finished', result: 'Looks fine.' }
  })
  const lead: LeadEvent[] = []
  const home = await mkdtemp('/tmp/symcc-cursor-home-')
  await mkdir(`${home}/.cursor/skills/house-style`, { recursive: true })
  await writeFile(`${home}/.cursor/skills/house-style/SKILL.md`, '---\nname: house-style\ndescription: how we write\n---\n')
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t1', home, onLead: e => void lead.push(e) })
  try {
    await s.command('symcc-init')
    await mkdir(`${repo}/.symcc/roles`, { recursive: true })
    await writeFile(`${repo}/.symcc/roles/general.md`, '---\ndescription: plain work\nskills: house-style\n---\n')
    // T-2051: the lead's rules, only for the lead; owner.md is never read
    await writeFile(`${repo}/.symcc/lead.md`, '## Decide on your own\n- VSC-RULE: give +30 min.\n')
    await writeFile(`${repo}/.symcc/owner.md`, '## Replies\n- VSC-OLD-PROFILE: long answers.\n')
    expect(await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })).toContain('sh check.sh')
    expect(await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })).toContain('added T-1')
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to be done')

    // the worker ran in the task's worktree, with ask_owner as its tool and no subagents, and its prompt names the tool
    const w = sdk.agents.find(a => 'ask_owner' in a.tools)!
    expect(w.options.cwd).toMatch(/\.symcc\/worktrees\/T-1$/)
    expect(w.turns[0]!.text).toContain('# Task T-1: ')
    expect(w.turns[0]!.text).toContain('ask_owner')
    expect(w.options.disallowedTools).toContain('task')
    expect(w.options.disallowedTools).not.toContain('edit')
    expect(w.options.allowedTools).toContain('edit')
    // its role's skill, named in the role file, is found in the user's skills and handed over by its SKILL.md
    expect(w.turns[0]!.text).toContain(`- house-style: ${home}/.cursor/skills/house-style/SKILL.md`)
    expect((await git(repo, 'show', 'main:hello.txt')).stdout).toBe('hello from the fake worker\n')

    // the lead was woken with the news: a turn of its own, from symcc, with the lead guide in front of the first one
    await until(() => lead.some(e => e.type === 'message' && e.from === 'symcc' && e.text.includes('T-1')) && !!sdk.agents.find(a => 'add' in a.tools)?.turns.length, SLOW_MS, 'the lead to be told')
    const leadAgent = sdk.agents.find(a => 'add' in a.tools)!
    expect(leadAgent.turns[0]!.text).toContain('you are the lead')
    expect(leadAgent.turns[0]!.text).toContain('### Your rules (from .symcc/lead.md;')
    expect(leadAgent.turns[0]!.text).toContain('"How to work": habits for talking, planning and writing)\n\n## Decide on your own\n- VSC-RULE: give +30 min.')
    expect(leadAgent.turns[0]!.text).not.toContain('VSC-OLD-PROFILE')
    // the worker (and any other agent) never gets it
    const others = sdk.agents.filter(a => a !== leadAgent)
    expect(others).toContain(w)
    for (const a of others) for (const t of a.turns) {
      expect(t.text).not.toContain('VSC-RULE')
      expect(t.text).not.toContain('### Your rules (from')
    }
    expect(leadAgent.options.cwd).toBe(repo)
    // T-2052: the lead (only) has the rules tool, and it reads the same file
    expect(Object.keys(leadAgent.tools)).toContain('rules')
    for (const a of others) expect(Object.keys(a.tools)).not.toContain('rules')
    expect(await leadAgent.tools.rules!.execute({})).toContain('1. VSC-RULE: give +30 min.')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('T-1521: with the container setting on, a Cursor task runs its worker as a claude -p process in a container (fake podman), not as an SDK agent, and merges', async () => {
  const repo = await scratchRepo()
  const dir = await mkdtemp('/tmp/symcc-cursor-container-')
  const state = `${dir}/state`
  await mkdir(`${state}/containers`, { recursive: true })
  await mkdir(`${dir}/bin`, { recursive: true })
  await writeFile(`${dir}/bin/podman`, `#!/bin/sh\nexec sh '${PLUGIN_ROOT}/src/hosts/node/tests/fake-podman.sh' "$@"\n`)
  await chmod(`${dir}/bin/podman`, 0o755)
  const old = { PATH: process.env.PATH, token: process.env.CLAUDE_CODE_OAUTH_TOKEN }
  process.env.PATH = `${dir}/bin:${old.PATH}`
  process.env.FAKE_PODMAN = state
  process.env.FAKE_EDIT = 'hello.txt'
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'fake-token'
  const sdk = fakeSdk(async t => (isLead(t) ? { status: 'finished', result: 'Noted.' } : { status: 'finished', result: 'none' }))
  const home = await mkdtemp('/tmp/symcc-cursor-home-')
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-c1', home, onLead: () => undefined })
  try {
    await s.command('symcc-init')
    expect(await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }], container: 'fake-image' })).toContain('fake-image')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to be done')
    // no SDK worker: the fake podman ran the worker's command
    expect(sdk.agents.find(a => 'ask_owner' in a.tools)).toBe(undefined)
    expect(await readFile(`${state}/run.args`, 'utf8')).toContain('fake-image')
    expect((await git(repo, 'show', 'main:hello.txt')).stdout).toBe('hello from the fake worker\n')
    // the record of running processes is kept, and left empty when they end
    expect(JSON.parse(await readFile(`${repo}/.symcc/processes.json`, 'utf8').catch(() => '{"processes":[]}')).processes).toEqual([])
  } finally {
    await s.close()
    process.env.PATH = old.PATH
    delete process.env.FAKE_PODMAN
    delete process.env.FAKE_EDIT
    if (old.token === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = old.token
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
    await rm(dir, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("a Cursor worker's ask_owner call reaches the board as a question for the owner", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isWorker(t) && t.mode !== 'plan') {
      const said = await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?', options: ['hello', 'hi'] })
      return { status: 'finished', result: `I asked the owner (${said.slice(0, 40)}).` }
    }
    return { status: 'finished', result: 'none' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t2' })
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await s.tool('board', { task: 'T-1' })).includes('Which greeting should hello.txt hold?'), SLOW_MS, 'the question on the board')
    expect((await board(repo)).tasks[0]?.status).not.toBe('done')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the owner's answer to a worker's question goes on in the same worker, in a turn in which it can write (T-1244): an asked hand-back gets no follow-up (T-2111), and the turn with the answer is a working one", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isLead(t)) return { status: 'finished', result: 'Noted.' }
    if (!isWorker(t)) return { status: 'finished', result: 'Looks fine.' }
    // the follow-up after a hand-back (T-656) only reads
    if (t.mode === 'plan') return { status: 'finished', result: 'none' }
    // its first turn asks the owner; the turn with the owner's answer writes the file
    if (!t.text.includes('The owner answered your question')) {
      await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?' })
      return { status: 'finished', result: 'I asked the owner which greeting to write.' }
    }
    await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
    return { status: 'finished', result: 'Wrote hello.txt with the greeting the owner chose.' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-answer' })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'waiting' && askedWorkers.has('T-1'), SLOW_MS, 'T-1 to wait with the question')
    // T-2111: a hand-back by asking starts no follow-up about organizational memory, so the answer can go back to the same worker at once
    const asked = askedWorkers.get('T-1')!.agentId
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    expect(worker.turns.length).toBe(1)
    expect(debriefing(asked)).toBe(false)
    // the engine may still be testing and merging the hand-back's check ("try again in a moment"): try again until it is over
    let sent = ''
    await until(async () => {
      try {
        sent = await s.tool('change', { task: 'T-1', answer: 'the usual one' })
        return !String(sent).includes('try again in a moment')
      } catch (e) {
        if (!String(e).includes('try again in a moment')) throw e
        return false
      }
    }, SLOW_MS, 'the answer to be taken')
    expect(sent).toContain('the answer went to the same worker')
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to be done')

    // one worker did it all: it asked, got no follow-up (T-2111), and wrote in the turn with the answer
    expect(sdk.agents.filter(a => 'ask_owner' in a.tools).length).toBe(1)
    expect(worker.turns.slice(0, 2).map(t => t.mode)).toEqual(['agent', 'agent'])
    expect(worker.turns[1]!.text).toContain('The owner answered your question: the usual one')
    expect((await git(repo, 'show', 'main:hello.txt')).stdout).toBe('hello from the fake worker\n')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('T-2112: a Cursor worker whose edit outside its files was refused gets Allow in the same worker, in a turn in which it writes the file; no second worker starts', async () => {
  const repo = await scratchRepo()
  const refusals: string[] = []
  const sdk = fakeSdk(async t => {
    if (isLead(t)) return { status: 'finished', result: 'Noted.' }
    if (!isWorker(t)) return { status: 'finished', result: 'Looks fine.' }
    if (t.mode === 'plan') return { status: 'finished', result: 'none' }
    const dir = t.agent.options.cwd!
    const edit = () => t.agent.options.guard!({ toolName: 'edit', toolArgs: { path: `${dir}/notes.txt` } })
    // its first turn's edit of notes.txt (not in its files) is refused; the turn after Allow writes it
    if (!t.text.includes('The files you asked for are allowed now')) {
      const v = await edit()
      refusals.push(v && 'deny' in v ? v.deny : '')
      return { status: 'finished', result: 'I need notes.txt too; the guard refused it.' }
    }
    const v = await edit()
    refusals.push(v && 'deny' in v ? v.deny : '')
    await writeFile(`${dir}/hello.txt`, 'hello from the fake worker\n')
    await writeFile(`${dir}/notes.txt`, 'notes\n')
    return { status: 'finished', result: 'Wrote hello.txt and notes.txt.' }
  })
  sdk.guard = cursorGuard
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-allow-files' })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'waiting' && askedWorkers.has('T-1'), SLOW_MS, 'T-1 to wait with the file request')
    expect(refusals[0]).toContain("notes.txt is outside this task's files")
    expect((await board(repo)).tasks[0]?.ask?.files).toEqual(['notes.txt'])
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    expect(worker.turns.length).toBe(1)
    let sent = ''
    await until(async () => {
      try {
        sent = await s.tool('change', { task: 'T-1', answer: 'Allow' })
        return !String(sent).includes('try again in a moment')
      } catch (e) {
        if (!String(e).includes('try again in a moment')) throw e
        return false
      }
    }, SLOW_MS, 'the Allow to be taken')
    expect(sent).toContain('the same worker carries on')
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to be done')

    // one worker, one try: its second turn is a working one, its edit passes, and the file is merged
    expect(sdk.agents.filter(a => 'ask_owner' in a.tools).length).toBe(1)
    expect(worker.turns.slice(0, 2).map(t => t.mode)).toEqual(['agent', 'agent'])
    expect(worker.turns[1]!.text).toContain('The files you asked for are allowed now: notes.txt')
    expect(refusals[1]).toBe('')
    const t = (await board(repo)).tasks[0]!
    expect(t.attempts).toBe(1)
    expect((await git(repo, 'show', 'main:notes.txt')).stdout).toBe('notes\n')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('a finished SDK agent gets a follow-up that only reads, but one the engine holds as a running worker again gets a working turn, which says so and ends with the check of its files', async () => {
  const sdk = fakeSdk(async t => ({ status: 'finished', result: `${t.mode}: ${t.text.slice(0, 40)}` }))
  const ends: [string, AgentRunEnd][] = []
  const checked: string[] = []
  const agents = sdkAgents({ sdk, model: 'm', onEnd: (id, e) => void ends.push([id, e]), onTool: async () => '', handBack: async id => void checked.push(id) })
  const a = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp' })
  const id = a.agentId!
  try {
    await until(() => ends.length === 1)
    expect(checked).toEqual([id])
    // it handed back, so the engine holds it no more: the follow-up about organizational memory is a plan turn, and no check of its files follows
    await agents.followUp!(id, 'Anything for org-mem?')
    await until(() => ends.length === 2)
    expect(sdk.agents[0]!.turns[1]!.mode).toBe('plan')
    expect(ends[1]![1].answer).toBe('plan: Anything for org-mem?')
    expect(checked).toEqual([id])
    // the owner answered its question: the engine holds it as its task's worker again, then sends the answer. The turn
    // says agent: sent with no mode it would be a plan turn, like the one before it
    workers.set(id, { task: 'T-1', worktree: '/tmp', branch: 'symcc/a-board/T-1', since: Date.now() })
    await agents.followUp!(id, 'The owner answered your question: hi.')
    await until(() => ends.length === 3)
    expect([sdk.agents[0]!.turns[2]!.sentMode, sdk.agents[0]!.turns[2]!.mode]).toEqual(['agent', 'agent'])
    expect(ends[2]![1].answer).toBe('agent: The owner answered your question: hi.')
    expect(checked).toEqual([id, id])
  } finally {
    workers.delete(id)
    await agents.stopAll()
  }
})

test('a running SDK worker takes a message mid-turn (steer), a stop ends it as aborted, and a finished one gets a read-only follow-up', async () => {
  const sdk = fakeSdk(async t => {
    if (t.mode === 'plan') return { status: 'finished', result: `follow-up: ${t.text}` }
    const m = await Promise.race([t.nextSteer(), t.onCancel.then(() => '')])
    return { status: 'finished', result: `got: ${m}` }
  })
  const ends: [string, AgentRunEnd][] = []
  const agents = sdkAgents({ sdk, model: 'cursor-default', onEnd: (id, e) => void ends.push([id, e]), onTool: async () => '' })

  const a = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp', model: 'sonnet' })
  await until(() => sdk.agents[0]?.turns.length === 1)
  await agents.send(a.agentId!, 'Wrap up now')
  await until(() => ends.length === 1)
  expect(ends[0]).toEqual([a.agentId!, { answer: 'got: Wrap up now', end: { reason: 'answer' }, isAborted: false, tokens: undefined }])
  expect((await agents.list())[0]!.status).toBe('completed')
  // a role's Claude Code model word means symcc's default model here
  expect(sdk.agents[0]!.options.model).toBe('cursor-default')

  await agents.followUp!(a.agentId!, 'Anything for org-mem?')
  await until(() => ends.length === 2)
  expect(sdk.agents[0]!.turns[1]!.mode).toBe('plan')
  expect(ends[1]![1].answer).toBe('follow-up: Anything for org-mem?')

  const b = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w2', description: 'T-2', cwd: '/tmp', model: 'gpt-5' })
  expect(sdk.agents[1]!.options.model).toBe('gpt-5')
  await until(() => sdk.agents[1]?.turns.length === 1)
  expect(agents.running()).toBe(1)
  await agents.stop(b.agentId!, 'Stop now')
  await until(() => ends.length === 3)
  expect(ends[2]![1].isAborted).toBe(true)
  expect((await agents.list())[1]!.status).toBe('killed')
  await agents.stopAll()
  expect(sdk.agents.every(x => x.closed)).toBe(true)
})

test("an SDK agent's symcc tools: a worker's ask_owner, a scout's board tools, each answered for the calling agent", async () => {
  const sdk = fakeSdk(async t => ({ status: 'finished', result: await t.agent.tools.ask_owner!.execute({ question: 'Which color?' }) }))
  const ends: AgentRunEnd[] = []
  const agents = sdkAgents({ sdk, model: 'm', onEnd: (_id, e) => void ends.push(e), onTool: async (id, tool, input) => `${id} ${tool} ${String(input.question)}` })
  const a = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp' })
  await until(() => ends.length === 1)
  expect(ends[0]!.answer).toBe(`${a.agentId} ask_owner Which color?`)
  await agents.stopAll()

  expect(agentToolDefs('worker').map(d => d.name)).toEqual(['ask_owner'])
  expect(agentToolDefs('scout').map(d => d.name)).toEqual(['board', 'scouts', 'stats'])
  expect(agentToolDefs('checker').map(d => d.name)).toEqual(['board', 'stats'])
  expect(disallowedFor({ kind: 'worker', tools: ['web'] })).toEqual(['task', 'generateImage'])
  expect(disallowedFor({ kind: 'scout' })).toEqual(['task', 'generateImage', 'webSearch', 'webFetch', 'edit', 'delete', 'applyAgentDiff'])
  expect(sdk.agents[0]!.options.allowedTools).toEqual(allowedFor({ kind: 'worker' }))
  expect(withCursorPrompt({ kind: 'worker', prompt: '# Task T-1: x' })).toContain('ask_owner')
  expect(withCursorPrompt({ kind: 'worker', prompt: '# Task T-1: x' }).endsWith('\n\n# Task T-1: x')).toBe(true)
  expect(runEnd({ status: 'error', error: 'boom' }, false)).toEqual({ answer: 'the Cursor agent run ended with status error: boom', end: { reason: 'error', error: 'boom' }, isAborted: false, tokens: undefined })
  // the SDK's inputTokens hold the cache reads and writes too: symcc's input is what is left
  expect(runEnd({ status: 'finished', result: 'ok', usage: { inputTokens: 7505, outputTokens: 40, cacheReadTokens: 2880, cacheWriteTokens: 100 } }, false).tokens).toEqual({ input: 4525, output: 40, cache_read: 2880, cache_write: 100 })
})

test("a message that reaches a worker after its turn ended isn't taken as sent: send fails, so the engine restarts the task instead", async () => {
  const sdk = fakeSdk(async t => (await t.onCancel, { status: 'cancelled' }))
  const create = sdk.create
  sdk.create = async options => {
    const a = await create(options)
    return { ...a, send: async (text, so) => ({ ...(await a.send(text, so)), steer: async () => 'revert_to_followup' }) }
  }
  const agents = sdkAgents({ sdk, model: 'm', onEnd: () => undefined, onTool: async () => '' })
  const w = await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp' })
  await until(() => sdk.agents[0]?.turns.length === 1)
  expect(await agents.send(w.agentId!, 'Wrap up now').then(() => 'sent', (e: Error) => e.message)).toBe(`${w.agentId}'s turn ended before the message reached it`)
  await agents.stopAll()
})

test("an SDK agent's built-in tools are an allow list, and a worker is pointed at its role's skills", async () => {
  // no delete tool: the SDK doesn't ask symcc's guard before a delete, so a worker deletes with rm in its checked shell
  expect(allowedFor({ kind: 'worker' })).toEqual(['read', 'grep', 'glob', 'ls', 'semSearch', 'readLints', 'shell', 'await', 'readTodos', 'updateTodos', 'mcp', 'edit'])
  expect(allowedFor({ kind: 'worker', tools: ['web'] }).slice(-2)).toEqual(['webSearch', 'webFetch'])
  expect(allowedFor({ kind: 'scout' })).not.toContain('edit')
  for (const chatOnly of ['task', 'askQuestion', 'generateImage']) expect(allowedFor({ kind: 'worker', tools: ['web'] })).not.toContain(chatOnly)

  const skill = (name: string, path: string) => ({ name, description: '', path, scope: 'user' as const })
  expect(roleSkillsText(['tdd', 'design', 'nope'], [skill('tdd', '/h/.cursor/skills/tdd/SKILL.md'), skill('Design pages', '/h/.agents/skills/design/SKILL.md')])).toBe(
    "Your role's skills: read each one's SKILL.md before you start, and follow it.\n- tdd: /h/.cursor/skills/tdd/SKILL.md\n- Design pages: /h/.agents/skills/design/SKILL.md\nYour role's skills not found on this machine: nope.",
  )
  expect(roleSkillsText([], [skill('tdd', '/x/SKILL.md')])).toBe('')

  const home = await mkdtemp('/tmp/symcc-skills-home-')
  const project = await mkdtemp('/tmp/symcc-skills-project-')
  try {
    await mkdir(`${home}/.cursor/skills/tdd`, { recursive: true })
    await writeFile(`${home}/.cursor/skills/tdd/SKILL.md`, '---\nname: tdd\ndescription: test first\n---\nWrite the test first.\n')
    await mkdir(`${project}/.claude/skills/api`, { recursive: true })
    await writeFile(`${project}/.claude/skills/api/SKILL.md`, '---\ndescription: the API rules\n---\n')
    const sdk = fakeSdk(async () => ({ status: 'finished', result: 'done' }))
    const agents = sdkAgents({ sdk, model: 'm', home, onEnd: () => undefined, onTool: async () => '' })
    await agents.spawn({ kind: 'worker', prompt: '# Task T-1: x', name: 'w', description: 'T-1', cwd: project, skills: ['tdd', 'api', 'missing'] })
    await agents.spawn({ kind: 'worker', prompt: '# Task T-2: y', name: 'w2', description: 'T-2', cwd: project })
    await until(() => sdk.agents.length === 2 && sdk.agents.every(a => a.turns.length === 1))
    const first = sdk.agents[0]!.turns[0]!.text
    expect(first).toContain(`- tdd: ${home}/.cursor/skills/tdd/SKILL.md`)
    expect(first).toContain(`- api: ${project}/.claude/skills/api/SKILL.md`)
    expect(first.endsWith("Your role's skills not found on this machine: missing.")).toBe(true)
    expect(sdk.agents[1]!.turns[0]!.text.endsWith('# Task T-2: y')).toBe(true)
    await agents.stopAll()
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(project, { recursive: true, force: true })
  }
})

test('the lead chat: an idle lead starts at once, messages for a busy lead go together as its next turn, an urgent one goes into the running turn', async () => {
  const gates: (() => void)[] = []
  const sdk = fakeSdk(t => new Promise(r => void gates.push(() => r({ status: 'finished', result: `answered ${t.agent.turns.length}` }))))
  const ev: LeadEvent[] = []
  const lead = leadChat({ sdk, cwd: '/tmp', model: 'm', tools: () => ({}), guide: async () => 'GUIDE', onEvent: e => void ev.push(e) })
  expect(await lead.send('first', 'owner')).toBe('started')
  await until(() => sdk.agents[0]?.turns.length === 1)
  expect(sdk.agents[0]!.turns[0]!.text).toBe('GUIDE\n\n---\n\nfirst')
  expect(lead.busy()).toBe(true)

  expect(await lead.send('update A', 'symcc')).toBe('queued')
  await lead.send('update B', 'symcc')
  expect(await lead.send('T-3 needs you now', 'symcc', { urgent: true })).toBe('steered')
  expect(sdk.agents[0]!.turns[0]!.steered).toEqual(['T-3 needs you now'])
  expect(sdk.agents[0]!.turns.length).toBe(1)

  gates.shift()!()
  await until(() => sdk.agents[0]!.turns.length === 2)
  expect(sdk.agents[0]!.turns[1]!.text).toBe('update A\n\nupdate B')
  gates.shift()!()
  await lead.idle()
  expect(ev.flatMap(e => (e.type === 'answer' ? [e.text] : []))).toEqual(['answered 1', 'answered 2'])
  expect(ev.flatMap(e => (e.type === 'message' ? [e.from] : []))).toEqual(['owner', 'symcc', 'symcc'])
  await lead.close()
  expect(sdk.agents[0]!.closed).toBe(true)
})

test("the lead chat on Cursor: it loads the project's and plugins' settings, a typed command answers the owner itself, a skill and the chosen model, mode and pictures go to the lead", async () => {
  const repo = await scratchRepo()
  const home = await mkdtemp('/tmp/symcc-cursor-home-')
  await mkdir(`${repo}/.cursor/skills/tidy`, { recursive: true })
  await writeFile(`${repo}/.cursor/skills/tidy/SKILL.md`, '---\nname: tidy\ndescription: >-\n  Tidy the code\n  before a review.\n---\nTidy it.\n')
  await mkdir(`${home}/.agents/skills/grill-me`, { recursive: true })
  await writeFile(`${home}/.agents/skills/grill-me/SKILL.md`, '---\nname: grill-me\ndescription: "A relentless interview."\nargument-hint: "the plan"\ndisable-model-invocation: true\n---\n')
  const sdk = fakeSdk(async t => {
    if (isWorker(t)) return await t.onCancel.then(() => ({ status: 'cancelled' }))
    return { status: 'finished', result: 'ok' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t9', home })
  const leadTurns = () => sdk.agents.flatMap(a => a.turns).filter(isLead)
  try {
    await s.command('symcc-init')
    const tasks = await s.message('/symcc tasks')
    expect(!!tasks.said).toBe(true)
    expect(leadTurns().some(t => t.text.includes('symcc tasks'))).toBe(false)

    const slash = await s.slash()
    expect(slash.find(c => c.name === 'symcc')?.kind).toBe('symcc')
    expect(slash.filter(c => c.name === 'symcc-answer').length).toBe(1)
    // T-1967: the typed /symcc-answer (now from COMMANDS(), not a Cursor-only addition) answers the owner itself
    const noId = await s.message('/symcc-answer')
    expect(noId.said).toContain('/symcc-answer T-5')
    expect(leadTurns().some(t => t.text.includes('symcc-answer'))).toBe(false)
    expect(slash.find(c => c.name === 'tidy')).toEqual({ name: 'tidy', description: 'Tidy the code before a review.', kind: 'skill', scope: 'project' })
    expect(slash.find(c => c.name === 'grill-me')).toEqual({ name: 'grill-me', description: 'A relentless interview.', kind: 'skill', scope: 'user', hint: 'the plan' })

    await s.lead.idle()
    s.lead.configure({ model: { id: 'gpt-x', params: [{ id: 'reasoning', value: 'high' }] }, mode: 'plan' })
    expect(await s.message('/tidy src only', [{ data: 'AAAA', mimeType: 'image/png' }])).toEqual({ sent: 'started' })
    await until(() => leadTurns().some(t => t.text.includes('"tidy"')), SLOW_MS, "the skill's turn")
    const turn = leadTurns().find(t => t.text.includes('"tidy"'))!
    expect(turn.text).toContain(`Use the skill "tidy": read ${repo}/.cursor/skills/tidy/SKILL.md and follow it.`)
    expect(turn.text.endsWith('\n\nsrc only')).toBe(true)
    expect([turn.model, turn.mode, turn.images]).toEqual([{ id: 'gpt-x', params: [{ id: 'reasoning', value: 'high' }] }, 'plan', [{ data: 'AAAA', mimeType: 'image/png' }]])
    // a message that only starts with a slash is the owner's words
    await s.lead.idle()
    await s.message('/tmp/x is full')
    await until(() => leadTurns().some(t => t.text.endsWith('/tmp/x is full')), SLOW_MS, 'the plain message')

    // the owner chose plan, so the plain message's turn was a plan turn too; once the owner chooses agent again the
    // next turn says so, since the SDK keeps a turn's mode for the next ones
    expect(leadTurns().find(t => t.text.endsWith('/tmp/x is full'))!.mode).toBe('plan')
    await s.lead.idle()
    s.lead.configure({ model: undefined, mode: 'agent' })
    await s.message('now change it')
    await until(() => leadTurns().some(t => t.text.endsWith('now change it')), SLOW_MS, 'the turn after the owner chose agent again')
    expect(leadTurns().find(t => t.text.endsWith('now change it'))!.mode).toBe('agent')

    // the lead loads the project's and plugins' settings; a worker loads none, as before
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools), SLOW_MS, 'the worker')
    expect(sdk.agents.filter(a => 'add' in a.tools).map(a => a.options.settings)).toEqual([['project', 'plugins']])
    expect(sdk.agents.filter(a => 'ask_owner' in a.tools).map(a => a.options.settings)).toEqual([undefined])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('T-1967: on Cursor the typed /symcc-answer (from COMMANDS()) answers a waiting task and a question for you', async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'none' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t1967' })
  try {
    await s.command('symcc-init')
    await s.message('/symcc-settings mode paused')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await s.tool('ask', { task: 'T-1', question: 'Which greeting?' })
    expect((await board(repo)).tasks[0]?.status).toBe('waiting')
    expect((await s.message('/symcc-answer T-1 hi')).said).toBeTruthy()
    expect((await board(repo)).tasks[0]?.status).not.toBe('waiting')
    await s.tool('question', { action: 'add', text: 'Add a scout?', options: ['yes', 'no'] })
    expect((await s.message('/symcc-answer Q-1 yes')).said).toContain('Q-1 answered: yes')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("T-2122: a board answer the engine doesn't save (the task still waits on its question) rejects with the engine's words, so the task page shows it as an error; a saved one resolves", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'none' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t2122' })
  try {
    await s.command('symcc-init')
    await s.message('/symcc-settings mode paused')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await s.tool('ask', { task: 'T-1', question: 'Which greeting?' })
    // the task page posts { type: 'answer', need: 'T-1', text } and board.ts hands it to s.answer
    finishing.add('T-1')
    const refused = await s.answer('T-1', 'hi').then(
      () => '',
      (e: Error) => e.message,
    )
    expect(refused).toContain('T-1 is being tested and merged; try again in a moment')
    expect((await board(repo)).tasks[0]?.status).toBe('waiting')
    finishing.delete('T-1')
    expect(await s.answer('T-1', 'hi')).toBeTruthy()
    expect((await board(repo)).tasks[0]?.status).not.toBe('waiting')
    // a typed /symcc-answer in the chat keeps answering in words, not as a failure
    await s.tool('ask', { task: 'T-1', question: 'Which greeting now?' })
    finishing.add('T-1')
    expect((await s.message('/symcc-answer T-1 hey')).said).toContain('try again in a moment')
  } finally {
    finishing.delete('T-1')
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('the lead chat: Stop ends the running turn, summarize waits for an idle lead', async () => {
  const sdk = fakeSdk(async t => (t.text.includes('long') ? await t.onCancel.then(() => ({ status: 'cancelled' })) : { status: 'finished', result: 'ok' }))
  const ev: LeadEvent[] = []
  const lead = leadChat({ sdk, cwd: '/tmp', model: 'm', tools: () => ({}), guide: async () => undefined, onEvent: e => void ev.push(e) })
  expect(await lead.summarize()).toBe('there is nothing to summarize yet')
  await lead.send('a long job', 'owner')
  await until(() => sdk.agents[0]?.turns.length === 1)
  expect(await lead.summarize()).toContain('the lead is working')
  await lead.stop()
  await lead.idle()
  expect(ev.some(e => e.type === 'stopped')).toBe(true)
  expect(await lead.summarize()).toBe(undefined)
  expect(sdk.agents[0]!.summarized).toBe(1)
  expect(ev.filter(e => e.type === 'summarized')).toEqual([{ type: 'summarized', text: 'Summarized the chat.' }])
  expect(ev.filter(e => e.type === 'busy').map(e => (e as { busy: boolean }).busy)).toEqual([true, false, true, false])
  await lead.close()
})

test("a run the agent service cut off (an HTTP 504) is sent on from where it stopped, a few times; any other error ends the worker's try as before, and a stop while symcc waits ends it", async () => {
  const cut: SdkRunResult = { status: 'error', error: { message: '[unavailable] HTTP 504' } }
  const sdk = fakeSdk(async t => {
    const asked = t.agent.turns[0]!.text
    if (asked.includes('a bad key')) return { status: 'error', error: { message: '[unauthenticated] bad api key' } }
    if (asked.includes('always cut off') || asked.includes('wait for it')) return cut
    return t.agent.turns.length === 1 ? cut : { status: 'finished', result: 'Wrote hello.txt.', usage: { inputTokens: 10, outputTokens: 2 } }
  })
  const ends: AgentRunEnd[] = []
  const steps: SdkStep[] = []
  const o = { sdk, model: 'm', onEnd: (_id: string, e: AgentRunEnd) => void ends.push(e), onTool: async () => '', onStep: (_id: string, s: SdkStep) => void steps.push(s) }
  const agents = sdkAgents({ ...o, retryDelaysMs: [1, 1] })

  await agents.spawn({ kind: 'worker', prompt: 'say hello', name: 'w', description: 'T-1', cwd: '/tmp' })
  await until(() => ends.length === 1)
  expect(ends[0]).toEqual({ answer: 'Wrote hello.txt.', end: { reason: 'answer' }, isAborted: false, tokens: { input: 10, output: 2 } })
  const [first, again] = sdk.agents[0]!.turns
  expect([first!.force, again!.force]).toEqual([undefined, true])
  expect(again!.text).toContain('cut off by an error on the agent service ([unavailable] HTTP 504)')
  expect(steps.some(s => s.kind === 'status' && s.text.startsWith('retrying: [unavailable] HTTP 504'))).toBe(true)

  await agents.spawn({ kind: 'worker', prompt: 'always cut off', name: 'w2', description: 'T-2', cwd: '/tmp' })
  await until(() => ends.length === 2)
  expect(sdk.agents[1]!.turns.length).toBe(3)
  expect(ends[1]!.end).toEqual({ reason: 'error', error: '[unavailable] HTTP 504' })

  await agents.spawn({ kind: 'worker', prompt: 'a bad key', name: 'w3', description: 'T-3', cwd: '/tmp' })
  await until(() => ends.length === 3)
  expect(sdk.agents[2]!.turns.length).toBe(1)
  expect(ends[2]!.answer).toContain('unauthenticated')
  await agents.stopAll()

  const slow = sdkAgents({ ...o, retryDelaysMs: [60_000] })
  const w = await slow.spawn({ kind: 'worker', prompt: 'wait for it', name: 'w4', description: 'T-4', cwd: '/tmp' })
  await until(() => steps.filter(s => s.kind === 'status' && s.text.includes('60s')).length === 1)
  await slow.stop(w.agentId!, 'Stop now')
  await until(() => ends.length === 4, 2000, 'the stop to end the wait')
  expect(ends[3]!.isAborted).toBe(true)
  expect(sdk.agents[3]!.turns.length).toBe(1)
  await slow.stopAll()
})

test("the lead's turn the agent service cut off is sent on, and the chat hears of it; a stop while symcc waits ends the turn", async () => {
  const sdk = fakeSdk(async t => (t.agent.turns[0]!.text === 'stop me' || t.agent.turns.length === 1 ? { status: 'error', error: '[unavailable] HTTP 503' } : { status: 'finished', result: 'Added T-1.' }))
  const ev: LeadEvent[] = []
  const lead = leadChat({ sdk, cwd: '/tmp', model: 'm', tools: () => ({}), guide: async () => undefined, onEvent: e => void ev.push(e), retryDelaysMs: [1] })
  await lead.send('add a task', 'owner')
  await lead.idle()
  expect(ev.filter(e => e.type === 'retry' || e.type === 'answer').map(e => e.type)).toEqual(['retry', 'answer'])
  const [first, again] = sdk.agents[0]!.turns
  expect([first!.force, again!.force]).toEqual([undefined, true])
  expect(again!.text).toContain('answer the owner')
  await lead.close()

  const ev2: LeadEvent[] = []
  const slow = leadChat({ sdk, cwd: '/tmp', model: 'm', tools: () => ({}), guide: async () => undefined, onEvent: e => void ev2.push(e), retryDelaysMs: [60_000] })
  await slow.send('stop me', 'owner')
  await until(() => ev2.some(e => e.type === 'retry'))
  await slow.stop()
  await slow.idle()
  expect(ev2.some(e => e.type === 'stopped')).toBe(true)
  await slow.close()
})

test("T-4: the lead starts each turn itself, before it is busy: once a turn though the engine starts each try (a turn sent on keeps its first try's steps), a summarize too, and a step that comes after its turn ended isn't passed on", async () => {
  let late: ((s: SdkStep) => void) | undefined
  const sdk = fakeSdk(async t => {
    // as the Cursor SDK does, each run starts with its RUNNING status
    t.step({ kind: 'status', text: 'running' })
    if (t.agent.turns.length === 1) {
      t.step({ kind: 'tool', tool: 'shell', callId: 'c1', status: 'completed', text: 'npm test' })
      return { status: 'error', error: '[unavailable] HTTP 503' }
    }
    t.step({ kind: 'text', text: `Answer ${t.agent.turns.length}.` })
    late = t.step
    return { status: 'finished', result: `Answer ${t.agent.turns.length}.` }
  })
  const seen: string[] = []
  let all: PanelStep[] = []
  const lead = leadChat({
    sdk,
    cwd: '/tmp',
    model: 'm',
    tools: () => ({}),
    guide: async () => undefined,
    retryDelaysMs: [1],
    onEvent: e => void (e.type === 'busy' && seen.push(`busy ${e.busy}`)),
    onStep: s => void (seen.push(`${s.kind}:${s.text}`), (all = addStep(all, { ...s, atMs: 7 }))),
  })
  const turn = () => turnSteps(all, 7).map(s => `${s.kind}:${s.text}`)

  await lead.send('add a task', 'owner')
  await lead.idle()
  expect(seen).toEqual(['status:running', 'busy true', 'tool:npm test', 'text:Answer 2.', 'busy false'])
  expect(turn()).toEqual(['tool:npm test', 'text:Answer 2.'])
  late!({ kind: 'text', text: ' A straggler.' })
  expect(seen.length).toBe(5)

  await lead.send('and the docs', 'owner')
  await lead.idle()
  expect(turn()).toEqual(['text:Answer 3.'])
  expect(await lead.summarize()).toBe(undefined)
  expect(seen.slice(5)).toEqual(['status:running', 'busy true', 'text:Answer 3.', 'busy false', 'status:running', 'busy true', 'busy false'])
  expect(turn()).toEqual([])
  await lead.close()
})

test("T-4: the lead's words reach the board before its answer, though words go out joined a few times a second: an answer with no text of its own has all the lead said", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    t.step({ kind: 'text', text: 'All ' })
    t.step({ kind: 'text', text: 'done.' })
    return { status: 'finished', result: '' }
  })
  const order: string[] = []
  const s = await openCursorSession({
    root: repo,
    sdk,
    pluginRoot: PLUGIN_ROOT,
    sessionId: 'cursor-t4',
    onStep: (agent, step) => void (agent === 'lead' && order.push(`${step.kind}:${step.text}`)),
    onLead: e => void order.push(e.type === 'busy' ? `busy ${e.busy}` : e.type),
  })
  try {
    await s.message('hi')
    await s.lead.idle()
    expect(order).toEqual(['status:running', 'busy true', 'message', 'text:All done.', 'answer', 'busy false'])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("before a Cursor worker hands back, files it changed outside its task are its to undo: it gets a turn or two, and its report stays the answer", async () => {
  const sdk = fakeSdk(async t => ({ status: 'finished', result: t.text.startsWith('Before you hand back') ? 'Undid them.' : 'Wrote hello.txt.' }))
  const ends: AgentRunEnd[] = []
  const notes = ['Before you hand back: undo x.sh', undefined]
  const agents = sdkAgents({ sdk, model: 'm', onEnd: (_id, e) => void ends.push(e), onTool: async () => '', handBack: async () => notes.shift() })
  await agents.spawn({ kind: 'worker', prompt: 'say hello', name: 'w', description: 'T-1', cwd: '/tmp' })
  await until(() => ends.length === 1)
  expect(sdk.agents[0]!.turns.map(t => t.text.endsWith('say hello') || t.text)).toEqual([true, 'Before you hand back: undo x.sh'])
  expect(ends[0]!.answer).toBe('Wrote hello.txt.')

  const stubborn = sdkAgents({ sdk, model: 'm', onEnd: (_id, e) => void ends.push(e), onTool: async () => '', handBack: async () => 'Before you hand back: undo x.sh' })
  await stubborn.spawn({ kind: 'worker', prompt: 'say hello', name: 'w', description: 'T-2', cwd: '/tmp' })
  await stubborn.spawn({ kind: 'scout', prompt: 'look around', name: 's', description: 'scout', cwd: '/tmp' })
  await until(() => ends.length === 3)
  expect(sdk.agents[1]!.turns.length).toBe(1 + HAND_BACK_TURNS)
  expect(sdk.agents[2]!.turns.length).toBe(1)
  await agents.stopAll()
  await stubborn.stopAll()
})

test("with the tool list off (serve's --tool-list off) an SDK agent gets no allow list, only the deny list, as symcc 0.6.7 did", async () => {
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'done' }))
  const agents = sdkAgents({ sdk, model: 'm', onEnd: () => undefined, onTool: async () => '', toolList: false })
  await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp', tools: ['web'] })
  await agents.spawn({ kind: 'scout', prompt: 'look', name: 's', description: 'scout', cwd: '/tmp' })
  await until(() => sdk.agents.length === 2 && sdk.agents.every(a => a.turns.length === 1))
  expect(sdk.agents.map(a => a.options.allowedTools)).toEqual([undefined, undefined])
  expect(sdk.agents.map(a => a.options.disallowedTools)).toEqual([disallowedFor({ kind: 'worker', tools: ['web'] }), disallowedFor({ kind: 'scout' })])
  await agents.stopAll()
})

test("with the three switches off, a Cursor worker gets no allow list and no check before its calls, and hands back with no turn to undo its file outside the task, so the merge refuses its try; the lead gets no check either", async () => {
  const repo = await scratchRepo()
  await mkdir(`${repo}/.scratch`, { recursive: true })
  await writeFile(`${repo}/.scratch/notes.md`, 'kept in git\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'scratch notes')
  const sdk = fakeSdk(async t => {
    if (!isWorker(t) || t.mode === 'plan') return { status: 'finished', result: 'none' }
    const dir = t.agent.options.cwd!
    await writeFile(`${dir}/hello.txt`, 'hello from the fake worker\n')
    await writeFile(`${dir}/.scratch/try.sh`, 'cat hello.txt\n')
    return { status: 'finished', result: 'Wrote hello.txt.' }
  })
  sdk.guard = cursorGuard
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-switches-off', toolList: false, checkCalls: false, undoCheck: false })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }], auto_retries: 0 })
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'failed', SLOW_MS, 'T-1 to fail')
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    expect([worker.options.allowedTools, worker.options.guard]).toEqual([undefined, undefined])
    expect(worker.turns.filter(t => t.mode !== 'plan').length).toBe(1)
    expect((await git(repo, 'ls-tree', '--name-only', 'main')).stdout).not.toContain('hello.txt')
    expect(await s.tool('board', { task: 'T-1' })).toContain('.scratch/try.sh')

    await s.message('hello')
    await until(() => sdk.agents.some(a => 'add' in a.tools), SLOW_MS, 'the lead')
    expect(sdk.agents.find(a => 'add' in a.tools)!.options.guard).toBe(undefined)
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("a worker's throwaway script in .scratch/, where the project keeps files in git, is undone before it hands back, and its task merges", async () => {
  const repo = await scratchRepo()
  await mkdir(`${repo}/.scratch`, { recursive: true })
  await writeFile(`${repo}/.scratch/notes.md`, 'kept in git\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'scratch notes')
  const sdk = fakeSdk(async t => {
    if (!isWorker(t) || t.mode === 'plan') return { status: 'finished', result: 'none' }
    const dir = t.agent.options.cwd!
    if (t.text.startsWith('Before you hand back')) {
      await rm(`${dir}/.scratch/try.sh`, { force: true })
      return { status: 'finished', result: 'Removed .scratch/try.sh.' }
    }
    await writeFile(`${dir}/hello.txt`, 'hello from the fake worker\n')
    await writeFile(`${dir}/.scratch/try.sh`, 'cat hello.txt\n')
    return { status: 'finished', result: 'Wrote hello.txt.' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-scope' })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to be done')
    const turns = sdk.agents.flatMap(a => a.turns).filter(t => isWorker(t) && t.mode !== 'plan')
    expect(turns.length).toBe(2)
    expect(turns[1]!.text).toContain('.scratch/try.sh')
    expect(turns[1]!.text).toContain('This task may change only hello.txt.')
    expect((await git(repo, 'show', 'main:hello.txt')).stdout).toBe('hello from the fake worker\n')
    expect((await git(repo, 'ls-tree', '--name-only', 'main', '.scratch/')).stdout.trim()).toBe('.scratch/notes.md')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the Worktrees page: a worker's folder against the branch it merges into, the project and another checkout; only a finished task's folder can be removed", async () => {
  const repo = await scratchRepo()
  const other = `${repo}-mine`
  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-trees' })
  try {
    await s.command('symcc-init')
    await s.mode('paused')
    expect(await s.tool('add', { title: 'Waits', details: 'Stays to do', why: 'a test', origin_by: 'owner', request: 'Waits' })).toContain('added T-1')
    const leftover = `${repo}/.symcc/worktrees/T-7`
    await git(repo, 'worktree', 'add', '-q', '-b', 'symcc/T-7', leftover, 'main')
    await writeFile(`${leftover}/a.txt`, 'one\n')
    await git(leftover, 'add', 'a.txt')
    await git(leftover, 'commit', '--no-verify', '-qm', 'Add a.txt')
    await writeFile(`${leftover}/check.sh`, 'echo changed\n')
    await writeFile(`${leftover}/new.txt`, 'new\n')
    await writeFile(`${repo}/b.txt`, 'main moved on\n')
    await git(repo, 'add', 'b.txt')
    await git(repo, 'commit', '--no-verify', '-qm', 'Add b.txt')
    await git(repo, 'worktree', 'add', '-q', '-b', 'mine', other, 'main')
    await git(repo, 'worktree', 'add', '-q', '-b', 'symcc/T-1', `${repo}/.symcc/worktrees/T-1`, 'main')

    const list = await s.worktrees.list()
    expect(list.map(w => [w.kind, w.task ?? w.branch])).toEqual([
      ['task', 'T-1'],
      ['task', 'T-7'],
      ['main', 'main'],
      ['other', 'mine'],
    ])
    const t7 = list.find(w => w.task === 'T-7')!
    expect([t7.where, t7.branch, t7.base, t7.ahead, t7.behind, t7.dirty, t7.untracked]).toEqual(['.symcc/worktrees/T-7', 'symcc/T-7', 'main', 1, 1, 2, 1])
    expect(t7.files.map(f => f.file).sort()).toEqual(['a.txt', 'check.sh'])
    expect(t7.commits.map(c => c.subject)).toEqual(['Add a.txt'])
    expect(list.find(w => w.kind === 'other')!.base).toBe('main')

    const diff = await s.worktrees.diff(t7.path)
    expect(diff).toContain('+one')
    expect(diff).toContain('#   new.txt')
    expect((await s.worktrees.base(t7.path, 'check.sh')).text).toBe('test "$(cat hello.txt)" = "hello from the fake worker"\n')
    expect((await s.worktrees.base(t7.path, 'a.txt')).text).toBe('')
    expect(await s.worktrees.diff('/tmp').then(() => '', (e: Error) => e.message)).toContain("not one of this project's worktrees")

    expect(await s.worktrees.remove(list.find(w => w.kind === 'other')!.path)).toContain("isn't a worker's folder")
    expect(await s.worktrees.remove(list[0]!.path)).toBe('T-1 is still todo, so its folder stays.')
    expect(await s.worktrees.remove(t7.path)).toBe('Removed .symcc/worktrees/T-7. Its branch symcc/T-7 is kept.')
    expect((await s.worktrees.list()).map(w => w.task ?? w.branch)).toEqual(['T-1', 'main', 'mine'])
    expect((await git(repo, 'rev-parse', '--verify', '-q', 'refs/heads/symcc/T-7')).exitCode).toBe(0)
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
    await rm(other, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the Worktrees page on a board with projects: a worker's folder of a project's task and the project's own checkouts are listed too, also where the board's folder is no repository", async () => {
  const base = await realpath(await mkdtemp('/tmp/symcc-cursor-trees-'))
  const [root, api, mine] = [`${base}/board`, `${base}/api`, `${base}/api-mine`]
  await mkdir(root)
  await mkdir(api)
  await git(api, 'init', '-q', '-b', 'main')
  await writeFile(`${api}/a.txt`, 'one\n')
  await git(api, 'add', '.')
  await git(api, 'commit', '--no-verify', '-qm', 'init')
  const s = await openCursorSession({ root, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-trees-projects' })
  try {
    await s.command('symcc-init')
    await s.mode('paused')
    expect(await s.project({ action: 'add', name: '', path: api })).toEqual({ ok: true, text: `project api added: ${api}` })
    const folder = `${root}/.symcc/worktrees/T-3`
    await git(api, 'worktree', 'add', '-q', '-b', 'symcc/T-3', folder, 'main')
    await writeFile(`${folder}/b.txt`, 'two\n')
    await git(api, 'worktree', 'add', '-q', '-b', 'mine', mine, 'main')
    const list = await s.worktrees.list()
    expect(list.map(w => [w.kind, w.task ?? w.branch, w.where])).toEqual([
      ['task', 'T-3', '.symcc/worktrees/T-3'],
      ['other', 'main', api],
      ['other', 'mine', mine],
    ])
    expect([list[0]!.untracked, list[0]!.files]).toEqual([1, []])
    expect(await s.worktrees.diff(folder)).toContain('#   b.txt')
    // a leftover folder of a task no longer on the board: the engine asks the board's own git, which doesn't have it
    expect(await s.worktrees.remove(folder)).toBe(".symcc/worktrees/T-3 couldn't be removed: it is still there.")
  } finally {
    await s.close()
    await rm(base, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("git's worktree list, numstat and log as the Worktrees page reads them", () => {
  expect(parseWorktreeList('worktree /p\nHEAD abc\nbranch refs/heads/main\n\nworktree /p/.symcc/worktrees/T-2\nHEAD def\ndetached\nlocked\n\nworktree /gone\nHEAD 123\nbranch refs/heads/x\nprunable gitdir file points to non-existent location\n')).toEqual([
    { path: '/p', head: 'abc', branch: 'main', locked: false, prunable: false, bare: false },
    { path: '/p/.symcc/worktrees/T-2', head: 'def', branch: '', locked: true, prunable: false, bare: false },
    { path: '/gone', head: '123', branch: 'x', locked: false, prunable: true, bare: false },
  ])
  expect(parseNumstat('3\t1\tsrc/a.ts\n-\t-\tlogo.png\n2\t0\tsrc/{old => new}/b.ts\n1\t1\tc.ts => d.ts\n')).toEqual([
    { file: 'src/a.ts', added: 3, removed: 1 },
    { file: 'logo.png', added: 0, removed: 0 },
    { file: 'src/new/b.ts', added: 2, removed: 0 },
    { file: 'd.ts', added: 1, removed: 1 },
  ])
  expect(parseLog('abc1234\x1f1700000000\x1fFix: a\x1fb\n')).toEqual([{ sha: 'abc1234', atMs: 1_700_000_000_000, subject: 'Fix: a\x1fb' }])
})

test("models and skills: a model's options and variants, a skill file's name and folded description", () => {
  expect(
    modelInfos([
      { id: 'default', displayName: 'Auto', variants: [{ params: [], isDefault: true }] },
      {
        id: 'gpt-x',
        displayName: 'GPT X',
        parameters: [{ id: 'fast', displayName: 'Fast', values: [{ value: 'false' }, { value: 'true', displayName: 'Fast' }] }],
        variants: [{ params: [{ id: 'fast', value: 'false' }], isDefault: true }, { params: [{ id: 'fast', value: 'true' }], isMaxMode: true }],
      },
    ]),
  ).toEqual([
    { id: 'default', label: 'Auto', options: [], variants: [{ params: {}, isDefault: true }] },
    { id: 'gpt-x', label: 'GPT X', options: [{ id: 'fast', label: 'Fast', values: [{ value: 'false', label: 'Off' }, { value: 'true', label: 'Fast' }] }], variants: [{ params: { fast: 'false' }, isDefault: true }, { params: { fast: 'true' }, maxMode: true }] },
  ])
  expect(skillOf('---\nname: pr\ndescription: "Use when writing a PR body."\nmetadata:\n  credits: x\n---\nbody', 'pr')).toEqual({ name: 'pr', description: 'Use when writing a PR body.' })
  expect(skillOf('---\ndescription: |\n  Two\n  lines\nargument-hint: <file>\n---\n', 'folder')).toEqual({ name: 'folder', description: 'Two lines', argumentHint: '<file>' })
  expect(skillOf('no front matter', 'plain')).toEqual({ name: 'plain', description: '' })
})

test("the board panel: a task in review is a card with Approve first, Approve on the panel merges it, and the stream's news says so", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isWorker(t) && t.mode !== 'plan') {
      await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
      return { status: 'finished', result: 'Wrote hello.txt.' }
    }
    return { status: 'finished', result: 'none' }
  })
  const views: PanelView[] = []
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t6', onView: v => void views.push(v) })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })
    expect(await s.mode('review')).toContain('approve merge')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => s.view().needs.some(n => n.id === 'T-1' && n.kind === 'review' && !!n.files?.length), SLOW_MS, 'T-1 to wait for review')
    const need = s.view().needs.find(n => n.id === 'T-1')!
    expect(need.actions.map(a => a.id)).toEqual(['approve', 'show-changes', 'reject'])
    expect(need.actions[0]!.primary).toBe(true)
    expect(need.files).toEqual([{ file: 'hello.txt', added: 1, removed: 0 }])
    expect(s.view().mode).toBe('review')
    // T-1228: a task that needs the owner keeps its lane (at "you") and is in needs too
    expect(s.view().lanes.find(l => l.id === 'T-1')?.stations[s.view().lanes.find(l => l.id === 'T-1')!.at]).toBe('you')
    expect(await s.act('T-1', 'show-changes')).toContain('hello from the fake worker')

    await s.act('T-1', 'approve')
    await until(async () => (await board(repo)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 to merge')
    await until(() => s.view().needs.length === 0 && s.view().news.some(n => n.task === 'T-1' && n.kind === 'merged'), SLOW_MS, 'the merge in the news')
    expect(s.view().counts.doneToday).toBe(1)
    expect(views.length).toBeGreaterThan(2)
    // nothing runs: the board says why in its own words (live.ts liveIdleFacts)
    expect(views.find(v => v.idle.kind === 'fresh')?.idle.text).toBe('No tasks yet. Tell the lead what you want built.')
    await until(() => s.view().idle.kind === 'done', SLOW_MS, 'all done')
    expect(s.view().idle.text).toMatch(/^All done · last merged T-1, /)
    expect(s.view().idle.hint).toBe("Tell the lead what's next.")
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the board panel: a worker's question is a card with its options, and an answer on the panel sends the task back to work", async () => {
  const repo = await scratchRepo()
  const answers: string[] = []
  // the worker asks on its first turn only: asked again on the turn after the answer, the card would be back at once
  const sdk = fakeSdk(async t => {
    if (isWorker(t) && t.mode !== 'plan' && !answers.length) {
      answers.push(await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?', options: ['hello', 'hi'] }))
      return { status: 'finished', result: 'asked' }
    }
    return { status: 'finished', result: 'none' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t7' })
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => s.view().needs.some(n => n.id === 'T-1'), SLOW_MS, 'the question on the panel')
    const need = s.view().needs.find(n => n.id === 'T-1')!
    expect(need.kind).toBe('asks')
    expect(need.title).toContain('Which greeting should hello.txt hold?')
    expect(need.choices).toEqual(['hello', 'hi', 'Answer…'])
    // the card shows while the worker's hand-back still runs; until it ends, an answer is refused as "try again in a moment"
    await until(async () => !/try again/.test(await s.answer('T-1', 'hi').catch((e: Error) => e.message)), SLOW_MS, 'the answer to be taken')
    await until(() => !s.view().needs.some(n => n.id === 'T-1'), SLOW_MS, 'the card to go')
    expect((await board(repo)).tasks[0]?.status).not.toBe('waiting')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("a worker's steps reach the panel as they come, its lane and task name its agent, and its session is saved", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isWorker(t) && t.mode !== 'plan') {
      t.step({ kind: 'status', text: 'running' })
      t.step({ kind: 'thinking', text: 'Write the ' })
      t.step({ kind: 'thinking', text: 'greeting.' })
      t.step({ kind: 'tool', tool: 'shell', callId: 'c1', status: 'running', text: 'ls' })
      t.step({ kind: 'tool', tool: 'shell', callId: 'c1', status: 'completed', text: 'ls' })
      await t.onCancel
      return { status: 'cancelled' }
    }
    return { status: 'finished', result: 'none' }
  })
  const got: [string, PanelStep][] = []
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-t8', onStep: (agent, step) => void got.push([agent, step]) })
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => got.some(([, x]) => x.kind === 'tool' && x.status === 'completed'), SLOW_MS, 'the tool step')
    // the lead's own turn starts come before, between or after the worker's steps, as timing falls: leave them out
    const worker = got.filter(([a]) => a !== LEAD_AGENT)
    const agent = worker[0]![0]
    // the thinking came in two pieces and goes out as one, before the tool call that came after it
    expect(worker.map(([a, x]) => `${a === agent ? '' : a}${x.kind}:${x.status ?? ''}:${x.text}`)).toEqual(['status::running', 'thinking::Write the greeting.', 'tool:running:ls', 'tool:completed:ls'])
    expect(s.steps()[agent]!.map(x => x.kind)).toEqual(['status', 'thinking', 'tool'])
    await until(() => s.view().lanes.some(l => l.id === 'T-1' && l.agentId === agent), SLOW_MS, 'the lane to name its agent')
    expect(s.view().tasks.find(t => t.id === 'T-1')!.sessions).toEqual([{ label: 'Try 1', agent, running: true }])
    await until(async () => readSteps(await readFile(`${repo}/.symcc/sessions/${agent}.jsonl`, 'utf8').catch(() => '')).length === 3, SLOW_MS, 'the saved session')
    const saved = readSteps(await readFile(`${repo}/.symcc/sessions/${agent}.jsonl`, 'utf8'))
    expect(saved.map(x => [x.kind, x.text, x.status])).toEqual([['status', 'running', undefined], ['thinking', 'Write the greeting.', undefined], ['tool', 'ls', 'completed']])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('steps: words join the words before them, a tool call is replaced by its end, and a session reads as Markdown', () => {
  let list: PanelStep[] = []
  for (const s of [
    { atMs: 1, kind: 'text', text: 'Hel' },
    { atMs: 2, kind: 'text', text: 'lo, ' },
    { atMs: 3, kind: 'tool', tool: 'shell', callId: 'a', status: 'running', text: 'npm test' },
    { atMs: 4, kind: 'text', text: 'world' },
    { atMs: 5, kind: 'tool', tool: 'shell', callId: 'a', status: 'error', text: 'npm test → exit 1' },
  ] as PanelStep[])
    list = addStep(list, s)
  expect(list).toEqual([
    { atMs: 1, kind: 'text', text: 'Hello, ' },
    { atMs: 3, kind: 'tool', tool: 'shell', callId: 'a', status: 'error', text: 'npm test → exit 1' },
    { atMs: 4, kind: 'text', text: 'world' },
  ])
  const file = `${list.map(x => JSON.stringify(x)).join('\n')}\n{"kind":"te`
  expect(readSteps(file)).toEqual(list)
  const page = sessionMarkdown('T-1 Say hello: Try 1', list)
  expect(page.startsWith('# T-1 Say hello: Try 1')).toBe(true)
  expect(page).toContain('**shell** (failed)')
  expect(page).toContain('npm test → exit 1')
  expect(sessionMarkdown('x', [])).toContain('No steps were saved')
})

test("a task's sessions: one per agent of each try, newest first, the running one marked", () => {
  const runs = [
    { started: 'a', ended: 'b', agents: [{ kind: 'worker', started: 'a', ended: 'b' }] },
    { started: 'c', ended: 'd', agents: [{ id: 'w2', kind: 'worker', started: 'c', ended: 'd' }] },
    { started: 'e', agents: [{ id: 'w3', kind: 'worker', started: 'e', ended: 'f' }, { id: 'w4', kind: 'worker', started: 'f' }] },
  ]
  expect(taskSessions({ id: 'T-1', runs } as unknown as Parameters<typeof taskSessions>[0])).toEqual([
    { label: 'Try 3 (2)', agent: 'w4', running: true },
    { label: 'Try 3 (1)', agent: 'w3', running: false },
    { label: 'Try 2', agent: 'w2', running: false },
  ])
})

test("another window drives: the panel says so in the board's words, and its Drive here runs /<name>-drive; nothing while this window drives, is off, or before it knows", () => {
  const nowMs = Date.parse('2026-11-26T10:00:00Z')
  const o = { project: 'p', dir: '.symcc', nowMs }
  const of = (v: Partial<PaneView>, name?: string) => panelView({ tasks: [], on_here: true, ...v } as PaneView, { ...o, ...(name ? { name } : {}) }).follows
  expect(of({ driving: true })).toBe(undefined)
  expect(of({})).toBe(undefined)
  expect(of({ driving: false, on_here: false })).toBe(undefined)
  const driver = { heartbeat: nowMs - 3 * 60_000, since: nowMs - 3_600_000, active: nowMs - 3 * 60_000 }
  const f = of({ driving: false, driver })!
  expect([f.button, f.command]).toEqual(['Drive here', 'symcc-drive'])
  expect(`⚠ ${f.parts.map(p => p.text).join('')}`).toBe(driveWarning(false, [], nowMs, 'symcc', Infinity, driver))
  expect(f.parts.filter(p => p.command).map(p => p.text)).toEqual(['/symcc-drive'])
  expect(of({ driving: false }, 'team')).toEqual({ parts: [{ text: 'this window follows; ' }, { text: '/team-drive', command: true }, { text: ' to drive from here' }], button: 'Drive here', command: 'team-drive' })
})

test("a task's change size and Done line reach the panel in the board's words, and a merged lane ends with its lines added and removed", () => {
  const nowMs = Date.parse('2026-11-26T10:00:00Z')
  const at = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const tasks = [
    { id: 'T-7', title: 'CSV export', status: 'done', details: '', attempts: 1, created_at: at(90), updated_at: at(1), merged: '1a2b3c4d5e6f', size: { files: 25, added: 539, removed: 3722 }, done: 'Added the CSV export and its tests.', timeline: [{ kind: 'merged', at: at(1), text: 'merged' }] },
    { id: 'T-8', title: 'Retry backoff', status: 'review', details: '', attempts: 2, created_at: at(60), updated_at: at(5), branch: 'symcc/T-8', size: { files: 1, added: 12, removed: 0 }, timeline: [] },
    { id: 'T-9', title: 'An old task', status: 'doing', details: '', attempts: 1, created_at: at(30), updated_at: at(2), timeline: [] },
  ]
  const p = panelView({ tasks, on_here: true, driving: true } as unknown as PaneView, { project: 'p', dir: '.symcc', nowMs })
  const words = (s?: PanelSize) => s?.map(x => x.text).join('')
  const task = (id: string) => p.tasks.find(t => t.id === id)!
  expect(words(task('T-7').size)).toBe('merged 1a2b3c4d · 25 files · +539 −3,722')
  expect(task('T-7').size!.filter(x => x.tone).map(x => [x.text, x.tone])).toEqual([['+539', 'added'], ['−3,722', 'removed']])
  expect(task('T-7').done).toBe('Added the CSV export and its tests.')
  expect(words(task('T-8').size)).toBe('branch symcc/T-8 · 1 file · +12 −0')
  expect([task('T-9').size, task('T-9').done]).toEqual([undefined, undefined])
  const lane = p.lanes.find(l => l.id === 'T-7')!
  expect([lane.doneMs, words(lane.size)]).toEqual([nowMs - 60_000, '+539 −3,722'])
})

test("a task's timeline reaches the panel newest first with who wrote each line, and the checker's report of the try its latest report is about", () => {
  const nowMs = Date.parse('2026-11-26T10:00:00Z')
  const at = (min: number) => new Date(nowMs - min * 60_000).toISOString()
  const file = '.symcc/reports/T-5-try-2-checker.md'
  const timeline = [
    { kind: 'created', at: at(50), text: 'created by the owner' },
    { kind: 'stage', step: 'worker-start', at: at(40), text: 'try 1  to do → worker  · role general', try: 1 },
    { kind: 'checker-problems', at: at(30), text: 'try 1  checker → to do  · checker found problems: no test for an empty file', try: 1, report: '.symcc/reports/T-5-try-1-checker.md' },
    { kind: 'rejected', at: at(25), text: 'try 1  review → to do  · you rejected it: add the empty-file test', try: 1 },
    { kind: 'checker-ok', at: at(10), text: 'try 2  checker → tests  · checker OK', agent: 'symcc-T-5-checker', try: 2, report: file },
  ]
  // try 3 runs and has no report yet: the checker shown is try 2's
  const runs = [{ started: at(40), ended: at(31), report: '.symcc/reports/T-5-try-1.md' }, { started: at(20), ended: at(11), report: '.symcc/reports/T-5-try-2.md' }, { started: at(5) }]
  const t5 = { id: 'T-5', title: 'Empty files', status: 'doing', details: '', attempts: 3, created_at: at(50), updated_at: at(5), timeline, runs }
  const long = { id: 'T-6', title: 'A long one', status: 'doing', details: '', attempts: 1, created_at: at(90), updated_at: at(1), timeline: Array.from({ length: TIMELINE_SHOWN + 5 }, (_, i) => ({ kind: 'note', at: at(80 - i), text: `note ${i + 1}` })) }
  const view = (checkers?: Record<string, string>) => panelView({ tasks: [t5, long], on_here: true, driving: true } as unknown as PaneView, { project: 'p', dir: '.symcc', nowMs, ...(checkers ? { checkers } : {}) })
  const task = (p: PanelView, id: string) => p.tasks.find(t => t.id === id)!

  const t = task(view({ [file]: 'All good.\n\n- tests pass\n' }), 'T-5')
  expect(t.timeline!.map(h => [h.who, h.label, h.said])).toEqual([
    ['checker', undefined, 'try 2  checker → tests  · checker OK'],
    ['you', undefined, 'try 1  review → to do  · you rejected it: add the empty-file test'],
    ['checker', undefined, 'try 1  checker → to do  · checker found problems: no test for an empty file'],
    ['worker', undefined, 'try 1  to do → worker  · role general'],
    [undefined, undefined, 'created by the owner'],
  ])
  // T-2020: the checker's problems line is a send-back (↺, warn), not a fail
  expect([t.timeline![0]!.tone, t.timeline![2]!.tone, t.timeline![2]!.mark, t.timeline![0]!.at, t.timelineCount]).toEqual(['good', 'warn', '↺', timelineTime(at(10), nowMs), 5])
  expect(t.checker).toEqual({ title: 'Checker (try 2) · symcc-T-5-checker', ok: true, file, text: 'All good.\n\n- tests pass' })
  expect(task(view(), 'T-5').checker!.text).toBe(null)
  const cut = task(view({ [file]: 'x'.repeat(CHECKER_SHOWN_CHARS + 5) }), 'T-5').checker!
  expect([cut.text!.length, cut.cut]).toEqual([CHECKER_SHOWN_CHARS, true])

  const l = task(view(), 'T-6')
  expect([l.timeline!.length, l.timelineCount, l.timeline![0]!.said, l.timeline!.at(-1)!.said, l.timeline![0]!.who]).toEqual([TIMELINE_SHOWN, TIMELINE_SHOWN + 5, `note ${TIMELINE_SHOWN + 5}`, 'note 6', 'lead'])
  expect(l.checker).toBe(undefined)
})

test("a checker's saved report is read from its file and reaches the panel with its task", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-checker-report' })
  try {
    await s.command('symcc-init')
    await s.mode('paused')
    const now = new Date().toISOString()
    const report = '.symcc/reports/T-1-try-1-checker.md'
    await mkdir(`${repo}/.symcc/reports`, { recursive: true })
    await writeFile(`${repo}/${report}`, 'Found no problems.\n\n- the test covers the greeting\n')
    const b = JSON.parse(await readFile(`${repo}/.symcc/board.json`, 'utf8')) as BoardFile
    b.tasks = [{ id: 'T-1', title: 'Say hello', status: 'review', details: '', attempts: 1, created_at: now, updated_at: now, timeline: [{ kind: 'checker-ok', at: now, text: 'try 1: checker: OK', try: 1, agent: 'symcc-T-1-checker', report }] } as unknown as BoardFile['tasks'][number]]
    await writeFile(`${repo}/.symcc/board.json`, JSON.stringify(b, null, 2))
    await s.mode('review')
    await until(() => !!s.view().tasks.find(t => t.id === 'T-1')?.checker, SLOW_MS, 'the checker report on the panel')
    expect(s.view().tasks.find(t => t.id === 'T-1')!.checker).toEqual({ title: 'Checker (try 1) · symcc-T-1-checker', ok: true, file: report, text: 'Found no problems.\n\n- the test covers the greeting' })
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('panel actions are sent as the owner’s own commands', () => {
  expect(actionCommand('symcc', 'T-5', 'approve')).toEqual({ command: 'symcc-task', args: 'T-5 approve' })
  expect(actionCommand('symcc', 'T-5', 'ask-more', ' why so? ')).toEqual({ command: 'symcc-task', args: 'T-5 reject why so?' })
  expect(actionCommand('symcc', 'T-5', 'merge-now')).toEqual({ command: 'symcc-task', args: 'T-5 retry' })
  expect(actionCommand('symcc', 'T-5', 'drop', 'not needed')).toEqual({ command: 'symcc-task', args: 'T-5 drop not needed' })
  expect(actionCommand('symcc', 'T-5', 'analyze')).toEqual({ command: 'symcc-task', args: 'T-5 analyze' })
  expect(actionCommand('symcc', 'T-5', 'keep-note')).toEqual({ command: 'symcc-task', args: 'T-5 note' })
  expect(actionCommand('symcc', 'T-5', 'run-now')).toEqual({ command: 'symcc-task', args: 'T-5 run' })
  expect(actionCommand('symcc', 'T-5', 'run-now', 'anyway')).toEqual({ command: 'symcc-task', args: 'T-5 run anyway' })
})

test("on Copilot's agents symcc's guard judges each tool call first: a worker's edit outside its task's files or its folder is refused, its shell commands run from its folder, the lead's go on", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
  sdk.guard = copilotGuard
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-guard' })
  const denied = (v: SdkToolVerdict) => (v && 'deny' in v ? v.deny : '')
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools), SLOW_MS, 'the worker')
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    const guard = worker.options.guard!
    expect(await guard({ toolName: 'create', toolArgs: { path: 'hello.txt', file_text: 'hi' } })).toBe(undefined)
    expect(denied(await guard({ toolName: 'create', toolArgs: { path: 'notes.txt', file_text: 'hi' } }))).toContain("notes.txt is outside this task's files; it's recorded as a request to the owner")
    expect(denied(await guard({ toolName: 'edit', toolArgs: { path: `${repo}/check.sh`, old_str: 'test', new_str: 'true' } }))).toContain("check.sh is in the owner's copy of the project, outside your own folder")
    expect(denied(await guard({ toolName: 'bash', toolArgs: { command: `echo true > ${repo}/check.sh` } }))).toContain('outside your own folder')
    expect(denied(await guard({ toolName: 'some_mcp_tool', toolArgs: {} }))).toContain('some_mcp_tool is not one')
    expect(await guard({ toolName: 'ask_owner', toolArgs: { question: 'which greeting?' } })).toBe(undefined)
    const shell = await guard({ toolName: 'bash', toolArgs: { command: 'cat hello.txt' } })
    expect(shell && 'args' in shell ? (shell.args as { command: string }).command : '').toContain(`cd -- '${worker.options.cwd}'`)

    await s.message('hello')
    await until(() => sdk.agents.some(a => 'add' in a.tools), SLOW_MS, 'the lead')
    const lead = sdk.agents.find(a => 'add' in a.tools)!
    expect(await lead.options.guard!({ toolName: 'create', toolArgs: { path: `${repo}/notes.txt`, file_text: 'hi' } })).toBe(undefined)
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("on Claude's agents symcc's guard judges each of Claude's tool calls by its name in Copilot's words: Write and Edit as edits of their file, Bash as a shell command run from the folder, symcc's own tools by their names", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
  sdk.guard = claudeGuard
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'claude-guard' })
  const denied = (v: SdkToolVerdict) => (v && 'deny' in v ? v.deny : '')
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools), SLOW_MS, 'the worker')
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    const guard = worker.options.guard!
    expect(await guard({ toolName: 'Write', toolArgs: { file_path: `${worker.options.cwd}/hello.txt`, content: 'hi' } })).toBe(undefined)
    expect(denied(await guard({ toolName: 'Write', toolArgs: { file_path: `${worker.options.cwd}/notes.txt`, content: 'hi' } }))).toContain("notes.txt is outside this task's files")
    expect(denied(await guard({ toolName: 'Edit', toolArgs: { file_path: `${repo}/check.sh`, old_string: 'test', new_string: 'true' } }))).toContain("outside your own folder")
    expect(denied(await guard({ toolName: 'Bash', toolArgs: { command: `echo true > ${repo}/check.sh` } }))).toContain('outside your own folder')
    expect(await guard({ toolName: 'Read', toolArgs: { file_path: `${repo}/check.sh` } })).toBe(undefined)
    expect(await guard({ toolName: 'mcp__symcc__ask_owner', toolArgs: { question: 'which greeting?' } })).toBe(undefined)
    expect(denied(await guard({ toolName: 'mcp__other__x', toolArgs: {} }))).toContain('mcp__other__x is not one')
    const shell = await guard({ toolName: 'Bash', toolArgs: { command: 'cat hello.txt', description: 'show it' } })
    const args = (shell && 'args' in shell ? shell.args : {}) as { command?: string; description?: string }
    expect(args.command ?? '').toContain(`cd -- '${worker.options.cwd}'`)
    expect(args.description).toBe('show it')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("on Cursor's agents the SDK asks symcc's guard before each shell command and file write: a worker's edit outside its task's files or its folder is refused, its commands are judged from the folder they run in, a stopped agent is refused, the lead's go on", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => (isWorker(t) ? await t.onCancel.then(() => ({ status: 'cancelled' as const })) : { status: 'finished' as const, result: 'ok' }))
  sdk.guard = cursorGuard
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-guard-sdk' })
  const denied = (v: SdkToolVerdict) => (v && 'deny' in v ? v.deny : '')
  try {
    await s.command('symcc-init')
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools), SLOW_MS, 'the worker')
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    const dir = worker.options.cwd
    // T-1512: the SDK runs each of the worker's commands in the folder it names (default: this one), the task's own worktree
    expect(dir).toMatch(/\.symcc\/worktrees\/T-1$/)
    const guard = worker.options.guard!
    const edit = (path: string) => guard({ toolName: 'edit', toolArgs: { path } })
    const shell = (command: unknown, workingDirectory?: string) => guard({ toolName: 'shell', toolArgs: { command, ...(workingDirectory ? { workingDirectory } : {}) } })

    expect(await edit(`${dir}/hello.txt`)).toBe(undefined)
    expect(await edit('hello.txt')).toBe(undefined)
    expect(denied(await edit(`${dir}/notes.txt`))).toContain("notes.txt is outside this task's files; it's recorded as a request to the owner")
    expect(((await board(repo)).tasks[0] as { live?: { refused?: string[] } }).live?.refused).toEqual(['notes.txt'])
    expect(denied(await edit(`${repo}/check.sh`))).toContain("check.sh is in the owner's copy of the project, outside your own folder")
    expect(denied(await shell(`echo true > ${repo}/check.sh`, dir))).toContain('outside your own folder')
    expect(await shell('cat hello.txt', dir)).toBe(undefined)
    // the folder a command runs in is judged with it: the owner's copy (named in full, or from the worker's folder),
    // a folder above the project; a folder inside the worker's own, and its own by another name, are its own
    expect(denied(await shell('echo true > check.sh', repo))).toContain('outside your own folder')
    expect(denied(await shell('echo true > check.sh', '../../..'))).toContain('outside your own folder')
    expect(denied(await shell('ls', '/'))).toContain('above the project')
    expect(await shell('cat hello.txt', `${dir}/src`)).toBe(undefined)
    await symlink(dir, `${repo}/its-folder`)
    expect(await shell('cat hello.txt', `${repo}/its-folder`)).toBe(undefined)
    // T-1501: a worker's git follows one list wherever it runs: a new branch is fine, a push to main is not
    expect(await shell('git branch new', dir)).toBe(undefined)
    expect(await shell('git branch new', '/usr')).toBe(undefined)
    expect(denied(await shell('git push origin main', '/usr'))).toContain('Refused: git push may change more than your own branch')
    expect(denied(await shell('git push origin main', dir))).toContain('Refused: git push may change more than your own branch')
    expect(await shell('git commit -qm wip', dir)).toBe(undefined)
    expect(await shell('git commit -qm wip')).toBe(undefined)
    expect(denied(await shell(['rm', 'check.sh'], dir))).toContain("can't tell what this shell call would touch")
    expect(denied(await guard({ toolName: 'delete', toolArgs: { path: `${dir}/hello.txt` } }))).toContain("can't tell what this delete call would touch")

    await s.message('hello')
    await until(() => sdk.agents.some(a => 'add' in a.tools), SLOW_MS, 'the lead')
    const lead = sdk.agents.find(a => 'add' in a.tools)!.options.guard!
    expect(await lead({ toolName: 'edit', toolArgs: { path: `${repo}/notes.txt` } })).toBe(undefined)
    expect(await lead({ toolName: 'shell', toolArgs: { command: `echo hi > ${repo}/notes.txt`, workingDirectory: repo } })).toBe(undefined)
    expect(await lead({ toolName: 'delete', toolArgs: {} })).toBe(undefined)

    await s.act('T-1', 'pause')
    expect(denied(await edit(`${dir}/hello.txt`))).toContain('stopped this agent')
    expect(denied(await shell('ls', dir))).toContain('stopped this agent')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the folder a Cursor agent's shell call names is read as the SDK reads it: ~ is the home folder, a file URL is its path, a relative path starts at the agent's folder", () => {
  expect(shellFolder('/w', '/p/./q/', '/home/me')).toBe('/p/q')
  expect(shellFolder('/w', 'sub/../a', '/home/me')).toBe('/w/a')
  expect(shellFolder('/w/x', '../..', '/home/me')).toBe('/')
  expect(shellFolder('/w', '~', '/home/me')).toBe('/home/me')
  expect(shellFolder('/w', '~/x', '/home/$&')).toBe('/home/$&/x')
  expect(shellFolder('/w', '~other', '/home/me')).toBe('/w/~other')
  expect(shellFolder('/w', 'file:///p/q%20r', '/home/me')).toBe('/p/q r')
})

test("Run now from the panel: a task that waits asks first and starts once told anyway; the owner's board actions go with their next message to the lead", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isWorker(t)) return await t.onCancel.then(() => ({ status: 'cancelled' }))
    return { status: 'finished', result: 'ok' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-run-now' })
  const leadTurns = () => sdk.agents.flatMap(a => a.turns).filter(isLead)
  const status = async (id: string) => (await board(repo)).tasks.find(t => t.id === id)?.status
  const add = (title: string, more: Record<string, unknown> = {}) => s.tool('add', { title, details: title, files: [`${title}.txt`], why: 'a test', origin_by: 'owner', request: title, ...more })
  try {
    await s.command('symcc-init')
    await s.mode('paused')
    await add('first')
    await add('second', { after: ['T-1'] })
    await add('third')

    await s.act('T-3', 'drop', 'not needed')
    await s.lead.idle()
    await s.message('anything new?')
    await until(() => leadTurns().some(t => t.text.endsWith('anything new?')), SLOW_MS, "the owner's message")
    const turn = leadTurns().find(t => t.text.endsWith('anything new?'))!
    expect(turn.text).toContain('Meanwhile (nothing to answer):')
    expect(turn.text).toContain('T-3')
    await s.lead.idle()
    await s.message('and now?')
    await until(() => leadTurns().some(t => t.text.endsWith('and now?')), SLOW_MS, 'the next message')
    expect(leadTurns().find(t => t.text.endsWith('and now?'))!.text).not.toContain('Meanwhile')

    await until(() => !!s.view().tasks.find(t => t.id === 'T-2')?.actions.some(a => a.id === 'run-now'), SLOW_MS, 'Run now on T-2')
    expect(await s.act('T-2', 'run-now')).toMatch(/T-2 waits on T-1 \([^)]+\)\. Start anyway\?/)
    expect(await status('T-2')).toBe('todo')
    await s.act('T-2', 'run-now', 'anyway')
    await until(async () => (await status('T-2')) === 'doing', SLOW_MS, 'T-2 running')
    await until(() => sdk.agents.some(a => 'ask_owner' in a.tools), SLOW_MS, 'the worker')
    expect(await status('T-1')).toBe('todo')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("organizational memory on the panel: its notes newest first in the board's words; a delete takes only the note the panel showed, and the lead hears of it", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-org-mem' })
  const leadTurns = () => sdk.agents.flatMap(a => a.turns).filter(isLead)
  const file = `${repo}/.symcc/org-mem.md`
  try {
    await s.command('symcc-init')
    await writeFile(file, '- 2026-11-20 [tests] Run one test file at a time.\n- 2026-11-21 [git] Rebase before asking for review.\n- Ask before touching legacy/.\n')
    await s.mode('paused')
    await until(() => s.view().orgMem.notes.length === 3, SLOW_MS, 'the notes on the panel')
    const mem = s.view().orgMem
    expect([mem.file, mem.max, mem.title, mem.empty]).toEqual(['.symcc/org-mem.md', 60, 'Organizational memory (org-mem)', 'No notes yet.'])
    expect(mem.notes.map(x => [x.n, x.topic, x.head])).toEqual([
      [3, 'unsorted', '#3 · written by hand'],
      [2, 'git', '#2 · 2026-11-21'],
      [1, 'tests', '#1 · 2026-11-20'],
    ])
    expect(mem.topics.map(t => t.topic)).toEqual(['git', 'tests', 'unsorted'])
    const rebase = mem.notes[1]!
    expect(rebase.ask).toBe('Delete note #2 · 2026-11-21 from .symcc/org-mem.md?')

    // another note's check word: the file changed since the panel drew it, so nothing goes
    expect(await s.forget(2, mem.notes[0]!.key)).toContain('nothing deleted')
    expect(await s.forget(2, rebase.key)).toContain('Deleted note 2 from .symcc/org-mem.md (2026-11-21).')
    expect(await readFile(file, 'utf8')).toBe('- 2026-11-20 [tests] Run one test file at a time.\n- Ask before touching legacy/.\n')
    await until(() => s.view().orgMem.notes.length === 2, SLOW_MS, 'the note gone from the panel')

    await s.lead.idle()
    await s.message('anything new?')
    await until(() => leadTurns().some(t => t.text.endsWith('anything new?')), SLOW_MS, "the owner's message")
    expect(leadTurns().find(t => t.text.endsWith('anything new?'))!.text).toContain('The owner deleted org-mem note 2: "Rebase before asking for review."')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("the engine process's first line is ready, with symcc's version, the protocol number, what became of the three switches (each on unless it says off) and that it takes models lines", async () => {
  const repo = await scratchRepo()
  try {
    // stdin is empty, so the process ends right after it is ready
    const first = async (...args: string[]) => {
      const r = await runCommand([process.execPath, `${PLUGIN_ROOT}/src/hosts/vscode/main.ts`, '--root', repo, ...args], { cwd: repo, timeoutMs: SLOW_MS })
      return JSON.parse(r.stdout.split('\n')[0] ?? '') as unknown
    }
    const version = (JSON.parse(await readFile(`${PLUGIN_ROOT}/.claude-plugin/plugin.json`, 'utf8')) as { version: string }).version
    expect(await first()).toEqual({ event: 'ready', version, protocol: PROTOCOL, safety: { toolList: true, checkCalls: true, undoCheck: true }, models: true, notes: true })
    expect(version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(await first('--tool-list', 'off', '--check-calls', 'off', '--undo-check', 'off')).toEqual({ event: 'ready', version, protocol: PROTOCOL, safety: { toolList: false, checkCalls: false, undoCheck: false }, models: true, notes: true })
    expect(await first('--check-calls', 'off', '--tool-list', 'no', '--undo-check', 'on')).toEqual({ event: 'ready', version, protocol: PROTOCOL, safety: { toolList: true, checkCalls: false, undoCheck: true }, models: true, notes: true })
    expect(await first('--models', 'stdin')).toEqual({ event: 'ready', version, protocol: PROTOCOL, safety: { toolList: true, checkCalls: true, undoCheck: true }, models: true, notes: true })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("T-1508: the owner's answer to a worker's question given on the Cursor board reaches the lead at once as a board update, not as a Meanwhile line", async () => {
  const repo = await scratchRepo()
  const sdk = fakeSdk(async t => {
    if (isLead(t)) return { status: 'finished', result: 'Noted.' }
    if (!isWorker(t)) return { status: 'finished', result: 'Looks fine.' }
    if (t.mode === 'plan') return { status: 'finished', result: 'none' }
    if (!t.text.includes('The owner answered your question')) {
      await t.agent.tools.ask_owner!.execute({ question: 'Which greeting should hello.txt hold?' })
      return { status: 'finished', result: 'I asked the owner which greeting to write.' }
    }
    await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
    return { status: 'finished', result: 'Wrote hello.txt with the greeting the owner chose.' }
  })
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-answer-lead' })
  try {
    await s.command('symcc-init')
    await s.tool('settings', { test_sets: [{ name: 'always', commands: ['sh check.sh'] }] })
    await s.tool('add', { title: 'Say hello', details: 'Write hello.txt with a greeting', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repo)).tasks[0]?.status === 'waiting' && askedWorkers.has('T-1'), SLOW_MS, 'T-1 to wait with the question')
    const asked = askedWorkers.get('T-1')!.agentId
    const worker = sdk.agents.find(a => 'ask_owner' in a.tools)!
    expect(worker.turns.length).toBe(1)
    expect(debriefing(asked)).toBe(false)
    await until(async () => !String(await s.answer('T-1', 'the usual one').catch((e: Error) => e.message)).includes('try again in a moment'), SLOW_MS, 'the answer to be taken')
    await until(() => sdk.agents.some(a => 'add' in a.tools && a.turns.some(t => t.text.includes('The owner answered T-1 ("the usual one")'))), SLOW_MS, 'the lead to hear of the answer')
    const turn = sdk.agents.find(a => 'add' in a.tools)!.turns.find(t => t.text.includes('The owner answered T-1'))!
    expect(turn.text).not.toContain('Meanwhile')
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test("T-1742: board merges during the owner's turn wait for the lead's answer, then go as exactly one board-update turn", async () => {
  const repo = await scratchRepo()
  const ask = 'Which of these should I add as tasks?'
  let open: (() => void) | undefined
  const sdk = fakeSdk(async t => {
    if (isLead(t) && t.text.includes(ask)) await new Promise<void>(r => (open = r))
    return { status: 'finished', result: isLead(t) ? (t.text.includes(ask) ? 'the owner gets this answer' : 'Noted.') : 'Looks fine.' }
  })
  const ev: LeadEvent[] = []
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-turn-end', onLead: e => void ev.push(e) })
  try {
    await s.command('symcc-init')
    await s.lead.idle()
    const leadTurns = () => sdk.agents.find(a => 'add' in a.tools)?.turns ?? []
    const before = leadTurns().length
    const answersBefore = ev.filter(e => e.type === 'answer').length
    await s.message(ask)
    await until(() => !!open, SLOW_MS, "the owner's turn to start")
    for (const n of [1, 2, 3]) tellLead(s.host, `✓ T-${n} merged.`, { kind: 'done' })
    // the merges wait while the owner's turn runs: nothing goes into it, no turn starts
    await new Promise(r => setTimeout(r, 1800))
    expect(leadTurns().length).toBe(before + 1)
    expect(leadTurns().at(-1)!.steered).toEqual([])
    open!()
    await until(() => leadTurns().some(t => t.text.includes('T-3 merged')), SLOW_MS, 'the held merges to reach the lead')
    await s.lead.idle()
    await new Promise(r => setTimeout(r, 300))
    const turns = leadTurns().slice(before)
    expect(turns.length).toBe(2)
    expect(turns[0]!.text).toContain(ask)
    expect(turns[0]!.text).not.toContain('merged.')
    for (const n of [1, 2, 3]) expect(turns[1]!.text).toContain(`✓ T-${n} merged.`)
    expect(turns[1]!.text).toContain('Board update')
    expect(ev.filter(e => e.type === 'answer').slice(answersBefore).map(e => (e as { text: string }).text)).toEqual(['the owner gets this answer', 'Noted.'])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('context-limit classification distinguishes terminal model context limits from transient service, rate-limit, auth, and usage errors', () => {
  const ctxErrors: SdkRunResult[] = [
    { status: 'error', error: "400 This model's maximum context length is 32768 tokens. However, your messages resulted in 35012 tokens." },
    { status: 'error', error: "This model's maximum context length is 8192 tokens. However, you requested 8692 tokens (8192 in the messages, 500 in the completion)." },
    { status: 'error', error: { error: { code: 'context_length_exceeded', message: 'Your input exceeds the context window of this model.' } } },
    { status: 'error', error: '400 invalid_request_error: prompt is too long: 205000 tokens > 200000 maximum' },
    { status: 'error', error: 'The input token count (150000) exceeds the maximum number of tokens allowed (128000).' },
    { status: 'error', error: 'Prompt token count of 135000 exceeds the limit of 128000' },
    { status: 'error', error: 'litellm.ContextWindowExceededError: model_max_prompt_tokens_exceeded' },
    { status: 'error', error: JSON.stringify({ error: { type: 'invalid_request_error', code: 'context_window_exceeded', message: 'Please reduce the length of the messages.' } }) },
    { status: 'context_limit', error: '' },
  ]
  for (const r of ctxErrors) expect(contextLimitError(r)).toBeTruthy()

  // transient service drops, TPM rate limits, auth failures, billing/usage limits, and generic errors are NOT context limits
  const nonCtx: SdkRunResult[] = [
    { status: 'error', error: '[unavailable] HTTP 504' },
    { status: 'error', error: 'HTTP/1.1 502 Bad Gateway' },
    { status: 'error', error: '503 Service Unavailable: upstream overloaded' },
    { status: 'error', error: '429 rate_limit_exceeded: Request too large on tokens per min (TPM): Limit 30000, Requested 35000' },
    { status: 'error', error: '401 Unauthorized: invalid api key' },
    { status: 'error', error: 'Free usage limit reached for this month' },
    { status: 'error', error: 'insufficient_quota: billing credits exhausted' },
    { status: 'error', error: 'boom' },
    { status: 'finished', result: 'context_length_exceeded mentioned in normal answer' },
    { status: 'cancelled', error: 'context_length_exceeded' },
  ]
  for (const r of nonCtx) expect(contextLimitError(r)).toBe(undefined)
  expect(contextLimitErrorText(new Error('prompt_too_long: input tokens exceed model context window'))).toContain('prompt_too_long')
  expect(serviceError({ status: 'error', error: '[unavailable] HTTP 504' })).toBe('[unavailable] HTTP 504')
})

test('context-limit recovery: compacts and continues with summed tokens, stops at recovery cap, handles unavailable/failed compaction and cancellation, and preserves normal error handling', async () => {
  // 1. Success after compaction: accumulates initial + compaction + continuation tokens and sends a concise continuation prompt with force: true
  const okSdk = fakeSdk(
    async t => {
      if (t.agent.turns.length === 1) {
        return { status: 'error', error: "400 This model's maximum context length is 32768 tokens. However, your messages resulted in 35012 tokens.", usage: { inputTokens: 1200, outputTokens: 200, cacheReadTokens: 200 } }
      }
      return { status: 'finished', result: 'Result: done\nDone: Continued and finished.', usage: { inputTokens: 600, outputTokens: 150, cacheReadTokens: 100 } }
    },
    [],
    {
      summarize: async () => ({ status: 'finished', result: 'Compacted summary.', usage: { inputTokens: 300, outputTokens: 50 } }),
    },
  )
  const okEnds: AgentRunEnd[] = []
  const okSteps: SdkStep[] = []
  const okAgents = sdkAgents({ sdk: okSdk, model: 'm', onEnd: (_id, e) => void okEnds.push(e), onTool: async () => '', onStep: (_id, s) => void okSteps.push(s), retryDelaysMs: [1] })
  await okAgents.spawn({ kind: 'worker', prompt: 'finish task', name: 'w', description: 'T-1', cwd: '/tmp' })
  await until(() => okEnds.length === 1)
  expect(okEnds[0]).toEqual({
    answer: 'Result: done\nDone: Continued and finished.',
    end: { reason: 'answer' },
    isAborted: false,
    tokens: { input: 1800, output: 400, cache_read: 300 },
  })
  expect(okSdk.agents[0]!.summarized).toBe(1)
  expect(okSdk.agents[0]!.turns.length).toBe(2)
  expect(okSdk.agents[0]!.turns[1]!.force).toBe(true)
  expect(okSdk.agents[0]!.turns[1]!.text).toContain('compacted after hitting the model')
  expect(okSdk.agents[0]!.turns[1]!.text).toContain('worktree are still intact')
  expect(okSteps.some(s => s.kind === 'status' && s.text.includes('compacting conversation to continue (1 of 2)'))).toBe(true)
  expect(okSteps.some(s => s.kind === 'status' && s.text.includes('conversation compacted; continuing (1 of 2)'))).toBe(true)
  await okAgents.stopAll()

  // 2. Unavailable compaction (no summarize method): fails explicitly with exact provider error and retry guidance, no retries
  const noCompactSdk = fakeSdk(async () => ({ status: 'error', error: 'context_length_exceeded: 40000 > 32768', usage: { inputTokens: 900, outputTokens: 100 } }), [], { summarize: null })
  const noCompactEnds: AgentRunEnd[] = []
  const noCompactAgents = sdkAgents({ sdk: noCompactSdk, model: 'm', onEnd: (_id, e) => void noCompactEnds.push(e), onTool: async () => '', retryDelaysMs: [1] })
  await noCompactAgents.spawn({ kind: 'worker', prompt: 'big task', name: 'w', description: 'T-2', cwd: '/tmp' })
  await until(() => noCompactEnds.length === 1)
  expect(noCompactSdk.agents[0]!.turns.length).toBe(1)
  expect(noCompactEnds[0]!.end.reason).toBe('error')
  expect(noCompactEnds[0]!.end.error).toContain('has no compaction')
  expect(noCompactEnds[0]!.end.error).toContain('context_length_exceeded: 40000 > 32768')
  expect(noCompactEnds[0]!.end.error).toContain('retry to continue with a fresh worker')
  expect(noCompactEnds[0]!.answer).toContain('Provider error: context_length_exceeded: 40000 > 32768')
  expect(noCompactEnds[0]!.answer).toContain('contextTokens')
  expect(noCompactEnds[0]!.tokens).toEqual({ input: 900, output: 100 })
  await noCompactAgents.stopAll()

  // 3. Failed compaction (summarize returns error): stops immediately without looping, surfaces both provider & compaction error
  const failCompactSdk = fakeSdk(
    async () => ({ status: 'error', error: 'prompt is too long: 210000 > 200000', usage: { inputTokens: 1000, outputTokens: 50 } }),
    [],
    { summarize: async () => ({ status: 'error', error: 'summary call also exceeded context window', usage: { inputTokens: 150, outputTokens: 10 } }) },
  )
  const failCompactEnds: AgentRunEnd[] = []
  const failCompactAgents = sdkAgents({ sdk: failCompactSdk, model: 'm', onEnd: (_id, e) => void failCompactEnds.push(e), onTool: async () => '', retryDelaysMs: [1] })
  await failCompactAgents.spawn({ kind: 'worker', prompt: 'huge task', name: 'w', description: 'T-3', cwd: '/tmp' })
  await until(() => failCompactEnds.length === 1)
  expect(failCompactSdk.agents[0]!.summarized).toBe(1)
  expect(failCompactSdk.agents[0]!.turns.length).toBe(1)
  expect(failCompactEnds[0]!.end.error).toContain('compaction failed: summary call also exceeded context window')
  expect(failCompactEnds[0]!.end.error).toContain('prompt is too long: 210000 > 200000')
  expect(failCompactEnds[0]!.end.error).toContain('retry to continue with a fresh worker')
  expect(failCompactEnds[0]!.tokens).toEqual({ input: 1150, output: 60 })
  await failCompactAgents.stopAll()

  // 4. Recovery cap: stops after MAX_CONTEXT_RECOVERIES (never retries forever), accumulating all tokens
  const cappedSdk = fakeSdk(
    async () => ({ status: 'error', error: 'maximum context length is 16384 tokens', usage: { inputTokens: 500, outputTokens: 50 } }),
    [],
    { summarize: async () => ({ status: 'finished', result: 'summary', usage: { inputTokens: 100, outputTokens: 20 } }) },
  )
  const cappedEnds: AgentRunEnd[] = []
  const cappedAgents = sdkAgents({ sdk: cappedSdk, model: 'm', onEnd: (_id, e) => void cappedEnds.push(e), onTool: async () => '', retryDelaysMs: [1] })
  await cappedAgents.spawn({ kind: 'worker', prompt: 'endless', name: 'w', description: 'T-4', cwd: '/tmp' })
  await until(() => cappedEnds.length === 1)
  expect(cappedSdk.agents[0]!.summarized).toBe(MAX_CONTEXT_RECOVERIES)
  expect(cappedSdk.agents[0]!.turns.length).toBe(MAX_CONTEXT_RECOVERIES + 1)
  expect(cappedEnds[0]!.end.error).toContain(`context limit after ${MAX_CONTEXT_RECOVERIES} compactions`)
  expect(cappedEnds[0]!.end.error).toContain('maximum context length is 16384 tokens')
  expect(cappedEnds[0]!.tokens).toEqual({ input: 1700, output: 190 })
  await cappedAgents.stopAll()

  // 5. Cancellation during compaction aborts cleanly without sending a continuation turn
  const cancelSdk = fakeSdk(
    async () => ({ status: 'error', error: 'context_length_exceeded', usage: { inputTokens: 400, outputTokens: 40 } }),
    [],
    { summarize: async (_a, { onCancel }) => (await onCancel, { status: 'cancelled' }) },
  )
  const cancelEnds: AgentRunEnd[] = []
  const cancelSteps: SdkStep[] = []
  const cancelAgents = sdkAgents({ sdk: cancelSdk, model: 'm', onEnd: (_id, e) => void cancelEnds.push(e), onTool: async () => '', onStep: (_id, s) => void cancelSteps.push(s) })
  const w = await cancelAgents.spawn({ kind: 'worker', prompt: 'stop while compacting', name: 'w', description: 'T-5', cwd: '/tmp' })
  await until(() => cancelSteps.some(s => s.kind === 'status' && s.text.includes('compacting conversation')))
  await cancelAgents.stop(w.agentId!, 'Stop now')
  await until(() => cancelEnds.length === 1, 2000, 'stop during compaction')
  expect(cancelEnds[0]!.isAborted).toBe(true)
  expect(cancelEnds[0]!.tokens).toEqual({ input: 400, output: 40 })
  expect(cancelSdk.agents[0]!.turns.length).toBe(1)
  await cancelAgents.stopAll()

  // 6. Normal errors preserved: 429 TPM rate limit does not compact; unrelated error fails immediately with exact end.error
  const normalSdk = fakeSdk(async t => {
    if (t.agent.turns[0]!.text.includes('rate limit')) return { status: 'error', error: '429 rate_limit_exceeded: tokens per min (TPM) exceeded' }
    return { status: 'error', error: '401 Unauthorized: bad key' }
  })
  const normalEnds: AgentRunEnd[] = []
  const normalAgents = sdkAgents({ sdk: normalSdk, model: 'm', onEnd: (_id, e) => void normalEnds.push(e), onTool: async () => '', retryDelaysMs: [1] })
  await normalAgents.spawn({ kind: 'worker', prompt: 'rate limit', name: 'w6', description: 'T-6', cwd: '/tmp' })
  await normalAgents.spawn({ kind: 'worker', prompt: 'bad auth', name: 'w7', description: 'T-7', cwd: '/tmp' })
  await until(() => normalEnds.length === 2)
  expect(normalSdk.agents.every(a => a.summarized === 0)).toBe(true)
  expect(normalEnds.find(e => e.end.error?.includes('401 Unauthorized'))?.end.reason).toBe('error')
  await normalAgents.stopAll()
})

// T-1586: the two halves of one 21 s test, split so each run is one end-to-end task and fails for one reason
test('end-to-end board session: a worker that hits the context limit is compacted and goes on, keeping its worktree and tokens, and merges', async () => {
  // worker writes hello.txt, hits context limit, compacts, continues without losing hello.txt, and merges cleanly
  const repoA = await scratchRepo()
  const sdkA = fakeSdk(
    async t => {
      if (!isWorker(t) || t.mode === 'plan') return { status: 'finished', result: 'ok' }
      if (t.agent.turns.length === 1) {
        await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
        return { status: 'error', error: "400 This model's maximum context length is 32768 tokens", usage: { inputTokens: 800, outputTokens: 100 } }
      }
      // Verify the earlier worktree edit survived compaction
      const kept = await readFile(`${t.agent.options.cwd}/hello.txt`, 'utf8')
      expect(kept).toBe('hello from the fake worker\n')
      return { status: 'finished', result: 'Result: done\nDone: Kept hello.txt after compaction and finished.', usage: { inputTokens: 300, outputTokens: 50 } }
    },
    [],
    { summarize: async () => ({ status: 'finished', result: 'Compacted.', usage: { inputTokens: 200, outputTokens: 25 } }) },
  )
  const sA = await openCursorSession({ root: repoA, sdk: sdkA, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-ctx-recover' })
  try {
    await sA.command('symcc-init')
    await sA.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repoA)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 done after compaction')
    const t1 = (await board(repoA)).tasks[0]!
    expect(t1.status).toBe('done')
    expect(await readFile(`${repoA}/hello.txt`, 'utf8')).toBe('hello from the fake worker\n')
    expect(sdkA.agents.find(a => 'ask_owner' in a.tools)!.summarized).toBe(1)
    const t1Parts = JSON.parse(await readFile(`${repoA}/.symcc/tasks/T-0.json`, 'utf8')) as { tasks: Record<string, BoardTask> }
    expect(t1Parts.tasks['T-1']?.runs?.[0]?.agents?.find(a => a.kind === 'worker')?.tokens).toEqual({ input: 1300, output: 175 })
  } finally {
    await sA.close()
    await rm(repoA, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

test('end-to-end board session: with no compaction, a context-limit end is an explicit board failure, and a retry starts a fresh worker on the kept worktree', async () => {
  // compaction unavailable -> explicit board failure with exact provider error, preserved worktree, and safe fresh-worker retry
  const repoB = await scratchRepo()
  let tryNo = 0
  const sdkB = fakeSdk(
    async t => {
      if (!isWorker(t) || t.mode === 'plan') return { status: 'finished', result: 'ok' }
      tryNo++
      if (tryNo === 1) {
        await writeFile(`${t.agent.options.cwd}/hello.txt`, 'hello from the fake worker\n')
        return { status: 'error', error: 'context_length_exceeded: 40000 tokens > 32768 max', usage: { inputTokens: 700, outputTokens: 80 } }
      }
      // Fresh worker on retry inherits the preserved worktree changes from try 1
      const kept = await readFile(`${t.agent.options.cwd}/hello.txt`, 'utf8')
      expect(kept).toBe('hello from the fake worker\n')
      return { status: 'finished', result: 'Result: done\nDone: Continued on retry with preserved worktree.', usage: { inputTokens: 250, outputTokens: 40 } }
    },
    [],
    { summarize: null },
  )
  const sB = await openCursorSession({ root: repoB, sdk: sdkB, pluginRoot: PLUGIN_ROOT, sessionId: 'cursor-ctx-unavailable' })
  try {
    await sB.command('symcc-init')
    await sB.tool('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'a test', origin_by: 'owner', request: 'Say hello' })
    await until(async () => (await board(repoB)).tasks[0]?.status === 'failed', SLOW_MS, 'T-1 failed with explicit context error')
    const failed = (await board(repoB)).tasks[0]!
    expect(failed.note).toContain('context_length_exceeded: 40000 tokens > 32768 max')
    expect(failed.note).toContain('has no compaction')
    expect(failed.note).not.toContain('retries used up or the context limit')
    expect(failed.runs?.[0]?.agents?.find(a => a.kind === 'worker')?.tokens).toEqual({ input: 700, output: 80 })
    expect(failedHow(failed)).toBe('api error')
    const why = whyFailed(failed)
    expect(why).toContain('context_length_exceeded: 40000 tokens > 32768 max')
    expect(why).toContain('retry to continue with a fresh worker')
    expect(why).not.toContain('usage limit')
    expect(failNext(failed)).toContain('Retry to start a fresh try')

    // Retry starts a fresh worker that continues from the preserved worktree and finishes cleanly
    // the task shows failed a moment before its check step has ended; retry answers "again when that ends" until then
    let said = ''
    await until(async () => !(said = await sB.act('T-1', 'merge-now')).includes('when that ends'), SLOW_MS, 'retry accepted')
    expect(said).toContain('queued')
    await until(async () => (await board(repoB)).tasks[0]?.status === 'done', SLOW_MS, 'T-1 done on retry')
    expect(await readFile(`${repoB}/hello.txt`, 'utf8')).toBe('hello from the fake worker\n')
  } finally {
    await sB.close()
    await rm(repoB, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)

