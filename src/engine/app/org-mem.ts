// T-600, T-620, T-632: organizational memory (org-mem) on disk (<project>/.<name>/org-mem.md; the pure parts are in core/org-mem.ts).
// Every new worker, checker and scout gets org-mem in its prompt (orgMemText). The debrief's answer (app/debrief.ts,
// T-656) and a report's "Learned:" lines (a host with no debrief) are only suggestions: they are kept on the task (keepSuggestions) and listed in the lead's board update when the task is
// done (a dropped task's are thrown away; see the task event listener below). Only the lead changes org-mem, with its
// orgmem tool (orgMemTool), and (T-2143) a scout with `orgmem: edit`, which removes and replaces notes through its report's
// "org-mem changes:" block (applyScoutOrgMemChanges; the lead can undo each one); the owner may delete notes on the org-mem page (its button is at the bottom of the Live tab) or edit the file by hand.
import { orgMemForFiles, orgMemMoveFiles, orgMemSetFiles, orgMemTopicsFile, orgMemTopicsProblem, orgMemTopicsText, parseOrgMemTopics } from '../core/org-mem-topics'
import { addSuggestions, cleanDetails, cleanTopic, deleteOrgMemNote, dropTaskIds, orgMemAdd, orgMemDetailsDir, orgMemDetailsFile, orgMemFile, orgMemForProjects, orgMemInsertLine, orgMemLines, orgMemList, orgMemNotes, orgMemPutLine, orgMemRemove, orgMemReplace, orgMemSection, orgMemSetTopic, orgMemStrayDetails, suggestedText, BAD_TOPIC, ORG_MEM_MAX_LINES, type OrgMemNewNote, type OrgMemNote, type OrgMemStrayDetails, type OrgMemTopicFiles } from '../core/org-mem'
import type { ScoutOrgMemChange } from '../core/org-mem-changes'
import { find, isFinished, type Board, type BoardTask } from '../core/board-file'
import { patchTask } from '../core/task'
import type { Host } from '../host'
import { onTaskEvent } from './events'
import { S, toolName } from './state'
import { change, load, now, oneAtATime, path, removeFile, safeWrite } from './store'
import { brief, noteForLead, tellLead } from './tell'

/** The read error's reason when it isn't plainly "no such file" (T-1905: a host's exists is false on a permission error too). */
const readFailure = (e: unknown) => String((e as Error)?.message || e || 'read failed').slice(0, 200)
/** True when a read error says the file is there (its code, or the start of its message: never the path in it). */
const notMissing = (e: unknown) => {
  const code = (e as { code?: unknown })?.code
  if (typeof code === 'string' && code) return code !== 'ENOENT' && code !== 'ENOTDIR'
  return /^(?:\w*Error:\s*)?(?:EACCES|EPERM|EISDIR|EIO|EMFILE|ENFILE|EBUSY)\b|^(?:\w*Error:\s*)?permission denied/i.test(String((e as Error)?.message ?? e))
}

/** Org-mem's text (null when it is missing). T-1905: `problem` says why a file that is there can't be read (text null too). */
async function readGuideFile(host: Host): Promise<{ text: string | null; problem?: string }> {
  const file = path(orgMemFile(S.N.dir))
  try {
    return { text: await host.fs.read(file) }
  } catch (e) {
    // only a file that isn't there is "no notes"; any other read error (no permission…) is a problem, never an empty list
    const there = notMissing(e) || (await Promise.resolve().then(() => host.fs.exists(file)).catch(() => true))
    return there ? { text: null, problem: readFailure(e) } : { text: null }
  }
}

/** Org-mem's text, or null when it is missing or can't be read (prompts and pages only; writers use readGuideFile). */
const readGuide = async (host: Host): Promise<string | null> => (await readGuideFile(host)).text

/** T-1905: the answer of a change refused because org-mem can't be read. */
const cantRead = (problem: string) => `Nothing changed: ${orgMemFile(S.N.dir)} can't be read (${problem}); fix it first.`

/** T-1850: the details of the note with headline `text` ('' for none, or when its file can't be read). */
async function readDetails(host: Host, text: string): Promise<string> {
  try {
    return String(await host.fs.read(path(orgMemDetailsFile(S.N.dir, text)))).replace(/\s+$/, '')
  } catch {
    return ''
  }
}

/** T-1850: saves `details` as the note with headline `text`'s details file (made with its folder when missing). */
async function writeDetails(host: Host, text: string, details: string): Promise<void> {
  await host.run(['mkdir', '-p', path(orgMemDetailsDir(S.N.dir))]).catch(() => undefined)
  await safeWrite(host, path(orgMemDetailsFile(S.N.dir, text)), `${details}\n`, "an org-mem note's details")
}

