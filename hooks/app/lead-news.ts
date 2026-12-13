// T-1680: the lead's news as a subscription plus a lasting log (the outbox pattern).
// Each board update built for the lead (buildUpdate in tell.ts) is given to every listener in memory, in order
// (onLeadNews), and appended as one JSON line to .symcc/lead-news.jsonl with an id that keeps increasing, also across
// restarts. A listener that was away (or a symcc that restarted) catches up with leadNewsSince. The append is the
// shared one of the activity log and the evidence file (appendLine): outside the board lock, not waited on by the
// caller, the file moved to an archive past LEAD_NEWS_MAX_BYTES.
import { appendLine, drained } from './events'
import { S } from './state'
import type { Host } from '../host'

/** One update for the lead: its id (increasing), when, whether it was urgent, its text, and the tasks it names. */
export type LeadNews = { id: number; at: string; urgent: boolean; text: string; tasks?: string[] }

export type LeadNewsListener = (news: LeadNews) => void | Promise<void>

/** Past this size the news log is moved to an archive and a fresh one started. */
export const LEAD_NEWS_MAX_BYTES = 512 * 1024

/** How many updates leadNewsSince returns at most, and how many with no id given (the latest). */
export const NEWS_SINCE_MAX = 20
export const NEWS_LATEST = 5

export const leadNewsFile = () => `${S.root}/${S.N.dir}/lead-news.jsonl`
const archiveFile = (d = new Date()) => `${S.root}/${S.N.dir}/lead-news-archive-${d.toISOString().replace(/[:.]/g, '-')}.jsonl`

const listeners: LeadNewsListener[] = []
let pending: Promise<unknown> = Promise.resolve()
let lastId = 0
let loadedFor = ''
let lastHost: Host | undefined

/** Calls `listener` with each update, in order, in memory. Returns the function that stops it. */
export function onLeadNews(listener: LeadNewsListener): () => void {
  listeners.push(listener)
  return () => {
    const i = listeners.indexOf(listener)
    if (i >= 0) listeners.splice(i, 1)
  }
}

/** The host the engine last told the lead with (the news log is written with it; takeBoardUpdate has none of its own). */
export function newsHost(host: Host) {
  lastHost = host
}

/** Settles once no news write is left (tests, and the end of a session through logsWritten). */
export function leadNewsWritten(): Promise<void> {
  return drained(() => pending)
}

/** Forgets the ids and writes so far, as a restart would (listeners stay). For tests and a plugin reload. */
export function resetLeadNews() {
  pending = Promise.resolve()
  lastId = 0
  loadedFor = ''
  lastHost = undefined
}

const parseLines = (text: string): LeadNews[] => {
  const out: LeadNews[] = []
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    try {
      const n = JSON.parse(l) as LeadNews
      if (typeof n.id === 'number' && typeof n.text === 'string') out.push(n)
    } catch {
      // a half-written line: skip it
    }
  }
  return out
}

/** Gives one built update to every listener and appends it to the log; never throws, never waits for the caller. */
export function publishNews(update: { urgent: boolean; text: string }, host: Host | undefined = lastHost) {
  if (!host || !S.root) return
  const h = host
  // the fixed reply hint at the end ("like ✓ T-5 merged ...") names T-5 in every update: look only above it
  const above = update.text.split(/\n\n(?:Reply with one short line|Lead: decide)/)[0]!
  const tasks = [...new Set(above.match(/\bT-\d+\b/g) ?? [])]
  const run = pending
    .then(async () => {
      const file = leadNewsFile()
      if (loadedFor !== file) {
        lastId = Math.max(0, ...parseLines(await h.fs.read(file).catch(() => '')).map(n => n.id))
        loadedFor = file
      }
      const news: LeadNews = { id: ++lastId, at: new Date().toISOString(), urgent: update.urgent, text: update.text, ...(tasks.length ? { tasks } : {}) }
      for (const l of [...listeners]) {
        try {
          void Promise.resolve(l(news)).catch(() => undefined)
        } catch {
          // a listener that throws stops no other and not the engine
        }
      }
      await appendLine(h, file, JSON.stringify(news), LEAD_NEWS_MAX_BYTES, archiveFile())
    })
    .catch(() => undefined)
  pending = run
}

/**
 * The updates after `id`, oldest first, at most NEWS_SINCE_MAX, and `last`: the id of the newest one returned (so the
 * next call continues from it); with none new, `id` again (or the log's newest id). With no `id`, the latest NEWS_LATEST.
 */
export async function leadNewsSince(host: Host, id?: number): Promise<{ updates: LeadNews[]; last: number }> {
  await leadNewsWritten()
  const all = parseLines(await host.fs.read(leadNewsFile()).catch(() => ''))
  const updates = id === undefined ? all.slice(-NEWS_LATEST) : all.filter(n => n.id > id).slice(0, NEWS_SINCE_MAX)
  const newest = all.length ? all[all.length - 1]!.id : 0
  const last = updates.length ? updates[updates.length - 1]!.id : id === undefined ? newest : Math.min(id, newest)
  return { updates, last }
}
