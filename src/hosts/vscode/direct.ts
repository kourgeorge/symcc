// The leader's (or any agent's) runtime on an OpenAI-compatible /v1/chat/completions endpoint (OpenAI, vLLM, LiteLLM,
// Ollama, LM Studio, Gemini's compatible route) as the host's Sdk: plain fetch with a streamed answer, a loop that runs
// the tools the model calls (each one past symcc's guard first) and answers them until the model replies with text.
// One agent is one message history kept in memory. Nothing imports this yet.
import type { Provider } from './contract'
import { scrubbed } from './models-config'
import { providerModelInfos } from './providers'
import { NewAgentNeeded, type Sdk, type SdkAgent, SdkAgentOptions, SdkRun, SdkRunResult, SdkSendOptions, SdkStep, SdkUsage } from './sdk'
import { argWords, short } from './steps'

/** Most rounds of tool calls in one turn, before the turn ends with an error. */
export const MAX_TOOL_ROUNDS = 30

type ToolCallMsg = { id: string; type: 'function'; function: { name: string; arguments: string } }
type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCallMsg[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export type DirectOptions = {
  /** the provider's API key; never shown in an error */
  key?: string
  /** the fetch to call (a test's); the global one when absent */
  fetch?: typeof fetch
  maxRounds?: number
  guard?: Sdk['guard']
}

type Answer = { text: string; calls: ToolCallMsg[]; usage: SdkUsage }

/** The model id the endpoint wants: `model` without the "<provider id>/" symcc's menus put before it. */
const wireModel = (p: Provider, model: string): string => (model.startsWith(`${p.id}/`) ? model.slice(p.id.length + 1) : model)

const add = (a: SdkUsage, b: SdkUsage): SdkUsage => ({
  inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
  outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
})

class Cancelled extends Error {}
/** The server refused the request: the history is longer than the model's context. */
class ContextFull extends Error {}
const CONTEXT_FULL = /context (?:length|window|limit)|too long|maximum context/i

export function directSdk(provider: Provider, model: string, o: DirectOptions = {}): Sdk {
  const doFetch = o.fetch ?? fetch
  const maxRounds = o.maxRounds ?? MAX_TOOL_ROUNDS
  const scrub = (t: string) => scrubbed(t, o.key ? [o.key] : [])
  const url = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`

  /** One streamed request: its text goes to `onText` as it comes; its tool calls and usage are gathered. */
  async function ask(modelId: string, messages: Message[], tools: unknown[], signal: AbortSignal, onText: (t: string) => void): Promise<Answer> {
    let res: Response
    try {
      res = await doFetch(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(provider.headers ?? {}), ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) },
        body: JSON.stringify({ model: wireModel(provider, modelId), messages, stream: true, stream_options: { include_usage: true }, ...(tools.length ? { tools } : {}) }),
      })
    } catch (err) {
      if (signal.aborted) throw new Cancelled()
      throw new Error(scrub(String((err as Error)?.message ?? err)))
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      const msg = scrub(`HTTP ${res.status} from ${provider.name}: ${short(body, 300)}`)
      throw res.status === 400 && CONTEXT_FULL.test(body) ? new ContextFull(msg) : new Error(msg)
    }
    const out: Answer = { text: '', calls: [], usage: {} }
    const calls: { id: string; name: string; args: string }[] = []
    const dec = new TextDecoder()
    let buf = ''
    const line = (l: string) => {
      if (!l.startsWith('data:')) return
      const d = l.slice(5).trim()
      if (!d || d === '[DONE]') return
      let j: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[]; error?: { message?: string }; usage?: { prompt_tokens?: number; completion_tokens?: number } }
      try {
        j = JSON.parse(d)
      } catch {
        return
      }
      if (j.error) throw new Error(scrub(`HTTP 503 from ${provider.name}: ${short(String(j.error.message ?? 'error in the stream'), 300)}`))
      if (j.usage) out.usage = { inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0 }
      const delta = j.choices?.[0]?.delta
      if (delta?.content) {
        out.text += delta.content
        onText(delta.content)
      }
      for (const tc of delta?.tool_calls ?? []) {
        // a piece with no index but a new id starts a new call (some servers leave the index out)
        let at = tc.index ?? Math.max(0, calls.length - 1)
        if (tc.index === undefined && tc.id && calls[at]?.id && calls[at]?.id !== tc.id) at = calls.length
        const c = (calls[at] ??= { id: '', name: '', args: '' })
        if (tc.id) c.id = tc.id
        if (tc.function?.name) c.name += tc.function.name
        if (tc.function?.arguments) c.args += tc.function.arguments
      }
    }
    try {
      const reader = res.body?.getReader()
      if (!reader) throw new Error('the answer has no body')
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const parts = buf.split('\n')
        buf = parts.pop() ?? ''
        parts.forEach(l => line(l.trim()))
      }
      line(buf.trim())
    } catch (err) {
      if (signal.aborted) throw new Cancelled()
      throw new Error(scrub(`stream ended: ${String((err as Error)?.message ?? err)}`))
    }
    out.calls = calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${i}`, type: 'function' as const, function: { name: c.name, arguments: c.args } }))
    return out
  }

  return {
    name: provider.name,
    defaultModel: provider.models[0] ? `${provider.id}/${provider.models[0].id}` : model,
    ...(o.guard ? { guard: o.guard } : {}),
    async models() {
      return providerModelInfos([provider])
    },
    async create(a: SdkAgentOptions): Promise<SdkAgent> {
      let messages: Message[] = []
      let running: AbortController | undefined
      const toolList = Object.entries(a.tools).map(([name, t]) => ({ type: 'function', function: { name, description: t.description, parameters: t.inputSchema } }))

      const runWith = (work: (signal: AbortSignal, st: { pending: string[]; live: boolean }) => Promise<SdkRunResult>): SdkRun => {
        const ctl = new AbortController()
        running = ctl
        const st = { pending: [] as string[], live: true }
        const done: Promise<SdkRunResult> = work(ctl.signal, st)
          .catch((err: unknown): SdkRunResult => {
            if (err instanceof NewAgentNeeded) throw err
            return err instanceof Cancelled || ctl.signal.aborted ? { status: 'cancelled' } : { status: 'error', error: scrub(String((err as Error)?.message ?? err)) }
          })
          .finally(() => {
            st.live = false
            if (running === ctl) running = undefined
          })
        return {
          async steer(text) {
            if (!st.live) return 'revert_to_followup'
            st.pending.push(text)
            return 'complete_delivered'
          },
          cancel: async () => ctl.abort(),
          wait: () => done,
        }
      }

      const guarded = async (name: string, args: unknown): Promise<{ args: unknown } | { deny: string }> => {
        if (!a.guard) return { args }
        try {
          const v = await a.guard({ toolName: name, toolArgs: args })
          if (v && 'deny' in v) return { deny: v.deny }
          if (v && 'args' in v) return { args: v.args }
        } catch (err) {
          return { deny: `Refused: symcc couldn't check this call (${short(String((err as Error)?.message ?? err), 200)}).` }
        }
        return { args }
      }

      return {
        id: `direct-${Math.random().toString(36).slice(2, 10)}`,
        async send(text: string, so?: SdkSendOptions) {
          const modelId = so?.model?.id ?? a.model
          const step = (s: SdkStep) => so?.onStep?.(s)
          return runWith(async (signal, st) => {
            const first = messages.length
            messages.push({ role: 'user', content: so?.mode === 'plan' ? `(Read-only turn: don't change anything.)\n\n${text}` : text })
            let usage: SdkUsage = {}
            let last = ''
            let round = 0
            try {
              for (; ; round++) {
                const ans = await ask(modelId, messages, toolList, signal, t => step({ kind: 'text', text: t }))
                usage = add(usage, ans.usage)
                last = ans.text
                messages.push({ role: 'assistant', content: ans.text || null, ...(ans.calls.length ? { tool_calls: ans.calls } : {}) })
                if (!ans.calls.length) {
                  if (!st.pending.length) break
                } else {
                  if (round >= maxRounds) throw new Error(`the model kept calling tools: stopped after ${maxRounds} rounds`)
                  for (const c of ans.calls) {
                    if (signal.aborted) throw new Cancelled()
                    messages.push({ role: 'tool', tool_call_id: c.id, content: await runTool(c, step) })
                  }
                }
                // a message sent during the turn is added at this step
                for (const m of st.pending.splice(0)) messages.push({ role: 'user', content: m })
              }
            } catch (err) {
              // the first request refused for a too long history: lead.ts starts a new conversation and sends the turn again there
              if (err instanceof ContextFull && round === 0) {
                messages = messages.slice(0, first)
                throw new NewAgentNeeded('the conversation no longer fits the model\'s context')
              }
              // a turn that ends early leaves no half-finished tool calls in the history
              messages = repaired(messages, first)
              throw err
            }
            return { status: 'finished', result: last, usage }
          })
        },
        async summarize() {
          return runWith(async signal => {
            const ask1: Message = { role: 'user', content: 'Summarize this conversation for yourself in a short note: what was asked, what was done, what is still open. Answer with the note only.' }
            const ans = await ask(a.model, [...messages, ask1], [], signal, () => undefined)
            const sys = messages.filter(m => m.role === 'system')
            messages = [...sys, { role: 'user', content: `Summary of our conversation so far:\n${ans.text}` }]
            return { status: 'finished', result: ans.text, usage: add({}, ans.usage) }
          })
        },
        async close() {
          running?.abort()
        },
      }

      async function runTool(c: ToolCallMsg, step: (s: SdkStep) => void): Promise<string> {
        const name = c.function.name
        let args: unknown
        let failed = ''
        try {
          args = c.function.arguments.trim() ? JSON.parse(c.function.arguments) : {}
        } catch {
          failed = `The arguments of ${name} are not valid JSON.`
        }
        const tool = a.tools[name]
        if (!failed && !tool) failed = `There is no tool called ${name}.`
        const shown = short(argWords(args), 400)
        step({ kind: 'tool', tool: name, callId: c.id, status: 'running', text: shown })
        let out = ''
        if (!failed) {
          const v = await guarded(name, args)
          if ('deny' in v) failed = v.deny
          else {
            try {
              const input = v.args && typeof v.args === 'object' ? (v.args as Record<string, unknown>) : {}
              out = await tool!.execute(input)
            } catch (err) {
              failed = String((err as Error)?.message ?? err)
            }
          }
        }
        step({ kind: 'tool', tool: name, callId: c.id, status: failed ? 'error' : 'completed', text: failed ? `${shown} → ${short(failed, 300)}` : shown })
        return failed ? `Error: ${failed}` : out
      }
    },
  }
}

/** `messages` with the turn that began at `from` taken out when its tool calls are unanswered (a cancel cut it off). */
function repaired(messages: Message[], from: number): Message[] {
  const open = messages.some((m, i) => {
    if (i < from || m.role !== 'assistant' || !m.tool_calls?.length) return false
    const next = messages.slice(i + 1, i + 1 + m.tool_calls.length)
    return next.length < m.tool_calls.length || next.some(n => n.role !== 'tool')
  })
  return open ? messages.slice(0, from) : messages
}