/** T-1850: deletes the details file of the note with headline `text` (nothing when it has none). */
const dropDetails = (host: Host, text: string) => removeFile(host, path(orgMemDetailsFile(S.N.dir, text))).catch(() => undefined)

/** T-1850: the topics' file patterns (see orgMemForFiles); {} when the file is missing or broken. T-1856: `problem` says why a file that is there can't be read (T-1874: a bad entry or a read error too). */
async function readTopicsFile(host: Host): Promise<{ topics: OrgMemTopicFiles; problem?: string }> {
  const file = path(orgMemTopicsFile(S.N.dir))
  let text: string
  try {
    text = await host.fs.read(file)
  } catch (e) {
    // T-1874: only a file that isn't there is "no topics"; any other read error (no permission…) is a problem
    const there = await Promise.resolve().then(() => host.fs.exists(file)).catch(() => true)
    return there ? { topics: {}, problem: String((e as Error)?.message || e || 'read failed').slice(0, 200) } : { topics: {} }
  }
  return { topics: parseOrgMemTopics(text), problem: orgMemTopicsProblem(text) }
}

const readTopics = async (host: Host) => (await readTopicsFile(host)).topics

/**
 * Org-mem as a new agent's prompt shows it (see orgMemSection): '' when the file is missing, empty or can't be read.
 * T-1230: only the notes for its project(s) `project`; T-1850: only the notes whose topic's file patterns meet its task's
 * files `o.files` (orgMemForFiles; none: every note). A note with details shows its details file's path; with `o.into`
 * (the agent's own folder, when it is not the project) those files are copied there at the same path, under a
 * git-ignored data folder, as copyReports does; a note whose copy fails shows no path.
 */
export async function orgMemText(host: Host, project?: string | readonly string[], o: { files?: readonly string[]; into?: string } = {}): Promise<string> {
  const keep = typeof project === 'string' ? [project] : project
  const guide = orgMemForFiles(orgMemForProjects(await readGuide(host), Object.keys(S.projects), keep), await readTopics(host), o.files)
  const has = new Map<string, string>()
  let made = false
  for (const x of orgMemNotes(guide)) {
    const d = await readDetails(host, x.text)
    if (!d) continue
    const rel = orgMemDetailsFile(S.N.dir, x.text)
    if (o.into && o.into !== S.root) {
      try {
        if (!made) {
          const mk = await host.run(['mkdir', '-p', `${o.into}/${orgMemDetailsDir(S.N.dir)}`])
          if (mk.exitCode !== 0) break
          await host.fs.write(`${o.into}/${S.N.dir}/.gitignore`, '*\n')
          made = true
        }
        await host.fs.write(`${o.into}/${rel}`, `${d}\n`)
      } catch {
        continue
      }
    }
    has.set(x.text, rel)
  }
  return orgMemSection(guide, orgMemFile(S.N.dir), { has: t => has.get(t), folder: `${orgMemDetailsDir(S.N.dir)}/${o.into && o.into !== S.root ? ' in your folder' : ''}` })
}

/**
 * Keeps the "Learned:" lines of task `id`'s report `answer` on the task as org-mem suggestions (see addSuggestions);
 * org-mem itself is not touched. Nothing is written when the report has no new ones. Never throws: a failure only
 * loses the suggestions.
 */
export async function keepSuggestions(host: Host, id: string, answer: string): Promise<void> {
  if (!S.root) return
  const b = await load(host).catch(() => null)
  const t = b ? (find(b, id) as BoardTask | undefined) : undefined
  if (!t) return
  const next = addSuggestions(t.suggested, answer)
  if (next.length === (t.suggested?.length ?? 0)) return
  await change(host, b => {
    const cur = find(b, id) as BoardTask | undefined
    if (!cur) return b
    const all = addSuggestions(cur.suggested, answer)
    return all.length === (cur.suggested?.length ?? 0) ? b : patchTask(b, id, { suggested: all }, now(), S.N.dir)
  }).catch(() => undefined)
}

/**
 * T-632: when a task becomes done, the lead's next board update lists its org-mem suggestions (suggestedText) and
 * they are taken off the task; when it is dropped, they are thrown away. Nothing happens for a task without any.
 */
