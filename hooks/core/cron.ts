// A small cron reader for scouts: five fields (minute hour day-of-month month day-of-week), in the machine's local
// time. Supports *, lists (1,3), ranges (1-5), steps (*/15, 1-30/5), and month and day names (jan, mon).

export type CronSpec = {
  /** the cron text, one space between fields */
  text: string
  minute: number[]
  hour: number[]
  dom: number[]
  month: number[]
  /** 0 = Sunday .. 6 = Saturday (7 is read as 0) */
  dow: number[]
  domStar: boolean
  dowStar: boolean
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

function valueOf(t: string, min: number, max: number, names?: readonly string[], nameBase = 0): number | null {
  if (/^\d+$/.test(t)) {
    const n = Number(t)
    return n >= min && n <= max ? n : null
  }
  const i = names ? names.indexOf(t.toLowerCase()) : -1
  return i >= 0 ? i + nameBase : null
}

function fieldOf(text: string, min: number, max: number, names?: readonly string[], nameBase = 0): number[] | null {
  const out = new Set<number>()
  for (const item of text.split(',')) {
    const [base = '', step, extra] = item.split('/')
    if (extra !== undefined || !base) return null
    let by = 1
    if (step !== undefined) {
      if (!/^\d+$/.test(step) || Number(step) < 1) return null
      by = Number(step)
    }
    let from: number | null
    let to: number | null
    if (base === '*') {
      from = min
      to = max
    } else if (base.includes('-')) {
      const [a = '', b = '', more] = base.split('-')
      if (more !== undefined) return null
      from = valueOf(a, min, max, names, nameBase)
      to = valueOf(b, min, max, names, nameBase)
    } else {
      from = valueOf(base, min, max, names, nameBase)
      to = step !== undefined ? max : from
    }
    if (from === null || to === null || from > to) return null
    for (let n = from; n <= to; n += by) out.add(n)
  }
  return out.size ? [...out].sort((a, b) => a - b) : null
}

/** The cron in `text`, or null when it isn't a valid five-field cron or never happens. */
export function parseCron(text: string): CronSpec | null {
  const spec = parseCronFields(text)
  // a cron that never happens (0 0 31 2 *) is as bad as one that does not parse
  return spec && cronNext(spec, Date.now()) !== null ? spec : null
}

/** True when `text` is a well-formed five-field cron that never happens (0 0 31 2 *: no such date). */
export function cronNeverHappens(text: string): boolean {
  const spec = parseCronFields(text)
  return !!spec && cronNext(spec, Date.now()) === null
}

function parseCronFields(text: string): CronSpec | null {
  const parts = text.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const [mi, ho, dm, mo, dw] = parts as [string, string, string, string, string]
  const minute = fieldOf(mi, 0, 59)
  const hour = fieldOf(ho, 0, 23)
  const dom = fieldOf(dm, 1, 31)
  const month = fieldOf(mo, 1, 12, MONTHS, 1)
  const dowRaw = fieldOf(dw, 0, 7, DAYS, 0)
  if (!minute || !hour || !dom || !month || !dowRaw) return null
  const dow = [...new Set(dowRaw.map(n => n % 7))].sort((a, b) => a - b)
  return { text: parts.join(' '), minute, hour, dom, month, dow, domStar: dm.startsWith('*'), dowStar: dw.startsWith('*') }
}

function dayMatches(c: CronSpec, day: Date): boolean {
  if (!c.month.includes(day.getMonth() + 1)) return false
  const d = c.dom.includes(day.getDate())
  const w = c.dow.includes(day.getDay())
  if (c.domStar && c.dowStar) return true
  if (c.domStar) return w
  if (c.dowStar) return d
  return d || w
}

/** Whether the minute that `ms` falls in is one of the cron's times. */
export function cronMatches(c: CronSpec, ms: number): boolean {
  const d = new Date(ms)
  return dayMatches(c, d) && c.hour.includes(d.getHours()) && c.minute.includes(d.getMinutes())
}

/** The first cron time at or after `fromMs` (whole minutes, local time), or null when there is none in the next years. */
export function cronNext(c: CronSpec, fromMs: number): number | null {
  const from = Math.ceil(fromMs / 60_000) * 60_000
  const start = new Date(from)
  let day = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  for (let i = 0; i < 3000; i++, day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
    if (!dayMatches(c, day)) continue
    for (const h of c.hour) {
      for (const m of c.minute) {
        const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0)
        if (t.getHours() !== h || t.getMinutes() !== m) continue
        if (t.getTime() >= from) return t.getTime()
      }
    }
  }
  return null
}

/**
 * When a scout with cron `c` runs next after a run at `lastMs`. With no `everyMinutes` (0) it is the next cron time.
 * With `everyMinutes` the cron times are a window: the first cron time at least that long after the run.
 */
export function cronAfterRun(c: CronSpec, everyMinutes: number, lastMs: number): number | null {
  // the scout starts a few seconds after its cron time: count the gap from that minute, or equal gaps skip every other slot
  return cronNext(c, everyMinutes >= 1 ? Math.floor(lastMs / 60_000) * 60_000 + everyMinutes * 60_000 : lastMs + 1)
}

/**
 * When a scout with cron `c` is due, as the timer is set after a start: counted from its last run (`lastMs`, NaN when
 * it never ran). `overdue` is true when that time is already past (a missed slot): the caller runs it soon, once.
 * A scout that never ran waits for the next cron time. null when the cron never comes.
 */
export function cronDue(c: CronSpec, everyMinutes: number, lastMs: number, nowMs: number): { at: number; overdue: boolean } | null {
  if (!Number.isFinite(lastMs)) {
    const at = cronNext(c, nowMs)
    return at === null ? null : { at, overdue: false }
  }
  const at = cronAfterRun(c, everyMinutes, lastMs)
  return at === null ? null : { at, overdue: at <= nowMs }
}

/** A cron in plain words ("weekdays at 9:00", "every day at 6:30", "Mondays at 9:00"), or "cron <text>" when it can't be put in plain words. */
export function cronWords(c: CronSpec): string {
  const plain = `cron ${c.text}`
  if (c.minute.length !== 1 || c.hour.length !== 1 || c.dom.length !== 31 || c.month.length !== 12) return plain
  const at = `${c.hour[0]}:${String(c.minute[0]).padStart(2, '0')}`
  const days = c.dow.join(',')
  if (c.dow.length === 7) return `every day at ${at}`
  if (days === '1,2,3,4,5') return `weekdays at ${at}`
  if (days === '0,6') return `weekends at ${at}`
  if (c.dow.length === 1) return `${DAY_NAMES[c.dow[0]!]} at ${at}`
  return plain
}
