// The lead's tokens, read from Claude Code's own session logs. Only the Claude Code adapter knows where they
// are and what their lines look like; core/stats.ts works on LeadCall lists (see TeamInput there).
import { jsonObj, tokenCount, rangeSpan, type LeadCall, type StatsRange, shortHome } from '../../engine/engine'
import type { Host, LeadUsage } from '../../engine/engine'
import { usageTokens, type ClaudeUsage } from './usage'

/** Where the lead's calls come from, as /<name>-stats full says it ("…, from <this>"). */
export const LEAD_LOGS = "Claude Code's session logs"

/**
 * The lead's calls in one session log (Claude Code's <session>.jsonl): only assistant lines of the main chat
 * (not sidechains) with usage; only the usage numbers are read. A call written over several lines counts once.
 */
export function leadCalls(jsonl: string, session?: string): LeadCall[] {
  const byId = new Map<string, LeadCall>()
  let n = 0
  for (const line of String(jsonl ?? '').split('\n')) {
    if (!line.includes('"usage"')) continue
    const o = jsonObj(line)
    if (!o || o.type !== 'assistant' || o.isSidechain === true) continue
    const m = o.message as { id?: unknown; usage?: Record<string, unknown> } | undefined
    const u = m?.usage
    if (!u || typeof u !== 'object') continue
    const tokens = usageTokens(u as ClaudeUsage)
    if (!tokens) continue
    const id = typeof m!.id === 'string' && m!.id ? m!.id : `line-${n++}`
    const atMs = Date.parse(typeof o.timestamp === 'string' ? o.timestamp : '')
    const old = byId.get(id)
    if (!old || tokenCount(tokens) > tokenCount(old.tokens)) byId.set(id, { id, atMs, ...(session ? { session } : {}), tokens, from: LEAD_LOGS })
  }
  return [...byId.values()]
}

/** Claude Code's folder name for a project path under ~/.claude/projects: every character not a letter or digit becomes "-". */
export const projectFolderName = (root: string) => String(root ?? '').replace(/[^a-zA-Z0-9]/g, '-')

/** The last name in session log lines `text` ({"type":"custom-title","customTitle":"api-refactor"}, written by /rename or --name), or undefined. */
export function lastTitle(text: string): string | undefined {
  let title: string | undefined
  for (const line of String(text ?? '').split('\n')) {
    if (!line.includes('"customTitle"')) continue
    try {
      const t = (JSON.parse(line) as { customTitle?: unknown }).customTitle
      if (typeof t === 'string' && t.trim()) title = t.trim()
    } catch {
      // a broken line is skipped
    }
  }
  return title
}

/** T-1947: per session log path: how many bytes were already searched for a name, and the last name found there. */
export type TitleCache = Map<string, { offset: number; title?: string }>
const titlesSeen: TitleCache = new Map()

/**
 * T-1277: this session's name: Claude Code writes it into the session log (~/.claude/projects/<folder>/<session>.jsonl)
 * when the owner runs /rename or starts with --name; the plugin API has no call for it. Only the lines that hold
 * "customTitle" are read (grep, so a big log is no problem). undefined when the session has no name.
 *
 * T-1947: the bytes already searched are remembered per log, so each call greps only what was added since (tail -c,
 * the path and offset are arguments, never in the shell text); the last name found wins. A log that got shorter (a
 * new or rewritten one) is searched again from the start.
 */
