// T-2053: the Live tab's Lead rules section, the same on every board (the web board, VS Code/Cursor, OpenCode's TUI,
// Claude Code's terminal and /<name> status): the rules in .<name>/lead.md under their three parts (Decide on your own,
// Always ask, How to work), then "Latest changes", the newest lines of .<name>/lead-rules-history.jsonl with their date
// and reason. leadRulesLive works out its words and order once (the app puts it in the view as `lead_rules`);
// liveLeadRules makes its terminal lines. Read-only: the lead changes the rules with its rules tool (app/lead-rules.ts).
import { leadRulesChanges, leadRulesOf, LEAD_RULES_PARTS, type LeadRulesChange } from './lead-rules'
import { type LiveSeg, type LiveTone, LIVE_SECTIONS, liveHeading, liveInner } from './live-seg'
import { dayOf } from './days'
import { textWidth } from './width'

/** How many history lines "Latest changes" shows. */
export const LEAD_RULES_CHANGES_SHOWN = 5

/** The section's data: its title, each part with its rules (none when the file has no rules; `empty` then says so),
 *  what a part without rules shows, and the newest changes first (each with its local date, what changed and why). */
export type LeadRulesLive = {
  title: string
  parts: { name: string; rules: string[] }[]
  none: string
  empty: string
  changesLabel: string
  changes: { date: string; what: string; reason: string }[]
  /** what goes between a change and its reason */
  reasonSep: string
}

/** What the section says when lead.md has no rules. */
export const LEAD_RULES_LIVE_EMPTY = 'No rules yet: the lead adds them when you say so.'

/** A rule's text on one line. */
const oneLine = (s: string | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** One history line in words ("added to Always ask: "…""). */
export function leadRulesChangeText(c: LeadRulesChange): string {
  const q = (s: string | undefined) => `"${oneLine(s)}"`
  if (c.action === 'add') return `added to ${c.part}: ${q(c.new)}`
  if (c.action === 'remove') return `removed from ${c.part}: ${q(c.old)}`
  const to = oneLine(c.new) && oneLine(c.new) !== oneLine(c.old) ? ` → ${q(c.new)}` : ''
  if (c.from && c.from !== c.part) return `moved from ${c.from} to ${c.part}: ${q(c.old)}${to}`
  return `changed in ${c.part}: ${q(c.old)}${to}`
}

/**
 * The section from lead.md's text and the history file's text (either may be missing): every rule under its part, in
 * the file's order, and the newest LEAD_RULES_CHANGES_SHOWN history lines, newest first, each dated in the owner's local
 * day (`offsetMin`, minutes east of UTC).
 */
export function leadRulesLive(rulesText: string | null | undefined, historyText: string | null | undefined, offsetMin = 0): LeadRulesLive {
  const rules = leadRulesOf(rulesText)
  const parts = rules.length ? LEAD_RULES_PARTS.map(name => ({ name, rules: rules.filter(r => r.part === name).map(r => oneLine(r.text)) })) : []
  const changes = leadRulesChanges(historyText)
    .slice(-LEAD_RULES_CHANGES_SHOWN)
    .reverse()
    .map(c => ({ date: dayOf(Date.parse(c.at), offsetMin), what: leadRulesChangeText(c), reason: oneLine(c.reason) }))
  return { title: LIVE_SECTIONS.leadRules, parts, none: '(none yet)', empty: rules.length ? '' : LEAD_RULES_LIVE_EMPTY, changesLabel: 'Latest changes', changes, reasonSep: ' — ' }
}

/** The section's data as the view holds it, or null when it isn't one (an older view file). */
export function leadRulesIn(x: unknown): LeadRulesLive | null {
  const o = x as Partial<LeadRulesLive> | null
  if (!o || typeof o !== 'object' || !Array.isArray(o.parts) || !Array.isArray(o.changes)) return null
  const s = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    title: s(o.title) || LIVE_SECTIONS.leadRules,
    parts: o.parts.filter(p => p && typeof p === 'object').map(p => ({ name: s(p.name), rules: Array.isArray(p.rules) ? p.rules.map(s) : [] })),
    none: s(o.none),
    empty: s(o.empty),
    changesLabel: s(o.changesLabel),
    changes: o.changes.filter(c => c && typeof c === 'object').map(c => ({ date: s(c.date), what: s(c.what), reason: s(c.reason) })),
    reasonSep: s(o.reasonSep),
  }
}

