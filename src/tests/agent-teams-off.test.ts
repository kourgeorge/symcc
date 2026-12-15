// T-1264: claudeAgents turns CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS off around its own agent starts.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { claudeAgents } from '../hosts/claude/host'
import type { HostAgentStart } from '../engine/host'

const NAME = 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS'

function fake$(initial: string | undefined, opts: { deny?: boolean; throws?: boolean } = {}) {
  let value = initial
  const sets: (string | undefined)[] = []
  const seen: (string | undefined)[] = []
  const $ = {
    env: {
      get: async (n: string) => (n === NAME ? value : undefined),
      set: async (n: string, v: string) => {
        sets.push(v)
        if (opts.deny) return { deny: 'managed' }
        if (n === NAME) value = v
        return {}
      },
    },
    agent: {
      spawn: async () => {
        seen.push(value)
        if (opts.throws) throw new Error('boom')
        return { agentId: 'a1' }
      },
      list: async () => [],
    },
    tool: { call: async () => ({ result: 'ran' }) },
  }
  return { $: $ as never, sets, seen, value: () => value }
}

const start: HostAgentStart = { kind: 'worker', prompt: 'p', name: 'symcc-T-1', description: 'd' }
const runs: [string, (a: ReturnType<typeof claudeAgents>) => Promise<unknown>][] = [
  ['spawn', a => a.spawn(start)],
  ['startTrigger', a => a.startTrigger!()],
]

for (const [label, run] of runs) {
  test(`T-1264 ${label}: with teams on, the variable is "0" during the start and "1" after`, async () => {
    const f = fake$('1')
    await run(claudeAgents(f.$))
    expect(f.seen).toEqual(['0'])
    expect(f.value()).toBe('1')
  })

  test(`T-1264 ${label}: the old value comes back when the start throws`, async () => {
    const f = fake$('1', { throws: true })
    await run(claudeAgents(f.$)).catch(() => {})
    expect(f.seen).toEqual(['0'])
    expect(f.value()).toBe('1')
  })

  test(`T-1264 ${label}: unset or "0": env.set is not called`, async () => {
    for (const v of [undefined, '0']) {
      const f = fake$(v)
      await run(claudeAgents(f.$))
      expect(f.sets).toEqual([])
    }
  })

  test(`T-1264 ${label}: a deny from env.set does not stop the start`, async () => {
    const f = fake$('1', { deny: true })
    await run(claudeAgents(f.$))
    expect(f.seen).toEqual(['1'])
  })
}
