// The board panel's Live tab (T-692), its Memory page (T-2085) and its Organizational memory page (T-619), as plain data (T-1251: split out of
// board-view.ts, as T-798 did for the band, Scouts and Settings): the Live tab's page and cursor ids, its body, the
// Memory page's body and the Organizational memory page's body.
import {
  liveIdle, LIVE_INDENT, liveLegend, LIVE_SECTIONS, type LiveSeg, LIVE_TONE, liveBold, liveHeading, liveIndented, liveInner, liveBranchBlocks, liveTaskLanes, liveLanes, liveLayout, liveColumns, liveNowSegs, liveLabelSegs, liveNeeds, laneLines, liveOrgMem, liveTrains, trainRows, liveTodayLines, todayHeading, type TodayRange, wrapSegs,
} from './board'
import { headerRule, navRow, PILL_COLOR } from './core/page-header'
import { dataDir } from './name'
import { ORG_MEM_EMPTY, ORG_MEM_SUBTITLE, orgMemPageCount, orgMemAbout, orgMemNoteHead, orgMemFile, orgMemOfTopic, orgMemPageTitle, orgMemTopicEmpty, type OrgMemNote } from './core/org-mem'
import type { ViewFile } from './board-view-file'
import { leadRulesIn, liveLeadRules } from './core/live-lead-rules'
import { liveMemorySegs, memoryCounts, memoryPage } from './core/memory-page'
import { type PanelHit, type Line, type Body, bodyMaker, DELETE_NOTE_BUTTON } from './board-view'

/** T-2085: the Memory page's id on the Live tab (opened from its Memory line, or m), and that line's cursor id. */
export const MEMORY_PAGE = 'memory'
export const LIVE_MEMORY_ID = 'memory'

/** The Organizational memory page's id on the Live tab (T-687: all notes); T-718: "orgmem:tests" is topic tests' notes only. */
export const ORG_MEM_PAGE = 'orgmem'

/** T-718: the page id of topic `topic`'s notes ("orgmem:tests"; all notes without a topic). */
export const orgMemPageId = (topic?: string | null) => (topic ? `${ORG_MEM_PAGE}:${topic}` : ORG_MEM_PAGE)

/** T-718: whether `id` is an Organizational memory page, and its topic ('' = all notes; null: not one). */
export const orgMemPageTopic = (id: string): string | null => (id === ORG_MEM_PAGE ? '' : id.startsWith(`${ORG_MEM_PAGE}:`) ? id.slice(ORG_MEM_PAGE.length + 1) : null)

/** T-786: the cursor id of a ▍Needs you row ("need:T-1"), apart from the same task's lane. */
export const liveNeedId = (id: string) => `need:${id}`

/** T-718: the cursor ids of the Memory page's (T-2085; the Live tab's before) org-mem part: a newest note's ("om-note:3") and a topic's ("om-topic:tests"). */
export const liveNoteId = (n: number) => `om-note:${n}`
export const liveTopicId = (topic: string) => `om-topic:${topic}`
/** T-866: the Live tab's id of the "[all]" button next to the org-mem section's "newest" (opens all notes). */
export const LIVE_OM_ALL_ID = 'om-all'
/** T-727: the cursor id of a Branches row on the Live tab ("br:T-721"); Enter or a click on it opens the task. */
export const liveBranchId = (id: string) => `br:${id}`
/** The task of a Branches row's cursor id, else null. */
export const branchIdTask = (id: string): string | null => (id.startsWith('br:') ? id.slice(3) : null)

/** Live segments as panel text, in core's LIVE_TONE colors. */
const liveSegs = (xs: readonly LiveSeg[], hit?: PanelHit): Line => xs.map(x => ({ text: x.text, color: LIVE_TONE[x.tone], ...(liveBold(x.tone) ? { bold: true } : {}), ...(hit ? { hit } : {}) }))

/** How often the Live tab's current station changes between ◉ and ◎ (the terminal panel's LIVE_TICK_MS). */
export const LIVE_BLINK_MS = 1000

/**
 * The Live tab (T-692), as the terminal panel's (T-690), all made by core/live.ts: the mode and busy agents, the
 * station names, two lines per task in doing (a click on its first line, or Enter on it, opens the task),
 * today's numbers, (T-2085) the Memory line (memoryPage's summary; Enter on it opens the Memory page) and (T-933) the legend below the footer's key line, the page's last lines; the dim idle lines (liveIdle: why nothing runs, what to do next) when none is in doing. The cursor goes over the
 * lanes; its lane's first column shows "›". The current station blinks with the clock (one step per LIVE_BLINK_MS).
 * T-715: under each lane hang its waiting trains (core's liveTrains and trainRows); the cursor goes over them too, and
 * Enter or a click on one opens its task, as on a lane.
 * T-727: under the lanes, the Branches section (core's liveBranches); the cursor goes over its task rows (liveBranchId).
 * T-747, T-789: each section (Tasks, Today, Branches) starts with a bold UPPERCASE heading (core's
 * liveHeading), one empty line above (none above the first) and one under it, its lines indented by LIVE_INDENT.
 */
