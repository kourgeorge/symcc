// The Cursor SDK behind the host's Sdk (src/hosts/vscode/sdk.ts), with a fake of its module: an agent with symcc's guard has
// it asked before each shell command and file write, the board hears when the SDK ran one without asking, and a call
// that failed shows as failed.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { STREAM_END_MS, cursorSdk, providerGuards, type ShellCore, type SdkStep, type SdkToolCall, type SdkToolGuard, type SdkToolVerdict } from '../sdk'

type Guards = ReturnType<typeof providerGuards>
type Message = Record<string, unknown>

/** Agent.create's options, as far as the tests read them. */
type Created = { model: { id: string }; local: { cwd: string; resourceProviderOptions?: Guards }; disallowedTools: string[]; tools?: string[] }

/**
 * A fake of the SDK's module: Agent.create keeps its options, and each turn first does what `turn` does with the
 * agent's options, as the SDK would while it runs (ask the guard, or not), then streams the messages it answers. A
 * turn's wait ends once its stream was read.
 */
function fakeCursor(turn: (local: Created['local']) => Promise<Message[]> = async () => []) {
  const made: Created[] = []
  const Agent = {
    async create(options: Created) {
      made.push(options)
      return {
        agentId: `agent-${made.length}`,
        async send() {
          const messages = await turn(options.local)
          let read!: () => void
          const streamed = new Promise<void>(r => (read = r))
          return {
            supports: (what: string) => what === 'stream',
            async *stream() {
              yield* messages
              read()
            },
            cancel: async () => undefined,
            async wait() {
              await streamed
              return { status: 'finished', result: 'ok' }
            },
          }
        },
        [Symbol.asyncDispose]: async () => undefined,
      }
    },
  }
  return { made, sdk: cursorSdk({ env: {}, load: async () => ({ Agent }) as never }) }
}

/** The SDK's inner shell: it keeps each command it runs, and yields a start, some output and the exit. */
function innerShell() {
  const ran: { ctx: unknown; args: unknown }[] = []
  const core: ShellCore = {
    async *execute(ctx, args) {
      ran.push({ ctx, args })
      yield { type: 'start' }
      yield { type: 'stdout', data: 'hi\n' }
      yield { type: 'exit', code: 0, aborted: false, localExecutionTimeMs: 5 }
    },
    getCwd: (...a) => `cwd ${a.join(' ')}`,
    getWorkspacePath: (...a) => `workspace with ${a.length} arguments`,
  }
  return { core, ran }
}

/** Everything a shell command yields. */
async function events(it: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = []
  for await (const e of it) out.push(e)
  return out
}

/** What a refused command yields: the reason as its error output, and exit code 1. */
const refusedEvents = (why: string) => [{ type: 'stderr', data: `${why}\n` }, { type: 'exit', code: 1, aborted: false, localExecutionTimeMs: 0 }]

test("only an agent with symcc's guard gets the shell wrapper and the write guard in the SDK's resourceProviderOptions, and cursorSdk's guard is the Sdk's", async () => {
  const { made, sdk } = fakeCursor()
  await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: ['task'], allowedTools: ['shell', 'edit'], guard: async () => undefined })
  await sdk.create({ model: 'composer-2.5', cwd: '/p', tools: {}, disallowedTools: ['task'] })
  expect(Object.keys(made[0]!.local.resourceProviderOptions ?? {}).sort()).toEqual(['shellCoreWrapper', 'writeFileMutationGuard'])
  expect([made[0]!.local.cwd, made[0]!.tools]).toEqual(['/w', ['shell', 'edit']])
  expect(made[1]!.local.resourceProviderOptions).toBe(undefined)
  expect(sdk.guard).toBe(undefined)
  const guard = () => async () => undefined
  expect(cursorSdk({ guard }).guard).toBe(guard)
})

