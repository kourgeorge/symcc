// The lead chat on the Cursor SDK (the standalone note's "lead (a)": symcc runs the lead itself): one local agent in
// the project folder with symcc's lead tools served from this process. A message to an idle lead starts its turn at
// once (wakeLead 'now'); messages for a busy lead wait and go together as its next turn, except an urgent one, which
// is put into the running turn (steer): the owner's messages are, unless they ask to queue. The lead guide comes in
// front of the chat's first message while symcc is on. The owner picks the model and mode of the lead's turns from the
// chat (configure), and can stop or summarize it. A turn the agent service cut off is sent on (./retry.ts). A model
// its agent can't switch to (another runtime runs it) gets a new agent, and the chat a new conversation.
import { NewAgentNeeded, type Sdk, type SdkAgent, type SdkImage, type SdkModel, type SdkRun, type SdkRunResult, type SdkSendOptions, type SdkSettingSource, type SdkStep, type SdkTool, type SdkToolGuard } from './sdk'
import { RETRY_DELAYS_MS, pause, resumeText, serviceError, serviceErrorText } from './retry'
import { TURN_START, isTurnStart } from './steps'

/** Who a lead message is from: the owner typed it, or symcc sent it (a board update). */
export type LeadFrom = 'owner' | 'symcc'

export type LeadEvent =
  | { type: 'message'; from: LeadFrom; text: string }
  | { type: 'answer'; text: string }
  | { type: 'error'; text: string }
  | { type: 'busy'; busy: boolean }
  | { type: 'stopped' }
  | { type: 'summarized'; text: string }
  | { type: 'retry'; text: string }
  /** the lead's conversation so far stays behind: its turns go on in a new one on `model`, `why` in a few words */
  | { type: 'new-conversation'; model: string; why: string }

/** Where a message to the lead went: it started a turn, went into the running one, or waits for the next. */
export type LeadSent = 'started' | 'steered' | 'queued'

/** The model and mode of the lead's turns from now on (`model` undefined: the chat's own). */
export type LeadChoice = { model?: SdkModel; mode: 'agent' | 'plan' }

export type LeadChatOptions = {
  sdk: Sdk
  cwd: string
  model: string
  /** the lead's tools (symcc's lead tools), read once when the chat's agent is made */
  tools: () => Record<string, SdkTool>
  /** the lead guide, put in front of the first message sent while there is one (none while symcc is off) */
  guide: () => Promise<string | undefined>
  /** the owner's board actions waiting as "Meanwhile" lines (app/tell.ts meanwhileForPrompt), put in front of a turn
   *  with the owner's message; `back` queues them again when that turn never starts */
  meanwhile?: () => { text: string; back: () => void }
  onEvent: (e: LeadEvent) => void
  /** each step of the lead's turns as it happens; each turn (and each summarize) starts with TURN_START, whatever the
   *  engine, and goes busy after it */
  onStep?: (s: SdkStep) => void
  /** which of Cursor's settings the lead loads (none when absent) */
  settings?: readonly SdkSettingSource[]
  /** symcc's guard for the lead's tool calls, when the SDK can check a call before it runs (Sdk.guard) */
  guard?: SdkToolGuard
  /** how long to wait before each new try of a turn the agent service cut off */
  retryDelaysMs?: readonly number[]
  /** a turn of the lead ended with no owner's message waiting for the next (the engine's leadTurnEnded); a message
   *  sent from it waits, so it goes with the others waiting as the next turn */
  onTurnEnd?: () => void
  /** the lead's conversation kept across restarts (a window reload): `get` answers the saved agent id, which the chat's
   *  first agent resumes (a new one when it can't); `set` saves each new agent's id, undefined when the chat lets go of
   *  its conversation (a new conversation, a clear) */
  saved?: { get: () => Promise<string | undefined>; set: (id: string | undefined) => void }
}

export type LeadChat = {
  /** gives the lead a message; resolves once it is started, queued or put into the running turn */
  send: (text: string, from: LeadFrom, how?: { urgent?: boolean; images?: readonly SdkImage[] }) => Promise<LeadSent>
  /** whether a turn runs now */
  busy: () => boolean
  /** the model and mode of the turns that start from now on */
  configure: (c: Partial<LeadChoice>) => LeadChoice
  choice: () => LeadChoice
  /** ends the running turn (what waits still goes, as the next turn) */
  stop: () => Promise<void>
  /** condenses the chat so far to free the lead's context; answers why not when it can't (a turn runs, nothing to condense) */
  summarize: () => Promise<string | undefined>
  /** stops the running turn, if any, and lets go of the agent: the next turn starts a new conversation with the guide
   *  again; what waits for the lead still goes, to the new conversation */
  clear: () => Promise<void>
  /** resolves once no turn runs and nothing waits */
  idle: () => Promise<void>
  /** ends the running turn and lets go of the agent */
  close: () => Promise<void>
}

