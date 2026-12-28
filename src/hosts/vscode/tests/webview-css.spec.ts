// The webview's CSS (T-1808): styles.css keeps the shared parts and each page has its own CSS file, imported by its .tsx.
// esbuild puts a CSS file into dist/webview.css where it is first imported, so main.tsx lists every one, in the order
// the rules must tie-break in; a file left out of that list would land in some other place, or nowhere.
import { test, expect } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const webview = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'webview')
const cssImports = (source: string) => [...source.matchAll(/^import '\.\/([\w-]+\.css)'$/gm)].map(m => m[1])

test('main.tsx imports every webview CSS file once: the Guide and Settings, then styles.css, then the pages in their old order', async () => {
  const files = (await readdir(webview)).filter(f => f.endsWith('.css')).sort()
  const listed = cssImports(await readFile(join(webview, 'main.tsx'), 'utf8'))
  expect([...listed].sort()).toEqual(files)
  expect(listed).toEqual(['guide.css', 'settings.css', 'styles.css', 'now.css', 'chat.css', 'board.css', 'timeline.css', 'scouts.css', 'worktrees.css', 'sidebar.css', 'deps.css', 'session.css'])
})

test("each page's CSS file is imported by that page's .tsx", async () => {
  const owners: Record<string, string[]> = {
    'now.css': ['now.tsx'],
    'chat.css': ['chat.tsx'],
    'board.css': ['board-page.tsx'],
    'timeline.css': ['timeline.tsx'],
    'scouts.css': ['scouts-page.tsx', 'memory-page.tsx'],
    'worktrees.css': ['worktrees.tsx'],
    'sidebar.css': ['sidebar.tsx'],
    'deps.css': ['deps.tsx'],
    'session.css': ['session.tsx'],
    'settings.css': ['settings.tsx'],
    'guide.css': ['guide.tsx'],
  }
  for (const [css, pages] of Object.entries(owners))
    for (const page of pages) expect(`${page}: ${cssImports(await readFile(join(webview, page), 'utf8')).join(' ')}`).toContain(css)
})

test('styles.css keeps only the shared parts; each section sits in its page file', async () => {
  const read = (name: string) => readFile(join(webview, name), 'utf8')
  const shared = await read('styles.css')
  expect(shared).toContain(':root {')
  expect(shared).toContain('---------- banners, notifications and welcome screens ----------')
  expect(shared).toContain('---------- dropdowns and menus, in the editor\'s menu colours ----------')
  const sections: Record<string, string> = {
    'now.css': '---------- Chat: the chat in the main area',
    'chat.css': '---------- the composer, like Cursor\'s ----------',
    'board.css': '---------- Board ----------',
    'timeline.css': '---------- Stage stepper and vertical timeline ----------',
    'scouts.css': '---------- Scouts and Memory ----------',
    'worktrees.css': '---------- Worktrees ----------',
    'sidebar.css': '---------- the sidebar in the activity bar ----------',
    'deps.css': '---------- Board TaskRow dependency chips ----------',
    'session.css': '---------- Structured Session Viewer ----------',
  }
  for (const [file, heading] of Object.entries(sections)) {
    expect(await read(file)).toContain(heading)
    expect(shared).not.toContain(heading)
  }
})

