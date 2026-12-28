// T-2134: what an "open file" button or link says, and whether it works. An editor opens the file ("Open"); a web board has
// no editor and shows a read-only copy instead ("View"), which it can only do for a file in the project (serve-web.ts
// projectText): a folder, or a file outside the project, can't be reached from there, so its link shows disabled.

export const FILE_OPEN_WORD = 'Open'
export const FILE_VIEW_WORD = 'View'

/**
 * Why a web board can't show `path` (a folder, or outside the project `root`), or null when it can. A full path is
 * judged only when the page knows `root`; without it, it is left to serve-web, which resolves it against its own root.
 */
export function webViewBlock(path: string, o: { folder?: boolean; root?: string } = {}): string | null {
  const p = path.replace(/\\/g, '/')
  if (o.folder || p.endsWith('/')) return 'a folder: the web board shows only files'
  const outside = "outside the project: the web board shows only the project's files"
  if (p.startsWith('~')) return outside
  let rel = p
  if (p.startsWith('/') || /^[A-Za-z]:\//.test(p)) {
    const root = (o.root ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
    if (!root) return null
    if (!p.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return outside
    rel = p.slice(root.length + 1)
  }
  let depth = 0
  for (const part of rel.split('/')) {
    if (part === '..') depth--
    else if (part && part !== '.') depth++
    if (depth < 0) return outside
  }
  return null
}

export type FileLinkWords = { word: string; title: string; disabled: boolean }

/** The word, tooltip and state of a link to `path`: "Open" in an editor; on the web board "View", disabled when it can't be shown. */
export function fileLinkWords(path: string, o: { web: boolean; folder?: boolean; root?: string; line?: number }): FileLinkWords {
  const at = o.line ? ` at line ${o.line}` : ''
  if (!o.web) return { word: FILE_OPEN_WORD, title: `${FILE_OPEN_WORD} ${path}${at}`, disabled: false }
  const why = webViewBlock(path, o)
  return why ? { word: FILE_VIEW_WORD, title: `Can't view ${path} here: ${why}`, disabled: true } : { word: FILE_VIEW_WORD, title: `${FILE_VIEW_WORD} ${path}`, disabled: false }
}