test("a shell command runs only after symcc's guard: a refused one yields its reason and exit code 1 and never runs, an allowed one runs as it is, changed arguments run instead, and a guard that throws refuses it", async () => {
  const calls: SdkToolCall[] = []
  let verdict = async (): Promise<SdkToolVerdict> => undefined
  const asked = { shell: 0, edit: 0 }
  const { core, ran } = innerShell()
  const shell = providerGuards(async c => (calls.push(c), verdict()), asked).shellCoreWrapper(core)
  const ctx = { requestId: 'r1' }
  const args = { command: 'ls', workingDirectory: '/w', toolCallId: 'c1', conversationId: 'v1', pipeStdin: false }

  // a plain object with the shell's three members, so the SDK's own { ...core, execute } keeps them
  expect(Object.keys({ ...shell }).sort()).toEqual(['execute', 'getCwd', 'getWorkspacePath'])
  expect([shell.getCwd('v1'), shell.getWorkspacePath()]).toEqual(['cwd v1', 'workspace with 0 arguments'])

  verdict = async () => ({ deny: 'Refused: not in your folder' })
  expect(await events(shell.execute(ctx, args))).toEqual(refusedEvents('Refused: not in your folder'))
  expect(ran.length).toBe(0)

  verdict = async () => undefined
  expect(await events(shell.execute(ctx, args))).toEqual([{ type: 'start' }, { type: 'stdout', data: 'hi\n' }, { type: 'exit', code: 0, aborted: false, localExecutionTimeMs: 5 }])
  expect(ran[0]!.ctx).toBe(ctx)
  expect(ran[0]!.args).toBe(args)

  verdict = async () => ({ args: { command: 'sandbox ls', workingDirectory: '/w/sub' } })
  await events(shell.execute(ctx, args))
  expect(ran[1]!.args).toEqual({ ...args, command: 'sandbox ls', workingDirectory: '/w/sub' })
  verdict = async () => ({ args: { command: 'sandbox ls', workingDirectory: 7 } })
  await events(shell.execute(ctx, args))
  expect(ran[2]!.args).toEqual({ ...args, command: 'sandbox ls' })

  verdict = async () => {
    throw new Error('the board is unreadable')
  }
  expect(await events(shell.execute(ctx, args))).toEqual(refusedEvents("Refused: symcc couldn't check this command (the board is unreadable)."))
  expect(ran.length).toBe(3)

  expect(calls[0]).toEqual({ toolName: 'shell', toolArgs: { command: 'ls', workingDirectory: '/w' } })
  expect([calls.length, asked.shell, asked.edit]).toEqual([5, 5, 0])
})

test("a file is written only after symcc's guard: a refused write throws its reason and writes nothing, an allowed one writes once, and a guard that throws or wants the write changed refuses it", async () => {
  const calls: SdkToolCall[] = []
  let verdict = async (): Promise<SdkToolVerdict> => undefined
  const asked = { shell: 0, edit: 0 }
  const guard = providerGuards(async c => (calls.push(c), verdict()), asked).writeFileMutationGuard
  let writes = 0
  const write = async () => (writes++, 'written')
  const outcome = (p: Promise<unknown>) => p.then(v => `wrote: ${String(v)}`, (err: Error) => `threw: ${err.message}`)

  verdict = async () => ({ deny: "Refused: notes.txt is outside this task's files" })
  expect(await outcome(guard.runExclusive('/w/notes.txt', write))).toBe("threw: Refused: notes.txt is outside this task's files")
  expect(writes).toBe(0)

  verdict = async () => undefined
  expect(await outcome(guard.runExclusive('/w/hello.txt', write))).toBe('wrote: written')
  expect(writes).toBe(1)

  verdict = async () => {
    throw new Error('the board is unreadable')
  }
  expect(await outcome(guard.runExclusive('/w/hello.txt', write))).toBe("threw: Refused: symcc couldn't check this file write (the board is unreadable).")
  expect(writes).toBe(1)

  // a write can't be changed, only refused: changed arguments refuse it
  verdict = async () => ({ args: { path: '/w/other.txt' } })
  expect(await outcome(guard.runExclusive('/w/hello.txt', write))).toBe("threw: Refused: symcc can't change what this file write does, so it doesn't run.")
  expect(writes).toBe(1)

  expect(calls[0]).toEqual({ toolName: 'edit', toolArgs: { path: '/w/notes.txt' } })
  expect([asked.shell, asked.edit]).toEqual([0, 4])
})

