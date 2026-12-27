// Claude's agents behind the host's Sdk (src/hosts/vscode/claude-agent.ts), with a fake of the Claude Agent SDK: the options of
// query(), a turn's messages as steps, its tokens and cost, steering, stopping, plan mode, the key and the CLI, the hook.
// Run with `npx -y bun test ./tests/claude-agent.spec.ts` in src/hosts/vscode/.
import { test, expect } from 'bun:test'
import { CLAUDE_ALWAYS_OFF, NO_KEY, claudeCli, claudeSdk, claudeTools, hookOf, type ClaudeMessage, type ClaudeModule, type ClaudeOptions, type ClaudeQuery, type ClaudeUserMessage } from '../claude-agent'
import { claudeAsCopilot } from '../guard'
import { runEnd } from '../agents'
import type { SdkAgentOptions, SdkStep } from '../sdk'
import { until } from './fake-sdk'

/** What the fake does with each message in: the messages it sends out (`out`), as the CLI would. */
type Script = (m: ClaudeUserMessage, out: (m: ClaudeMessage) => void, q: FakeQuery) => void | Promise<void>
type FakeQuery = ClaudeQuery & { options: ClaudeOptions; got: ClaudeUserMessage[]; calls: string[] }

function fakeClaude(script: Script, onDisk: string[] = []) {
  const queries: FakeQuery[] = []
  const mod: ClaudeModule = {
    getSessionInfo: async (id, o) => (onDisk.includes(id) ? { sessionId: id, dir: o?.dir } : undefined),
    query({ prompt, options }) {
      const queue: ClaudeMessage[] = []
      let wake: (() => void) | undefined
      let done = false
      const out = (m: ClaudeMessage) => {
        queue.push(m)
        wake?.()
      }
      const q: FakeQuery = {
        options,
        got: [],
        calls: [],
        async interrupt() {
          q.calls.push('interrupt')
          out({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0, usage: {} })
        },
        async setPermissionMode(mode) {
          q.calls.push(`mode ${mode}`)
        },
        async setModel(model) {
          q.calls.push(`model ${model ?? 'default'}`)
        },
        close() {
          q.calls.push('close')
          done = true
          wake?.()
        },
        async *[Symbol.asyncIterator]() {
          for (;;) {
            if (queue.length) yield queue.shift()!
            else if (done) return
            else await new Promise<void>(r => (wake = r))
          }
        },
      }
      void (async () => {
        for await (const m of prompt) {
          q.got.push(m)
          await script(m, out, q)
        }
      })()
      queries.push(q)
      return q
    },
    createSdkMcpServer: o => ({ server: o.name, tools: o.tools }),
    tool: (name, description, shape, handler) => ({ name, description, shape, handler }),
  }
  const zod = { z: { fromJSONSchema: (s: unknown) => ({ shape: { from: s } }) } }
  return { queries, load: async () => ({ sdk: mod, zod }) }
}

const textOf = (m: ClaudeUserMessage) => (typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content))
const result = (cost: number, models: Record<string, Record<string, number>>, extra: Record<string, unknown> = {}): ClaudeMessage => ({ type: 'result', subtype: 'success', result: 'done', total_cost_usd: cost, modelUsage: models, ...extra })

const worker = (over: Partial<SdkAgentOptions> = {}): SdkAgentOptions => ({
  model: 'default',
  cwd: '/w/T-1',
  tools: { ask_owner: { description: 'Ask the owner', inputSchema: { type: 'object' }, execute: async () => 'asked' } },
  allowedTools: ['read', 'grep', 'shell', 'edit'],
  disallowedTools: ['task'],
  ...over,
})

const sdkWith = (f: ReturnType<typeof fakeClaude>, env: Record<string, string | undefined> = {}) => claudeSdk({ load: f.load, key: () => 'sk-ant-test', cli: () => '/bin/claude', env })

