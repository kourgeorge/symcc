// Used by website/tests/build-site.sh (T-593): checks a built site folder.
//   bun website/tests/build-site-check.mjs <built folder> <workflow file> [<repo folder, for GitHub links>]
// Prints one "FAIL: ..." line per problem and exits 1 if there were any.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const [out, workflow, root] = process.argv.slice(2)
const fails = []
const bad = m => fails.push(m)

const html = []
const walk = d => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (n.endsWith('.html')) html.push(p)
  }
}
walk(out)

for (const name of ['index.html', 'get-started.html', 'how-it-works.html', 'docs.html', 'tasks.html', 'reference.html', 'research/index.html', 'blog/index.html', 'style.css']) {
  if (!existsSync(join(out, name))) bad(`missing ${name}`)
}

const ids = file => new Set([...readFileSync(file, 'utf8').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))
let checked = 0
for (const file of html) {
  const text = readFileSync(file, 'utf8')
  const page = relative(out, file)
  for (const m of text.matchAll(/\b(href|src)="([^"]*)"/g)) {
    const link = m[2].replace(/&amp;/g, '&')
    if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) continue
    checked++
    const [path, frag] = link.split('#')
    const target = path ? join(dirname(file), decodeURIComponent(path)) : file
    if (path && /\.md$/.test(path)) bad(`${page}: link not rewritten from .md: ${link}`)
    if (!existsSync(target) || statSync(target).isDirectory()) { bad(`${page}: link to a missing file: ${link}`); continue }
    if (frag && target.endsWith('.html') && !ids(target).has(decodeURIComponent(frag))) bad(`${page}: link to a missing anchor: ${link}`)
  }
}
if (checked < 50) bad(`only ${checked} internal links checked; expected many more`)

