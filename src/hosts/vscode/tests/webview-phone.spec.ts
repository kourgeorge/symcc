// The web board on a phone (T-1828): every page's CSS keeps phone rules under one query, narrow and touch, so VS Code's
// mouse-driven panel and its narrow sidebar look as before at any width; a touch screen with no hover also gets what a
// hover shows. If Chrome and the built preview (node build.mjs in src/hosts/vscode/extension) are here, each page is
// also drawn at 375px in headless Chrome: nothing may stick out past the screen, except inside a box that scrolls itself.
import { test, expect } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const extension = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension')
const webview = join(extension, 'webview')
const PHONE = '@media (max-width: 480px) and (pointer: coarse) {'
const NO_HOVER = '@media (hover: none) {'

/** the text inside every `@media … {` block that opens with `head` in a CSS file */
const blocks = (css: string, head: string) => {
  const out: string[] = []
  for (let at = css.indexOf(head); at >= 0; at = css.indexOf(head, at + 1)) {
    let depth = 0
    let end = at
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++
      else if (css[end] === '}' && --depth === 0) break
    }
    out.push(css.slice(at + head.length, end))
  }
  return out.join('\n')
}
const read = (file: string) => readFileSync(join(webview, file), 'utf8')

test("each page's CSS has phone rules: no page wider than the screen, finger-sized taps, long rows wrap", () => {
  const wants: Record<string, string[]> = {
    'styles.css': [':root', '--row: 40px', '.icon-btn', 'vscode-tabs.pages', '.tab-addons', 'vscode-button'],
    'now.css': ['.row {', 'white-space: normal', '.row-sub', '.now-views'],
    'chat.css': ['.composer-input', 'font-size: 16px', '.send', '.chip', '.md-table'],
    'board.css': ['.fold-box > summary', '.task-body pre'],
    'timeline.css': ['.task-chip'],
    'scouts.css': ['.scout-name', '.filter-chip'],
    'worktrees.css': ['.tree-head', '.tree-file'],
    'settings.css': ['.set-ctl > :is(p, div, dl, ul)', 'min-width: 0', '.set-layers li', '.set-choices li'],
    'deps.css': ['.dep-toggle', '.dep-viewport', '.dep-chip'],
  }
  for (const [file, rules] of Object.entries(wants)) {
    const phone = blocks(read(file), PHONE)
    for (const rule of rules) expect(`${file}: ${phone.includes(rule) ? rule : 'no phone rule for ' + rule}`).toBe(`${file}: ${rule}`)
  }
})

test('what shows only on a hover always shows on a screen with no hover', () => {
  const wants: Record<string, string> = { 'chat.css': '.msg-actions', 'settings.css': '.set-entry-actions', 'worktrees.css': '.tree-actions' }
  for (const [file, rule] of Object.entries(wants)) expect(`${file}: ${blocks(read(file), NO_HOVER).includes(rule)}`).toBe(`${file}: true`)
})

test('the phone rules never stand on width alone, so the VS Code sidebar and a split panel keep their look', () => {
  for (const file of ['styles.css', 'now.css', 'chat.css', 'board.css', 'timeline.css', 'scouts.css', 'worktrees.css', 'settings.css', 'deps.css'])
    expect(`${file}: ${/@media \(max-width: 480px\) \{/.test(read(file))}`).toBe(`${file}: false`)
})

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const preview = join(extension, 'preview', 'index.html')
const canDraw = existsSync(CHROME) && existsSync(join(extension, 'dist', 'preview.js'))
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

// what sticks out past the screen, leaving out what sits in a box that scrolls (or cuts) on its own
const MEASURE = `(() => {
  const W = innerWidth
  const ownBox = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false }
  const out = [...document.querySelectorAll('body *')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > W + 1 && !ownBox(el) })
  return JSON.stringify({ W, scrollW: document.documentElement.scrollWidth, row: getComputedStyle(document.documentElement).getPropertyValue('--row').trim(), out: out.slice(0, 5).map(el => el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) })
})()`

test.skipIf(!canDraw)('at 375px on a touch screen no page is wider than the screen; with a mouse the phone rules stay off', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'symcc-phone-'))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' })
  try {
    let port = ''
    for (let i = 0; i < 200 && !port; i++) {
      await pause(100)
      const file = join(profile, 'DevToolsActivePort')
      if (existsSync(file)) port = readFileSync(file, 'utf8').split('\n')[0] ?? ''
    }
    expect(port ? 'chrome started' : 'chrome gave no port').toBe('chrome started')
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
    const ws = new WebSocket(targets.find(t => t.type === 'page')?.webSocketDebuggerUrl ?? '')
    await new Promise(done => (ws.onopen = done))
    let id = 0
    const waiting = new Map<number, (m: { result?: { result?: { value?: string } } }) => void>()
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data))
      waiting.get(m.id)?.(m)
      waiting.delete(m.id)
    }
    const cdp = (method: string, params: object = {}) =>
      new Promise<{ result?: { result?: { value?: string } } }>(done => {
        waiting.set(++id, done)
        ws.send(JSON.stringify({ id, method, params }))
      })
    const draw = async (query: string) => {
      await cdp('Page.navigate', { url: `file://${preview}?${query}` })
      await pause(2000)
      return JSON.parse((await cdp('Runtime.evaluate', { expression: MEASURE, returnByValue: true })).result?.result?.value ?? '{}') as { W: number; scrollW: number; row: string; out: string[] }
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: false })
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    const pages = ['page=now', 'page=board', 'page=board&click=.task%20.row', 'page=trees', 'page=scouts', 'page=memory', 'page=settings', 'page=settings&at=roles', 'page=guide']
    for (const page of pages) {
      const seen = await draw(page)
      expect(`${page}: ${seen.scrollW}px wide, past the screen: ${seen.out.join(' ')}`).toBe(`${page}: ${seen.W}px wide, past the screen: `)
      expect(`${page}: rows ${seen.row}`).toBe(`${page}: rows 40px`)
    }
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false })
    expect(`mouse: rows ${(await draw('page=board')).row}`).toBe('mouse: rows 22px')
    ws.close()
  } finally {
    chrome.kill()
    await pause(300)
    rmSync(profile, { recursive: true, force: true })
  }
}, 120000)