test("a worker's built-in tools are its allowed ones in Claude's names, less the off ones; with no list it gets Claude's own, less those", () => {
  const w = claudeTools({ allowedTools: ['read', 'shell', 'edit', 'task', 'ls'], disallowedTools: ['task'] })
  expect(w.tools).toEqual(['Read', 'Bash', 'BashOutput', 'KillShell', 'TaskOutput', 'TaskStop', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
  expect(w.disallowedTools).toContain('Agent')
  expect(w.disallowedTools).toContain('AskUserQuestion')
  const lead = claudeTools({ disallowedTools: [] })
  expect(lead.tools).toEqual({ type: 'preset', preset: 'claude_code' })
  expect(lead.disallowedTools).toEqual(CLAUDE_ALWAYS_OFF)
})

test("query() runs the owner's claude on the API key in the agent's folder, with symcc's tools as the in-process server symcc, allowed without asking", async () => {
  const f = fakeClaude(() => {})
  const sdk = claudeSdk({ load: f.load, key: () => ' sk-ant-test ', cli: () => '/bin/claude', env: { PATH: '/bin', ANTHROPIC_API_KEY: 'old' }, guard: () => async () => undefined })
  expect(sdk.name).toBe('Claude')
  expect((await sdk.models!()).map(m => m.id)).toEqual(['default', 'opus', 'sonnet', 'haiku'])
  const a = await sdk.create(worker({ guard: async () => undefined }))
  const o = f.queries[0]!.options
  expect(o.cwd).toBe('/w/T-1')
  expect('model' in o).toBe(false)
  expect(o.sessionId).toBe(a.id)
  expect(o.allowedTools).toEqual(['mcp__symcc__ask_owner'])
  expect(o.settingSources).toEqual([])
  expect(o.pathToClaudeCodeExecutable).toBe('/bin/claude')
  expect(o.env).toEqual({ PATH: '/bin', ANTHROPIC_API_KEY: 'sk-ant-test' })
  expect(o.permissionMode).toBe('bypassPermissions')
  expect(o.hooks?.PreToolUse.length).toBe(1)
  const server = o.mcpServers.symcc as { server: string; tools: { name: string; shape: unknown; handler: (a: Record<string, unknown>) => Promise<unknown> }[] }
  expect(server.server).toBe('symcc')
  expect(server.tools[0]!.name).toBe('ask_owner')
  expect(server.tools[0]!.shape).toEqual({ from: { type: 'object' } })
  expect(await server.tools[0]!.handler({})).toEqual({ content: [{ type: 'text', text: 'asked' }] })
  await sdk.create(worker({ model: 'opus', settings: ['project'] }))
  expect(f.queries[1]!.options.model).toBe('opus')
  expect(f.queries[1]!.options.settingSources).toEqual(['project'])
  expect(f.queries[1]!.options.hooks).toBeUndefined()
})

test('no API key or no claude CLI: create says what to do, and the next try with them works', async () => {
  const f = fakeClaude(() => {})
  let key: string | undefined
  let cli: string | undefined
  const sdk = claudeSdk({ load: f.load, key: () => key, cli: () => cli, env: {} })
  const fails = async () => {
    try {
      await sdk.create(worker())
      return 'no error'
    } catch (e) {
      return (e as Error).message
    }
  }
  expect(await fails()).toBe(NO_KEY)
  key = 'sk-ant-test'
  expect(await fails()).toContain('found none. Install Claude Code')
  cli = '/bin/claude'
  expect(await fails()).toBe('no error')
  expect(claudeCli({ CLAUDE_CLI_PATH: '/x/claude' })).toBe('/x/claude')
  expect(claudeCli({ PATH: '/a:/b', HOME: '/h' }, p => p === '/b/claude', p => `${p}!`)).toBe('/b/claude!')
  expect(claudeCli({ PATH: '', HOME: '/h' }, () => false)).toBeUndefined()
})

test("a turn's messages are its steps once each, its tool calls run then end, and its tokens and cost are its own, cache tokens in its input", async () => {
  let turnNo = 0
  const f = fakeClaude((m, out) => {
    turnNo++
    if (turnNo === 1) {
      out({ type: 'system', subtype: 'init' })
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } })
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } })
      out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'x' } }] } })
      out({ type: 'assistant', parent_tool_use_id: 't9', message: { content: [{ type: 'text', text: 'a subagent' }] } })
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a b' }, { type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'no such file' }] } })
      out(result(0.5, { opus: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 20 } }))
    } else out(result(0.75, { opus: { inputTokens: 13, outputTokens: 9, cacheReadInputTokens: 150, cacheCreationInputTokens: 20 }, haiku: { inputTokens: 1, outputTokens: 1 } }, { result: textOf(m) }))
  })
  const a = await sdkWith(f).create(worker())
  const steps: SdkStep[] = []
  const r1 = await (await a.send('hi', { onStep: s => steps.push(s) })).wait()
  expect(steps.slice(1)).toEqual([
    { kind: 'text', text: 'Hel' },
    { kind: 'text', text: 'lo' },
    { kind: 'tool', tool: 'Bash', callId: 't1', status: 'running', text: steps[3]!.text },
    { kind: 'tool', tool: 'Read', callId: 't2', status: 'running', text: steps[4]!.text },
    { kind: 'tool', tool: 'Bash', callId: 't1', status: 'completed', text: steps[3]!.text },
    { kind: 'tool', tool: 'Read', callId: 't2', status: 'error', text: `${steps[4]!.text} → no such file` },
  ])
  expect(steps[3]!.text).toContain('ls')
  expect(r1).toEqual({ status: 'finished', result: 'done', usage: { inputTokens: 130, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 20 }, cost: 0.5 })
  const r2 = await (await a.send('again')).wait()
  expect(r2.usage).toEqual({ inputTokens: 54, outputTokens: 5, cacheReadTokens: 50, cacheWriteTokens: 0 })
  expect(r2.cost).toBe(0.25)
  expect(r2.result).toBe('again')
  expect(runEnd(r2, false, 'Claude').cost).toBe(0.25)
})

