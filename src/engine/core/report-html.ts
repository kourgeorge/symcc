// T-1972: a saved report (.symcc/reports/T-5-try-2.md) as one self-contained page (T-5-try-2.html next to it), in
// the style of board-html.ts: inline CSS only, no script, no outside files. The Markdown a worker writes is drawn:
// headings, paragraphs, bold/italic/strike/code, fenced code, lists (nested), GitHub tables, links, blockquotes and
// rules. Every text is HTML-escaped: no raw HTML from the report passes through; a link only keeps http(s), mailto,
// an anchor or a relative path.
import { escapeHtml as E } from './stats-html'

const CSS = `:root{--bg:#f6f7fa;--fg:#1c2230;--muted:#667085;--card:#fff;--line:#dfe3ea;--code:#eef1f6;--blue:#1f5fbf}
@media (prefers-color-scheme:dark){:root{--bg:#12151c;--fg:#e6e9f0;--muted:#98a0b3;--card:#1b2029;--line:#2b3240;--code:#232a36;--blue:#6aa5ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:12px 16px 32px;overflow-wrap:anywhere}.meta{color:var(--muted);font-size:.85rem}
article{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:4px 20px 12px}
h1{font-size:1.5rem}h2{font-size:1.25rem;border-bottom:1px solid var(--line);padding-bottom:.2em}h3{font-size:1.1rem}h4,h5,h6{font-size:1rem}h1,h2,h3,h4,h5,h6{margin:1.1em 0 .4em}
a{color:var(--blue)}code{font-family:ui-monospace,Menlo,monospace;font-size:.9em;background:var(--code);border-radius:4px;padding:.1em .3em}
pre{background:var(--code);border-radius:6px;padding:10px 12px;overflow-x:auto}pre code{background:none;padding:0;font-size:.85rem}
blockquote{margin:.6em 0;padding:0 1em;border-left:4px solid var(--line);color:var(--muted)}
table{border-collapse:collapse;margin:.6em 0;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:4px 10px;text-align:left}th{background:var(--code)}
hr{border:0;border-top:1px solid var(--line);margin:1.2em 0}ul,ol{padding-left:1.6em}li{margin:.15em 0}`

/** The page file of report `mdFile`: the same path, ending .html ("<dir>/reports/T-5-try-2.html"). */
export const reportHtmlFile = (mdFile: string): string => mdFile.replace(/\.md$/i, '') + '.html'

