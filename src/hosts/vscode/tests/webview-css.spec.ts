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
    'timeline.css': '---------- Chat task progress strip, stage stepper, and vertical timeline ----------',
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

test('the Now views are spaced apart and their headers take the theme’s section header colours (T-1823)', async () => {
  const css = await readFile(join(webview, 'now.css'), 'utf8')
  // every top-level rule for the selector, joined (the media query's are indented, so they are left out)
  const rule = (selector: string) => {
    const bodies = css.split(`\n${selector} {`).slice(1).map(rest => rest.slice(0, rest.indexOf('}')))
    expect(`${selector}: ${bodies.length > 0}`).toBe(`${selector}: true`)
    return bodies.join('\n')
  }
  expect(rule('.now-views vscode-collapsible.view::part(body)')).toContain('padding-top: 4px;')
  const between = rule('.now-views vscode-collapsible.view + vscode-collapsible.view')
  expect(between).toContain('margin-top: 6px;')
  expect(rule('vscode-collapsible.view + vscode-collapsible.view')).toContain('border-top: 1px solid')
  // T-1909: the pane’s "Now" title is drawn like a side bar’s view title
  const title = rule('.now-title')
  expect(title).toContain('text-transform: uppercase;')
  expect(title).toContain('font-size: 11px;')
  const views = rule('.now-views')
  expect(views).toContain('--row: 24px;')
  expect(views).toContain('var(--vscode-sideBarSectionHeader-background')
  expect(views).toContain('var(--vscode-sideBarSectionHeader-foreground')
  const view = rule('.now-views vscode-collapsible.view')
  expect(view).toContain('--vscode-sideBarSectionHeader-background: var(--now-head-bg);')
  expect(view).toContain('--vscode-sideBarTitle-foreground: var(--now-head-fg);')
  // the Board, Dependencies and Guide pages share the class and now.css: unscoped rules keep main's look
  const shared = `${rule('vscode-collapsible.view')}\n${rule('vscode-collapsible.view + vscode-collapsible.view')}`
  expect(shared).not.toContain('--now-head')
  expect(shared).not.toContain('margin-top')
  expect(css).not.toMatch(/(^|\n)\s*vscode-collapsible\.view::part\(body\)/)
  const narrow = css.slice(css.indexOf('/* the stacked layout'))
  expect(narrow).toContain('--row: 22px;')
  expect(narrow).toContain('margin-top: 2px;')
  for (const part of [views, view, between]) expect(part).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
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
