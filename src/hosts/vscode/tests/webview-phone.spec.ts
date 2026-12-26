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
    'chat.css': ['.composer-input', 'font-size: 14px', '.send', '.chip', '.md-table'],
    'board.css': ['.fold-box > summary', '.task-body pre'],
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

/** a CSS file without its phone blocks: what VS Code's panel and sidebar get */
const offPhone = (css: string) => {
  let out = css
  for (let at = out.indexOf('@media (max-width: 480px) and (pointer: coarse)'); at >= 0; at = out.indexOf('@media (max-width: 480px) and (pointer: coarse)')) {
    let depth = 0
    let end = at
    for (; end < out.length; end++) {
      if (out[end] === '{') depth++
      else if (out[end] === '}' && --depth === 0) break
    }
    out = out.slice(0, at) + out.slice(end + 1)
  }
  return out
}

test('T-2018: on a phone the chat fills the page: the inline Now pane is hidden, the bar and the drawer are styled', () => {
  const phone = blocks(read('now.css'), PHONE)
  const rule = (sel: string) => new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(phone)?.[1] ?? ''
  expect(rule('.now')).toContain('grid-template-rows: minmax(0, 1fr)')
  const drawer = rule('.now > .now-views')
  for (const want of ['position: absolute', 'display: none', 'overflow: hidden', 'max-height: none', 'width: min(88%, 400px)']) expect(`drawer: ${drawer.includes(want) ? want : 'no ' + want}`).toBe(`drawer: ${want}`)
  expect(rule('.now > .now-views.is-open')).toContain('display: flex')
  expect(rule('.now-scrim')).toContain('inset: 0')
  expect(rule('.now-bar')).toContain('min-height: 40px')
  expect(rule('.now-bar.has-needs')).toContain('var(--warn)')
  expect(rule('.now-bar-needs')).toContain('color: var(--warn)')
  expect(rule('.now-bar-badge')).toContain('background: var(--warn)')
  expect(rule('.now-drawer-head')).toContain('position: sticky')
})

test('T-2018: outside the phone query the Now pane keeps its layout: beside the chat, or above it in 28vh under 720px', () => {
  const css = offPhone(read('now.css'))
  for (const sel of ['.now-bar', '.now-scrim', '.now-drawer-head', '.is-open', 'now-drawer-in']) expect(`${sel}: ${css.includes(sel)}`).toBe(`${sel}: false`)
  expect(css).toContain('grid-template-columns: minmax(320px, 1fr) 8px minmax(280px, min(var(--now-views-width, clamp(280px, 31%, 380px)), calc(100% - 328px)));')
  expect(css).toMatch(/\.now-views \{\s*order: -1;\s*max-height: 28vh;/)
  expect(offPhone(read('chat.css'))).not.toContain('.now-bar')
})

test('T-2035: the Now pane is a column: its views scroll above, and the legend is a slim line pinned to its bottom edge', () => {
  const css = offPhone(read('now.css'))
  const rule = (sel: string) => [...css.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'g'))].map(m => m[1]).join('\n')
  const pane = rule('.now-views')
  for (const want of ['display: flex', 'flex-direction: column', 'overflow: hidden']) expect(`pane: ${pane.includes(want) ? want : 'no ' + want}`).toBe(`pane: ${want}`)
  expect(pane).not.toContain('overflow-y: auto')
  const views = rule('.now-views > .views')
  for (const want of ['flex: 1', 'min-height: 0', 'overflow-y: auto']) expect(`views: ${views.includes(want) ? want : 'no ' + want}`).toBe(`views: ${want}`)
  expect(rule('.now-views > .now-legend')).toContain('flex: none')
  // the drawer on a phone is the same column, so its legend sits on the drawer's bottom edge
  const phone = blocks(read('now.css'), PHONE)
  expect(/\.now > \.now-views\.is-open \{[^}]*display: flex/.test(phone)).toBe(true)
  expect(/\.now > \.now-views \{[^}]*overflow: hidden/.test(phone)).toBe(true)
  // the line itself stays slim and dim, with no border
  const legend = /\n\.now-legend \{([^}]*)\}/.exec(read('styles.css'))?.[1] ?? ''
  expect(legend).toContain('font-size: 11px')
  expect(legend).not.toContain('border')
  // in the markup the legend is the pane's own child, after WorkViews, not inside the views that scroll
  const now = read('now.tsx')
  const aside = now.slice(now.indexOf('<aside className={`now-views'), now.indexOf('</aside>'))
  expect(aside.indexOf('<p className="dim now-legend">') > aside.indexOf('<WorkViews ')).toBe(true)
  const markup = now.slice(now.indexOf('<div className="views">'), now.indexOf('export function', now.indexOf('<div className="views">')))
  expect(markup).not.toContain('now-legend')
})