export function liveBody(f: ViewFile, cursor: number, nowMs: number, w: number, range: TodayRange = 'today'): Body {
  const b = bodyMaker()
  const v = f.view
  // T-771: the running lanes, then the just-merged ones (dim, ✓ at "merged"); each a cursor stop that opens its task
  const lanes = liveTaskLanes(v, nowMs)
  const running = lanes.filter(l => !l.done)
  const inner = liveInner(w)
  const layout = liveLayout(lanes, liveColumns(lanes, v.checker === true), inner)
  const frame = Math.floor(nowMs / LIVE_BLINK_MS)
  const trains = liveTrains(v, nowMs, lanes)
  const rows = new Map(lanes.map(l => [l.id, trainRows(trains.lanes[l.id] ?? [], inner)]))
  const needs = liveNeeds(v, nowMs, inner)
  const blocks = liveBranchBlocks(v, nowMs, w)
  // the cursor's stops, top to bottom: each lane, then its trains; (T-727) the Branches rows; then (T-2085) the Memory line
  const ids = [
    ...needs.map(n => liveNeedId(n.id)),
    ...lanes.flatMap(l => [l.id, ...rows.get(l.id)!.flatMap(r => (r.id ? [r.id] : []))]),
    ...blocks.flatMap(x => x.rows).flatMap(r => (r.id ? [liveBranchId(r.id)] : [])),
    LIVE_MEMORY_ID,
  ]
  const selected = ids.length ? ids[Math.min(Math.max(0, cursor), ids.length - 1)]! : ''
  /** A line under a section heading: indented. */
  const under = (xs: readonly LiveSeg[], hit?: PanelHit) => liveSegs(liveIndented(xs), hit)
  /** A row that opens task `id`: "›" in its first column when the cursor is on it (a space there otherwise). */
  const opens = (xs: readonly LiveSeg[], id: string) => {
    const line = under(xs, { open: id })
    const head = line[0]
    if (id === selected && head?.text.startsWith(' ')) line.splice(0, 1, { text: '›', color: 'ide', bold: true, hit: { open: id } }, { ...head, text: head.text.slice(1) })
    b.add(line, { open: id })
  }
  // T-786: ▍Needs you first, only while something waits
  if (needs.length) {
    b.add(liveSegs(liveHeading(LIVE_SECTIONS.needs, w)))
    b.blank()
    for (const n of needs) opens(n.segs, liveNeedId(n.id))
    b.blank()
  }
  b.add(liveSegs(liveHeading(LIVE_SECTIONS.tasks, w)))
  b.blank()
  if (!running.length) for (const x of liveIdle(v, nowMs, inner)) b.add([{ text: LIVE_INDENT + x, color: 'inactive' }])
  // T-924: one empty line between the idle lines and the trains under them
  if (!running.length && lanes.length) b.blank()
  if (lanes.length) b.add(under(liveLabelSegs(layout)))
  for (const l of lanes) {
    const [first, second] = laneLines(l, layout, { nowMs, frame })
    opens(first, l.id)
    b.add(under(second))
    for (const r of rows.get(l.id)!) r.id ? opens(r.segs, r.id) : b.add(under(r.segs))
  }
  if (blocks.length) {
    b.blank()
    b.add(liveSegs(blocks[0]!.head))
    b.blank()
    for (const br of blocks) {
      if (br.repoHead) b.add(under(br.repoHead))
      b.add(under(br.main))
      for (const r of br.rows) r.id ? opens(r.segs, liveBranchId(r.id)) : b.add(under(r.segs))
    }
  }
  // T-738: one empty line above each section after the first (Today, Branches, Organizational memory)
  b.blank()
  // T-1281: the heading names the range and shows the choices; a click on a choice picks it
  b.add(todayHeading(range, w).map(x => ({ text: x.text, color: LIVE_TONE[x.tone], ...(liveBold(x.tone) ? { bold: true } : {}), ...(x.range ? { hit: { range: x.range } } : {}) })))
  b.blank()
  // T-938: the first row is "Now:" the mode line; T-770: while scouts run (or one is due) their mark at its end
  // ("⌕ gaps-bot 4m"), a click on it opens the Scouts tab
  b.add([{ text: LIVE_INDENT, color: 'text' }, ...liveNowSegs(v, liveLanes(v, nowMs), nowMs, inner).map((x, i) => (i === 0 ? { text: x.text, color: LIVE_TONE.dim } : i === 1 ? { text: x.text, color: 'text', bold: true } : { text: x.text, color: LIVE_TONE[x.tone], hit: { tab: 'scouts' as const } }))])
  b.blank()
  for (const t of liveTodayLines(v, nowMs, inner, undefined, range)) b.add(under(t))
  // T-2085: the Memory page's one line ("Memory: 12 rules · 58 notes  m opens"), just above the footer; Enter, a click or m opens the page
  b.blank()
  opens(liveMemorySegs(memoryOf(f).summary, inner), LIVE_MEMORY_ID)
  // T-930, T-933: the legend is the very last lines of the page, below the footer's key line (panelLines puts it there)
  const bottom: Line[] = liveLegend(inner).map((x): Line => [{ text: LIVE_INDENT + x, color: 'inactive' }])
  return { ...b, ids, selected, bottom }
}