const SAFE_URL = /^(https?:\/\/|mailto:|#|\.{0,2}\/|[\w.-]+(\/|$|#))/i

/** One line's Markdown inline marks as HTML; everything else escaped. */
export function inlineHtml(text: string): string {
  const kept: string[] = []
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  // escapes `s` and draws its emphasis; the kept pieces (code, links) stay as their marks
  const marks = (t: string) => {
    let s = E(t).replace(/\\([\\`*_{}[\]()#+\-.!~|])/g, (_, c: string) => keep(c))
    s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?![\w])/g, '$1<strong>$2</strong>')
    s = s.replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>').replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?![\w])/g, '$1<em>$2</em>')
    return s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
  }
  let s = String(text ?? '').replace(/\u0000/g, '')
  // code spans first: nothing inside them is a mark
  s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _t, code: string) => keep(`<code>${E(code.trim() || code)}</code>`))
  // links [text](url "title") and <https://...>; a link to anything else (javascript:, data:) keeps only its text
  s = s.replace(/\[([^\]]*)\]\(\s*<?((?:[^()\s>]|\([^()\s]*\))*)>?(?:\s+"[^"]*")?\s*\)/g, (_, label: string, url: string) =>
    keep(SAFE_URL.test(url) ? `<a href="${E(url)}">${marks(label)}</a>` : marks(label)))
  s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url: string) => keep(`<a href="${E(url)}">${E(url)}</a>`))
  s = marks(s)
  while (/\u0000\d+\u0000/.test(s)) s = s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)]!)
  return s
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}>\s?/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** A table row's cells: the text between the pipes (an escaped \| stays in its cell). */
function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
  return t.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'))
}

const isTableStart = (lines: string[], i: number) => (lines[i] ?? '').includes('|') && TABLE_SEP.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-')

/** Whether line `i` starts some block other than a paragraph (so a paragraph ends before it). */
const startsBlock = (lines: string[], i: number) => {
  const l = lines[i]!
  return FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || ITEM.test(l) || isTableStart(lines, i)
}

const indentOf = (l: string) => l.replace(/\t/g, '    ').match(/^ */)![0].length

/** Markdown blocks as HTML. */
export function markdownHtml(md: string): string {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]!
    if (!l.trim()) { i++; continue }
    const fence = FENCE.exec(l)
    if (fence) {
      const mark = fence[1]!
      const body: string[] = []
      i++
      while (i < lines.length && !new RegExp(`^ {0,3}${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`).test(lines[i]!)) body.push(lines[i++]!)
      i++
      const lang = fence[2] ? ` class="language-${E(fence[2])}"` : ''
      out.push(`<pre><code${lang}>${E(body.join('\n'))}</code></pre>`)
      continue
    }
    const h = HEADING.exec(l)
    if (h) { out.push(`<h${h[1]!.length}>${inlineHtml(h[2] ?? '')}</h${h[1]!.length}>`); i++; continue }
    if (RULE.test(l)) { out.push('<hr>'); i++; continue }
    if (QUOTE.test(l)) {
      const body: string[] = []
      while (i < lines.length && lines[i]!.trim() && (QUOTE.test(lines[i]!) || !startsBlock(lines, i))) body.push(lines[i++]!.replace(QUOTE, ''))
      out.push(`<blockquote>${markdownHtml(body.join('\n'))}</blockquote>`)
      continue
    }
    if (isTableStart(lines, i)) {
      const head = cells(l)
      const align = cells(lines[i + 1]!).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      const td = (tag: string, c: string, k: number) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inlineHtml(c)}</${tag}>`
      i += 2
      const rows: string[] = []
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        const r = cells(lines[i++]!)
        rows.push(`<tr>${head.map((_, k) => td('td', r[k] ?? '', k)).join('')}</tr>`)
      }
      out.push(`<table><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead>${rows.length ? `<tbody>${rows.join('')}</tbody>` : ''}</table>`)
      continue
    }
    const item = ITEM.exec(l)
    if (item) {
      const base = indentOf(l)
      const ordered = /\d/.test(item[2]!)
      const items: string[][] = []
      let loose = false
      while (i < lines.length) {
        const cur = lines[i]!
        const m = ITEM.exec(cur)
        if (m && indentOf(cur) === base && /\d/.test(m[2]!) === ordered) { items.push([m[3]!]); i++; continue }
        if (!cur.trim()) {
          // a blank line: the list goes on only when an indented line or another item of it follows
          const next = lines[i + 1]
          const nm = next !== undefined ? ITEM.exec(next) : null
          if (next !== undefined && next.trim() && (indentOf(next) > base || (nm && indentOf(next) === base && /\d/.test(nm[2]!) === ordered))) { items.at(-1)!.push(''); loose = true; i++; continue }
          break
        }
        if (indentOf(cur) > base) { items.at(-1)!.push(cur.replace(new RegExp(`^ {0,${base + (ordered ? 3 : 2)}}`), '')); i++; continue }
        if (!m && !startsBlock(lines, i) && items.at(-1)!.at(-1)!.trim()) { items.at(-1)!.push(cur.trim()); i++; continue }
        break
      }
      const start = ordered ? Number(/\d+/.exec(item[2]!)![0]) : 1
      const tag = ordered ? 'ol' : 'ul'
      const lis = items.map(body => {
        const html = markdownHtml(body.join('\n'))
        const tight = !loose ? html.replace(/^<p>([\s\S]*?)<\/p>/, '$1') : html
        return `<li>${tight}</li>`
      })
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${lis.join('')}</${tag}>`)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && (para.length === 0 || !startsBlock(lines, i))) para.push(lines[i++]!)
    out.push(`<p>${para.map((p, k) => inlineHtml(p.trim()) + (k < para.length - 1 && / {2,}$/.test(p) ? '<br>' : '')).join('\n')}</p>`)
  }
  return out.join('\n')
}

/** A report as one HTML page: `title` (e.g. "T-5 try 2: Fix the login") on top, then the report drawn from its Markdown. */
export function reportHtml(md: string, title: string, file?: string): string {
  const meta = file ? `<div class="meta">${E(file)}</div>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${E(title)}</title><style>${CSS}</style></head><body><main><p class="meta"><strong>${E(title)}</strong></p>${meta}<article>${markdownHtml(md)}</article></main></body></html>\n`
}
