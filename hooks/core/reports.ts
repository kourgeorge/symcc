// Each try's full worker report, kept in a file (<dir>/reports/<T-id>-try-<N>.md), and short clean cuts of it.
import type { SymccTask } from '../../types'
import { plural } from './text'

/** The most of a report that is kept (characters); a longer one is cut there, with a line saying so. */
export const REPORT_MAX_CHARS = 50_000

/** How many lines of the latest report /<name>-task shows before pointing to the file. */
export const REPORT_PREVIEW_LINES = 40

/** Where try `attempt` of task `id` keeps its report, relative to the project: "<dir>/reports/T-3-try-2.md". */
export const reportFile = (dir: string, id: string, attempt: number) => `${dir}/reports/${id}-try-${attempt}.md`

/** T-1079: where the checker of try `attempt` of task `id` keeps its full report: "<dir>/reports/T-3-try-2-checker.md". */
export const checkerReportFile = (dir: string, id: string, attempt: number) => `${dir}/reports/${id}-try-${attempt}-checker.md`

/** The text saved for a report: the worker's answer, trimmed, cut at REPORT_MAX_CHARS with a line saying so. */
export function reportText(answer: string): string {
  const a = answer.trim()
  if (a.length <= REPORT_MAX_CHARS) return `${a}\n`
  return `${a.slice(0, REPORT_MAX_CHARS)}\n\n… (cut here: the report was longer than ${Math.round(REPORT_MAX_CHARS / 1000)} KB)\n`
}

/**
 * `text` on one line, at most `max` characters. A longer one is cut at the end of a sentence
 * (when one ends in the last part) or else between words, never inside a word, and ends with "…".
 */
export function cutLine(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const room = s.slice(0, Math.max(1, max - 1))
  // the end of a sentence in the last 40% of the room
  let sentence = -1
  for (const m of room.matchAll(/[.!?](?=\s)/g)) sentence = m.index! + 1
  if (sentence >= room.length * 0.6) return `${room.slice(0, sentence)} …`
  // else the last break between words (the cut-off word is dropped)
  const space = s[room.length] === ' ' ? room.length : room.lastIndexOf(' ')
  const cut = space > 0 ? room.slice(0, space) : room
  return `${cut.replace(/[\s,;:—–-]+$/, '')}…`
}

/**
 * The saved reports of task `t`, oldest first: the try number and the file. Empty for old tasks.
 * Only files of the form "<dir>/reports/<id>-try-<N>.md" count, so a hand-edited board can't point elsewhere.
 */
export function taskReports(t: Pick<SymccTask, 'runs'>): { try: number; file: string }[] {
  return (t.runs ?? []).flatMap(r => {
    const n = typeof r.report === 'string' ? /^\.?[\w-]+\/reports\/[\w-]+-try-(\d+)\.md$/.exec(r.report) : null
    return n ? [{ try: Number(n[1]), file: r.report! }] : []
  })
}

/** The research notes among changed files: those under docs/research/. */
export const researchNotes = (files: readonly string[]): string[] => [...new Set(files.filter(f => /^docs\/research\/[^/].*/.test(f)))].sort()

/** How many characters of the latest report /<name>-task and the lead's board tool show before pointing to the file. */
export const REPORT_PREVIEW_CHARS = 4000

/**
 * The report as /<name>-task (and the lead's board tool with a task) shows it: its first REPORT_PREVIEW_LINES lines,
 * at most REPORT_PREVIEW_CHARS characters, and when there is more, a line naming the file with the full report.
 */
export function reportPreview(text: string, file: string, lines = REPORT_PREVIEW_LINES, chars = REPORT_PREVIEW_CHARS): string[] {
  const all = text.trimEnd().split('\n')
  const kept: string[] = []
  let used = 0
  for (const l of all) {
    if (kept.length >= lines) break
    if (used + l.length > chars) {
      // a long line is cut between words, so the preview still shows something
      if (used < chars * 0.8) kept.push(cutLine(l, chars - used))
      break
    }
    kept.push(l)
    used += l.length + 1
  }
  if (kept.length === all.length && kept.at(-1) === all.at(-1)) return all
  const left = all.length - kept.length
  return [...kept, `… (${left ? plural(left, 'more line') : 'cut'}) full report: ${file}`]
}

/** T-1080: the longest "Done:" sentence kept on a task (characters). */
export const DONE_MAX_CHARS = 300

/**
 * The worker's "Done:" line: 1-2 plain sentences on what the whole task has done so far, a line starting `Done:` at the
 * top of its report (one of its first 5 lines; a little markdown around the word is fine). '' when the report has none.
 */
export function doneLine(report: string): string {
  const lines = report.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 5)
  for (const l of lines) {
    const m = /^(?:[>#*_\s-]*)(?:\*\*|__)?done(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(.+)$/i.exec(l)
    if (m) return cutLine(m[1]!.replace(/\*\*|__/g, ''), DONE_MAX_CHARS)
  }
  return ''
}

/** T-1350: the words of a report's `Result:` line. */
export type ReportResult = 'done' | 'partial' | 'blocked' | 'answer' | 'ok' | 'problems' | 'nothing' | 'found'
const REPORT_RESULTS: readonly string[] = ['done', 'partial', 'blocked', 'answer', 'ok', 'problems', 'nothing', 'found']

/**
 * T-1350: one reader for a report's top: its `Result: <word>` line (one of the first 5 non-empty lines, light markdown
 * around it is fine) and its Done line. A checker's endings count too: a last line of just OK is 'ok', a "Problems:" block
 * that ends the report is 'problems'; a Result line wins. null when there is none or the word is unknown.
 */
export function reportBlock(report: string): { result: ReportResult; done: string } | null {
  try {
    const lines = String(report ?? '').split('\n').map(l => l.trim()).filter(Boolean)
    for (const l of lines.slice(0, 5)) {
      const m = /^(?:[>#*_\s-]*)(?:\*\*|__)?result(?:\*\*|__)?\s*:(?:\*\*|__)?\s*([A-Za-z]+)[\s*_.]*$/i.exec(l)
      if (!m) continue
      const word = m[1]!.toLowerCase()
      return REPORT_RESULTS.includes(word) ? { result: word as ReportResult, done: doneLine(report) } : null
    }
    if (/^[*_`"'\s]*ok[.!]?[*_`"'\s]*$/i.test(lines.at(-1) ?? '')) return { result: 'ok', done: doneLine(report) }
    // a "Problems:" heading followed by "- " items to the end of the report
    const h = lines.findLastIndex(l => /^(\*\*|__|\*|_)?Problems:(\*\*|__|\*|_)?$/.test(l))
    if (h >= 0 && h < lines.length - 1 && /^[-*]( |$)/.test(lines[h + 1]!)) return { result: 'problems', done: doneLine(report) }
    return null
  } catch {
    return null
  }
}