async function onDoneOrDropped(events: readonly { task: string; kind: string; to: string | null }[], host: Host): Promise<void> {
  if (S.guardOnly || !S.root) return
  const ends = events.filter(e => e.kind === 'state' && isFinished({ status: e.to }))
  if (!ends.length) return
  const b = await load(host)
  const ids = ends.map(e => e.task).filter(id => ((find(b, id) as BoardTask | undefined)?.suggested?.length ?? 0) > 0)
  if (!ids.length) return
  const told = await change(host, x => {
    const out: [string, string[]][] = []
    let y = x
    for (const id of ids) {
      const t = find(y, id) as BoardTask | undefined
      if (!t?.suggested?.length || !isFinished(t)) continue
      if (t.status === 'done') out.push([id, t.suggested])
      y = { ...y, tasks: y.tasks.map(z => (z.id === id ? (({ suggested: _, ...rest }) => rest)(z as BoardTask) : z)) }
    }
    return [y, out] as [Board, [string, string[]][]]
  })
  for (const [id, lines] of told) tellLead(host, suggestedText(id, lines, toolName('orgmem')), { kind: 'done' })
}

onTaskEvent(onDoneOrDropped)

/** What the lead's orgmem tool gets (see TOOLS in tools.ts). */
export type OrgMemInput = { action?: unknown; notes?: unknown; note?: unknown; which?: unknown; by?: unknown; topic?: unknown; from?: unknown; details?: unknown; when?: unknown }

/** T-717: add's notes as {text, topic}: each item an object {text, topic}, or a plain string taking the call's `topic`. T-1850: an item's `details`, or the call's for a single note. */
function newNotes(a: OrgMemInput): OrgMemNewNote[] {
  const all = Array.isArray(a.notes) ? a.notes : [a.notes ?? a.note]
  const shared = typeof a.topic === 'string' ? a.topic : ''
  const out: OrgMemNewNote[] = []
  for (const x of all) {
    if (typeof x === 'string') {
      if (x.trim()) out.push({ text: x, topic: shared })
    } else if (x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string' && (x as { text: string }).text.trim()) {
      const t = (x as { topic?: unknown }).topic
      const d = (x as { details?: unknown }).details
      out.push({ text: (x as { text: string }).text, topic: typeof t === 'string' ? t : shared, ...(typeof d === 'string' ? { details: d } : {}) })
    }
  }
  if (out.length === 1 && out[0]!.details === undefined && typeof a.details === 'string') out[0] = { ...out[0]!, details: a.details }
  return out
}

/** T-1850: the topic action's `when` (file patterns) as a list, or undefined when not given. */
const whenOf = (w: unknown): string[] | undefined => (Array.isArray(w) ? w.filter((x): x is string => typeof x === 'string') : typeof w === 'string' ? w.split(/[\s,]+/) : undefined)

/**
 * T-632: the lead's orgmem tool. list (the default): every note with its number and topic, then the topics with their
 * counts; add: `notes` (one or more, each with a topic, T-717) at the end, refused past ORG_MEM_MAX_LINES lines or as
 * a near repeat (sameLesson); remove: the note `which` names (its number or text); replace: the note `which` names by
 * `by`, in its place (its topic kept unless `topic` is given); topic (T-717): sets `topic` on the notes `which` names
 * ("3,7,12") and on every note of topic `from`; undo (T-2143): puts back the scout change `which` names (its id, from
 * the board update; none: lists them). Writes org-mem one save at a time with the other writers. Answers what
 * happened, in short lines.
 */