// (T-2125) every page has the tab icon links, pointing (from its depth) at icon files in the build
for (const name of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png']) if (!existsSync(join(out, name)) || !statSync(join(out, name)).size) bad(`missing ${name}`)
for (const file of html) {
  const text = readFileSync(file, 'utf8')
  const page = relative(out, file)
  const up = '../'.repeat(page.split('/').length - 1)
  for (const tag of [`<link rel="icon" href="${up}favicon.svg" type="image/svg+xml">`, `<link rel="icon" href="${up}favicon-32.png" type="image/png" sizes="32x32">`, `<link rel="apple-touch-icon" href="${up}apple-touch-icon.png">`]) {
    if (!text.split('</head>')[0].includes(tag)) bad(`${page}: no ${tag} in the head`)
  }
}

// (T-601) llms.txt: starts with "# symcc", lists every built page (but the two index pages) with a link to
// its .md copy that exists in the build; each .md copy links only to files in the build or in the repo on GitHub.
const SITE = 'https://kourgeorge.github.io/symcc/'
const GITHUB = /^https:\/\/github\.com\/kourgeorge\/symcc\/(blob|tree)\/main\/([^#?]+)/
const llmsFile = join(out, 'llms.txt')
const pages = html.map(f => relative(out, f)).filter(p => p !== 'index.html' && p !== 'research/index.html' && p !== 'blog/index.html' && p !== 'pipeline.html')
if (!existsSync(llmsFile)) bad('missing llms.txt')
else {
  const llms = readFileSync(llmsFile, 'utf8')
  if (!llms.startsWith('# symcc\n')) bad('llms.txt does not start with "# symcc"')
  if (!/^> \S/m.test(llms)) bad('llms.txt has no "> " summary')
  if (/swarm/i.test(llms.split('## Docs')[0])) bad('llms.txt calls symcc a swarm')
  // (T-1176) the summary names every host, as the home page's top line does
  if (!/^> .*Claude Code, OpenCode, Copilot CLI and VS Code/m.test(llms)) bad('llms.txt summary does not name Claude Code, OpenCode, Copilot CLI and VS Code')
  for (const s of ['## Docs', '## Research notes']) if (!llms.includes(`\n${s}\n`)) bad(`llms.txt has no ${s} section`)
  const listed = [...llms.matchAll(/^- \[[^\]]+\]\(([^)]+)\)(: .+)?$/gm)]
  for (const m of listed) {
    if (!m[1].startsWith(SITE) || !m[1].endsWith('.md')) { bad(`llms.txt: link is not a .md page on the site: ${m[1]}`); continue }
    if (!existsSync(join(out, m[1].slice(SITE.length)))) bad(`llms.txt: link to a missing file: ${m[1]}`)
    if (!m[2]) bad(`llms.txt: no summary for ${m[1]}`)
  }
  const links = new Set(listed.map(m => m[1].slice(SITE.length)))
  for (const p of pages) if (!links.has(p.replace(/\.html$/, '.md'))) bad(`llms.txt does not list ${p}`)
}
let mdChecked = 0
for (const p of pages) {
  const file = join(out, p.replace(/\.html$/, '.md'))
  if (!existsSync(file)) { bad(`missing .md copy of ${p}`); continue }
  // links outside code blocks and inline code
  const text = readFileSync(file, 'utf8').replace(/^(\s*)(`{3,}|~{3,})[\s\S]*?^\s*\2\s*$/gm, '').replace(/`+[^`\n]*`+/g, '')
  const found = [...text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)/g), ...text.matchAll(/\b(?:href|src)="([^"]*)"/g)].map(m => m[1])
  for (const link of found) {
    const gh = GITHUB.exec(link)
    if (gh) {
      mdChecked++
      if (!root) continue
      if (!existsSync(join(root, decodeURIComponent(gh[2])))) bad(`${p}.md: GitHub link to a file not in the repo: ${link}`)
      continue
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//') || link.startsWith('#')) continue
    mdChecked++
    const path = link.split('#')[0]
    const target = join(dirname(file), decodeURIComponent(path))
    if (!existsSync(target) || statSync(target).isDirectory()) bad(`${relative(out, file)}: link to a file not on the site: ${link}`)
    else if (target.endsWith('.html')) bad(`${relative(out, file)}: links to the HTML page, not its .md copy: ${link}`)
  }
}
if (mdChecked < 50) bad(`only ${mdChecked} links checked in the .md copies; expected many more`)

// (T-1088, T-1143) doc page layout: contents list, top bar, documentation list, previous / next boxes.
const read = p => readFileSync(join(out, p), 'utf8')
const tasks = read('tasks.html')
const h2ids = [...tasks.matchAll(/<h2 id="([^"]+)"/g)].map(m => m[1])
if (h2ids.length < 3) bad('tasks.html has fewer than 3 h2 headings')
const side = /<aside class="toc-side">[\s\S]*?<\/aside>/.exec(tasks)?.[0] ?? ''
const fold = /<details class="toc-fold">[\s\S]*?<\/details>/.exec(tasks)?.[0] ?? ''
if (!side) bad('tasks.html has no side contents list')
if (!fold || !fold.includes('On this page')) bad('tasks.html has no folded "On this page" list')
for (const id of h2ids) for (const [name, part] of [['side', side], ['fold', fold]]) {
  if (!part.includes(`href="#${id}"`)) bad(`tasks.html: ${name} contents has no link to #${id}`)
}
if (!/<li class="l3"><a href="#/.test(side)) bad('tasks.html: contents has no indented h3 entry')
if (tasks.indexOf('class="toc-fold"') > tasks.indexOf('<h1')) bad('tasks.html: folded contents is not above the text')
// a short page (fewer than 3 h2 headings) has none
for (const p of ['research/index.html', 'docs.html']) {
  const t = read(p)
  const n = (t.match(/<h2 /g) ?? []).length
  const has = t.includes('toc-side') || t.includes('toc-fold')
  if (n < 3 && has) bad(`${p}: has ${n} h2 headings but a contents list`)
  if (n >= 3 && !has) bad(`${p}: has ${n} h2 headings but no contents list`)
}
if (read('research/index.html').includes('toc-')) bad('research/index.html should have no contents list')

// the top bar: exactly Get started · How it works · Docs · Pipeline · Blog · GitHub, on every page (T-1903: no Overview, the logo
// goes home); a top-bar page marks itself, a doc page or research note marks Docs, the home page marks nothing
const TOP = [['get-started.html', 'Get started'], ['how-it-works.html', 'How it works'], ['docs.html', 'Docs'], ['pipeline.html', 'Pipeline'], ['blog/index.html', 'Blog'], ['https://github.com/kourgeorge/symcc', 'GitHub']]
// (T-1326) pipeline.html is a standalone page (no .md copy): checked here, left out below
const pipeline = existsSync(join(out, 'pipeline.html')) ? readFileSync(join(out, 'pipeline.html'), 'utf8') : ''
if (!pipeline.startsWith('<!doctype html>')) bad('pipeline.html is missing or does not start with <!doctype html>')
if (!/<title>[^<]+<\/title>/.test(pipeline)) bad('pipeline.html has no <title>')
if (!/<a [^>]*href="index\.html"/.test(pipeline)) bad('pipeline.html has no link back to the front page')
// (T-1636) it shares the site's stylesheet, header (Pipeline marked) and footer, and keeps no colour palette of its own
if (!pipeline.includes('<link rel="stylesheet" href="style.css">')) bad('pipeline.html does not use the shared style.css')
if (!/<header class="site"[\s\S]*?<a href="pipeline\.html" aria-current="page">/.test(pipeline) || !pipeline.includes('<footer class="site">')) bad('pipeline.html has no site header (Pipeline marked) or footer')
if (pipeline.includes('<!--site-')) bad('pipeline.html still has a header or footer marker')
if (/--(bg|fg|line|dim):\s*#/.test(pipeline)) bad('pipeline.html sets its own page colours instead of using style.css')
if (pipeline.includes('claude:viewport-fit-sides')) bad('pipeline.html still has the viewer-only meta')
const home = readFileSync(join(out, 'index.html'), 'utf8')
if (!/<img src="architecture\.svg"[^>]*><\/p>\s*<p class="team-picture-link"><a href="pipeline\.html">See it step by step: agents and pipelines<\/a><\/p>/.test(home)) bad('front page does not link pipeline.html right after the architecture picture')
// (T-1638) one shell: every page has the same logo, the same head links (fonts, stylesheet) and the same footer
{
  const shape = (t, p) => {
    const up = '../'.repeat(p.split('/').length - 1)
    const brand = /<a class="brand" href="([^"]*)">([^<]*)<\/a>/.exec(t)
    const foot = /<footer class="site">[\s\S]*?<\/footer>/.exec(t)?.[0] ?? ''
    return {
      brand: brand ? `${brand[1].slice(up.length)}|${brand[2]}` : 'none',
      fonts: /fonts\.googleapis\.com\/css2\?family=Barlow\+Condensed/.test(t) && t.includes(`<link rel="stylesheet" href="${up}style.css">`),
      headers: (t.match(/<header class="site"/g) ?? []).length,
      footer: foot.replaceAll(up, ''),
    }
  }
  const ref = JSON.stringify(shape(readFileSync(join(out, 'index.html'), 'utf8'), 'index.html'))
  for (const p of html.map(f => relative(out, f))) {
    const s = shape(readFileSync(join(out, p), 'utf8'), p)
    if (JSON.stringify(s) !== ref) bad(`${p}: header logo, fonts or footer differ from the home page's: ${JSON.stringify(s).slice(0, 160)}`)
    if (!s.fonts || s.headers !== 1) bad(`${p}: needs the font and style links and exactly one site header`)
  }
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (/#fff(fff)?\b[^;]*;\s*--fg|color-scheme:\s*light/.test(css) || /--bg:\s*#fff/.test(css)) bad('style.css still has light page colours (the blog is dark too)')
}
const pagesAll = html.map(f => relative(out, f)).filter(p => p !== 'pipeline.html')
// the documentation pages (the documentation list's order)
const DOCS = ['board.html', 'tasks.html', 'scouts.html', 'running-on-its-own.html', 'org-mem.html', 'clients.html', 'troubleshooting.html', 'reference.html', 'whats-new.html',
  'architecture.html', 'workspace-model.html', 'research/index.html', 'demo.html', 'releasing.html', 'editor-pictures.html', 'built-with-symcc.html']
const docPages = ['docs.html', ...DOCS]
for (const p of pagesAll) {
  const nav = /<header class="site"[\s\S]*?<nav>([\s\S]*?)<\/nav>/.exec(read(p))?.[1] ?? ''
  const links = [...nav.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]*)<\/a>/g)]
  const want = TOP.map(([h, t]) => `${h} ${t}`)
  // each link as a path from the top of the site
  const got = links.map(m => `${/^https?:/.test(m[1]) ? m[1] : relative(out, join(out, dirname(p), m[1]))} ${m[3]}`)
  if (got.join(' · ') !== want.join(' · ')) bad(`${p}: top bar is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
  const marked = links.filter(m => m[2]).map(m => m[3])
  const self = p === 'get-started.html' ? ['Get started'] : p === 'how-it-works.html' ? ['How it works'] : p.startsWith('blog/') ? ['Blog']
    : docPages.includes(p) || p.startsWith('research/') ? ['Docs'] : []
  if (marked.join() !== self.join()) bad(`${p}: top bar marks ${JSON.stringify(marked)}, expected ${JSON.stringify(self)}`)
}

// the documentation list: on the index, every doc page and every research note, in this order, the page itself marked;
// on no other page. Every doc page in the build is in it.
for (const p of pagesAll) {
  const t = read(p)
  const isDoc = docPages.includes(p) || p.startsWith('research/')
  const sideList = /<aside class="docs-side">[\s\S]*?<\/aside>/.exec(t)?.[0] ?? ''
  const foldList = /<details class="docs-fold">[\s\S]*?<\/details>/.exec(t)?.[0] ?? ''
  if (!isDoc) { if (sideList || foldList) bad(`${p}: has the documentation list but is not a doc page`); continue }
  for (const [name, part] of [['side', sideList], ['folded', foldList]]) {
    if (!part) { bad(`${p}: no ${name} documentation list`); continue }
    const hrefs = [...part.matchAll(/<a href="([^"]+)"/g)].map(m => m[1])
    const want = docPages.map(d => relative(dirname(p), d) || d)
    if (hrefs.join() !== want.join()) bad(`${p}: ${name} documentation list is ${hrefs.join(', ')}, expected ${want.join(', ')}`)
    for (const g of ['Using symcc', 'For contributors']) if (!part.includes(`<p class="docs-group">${g}</p>`)) bad(`${p}: ${name} documentation list has no "${g}" heading`)
    const here = p.startsWith('research/') ? 'research/index.html' : p
    const marked = [...part.matchAll(/<a href="([^"]+)" aria-current="page"/g)].map(m => m[1])
    if (marked.join() !== (relative(dirname(p), here) || here)) bad(`${p}: ${name} documentation list marks ${JSON.stringify(marked)}`)
  }
  if (t.indexOf('class="docs-fold"') > t.indexOf('<h1')) bad(`${p}: folded documentation list is not above the text`)
}
const builtDocs = pagesAll.filter(p => !p.includes('/') && !['index.html', 'get-started.html', 'how-it-works.html'].includes(p))
for (const p of builtDocs) if (!docPages.includes(p)) bad(`${p}: a doc page the documentation list does not name`)
// docs.html links to every page of the list
for (const d of DOCS) if (!read('docs.html').includes(`href="${d}"`)) bad(`docs.html does not link to ${d}`)
for (const p of ['get-started.html', 'how-it-works.html', 'index.html']) if (!read(p).includes('href="docs.html"')) bad(`${p} does not link to the documentation (docs.html)`)

// a heading (h2 to h4) is on one page only, so each section has one home and its anchor one page
const seen = new Map()
for (const p of ['get-started.html', 'how-it-works.html', ...docPages]) {
  for (const m of read(p).matchAll(/<h[234] id="([^"]+)">/g)) {
    if (['read-more', 'install'].includes(m[1])) continue
    if (seen.has(m[1]) && seen.get(m[1]) !== p) bad(`heading #${m[1]} is on ${seen.get(m[1])} and ${p}`)
    seen.set(m[1], p)
  }
}

