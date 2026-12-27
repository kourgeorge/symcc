// The Live tab of the board panel's view (split out of view.ts, T-1960): the lanes, their trains, the stages, next
// up, the Now line, branches, today and org-mem, in the board's own words.
import type { SymccScout } from '../../engine/engine'
import { type BoardTask, liveLanes, liveIdle, liveIdleFacts, liveTrains, trainRows, laneLines, liveLayout, ORG_MEM_EMPTY, ORG_MEM_MAX_LINES, ORG_MEM_SUBTITLE, ORG_MEM_TITLE, orgMemAbout, orgMemDeleteAsk, orgMemNoteHead, orgMemNoteKey, orgMemTopicCounts, type OrgMemNote, localOffset, rowMark, liveBranchBlocks, liveTodayRows, TODAY_RANGES, type LiveSeg, liveNowSegs, emptyBoard, LANE_STAGES, STAGE_LABEL_SETS } from '../../engine/engine'
import type { PanelBranches, PanelIdle, PanelLane, PanelOrgMem, PanelSeg, PanelToday, PanelTrain, PanelUpNext, PanelNow, PanelStage } from './protocol'
import { reportResultOf, laneSize, taskSessions } from './view-task'

type LiveTrains = ReturnType<typeof liveTrains>
type LiveTrain = Parameters<typeof trainRows>[0][number]

/** Wide enough that core's laneLines keeps every part of a lane's second line (the webview cuts it to fit). */
const META_WIDTH = 1000

/** Every train under a lane, at any depth, by its task's id. */
function trainsById(trains: readonly LiveTrain[], out = new Map<string, LiveTrain>()): Map<string, LiveTrain> {
  for (const x of trains) {
    out.set(x.id, x)
    trainsById(x.trains, out)
  }
  return out
}

/** T-1956: a waiting row: core's line, plus the train's uncut title and core's words after the title (its tone `wait`). */
function panelTrain(r: ReturnType<typeof trainRows>[number], byId: ReadonlyMap<string, LiveTrain>): PanelTrain {
  const segs = panelSegs(r.segs)
  const x = r.id ? byId.get(r.id) : undefined
  if (!r.id || !x) return { ...(r.id ? { id: r.id } : {}), depth: r.depth, segs }
  const at = r.segs.findIndex(s => s.tone === 'wait')
  const state = panelSegs(at < 0 ? r.segs.slice(r.segs.findIndex(s => s.text === r.id) + 1) : r.segs.slice(at + 1))
  return { id: r.id, depth: r.depth, segs, title: x.title, ...(state.length ? { state } : {}) }
}

export function panelLane(l: ReturnType<typeof liveLanes>[number], t: BoardTask | undefined, nowMs: number, trains: readonly LiveTrain[] = []): PanelLane {
  const now = t ? taskSessions(t).find(x => x.running) : undefined
  const reportResult = reportResultOf(t)
  // T-1789: the Live tab's second line ("try 4/4 · ⏱ 41m · ⌀ 7.3M (7.6×median) · …  bug"), drawn by core's laneLines;
  // T-1792: a merged lane's too, without its "merged 3m ago" (noTime: the client draws the time as it passes)
  const meta = panelSegs(laneLines(l, liveLayout([l], l.stations, META_WIDTH), { nowMs, frame: 0, steady: true, ...(l.done ? { noTime: true } : {}) })[1])
  // T-1907: the running-agents strip's word for it: core's label of the stage it runs at (an agent on it, tests, merging)
  const runs = !l.done && l.station !== 'you' && l.station !== 'done' && (l.agent || l.station === 'tests' || (l.station === 'queue' && !l.place))
  const running = runs ? LANE_STAGES.find(s => s.id === l.station)?.label : undefined
  // T-1951: and its stage's icon, the one Claude Code's band shows (rowMark: the check step's icon, else ▶)
  const icon = running && t ? rowMark(t, nowMs) : undefined
  // T-1792: the tasks waiting on it, as the Live tab hangs them under its lane (same depth limit, "+N more waiting")
  const byId = trainsById(trains)
  const waiting = l.done ? [] : trainRows(trains, META_WIDTH).map(r => panelTrain(r, byId))
  return {
    id: l.id,
    title: l.title,
    kind: l.kind === 'change' ? '' : l.kind,
    stations: l.stations,
    at: l.at,
    skipped: l.skipped ?? [],
    ...(l.sinceMs !== undefined ? { sinceMs: l.sinceMs } : {}),
    tryNo: l.tryNo,
    tries: l.tries,
    ...(l.tokens ? { tokens: l.tokens } : {}),
    ...(l.station === 'queue' && l.place ? { place: l.place } : {}),
    ...(meta.length ? { meta } : {}),
    ...(waiting.length ? { waiting } : {}),
    agent: l.agent,
    ...(running ? { running } : {}),
    ...(icon ? { icon } : {}),
    ...(now ? { agentId: now.agent } : {}),
    ...(l.done ? { doneMs: l.done.atMs } : {}),
    ...(l.done && l.size ? { size: laneSize(l.size) } : {}),
    ...(reportResult ? { reportResult } : {}),
  }
}