export async function orgMemTool(host: Host, a: OrgMemInput): Promise<string> {
  if (!S.root) return 'No project folder yet.'
  const file = orgMemFile(S.N.dir)
  const action = typeof a.action === 'string' && a.action.trim() ? a.action.trim().toLowerCase() : 'list'
  const date = now().slice(0, 10)
  const save = (text: string) => safeWrite(host, path(file), text, 'the organizational memory (org-mem)')
  const which = typeof a.which === 'number' || typeof a.which === 'string' ? a.which : undefined
  if (action === 'list') {
    const { text: guide, problem } = await readGuideFile(host)
    const details = new Map<string, string>()
    for (const x of orgMemNotes(guide)) details.set(x.text, await readDetails(host, x.text))
    const tf = await readTopicsFile(host)
    // T-1852: details files no headline names (one edited by hand); none listed when org-mem can't be read
    const strays: OrgMemStrayDetails[] = []
    if (!problem) {
      const names = (await Promise.resolve().then(() => host.fs.list(path(orgMemDetailsDir(S.N.dir)))).catch(() => [])).filter(e => e.kind === 'file').map(e => e.name)
      for (const n of orgMemStrayDetails(guide, names)) {
        const rel = `${orgMemDetailsDir(S.N.dir)}/${n}`
        const first = await Promise.resolve().then(() => host.fs.read(path(rel))).then(t => String(t).split('\n').find(l => l.trim())?.trim() ?? '', () => '')
        strays.push({ file: rel, first })
      }
    }
    const list = orgMemList(guide, file, { details: t => details.get(t) || undefined, topics: tf.topics, topicsProblem: tf.problem, strays })
    return problem ? `${file} can't be read (${problem}): no notes shown; fix it before changing org-mem.\n${list}` : list
  }
  return oneAtATime(file, async (): Promise<string> => {
    const { text: old, problem } = await readGuideFile(host)
    // T-1905: a notes file that is there but can't be read is never written over (nor its details files)
    if (problem) return cantRead(problem)
    if (action === 'add') {
      const notes = newNotes(a)
      if (!notes.length) throw new Error('add needs notes: one or more {text, topic}')
      const r = orgMemAdd(old, notes, date)
      if (r.long) return `Nothing added: ${r.long.join('; ')}.`
      const parts: string[] = []
      if (r.full) parts.push(`Not added: ${file} would go past ${ORG_MEM_MAX_LINES} lines. Remove or replace a note first (action list shows them).`)
      if (r.added.length) {
        // T-1850: the details first, so a note never shows in a prompt before its details file is there
        for (const x of r.withDetails ?? []) await writeDetails(host, x.text, x.details)
        await save(r.text)
        const withD = new Set((r.withDetails ?? []).map(x => x.text))
        parts.push(`Added to ${file}: ${r.added.map(x => `"${x}"${withD.has(x) ? ` (details in ${orgMemDetailsFile(S.N.dir, x)})` : ''}`).join(', ')}.`)
      }
      if (r.repeats.length) parts.push(`Not added, already there (or close to a note there; use replace to improve it): ${r.repeats.map(x => `"${x}"`).join(', ')}.`)
      if (r.bad.length) parts.push(`Not added (empty, looks secret or is file contents): ${r.bad.length}.`)
      if (r.noTopic.length) parts.push(`Not added, no good topic (${BAD_TOPIC}): ${r.noTopic.map(x => `"${x}"`).join(', ')}.`)
      return parts.join('\n')
    }
    if (action === 'topic') {
      const from = typeof a.from === 'string' && a.from.trim() ? a.from : undefined
      const t = cleanTopic(a.topic)
      // T-1850: when sets the topic's file patterns (kept in org-mem-topics.json); [] clears them
      const when = whenOf(a.when)
      const said: string[] = []
      // T-1856: a topics file that can't be read is never written over (nor the notes relabelled)
      if (when || from) {
        const problem = (await readTopicsFile(host)).problem
        if (problem) return `Topics not changed: ${orgMemTopicsFile(S.N.dir)} can't be read (${problem}); fix or delete it first.`
      }
      if (when) {
        if (!t) return `Topics not changed: ${BAD_TOPIC}.`
        const topicsFile = orgMemTopicsFile(S.N.dir)
        const next = orgMemSetFiles(await readTopics(host), t, when)
        await safeWrite(host, path(topicsFile), orgMemTopicsText(next), "org-mem's topic files")
        said.push(next[t] ? `Topic "${t}" now reaches only tasks whose files match ${next[t]!.join(', ')} (in ${topicsFile}).` : `Topic "${t}" has no files now: its notes reach every agent.`)
        if (which === undefined && !from) return said[0]!
      }
      // T-1854: the notes first; a refused change leaves the topic files alone too
      const r = orgMemSetTopic(old, which, typeof a.topic === 'string' ? a.topic : '', from, date)
      const missing = r.missing.length ? ` No note ${r.missing.join(', ')} (skipped).` : ''
      if (r.why) return [...said, `Topics not changed: ${r.why}.${missing}`].join('\n')
      // T-1851: a rename or merge with from carries from's file patterns along (or drops them when t has its own)
      const fromTopic = from ? cleanTopic(from) : ''
      if (t && fromTopic) {
        const topicsFile = orgMemTopicsFile(S.N.dir)
        const m = orgMemMoveFiles(await readTopics(host), fromTopic, t)
        if (m.moved || m.dropped) await safeWrite(host, path(topicsFile), orgMemTopicsText(m.topics), "org-mem's topic files")
        if (m.moved) said.push(`Topic "${fromTopic}"'s files (${m.moved.join(', ')}) moved to "${t}" (in ${topicsFile}).`)
        if (m.dropped) said.push(`Topic "${fromTopic}"'s files (${m.dropped.join(', ')}) were dropped: "${t}" keeps its own (${(m.topics[t] ?? []).join(', ')}).`)
      }
      if (r.changed.length) await save(r.text)
      return [...said, r.changed.length ? `Set topic "${t}" on ${r.changed.length === 1 ? 'note' : 'notes'} ${r.changed.map(x => x.n).join(', ')} in ${file}.${missing}` : `Those notes already have topic "${t}": nothing changed.${missing}`].join('\n')
    }
    if (action === 'undo') return undoChange(host, old, which, save)
    if (which === undefined) throw new Error(`${action} needs which: the note's number (see action list) or its text`)
    if (action === 'remove') {
      const r = await removeNote(host, old, which, save)
      if (!r.removed) return `No note ${JSON.stringify(which)} in ${file} (a number from action list, or the note's text): nothing removed.`
      return `Removed note ${r.removed.n} from ${file}: "${r.removed.text}".`
    }
    if (action === 'replace') {
      const by = typeof a.by === 'string' ? a.by : typeof a.note === 'string' ? a.note : ''
      const r = await replaceNote(host, old, which, by, date, save, typeof a.topic === 'string' ? a.topic : undefined, a.details)
      if (r.why) return `Not replaced: ${r.why}.`
      const d = r.details ? ` (details in ${orgMemDetailsFile(S.N.dir, r.now)})` : r.before ? ' (its details were taken off)' : ''
      return `Replaced note ${r.old!.n} in ${file}: "${r.old!.text}" is now "${r.now}" [${r.topic}]${d}.`
    }
    throw new Error(`action must be list, add, remove, replace, topic or undo (got ${JSON.stringify(a.action)})`)
  })
}

