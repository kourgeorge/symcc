// T-1521: the one engine rule for the container setting. With `container` set on the board, every worker, checker and scout
// starts as a `claude -p` process in a container (processAgents with containerRunner), on every host, instead of through the
// host's own host.agents.spawn. Stopping, messages, the list, tokens and results then go through that processAgents too
// (.symcc/processes.json, stream-json output). With it empty nothing changes: the host's agents do everything.
// useName (app/state.ts), which every host calls at each entry, puts this on host.agents (adoptContainerAgents).
// A host whose agents already are processes (it has stopLeftovers: the Node host) does its own containers (src/hosts/node/main.ts).
// Agents in containers are no host subagents: the host's tool hooks (symcc's guard) never see them, and the merge-time scope check stays.
// They have no symcc tools (no ask_owner): a question is the worker's report, as on the Node host.
import { type Host, setupError } from '../host'
import { withoutSymccTools } from '../core/prompts'
import { S, nameHooks, toolName } from './state'
import { processAgents, type AgentRunner, type ProcessAgents } from '../process/agents'
import { containerProgram, containerRunner, imageChecker } from '../process/container-runner'
import { hostProcessSystem } from '../process/host-system'
import { PROCESSES_FILE } from '../process/record'
import { agentFinished } from './symcc'

/** What the owner is told when a container start can't work (once per problem). */
export const NO_LOGIN_TEXT = 'container is set, but no CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY is set: run claude setup-token and set it, or clear the container setting'
export const NO_PROGRAM_TEXT = 'container is set, but neither podman nor docker runs here: start one, or clear the container setting'

/** The ids of agents started in containers begin with this (the runner's name, see processAgents). */
const ID_START = 'container-'

type Instance = {
  agents: ProcessAgents
  runner: AgentRunner
  settle: <T>(fn: () => T) => Promise<T>
  sys: Parameters<typeof containerProgram>[0]
  image: { v: string }
  /** agent name -> its container's program and name (to remove it on a stop) */
  names: Map<string, { prog: string; name: string }>
  cleaned: boolean
}

let cur: Host | undefined
let instance: Instance | undefined
let session = ''
let told = ''
let toldImage = ''
const adopted = new WeakSet<object>()

const folder = () => `${S.root}/${S.N.dir}/agent-io`

function make(): Instance {
  const hs = hostProcessSystem(() => cur!, folder)
  const image = { v: '' }
  const names = new Map<string, { prog: string; name: string }>()
  const base = (): AgentRunner => containerRunner(hs.system, { image: image.v, root: S.root, session, projects: Object.values(S.projects) })
  const checkImage = imageChecker(hs.system, undefined, { root: () => S.root, session: () => session })
  const runner: AgentRunner = {
    name: 'container',
    // T-1526: the image is checked once; the owner is told once per message
    async check() {
      const problem = await checkImage(image.v)
      if (problem && toldImage !== problem) {
        toldImage = problem
        cur?.ui.toast(problem)
      }
      if (!problem) toldImage = ''
      return problem
    },
    command(a) {
      const c = base().command(a)
      const at = c.argv.indexOf('--name')
      if (at > 0) names.set(a.name, { prog: c.argv[0]!, name: c.argv[at + 1]! })
      return c
    },
    result: out => base().result(out),
    cleanup: all => base().cleanup?.(all),
  }
  const agents = processAgents(
    runner,
    (id, end) => {
      for (const d of end.denied ?? []) cur!.ui.log(`${id}: its permission rules refused ${d}`, { to: 'debug' })
      agentFinished(cur!, id, end)
    },
    { system: hs.system, record: { fs: { read: p => cur!.fs.read(p), write: (p, t) => cur!.fs.write(p, t) }, file: () => `${S.root}/${S.N.dir}/${PROCESSES_FILE}` } },
  )
  return { agents, runner, settle: hs.settle, sys: hs.system, image, names, cleaned: false }
}