test("the board hears once when the SDK ran an agent's shell command or wrote a file without asking symcc's guard, and never for calls it asked about or that didn't run", async () => {
  const { core } = innerShell()
  // symcc's guard here refuses rm and lets the rest run
  const guard: SdkToolGuard = async c => ((c.toolArgs as { command?: string }).command?.startsWith('rm') ? { deny: 'Refused: not that' } : undefined)
  const done = (name: 'shell' | 'edit', id: string, result: unknown): Message => ({ type: 'tool_call', name, call_id: id, status: 'completed', args: name === 'shell' ? { command: 'ls' } : { path: '/w/a.txt' }, result })
  const ran = (exitCode = 0) => ({ status: 'success', value: { exitCode, stdout: '', stderr: '' } })
  const wrote = { status: 'success', value: { linesAdded: 1 } }
  const command = (g: Guards, text: string) => events(g.shellCoreWrapper(core).execute({}, { command: text, workingDirectory: '/w' }))
  /** The board's notes after one turn of an agent made with `guard` (or with none). */
  const notes = async (turn: (g: Guards) => Promise<Message[]>, guarded = true): Promise<string[]> => {
    const { sdk } = fakeCursor(local => turn(local.resourceProviderOptions!))
    const agent = await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [], ...(guarded ? { guard } : {}) })
    const steps: SdkStep[] = []
    await (await agent.send('go', { onStep: s => void steps.push(s) })).wait()
    return steps.flatMap(s => (s.kind === 'status' ? [s.text] : []))
  }

  // asked about one command, ran three: one note, not one per command
  const shell = await notes(async g => (await command(g, 'ls'), [done('shell', 'c1', ran()), done('shell', 'c2', ran()), done('shell', 'c3', ran())]))
  expect(shell.length).toBe(1)
  expect(shell[0]).toContain("symcc's check did not run before this agent's shell command: the Cursor SDK seems to have changed.")
  expect(shell[0]).toContain('still checked when its turn ends and at the merge')
  const edit = await notes(async () => [done('edit', 'e1', wrote)])
  expect(edit.length).toBe(1)
  expect(edit[0]).toContain("symcc's check did not run before this agent's file write")

  // each command and write asked about, a refused command too (it ran as far as the SDK knows, with exit code 1); the
  // stream tells of one call's end twice (a real run did): it counts once
  const checked = async (g: Guards) => {
    await command(g, 'ls')
    await command(g, 'rm check.sh')
    await g.writeFileMutationGuard.runExclusive('/w/a.txt', async () => undefined)
    return [done('shell', 'c1', ran()), done('shell', 'c2', ran(1)), done('shell', 'c1', ran()), done('edit', 'e1', wrote), done('edit', 'e1', wrote)]
  }
  expect(await notes(checked)).toEqual([])

  // calls that didn't run, none of them asked about: a refused write, a command that failed to start, unfinished calls
  const notRun = async () => [
    done('edit', 'e1', { status: 'error', error: { message: "Refused: a.txt is outside this task's files" } }),
    done('shell', 'c1', { status: 'error', error: { message: 'the command could not start' } }),
    { type: 'tool_call', name: 'shell', call_id: 'c2', status: 'running', args: { command: 'ls' } },
    { type: 'tool_call', name: 'edit', call_id: 'e2', status: 'error', args: { path: '/w/a.txt' } },
  ]
  expect(await notes(notRun)).toEqual([])

  // an agent with no guard isn't watched
  expect(await notes(async () => [done('shell', 'c1', ran()), done('edit', 'e1', wrote)], false)).toEqual([])
})

test("T-4: a run ends after the rest of its stream, though the SDK ends it first: the turn's last words are its steps before its end, not the next turn's; a stream that doesn't end holds the end up only a moment", async () => {
  /** An SDK whose run ends at once while its stream still yields `messages`, one every 20 ms, and then ends or not. */
  const lateStream = (messages: Message[], ends: boolean) => {
    const Agent = {
      async create() {
        return {
          agentId: 'agent-1',
          async send() {
            return {
              supports: (what: string) => what === 'stream',
              async *stream() {
                for (const m of messages) {
                  await new Promise(r => setTimeout(r, 20))
                  yield m
                }
                if (!ends) await new Promise(() => undefined)
              },
              cancel: async () => undefined,
              wait: async () => ({ status: 'finished', result: 'All done.' }),
            }
          },
          [Symbol.asyncDispose]: async () => undefined,
        }
      },
    }
    return cursorSdk({ env: {}, load: async () => ({ Agent }) as never })
  }
  const said = (text: string): Message => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  const turn = async (messages: Message[], ends: boolean) => {
    const steps: SdkStep[] = []
    const agent = await lateStream(messages, ends).create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
    const r = await (await agent.send('go', { onStep: s => void steps.push(s) })).wait()
    return { r, steps }
  }

  const done = await turn([said('All '), said('done.')], true)
  expect(done.r.result).toBe('All done.')
  expect(done.steps).toEqual([
    { kind: 'text', text: 'All ' },
    { kind: 'text', text: 'done.' },
  ])

  const t0 = Date.now()
  const hung = await turn([said('Hi')], false)
  expect(hung.steps).toEqual([{ kind: 'text', text: 'Hi' }])
  expect(STREAM_END_MS + 500).toBeGreaterThan(Date.now() - t0)
})