/** Org-mem `old` without the note `which` names, saved with `save`, its details file deleted; `details`: what that file held. Shared by the lead's remove and a scout's (T-2143). */
async function removeNote(host: Host, old: string | null, which: string | number, save: (text: string) => Promise<unknown>): Promise<{ text: string; removed: OrgMemNote | null; details: string }> {
  const r = orgMemRemove(old, which)
  if (!r.removed) return { ...r, details: '' }
  const details = await readDetails(host, r.removed.text)
  await save(r.text)
  await dropDetails(host, r.removed.text)
  return { ...r, details }
}

/**
 * Org-mem `old` with the note `which` names replaced by `by` (see orgMemReplace: the 100-character limit, no repeats),
 * saved with `save`. T-1850: `details` given: they become the note's ('' takes them off); left out: the old details
 * (`before`) follow the new headline. Shared by the lead's replace and a scout's (T-2143).
 */
async function replaceNote(host: Host, old: string | null, which: string | number, by: string, date: string, save: (text: string) => Promise<unknown>, topic?: string, given?: unknown): Promise<ReturnType<typeof orgMemReplace> & { before: string; details: string }> {
  const r = orgMemReplace(old, which, by, date, topic)
  if (r.why) return { ...r, before: '', details: '' }
  const before = await readDetails(host, r.old!.text)
  const details = typeof given === 'string' ? cleanDetails(given) : before
  if (details && (details !== before || r.now !== r.old!.text)) await writeDetails(host, r.now, details)
  await save(r.text)
  if (r.now !== r.old!.text || !details) await dropDetails(host, r.old!.text)
  return { ...r, before, details }
}

// ---------------- T-2143: org-mem changes an `orgmem: edit` scout makes itself, and their undo ----------------

/** One change a scout made to org-mem, kept so the lead can undo it: the old line as written (`line`), its text and details; `now`: a replace's new text. */
export type OrgMemUndo = { id: string; at: string; by: string; action: 'remove' | 'replace'; n: number; after?: string; line: string; text: string; details?: string; now?: string; undone?: true }

/** How many changes the undo log keeps (the oldest go first). */
const UNDO_KEEP = 100
const undoFile = () => `${S.N.dir}/org-mem-undo.json`

/** T-2157: org-mem's undo log; `problem` says why a file that is there can't be read (not JSON, not a list, a read error), so it is never written over. */
async function readUndo(host: Host): Promise<{ list: OrgMemUndo[]; problem?: string }> {
  const file = path(undoFile())
  let text: string
  try {
    text = await host.fs.read(file)
  } catch (e) {
    // only a file that isn't there is an empty log: its code says so; an error without a code asks whether the file is there
    const code = (e as { code?: unknown })?.code
    const there = typeof code === 'string' && code ? code !== 'ENOENT' : await Promise.resolve().then(() => host.fs.exists(file)).catch(() => true)
    return there ? { list: [], problem: readFailure(e) } : { list: [] }
  }
  let x: unknown
  try {
    x = JSON.parse(text)
  } catch (e) {
    return { list: [], problem: `not JSON: ${String((e as Error)?.message ?? e).slice(0, 150)}` }
  }
  if (!Array.isArray(x)) return { list: [], problem: 'not a list' }
  return { list: x.filter((e): e is OrgMemUndo => !!e && typeof e === 'object' && typeof (e as OrgMemUndo).id === 'string' && typeof (e as OrgMemUndo).line === 'string') }
}

/** T-2157: what is said when the undo log can't be read. */
const undoUnreadable = (problem: string) => `${undoFile()} can't be read: ${problem}; fix or delete it`