export function leadChat(o: LeadChatOptions): LeadChat {
  let agent: Promise<SdkAgent> | undefined
  let run: SdkRun | undefined
  let running = false
  let guided = false
  let closed = false
  let stopped = false
  let wake: (() => void) | undefined
  const waiting: { text: string; from: LeadFrom; images?: readonly SdkImage[] }[] = []
  let idleWaiters: (() => void)[] = []
  // a clear holds the waiting messages until the old agent is let go, and waits for the turn it stopped to end
  let holding = false
  let endWaiters: (() => void)[] = []
  const ended = () => {
    const w = endWaiters
    endWaiters = []
    for (const f of w) f()
  }
  let choice: LeadChoice = { mode: 'agent' }
  // the model the agent is made with, and whether it has had a turn (a conversation the owner would lose)
  let agentModel = o.model
  let talked = false
  const runtime = (model: string) => o.sdk.runtimeOf?.(model).id ?? ''

  // only the chat's first agent goes on with the saved conversation; `made` counts the agents let go of
  let resumable = !!o.saved
  let made = 0
  const getAgent = () => (agent ??= makeAgent())
  async function makeAgent(): Promise<SdkAgent> {
    const n = made
    const options = { model: agentModel, cwd: o.cwd, tools: o.tools(), disallowedTools: ['task'], ...(o.settings ? { settings: o.settings } : {}), ...(o.guard ? { guard: o.guard } : {}) }
    const resume = resumable ? await o.saved!.get().catch(() => undefined) : undefined
    resumable = false
    const back = resume ? await o.sdk.create({ ...options, resume }).catch(() => undefined) : undefined
    const a = back ?? (await o.sdk.create(options))
    if (n !== made) return a
    // a resumed conversation has the guide, and is one the owner would lose
    if (a.resumed) guided = talked = true
    else o.saved?.set(a.id)
    return a
  }

  /** Lets go of the agent, so the next turn makes a new one on `model`; the chat hears of it when there was a conversation. */
  async function newAgent(model: string, why: string) {
    const had = talked
    const closing = dropAgent()
    agentModel = model
    if (had) o.onEvent({ type: 'new-conversation', model, why })
    await closing
  }

  /** Forgets the agent and its conversation at once (before the first await), then closes it. */
  async function dropAgent() {
    const old = agent
    agent = undefined
    guided = false
    talked = false
    made++
    resumable = false
    o.saved?.set(undefined)
    await (await old?.catch(() => undefined))?.close().catch(() => undefined)
  }

  /** Stops the running turn, and a retry's wait. */
  async function cancelTurn() {
    stopped = true
    wake?.()
    await run?.cancel().catch(() => undefined)
  }

  function settled() {
    if (running || waiting.length) return
    const w = idleWaiters
    idleWaiters = []
    for (const f of w) f()
  }

  async function start(text: string, from: LeadFrom, images?: readonly SdkImage[]) {
    running = true
    // mark the turn boundary before busy so any buffered words from the prior turn flush before it
    o.onStep?.({ ...TURN_START })
    o.onEvent({ type: 'busy', busy: true })
    o.onEvent({ type: 'message', from, text })
    const meanwhile = from === 'owner' ? o.meanwhile?.() : undefined
    stopped = false
    let started = false
    try {
      // the chat's own model, once its agent was made on another one, is named like any other
      const model = choice.model ?? (agentModel === o.model ? undefined : { id: o.model })
      const wanted = model?.id ?? o.model
      if (runtime(wanted) !== runtime(agentModel)) {
        if (agent) await newAgent(wanted, 'it runs on another runtime')
        else agentModel = wanted
      }
      // a saved conversation is resumed first: it has the guide already (an agent that can't be made fails at its send)
      if (resumable) await getAgent().catch(() => undefined)
      const body = meanwhile?.text ? `${meanwhile.text}\n\n${text}` : text
      const compose = async () => {
        const guide = guided ? undefined : await o.guide()
        if (guide) guided = true
        return guide ? `${guide}\n\n---\n\n${body}` : body
      }
      const message = await compose()
      // the engine's own start of each try isn't passed on (a try sent again stays in this turn), nor a step that comes
      // after the turn ended: it would show as the next turn's
      const turn = { on: true }
      const onStep = o.onStep && ((s: SdkStep) => void (turn.on && !isTurnStart(s) && o.onStep!(s)))
      // every turn says its mode: the SDK keeps a turn's mode for the next ones, so after a plan turn a turn sent with
      // none would be a plan turn too, though the owner chose agent again
      const how: SdkSendOptions = { ...(onStep ? { onStep } : {}), ...(model ? { model } : {}), mode: choice.mode }
      const delays = o.retryDelaysMs ?? RETRY_DELAYS_MS
      let renewed = false
      for (let n = 0, say = message; ; n++) {
        let r: SdkRunResult | undefined
        let failed = ''
        let again = false
        try {
          const sent = n ? { ...how, force: true } : images?.length ? { ...how, images } : how
          run = await (await getAgent())
            .send(say, sent)
            .catch(async (err: unknown) => {
              if (!(err instanceof NewAgentNeeded)) throw err
              await newAgent(wanted, err.why)
              if (!n) say = await compose()
              return (await getAgent()).send(say, sent)
            })
          started = true
          talked = true
          r = await run.wait()
        } catch (err) {
          failed = (err as Error).message
          // the run itself refused a history too long for the model: a new conversation, with the guide, and the turn again
          again = err instanceof NewAgentNeeded && !renewed && !stopped && !closed
          if (again) {
            renewed = true
            await newAgent(wanted, (err as NewAgentNeeded).why)
            say = await compose()
          }
        }
        run = undefined
        if (again) {
          n--
          continue
        }
        const why = stopped || closed ? undefined : r ? serviceError(r) : serviceErrorText(failed)
        if (why && n < delays.length) {
          o.onEvent({ type: 'retry', text: `The agent service cut the lead's turn off (${why}). symcc sends it on in ${Math.round(delays[n]! / 1000)}s (${n + 1} of ${delays.length}).` })
          const p = pause(delays[n]!)
          wake = p.wake
          await p.done
          wake = undefined
          if (!stopped && !closed) {
            say = resumeText(why, true)
            continue
          }
          r = { status: 'cancelled' }
        }
        turn.on = false
        if (!r) {
          if (!started) meanwhile?.back()
          o.onEvent({ type: 'error', text: `the lead could not run: ${failed}` })
        } else if (r.status === 'finished') o.onEvent({ type: 'answer', text: r.result ?? '' })
        else if (r.status === 'cancelled') o.onEvent({ type: 'stopped' })
        else o.onEvent({ type: 'error', text: `the lead's turn ended with status ${r.status}${r.error ? `: ${JSON.stringify(r.error).slice(0, 300)}` : ''}` })
        break
      }
    } catch (err) {
      if (!started) meanwhile?.back()
      o.onEvent({ type: 'error', text: `the lead could not run: ${(err as Error).message}` })
    }
    run = undefined
    // still running here, so an update sent from onTurnEnd waits and goes with the others waiting as one turn
    if (!closed && !waiting.some(m => m.from === 'owner')) o.onTurnEnd?.()
    running = false
    o.onEvent({ type: 'busy', busy: false })
    ended()
    next()
  }

  function next() {
    if (closed || running || holding || !waiting.length) return settled()
    const batch = waiting.splice(0)
    const from: LeadFrom = batch.some(m => m.from === 'owner') ? 'owner' : 'symcc'
    void start(
      batch.map(m => m.text).join('\n\n'),
      from,
      batch.flatMap(m => m.images ?? []),
    )
  }

  return {
    async send(text, from, how) {
      if (closed) throw new Error('the lead chat is closed')
      if (!running && !holding) {
        void start(text, from, how?.images)
        return 'started'
      }
      // a steered message carries no pictures: one with pictures waits for the next turn
      if (how?.urgent && run?.steer && !how.images?.length) {
        const outcome = await run.steer(text).catch(() => 'failed')
        if (outcome === 'complete_delivered') {
          o.onEvent({ type: 'message', from, text })
          return 'steered'
        }
      }
      waiting.push({ text, from, ...(how?.images?.length ? { images: how.images } : {}) })
      if (!running) next()
      return 'queued'
    },
    busy: () => running,
    configure: c => (choice = { ...choice, ...c }),
    choice: () => choice,
    stop: cancelTurn,
    async summarize() {
      if (running) return 'the lead is working: summarize once its turn is done'
      if (!agent) return 'there is nothing to summarize yet'
      const a = await agent.catch(() => undefined)
      if (!a?.summarize) return "the lead's chat can't be summarized here"
      running = true
      o.onStep?.({ ...TURN_START })
      o.onEvent({ type: 'busy', busy: true })
      let why: string | undefined
      try {
        const r = await (run = await a.summarize()).wait()
        if (r.status === 'finished') o.onEvent({ type: 'summarized', text: r.result ?? '' })
        else if (r.status === 'cancelled') o.onEvent({ type: 'stopped' })
        else why = `summarizing ended with status ${r.status}`
      } catch (err) {
        why = `couldn't summarize: ${(err as Error).message}`
      }
      run = undefined
      running = false
      o.onEvent({ type: 'busy', busy: false })
      ended()
      next()
      return why
    },
    async clear() {
      if (closed) return
      holding = true
      try {
        while (running) {
          const end = new Promise<void>(r => endWaiters.push(r))
          await cancelTurn()
          await end
        }
        await dropAgent()
      } finally {
        holding = false
        next()
      }
    },
    idle: () => (running || waiting.length ? new Promise<void>(r => idleWaiters.push(r)) : Promise.resolve()),
    async close() {
      closed = true
      waiting.length = 0
      // also sets stopped: the same, as every read of stopped reads closed too
      await cancelTurn()
      if (agent) await (await agent.catch(() => undefined))?.close().catch(() => undefined)
      settled()
    },
  }
}