/** Checks a login is set and the container program runs; tells the owner once and refuses the start when not. */
async function check(inst: Instance, host: Host): Promise<void> {
  const problem = (text: string): never => {
    if (told !== text) {
      told = text
      host.ui.toast(text)
    }
    throw setupError(text, true)
  }
  const login = (await host.env('CLAUDE_CODE_OAUTH_TOKEN').catch(() => undefined)) || (await host.env('ANTHROPIC_API_KEY').catch(() => undefined))
  if (!login) return problem(NO_LOGIN_TEXT)
  const prog = await inst.settle(() => containerProgram(inst.sys))
  const ok = (await host.run([prog, 'info'], { timeoutMs: 30_000 }).catch(() => undefined))?.exitCode === 0
  if (!ok) return problem(NO_PROGRAM_TEXT)
  told = ''
}

/** Puts the container rule on `host.agents` (once per host object). */
export function adoptContainerAgents(host: Host): void {
  cur = host
  if (adopted.has(host) || host.agents.stopLeftovers) return
  adopted.add(host)
  const inner = host.agents
  const mine = (id: string) => id.startsWith(ID_START)
  const ensure = async (): Promise<Instance> => {
    if (!instance) {
      session = await host.session.id().catch(() => '')
      instance = make()
    }
    return instance
  }
  host.agents = {
    ...inner,
    async spawn(a) {
      const image = S.container
      if (!image) return inner.spawn(a)
      const inst = await ensure()
      inst.image.v = image
      await check(inst, host)
      // the image check runs before the commands below are fetched: a slow one (an image pull) would outlast their answers
      const problem = await inst.runner.check?.()
      if (problem) throw setupError(problem, true)
      // a scout has no folder of its own: it sees the project, read-only. The prompt was written with this host's tool
      // names, which a container agent doesn't have: its ask line says to write the question in the report instead.
      const input = { ...a, cwd: a.cwd ?? S.root, prompt: withoutSymccTools(a.prompt, toolName) }
      // the commands the runner asks for (git, the container program, files) are fetched first, so its sync calls find their answers
      await inst.settle(() => inst.runner.command(input))
      return inst.agents.spawn(input)
    },
    async list() {
      const got = await inner.list()
      return instance ? [...got, ...(await instance.agents.list())] : got
    },
    async send(id, text) {
      if (mine(id)) return instance?.agents.send(id, text)
      return inner.send(id, text)
    },
    async stop(id, text) {
      if (!mine(id)) return inner.stop(id, text)
      const inst = instance
      if (!inst) return undefined
      const agent = (await inst.agents.list()).find(x => x.id === id)
      await inst.agents.stop(id, text)
      // the container is removed by its name, so a stop leaves nothing running
      const c = agent?.name ? inst.names.get(agent.name) : undefined
      if (c) await host.run([c.prog, 'rm', '-f', c.name], { timeoutMs: 30_000 }).catch(() => undefined)
      return undefined
    },
    ...(inner.followUp
      ? {
          followUp: async (id: string, text: string) => {
            if (mine(id)) throw new Error('an agent in a container takes no follow-up')
            return inner.followUp!(id, text)
          },
        }
      : {}),
    async stopLeftovers() {
      // the first look removes every container an earlier run of this board left
      const image = S.container
      if (!instance && !image) return []
      const inst = await ensure()
      if (!inst.cleaned) {
        inst.cleaned = true
        await inst.settle(() => inst.runner.cleanup?.(true))
      }
      return inst.agents.stopLeftovers()
    },
  }
}

nameHooks.adopt = adoptContainerAgents

/** Forgets the container agents and what was told, as a reload does; for the tests' resetPlugin() only. */
export function resetContainerAgents() {
  instance = undefined
  cur = undefined
  session = ''
  told = ''
  toldImage = ''
}

/** The session ends:the containers it started are stopped and removed (nothing when none started). */
export async function stopContainerAgents(): Promise<void> {
  const inst = instance
  if (!inst) return
  await inst.agents.stopAll().catch(() => undefined)
  await inst.settle(() => inst.runner.cleanup?.()).catch(() => undefined)
}