// the previous / next boxes run through Get started, How it works and the documentation list
const order = [['get-started.html', 'Get started'], ['how-it-works.html', 'How it works'], ['docs.html', 'Documentation'], ['board.html', 'The board'], ['tasks.html', 'Tasks'],
  ['scouts.html', 'Scouts'], ['running-on-its-own.html', 'Running on its own'], ['org-mem.html', 'Organizational memory'], ['clients.html', 'Clients'], ['troubleshooting.html', 'Troubleshooting'], ['reference.html', 'Reference'], ['whats-new.html', "What's new"],
  ['architecture.html', 'Architecture'], ['workspace-model.html', 'Workspace design'], ['research/index.html', 'Research notes'], ['demo.html', 'The demo'], ['releasing.html', 'Releasing'], ['editor-pictures.html', 'Editor pictures'], ['built-with-symcc.html', 'Built with symcc']]
order.forEach(([p], k) => {
  const t = read(p)
  const pn = /<nav class="prev-next"[\s\S]*?<\/nav>/.exec(t)?.[0] ?? ''
  if (!pn) { bad(`${p}: no previous / next boxes`); return }
  const want = (n, cls, label) => {
    const m = new RegExp(`<a class="${cls}" href="([^"]+)"><span class="label">${label}</span><span class="title">([^<]*)</span></a>`).exec(pn)
    if (!n) { if (m) bad(`${p}: has a ${label} box but should not`); return }
    if (!m) { bad(`${p}: no ${label} box`); return }
    const wantHref = relative(dirname(p), n[0]) || n[0]
    if (m[1] !== wantHref || m[2] !== n[1]) bad(`${p}: ${label} box is ${m[1]} / ${m[2]}, expected ${wantHref} / ${n[1]}`)
  }
  want(order[k - 1], 'prev', 'Previous')
  want(order[k + 1], 'next', 'Next')
})
for (const p of pagesAll.filter(p => p.startsWith('research/') && p !== 'research/index.html')) {
  if (read(p).includes('prev-next')) bad(`${p}: research note has previous / next boxes`)
}
// (T-1144) the hand-written research index (docs/research/index.md) lists every note once, each with a summary
{
  const idx = read('research/index.html')
  for (const p of pagesAll.filter(p => p.startsWith('research/') && p !== 'research/index.html')) {
    const href = `href="${p.slice('research/'.length)}`
    const n = idx.split(href).slice(1).filter(rest => rest[0] === '"' || rest[0] === '#').length
    if (n !== 1) bad(`research/index.html links ${p} ${n} times, expected once`)
  }
  const lines = idx.split('<li>').slice(1).filter(li => /^<a href="[^"/]+\.html"/.test(li) && !li.startsWith('<a href="index.html"'))
  if (lines.length < 2) bad(`research/index.html: only ${lines.length} note lines found`)
  for (const li of lines) if (!/<\/a>: \S/.test(li.split('</li>')[0])) bad(`research/index.html: a note line has no summary: ${li.slice(0, 120)}`)
}