/** T-1888: core's stage list as the webview draws it: each stage's word and its header names, widest first ("work✧", "wrk✧", "w✧"). */
export const PANEL_STAGES: PanelStage[] = LANE_STAGES.map(s => ({ id: s.id, label: s.label, names: STAGE_LABEL_SETS.slice(0, 3).map(set => set[s.id]), agent: s.agent }))

export function panelOrgMem(notes: OrgMemNote[], file: string): PanelOrgMem {
  return {
    file,
    max: ORG_MEM_MAX_LINES,
    title: ORG_MEM_TITLE,
    subtitle: ORG_MEM_SUBTITLE,
    about: orgMemAbout(file),
    empty: ORG_MEM_EMPTY,
    topics: orgMemTopicCounts(notes),
    notes: notes.map(x => ({ ...x, key: orgMemNoteKey(x.text), head: orgMemNoteHead(x), ask: orgMemDeleteAsk(x, file) })),
  }
}

export function panelIdle(view: Parameters<typeof liveIdleFacts>[0], nowMs: number): PanelIdle {
  const f = liveIdleFacts(view, nowMs)
  const hint = f.kind === 'done' ? liveIdle(view, nowMs, Infinity)[1] : undefined
  return { kind: f.kind, text: f.text, ...(hint ? { hint } : {}), next: f.next, more: f.more }
}

/**
 * T-1770: the Live tab's next up (core's liveTrains), a stuck task marked "waits T-3, failed". T-1792: the tasks hung
 * under a running lane show there (PanelLane.waiting), so they are not in "+N more"; those under a lane at the "you"
 * station are, as the Running view leaves that lane out.
 */
export function panelUpNext(t: LiveTrains, lanes: readonly { id: string; station: string }[], todo: readonly { id: string }[]): PanelUpNext {
  const count = (xs: readonly LiveTrain[]): number => xs.reduce((n, x) => n + 1 + count(x.trains), 0)
  const unshown = lanes.filter(l => l.station === 'you').reduce((n, l) => n + count(t.lanes[l.id] ?? []), 0)
  const more = t.more + unshown
  // the first task "+N more" counts: a todo task neither in the list nor hung under a lane the Running view shows
  const skip = new Set(t.next.map(x => x.id))
  const hang = (xs: readonly LiveTrain[]): void => xs.forEach(x => (skip.add(x.id), hang(x.trains)))
  for (const l of lanes) if (l.station !== 'you') hang(t.lanes[l.id] ?? [])
  const firstMore = more > 0 ? todo.find(x => !skip.has(x.id))?.id : undefined
  return { tasks: t.next.map(x => ({ id: x.id, title: x.title, ...(x.stuck.length ? { stuck: `waits ${x.stuck.map(s => `${s.id}, ${s.status}`).join('; ')}` } : {}) })), more, ...(firstMore ? { firstMore } : {}) }
}