test('the Now sections have light titles and sit in soft theme cards, 12px apart (T-2098; was T-1823)', async () => {
  const css = await readFile(join(webview, 'now.css'), 'utf8')
  // every top-level rule for the selector, joined (the media query's are indented, so they are left out)
  const rule = (selector: string) => {
    const bodies = css.split(`\n${selector} {`).slice(1).map(rest => rest.slice(0, rest.indexOf('}')))
    expect(`${selector}: ${bodies.length > 0}`).toBe(`${selector}: true`)
    return bodies.join('\n')
  }
  // T-1931: the pane has no "Now" title any more, so its CSS is gone too
  expect(css).not.toContain('.now-title')
  const views = rule('.now-views')
  expect(views).toContain('--row: 24px;')
  // no heavy header bar: the old section header colours and the Now-only collapsible rules are gone
  expect(css).not.toContain('--now-head')
  expect(css).not.toContain('.now-views vscode-collapsible')
  const list = rule('.now-views > .views')
  expect(list).toContain('flex-direction: column;')
  expect(list).toContain('gap: 12px;')
  const toggle = rule('.section-toggle')
  expect(toggle).toContain('font-weight: 600;')
  expect(toggle).toContain('color: var(--vscode-foreground);')
  expect(toggle).toContain('background: none;')
  expect(toggle).not.toContain('text-transform')
  // the focus ring is on the title only, never a full-width box round the header row
  expect(rule('.section-toggle:focus-visible')).toContain('outline: 1px solid var(--focus);')
  expect(css).not.toMatch(/\.section-head:focus/)
  const count = rule('.section-count')
  expect(count).toContain('color: var(--dim);')
  expect(count).not.toContain('border-radius')
  expect(rule('.now-section.is-needs .section-title')).toContain('color: var(--ask);')
  expect(rule('.now-section.is-open .section-chevron')).toContain('rotate(90deg)')
  const card = rule('.section-body')
  expect(card).toContain('border: 1px solid var(--vscode-widget-border')
  expect(card).toContain('border-radius: 8px;')
  expect(card).toContain('background: color-mix(in srgb, var(--side), var(--vscode-foreground) 4%);')
  expect(rule('.section-body[hidden]')).toContain('display: none;')
  // the Board, Dependencies and Guide pages share the class and now.css: unscoped rules keep main's look
  expect(rule('vscode-collapsible.view')).toContain('--vscode-sideBar-background: transparent;')
  expect(rule('vscode-collapsible.view + vscode-collapsible.view')).toContain('border-top: 1px solid')
  const narrow = css.slice(css.indexOf('/* the stacked layout'))
  expect(narrow).toContain('--row: 22px;')
  for (const part of [views, list, toggle, count, card, rule('.section-chevron'), rule('.section-head')]) expect(part).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
})

test('a Memory note is one line, its text cut with an ellipsis, and wraps whole once opened (T-1839)', async () => {
  const css = await readFile(join(webview, 'scouts.css'), 'utf8')
  const rule = (selector: string) => {
    const bodies = css.split(`\n${selector} {`).slice(1).map(rest => rest.slice(0, rest.indexOf('}')))
    expect(`${selector}: ${bodies.length > 0}`).toBe(`${selector}: true`)
    return bodies.join('\n')
  }
  expect(rule('.mem-row')).toContain('white-space: nowrap;')
  const cut = rule('.mem-cut')
  for (const part of ['overflow: hidden;', 'text-overflow: ellipsis;', 'white-space: nowrap;', 'min-width: 0;']) expect(cut).toContain(part)
  expect(rule('.mem-text')).toContain('white-space: normal;')
})