// The workflow file: valid YAML with the Pages permissions and steps.
const wf = Bun.YAML.parse(readFileSync(workflow, 'utf8'))
if (!wf || typeof wf !== 'object') bad('workflow is not a YAML map')
else {
  if (wf.permissions?.pages !== 'write') bad('workflow: permissions.pages is not write')
  if (wf.permissions?.['id-token'] !== 'write') bad('workflow: permissions.id-token is not write')
  if (wf.concurrency?.group !== 'pages') bad('workflow: concurrency group is not pages')
  if (!wf.on?.push || !('workflow_dispatch' in (wf.on ?? {}))) bad('workflow: needs push and workflow_dispatch')
  const steps = Object.values(wf.jobs ?? {}).flatMap(j => j.steps ?? [])
  const uses = steps.map(s => s.uses ?? '').join(' ')
  for (const a of ['actions/upload-pages-artifact', 'actions/deploy-pages', 'oven-sh/setup-bun']) if (!uses.includes(a)) bad(`workflow: no ${a} step`)
  if (!steps.some(s => /website\/build\.ts/.test(s.run ?? ''))) bad('workflow: no step runs website/build.ts')
}

// (T-1090) the home page keeps its h2 spacing and table rows as before T-1088
if (existsSync(join(out, 'style.css'))) {
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (!/main\.home h2\s*\{[^}]*margin-top:\s*1\.6em/.test(css)) bad('style.css: main.home h2 does not set margin-top 1.6em')
  if (!/main\.home tbody tr:nth-child\(even\) td\s*\{\s*background:\s*none/.test(css)) bad('style.css: main.home tables still get zebra rows')
}

// (T-1163) whats-new.html: one entry per "## " release of CHANGELOG.md, same order (newest first), no header paragraph,
// no outside scripts, and a style that keeps it inside 375 px
{
  const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n?/g, '\n').split('\n').filter(l => l.startsWith('## ')).map(l => l.slice(3).split(' ')[0])
  const t = readFileSync(join(out, 'whats-new.html'), 'utf8')
  const got = [...t.matchAll(/<li class="release" id="[^"]*"><h2><span class="rel-version">([^<]*)<\/span>/g)].map(m => m[1])
  if (!log.length) bad('CHANGELOG.md has no releases')
  if (got.join() !== log.join()) bad(`whats-new.html lists ${got.length} releases (${got.slice(0, 3)}...), CHANGELOG.md has ${log.length} (${log.slice(0, 3)}...)`)
  if (t.includes('When a set of user-facing changes')) bad('whats-new.html shows the changelog header paragraph')
  const wl = existsSync(llmsFile) ? readFileSync(llmsFile, 'utf8').split('\n').find(l => l.includes('/whats-new.md')) : ''
  if (!wl || !wl.startsWith("- [What's new](") || wl.includes('When a set of user-facing changes')) bad(`llms.txt line for whats-new.md is wrong: ${wl}`)
  if (!t.includes(`<p>${log.length} releases from `)) bad('whats-new.html has no release count and date range')
  if (!/<h3>Added<\/h3>/.test(t)) bad('whats-new.html has no Added lists')
  if (/<script(?! src="search\.js" defer><\/script>)/.test(t)) bad('whats-new.html has a script')
  if (!t.includes('<aside class="docs-side">') || !t.includes('<li><a href="whats-new.html"')) bad('whats-new.html is not in the documentation list')
  if (!read('built-with-symcc.html').includes('href="whats-new.html"')) bad('built-with-symcc.html does not link What\'s new')
  // (T-1190) the Built with symcc charts
  {
    const b = read('built-with-symcc.html')
    if (/<script(?! src="search\.js" defer><\/script>)/.test(b)) bad('built-with-symcc.html has a script')
    if (/How tasks ended/.test(b)) bad('built-with-symcc.html still has How tasks ended')
    if (!/<div class="chart cols"[^>]*aria-label="Tasks done per day"/.test(b)) bad('built-with-symcc.html: no vertical day chart')
    if (!/<div class="chart cols turn"[^>]*aria-label="Tasks each scout found"/.test(b)) bad('built-with-symcc.html: no scouts column chart')
    for (const n of ['Where tasks came from', 'Tasks per role']) if (!b.includes(`<div class="chart stack" role="group" aria-label="${n}"`)) bad(`built-with-symcc.html: no stacked bar for ${n}`)
    if ((b.match(/<p class="legend">/g) || []).length !== 2) bad('built-with-symcc.html: want a legend line under each stacked bar')
    if (!/<p class="legend"><span[^>]*>you \d+%<\/span> · /.test(b)) bad('built-with-symcc.html: origin legend line wrong')
    if ((b.match(/<li><span class="tn">/g) || []).length < 3) bad('built-with-symcc.html: no token rows')
    if (!/<p class="headline">A typical task takes .* spends \d+% of that waiting and \d+% being worked on/.test(b) || !b.includes('<div class="chart life"')) bad('built-with-symcc.html: no task-life bar with its headline')
  }
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (!/\.timeline \.release \{[^}]*overflow-wrap: anywhere/.test(css) || !/\.timeline \.release \{[^}]*min-width: 0/.test(css)) bad('style.css: timeline entries can push the page wider than 375 px')
  if (!css.includes('.timeline') || !/\.timeline \.release pre \{ max-width: 100%/.test(css)) bad('style.css: timeline code blocks are not held to the page width')
}

// (T-1273) the blog list: an intro, and per post one card link with date, title and summary
{
  const blog = readFileSync(join(out, 'blog/index.html'), 'utf8')
  if (!blog.includes('class="blog-list"') || !blog.includes('class="blog-intro"')) bad('blog list has no .blog-list wrapper or intro line')
  if (!blog.includes('href="rss.xml"')) bad('blog list does not link rss.xml')
  const items = [...blog.matchAll(/<li><a class="post" href="([^"]+\.html)">(.*?)<\/a><\/li>/g)]
  if (items.length < 1) bad('blog list has no post cards')
  items.forEach((m, i) => {
    if (!/<time datetime="\d{4}-\d{2}-\d{2}">[^<]+<\/time> · \d+ min read/.test(m[2])) bad(`blog card ${m[1]} has no date and reading time`)
    if (!/<span class="post-title">[^<]+<\/span>/.test(m[2])) bad(`blog card ${m[1]} has no title`)
    if (!/<span class="post-summary">[^<]+<\/span>/.test(m[2])) bad(`blog card ${m[1]} has no summary`)
    if (m[2].includes('post-new') !== (i === 0)) bad(`blog card ${m[1]}: only the first card is Latest`)
  })
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (!/\.blog-list \.post:hover/.test(css)) bad('style.css: no hover style for the blog cards')
  // (T-1604) a card has a cover image exactly when its post embeds an .svg; such a post's picture is a captioned figure
  const srcs = readdirSync(join(root, 'website/blog')).filter(n => n.endsWith('.md'))
  let withCover = 0
  for (const m of items) {
    const slug = m[1].replace(/\.html$/, '')
    const file = srcs.find(n => n.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '') === slug)
    const svg = /!\[[^\]]*\]\(([^)\s:]+\.svg)/.exec(file ? readFileSync(join(root, 'website/blog', file), 'utf8') : '')?.[1]
    const cover = /<img class="post-cover" src="([^"/]+)" alt="" loading="lazy">/.exec(m[2])?.[1]
    if (svg ? cover !== svg : cover !== undefined) bad(`blog card ${slug}: cover is ${cover}, the post embeds ${svg}`)
    if (svg) withCover++
    if (svg && !/<figure><img [^>]*alt="[^"]+"><figcaption>[^<]+<\/figcaption><\/figure>/.test(readFileSync(join(out, `blog/${slug}.html`), 'utf8'))) bad(`blog/${slug}.html: the picture has no figure caption`)
  }
  // every post may have a picture; a post without one still must have no cover (checked per card above)
  if (!withCover) bad('blog list: no card has a cover image')
  if (!/\.blog-list \.post-cover/.test(css) || !/main\.post figcaption/.test(css)) bad('style.css: no cover or figcaption style')
}

