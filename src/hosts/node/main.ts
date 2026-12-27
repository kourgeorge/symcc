// symcc's tiny command line on the Node host (T-377), with no Claude Code: each run is one session.
//   bun src/hosts/node/main.ts [--root <project>] [--claude <bin>] [--model <model>] <command> ...
//     add "<title>" [details] [--files a,b/] [--why <why>]   add a task (the owner asked for it)
//     tick                                                   start what is ready, wait for its workers, tests and merges
//     serve                                                  keep driving the board until SIGTERM or Ctrl-C; agents start at any time
//     board                                                the text board
//     tool <name> ['<json input>']                           any of the lead's tools, e.g. tool settings '{"test_sets":[{"name":"always","commands":["sh test.sh"]}]}'
//     cmd <name> [args]                                      a slash command, e.g. cmd symcc-settings mode review
// What symcc would tell the lead is printed after the answer, under "[lead]".
import { claudeRunner, type AgentRunner, containerRunner, imageChecker, S, containerOf, load, leadUpdate, pump, boardMtime } from '../../engine/engine'
import { resolve } from 'node:path'
import { nodeProcessSystem } from './system'
import { openSession, leadTool, slashCommand, settle, closeSession, type NodeSession } from './session'

/**
 * T-1715: should serve's 2 s timer pump? Yes when board.json's mtime `m` is not serve's own last save (`own`) and not the
 * change it already pumped for (`pumped`): so another process (the MCP server) wrote it, and it is pumped once.
 */
export function boardChangedByOther(m: number | null, own: number | null, pumped: number | null): boolean {
  return m !== null && m !== own && m !== pumped
}

/**
 * The CLI's words: the options (--name value) apart from the rest. An option with no value after it (the last word,
 * or another option next) is refused, so e.g. a bare `--files` never becomes the task's details with no file limit.
 */
export const CLI_OPTIONS = ['root', 'claude', 'model', 'files', 'why', 'wait-minutes']