test("T-1979: Claude Code's colour names map to theme colours; Branch parts are grey/blue/green and task ids orange", async () => {
  const read = (name: string) => readFile(join(webview, name), 'utf8')
  // a top-level rule's body, by its whole selector (not a line of a longer selector list)
  const rule = (css: string, selector: string) => {
    const at = Math.max(css.indexOf(`}\n${selector} {`), css.indexOf(`*/\n${selector} {`), css.indexOf(`\n\n${selector} {`))
    expect(`${selector}: ${at >= 0}`).toBe(`${selector}: true`)
    const rest = css.slice(css.indexOf(`\n${selector} {`, at) + selector.length + 3)
    return rest.slice(0, rest.indexOf('}'))
  }
  const shared = await read('styles.css')
  const root = rule(shared, ':root')
  // a variable's value in :root
  const tone = (name: string) => new RegExp(`\\n\\s*${name}: ([^;]+);`).exec(root)?.[1] ?? ''
  expect(tone('--tone-claude')).toContain('var(--vscode-charts-orange')
  expect(tone('--tone-ide')).toMatch(/^var\(--vscode-charts-blue/)
  expect(tone('--tone-success')).toMatch(/^var\(--vscode-charts-green/)
  expect(tone('--tone-inactive')).toMatch(/^var\(--vscode-descriptionForeground/)
  // the old names point at the map, not at their own theme colours
  expect(tone('--task-id')).toBe('var(--tone-claude)')
  expect(tone('--dim')).toBe('var(--tone-inactive)')
  expect(tone('--good')).toBe('var(--tone-success)')
  expect(tone('--ask')).toBe('var(--tone-ide)')
  // every --tone-* is a theme colour (or another tone), a hex only as a var()'s fallback
  for (const m of root.matchAll(/--tone-[\w]+: ([^;]+);/g)) expect(m[1]!.replace(/, #[0-9a-f]{3,6}\)/gi, ')')).not.toMatch(/#[0-9a-f]{3,6}/i)

  const board = await read('board.css')
  const now = await read('now.css')
  expect(board).not.toContain('scmGraph')
  expect(now).not.toContain('scmGraph')
  // the task page's Branch, as core's task-branch.ts colours it
  const tb = rule(board, '.task-branch')
  expect(tb).toContain('--tb-line: var(--tone-inactive);')
  expect(tb).toContain('--tb-main: var(--tone-ide);')
  expect(tb).toContain('--tb-own: var(--tone-ide);')
  expect(tb).toContain('--tb-merge: var(--tone-success);')
  expect(rule(board, '.tb-main::before,\n.tb-line.is-line::before')).toContain('border-top: 2px solid var(--tb-line);')
  expect(rule(board, '.tb-line.is-corner::before')).toContain('border-left: 2px solid var(--tb-line);')
  expect(rule(board, '.tb-line.is-up:not(.has-dot):not(.is-merge)::after')).toContain('border-left: 2px solid var(--tb-line);')
  expect(rule(board, '.tb-main.has-dot::after,\n.tb-line.has-dot::after')).toContain('background: var(--tb-main);')
  expect(rule(board, '.tb-line.has-dot::after')).toContain('background: var(--tb-own);')
  expect(rule(board, '.tb-line.is-end.is-merge::before')).toContain('border-right: 2px solid var(--tb-merge);')
  expect(rule(board, '.tb-merged')).toContain('color: var(--tb-merge);')
  expect(rule(board, '.tb-arrow')).toContain('color: var(--tb-own);')
  // a dim branch is grey but for main, as core's bTone
  expect(rule(board, '.task-branch.is-dim')).toContain('--tb-own: var(--tone-inactive);')
  expect(rule(board, '.task-branch.is-dim')).toContain('--tb-merge: var(--tone-inactive);')
  // the Now pane's Branches, as core's live-branches.ts: lines grey, main's dots blue, a row's ○ grey
  const graph = rule(now, '.branch-graph')
  expect(graph).toContain('--branch: var(--tone-inactive);')
  expect(graph).toContain('--branch-commit: var(--tone-ide);')
  expect(graph).toContain('--branch-own: var(--tone-inactive);')
  expect(rule(now, '.branch-commit')).toContain('background: var(--branch-commit);')
  expect(rule(now, '.branch-dot')).toContain('border: 1.5px solid var(--branch-own);')
  // a Details word in core's colour name takes that tone
  expect(rule(board, '.dseg-inactive,\n.dseg-subtle')).toContain('color: var(--tone-inactive);')
  for (const name of ['claude', 'ide', 'success', 'warning', 'error', 'suggestion', 'permission', 'autoAccept']) expect(rule(board, `.dseg-${name}`)).toContain(`color: var(--tone-${name});`)
})

test('T-1991: the task page title is 14px, one step smaller than before', async () => {
  const board = await readFile(join(webview, 'board.css'), 'utf8')
  const at = board.indexOf('\n.task-page-title {')
  expect(at).toBeGreaterThanOrEqual(0)
  const body = board.slice(at, board.indexOf('}', at))
  expect(body).toContain('font-size: 14px;')
})

/** chat.css split in its top-level rules and the body of its `@container stream (min-width: 560px)` block (T-2002: a wide chat column) */
const chatCss = async () => {
  const all = (await readFile(join(webview, 'chat.css'), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '')
  const at = all.indexOf('\n@container stream (min-width: 560px) {')
  if (at < 0) return { top: all, wide: '' }
  const end = all.indexOf('\n}\n', at)
  return { top: all.slice(0, at) + all.slice(end + 2), wide: all.slice(all.indexOf('{', at) + 1, end) }
}
/** the body of the rules in `css` whose selector list (a whole line or lines before " {") includes `selector` */
const rulesOf = (css: string, selector: string) =>
  [...css.matchAll(/(?:^|\n)\s*([^{}\s][^{}]*?) \{([^}]*)\}/g)].filter(m => m[1]!.split(',').map(s => s.trim()).includes(selector)).map(m => m[2]!).join('\n')

test('T-2002: a news row keeps the chip whole: nothing draws over its id or filter button, the title starts 8px after it', async () => {
  const { top, wide } = await chatCss()
  const rule = (css: string, selector: string) => {
    const body = rulesOf(css, selector)
    expect(`${selector}: ${body}`).not.toBe(`${selector}: `)
    return body
  }
  // every chip row: a chip and its filter button never shrink and sit in the chip's own box
  for (const part of ['.task-chip', '.chip-only']) expect(`${part}: ${rule(top, part)}`).toContain('flex: none;')
  for (const part of ['.task-chips', '.task-chip', '.chip-only', '.news > .task-chips']) {
    const body = rulesOf(top, part) + rulesOf(wide, part)
    expect(`${part}: ${body}`).not.toMatch(/position:\s*(absolute|fixed)|margin[\w-]*:\s*-/)
  }
  // the row's gap plus the title's own margin: 6px + 2px
  expect(rule(top, '.news')).toContain('gap: 6px;')
  const title = rule(top, '.news-title')
  expect(title).toContain('min-width: 0;')
  expect(title).toContain('margin-left: 2px;')
  expect(title).not.toMatch(/margin-left:\s*-|position:/)
  for (const part of ['.news > .task-chips', '.news-word', '.news time']) expect(`${part}: ${rule(top, part)}`).toContain('flex: none;')
  // a wide chat column (its own width, not the window's: the Now pane can sit beside it): one line, the title
  // takes what is left and is cut with "…", the detail is cut before it
  expect(rule(top, '.stream')).toContain('container: stream / inline-size;')
  for (const m of top.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)) expect(m[1]).not.toMatch(/\.news\b/)
  expect(wide).not.toBe('')
  expect(rule(wide, '.news')).toContain('flex-wrap: nowrap;')
  const wideTitle = rule(wide, '.news-title')
  for (const d of ['flex: 1 1 auto;', 'white-space: nowrap;', 'overflow: hidden;', 'text-overflow: ellipsis;']) expect(wideTitle).toContain(d)
  expect(rule(wide, '.news-more')).toContain('flex: 0 1000 auto;')
  // the chips, word and time keep `flex: none` there too: the wide block never gives them a shrink
  for (const part of ['.news > .task-chips', '.task-chip', '.chip-only', '.news-word', '.news time']) expect(`${part}: ${rulesOf(wide, part)}`).not.toMatch(/flex(-shrink)?:/)
})

test('T-1997: a board news row wraps; a long title shrinks and wraps, never drawing over the task chips, event word or time', async () => {
  const css = (await chatCss()).top
  // the body of the rule whose selector list (a whole line or lines before " {") includes `selector`
  const rule = (selector: string) => {
    const bodies = [...css.matchAll(/(?:^|\n)([^{}\n][^{}]*?) \{([^}]*)\}/g)].filter(m => m[1]!.split(',').map(s => s.trim()).includes(selector)).map(m => m[2]!)
    expect(`${selector}: ${bodies.length}`).not.toBe(`${selector}: 0`)
    return bodies.join('\n')
  }
  const row = rule('.news')
  expect(row).toContain('flex-wrap: wrap;')
  expect(row).not.toContain('white-space: nowrap;')
  expect(row).not.toMatch(/(^|\n)\s*(height|max-height|line-height):/)
  // the parts beside the title keep their size: a chip squeezed to 0 wide spills its id over the title
  for (const part of ['.news > .task-chips', '.news-word', '.news time', '.news > .codicon']) expect(`${part}: ${rule(part)}`).toContain('flex: none;')
  // but many chips (never folded in news) wrap inside the row, not past a narrow panel's edge
  expect(rule('.news > .task-chips')).toContain('max-width: 100%;')
  const title = rule('.news-title')
  expect(title).toContain('min-width: 0;')
  expect(title).toContain('overflow-wrap: anywhere;')
  expect(title).not.toContain('white-space: nowrap;')
  expect(title).not.toContain('position:')
})

test('T-2114: a lead answer has a 3px lead-colour rule on its body; symcc notes and news rows are quieter, with no solid colour bar', async () => {
  const { top, wide } = await chatCss()
  const shared = await readFile(join(webview, 'styles.css'), 'utf8')
  expect(shared).toMatch(/--chat-lead:\s*var\(--vscode-charts-purple,/)
  const lead = rulesOf(top, '.msg.lead .msg-body')
  expect(lead).toContain('border-left: 3px solid var(--chat-lead);')
  expect(lead).not.toContain('--focus')
  for (const row of ['.note-line', '.news']) {
    const body = rulesOf(top, row) + rulesOf(wide, row)
    expect(`${row}: ${body}`).toContain('border-left: 1px dashed')
    expect(`${row}: ${body}`).not.toMatch(/border-left(-color)?:\s*(\d+px\s+)?solid|border-left-color:/)
    expect(`${row}: ${body}`).toContain('font-size: 11.5px;')
  }
  for (const before of ['.news + .msg.lead', '.msg.note + .msg.lead']) expect(`${before}: ${rulesOf(top, before)}`).toContain('margin-top: 18px;')
})