/** Org-mem's notes in the view file, newest first. */
export const orgMemIn = (f: ViewFile | null): OrgMemNote[] => (Array.isArray(f?.view.org_mem) ? f!.view.org_mem! : [])

/** T-2085: the Memory page's data (core's memoryPage) from the view file's lead rules and org-mem notes. */
export const memoryOf = (f: ViewFile | null) => memoryPage(leadRulesIn(f?.view.lead_rules), orgMemIn(f))

/**
 * T-2085: the Memory page (opened from the Live tab's Memory line, or m there), core's memoryPage drawn in its order:
 * "‹ [Live]" and the counts, the title, a thin rule; then ▍Lead rules (read-only: the three parts of lead.md and its
 * latest changes, core's liveLeadRules) and ▍Organizational memory (core's liveOrgMem: "newest [all]", the newest
 * notes, the topics). The cursor goes over [all], the newest notes and the topics; Enter on one opens the
 * Organizational memory page there (all notes, the note's, or the topic's), where x deletes a note.
 */
export function memoryBody(f: ViewFile, cursor: number, w: number): Body {
  const b = bodyMaker()
  const notes = orgMemIn(f)
  const page = memoryOf(f)
  const om = liveOrgMem(notes, w)
  const ids = [LIVE_OM_ALL_ID, ...om.newest.map(x => liveNoteId(x.note.n)), ...om.grid.flatMap(r => r.map(c => liveTopicId(c.topic)))]
  const selected = ids[Math.min(Math.max(0, cursor), ids.length - 1)]!
  const [lead, org] = page.parts
  const nav = navRow('live', memoryCounts(lead.count, org.count), w)
  b.add([...nav.left, { text: ' '.repeat(nav.pad) }, ...nav.right].map(p => ({ text: p.text, color: 'go' in p && p.go ? PILL_COLOR : 'inactive', ...('go' in p && p.go ? { hit: { key: 'back' } as PanelHit } : {}) })))
  b.add([{ text: page.title, color: 'text', bold: true }])
  b.add([{ text: headerRule(w), color: 'ide' }])
  const headLines = b.lines.length
  const under = (xs: readonly LiveSeg[], hit?: PanelHit) => liveSegs(liveIndented(xs), hit)
  const about = (text: string) => b.add(under([{ text, tone: 'dim' }]))
  // Lead rules first (read-only: no cursor stops)
  const lr = liveLeadRules(lead.rules, w)
  b.add(liveSegs(lr.head))
  about(lead.about)
  b.blank()
  for (const x of lr.lines) b.add(under(x))
  // then Organizational memory
  b.blank()
  b.add(liveSegs(om.head))
  about(org.about)
  b.blank()
  /** A cell's segments with "›" when the cursor is on it: in its first column (the first cell of a row, indented), or
   *  for a later cell of a row in its gap's last column, right before its name (not after the previous cell's count). */
  const marked = (xs: readonly LiveSeg[], id: string, first = true): Line => {
    const line = first ? under(xs, { open: id }) : liveSegs(xs, { open: id })
    const head = line[0]
    if (id === selected && head?.text.startsWith(' ')) {
      const at = first ? 0 : head.text.length - head.text.trimStart().length - 1
      const before = head.text.slice(0, at)
      line.splice(0, 1, ...(before ? [{ ...head, text: before }] : []), { text: '›', color: 'ide', bold: true, hit: { open: id } }, { ...head, text: head.text.slice(at + 1) })
    }
    return line
  }
  // T-866: "  newest [all]": the [all] button (a click, or Enter with the cursor on it) opens all notes
  const allHit: PanelHit = { open: LIVE_OM_ALL_ID }
  const newest = LIVE_INDENT + om.newestLabel + ' '
  const mark: Line = LIVE_OM_ALL_ID === selected ? [{ text: '›', color: 'ide', bold: true }, { text: newest.slice(1), color: 'inactive' }] : [{ text: newest, color: 'inactive' }]
  b.add([...mark, { text: om.all.text, color: PILL_COLOR, hit: allHit }], allHit)
  if (om.empty) b.add([{ text: LIVE_INDENT + om.empty, color: 'inactive' }])
  for (const x of om.newest) b.add(marked(x.segs, liveNoteId(x.note.n)), { open: liveNoteId(x.note.n) })
  if (om.grid.length) b.add([{ text: LIVE_INDENT + om.topicsLabel, color: 'inactive' }])
  for (const r of om.grid) b.add(r.flatMap((c, j) => marked(c.segs, liveTopicId(c.topic), j === 0)), r.length === 1 ? { open: liveTopicId(r[0]!.topic) } : null)
  return { ...b, ids, selected, head: headLines }
}