test('a message steered in while the turn runs goes to it now; the turn ends at the result after the queued one, and a steer after its end is a new turn', async () => {
  let release!: () => void
  const held = new Promise<void>(r => (release = r))
  const f = fakeClaude(async (m, out) => {
    if (textOf(m) === 'first') {
      await held
      out(result(0.1, {}, { queued_turn_count: 1 }))
    } else out(result(0.2, {}, { result: 'took it' }))
  })
  const a = await sdkWith(f).create(worker())
  const run = await a.send('first')
  expect(await run.steer!('also this')).toBe('complete_delivered')
  release()
  const r = await run.wait()
  expect(r.result).toBe('took it')
  expect(f.queries[0]!.got.map(m => [textOf(m), m.priority])).toEqual([['first', undefined], ['also this', 'now']])
  expect(await run.steer!('late')).toBe('revert_to_followup')
})

test('stopping a turn interrupts the query and the turn ends cancelled; the next turn still runs', async () => {
  const f = fakeClaude((m, out) => {
    if (textOf(m) !== 'wait') out(result(0, {}, { result: 'ok' }))
  })
  const a = await sdkWith(f).create(worker())
  const run = await a.send('wait')
  await run.cancel()
  const r = await run.wait()
  expect(r.status).toBe('cancelled')
  expect(runEnd(r, false, 'Claude').isAborted).toBe(true)
  expect(f.queries[0]!.calls).toEqual(['interrupt'])
  expect((await (await a.send('go on')).wait()).status).toBe('finished')
})

test("a plan turn switches the query to plan mode and back, a turn on another model sets it, and an error result is the turn's error", async () => {
  const f = fakeClaude((m, out) => out(textOf(m) === 'boom' ? { type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['too many turns'] } : result(0, {})))
  const a = await sdkWith(f).create(worker())
  await (await a.send('plan it', { mode: 'plan' })).wait()
  await (await a.send('do it', { model: { id: 'sonnet' } })).wait()
  await (await a.send('back', { model: { id: 'default' } })).wait()
  expect(f.queries[0]!.calls).toEqual(['mode plan', 'model sonnet', 'mode bypassPermissions', 'model default'])
  const r = await (await a.send('boom')).wait()
  expect([r.status, r.error]).toEqual(['error', 'too many turns'])
  expect(runEnd(r, false, 'Claude').end).toEqual({ reason: 'error', error: 'too many turns' })
})

