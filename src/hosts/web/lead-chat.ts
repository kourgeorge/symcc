// T-2066: the Claude Code lead's chat, read from this session's log (T-2067: here in src/hosts/web/, as both the Claude
// Code host and the web board's helper for /symcc-web bind, src/hosts/vscode/claude-bind.ts, read it) (~/.claude/projects/<folder>/<session>.jsonl), as
// the chat items the web board already draws: the shape is src/hosts/vscode/protocol.ts ChatItem (owner, lead and note
// items; a lead item holds its turn's words and tool calls as steps, the way serve's chat gives them), only the fields
// a log can fill (keep LogChatItem a subset of ChatItem, so the page draws it as it is).
//
// logChat (text -> items) is the pure part; followLog follows the file through the Host's fs and run (polled; the
// caller picks the timer, e.g. everyMs). This file imports only types, so it runs under bun as well as in Claude Code.
import type { Host } from '../../engine/engine'

/** One step of a lead item: what the lead said, or one tool call (the tool's name and its short target). */
export type LogChatStep = { atMs: number; kind: 'text' | 'tool'; text: string; tool?: string; callId?: string; status?: 'completed' }

/**
 * A chat item read from the log: protocol.ts ChatItem's fields a log fills. `owner`: what the owner typed (`sent`
 * 'steered': typed while the lead worked); `lead`: one turn of the lead's (`text` its answer, the words at its end;
 * `steps` everything it said and every tool it called, in order); `note`: a prompt a plugin submitted (its first line)
 * or "Interrupted".
 */
export type LogChatItem = { key: string; who: 'owner' | 'lead' | 'note'; text: string; atMs: number; steps?: LogChatStep[]; sent?: 'steered' }

/** How often a caller polls the log (ms). */
export const POLL_MS = 1000

/** How many items are kept (the oldest go first). */
export const CHAT_CAP = 300

const NOTE_MAX = 160
const TOOL_TEXT_MAX = 160

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const oneLine = (t: string, max: number) => {
  const flat = t.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** A tool call in one short line: its description, else the file, path, pattern, command, address or query it got. */
export function toolTarget(input: unknown, depth = 0): string {
  if (Array.isArray(input)) return depth < 2 && input.length ? toolTarget(input[0], depth + 1) : ''
  const i = obj(input)
  if (!i) return ''
  for (const k of ['description', 'file_path', 'notebook_path', 'path', 'pattern', 'command', 'url', 'query', 'title', 'question', 'skill', 'prompt']) {
    const v = str(i[k])
    if (v.trim()) return oneLine(v, TOOL_TEXT_MAX)
  }
  for (const v of Object.values(i)) if (typeof v === 'string' && v.trim()) return oneLine(v, TOOL_TEXT_MAX)
  // e.g. AskUserQuestion's {questions: [{question: …}]}
  if (depth < 2) for (const v of Object.values(i)) if (v && typeof v === 'object') { const t = toolTarget(v, depth + 1); if (t) return t }
  return ''
}

/** A tool's name as the page shows it: an MCP tool "mcp__symcc__add" as "symcc add". */
const toolName = (name: string) => {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  return m ? `${m[1]} ${m[2]}` : name
}

/** What an owner's (user) line says: its text, or null when it is no message of the owner's (a tool's result, a meta line). */
function userText(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  if (content.some(b => obj(b)?.type === 'tool_result')) return null
  return content
    .map(b => (obj(b)?.type === 'text' ? str(obj(b)!.text) : ''))
    .filter(Boolean)
    .join('\n')
}

/** A slash command's line ("<command-name>/x</command-name>…<command-args>a</command-args>") as "/x a". */
function commandText(t: string): string | undefined {
  const name = /<command-name>([^<]*)<\/command-name>/.exec(t)?.[1]?.trim()
  if (!name) return undefined
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1]?.trim() ?? ''
  return `${name.startsWith('/') ? name : `/${name}`}${args ? ` ${args}` : ''}`
}