// (T-1407) a post reads like an article: its own marker, a meta line, a dek, and prev/next cards; docs pages stay as they were
{
  const blog = readFileSync(join(out, 'blog/index.html'), 'utf8')
  const slugs = [...blog.matchAll(/<li><a class="post" href="([^"]+)\.html">/g)].map(m => m[1])
  if (slugs.length < 2) bad('blog list has fewer than 2 posts to check')
  slugs.forEach((s, i) => {
    const t = readFileSync(join(out, `blog/${s}.html`), 'utf8')
    if (!/<main class="doc post">/.test(t)) bad(`blog/${s}.html has no post marker on <main>`)
    if (!/<p class="post-date"><time datetime="\d{4}-\d{2}-\d{2}">[^<]+<\/time> · \d+ min read<\/p>/.test(t)) bad(`blog/${s}.html has no meta line with the date and "min read"`)
    if (/post-date[^\n]*<\/p>\n<p><em>/.test(t)) bad(`blog/${s}.html: the italic summary line is not marked as the dek`)
    const pn = /<nav class="prev-next post-nav"[\s\S]*?<\/nav>/.exec(t)?.[0] ?? ''
    if (!pn) bad(`blog/${s}.html has no previous / next cards`)
    // the list is newest first: the card to the right of a post in the list is its older neighbour (Previous)
    if (pn.includes('class="prev"') !== (i < slugs.length - 1)) bad(`blog/${s}.html: Previous card wrong`)
    if (pn.includes('class="next"') !== (i > 0)) bad(`blog/${s}.html: Next card wrong`)
    if (i < slugs.length - 1 && !pn.includes(`href="${slugs[i + 1]}.html"`)) bad(`blog/${s}.html: Previous card does not link ${slugs[i + 1]}`)
    if (i > 0 && !pn.includes(`href="${slugs[i - 1]}.html"`)) bad(`blog/${s}.html: Next card does not link ${slugs[i - 1]}`)
    if (!/<a href="index\.html">All posts<\/a>/.test(t)) bad(`blog/${s}.html has no "All posts" link`)
  })
  for (const p of ['tasks.html', 'architecture.html', 'whats-new.html', 'blog/index.html']) {
    const t = readFileSync(join(out, p), 'utf8')
    if (/<main class="[^"]*\bpost\b/.test(t) || t.includes('post-wrap') || t.includes('class="post-date"')) bad(`${p} carries the post marker`)
  }
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (!/main\.post \{[^}]*max-width: 4\dre?m/.test(css)) bad('style.css: no narrow reading column for posts')
  if (!/main\.post h2 \{[^}]*border-bottom: 0/.test(css)) bad('style.css: post h2 still has the docs rule')
  if (!/main\.post \.dek/.test(css)) bad('style.css: no dek style for posts')
}