/** A note's cursor id on the Organizational memory page ("note:3"), and back (null for any other id). */
export const orgMemNoteId = (n: number) => `note:${n}`
export const orgMemNoteOf = (f: ViewFile | null, id: string): OrgMemNote | undefined => {
  const m = /^note:(\d+)$/.exec(id)
  return m ? orgMemIn(f).find(x => x.n === Number(m[1])) : undefined
}

/** The Organizational memory page (T-619): what org-mem is, then its notes newest first, each its number, task id and
 *  date, then its text wrapped; the cursor's note is the one x deletes. "No notes yet." when there are none. */
export function orgMemBody(f: ViewFile, cursor: number, w: number, topic = '', open: readonly number[] = []): Body {
  const b = bodyMaker()
  const notes = orgMemOfTopic(orgMemIn(f), topic)
  // T-790: the same header as a task's page: "‹ [Live]" and the count, the title, the subtitle, "[Delete]" (the keys are in the
  // footer), a thin rule; then ▍About and ▍Notes. The header stays at the top.
  const nav = navRow('memory', orgMemPageCount(notes.length, orgMemIn(f).length, topic), w)
  b.add([...nav.left, { text: ' '.repeat(nav.pad) }, ...nav.right].map(p => ({ text: p.text, color: 'go' in p && p.go ? PILL_COLOR : 'inactive', ...('go' in p && p.go ? { hit: { key: 'back' } as PanelHit } : {}) })))
  b.add([{ text: orgMemPageTitle(topic), color: 'text', bold: true }])
  b.add([{ text: ORG_MEM_SUBTITLE, color: 'inactive' }])
  if (notes.length) b.add([{ text: `[${DELETE_NOTE_BUTTON.label}]`, color: PILL_COLOR, hit: DELETE_NOTE_BUTTON.hit }])
  b.add([{ text: headerRule(w), color: 'ide' }])
  const headLines = b.lines.length
  b.add([{ text: '▍About', color: 'suggestion', bold: true }])
  for (const l of wrapSegs([{ text: orgMemAbout(orgMemFile(dataDir(f.name))), color: 'inactive' }], w - 1)) b.add([{ text: ' ', color: 'text' }, ...l])
  b.blank()
  b.add([{ text: '▍Notes', color: 'suggestion', bold: true }])
  if (!notes.length) b.add([{ text: `  ${topic ? orgMemTopicEmpty(topic) : ORG_MEM_EMPTY}`, color: 'inactive' }])
  const ids = notes.map(x => orgMemNoteId(x.n))
  const selected = ids.length ? ids[Math.min(Math.max(0, cursor), ids.length - 1)]! : ''
  for (const x of notes) {
    const id = orgMemNoteId(x.n)
    b.add([{ text: id === selected ? '› ' : '  ', color: 'ide', bold: true }, { text: orgMemNoteHead(x), color: 'claude', bold: true }])
    for (const l of wrapSegs([{ text: x.text, color: 'text' }], w - 4)) b.add([{ text: '    ', color: 'text' }, ...l])
    // T-1850: a note's details, read-only, once opened (Enter); a closed one says it has them
    if (!x.details) continue
    if (!open.includes(x.n)) b.add([{ text: '    ', color: 'text' }, { text: '▸ details (Enter opens)', color: 'inactive' }])
    else for (const para of x.details.split('\n')) for (const l of wrapSegs([{ text: para || ' ', color: 'inactive' }], w - 6)) b.add([{ text: '      ', color: 'text' }, ...l])
  }
  b.blank()
  b.add([{ text: `↑↓ picks a note · Enter opens its details · x deletes it (asks first) · or edit ${orgMemFile(dataDir(f.name))} by hand`, color: 'inactive' }])
  return { ...b, ids, selected, head: headLines }
}