export function parseArgs(argv: readonly string[]): { opts: Record<string, string>; rest: string[] } {
  const opts: Record<string, string> = {}
  const rest: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) {
      rest.push(a)
      continue
    }
    if (!CLI_OPTIONS.includes(a.slice(2))) throw new Error(`unknown option ${a}`)
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value after it`)
    opts[a.slice(2)] = v
    i++
  }
  return { opts, rest }
}

const USAGE = 'usage: main.ts [--root <project>] [--claude <bin>] [--model <model>] add "<title>" [details] [--files a,b/] [--why <why>] | tick | serve | board | tool <name> [json] | cmd <name> [args]'

/** Runs one CLI command in session `s`; answers what to print. */
async function command(s: NodeSession, rest: string[], opts: Record<string, string>): Promise<string> {
  const [what, ...args] = rest
  switch (what) {
    case 'add': {
      const [title, details] = args
      if (!title) return USAGE
      const files = opts.files ? opts.files.split(',').map(f => f.trim()).filter(Boolean) : []
      const r = await leadTool(s, 'add', { title, details: details ?? title, files, why: opts.why ?? 'asked for from the command line', origin_by: 'owner', request: title })
      await settle(s, false)
      return r
    }
    case 'tick': {
      const minutes = Number(opts['wait-minutes'] ?? 60)
      const quiet = await settle(s, true, minutes * 60_000)
      const board = await leadTool(s, 'board', {})
      return quiet ? board : `${board}\n(still running after ${minutes} min; stopped waiting)`
    }
    case 'board':
      return leadTool(s, 'board', {})
    case 'tool': {
      const [name, json] = args
      if (!name) return USAGE
      const r = await leadTool(s, name, json ? (JSON.parse(json) as Record<string, unknown>) : {})
      await settle(s, false)
      return r
    }
    case 'cmd': {
      const [name, ...more] = args
      if (!name) return USAGE
      const r = await slashCommand(s, name, more.join(' '))
      await settle(s, false)
      return r
    }
    default:
      return USAGE
  }
}

/**
 * `serve` (T-1522): the session drives the board until SIGTERM or SIGINT. Agents start at any time (the session's
 * own timers and the lead heartbeat pump), and a held-open timer keeps the process alive. If another session already
 * drives, it says so and ends: it never takes driving away. A stop ends its agents (and containers), then gives up driving.
 */
async function serveBoard(s: NodeSession, root: string): Promise<number> {
  for (const until = Date.now() + 120_000; !(S.startupDone || S.guardOnly) && Date.now() < until; ) await s.host.clock.sleep(100)
  // the real reason it can't drive (the board is read again, so a board that can't be read says why)
  const board = S.fresh ? null : await load(s.host).then(() => '', (err: unknown) => (err as Error).message)
  const why = S.fresh
    ? `no symcc board in ${S.root || root}; run /symcc-init there or pass --root`
    : board
      ? board
      : !S.enabledNow
        ? 'symcc is disabled for this project; /symcc-enable turns it on'
        : !S.driving
          ? 'another session already drives this board; serve does not take driving away'
          : ''
  if (why) {
    console.error(why)
    await closeSession(s, 'serve cannot drive').catch(() => undefined)
    return 1
  }
  console.error('symcc serve: driving the board; stop it with SIGTERM or Ctrl-C')
  // T-1694: nothing else takes the lead's waiting updates here, so this does: leadUpdate builds each one and writes it to
  // .symcc/lead-news.jsonl, where an MCP server (or anyone) reads it with the news tool
  // T-1715: and a board.json change made by another process (the MCP server) is pumped at once, not at the next 30 s lead heartbeat
  let pumping = false
  let pumpedMtime: number | null = null
  const keepAlive = setInterval(() => {
    const update = leadUpdate()
    if (update) console.log(`[lead] ${update}`)
    if (pumping || s.closing) return
    pumping = true
    boardMtime(s.host)
      .then(m => {
        if (!boardChangedByOther(m, S.boardMtime, pumpedMtime)) return
        pumpedMtime = m
        return pump(s.host)
      })
      .catch(() => undefined)
      .finally(() => { pumping = false })
  }, 2000)
  const sig = await new Promise<string>(resolve => {
    for (const name of ['SIGINT', 'SIGTERM']) process.on(name as 'SIGINT' | 'SIGTERM', () => resolve(name))
  })
  clearInterval(keepAlive)
  const update = await closeSession(s, `serve got ${sig}`).catch(() => undefined)
  if (update) console.log(`[lead] ${update}`)
  return 0
}

async function main() {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`error: ${(err as Error).message}\n${USAGE}`)
    return 2
  }
  const { opts, rest } = args
  const wait = opts['wait-minutes']
  if (wait !== undefined && !(Number(wait) > 0 && Number.isFinite(Number(wait)))) {
    console.error(`error: --wait-minutes needs a positive number\n${USAGE}`)
    return 2
  }
  if (!rest.length) {
    console.log(USAGE)
    return 2
  }
  // absolute: S.root is set from it by sessionStart as given, and the container label and mount guard need a real path (T-1711)
  const root = resolve(opts.root ?? process.cwd())
  // the board's container setting (T-1520): with an image, every agent runs in a container of it; any container left by an earlier run is removed first
  const image = () => {
    try {
      return containerOf(JSON.parse(nodeProcessSystem.run(['cat', `${S.root || root}/${S.N.dir}/board.json`], undefined).stdout) as { container?: unknown })
    } catch {
      return ''
    }
  }
  const model = opts.model ? { model: opts.model } : {}
  const plain = claudeRunner(nodeProcessSystem, { ...(opts.claude ? { bin: opts.claude } : {}), ...model })
  // the setting is read at each agent start, so a change (through the settings tool, say) applies to the next agent
  // T-1532: this session's id, a label on its containers: a stop removes only these; every container of the board goes only when this session takes over driving
  const sessionId = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  // T-1526: the image is checked once before the first container starts, and again when the setting changes
  const checkImage = imageChecker(nodeProcessSystem, undefined, { root: () => S.root || root, session: sessionId })
  const runner: AgentRunner = {
    ...plain,
    containerSession: sessionId,
    check: async () => {
      const img = image()
      return img ? checkImage(img) : undefined
    },
    command: a => {
      const img = image()
      return img ? containerRunner(nodeProcessSystem, { image: img, root: S.root || root, session: sessionId, projects: Object.values(S.projects), ...model }).command(a) : plain.command(a)
    },
    // a container run has no session to continue (the container is gone)
    session: out => (image() ? undefined : plain.session?.(out)),
    // whatever the setting says now: containers started while it was on must still go
    cleanup: all => containerRunner(nodeProcessSystem, { image: image(), root: S.root || root, session: sessionId }).cleanup?.(all),
  }
  const serving = rest[0] === 'serve'
  const s = await openSession({ root, runner, ...(serving ? { serve: true, sessionId } : {}) })
  if (serving) return serveBoard(s, root)
  // Ctrl-C or a kill: the agents are stopped and their tasks put back before the CLI ends (they run in their own groups)
  const quit = (sig: string) => () => void closeSession(s, `the command line got ${sig}`).finally(() => process.exit(130))
  process.on('SIGINT', quit('SIGINT'))
  process.on('SIGTERM', quit('SIGTERM'))
  let code = 0
  try {
    console.log(await command(s, rest, opts))
  } catch (err) {
    console.error(`error: ${(err as Error).message}`)
    code = 1
  } finally {
    const update = await closeSession(s).catch(() => undefined)
    if (update) console.log(`\n[lead] ${update}`)
  }
  return code
}

// Loose timers (scouts, the heartbeat) must not keep the process alive: it ends once its command is done.
// (Only when run as the program: a test can import this file for boardChangedByOther.)
if ((import.meta as { main?: boolean }).main) {
  main().then(
    code => process.exit(code),
    err => (console.error(err), process.exit(1)),
  )
}