test('when the query ends, the running turn ends with an error and the next send says so', async () => {
  const f = fakeClaude((m, out, q) => q.close!())
  const a = await sdkWith(f).create(worker())
  const r = await (await a.send('hi')).wait()
  expect([r.status, r.error]).toEqual(['error', 'the Claude agent stopped'])
  let said = ''
  await a.send('again').catch(e => (said = (e as Error).message))
  expect(said).toBe('the Claude agent stopped')
  await a.close()
  await until(() => f.queries[0]!.calls.includes('close'), 1000, 'the close')
})

test("symcc's guard is the PreToolUse hook: a refusal denies the call with its reason, new arguments are its updated input", async () => {
  const hook = hookOf(async call => (call.toolName === 'Write' ? { deny: 'outside your files' } : call.toolName === 'Bash' ? { args: { command: 'cd x && ls' } } : undefined))
  const signal = new AbortController().signal
  expect(await hook({ tool_name: 'Write', tool_input: {} }, 'u1', { signal })).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'outside your files' } })
  expect(await hook({ tool_name: 'Bash', tool_input: { command: 'ls' } }, 'u2', { signal })).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'cd x && ls' } } })
  expect(await hook({ tool_name: 'Read', tool_input: {} }, 'u3', { signal })).toEqual({})
})

test("Claude's tool calls in Copilot's words, as symcc's guard judges them", () => {
  expect(claudeAsCopilot({ toolName: 'Bash', toolArgs: { command: 'ls', description: 'd' } })).toEqual({ toolName: 'bash', toolArgs: { command: 'ls', description: 'd' } })
  expect(claudeAsCopilot({ toolName: 'MultiEdit', toolArgs: { file_path: '/w/a.ts', edits: [] } })).toEqual({ toolName: 'edit', toolArgs: { path: '/w/a.ts' } })
  expect(claudeAsCopilot({ toolName: 'NotebookEdit', toolArgs: { notebook_path: '/w/n.ipynb' } })).toEqual({ toolName: 'edit', toolArgs: { path: '/w/n.ipynb' } })
  expect(claudeAsCopilot({ toolName: 'Grep', toolArgs: { pattern: 'x' } })).toEqual({ toolName: 'view', toolArgs: {} })
  expect(claudeAsCopilot({ toolName: 'mcp__symcc__ask_owner', toolArgs: { question: 'q' } })).toEqual({ toolName: 'ask_owner', toolArgs: { question: 'q' } })
  expect(claudeAsCopilot({ toolName: 'Skill', toolArgs: {} })).toEqual({ toolName: 'Skill', toolArgs: {} })
})

test('T-2065: an agent asked to resume a saved conversation on disk goes on with it (resume, no new session id); one not on disk is refused before the CLI starts', async () => {
  const f = fakeClaude(() => {}, ['saved-1'])
  const sdk = sdkWith(f)
  const a = await sdk.create(worker({ resume: 'saved-1' }))
  expect(a.id).toBe('saved-1')
  expect(a.resumed).toBe(true)
  expect(f.queries[0]!.options.resume).toBe('saved-1')
  expect('sessionId' in f.queries[0]!.options).toBe(false)
  expect(await sdk.create(worker({ resume: 'gone-2' })).then(() => '', (err: Error) => err.message)).toMatch('no saved Claude conversation gone-2')
  expect(f.queries.length).toBe(1)
  const fresh = await sdk.create(worker())
  expect(fresh.resumed).toBe(undefined)
  expect(f.queries[1]!.options.sessionId).toBe(fresh.id)
  expect('resume' in f.queries[1]!.options).toBe(false)
  await a.close()
  await fresh.close()
})