/**
 * T-1790: the Now line (core's liveNowSegs) without its "Now: " label and mode line: the agents at work out of
 * max_parallel (liveHeader's count), and the scout part after the mode line's " · " gap.
 */
export function panelNow(view: Parameters<typeof liveLanes>[0] & { max_parallel?: number }, lanes: ReturnType<typeof liveLanes>, scouts: readonly SymccScout[], nowMs: number): PanelNow {
  const tail = liveNowSegs({ ...view, scouts }, lanes, nowMs).slice(2)
  return {
    busy: lanes.filter(l => l.agent).length,
    max: view.max_parallel ?? emptyBoard().max_parallel,
    scouts: (tail[0]?.text.trim() === '·' ? tail.slice(1) : tail).map(x => ({ text: x.text, tone: x.tone })),
  }
}

/** Live pieces as the panel's, the first one's leading blanks off (the client lays the rows out, not spaces). */
function panelSegs(xs: readonly LiveSeg[]): PanelSeg[] {
  return xs.map((x, i) => ({ text: i ? x.text : x.text.replace(/^\s+/, ''), tone: x.tone })).filter(x => x.text)
}

/** T-2047: how many commits a phone's Branches main line draws at most (the newest). */
const PHONE_BRANCH_COMMITS = 4

/** Claude Code's Branches section (core's liveBranchBlocks) in its widest wording: the client cuts what doesn't fit;
 *  T-2047: each block also carries its phone form (`phone`), core's block with at most PHONE_BRANCH_COMMITS commits and
 *  each row's shortest words, for a narrow screen. A block exists or not whatever the width, so the two line up. */
export function panelBranches(view: Parameters<typeof liveBranchBlocks>[0], nowMs: number): PanelBranches[] {
  const phone = liveBranchBlocks(view, nowMs, 200, PHONE_BRANCH_COMMITS)
  return liveBranchBlocks(view, nowMs, 200).map((b, i) => {
    const p = phone[i]
    return {
      ...panelBlock(b, r => r.label),
      ...(p ? { phone: { ...panelBlock(p, r => r.short), ...(p.repoHead ? { repo: panelSegs(p.repoHead.slice(0, 1)) } : {}), right: '' } } : {}),
    }
  })
}

function panelBlock(b: ReturnType<typeof liveBranchBlocks>[number], words: (r: ReturnType<typeof liveBranchBlocks>[number]['rows'][number]) => readonly LiveSeg[]): PanelBranches {
  return {
    ...(b.repoHead ? { repo: panelSegs(b.repoHead) } : {}),
    name: b.name,
    commits: b.commits.length,
    right: b.right,
    drops: b.drops,
    rows: b.rows.map(r => ({ ...(r.id ? { id: r.id } : {}), kind: r.kind, ...(r.cells.length ? { cells: r.cells } : {}), segs: panelSegs(words(r)), ...(r.tone === 'dim' ? { dim: true as const } : {}) })),
  }
}

/** Claude Code's Today section (core's liveTodayRows) for each of its ranges, so the client switches without asking;
 *  T-1897: each starts with core's Now row (`now`, liveNowSegs without its label), which the client draws from `PanelView.now`. */
export function panelToday(view: Parameters<typeof liveTodayRows>[0], nowMs: number, now: readonly LiveSeg[]): PanelToday[] {
  const offset = localOffset(nowMs)
  return TODAY_RANGES.map(r => ({ range: r.range, label: r.label, name: r.name, rows: liveTodayRows(view, nowMs, offset, r.range, now).map(x => ({ key: x.key, label: x.label, segs: panelSegs(x.segs), ...(x.chart ? { chart: x.chart } : {}), ...(x.bar ? { bar: x.bar } : {}) })) }))
}
