// T-2084: the Memory page, the same on every board: what the organization learned, not what happens now. Two parts in
// this order: "Lead rules" (how the lead works with you: the three parts of .<name>/lead.md and its latest changes, as
// leadRulesLive builds them) and "Organizational memory" (what every agent knows: org-mem's notes, newest first, and
// their topics). The Live tab keeps only what happens now plus one summary line (memorySummary) that opens this page.
// Read-only apart from org-mem's delete. Worked out once here; boards only draw it.
import { leadRulesLive, type LeadRulesLive } from './live-lead-rules'
import { LIVE_SECTIONS, type LiveSeg } from './live-seg'
import type { KeyHint } from './panel'
import { ORG_MEM_ALL, ORG_MEM_EMPTY, orgMemNewest, orgMemTopicCounts, type OrgMemNote } from './org-mem'
import { plural } from './text'
import { textWidth } from './width'

/** The page's name (its tab on the boards). */
export const MEMORY_PAGE_TITLE = 'Memory'

/** The page's parts, in the order every board draws them: each one's key, title and one line on what it is. */
export const MEMORY_PARTS = [
  { key: 'lead-rules', title: LIVE_SECTIONS.leadRules, about: 'How the lead works with you' },
  { key: 'org-mem', title: LIVE_SECTIONS.orgMem, about: 'What every agent knows' },
] as const

export type MemoryPartKey = (typeof MEMORY_PARTS)[number]['key']

/** How many rules lead.md has, over its three parts. */
export const leadRulesCount = (rules: LeadRulesLive | null | undefined) => (rules?.parts ?? []).reduce((n, p) => n + p.rules.length, 0)

/** T-2085: the counts alone, "12 rules · 58 notes" (/<name> status's MEMORY line). */
export const memoryCounts = (rules: number, notes: number) => `${plural(rules, 'rule')} · ${plural(notes, 'note')}`

/** The Live tab's one line about the Memory page: "Memory: 12 rules · 58 notes". */
export const memorySummary = (rules: number, notes: number) => `${MEMORY_PAGE_TITLE}: ${memoryCounts(rules, notes)}`

/** T-2110: the key of the Memory tab on the terminal boards (Claude Code's panel, OpenCode's panel), from any tab: y
 *  (m is the board mode on the Tasks list; y is only "yes" inside a confirm box, on pages without the tab row). */
export const MEMORY_KEY = 'y'

/** T-2085: the Memory tab's key hints on the terminal boards: ↑↓ between [all], the newest notes and the topics, Enter
 *  opens the Organizational memory page there (where x deletes a note), b back to the Tasks tab (as Scouts' b). */
export const memoryKeys = (): KeyHint[] => [
  { key: '↑↓', word: 'move' },
  { key: 'Enter', word: 'open notes' },
  { key: 'b', word: 'back' },
  { key: 'Esc', word: 'close' },
]

/** T-2085: the Live tab's summary line on the terminal boards: the summary, then (dim) the key that opens the page; in
 *  `width` columns too narrow for both, the summary alone (the key hints still show m). */
export const liveMemorySegs = (summary: string, width = Infinity): LiveSeg[] => {
  const hint = `  ${MEMORY_KEY} opens`
  return textWidth(summary + hint) > width ? [{ text: summary, tone: 'text' }] : [{ text: summary, tone: 'text' }, { text: hint, tone: 'dim' }]
}

/** The page's data: its title, its two parts in order (lead rules first) and the Live tab's summary line. */
export type MemoryPage = {
  title: string
  parts: [
    { key: 'lead-rules'; title: string; about: string; count: number; rules: LeadRulesLive },
    { key: 'org-mem'; title: string; about: string; count: number; newest: OrgMemNote[]; topics: { topic: string; count: number }[]; all: string; empty: string },
  ]
  summary: string
}

/** The Memory page from the view's lead rules (missing: lead.md has none yet) and org-mem's notes (newest first). */
export function memoryPage(rules: LeadRulesLive | null | undefined, notes: readonly OrgMemNote[]): MemoryPage {
  const lead = rules ?? leadRulesLive(null, null)
  const [l, o] = MEMORY_PARTS
  const count = leadRulesCount(lead)
  return {
    title: MEMORY_PAGE_TITLE,
    parts: [
      { key: l.key, title: l.title, about: l.about, count, rules: lead },
      { key: o.key, title: o.title, about: o.about, count: notes.length, newest: orgMemNewest(notes), topics: orgMemTopicCounts(notes), all: ORG_MEM_ALL, empty: ORG_MEM_EMPTY },
    ],
    summary: memorySummary(count, notes.length),
  }
}