const saveUndo = (host: Host, list: readonly OrgMemUndo[]) => safeWrite(host, path(undoFile()), `${JSON.stringify(list.slice(-UNDO_KEEP), null, 1)}\n`, "org-mem's undo log")

/** A short quote of note text `t`. */
const quote = (t: string) => `"${t.length > 100 ? `${t.slice(0, 99)}…` : t}"`

/**
 * T-2153: the number a removed note `e` goes back at: right after the note `e.after` names (first when it is empty).
 * When that note was replaced since by a change still in the log (not undone), it goes after the new text; when
 * that note is itself still removed (an open remove), it follows that remove's `after` instead (T-2155); when
 * it can't be found, or `e` has no `after` (an older entry), at `e.n`.
 */
function undoPlace(e: OrgMemUndo, notes: readonly OrgMemNote[], log: readonly OrgMemUndo[]): number {
  if (e.after === undefined) return e.n
  if (!e.after) return 1
  let want = e.after
  const seen = new Set<string>()
  while (!seen.has(want)) {
    seen.add(want)
    const hit = notes.find(x => x.text === want)
    if (hit) return hit.n + 1
    const r = log.find(x => x.action === 'replace' && !x.undone && x.text === want && x.now)
    if (r) {
      want = r.now!
      continue
    }
    // T-2155: the note it followed is itself still removed: go where that one would go (the newest such remove, not a stale one from an earlier run)
    const gone = log.findLast(x => x.action === 'remove' && !x.undone && x !== e && x.text === want)
    if (!gone || gone.after === undefined) break
    if (!gone.after) return 1
    want = gone.after
  }
  return e.n
}

/** The lead's orgmem action undo: puts back the change `which` (its id, e.g. "u3") names; without which, lists the changes it can undo. */
async function undoChange(host: Host, guide: string | null, which: string | number | undefined, save: (text: string) => Promise<unknown>): Promise<string> {
  const undo = await readUndo(host)
  if (undo.problem) return `Not undone: the undo log ${undoUnreadable(undo.problem)} first.`
  const log = undo.list
  const open = log.filter(e => !e.undone)
  const said = (e: OrgMemUndo) => `${e.id} (${e.by}, ${e.at.slice(0, 16).replace('T', ' ')}): ${e.action === 'remove' ? `removed ${quote(e.text)}` : `replaced ${quote(e.text)} → ${quote(e.now ?? '')}`}`
  if (which === undefined || !String(which).trim()) return open.length ? `Changes you can undo (orgmem action "undo" which "<id>"):\n${open.slice(-20).map(said).join('\n')}` : 'No org-mem changes to undo.'
  const id = String(which).trim().toLowerCase()
  const e = log.find(x => x.id.toLowerCase() === id)
  if (!e) return `No change ${JSON.stringify(which)} to undo (action "undo" without which lists them).`
  if (e.undone) return `Change ${e.id} was already undone.`
  const notes = orgMemNotes(guide)
  let text: string
  let drop: string | undefined
  if (e.action === 'remove') {
    if (notes.some(x => x.text === e.text)) return `Not undone: "${e.text}" is already in org-mem.`
    if (notes.length >= ORG_MEM_MAX_LINES) return `Not undone: org-mem is full (${ORG_MEM_MAX_LINES} notes). Remove a note first.`
    text = orgMemInsertLine(guide, undoPlace(e, notes, log), e.line)
  } else {
    const cur = notes.find(x => x.text === e.now)
    if (!cur) return `Not undone: the new note ${quote(e.now ?? '')} is no longer in org-mem (changed or removed since).`
    if (notes.some(x => x.n !== cur.n && x.text === e.text)) return `Not undone: "${e.text}" is already in org-mem.`
    text = orgMemPutLine(guide, cur.n, e.line)
    if (e.now !== e.text) drop = e.now
  }
  if (e.details) await writeDetails(host, e.text, e.details)
  await save(text)
  if (drop) await dropDetails(host, drop)
  await saveUndo(host, log.map(x => (x.id === e.id ? { ...x, undone: true as const } : x)))
  return `Undid ${said(e)}: the old note is back in ${orgMemFile(S.N.dir)}.`
}

/** What an `orgmem: edit` scout sees of org-mem at its start: its notes (to check its changes against later) and the numbered list; null when org-mem can't be read. */
export async function orgMemForScout(host: Host): Promise<{ notes: OrgMemNote[]; list: string } | null> {
  if (!S.root) return null
  const { text, problem } = await readGuideFile(host)
  if (problem) return null
  return { notes: orgMemNotes(text), list: orgMemList(text, orgMemFile(S.N.dir)) }
}