/** The characters of `s`, a pair of halves (an emoji) kept as one. */
const charsOf = (s: string) => Array.from(s)

/**
 * `pieces` as lines of at most `width` columns, broken between words: the first line starts with `first`, the next
 * ones with `hang` (both dim; left out when no room is left after them); a word longer than a line is cut across lines.
 */
function wrapPieces(pieces: readonly LiveSeg[], first: string, hang: string, width: number): LiveSeg[][] {
  const w = Math.max(1, Math.floor(width))
  const lines: LiveSeg[][] = []
  let line: LiveSeg[] = []
  let used = 0
  let bare = true
  let space = false
  const put = (text: string, tone: LiveTone) => {
    const last = line[line.length - 1]
    if (last && last.tone === tone) last.text += text
    else line.push({ text, tone })
    used += textWidth(text)
  }
  const start = (lead: string) => {
    line = []
    used = 0
    bare = true
    space = false
    if (lead && textWidth(lead) < w) put(lead, 'dim')
  }
  const end = () => lines.push(line)
  start(first)
  for (const p of pieces) {
    for (const tok of p.text.match(/\s+|\S+/g) ?? []) {
      if (/^\s/.test(tok)) {
        space = !bare
        continue
      }
      const need = (space ? 1 : 0) + textWidth(tok)
      if (!bare && used + need > w) {
        end()
        start(hang)
      }
      if (space && !bare) put(' ', p.tone)
      space = false
      if (used + textWidth(tok) <= w) put(tok, p.tone)
      else
        for (const ch of charsOf(tok)) {
          if (used + textWidth(ch) > w && !bare) {
            end()
            start(hang)
          }
          put(ch, p.tone)
          bare = false
        }
      bare = false
    }
  }
  end()
  return lines
}

/**
 * The section's terminal lines in `width` columns: its heading ("─── ❯ LEAD RULES ───"), then the lines under it, each
 * at most liveInner(width) columns (the client puts LIVE_INDENT before each): each part's name, its rules ("• …", long
 * ones wrapped) or `none`; or the one empty line; then "Latest changes" and a line per change (its date, what changed,
 * the reason dim).
 */
export function liveLeadRules(x: LeadRulesLive, width: number): { head: LiveSeg[]; lines: LiveSeg[][] } {
  const w = liveInner(width)
  const lines: LiveSeg[][] = []
  const add = (pieces: LiveSeg[], first: string, hang: string) => lines.push(...wrapPieces(pieces, first, hang, w))
  if (x.empty) add([{ text: x.empty, tone: 'dim' }], '', '')
  for (const p of x.parts) {
    add([{ text: p.name, tone: 'topic' }], '', '')
    if (!p.rules.length) add([{ text: x.none, tone: 'dim' }], '  ', '  ')
    for (const r of p.rules) add([{ text: r, tone: 'text' }], '  • ', '    ')
  }
  if (x.changes.length) {
    add([{ text: x.changesLabel, tone: 'dim' }], '', '')
    for (const c of x.changes) {
      const date = c.date ? `${c.date} ` : ''
      // the date's own column on a wide line; on a narrow one the wrapped lines start under the change
      const hang = date && textWidth(date) + 2 + 16 <= w ? ' '.repeat(textWidth(date) + 2) : '    '
      add([...(date ? [{ text: date, tone: 'dim' as const }] : []), { text: c.what, tone: 'text' }, ...(c.reason ? [{ text: `${x.reasonSep}${c.reason}`, tone: 'dim' as const }] : [])], '  ', hang)
    }
  }
  return { head: liveHeading(x.title, width), lines }
}

/** The section's terminal lines (liveLeadRules) from what the view holds (`lead_rules`), or null when it has none. */
export function liveLeadRulesOf(x: unknown, width: number): { head: LiveSeg[]; lines: LiveSeg[][] } | null {
  const lr = leadRulesIn(x)
  return lr ? liveLeadRules(lr, width) : null
}
