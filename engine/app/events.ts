// Task events (T-616): every board write (see writeBoard in store.ts) compares each task before and after and emits
// what changed (phaseEvents in core/events.ts). writeBoard itself keeps the activity log, .<name>/events.jsonl
// (logTaskEvents, appended outside the board lock, not waited on by the write; a command line waits at its end with logsWritten), and adds the timeline's stage lines (withStageTimeline); the listeners here
// get the events only after the board lock is let go, so a listener may write the board itself.
import type { TaskEvent } from '../core/events'
import type { Host } from '../host'
import { S } from './state'

export type { TaskEvent } from '../core/events'

/** A listener gets the events of one board write (never empty), in order, and the host that wrote it. */
export type TaskEventListener = (events: readonly TaskEvent[], host: Host) => void | Promise<void>

/** Past this size the activity log is moved to an archive (eventsArchiveFile) and a fresh one started (about 5,000 lines). */
export const EVENTS_MAX_BYTES = 512 * 1024

/** The activity log, inside the project's data folder. */
export const eventsFile = () => `${S.root}/${S.N.dir}/events.jsonl`

/** Where a full activity log goes: events-archive-<UTC time>.jsonl, next to it. */
export const eventsArchiveFile = (d = new Date()) => `${S.root}/${S.N.dir}/events-archive-${d.toISOString().replace(/[:.]/g, '-')}.jsonl`

/**
 * The shell script of one append: $1 the text, $2 the file, $3 its size limit, $4 the archive. A file past the limit
 * (its size from `wc -c`, never read by symcc) is renamed to the archive first; then the text and a newline are appended.
 */
export const APPEND_SCRIPT = 'if [ -f "$2" ] && [ "$(wc -c < "$2")" -gt "$3" ]; then mv -n "$2" "$4"; fi; printf "%s\\n" "$1" >> "$2"'

/**
 * Appends `text` and a newline to `file` with one shell command (no read by symcc, no lock), moving a full file
 * (past `maxBytes`) to `archive` first. Shared by the evidence file and the activity log.
 */
export async function appendLine(host: Host, file: string, text: string, maxBytes: number, archive: string): Promise<void> {
  await host.run(['sh', '-c', APPEND_SCRIPT, 'sh', text, file, String(maxBytes), archive])
}

/** The activity log writes started and not yet done; each starts after the one before, so the lines stay in order. */
let pending: Promise<unknown> = Promise.resolve()

/**
 * Settles once no activity log write is left (each done or failed): one started while it waits is waited for too
 * (T-1666: a board write landing just after the wait began, e.g. a start taken back at a quick exit, kept its line).
 */
/**
 * Settles once no write is left (each done or failed): get() is read fresh on every pass, so a write started
 * while it waits is waited for too (T-1666). Used by eventsWritten and evidenceWritten (evidence.ts); it lives here,
 * not in limits.ts, because importing limits.ts from this file makes an import loop (org-mem.ts would call
 * onTaskEvent before this file is loaded).
 */
export async function drained(get: () => Promise<unknown>): Promise<void> {
  for (let p = get(); ; p = get()) {
    await p.catch(() => undefined)
    if (p === get()) return
  }
}

export function eventsWritten(): Promise<void> {
  return drained(() => pending)
}

/** Forgets the writes started so far (a plugin reload; tests). */
export function resetEvents() {
  pending = Promise.resolve()
}

/**
 * Appends `events` to the activity log, one JSON line each, in one append. Writes run one after the other; the
 * answer settles when this one is done, and never fails (a failure is ignored).
 */
export function logEvents(events: readonly TaskEvent[], host: Host): Promise<void> {
  if (!S.root || !events.length) return Promise.resolve()
  const file = eventsFile()
  const text = events.map(e => JSON.stringify(e)).join('\n')
  const archive = eventsArchiveFile()
  const run = pending.then(() => appendLine(host, file, text, EVENTS_MAX_BYTES, archive)).catch(() => undefined)
  pending = run
  return run
}

const listeners = new Set<TaskEventListener>()
/** Listeners that failed and were already reported (each one is reported once). */
const failed = new WeakSet<object>()

/** Calls `fn` with the events of every board write from now on; answers a function that stops it. */
export function onTaskEvent(fn: TaskEventListener): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Reports a failed listener (or log write) `fn` once. Never throws. */
function reportOnce(host: Host, fn: object, what: string, e: unknown) {
  if (failed.has(fn)) return
  failed.add(fn)
  try {
    host.ui.toast(S.N.toast(`${what}: ${(e as Error)?.message ?? String(e)}`))
  } catch {
    // nothing more to do
  }
}

/** Starts adding `events` to the activity log (logEvents) and answers at once, never waiting for it; never throws. */
export function logTaskEvents(host: Host, events: readonly TaskEvent[]): void {
  if (!events.length) return
  void logEvents(events, host)
}

/**
 * Hands `events` to every listener, one after the other. A listener that throws (or whose promise fails) never
 * stops the others or the board write; the owner is told once per listener. Never throws. Called after the board
 * lock is let go (never inside `locked`), so a listener that writes the board (change) doesn't wait on itself.
 */
export async function emitTaskEvents(host: Host, events: readonly TaskEvent[]): Promise<void> {
  if (!events.length) return
  for (const fn of [...listeners]) {
    try {
      await fn(events, host)
    } catch (e) {
      reportOnce(host, fn, 'a task event listener failed', e)
    }
  }
}
