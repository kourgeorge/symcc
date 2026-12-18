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
    'now.css': '---------- Now: the chat in the main area',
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
