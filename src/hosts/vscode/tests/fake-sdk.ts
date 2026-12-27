// A stand-in for the Cursor SDK (no model): each turn of an agent runs a script the test gives (`Behave`), which can
// write files in the agent's folder, call the tools it was given, wait for a message put into the turn (steer), and
// answers how the turn ended. Every agent made and every turn sent is recorded for the test to look at. Like the SDK,
// it keeps a turn's mode for the agent's next turns: one sent with no mode after a plan turn is a plan turn too.
import type { Sdk, SdkAgentOptions, SdkImage, SdkModel, SdkModelInfo, SdkRunResult, SdkStep, SdkTool } from '../sdk'

export type Turn = {
  agent: FakeAgent
  text: string
  /** the mode the turn runs in: the one it was sent with, else the mode of the agent's turn before, as the Cursor SDK keeps it; a new agent's is agent */
  mode: 'agent' | 'plan'
  /** the mode the turn was sent with, when it was sent with one */
  sentMode?: 'agent' | 'plan'
  model?: SdkModel
  images?: readonly SdkImage[]
  /** sent with `force` (a new try after the service cut a run off) */
  force?: boolean
  /** messages put into this turn so far */
  steered: string[]
  /** resolves with the next message put into the turn (or at once with one that came already) */
  nextSteer: () => Promise<string>
  /** whether the turn was cancelled */
  cancelled: () => boolean
  /** resolves when the turn is cancelled */
  onCancel: Promise<void>
  /** streams a step of the turn, as the SDK's run.stream() would */
  step: (s: SdkStep) => void
}

export type FakeAgent = { id: string; options: SdkAgentOptions; turns: Turn[]; closed: boolean; tools: Record<string, SdkTool>; summarized: number }

export type Behave = (t: Turn) => Promise<SdkRunResult>

export type FakeSdkOptions = {
  /** Override `summarize` behavior: `null` omits `summarize` (compaction unavailable); a function runs each compaction. */
  summarize?: null | ((agent: FakeAgent, ctx: { onCancel: Promise<void> }) => Promise<SdkRunResult>)
}

/** `models`: what the account's model list answers. */
export function fakeSdk(behave: Behave, models: SdkModelInfo[] = [], o: FakeSdkOptions = {}): Sdk & { agents: FakeAgent[] } {
  const agents: FakeAgent[] = []
  return {
    name: 'Cursor',
    defaultModel: 'composer-2.5',
    agents,
    models: async () => models,
    async create(options) {
      const agent: FakeAgent = { id: `fake-${agents.length + 1}`, options, turns: [], closed: false, tools: options.tools, summarized: 0 }
      agents.push(agent)
      return {
        id: agent.id,
        async send(text, so) {
          let cancelled = false
          let cancel!: () => void
          const onCancel = new Promise<void>(r => (cancel = r))
          const waiters: ((m: string) => void)[] = []
          let taken = 0
          const mode = so?.mode ?? agent.turns.at(-1)?.mode ?? 'agent'
          const turn: Turn = {
            agent,
            text,
            mode,
            ...(so?.mode ? { sentMode: so.mode } : {}),
            ...(so?.model ? { model: so.model } : {}),
            ...(so?.images ? { images: so.images } : {}),
            ...(so?.force ? { force: true } : {}),
            steered: [],
            nextSteer: () => (turn.steered.length > taken ? Promise.resolve(turn.steered[taken++]!) : new Promise<string>(r => waiters.push(m => (taken++, r(m))))),
            cancelled: () => cancelled,
            onCancel,
            step: s => so?.onStep?.(s),
          }
          agent.turns.push(turn)
          let ended = false
          const result = behave(turn).then(r => ((ended = true), r))
          return {
            async steer(m) {
              if (ended || cancelled) return 'revert_to_followup'
              turn.steered.push(m)
              waiters.shift()?.(m)
              return 'complete_delivered'
            },
            async cancel() {
              cancelled = true
              cancel()
            },
            wait: () => Promise.race([result, onCancel.then((): SdkRunResult => ({ status: 'cancelled' }))]),
          }
        },
        ...(o.summarize === null
          ? {}
          : {
              async summarize() {
                agent.summarized++
                let cancel!: () => void
                const onCancel = new Promise<void>(r => (cancel = r))
                const result = o.summarize ? o.summarize(agent, { onCancel }) : Promise.resolve<SdkRunResult>({ status: 'finished', result: 'Summarized the chat.' })
                return {
                  cancel: async () => void cancel(),
                  wait: () => Promise.race([result, onCancel.then((): SdkRunResult => ({ status: 'cancelled' }))]),
                }
              },
            }),
        async close() {
          agent.closed = true
        },
      }
    },
  }
}

/** T-2086: the limit for an `until` that waits on symcc's real work (git, worktrees, test sets, a merge, the engine's
 *  processes). It is only a backstop: the wait ends as soon as the event comes (about 2 s for a task end to end on a quiet
 *  machine), but a machine busy with parallel merges (load 25+) runs those child processes many times slower. */
export const SLOW_MS = 300_000
/** T-2086: the timeout for a test that waits SLOW_MS, longer so its own `until` fails first and names what it waited for. */
export const SLOW_TEST_MS = 600_000

/** Resolves once `cond` holds, checking every 50 ms; throws after `ms` of real time (performance.now(), which a test's
 *  setSystemTime doesn't stop, T-2040). */
export async function until(cond: () => boolean | Promise<boolean>, ms = 20_000, what = 'the condition'): Promise<void> {
  for (const end = performance.now() + ms; performance.now() < end; ) {
    if (await cond()) return
    await new Promise(r => setTimeout(r, 50))
  }
  throw new Error(`timed out waiting for ${what}`)
}
