// T-2143: an `orgmem: edit` scout's own org-mem changes: reading the "org-mem changes:" block at the end of its report,
// the lead's lines about what was not read or not applied, and the part of the scout's instructions that explains the block.

/** One change an `orgmem: edit` scout asks for: remove note #n, or replace its text with `text`. */
export type ScoutOrgMemChange = { action: 'remove'; n: number } | { action: 'replace'; n: number; text: string }

/** At most this many changes from one report; the rest are not applied, and the lead is told (T-2150). */
export const SCOUT_ORG_MEM_CHANGES_MAX = 10

const CHANGES_HEAD = /^\s*(?:#+\s*)?\**\s*org-mem changes\s*:?\s*\**\s*:?\s*$/i
// T-2148: one number or a short list ("#12, #13", "#12 and #13", "#12 #13"), then the end or a reason after — – ( : or " - "
const REMOVE_LINE = /^remove\s+(?:notes?\s+)?(#?\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+)#?\d+)*)(?:\s*[—–(:].*|\s+-(?:\s.*)?)?$/i
const REPLACE_LINE = /^replace\s+(?:note\s+)?#?(\d+)\s+with\s+["“](.+?)["”]\s*(?:[—–(:-].*)?$/i

/**
 * The report's last "org-mem changes:" block: `found` when the heading is there, the `changes` read from the list
 * lines right under it (`- remove #12`, `- remove 12`, `- remove #12, #13`, `- replace #45 with "new text"`), up to the first line that is
 * neither a list line nor a code fence (```), and the list lines it could not read (`unread`, as written). Line ends
 * may be \r\n. Only remove and replace; the first change per note number wins. T-2150: a later change to the same
 * note, or one past SCOUT_ORG_MEM_CHANGES_MAX, is not applied and is listed in `dropped` with its reason.
 */
export function readOrgMemChanges(answer: string | undefined): { found: boolean; changes: ScoutOrgMemChange[]; unread: string[]; dropped: ScoutOrgMemDropped[] } {
  const lines = (answer ?? '').split('\n').map(l => l.replace(/\r/g, ''))
  let at = -1
  for (let i = lines.length - 1; i >= 0; i--) if (CHANGES_HEAD.test(lines[i]!)) { at = i; break }
  if (at < 0) return { found: false, changes: [], unread: [], dropped: [] }
  const out: ScoutOrgMemChange[] = []
  const unread: string[] = []
  const dropped: ScoutOrgMemDropped[] = []
  const seen = new Set<number>()
  for (const raw of lines.slice(at + 1)) {
    if (!raw.trim() || /^\s*(?:```|~~~)/.test(raw)) continue
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(raw)
    if (!item) break
    const body = item[1]!.trim().replace(/^`(.*)`$/, '$1')
    const rm = REMOVE_LINE.exec(body)
    const rp = rm ? null : REPLACE_LINE.exec(body)
    const ns = rm ? rm[1]!.match(/\d+/g)!.map(Number) : [Number(rp?.[1])]
    const text = rp?.[2]?.trim()
    if (!ns.every(n => n > 0) || (rp && !text)) { unread.push(body); continue }
    for (const n of ns) {
      const line = rp ? body : `remove #${n}`
      if (seen.has(n)) { dropped.push({ line, reason: `note #${n} already changed in this block` }); continue }
      if (out.length >= SCOUT_ORG_MEM_CHANGES_MAX) { dropped.push({ line, reason: `over the ${SCOUT_ORG_MEM_CHANGES_MAX}-change limit` }); continue }
      seen.add(n)
      out.push(rp ? { action: 'replace', n, text: text! } : { action: 'remove', n })
    }
  }
  return { found: true, changes: out, unread, dropped }
}

/** A change of the block that was read but not applied: `line` (a replace as written, a remove as `remove #n`) and why. */
export type ScoutOrgMemDropped = { line: string; reason: string }

/** The changes in the report's last "org-mem changes:" block (see readOrgMemChanges). */
export function parseOrgMemChanges(answer: string | undefined): ScoutOrgMemChange[] {
  return readOrgMemChanges(answer).changes
}

/** The lead's line about list lines of an "org-mem changes:" block that were not understood, or null when there are none. */
export function orgMemUnreadNews(unread: readonly string[]): string | null {
  if (!unread.length) return null
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
  return `org-mem changes: ${unread.length} line${unread.length === 1 ? '' : 's'} not understood, not applied: ${cut(unread.map(l => `"${cut(l, 80)}"`).join(', '), 300)}`
}

/** T-2150: the lead's line about changes of the block that were read but not applied (see readOrgMemChanges), or null. */
export function orgMemDroppedNews(dropped: readonly ScoutOrgMemDropped[]): string | null {
  if (!dropped.length) return null
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
  return `org-mem changes: ${dropped.length} not applied: ${cut(dropped.map(d => `"${cut(d.line, 60)}" (${d.reason})`).join(', '), 600)}`
}

/**
 * What an `orgmem: edit` scout reads after its own instructions: the whole org-mem, numbered as at its start (`list`,
 * as orgmem list shows it), and how to write the block the engine applies after the run.
 */
export function orgMemEditPart(list: string): string {
  return [
    'You may change org-mem yourself (this scout has `orgmem: edit`): remove a note, or replace its text. To do it, end your report with this block, one change per line (only remove and replace):',
    '',
    'org-mem changes:',
    '- remove #12',
    '- replace #45 with "the new text, at most 100 characters"',
    '',
    `At most ${SCOUT_ORG_MEM_CHANGES_MAX} changes a run, and one change per note: later ones are not applied (the lead is told).`,
    'The numbers are the ones in the list below (org-mem as it is now). After your run symcc applies each change with the same checks as the lead\'s orgmem tool (100 characters, no duplicates); a note that changed in the meantime is skipped. Every change can be undone by the lead. New notes and topic changes stay suggestions for the lead: write them in your report, not in the block. No changes: leave the block out.',
    '',
    'Org-mem now:',
    list.trim() || '(empty)',
  ].join('\n')
}
