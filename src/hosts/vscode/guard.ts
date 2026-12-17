// symcc's edit guard in the Cursor host, bound to one agent and the folder it runs in (no agentId: the lead). Nothing
// here decides on its own: each call is put into symcc's words and judged by symcc's own checks (toolCall for a stopped
// agent, toolCheck for a worker's or checker's edits and shell commands, src/engine/app/symcc.ts). GitHub Copilot's agents
// ask it before each tool call, through the Copilot CLI host's guard (src/hosts/copilot/guard.ts, T-958), which also has
// their shell commands run from their folder. Cursor's SDK asks it before each shell command and each file write
// (sdk.ts providerGuards). So a worker's edit outside its task's files, or anything written outside its folder, is
// refused before it runs.
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { FileTouch, Host } from '../../engine/engine'
import { preToolUse } from '../copilot/guard'
import { realPathOf } from '../opencode/guard'
import { toolCall, toolCheck, toolCheckFailed, useName, normalPath, isAbsolute, shQuote } from '../../engine/engine'
import type { SdkToolCall, SdkToolGuard } from './sdk'

/** symcc's guard for one of GitHub Copilot's agents: the Copilot CLI host's preToolUse, its answer in the Sdk's words. */
export const copilotGuard =
  (agent: { host: Host; dir: string; agentId?: string }): SdkToolGuard =>
  async call => {
    const r = await preToolUse(agent.host, agent.dir, agent.agentId, call, async () => 'symcc')
    if (!r) return undefined
    return r.permissionDecision === 'deny' ? { deny: r.permissionDecisionReason } : { args: r.modifiedArgs }
  }

/** Claude's built-in tools that only read, wait or talk, judged as Copilot's read-only view is (a stopped agent is still refused). */
const CLAUDE_READ_ONLY: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TodoWrite', 'WebFetch', 'WebSearch', 'BashOutput', 'TaskOutput', 'KillShell', 'KillBash', 'TaskStop', 'Agent', 'Task', 'ToolSearch', 'LSP'])

/** Claude's file tools and the argument naming the file each writes. */
const CLAUDE_FILE_TOOLS: Readonly<Record<string, string>> = { Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' }

/** Claude's tool call `call` as the Copilot CLI host's guard reads one: Bash as bash, a file tool as edit of its file, symcc's MCP tools by their own names. */
export function claudeAsCopilot(call: SdkToolCall): SdkToolCall {
  const name = call.toolName
  const f = call.toolArgs && typeof call.toolArgs === 'object' && !Array.isArray(call.toolArgs) ? (call.toolArgs as Record<string, unknown>) : {}
  if (name === 'Bash') return { toolName: 'bash', toolArgs: f }
  if (name in CLAUDE_FILE_TOOLS) return { toolName: 'edit', toolArgs: { path: f[CLAUDE_FILE_TOOLS[name]!] } }
  if (CLAUDE_READ_ONLY.has(name)) return { toolName: 'view', toolArgs: {} }
  if (name.startsWith('mcp__symcc__')) return { toolName: name.slice('mcp__symcc__'.length), toolArgs: f }
  return call
}

/**
 * symcc's guard for one of Claude's agents (./claude-agent.ts), its PreToolUse hook: each call in the Copilot CLI host's
 * words (claudeAsCopilot), judged by copilotGuard's preToolUse. An agent's Bash command that passes is handed back
 * wrapped to run in a new shell from its folder (shellWrap); symcc's sandbox doesn't wrap it, as it does Cursor's.
 */
export const claudeGuard =
  (agent: { host: Host; dir: string; agentId?: string }): SdkToolGuard =>
  async call => {
    const r = await preToolUse(agent.host, agent.dir, agent.agentId, claudeAsCopilot(call), async () => 'symcc')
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
 * text shows where it runs (as OpenCode's guard does for its shell tool's workdir, src/hosts/opencode/guard.ts).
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