test('T-2019: on a phone the message box is compact, its text 14px, with no Lead session chip; VS Code keeps its box', () => {
  const phone = blocks(read('chat.css'), PHONE)
  const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  const px = (css: string, sel: string, prop: string) => Number(new RegExp(`(?:^|;|\\s)${prop}: (\\d+)px`).exec(rule(css, sel))?.[1] ?? NaN)
  expect(`input text ${px(phone, '.composer-input', 'font-size') < 16}`).toBe('input text true')
  expect(rule(phone, ".composer-bar .chip[data-action='lead-session']")).toContain('display: none')
  const sizes = [px(phone, '.composer-input', 'min-height'), px(phone, '.composer-bar', 'min-height'), px(phone, '.chip', 'height'), px(phone, '.send', 'height'), px(phone, '.send', 'width'), px(phone, '.composer-btn', 'height'), px(phone, '.composer-bar .icon-btn', 'height')]
  expect(sizes).toEqual([32, 32, 32, 32, 32, 32, 32])
  expect(px(phone, '.composer', 'padding') < 4).toBe(true)
  const page = readFileSync(join(extension, '..', '..', 'web', 'page.html'), 'utf8')
  expect(/<meta name="viewport" content="[^"]*maximum-scale=1[^"]*">/.test(page)).toBe(true)
  const base = offPhone(read('chat.css'))
  expect(base).not.toContain('lead-session')
  expect(rule(base, '.composer')).toContain('padding: 4px 20px 10px')
  expect(rule(base, '.composer-input')).toContain('min-height: 22px')
  expect(rule(base, '.composer-input')).toContain('font: inherit')
  expect(rule(base, '.composer-bar')).toContain('min-height: 24px')
  expect(rule(base, '.chip')).toContain('height: 22px')
  expect(rule(base, '.send')).toContain('height: 24px')
  expect(rule(base, '.composer-btn')).toContain('height: 24px')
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
    const pages = ['page=now', 'page=now&click=.now-bar', 'page=board', 'page=board&click=.task%20.row', 'page=trees', 'page=scouts', 'page=memory', 'page=settings', 'page=settings&at=roles', 'page=guide']
    for (const page of pages) {
      const seen = await draw(page)
      expect(`${page}: ${seen.scrollW}px wide, past the screen: ${seen.out.join(' ')}`).toBe(`${page}: ${seen.W}px wide, past the screen: `)
      expect(`${page}: rows ${seen.row}`).toBe(`${page}: rows 40px`)
    }
    // T-2018: the chat fills a phone's page; Now is a bar above it, and opens as a drawer from the bar
    const nowPane = `JSON.stringify({ pane: getComputedStyle(document.querySelector('.now-views')).display, bar: !!document.querySelector('.now-bar'), chat: Math.round(document.querySelector('.now-chat').getBoundingClientRect().width) })`
    const look = async (query: string) => {
      await draw(query)
      return JSON.parse((await cdp('Runtime.evaluate', { expression: nowPane, returnByValue: true })).result?.result?.value ?? '{}') as { pane: string; bar: boolean; chat: number }
    }
    expect(await look('page=now')).toEqual({ pane: 'none', bar: true, chat: 375 })
    expect(await look('page=now&click=.now-bar')).toEqual({ pane: 'flex', bar: true, chat: 375 })
    // T-2035: the legend is the drawer's last line, on its bottom edge, and the views above it scroll on their own
    const legendAt = `(() => { const p = document.querySelector('.now-views').getBoundingClientRect(), l = document.querySelector('.now-views > .now-legend').getBoundingClientRect(), v = document.querySelector('.now-views > .views').getBoundingClientRect(); return JSON.stringify({ bottom: Math.round(p.bottom - l.bottom), under: v.bottom <= l.top + 0.5, scroll: getComputedStyle(document.querySelector('.now-views > .views')).overflowY }) })()`
    const legend = async () => JSON.parse((await cdp('Runtime.evaluate', { expression: legendAt, returnByValue: true })).result?.result?.value ?? '{}')
    expect(await legend()).toEqual({ bottom: 0, under: true, scroll: 'auto' })
    // T-2019: the message box on a phone: 14px text, no Lead session chip, nothing past the screen
    const box = `JSON.stringify({ font: getComputedStyle(document.querySelector('.composer-input')).fontSize, lead: getComputedStyle(document.querySelector('[data-action="lead-session"]')).display, right: Math.round(document.querySelector('.composer').getBoundingClientRect().right) <= innerWidth })`
    await draw('page=now')
    expect(JSON.parse((await cdp('Runtime.evaluate', { expression: box, returnByValue: true })).result?.result?.value ?? '{}')).toEqual({ font: '14px', lead: 'none', right: true })
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false })
    expect(`mouse: rows ${(await draw('page=board')).row}`).toBe('mouse: rows 22px')
    expect(await look('page=now')).toEqual({ pane: 'flex', bar: false, chat: 375 })
    await draw('page=now')
    expect(JSON.parse((await cdp('Runtime.evaluate', { expression: box, returnByValue: true })).result?.result?.value ?? '{}').lead).not.toBe('none')
    // T-2035: in VS Code's wide panel, short content or long, the legend sits on the Now pane's bottom edge
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    await draw('page=now')
    expect(await legend()).toEqual({ bottom: 0, under: true, scroll: 'auto' })
    ws.close()
  } finally {
    chrome.kill()
    await pause(300)
    rmSync(profile, { recursive: true, force: true })
  }
}, 120000)
