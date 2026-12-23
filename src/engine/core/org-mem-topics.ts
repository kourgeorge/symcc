// T-1884: org-mem's topics file (.symcc/org-mem-topics.json; moved out of core/org-mem.ts): each topic's file patterns,
// read, checked and written, and the notes an agent gets for its task's files. Pure.
import { cleanTopic, orgMemLines, orgMemNotes, type OrgMemTopicFiles } from './org-mem'
import { matchesWhen } from './test-sets'

/** T-1850: the topics' file patterns, for data folder `dir` (".symcc/org-mem-topics.json": {"ui · surfaces": ["src/hosts/vscode/"]}). */
export const orgMemTopicsFile = (dir: string) => `${dir}/org-mem-topics.json`

/** T-1850: the topics file's text read: only good topic names (cleanTopic) with a list of non-empty patterns; anything else is left out ({} for a missing or broken file). */
export function parseOrgMemTopics(text: string | null | undefined): OrgMemTopicFiles {
  let raw: unknown
  try {
    raw = JSON.parse(String(text ?? ''))
  } catch {
    return {}
  }
  const out: OrgMemTopicFiles = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = cleanTopic(k)
    const when = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim()) : []
    if (t && when.length) out[t] = when
  }
  return out
}

/**
 * T-1856: why the topics file's text can't be read ("Unexpected token…", "it is not a JSON object"); undefined when it can, or when the file is missing or blank.
 * T-1874: also each entry parseOrgMemTopics would drop (`"ui": expected a list of patterns`, a bad topic name); an empty list is fine.
 * T-1879: also a name that cleans to the same topic as an earlier one (`"UI": same topic as "ui"`).
 */
export function orgMemTopicsProblem(text: string | null | undefined): string | undefined {
  if (text == null || !String(text).trim()) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(String(text))
  } catch (e) {
    return e instanceof Error && e.message ? e.message : 'not valid JSON'
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'it is not a JSON object'
  const bad: string[] = []
  const firstRaw = new Map<string, string>()
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = cleanTopic(k)
    if (!t) bad.push(`${JSON.stringify(k)}: not a good topic name`)
    else if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) bad.push(`${JSON.stringify(k)}: expected a list of patterns`)
    // T-1879: two names that clean to one topic would lose an entry on the next write
    if (t && firstRaw.has(t)) bad.push(`${JSON.stringify(k)}: same topic as ${JSON.stringify(firstRaw.get(t))}`)
    else if (t) firstRaw.set(t, k)
  }
  return bad.length ? bad.join('; ') : undefined
}

/** T-1850: the topics file's text for `topics` (sorted by topic, so a save is stable). */
export const orgMemTopicsText = (topics: OrgMemTopicFiles): string =>
  `${JSON.stringify(Object.fromEntries(Object.keys(topics).sort().map(k => [k, topics[k]!])), null, 2)}\n`

/** T-1850: whether pattern `p` (a topic's) and a task's file or folder `f` meet: `f` matches `p`, or `f` is a folder or glob that holds what `p` names. */
const filesMeet = (p: string, f: string) => matchesWhen(p, f) || matchesWhen(f, p) || globFolderMeets(p, f)

/** T-1863: a glob `f`'s fixed folder (before its first `*`, `?` or `[`) holds plain path `p`, or folder `p` holds it. */
function globFolderMeets(p: string, f: string): boolean {
  const g = f.search(/[*?[]/)
  if (g < 0 || /[*?[]/.test(p)) return false
  const fold = f.slice(0, f.lastIndexOf('/', g) + 1)
  return p.startsWith(fold) || (p.endsWith('/') && fold.startsWith(p))
}

/**
 * T-1850: org-mem `guide` with only the notes an agent whose task has files `files` gets: a note whose topic has file
 * patterns (`topics`) only when one of `files` meets one of them (filesMeet); every other note. No files (a scout, a
 * task with no files): `guide` whole.
 */
export function orgMemForFiles(guide: string | null | undefined, topics: OrgMemTopicFiles, files: readonly string[] | undefined): string | null | undefined {
  const fs = (files ?? []).map(f => f.trim()).filter(Boolean)
  if (!fs.length || !Object.keys(topics).length) return guide
  const ok = new Set(orgMemNotes(guide).filter(x => !topics[x.topic]?.length || topics[x.topic]!.some(p => fs.some(f => filesMeet(p, f)))).map(x => x.n))
  return orgMemLines(guide).filter((_, i) => ok.has(i + 1)).join('\n')
}

/** T-1850: `topics` with topic `topic`'s file patterns set to `when` (blank ones dropped; none: the topic reaches everyone again). */
export function orgMemSetFiles(topics: OrgMemTopicFiles, topic: string, when: readonly string[]): OrgMemTopicFiles {
  const w = when.map(x => String(x ?? '').trim()).filter(Boolean)
  const { [topic]: _, ...rest } = topics
  return w.length ? { ...rest, [topic]: [...new Set(w)] } : rest
}

/**
 * T-1851: `topics` after topic `from` is renamed or merged into `to`: from's file patterns move to `to` when `to` has
 * none (a rename), or are dropped when `to` has its own (a merge; `dropped` names them); from's entry goes either way.
 */
export function orgMemMoveFiles(topics: OrgMemTopicFiles, from: string, to: string): { topics: OrgMemTopicFiles; moved?: string[]; dropped?: string[] } {
  const old = topics[from]
  if (!old || from === to) return { topics }
  const { [from]: _, ...rest } = topics
  if (rest[to]) return { topics: rest, dropped: old }
  return { topics: { ...rest, [to]: old }, moved: old }
}
