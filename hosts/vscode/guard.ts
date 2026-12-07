// symcc's edit guard in the Cursor host, bound to one agent and the folder it runs in (no agentId: the lead). Nothing
// here decides on its own: each call is put into symcc's words and judged by symcc's own checks (toolCall for a stopped
// agent, toolCheck for a worker's or checker's edits and shell commands, hooks/app/symcc.ts). GitHub Copilot's agents
// ask it before each tool call, through the Copilot CLI host's guard (hooks/copilot/guard.ts, T-958), which also has
// their shell commands run from their folder. Cursor's SDK asks it before each shell command and each file write
// (sdk.ts providerGuards). So a worker's edit outside its task's files, or anything written outside its folder, is
// refused before it runs.
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { FileTouch, Host } from '../../hooks/host'
import { preToolUse } from '../../hooks/copilot/guard'
import { realPathOf } from '../../hooks/opencode/guard'
import { toolCall, toolCheck, toolCheckFailed } from '../../hooks/app/symcc'
import { useName } from '../../hooks/app/state'
import { normalPath, isAbsolute } from '../../hooks/app/store'
import { shQuote } from '../../hooks/core/text'
import type { SdkToolCall, SdkToolGuard } from './sdk'

/** symcc's guard for one of GitHub Copilot's agents: the Copilot CLI host's preToolUse, its answer in the Sdk's words. */
export const copilotGuard =
  (agent: { host: Host; dir: string; agentId?: string }): SdkToolGuard =>
  async call => {
    const r = await preToolUse(agent.host, agent.dir, agent.agentId, call, async () => 'symcc')
    if (!r) return undefined
    return r.permissionDecision === 'deny' ? { deny: r.permissionDecisionReason } : { args: r.modifiedArgs }
  }

/**
 * The folder the Cursor SDK's shell runs a command in when a call names `given` as its working directory, read as the
 * SDK reads it: "~" is the home folder `home`, a file URL is its path, a relative path starts at the agent's folder `dir`.
 */
export function shellFolder(dir: string, given: string, home: string = homedir()): string {
  let p = given
  if (p.startsWith('file://'))
    try {
      p = fileURLToPath(p)
    } catch {
      // no file URL the SDK can read either: kept as written
    }
  p = p.replace(/^~(?=$|[\\/])/, () => home)
  return normalPath(isAbsolute(p) ? p : `${dir}/${p}`)
}

/**
 * What a call the Cursor SDK asks about touches, in symcc's words; undefined when it can't be read. The SDK's shell
 * keeps its folder between calls, and a call can name one, so the SDK says which folder each command runs in: a
 * command it would run in another folder than the agent's own `dir` is judged as `cd <folder> && <command>`, so its
 * text shows where it runs (as OpenCode's guard does for its shell tool's workdir, hooks/opencode/guard.ts).
 */
async function cursorTouch(dir: string, call: SdkToolCall): Promise<FileTouch | undefined> {
  const f = call.toolArgs && typeof call.toolArgs === 'object' ? (call.toolArgs as Record<string, unknown>) : {}
  if (call.toolName === 'shell' && typeof f.command === 'string') {
    const folder = typeof f.workingDirectory === 'string' && f.workingDirectory ? shellFolder(dir, f.workingDirectory) : ''
    // the same folder by another name (through a link) isn't another folder
    const elsewhere = folder && folder !== normalPath(dir) && (await realPathOf(folder)) !== (await realPathOf(dir))
    return { command: elsewhere ? `cd ${shQuote(folder)} && ${f.command}` : f.command }
  }
  if (call.toolName === 'edit' && typeof f.path === 'string' && f.path) return { path: normalPath(isAbsolute(f.path) ? f.path : `${dir}/${f.path}`) }
  return undefined
}

/** The refusal of a call the Cursor guard can't read (a tool other than shell and edit, or one with no command or path), for symcc's agents. */
const unreadText = (tool: string) => `Refused: symcc can't tell what this ${tool || 'unnamed'} call would touch, so it doesn't run.`

/**
 * symcc's guard for one of Cursor's agents, as the SDK asks it (sdk.ts providerGuards): `shell` with a command and the
 * folder it runs in, `edit` with the file it writes. In the order of Copilot's (preToolUse): an agent symcc stopped is
 * refused anything (toolCall, as "cursor:<tool>"), symcc's agents are refused a call it can't read, then toolCheck
 * judges the command or the file (a relative path read from the agent's folder `dir`). A command isn't rewritten to
 * run in a new shell from the agent's folder, as Copilot's are: the SDK says which folder each command runs in, and
 * the command is judged with that folder in its text (cursorTouch). An error refuses the call of symcc's agents
 * (toolCheckFailed); the lead's goes on.
 */
export const cursorGuard =
  (agent: { host: Host; dir: string; agentId?: string }): SdkToolGuard =>
  async call => {
    const { host, dir, agentId } = agent
    try {
      useName(host)
      const stop = await toolCall(host, `cursor:${call.toolName || 'unknown'}`, agentId, {})
      if (stop && 'deny' in stop) return { deny: stop.deny }
      const touch = await cursorTouch(dir, call)
      if (!touch) return agentId ? { deny: unreadText(call.toolName) } : undefined
      const why = await toolCheck(host, agentId, touch, async () => 'symcc')
      return why ? { deny: why } : undefined
    } catch (err) {
      const why = toolCheckFailed(host, agentId, { kind: 'error', message: (err as Error)?.message ?? String(err) })
      return why ? { deny: why } : undefined
    }
  }