test("the Cursor API key the owner keeps in the editor goes to each agent and to the model list as the SDK's apiKey; with none, the SDK signs in as before", async () => {
  const made: { apiKey?: string }[] = []
  const listed: unknown[] = []
  const Agent = {
    async create(options: { apiKey?: string }) {
      made.push(options)
      return { agentId: `agent-${made.length}`, [Symbol.asyncDispose]: async () => undefined }
    },
  }
  const Cursor = { models: { list: async (...a: unknown[]) => (listed.push(a), [{ id: 'composer-2.5', displayName: 'Composer 2.5' }]) } }
  let key: string | undefined = 'crsr_0123456789abcdef'
  const sdk = cursorSdk({ env: {}, load: async () => ({ Agent, Cursor }) as never, key: () => key })
  await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  expect((await sdk.models!()).map(m => m.id)).toEqual(['composer-2.5'])
  key = undefined
  await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  await sdk.models!()
  expect(made.map(m => m.apiKey)).toEqual(['crsr_0123456789abcdef', undefined])
  expect('apiKey' in made[1]!).toBe(false)
  expect(listed).toEqual([[{ apiKey: 'crsr_0123456789abcdef' }], []])
})

test('a tool call that failed shows as failed with the reason, though the SDK ends it as completed: a refused or failed file write, a command that exited with an error', async () => {
  const call = (name: string, id: string, status: string, args: unknown, result?: unknown): Message => ({ type: 'tool_call', name, call_id: id, status, args, ...(result === undefined ? {} : { result }) })
  const exit = (exitCode: number, stderr = '') => ({ status: 'success', value: { exitCode, signal: '', stdout: '', stderr, executionTime: 5 } })
  const { sdk } = fakeCursor(async () => [
    call('edit', 'e1', 'running', { path: '/w/notes.txt' }),
    call('edit', 'e1', 'completed', { path: '/w/notes.txt' }, { status: 'error', error: { message: "Refused: notes.txt is outside this task's files", path: '' } }),
    call('shell', 'c1', 'completed', { command: 'echo x > /p/a.txt' }, exit(1, "\nRefused: /p/a.txt is in the owner's copy\nUse your own folder.\n")),
    call('shell', 'c2', 'completed', { command: 'grep -c zzz a.txt' }, exit(1)),
    call('shell', 'c3', 'completed', { command: 'ls' }, exit(0, 'a warning\n')),
    call('edit', 'e2', 'completed', { path: '/w/hello.txt' }, { status: 'success', value: { linesAdded: 1 } }),
    call('read', 'r1', 'error', { path: '/w/gone.txt' }, 'no such file'),
    call('read', 'r2', 'error', { path: '/w/gone.txt' }),
  ])
  const agent = await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  const steps: SdkStep[] = []
  await (await agent.send('go', { onStep: s => void steps.push(s) })).wait()
  expect(steps.map(s => `${s.tool} ${s.callId} ${s.status}: ${s.text}`)).toEqual([
    'edit e1 running: /w/notes.txt',
    "edit e1 error: /w/notes.txt → Refused: notes.txt is outside this task's files",
    "shell c1 error: echo x > /p/a.txt → exit 1: Refused: /p/a.txt is in the owner's copy",
    'shell c2 error: grep -c zzz a.txt → exit 1',
    'shell c3 completed: ls',
    'edit e2 completed: /w/hello.txt',
    'read r1 error: /w/gone.txt → no such file',
    'read r2 error: /w/gone.txt',
  ])
})

test('a Cursor SDK error run without wait().error falls back to the streamed error message, and summarize is omitted when the SDK agent has none', async () => {
  const Agent = {
    async create() {
      return {
        agentId: 'agent-err',
        async send() {
          return {
            supports: (what: string) => what === 'stream',
            async *stream() {
              yield { type: 'status', status: 'error', message: 'context_length_exceeded: 135000 > 128000' }
            },
            cancel: async () => undefined,
            wait: async () => ({ status: 'error' }),
          }
        },
        [Symbol.asyncDispose]: async () => undefined,
      }
    },
  }
  const sdk = cursorSdk({ env: {}, load: async () => ({ Agent }) as never })
  const agent = await sdk.create({ model: 'composer-2.5', cwd: '/w', tools: {}, disallowedTools: [] })
  expect(agent.summarize).toBe(undefined)
  const r = await (await agent.send('go', { onStep: () => undefined })).wait()
  expect(r).toEqual({ status: 'error', result: undefined, usage: undefined, error: 'context_length_exceeded: 135000 > 128000' })
})
