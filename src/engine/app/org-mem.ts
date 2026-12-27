// T-600, T-620, T-632: organizational memory (org-mem) on disk (<project>/.<name>/org-mem.md; the pure parts are in core/org-mem.ts).
// Every new worker, checker and scout gets org-mem in its prompt (orgMemText). The debrief's answer (app/debrief.ts,
// T-656) and a report's "Learned:" lines (a host with no debrief) are only suggestions: they are kept on the task (keepSuggestions) and listed in the lead's board update when the task is
// done (a dropped task's are thrown away; see the task event listener below). Only the lead changes org-mem, with its
// orgmem tool (orgMemTool); the owner may delete notes on the org-mem page (its button is at the bottom of the Live tab) or edit the file by hand.
import { orgMemForFiles, orgMemMoveFiles, orgMemSetFiles, orgMemTopicsFile, orgMemTopicsProblem, orgMemTopicsText, parseOrgMemTopics } from '../core/org-mem-topics'
import { addSuggestions, cleanDetails, cleanTopic, deleteOrgMemNote, dropTaskIds, orgMemAdd, orgMemDetailsDir, orgMemDetailsFile, orgMemFile, orgMemForProjects, orgMemList, orgMemNotes, orgMemRemove, orgMemReplace, orgMemSection, orgMemSetTopic, orgMemStrayDetails, suggestedText, BAD_TOPIC, ORG_MEM_MAX_LINES, type OrgMemNewNote, type OrgMemNote, type OrgMemStrayDetails, type OrgMemTopicFiles } from '../core/org-mem'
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
 * ("3,7,12") and on every note of topic `from`. Writes org-mem one save at a time with the other writers. Answers what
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
    if (which === undefined) throw new Error(`${action} needs which: the note's number (see action list) or its text`)
    if (action === 'remove') {
      const r = orgMemRemove(old, which)
      if (!r.removed) return `No note ${JSON.stringify(which)} in ${file} (a number from action list, or the note's text): nothing removed.`
      await save(r.text)
      await dropDetails(host, r.removed.text)
      return `Removed note ${r.removed.n} from ${file}: "${r.removed.text}".`
    }
    if (action === 'replace') {
      const by = typeof a.by === 'string' ? a.by : typeof a.note === 'string' ? a.note : ''
      const r = orgMemReplace(old, which, by, date, typeof a.topic === 'string' ? a.topic : undefined)
      if (r.why) return `Not replaced: ${r.why}.`
      // T-1850: details given: they become the note's ('' takes them off); left out: the old details follow the new headline
      const before = await readDetails(host, r.old!.text)
      const details = typeof a.details === 'string' ? cleanDetails(a.details) : before
      if (details && (details !== before || r.now !== r.old!.text)) await writeDetails(host, r.now, details)
      await save(r.text)
      if (r.now !== r.old!.text || !details) await dropDetails(host, r.old!.text)
      const d = details ? ` (details in ${orgMemDetailsFile(S.N.dir, r.now)})` : before ? ' (its details were taken off)' : ''
      return `Replaced note ${r.old!.n} in ${file}: "${r.old!.text}" is now "${r.now}" [${r.topic}]${d}.`
    }
    throw new Error(`action must be list, add, remove, replace or topic (got ${JSON.stringify(a.action)})`)
  })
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
  // T-1850: each note's details, for the page that opens a note
  const out = await Promise.all(notes.map(async x => {
    const details = await readDetails(host, x.text)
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