// The site search (T-2007): search-index.json covers every guide page, blog post and research note,
// every page's header has the box and loads search.js, and search.js's matcher ranks well.
{
  const idxFile = join(out, 'search-index.json')
  let pages = null
  if (!existsSync(idxFile)) bad('missing search-index.json')
  else {
    try { pages = JSON.parse(readFileSync(idxFile, 'utf8')).pages } catch (e) { bad(`search-index.json does not parse: ${e}`) }
    if (!Array.isArray(pages)) { bad('search-index.json has no pages list'); pages = null }
  }
  const all = html.map(f => relative(out, f))
  const want = new Map()
  for (const p of all) {
    if (!p.includes('/')) { if (!['index.html', 'docs.html', 'pipeline.html'].includes(p)) want.set(p, 'Guide') }
    else if (p.startsWith('blog/') && p !== 'blog/index.html') want.set(p, 'Blog')
    else if (p.startsWith('research/') && p !== 'research/index.html') want.set(p, 'Research')
  }
  if (pages) {
    const got = new Map(pages.map(e => [e.url, e]))
    for (const [p, kind] of want) {
      const e = got.get(p)
      if (!e) { bad(`search-index.json: no entry for ${p}`); continue }
      if (e.kind !== kind) bad(`search-index.json: ${p} is kind ${e.kind}, want ${kind}`)
      if (!e.title || !Array.isArray(e.sections) || !e.sections.length) { bad(`search-index.json: ${p} has no title or sections`); continue }
      const have = ids(join(out, p))
      for (const s of e.sections) {
        if (typeof s.heading !== 'string' || typeof s.text !== 'string') bad(`search-index.json: ${p} has a section without heading or text`)
        if (s.id ? !have.has(s.id) : !!s.heading) bad(`search-index.json: ${p}#${s.id} is not an anchor on the page`)
        if (s.text.length > 1100) bad(`search-index.json: ${p}#${s.id} text is not cut (${s.text.length} chars)`)
      }
    }
    for (const e of pages) if (!want.has(e.url)) bad(`search-index.json: unexpected entry ${e.url}`)
    const om = got.get('org-mem.html')?.sections.find(s => s.id === 'how-it-is-saved')
    if (!om || om.heading !== 'How it is saved' || !om.text.includes('.symcc/')) bad('search-index.json: org-mem.html has no "How it is saved" section at #how-it-is-saved')
    if (!got.get('org-mem.html')?.sections.some(s => s.text.includes('──suggests──▶ lead'))) bad('search-index.json: code blocks are not in the text (org-mem.html diagram)')

    const scope = {}
    try { new Function('globalThis', readFileSync(join(out, 'search.js'), 'utf8'))(scope) } catch (e) { bad(`search.js does not run without a page: ${e}`) }
    const s = scope.symccSearch
    if (!s || typeof s.match !== 'function') bad('search.js: no symccSearch.match')
    else {
      const top = q => s.match(pages, q)[0]
      if (top('org-mem details')?.page.url !== 'org-mem.html') bad(`search: "org-mem details" finds ${top('org-mem details')?.page.url} first, not org-mem.html`)
      if (top('DETAILS org-mem')?.page.url !== 'org-mem.html') bad('search: words are not matched in any order and case')
      if (s.match(pages, 'zzqqxx nothing').length) bad('search: a nonsense query finds something')
      if (s.match(pages, 'o').length) bad('search: one character already searches')
      const hits = s.match(pages, 'scouts')
      if (hits[0]?.page.url !== 'scouts.html') bad(`search: "scouts" finds ${hits[0]?.page.url} first, not scouts.html (title hit, guide first)`)
      for (let i = 1; i < hits.length; i++) if (hits[i].score > hits[i - 1].score) bad('search: hits are not sorted by score')
      const fake = [
        { url: 'r.html', title: 'R', kind: 'Research', sections: [{ id: 'a', heading: 'Alpha', text: 'x' }] },
        { url: 'b.html', title: 'B', kind: 'Blog', sections: [{ id: 'a', heading: 'Alpha', text: 'x' }] },
        { url: 'g.html', title: 'G', kind: 'Guide', sections: [{ id: 'a', heading: 'Beta', text: 'alpha' }, { id: 'b', heading: 'Alpha', text: 'x' }] },
      ]
      const order = s.match(fake, 'alpha').map(h => `${h.page.url}#${h.section.id}`).join(' ')
      if (order !== 'g.html#b b.html#a r.html#a g.html#a') bad(`search: heading over text, guide over blog over research: got ${order}`)
    }
  }
  for (const p of all) {
    const t = readFileSync(join(out, p), 'utf8')
    const head = t.match(/<header class="site"[\s\S]*?<\/header>/)?.[0] ?? ''
    if (!/class="site-search"/.test(head) || !/<input type="search" class="search-input"/.test(head) || !/class="search-open"/.test(head)) bad(`${p}: header has no search box`)
    const up = '../'.repeat(p.split('/').length - 1)
    if (!t.includes(`<script src="${up}search.js" defer></script>`)) bad(`${p}: does not load ${up}search.js`)
  }
  const css = readFileSync(join(out, 'style.css'), 'utf8')
  if (!/@media \(max-width: 600px\) \{\s*\.site-search \{[^}]*\}\s*\.site-search \.search-open \{ display: inline-block/.test(css)) bad('style.css: no phone magnifier button for the search')
}

for (const f of fails) console.log(`FAIL: ${f}`)
process.exit(fails.length ? 1 : 0)
