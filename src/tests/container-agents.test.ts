// T-1521: with the board's `container` setting on, a worker, checker or scout starts as a `claude -p` process in a container
// (processAgents + containerRunner), through the host's run, never through host.agents.spawn; with it empty the host starts them.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { withStarts } from './starts'
import { startAgent } from '../engine/app/starts'
import { useName, toolName, S } from '../engine/app/state'
import { NO_LOGIN_TEXT, stopContainerAgents } from '../engine/app/container-agents'
import { containerWorld, claudeEnd } from './container-agents-world'
import { setupProblem, type HostAgentStart } from '../engine/host'
import { ASK_LINE, ASK_TOOL } from '../engine/core/ask'
import { NO_TOOLS_ASK } from '../engine/core/prompts'
import { LEARNED_ASK } from '../engine/core/org-mem'
import { learnedAsk } from '../engine/app/debrief'

const start = (kind: HostAgentStart['kind'], name: string, cwd?: string): HostAgentStart => ({ kind, prompt: `do ${name}`, name, description: name, ...(cwd ? { cwd } : {}) })
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await Promise.resolve()
}

test('T-1521: with container set, a worker, a checker and a scout start in containers through processAgents, not host.agents.spawn', async () => {
  const w = containerWorld({ container: 'fake-image' })
  useName(w.host)
  const ids: string[] = []
  for (const a of [start('worker', 'symcc-worker-T-1', '/repo/.symcc/worktrees/T-1'), start('scout', 'symcc-checker-T-1', '/repo/.symcc/scratch'), start('scout', 'symcc-scout-gaps')]) {
    const r = await withStarts(w.host, startAgent(w.host, a))
    expect(r.agentId?.startsWith('container-')).toBe(true)
    ids.push(r.agentId!)
  }
  expect(w.spawns.length).toBe(0)
  expect(w.runs.length).toBe(3)
  // each is a podman run of the image with the board label, its prompt through a file, and no secret on the line
  for (const run of w.runs) {
    expect(run.argv).toContain('fake-image')
    expect(run.argv).toContain('symcc.root=/repo')
    expect(run.argv.join(' ')).not.toContain('tok')
    expect(run.prompt).toContain('do symcc-')
  }
  // a scout with no folder sees the project, read-only
  expect(w.runs[2]!.argv).toContain('/repo:/repo:ro')
  // listed as running, then completed when claude -p ends with its result
  expect((await w.host.agents.list()).map(a => a.status)).toEqual(['running', 'running', 'running'])
  w.runs[0]!.end(claudeEnd('Wrote it.'))
  await until(() => false)
  await new Promise<void>(r => (globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown }).setTimeout(r, 20))
  const list = await w.host.agents.list()
  expect(list[0]!.status).toBe('completed')
  expect(list[1]!.status).toBe('running')
  await stopContainerAgents()
})

test('T-1521: a stop ends the process and removes its container by name', async () => {
  const w = containerWorld({ container: 'fake-image' })
  useName(w.host)
  const r = await withStarts(w.host, startAgent(w.host, start('worker', 'symcc-worker-T-2', '/repo/.symcc/worktrees/T-2')))
  const name = w.runs[0]!.name
  await w.host.agents.stop(r.agentId!, 'stop')
  expect(w.calls.some(c => c[0] === 'kill')).toBe(true)
  expect(w.rm).toContain(name)
  await stopContainerAgents()
})

test('T-1521: with no login set nothing starts and the owner is told once, in plain words', async () => {
  const w = containerWorld({ container: 'fake-image', login: false })
  useName(w.host)
  for (let i = 0; i < 2; i++) {
    const err = await withStarts(w.host, startAgent(w.host, start('worker', 'symcc-worker-T-3', '/repo/.symcc/worktrees/T-3'))).then(() => '', (e: Error) => e.message)
    expect(err).toBe(NO_LOGIN_TEXT)
  }
  expect(w.runs.length).toBe(0)
  expect(w.spawns.length).toBe(0)
  expect(w.toasts).toEqual([NO_LOGIN_TEXT])
  expect(NO_LOGIN_TEXT).toBe('container is set, but no CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY is set: run claude setup-token and set it, or clear the container setting')
})

test('T-1526: an image that fails the check starts nothing, the owner is told once, and the check ran once', async () => {
  const w = containerWorld({ container: 'fake-image', check: 'bad claude\nbad root\ndone\n' })
  useName(w.host)
  const text = "the container image fake-image can't be used: claude is missing; it runs as root"
  for (let i = 0; i < 2; i++) {
    const err = await withStarts(w.host, startAgent(w.host, start('worker', 'symcc-worker-T-5', '/repo/.symcc/worktrees/T-5'))).then(() => '', (e: Error) => e.message)
    expect(err).toBe(text)
  }
  expect(w.runs.length).toBe(0)
  expect(w.toasts).toEqual([text])
  expect(w.checks.length).toBe(1)
  expect(w.checks[0]!).toContain('claude --version')
})

test('T-1521: with container empty the host starts the agent as before', async () => {
  const w = containerWorld()
  useName(w.host)
  const r = await withStarts(w.host, startAgent(w.host, start('worker', 'symcc-worker-T-4', '/repo/.symcc/worktrees/T-4')))
  expect(r.agentId).toBe('agent-1')
  expect(w.spawns.length).toBe(1)
  expect(w.runs.length).toBe(0)
})

test("T-1543: a container agent's prompt asks with words, not this host's ask tool, and the main prompt carries the Learned ask", async () => {
  const w = containerWorld({ container: 'fake-image' })
  useName(w.host)
  const hostAsk = toolName(ASK_TOOL)
  const prompt = `Do T-7.\n${ASK_LINE(hostAsk)}\n`
  await withStarts(w.host, startAgent(w.host, { ...start('worker', 'symcc-worker-T-7', '/repo/.symcc/worktrees/T-7'), prompt }))
  expect(w.runs.length).toBe(1)
  expect(w.runs[0]!.prompt).not.toContain(hostAsk)
  expect(w.runs[0]!.prompt).toContain(NO_TOOLS_ASK)
  // claude -p can't be continued, so no debrief comes after the hand-back: the ask goes in the main prompt
  w.host.agents.followUp ??= async () => undefined
  expect(learnedAsk(w.host)).toBe(LEARNED_ASK)
  S.container = ''
  expect(learnedAsk(w.host)).toBe('')
  await stopContainerAgents()
})

test('T-1543: the image check runs before the start fetches its commands, and a setup problem is marked as one', async () => {
  const w = containerWorld({ container: 'fake-image' })
  useName(w.host)
  await withStarts(w.host, startAgent(w.host, start('worker', 'symcc-worker-T-8', '/repo/.symcc/worktrees/T-8')))
  const at = (f: (c: string[]) => boolean) => w.calls.findIndex(f)
  const checked = at(c => c.at(-2) === 'sh' && c.at(-1) === '-s')
  expect(checked >= 0).toBe(true)
  // the start's own git calls (its folder's .git) come after the check, so a slow check can't outlast their answers
  expect(at(c => c[0] === 'git') > checked).toBe(true)
  await stopContainerAgents()
  const no = containerWorld({ container: 'fake-image', login: false })
  useName(no.host)
  const err = await withStarts(no.host, startAgent(no.host, start('worker', 'symcc-worker-T-9', '/repo/.symcc/worktrees/T-9'))).then(() => null, (e: Error) => e)
  expect(setupProblem(err)).toBe(true)
})
