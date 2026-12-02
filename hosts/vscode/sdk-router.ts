// Cursor's agents with the owner's own models beside them: the Cursor SDK takes no endpoint of the owner's, so an agent
// on one of their models (./providers.ts) runs on the GitHub Copilot runtime instead (./copilot.ts), started the first
// time one does, and every other agent on Cursor's. Each runtime's agents get the guard written for its tool names.
import type { Provider } from './contract'
import { modelOf, providerModelInfos, providersOn } from './providers'
import { NewAgentNeeded, type Sdk, type SdkAgent, type SdkToolCall, type SdkToolGuard } from './sdk'

/** What symcc says when the owner's models can't run because there is no copilot CLI to run them on. */
export const OWN_NO_CLI = 'symcc runs your own models on the GitHub Copilot runtime, and found no copilot CLI. Install it (npm install -g @github/copilot), then restart symcc. Or set COPILOT_CLI_PATH to it.'

export type RoutedSdkOptions<C extends Sdk> = {
  cursor: Sdk
  /** the Copilot runtime's Sdk for the owner's models, made on first use; `guard`: the guard for its tool names */
  copilot: { sdk: () => C; guard?: Sdk['guard'] }
  /** the owner's providers now */
  providers: () => readonly Provider[]
  log?: (line: string) => void
}

const CURSOR = { id: 'cursor', name: 'Cursor', sandboxed: true }
const COPILOT = { id: 'copilot', name: 'GitHub Copilot', sandboxed: false }

/**
 * Cursor's Sdk, with the agents on the owner's own models on the Copilot runtime's; its models: Cursor's, then the
 * owner's. `copilot`: that runtime's Sdk (made now if it wasn't), which close lets go of too.
 */
export function routedSdk<C extends Sdk>(o: RoutedSdkOptions<C>): Sdk & { copilot: () => C } {
  let copilot: C | undefined
  const copilotSdk = () => (copilot ??= o.copilot.sdk())
  const runtimeOf = (model: string) => (modelOf(model, providersOn(o.providers())) ? COPILOT : CURSOR)
  // the calls the Copilot runtime asks about: the guard of an agent there judges them as Copilot's, the others as Cursor's
  const fromCopilot = new WeakSet<SdkToolCall>()
  const cursorGuard = o.cursor.guard
  const copilotGuard = o.copilot.guard
  /** `agent` on its runtime, refusing a turn on a model the other one runs (the lead takes that to a new agent) */
  const routed = (agent: SdkAgent, runtime: typeof CURSOR): SdkAgent => ({
    ...agent,
    send: async (text, so) => {
      if (so?.model && runtimeOf(so.model.id).id !== runtime.id) throw new NewAgentNeeded('it runs on another runtime')
      return agent.send(text, so)
    },
  })
  return {
    name: o.cursor.name,
    defaultModel: o.cursor.defaultModel,
    runtimeOf,
    copilot: copilotSdk,
    ...(cursorGuard && copilotGuard
      ? {
          guard: agent => {
            const cursor = cursorGuard(agent)
            let theirs: SdkToolGuard | undefined
            return call => (fromCopilot.has(call) ? (theirs ??= copilotGuard(agent))(call) : cursor(call))
          },
        }
      : {}),
    async create(a) {
      const runtime = runtimeOf(a.model)
      if (runtime === CURSOR) return routed(await o.cursor.create(a), CURSOR)
      const guard = a.guard
      const marked: SdkToolGuard | undefined = guard
        ? call => {
            const c = { toolName: call.toolName, toolArgs: call.toolArgs }
            fromCopilot.add(c)
            return guard(c)
          }
        : undefined
      return routed(await copilotSdk().create({ ...a, ...(marked ? { guard: marked } : {}) }), COPILOT)
    },
    async models() {
      const own = providerModelInfos(o.providers())
      const cursor = await (o.cursor.models?.() ?? Promise.resolve([])).catch(err => {
        if (!own.length) throw err
        o.log?.(`couldn't list Cursor's models: ${(err as Error).message}`)
        return []
      })
      return [...cursor, ...own.filter(m => !cursor.some(c => c.id === m.id))]
    },
    async close() {
      await Promise.all([o.cursor.close?.(), copilot?.close?.()])
    },
  }
}