export async function sessionName($: Pick<Host, 'env' | 'run' | 'fs'>, root: string, id: string, seen: TitleCache = titlesSeen): Promise<string | undefined> {
  const home = (await $.env('HOME')) || (await $.env('USERPROFILE'))
  const base = (await $.env('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : '')
  if (!base || !id) return undefined
  const path = `${base}/projects/${projectFolderName(root)}/${id}.jsonl`
  const size = (await $.fs.stat(path).catch(() => null))?.size
  if (size === undefined) {
    seen.delete(path)
    return undefined
  }
  const old = seen.get(path)
  const from = old && old.offset <= size ? old : { offset: 0 }
  if (from.offset === size) return from.title
  const r = await $.run(['sh', '-c', 'tail -c "+$1" "$2" | grep -h \'"customTitle"\'', 'sh', String(from.offset + 1), path], { cwd: path.slice(0, path.lastIndexOf('/')) || '/', timeoutMs: 10_000 }).catch(() => null)
  // grep's 1 is "no name in the new bytes": the last one found stays; anything else is searched again next time
  if (!r || (r.exitCode !== 0 && r.exitCode !== 1)) return from.title
  const title = (r.exitCode === 0 ? lastTitle(String(r.stdout ?? '')) : undefined) ?? from.title
  seen.set(path, { offset: size, ...(title ? { title } : {}) })
  return title
}

/** The most $.fs.read takes (Claude Code refuses a bigger file). */
export const READ_LIMIT = 4 * 1024 * 1024
/** The size in MiB of one part a bigger log is read in (under the 4 MiB of stdout $.process.run keeps). */
export const PART_MIB = 3

/**
 * The usage lines of a session log too big for $.fs.read: read in parts of PART_MIB MiB with dd (the path is an
 * argument, never in a shell string), keeping only the lines that hold "usage". A line cut between two parts is
 * joined again. null when a part can't be read.
 *
 * T-778: dd runs in the log's own folder. Without a cwd, Claude Code starts it in the session's working folder,
 * which a shell `cd` of the lead moves (e.g. into a task's worktree); once that worktree is removed, every dd failed
 * to start (ENOENT) and the lead showed 0 tokens.
 */
export async function bigLogUsageLines($: Pick<Host, 'run'>, path: string, size?: number): Promise<string | null> {
  const keep: string[] = []
  let carry = ''
  const cwd = path.slice(0, path.lastIndexOf('/')) || '/'
  for (let part = 0; part < 100_000; part++) {
    // the listing's size says where the log ends: no extra dd that comes back empty
    if (size !== undefined && part * PART_MIB * 1048576 >= size) break
    const r = await $.run(['dd', `if=${path}`, 'bs=1048576', `skip=${part * PART_MIB}`, `count=${PART_MIB}`], { cwd, timeoutMs: 60_000 }).catch(() => null)
    // a cut part (over the 4 MiB $.process.run keeps) would lose lines: say the log can't be read instead
    if (!r || r.exitCode !== 0 || (r as { isStdoutTruncated?: boolean }).isStdoutTruncated) return null
    const text = String(r.stdout ?? '')
    if (!text) break
    const lines = (carry + text).split('\n')
    carry = lines.pop() ?? ''
    for (const l of lines) if (l.includes('"usage"')) keep.push(l)
  }
  if (carry.includes('"usage"')) keep.push(carry)
  return keep.join('\n')
}

/** T-1519/T-1546: per log path: the calls read, with the size and change time they were read at. */
export type LogCache = Map<string, { size: number; mtimeMs: number; calls: LeadCall[] }>

/**
 * The lead's tokens for project folder `root`: the plugin API gives no per-session token counts (only this session's
 * $ total), so they are read from Claude Code's own session logs, ~/.claude/projects/<this project's folder>/<session>.jsonl.
 * Read-only, only this project's folder, only the usage numbers (see leadCalls). For a days range, logs not written
 * to since the range began are skipped. A log over 4 MiB (too big for $.fs.read) is read in parts (bigLogUsageLines);
 * one that still can't be read is counted in `leadUnread`, so the stats say the figure is short.
 */
export async function leadUsage($: Pick<Host, 'env' | 'fs' | 'run'>, root: string, range: StatsRange, nowMs: number, cache?: LogCache): Promise<LeadUsage> {
  const home = (await $.env('HOME')) || (await $.env('USERPROFILE'))
  const base = (await $.env('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : '')
  if (!base) return { leadProblem: "can't find Claude Code's folder (no HOME)" }
  const dir = `${base}/projects/${projectFolderName(root)}`
  const files = await $.fs.list(dir).catch(() => null)
  if (!files) return { leadProblem: `no session logs in ${shortHome(dir, home)}` }
  const from = rangeSpan(range, [], nowMs).from
  const seen: LogCache = cache ?? new Map()
  // logs no longer in the folder are dropped from the cache
  for (const p of [...seen.keys()]) if (p.startsWith(`${dir}/`) && !files.some(f => `${dir}/${f.name}` === p)) seen.delete(p)
  // a resumed session's log may repeat calls of the one before: each call counts once
  const lead = new Map<string, LeadCall>()
  let sessions = 0
  let unread = 0
  for (const f of files) {
    if (f.kind !== 'file' || !f.name.endsWith('.jsonl')) continue
    if (range.kind === 'days' && from !== undefined && f.mtimeMs < from) continue
    const path = `${dir}/${f.name}`
    // T-1519: a log whose size and change time are the same as at the last read is not read again
    const old = seen.get(path)
    let calls: LeadCall[]
    if (old && old.size === f.size && old.mtimeMs === f.mtimeMs) calls = old.calls
    else {
      let text = f.size > READ_LIMIT ? null : await $.fs.read(path).catch(() => null)
      if (text === null) text = await bigLogUsageLines($, path, f.size)
      if (text === null) { seen.delete(path); unread++; continue }
      calls = leadCalls(String(text), f.name.slice(0, -'.jsonl'.length))
      seen.set(path, { size: f.size, mtimeMs: f.mtimeMs, calls })
    }
    if (calls.length) sessions++
    for (const c of calls) lead.set(c.id, c)
  }
  return { lead: [...lead.values()], leadSessions: sessions, leadFrom: LEAD_LOGS, ...(unread ? { leadUnread: unread } : {}) }
}