const PLUGIN_SENT = /^The (\S+) plugin sent a message:\s*/

/** T-2067: how a message the owner sent from the web board bound to this chat starts (claude/host.ts chatBind.say). */
export const WEB_SAID = 'From the web board: '
/** The owner's message `text` from the web board, as it is submitted. */
export const webSaid = (text: string) => `${WEB_SAID}${text}`
/** The owner's own words of a prompt the web board submitted (a plugin's frame around it allowed), or undefined. */
function fromWeb(t: string): string | undefined {
  const rest = t.replace(PLUGIN_SENT, '')
  return rest.startsWith(WEB_SAID) ? rest.slice(WEB_SAID.length) : undefined
}

/** The lead item at the end of `items` that this turn is still filling, if any. */
type Fold = { items: LogChatItem[]; open?: string }

function addLine(f: Fold, line: string, n: number): void {
  if (!line.trim()) return
  let o: Obj | undefined
  try {
    o = obj(JSON.parse(line))
  } catch {
    return
  }
  if (!o || o.isSidechain === true) return
  const atMs = Date.parse(str(o.timestamp)) || 0
  const key = str(o.uuid) || `line-${n}`
  if (o.type === 'user') {
    // lines Claude Code wrote itself, not the owner: meta lines (caveats, reminders, images, a peer's or a timer's
    // prompt), the summary after a compaction, lines kept for the transcript only
    if (o.isMeta === true || o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true || o.queueTranscriptOnly === true) return
    const t = userText(obj(o.message)?.content)
    if (t === null || !t.trim()) return
    const turn = str(o.turnOrigin)
    const plugin = obj(o.origin)?.kind === 'plugin'
    // a 'system' turn that is no plugin's prompt is Claude Code's own
    if (turn === 'system' && !plugin) return
    f.open = undefined
    if (/^\[Request interrupted by user/.test(t.trim())) return void f.items.push({ key, who: 'note', text: 'Interrupted', atMs })
    if (/<(local-command|bash)-(stdout|stderr)>/.test(t)) return
    const bash = /<bash-input>([\s\S]*?)<\/bash-input>/.exec(t)?.[1]
    if (bash !== undefined) return void f.items.push({ key, who: 'owner', text: `! ${bash.trim()}`, atMs })
    if (t.trimStart().startsWith('<task-notification>')) {
      const what = /<summary>([\s\S]*?)<\/summary>/.exec(t)?.[1]?.trim() || 'A background task finished'
      return void f.items.push({ key, who: 'note', text: oneLine(what, NOTE_MAX), atMs })
    }
    // T-2067: the owner's message from the bound web board is the owner's, with its words whole
    const web = fromWeb(t)
    if (web !== undefined && web.trim()) return void f.items.push({ key, who: 'owner', text: web, atMs })
    const sent = PLUGIN_SENT.exec(t)
    if (sent) {
      const first = t.slice(sent[0].length).split('\n').find(l => l.trim()) ?? `${sent[1]} plugin`
      return void f.items.push({ key, who: 'note', text: oneLine(first, NOTE_MAX), atMs })
    }
    // a prompt no person typed (a plugin's sent as the user, an SDK's): its first line, as a note
    if (plugin || (turn && turn !== 'human')) return void f.items.push({ key, who: 'note', text: oneLine(t.split('\n').find(l => l.trim()) ?? t, NOTE_MAX), atMs })
    return void f.items.push({ key, who: 'owner', text: commandText(t) ?? t, atMs })
  }
  if (o.type === 'attachment') {
    // a message the owner typed while the lead worked goes into the running turn
    const a = obj(o.attachment)
    if (a?.type !== 'queued_command' || (a.commandMode !== undefined && a.commandMode !== 'prompt')) return
    const kind = obj(a.origin)?.kind
    const t = str(a.prompt)
    // T-2067: one from the bound web board, sent while the lead worked
    const web = kind === 'plugin' ? fromWeb(t) : undefined
    if (web !== undefined && web.trim()) return void f.items.push({ key, who: 'owner', text: web, atMs, sent: 'steered' })
    if (kind !== undefined && kind !== 'human') return
    if (t.trim()) f.items.push({ key, who: 'owner', text: t, atMs, sent: 'steered' })
    return
  }
  if (o.type !== 'assistant') return
  const content = obj(o.message)?.content
  if (!Array.isArray(content)) return
  if (o.isApiErrorMessage === true) {
    // Claude Code's own line for a failed request: a note, not the lead's words
    const what = content.map(b => (obj(b)?.type === 'text' ? str(obj(b)!.text) : '')).find(t => t.trim())
    if (what) f.items.push({ key, who: 'note', text: oneLine(what, NOTE_MAX), atMs })
    f.open = undefined
    return
  }
  const steps: LogChatStep[] = []
  for (const b of content) {
    const c = obj(b)
    if (c?.type === 'text' && str(c.text).trim()) steps.push({ atMs, kind: 'text', text: str(c.text) })
    else if (c?.type === 'tool_use') steps.push({ atMs, kind: 'tool', tool: toolName(str(c.name) || 'tool'), text: toolTarget(c.input), ...(str(c.id) ? { callId: str(c.id) } : {}), status: 'completed' })
  }
  if (!steps.length) return
  const at = f.open ? f.items.findIndex(i => i.key === f.open) : -1
  const old = at >= 0 ? f.items.splice(at, 1)[0]! : undefined
  const all = [...(old?.steps ?? []), ...steps]
  // the answer is the words at the turn's end; a turn that ended on a tool call keeps its last words
  let end = all.length
  while (end > 0 && all[end - 1]!.kind === 'text') end--
  const said = all.slice(end).map(s => s.text)
  const text = said.length ? said.join('\n\n') : (all.filter(s => s.kind === 'text').pop()?.text ?? '')
  // the item moves to the end, so the list stays in the order things happened (a steered message came before it ended)
  f.items.push({ key: old?.key ?? `lead-${key}`, who: 'lead', text, atMs, steps: all })
  f.open = old?.key ?? `lead-${key}`
}

/**
 * Session log lines `text` (whole lines; a broken one is skipped) added to `items`, the chat read so far: the owner's
 * messages, the lead's turns (main chat only, no sidechains; no thinking, no tool results) and notes for plugin
 * prompts. `open` is the key of the lead item a later line still adds to (logChat's own answer gives it). At most `cap`
 * items are kept, the newest. The items given are not changed.
 */
export function logChat(text: string, items: readonly LogChatItem[] = [], open?: string, cap = CHAT_CAP): { items: LogChatItem[]; open?: string } {
  const f: Fold = { items: [...items], ...(open ? { open } : {}) }
  let n = items.length
  for (const line of String(text ?? '').split('\n')) addLine(f, line, n++)
  const kept = f.items.length > cap ? f.items.slice(f.items.length - cap) : f.items
  return { items: kept, ...(f.open && kept.some(i => i.key === f.open) ? { open: f.open } : {}) }
}

/** The UTF-8 size of `t` in bytes (no TextEncoder in every host). */
export function utf8Bytes(t: string): number {
  let n = 0
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < t.length) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

/** Where this session's log is: <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<folder>/<session>.jsonl; '' without a home or id. */
export async function sessionLogPath($: Pick<Host, 'env'>, root: string, id: string): Promise<string> {
  const home = (await $.env('HOME')) || (await $.env('USERPROFILE'))
  const base = (await $.env('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : '')
  if (!base || !id) return ''
  // the folder name as lead-usage.ts projectFolderName gives it (not imported: this file imports only types)
  return `${base}/projects/${String(root ?? '').replace(/[^a-zA-Z0-9]/g, '-')}/${id}.jsonl`
}

/** The most bytes one read takes (under the 4 MiB of output a run keeps). */
export const PART_BYTES = 3 * 1024 * 1024
/** How much of the log's end the first read takes, for the history (the items are capped anyway). */
export const START_BYTES = PART_BYTES

export type LogFollower = {
  /** reads what the log got since the last call; true when the items changed */
  poll: () => Promise<boolean>
  /** the chat so far (the newest `cap` items) */
  items: () => LogChatItem[]
}

/**
 * Follows log `path`: the first poll gives the history (the last START_BYTES of the log, at most `cap` items), each
 * later one only the lines added since. A half-written last line is read again once it ends; a log that got shorter
 * (replaced) is read again from its end's history; a missing or unreadable one gives nothing and never throws. Reads
 * run `tail -c +N path | head -c M` in the log's folder (the path and numbers are arguments, never in the shell text).
 */
export function followLog($: Pick<Host, 'fs' | 'run'>, path: string, cap = CHAT_CAP): LogFollower {
  let items: LogChatItem[] = []
  let open: string | undefined
  // bytes read up to (always the end of a whole line), or undefined before the first read
  let offset: number | undefined
  // a line longer than a whole part is skipped up to its end
  let skipping = false
  const cwd = path.slice(0, path.lastIndexOf('/')) || '/'
  const read = async (from: number, count: number): Promise<string | null> => {
    const r = await $.run(['sh', '-c', 'tail -c "+$1" "$2" | head -c "$3"', 'sh', String(from + 1), path, String(count)], { cwd, timeoutMs: 30_000 }).catch(() => null)
    if (!r || r.exitCode !== 0) return null
    return String(r.stdout ?? '')
  }
  // the bytes up to and with the first line end in that part, and whether there was one
  const firstLine = async (from: number, count: number): Promise<{ bytes: number; ended: boolean } | null> => {
    const r = await $.run(['sh', '-c', 'tail -c "+$1" "$2" | head -c "$3" | head -n 1 | wc -lc', 'sh', String(from + 1), path, String(count)], { cwd, timeoutMs: 30_000 }).catch(() => null)
    const m = r && r.exitCode === 0 ? /(\d+)\s+(\d+)/.exec(String(r.stdout ?? '')) : null
    if (!m) return null
    const bytes = Number(m[2])
    // nothing read (the log got shorter meanwhile): wait for the next poll
    return bytes > 0 ? { bytes, ended: Number(m[1]) > 0 } : null
  }
  async function poll(): Promise<boolean> {
    if (!path) return false
    const size = (await $.fs.stat(path).catch(() => null))?.size
    if (size === undefined) return false
    let changed = false
    if (offset !== undefined && size < offset) {
      // a new or rewritten log: start over
      changed = items.length > 0
      items = []
      open = undefined
      offset = undefined
      skipping = false
    }
    if (offset === undefined) {
      // the history: the log's last START_BYTES, from the first line that starts in them
      const from = Math.max(0, size - START_BYTES)
      offset = from
      skipping = from > 0
    }
    while (offset < size) {
      const count = Math.min(PART_BYTES, size - offset)
      if (skipping) {
        // read on from the end of the line `offset` is inside (its bytes counted by the shell: a cut inside a
        // character decodes to marks whose length is not the cut bytes')
        const line = await firstLine(offset, count)
        if (!line) return changed
        offset += line.bytes
        if (line.ended) skipping = false
        continue
      }
      const text = await read(offset, count)
      if (text === null) return changed
      const last = text.lastIndexOf('\n') + 1
      if (last === 0) {
        // no line end yet: wait for it, unless one line fills a whole part
        if (count < PART_BYTES) return changed
        offset += count
        skipping = true
        continue
      }
      const before = items
      // `offset` is always a line's start, so the text up to its last line end is whole characters
      const r = logChat(text.slice(0, last), items, open, cap)
      items = r.items
      open = r.open
      if (items.length !== before.length || items.some((x, i) => x !== before[i])) changed = true
      offset += utf8Bytes(text.slice(0, last))
      // a half-written line at the end waits for the next poll (one cut by a full part is read on now)
      if (last < text.length && count < PART_BYTES) break
    }
    return changed
  }
  return { poll, items: () => items }
}