/**
 * T-2143: applies the org-mem changes scout `by` asked for (parseOrgMemChanges) with the lead's remove and replace code.
 * Each change's number names the note as it was at the scout's start (`atStart`); one whose text is no longer in org-mem
 * is skipped. Every applied change goes to the undo log. Answers what was done and skipped, in short parts.
 * T-2151: a failed save stops the run (that change and the rest are skipped and said so); the undo log is still saved
 * for the changes made, and a failed undo-log save is said in `skipped` too.
 */
export async function applyScoutOrgMemChanges(host: Host, by: string, atStart: readonly OrgMemNote[], changes: readonly ScoutOrgMemChange[]): Promise<{ applied: string[]; skipped: string[] }> {
  const applied: string[] = []
  const skipped: string[] = []
  if (!S.root || !changes.length) return { applied, skipped }
  const file = orgMemFile(S.N.dir)
  const save = (text: string) => safeWrite(host, path(file), text, 'the organizational memory (org-mem)')
  await oneAtATime(file, async () => {
    const read = await readGuideFile(host)
    const problem = read.problem
    let guide = read.text
    if (problem) {
      skipped.push(`all ${changes.length} (${file} can't be read: ${problem})`)
      return
    }
    const undo = await readUndo(host)
    if (undo.problem) {
      skipped.push(`all ${changes.length} (${undoUnreadable(undo.problem)})`)
      return
    }
    const log = undo.list
    let next = log.reduce((m, e) => Math.max(m, Number(/^u(\d+)$/.exec(e.id)?.[1] ?? 0)), 0)
    const date = now().slice(0, 10)
    const made: OrgMemUndo[] = []
    // T-2151: each change is saved at once, so the undo log is saved for the ones made even when a later write fails
    const why = (e: unknown) => String((e as Error)?.message ?? e).replace(/^couldn't save /, '').slice(0, 200)
    try {
      for (const [i, c] of changes.entries()) {
        const was = atStart.find(x => x.n === c.n)
        if (!was) {
          skipped.push(`#${c.n} (no such note when it started)`)
          continue
        }
        const cur = orgMemNotes(guide).find(x => x.text === was.text)
        if (!cur) {
          skipped.push(`#${c.n} ${quote(was.text)} (changed since it started)`)
          continue
        }
        const line = orgMemLines(guide)[cur.n - 1] ?? ''
        if (c.action === 'replace' && c.text.trim() === cur.text) {
          skipped.push(`#${c.n} (the new text is the same)`)
          continue
        }
        let r: Awaited<ReturnType<typeof removeNote>> | Awaited<ReturnType<typeof replaceNote>>
        try {
          r = c.action === 'remove' ? await removeNote(host, guide, cur.n, save) : await replaceNote(host, guide, cur.n, c.text, date, save)
        } catch (e) {
          skipped.push(`#${c.n} ${quote(was.text)} (couldn't save: ${why(e)})`)
          for (const rest of changes.slice(i + 1)) skipped.push(`#${rest.n} (not tried after a failed save)`)
          break
        }
        if ('removed' in r) {
          if (!r.removed) {
            skipped.push(`#${c.n} ${quote(was.text)} (not found)`)
            continue
          }
          guide = r.text
          // T-2153: the note before it as org-mem was when the run began, so undo in any order puts it back in its place
          const first = orgMemNotes(read.text)
          const at = first.find(x => x.text === cur.text)?.n ?? 0
          const after = at > 1 ? (first.find(x => x.n === at - 1)?.text ?? '') : ''
          made.push({ id: `u${++next}`, at: now(), by, action: 'remove', n: cur.n, after, line, text: cur.text, ...(r.details ? { details: r.details } : {}) })
          applied.push(`removed #${c.n} ${quote(cur.text)} [undo u${next}]`)
        } else {
          if (r.why) {
            skipped.push(`#${c.n} ${quote(was.text)} (${r.why})`)
            continue
          }
          guide = r.text
          made.push({ id: `u${++next}`, at: now(), by, action: 'replace', n: cur.n, line, text: cur.text, now: r.now!, ...(r.before ? { details: r.before } : {}) })
          applied.push(`replaced #${c.n} ${quote(cur.text)} → ${quote(r.now!)} [undo u${next}]`)
        }
      }
    } finally {
      if (made.length) await saveUndo(host, [...log, ...made]).catch(e => void skipped.push(`undo log couldn't be saved: ${why(e)}`))
    }
  })
  return { applied, skipped }
}

/** T-2143: the line the lead's board update gets about scout `by`'s own org-mem changes (null when it asked for none). */
export function scoutOrgMemNews(by: string, r: { applied: readonly string[]; skipped: readonly string[] }): string | null {
  if (!r.applied.length && !r.skipped.length) return null
  const done = r.applied.length ? `${by} ${r.applied.join(', ')}` : `${by} changed nothing in org-mem`
  const skip = r.skipped.length ? `; skipped: ${r.skipped.join(', ')}` : ''
  const undo = r.applied.length ? ` To put one back: ${toolName('orgmem')} action "undo" which "<id>".` : ''
  return `Org-mem: ${done}${skip}.${undo}`
}

/**
 * T-632: at session start, the task ids are taken off org-mem's old lines ("- T-12 2026-11-20: x" becomes
 * "- 2026-11-20: x", see dropTaskIds); a file without any is not written. Never throws.
 * (The old .<name>/field-guide.md is moved to org-mem.md by /<name>-doctor fix migrate-data.)
 */
export async function moveOldOrgMem(host: Host): Promise<void> {
  if (S.guardOnly || !S.root) return
  const to = path(orgMemFile(S.N.dir))
  try {
    await oneAtATime(orgMemFile(S.N.dir), async () => {
      const g = await readGuideFile(host)
      if (g.problem) return
      const r = dropTaskIds(g.text)
      if (r.changed) await safeWrite(host, to, r.text, 'the organizational memory (org-mem)')
    })
  } catch {
    // the old lines keep their ids
  }
}

/** T-619: what the Organizational memory page (opened from the Live tab) shows: whether it is open, and the note whose delete
 *  waits for a yes (its number, see OrgMemNote; null for none). T-2085: `memory`: the Memory page is open over Claude Code's
 *  Live tab (the Organizational memory page opens from it, and its Back comes back to it). */
export const orgMemView = { open: false, confirm: null as number | null, memory: false }

/** Closes the Organizational memory page and the Memory page (back to the Live tab). */
export function resetOrgMemView() {
  orgMemView.open = false
  orgMemView.confirm = null
  orgMemView.memory = false
}

/** T-619: org-mem's notes for the org-mem page opened from the Live tab (newest first, see orgMemNotes) and its file's path in the project
 *  (".symcc/org-mem.md"); no notes when the file is missing or can't be read. */
export async function orgMemNow(host: Host): Promise<{ notes: OrgMemNote[]; file: string }> {
  const notes = S.root ? orgMemNotes(await readGuide(host)) : []
  if (!notes.length) return { notes, file: orgMemFile(S.N.dir) }
  // T-1850: each note's details, for the page that opens a note; T-2171: only notes whose file the folder lists are
  // read (one listing, not one failed read per note); a folder that can't be listed gives no details, as failed reads did
  const dir = orgMemDetailsDir(S.N.dir)
  const names = await Promise.resolve()
    .then(() => host.fs.list(path(dir)))
    .then(es => new Set(es.filter(e => e.kind !== 'dir').map(e => `${dir}/${e.name}`)))
    .catch(() => new Set<string>())
  const out = await Promise.all(notes.map(async x => {
    const details = names.has(orgMemDetailsFile(S.N.dir, x.text)) ? await readDetails(host, x.text) : ''
    return details ? { ...x, details } : x
  }))
  return { notes: out, file: orgMemFile(S.N.dir) }
}

/**
 * T-619: deletes note `n` (its place in the file, see OrgMemNote) from org-mem, one save at a time with the other
 * writers; `expect`: its text as the page showed it, `key`: its check word (orgMemNoteKey; see deleteOrgMemNote). What happened, in a short line.
 */
export async function deleteOrgMem(host: Host, n: number, expect?: string, key?: string): Promise<{ ok: boolean; text: string }> {
  if (!S.root) return { ok: false, text: 'No project folder yet.' }
  const file = orgMemFile(S.N.dir)
  return oneAtATime(file, async () => {
    const { text: old, problem } = await readGuideFile(host)
    if (problem) return { ok: false, text: cantRead(problem) }
    const { text, removed } = deleteOrgMemNote(old, n, expect, key)
    if (!removed) return { ok: false, text: `No note ${n} in ${file} (it may have changed): nothing deleted.` }
    await safeWrite(host, path(file), text, 'the organizational memory (org-mem)')
    await dropDetails(host, removed.text)
    // T-970: only the owner deletes this way (the lead's orgmem tool removes with orgMemRemove), so the lead hears it
    // and doesn't re-add the note or act on an old number
    noteForLead(`The owner deleted org-mem note ${n}: "${brief(removed.text)}"; numbers after it moved up.`)
    return { ok: true, text: `Deleted note ${n} from ${file}${removed.date ? ` (${removed.date})` : ''}.` }
  }).catch((err: Error) => ({ ok: false, text: `Couldn't delete note ${n}: ${err?.message ?? err}` }))
}
