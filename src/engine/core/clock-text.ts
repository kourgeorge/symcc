// T-1590: the short date and time texts ("Nov 18 22:49", "Nov 11, 09:30"), in one place. This file imports nothing, so any
// file can use it without pulling in settings or board-file (that once made src/tests/events.test.ts fail to load).

/** The months' short names, January first. */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const two = (n: number) => String(n).padStart(2, '0')

/** The owner's time zone offset now, in minutes east of UTC. */
export const localOffset = (atMs: number = Date.now()) => -new Date(atMs).getTimezoneOffset()

/**
 * A short local date and time from an ISO time (stored in UTC), like "Nov 11, 09:30"; "?" when there is none or it
 * can't be read. `offsetMin` is the time zone (as localOffset; by default the owner's at that moment). Both hosts'
 * task pages use it, so they show the same text.
 */
export function when(iso: string, offsetMin?: number): string {
  const ms = Date.parse(iso || '')
  if (!Number.isFinite(ms)) return '?'
  const off = offsetMin ?? localOffset(ms)
  const shifted = ms + off * 60_000
  // Out of Date's range (or a NaN offset): format() would throw, so show "?" rather than break the page draw.
  if (Number.isNaN(new Date(shifted).getTime())) return '?'
  return whenFormat().format(shifted)
}

// T-1920: one formatter for every `when` call; toLocaleString built a new one each time (most of a VS Code panel draw).
let whenFmt: Intl.DateTimeFormat | undefined
const whenFormat = () =>
  (whenFmt ??= new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }))

/** A time as the owner reads it, in the local time zone: "Nov 23 09:26". */
export function startedText(ms: number): string {
  const d = new Date(ms)
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`
}
