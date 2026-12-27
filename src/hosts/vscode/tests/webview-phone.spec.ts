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
    'styles.css': [':root', '--row: 40px', '.icon-btn', '.phone-head', '.tabbar', 'vscode-button'],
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

test('T-2043: on a phone a slim header and a bottom tab bar; Now is a page of its own, the T-2018 bar and drawer are gone', () => {
  const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  const now = blocks(read('now.css'), PHONE)
  expect(rule(now, '.now')).toContain('grid-template-rows: minmax(0, 1fr)')
  expect(rule(now, '.now > .now-views')).toContain('max-height: none')
  const phone = blocks(read('styles.css'), PHONE)
  expect(rule(phone, '.phone-head')).toContain('height: 44px')
  expect(rule(phone, '.tabbar')).toContain('padding-bottom: env(safe-area-inset-bottom, 0px)')
  expect(Number(/min-height: (\d+)px/.exec(rule(phone, '.tabbar-tab'))?.[1] ?? 0) >= 48).toBe(true)
  expect(rule(phone, '.tabbar-badge')).toContain('background: var(--warn)')
  // the version never shrinks; the branch gives way first, with an ellipsis
  expect(rule(phone, '.phone-head-name > *')).toContain('flex: none')
  for (const want of ['flex: 0 1000 auto', 'text-overflow: ellipsis']) expect(rule(phone, '.phone-head-name > .phone-head-branch')).toContain(want)
  for (const sel of ['.phone-head', '.tabbar']) expect(`${sel}: ${offPhone(read('styles.css')).includes(sel)}`).toBe(`${sel}: false`)
  for (const file of ['now.css', 'chat.css', 'styles.css', 'now.tsx', 'App.tsx'])
    for (const sel of ['now-bar', 'now-scrim', 'now-drawer', 'NowBar', 'nowSummary']) expect(`${file} ${sel}: ${read(file).includes(sel)}`).toBe(`${file} ${sel}: false`)
})

test('T-2043: the phone tabs reuse the board page words, with no second copy of page names', () => {
  const app = read('App.tsx')
  expect(app).toContain("const MORE: { page: Page; icon: string; word: string }[] = [tabOf('trees'), tabOf('memory'), ...ASIDE]")
  for (const tab of ['now', 'board', 'scouts']) expect(app).toContain(`{ ...tabOf('${tab}'), tab: `)
  for (const word of ["'Worktrees'", "'Memory'", "'Settings'", "'How symcc works'", "'Tasks'", "'Scouts'"]) expect(`${word}: ${app.split(word).length - 1}`).toBe(`${word}: 1`)
  expect(read('sidebar.tsx')).toContain('...TAB_PAGES, ...ASIDE')
})

test('T-2018: outside the phone query the Now pane keeps its layout: beside the chat, or above it in 28vh under 720px', () => {
  const css = offPhone(read('now.css'))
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
  // on a phone the Now page is the same column, so its legend sits on the page's bottom edge
  const phone = blocks(read('now.css'), PHONE)
  expect(/\.now > \.now-views \{[^}]*max-height: none/.test(phone)).toBe(true)
  // the line itself stays slim and dim, with no border
  const legend = /\n\.now-legend \{([^}]*)\}/.exec(read('styles.css'))?.[1] ?? ''
  expect(legend).toContain('font-size: 11px')
  expect(legend).not.toContain('border')
  // in the markup the legend is the pane's own child, after WorkViews, not inside the views that scroll
  const now = read('now.tsx')
  const aside = now.slice(now.indexOf('<aside className="now-views"'), now.indexOf('</aside>'))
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
  // T-2043: no copy button on the lead's answers on a phone; elsewhere it stays
  expect(rule(phone, '.msg.lead .msg-foot')).toContain('display: none')
  expect(offPhone(read('chat.css'))).not.toContain('.msg.lead .msg-foot')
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
    const pages = ['page=now', 'page=now&click=.tabbar-tab%5Bdata-tab%3Dnow%5D', 'page=now&click=.tabbar-tab%5Bdata-tab%3Dmore%5D', 'page=now&click=.phone-head-more%20.icon-btn', 'page=board', 'page=board&click=.task%20.row', 'page=trees', 'page=scouts', 'page=memory', 'page=settings', 'page=settings&at=roles', 'page=guide']
    for (const page of pages) {
      const seen = await draw(page)
      expect(`${page}: ${seen.scrollW}px wide, past the screen: ${seen.out.join(' ')}`).toBe(`${page}: ${seen.W}px wide, past the screen: `)
      expect(`${page}: rows ${seen.row}`).toBe(`${page}: rows 40px`)
    }
    const run = async <T,>(expression: string) => JSON.parse((await cdp('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value ?? '{}') as T
    // T-2043: a slim header, the five tabs at the bottom, and Chat and Now as two pages
    const LAYOUT = `(() => {
      const q = s => document.querySelector(s), r = s => q(s)?.getBoundingClientRect()
      const bar = r('.tabbar'), name = r('.phone-head-name'), version = r('.phone-head .head-version'), composer = r('.composer'), views = r('.now-views'), chat = r('.now-chat')
      return JSON.stringify({
        tabs: [...document.querySelectorAll('.tabbar-tab .tabbar-word')].map(w => w.textContent),
        current: q('.tabbar-tab[aria-current="page"]')?.dataset.tab,
        page: q('.page-panel')?.dataset.page,
        badge: q('.tabbar-tab[data-tab="now"] .tabbar-badge')?.textContent ?? '',
        bar: !bar ? null : { tall: bar.height >= 48, bottom: Math.round(innerHeight - bar.bottom), each: [...document.querySelectorAll('.tabbar-tab')].every(t => t.getBoundingClientRect().height >= 48) },
        head: Math.round(r('.phone-head')?.height ?? 0),
        name: [...(q('.phone-head-name')?.children ?? [])].map(c => c.textContent).join(' '),
        version: !!version && version.width > 0 && version.right <= name.right + 0.5 && version.right <= innerWidth,
        topTabs: document.querySelectorAll('vscode-tabs, vscode-tab-header').length,
        drawer: !!q('.now-bar, .now-scrim, .now-drawer-head, #now-drawer'),
        chat: chat ? { width: Math.round(chat.width), composerAboveBar: !!bar && composer.bottom <= bar.top + 0.5 && bar.top - composer.bottom < 24 } : null,
        views: views ? { width: Math.round(views.width), toBar: bar ? Math.round(bar.top - views.bottom) : null } : null,
        menu: [...document.querySelectorAll('.menu [role="menuitem"]')].map(m => m.textContent.trim()),
      })
    })()`
    type Layout = { tabs: string[]; current: string; page: string; badge: string; bar: { tall: boolean; bottom: number; each: boolean } | null; head: number; name: string; version: boolean; topTabs: number; drawer: boolean; chat: { width: number; composerAboveBar: boolean } | null; views: { width: number; toBar: number | null } | null; menu: string[] }
    const layout = async (query: string) => (await draw(query), await run<Layout>(LAYOUT))
    const chat = await layout('page=now')
    expect(chat.tabs).toEqual(['Chat', 'Now', 'Tasks', 'Scouts', 'More'])
    expect({ current: chat.current, page: chat.page, bar: chat.bar, head: chat.head, topTabs: chat.topTabs, drawer: chat.drawer, chat: chat.chat, views: chat.views }).toEqual({ current: 'chat', page: 'now', bar: { tall: true, bottom: 0, each: true }, head: 44, topTabs: 0, drawer: false, chat: { width: 375, composerAboveBar: true }, views: null })
    expect(Number(chat.badge) > 0).toBe(true)
    expect(chat.name).toMatch(/^symcc v\d+\.\d+\.\d+ · billing-service · main$/)
    expect(chat.version).toBe(true)
    const now = await layout('page=now&click=.tabbar-tab%5Bdata-tab%3Dnow%5D')
    expect({ current: now.current, page: now.page, chat: now.chat, views: now.views, badge: now.badge, drawer: now.drawer }).toEqual({ current: 'now', page: 'now', chat: null, views: { width: 375, toBar: 0 }, badge: chat.badge, drawer: false })
    // T-2035: the legend is the Now page's last line, on its bottom edge, and the views above it scroll on their own
    const legendAt = `(() => { const p = document.querySelector('.now-views').getBoundingClientRect(), l = document.querySelector('.now-views > .now-legend').getBoundingClientRect(), v = document.querySelector('.now-views > .views').getBoundingClientRect(); return JSON.stringify({ bottom: Math.round(p.bottom - l.bottom), under: v.bottom <= l.top + 0.5, scroll: getComputedStyle(document.querySelector('.now-views > .views')).overflowY }) })()`
    const legend = () => run(legendAt)
    expect(await legend()).toEqual({ bottom: 0, under: true, scroll: 'auto' })
    // More lists the other pages; each one opens, and More stays the tab that is lit
    const more = await layout('page=now&click=.tabbar-tab%5Bdata-tab%3Dmore%5D')
    expect(more.menu).toEqual(['Worktrees', 'Memory', 'Settings', 'How symcc works'])
    for (const [i, page] of ['trees', 'memory', 'settings', 'guide'].entries()) {
      await draw('page=now')
      await run(`(document.querySelector('.tabbar-tab[data-tab="more"]').click(), '{}')`)
      await pause(300)
      await run(`(document.querySelectorAll('.tabbar-more [role="menuitem"]')[${i}].click(), '{}')`)
      await pause(800)
      const seen = await run<Layout>(LAYOUT)
      expect(`${page}: ${seen.page} ${seen.current} ${seen.menu.length}`).toBe(`${page}: ${page} more 0`)
    }
    // ⋯ in the header: Settings and How symcc works (and Update when there is one); the version stays in the header
    const dots = await layout('page=now&click=.phone-head-more%20.icon-btn')
    expect(dots.menu).toEqual(['Settings', 'How symcc works'])
    // the narrowest phone: the version still shows whole, the branch gives way first
    await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: false })
    const narrow = await layout('page=board')
    expect({ version: narrow.version, page: narrow.page, current: narrow.current }).toEqual({ version: true, page: 'board', current: 'board' })
    expect((await draw('page=board')).out).toEqual([])
    await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: false })
    // T-2019: the message box on a phone: 14px text, no Lead session chip, nothing past the screen; T-2043: no copy button on the lead's answers
    const box = `JSON.stringify({ font: getComputedStyle(document.querySelector('.composer-input')).fontSize, lead: getComputedStyle(document.querySelector('[data-action="lead-session"]')).display, right: Math.round(document.querySelector('.composer').getBoundingClientRect().right) <= innerWidth, answers: document.querySelectorAll('.msg.lead .msg-actions').length > 0, copies: [...document.querySelectorAll('.msg.lead .msg-actions')].filter(e => e.getClientRects().length).length })`
    await draw('page=now')
    expect(await run(box)).toEqual({ font: '14px', lead: 'none', right: true, answers: true, copies: 0 })
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false })
    expect(`mouse: rows ${(await draw('page=board')).row}`).toBe('mouse: rows 22px')
    // with a mouse, even at a phone's width, the board is as before: tabs at the top, Now with the chat, no bottom bar
    const mouse = await layout('page=now')
    expect({ bar: mouse.bar, head: mouse.head, top: mouse.topTabs > 0, chat: mouse.chat?.width, views: mouse.views?.width }).toEqual({ bar: null, head: 0, top: true, chat: 375, views: 375 })
    const desk = await run<{ lead: string; answers: boolean; copies: number }>(box)
    expect(desk.lead).not.toBe('none')
    expect(desk.answers && desk.copies > 0).toBe(true)
    // T-2035: in VS Code's wide panel, short content or long, the legend sits on the Now pane's bottom edge, beside the chat
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    await draw('page=now')
    expect(await legend()).toEqual({ bottom: 0, under: true, scroll: 'auto' })
    expect(await run(`JSON.stringify({ beside: document.querySelector('.now-views').getBoundingClientRect().left >= document.querySelector('.now-chat').getBoundingClientRect().right, top: document.querySelectorAll('vscode-tab-header').length, bar: !!document.querySelector('.tabbar') })`)).toEqual({ beside: true, top: 5, bar: false })
    ws.close()
  } finally {
    chrome.kill()
    await pause(300)
    rmSync(profile, { recursive: true, force: true })
  }
}, 120000)

/** headless Chrome on one page, driven over its DevTools socket; `run` gives back what a JSON.stringify expression made */
async function chromePage() {
  const profile = mkdtempSync(join(tmpdir(), 'symcc-phone-'))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' })
  const close = async () => {
    chrome.kill()
    await pause(300)
    rmSync(profile, { recursive: true, force: true })
  }
  let port = ''
  for (let i = 0; i < 200 && !port; i++) {
    await pause(100)
    const file = join(profile, 'DevToolsActivePort')
    if (existsSync(file)) port = readFileSync(file, 'utf8').split('\n')[0] ?? ''
  }
  if (!port) throw (await close(), new Error('chrome gave no port'))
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
  const run = async <T,>(expression: string) => JSON.parse((await cdp('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value ?? '{}') as T
  return { cdp, run, close: async () => (ws.close(), await close()) }
}

// where the chat stands: how far from its bottom, and whether the newest owner and lead messages are wholly in view, above the message box
const CHAT_AT = `(() => {
  const s = document.querySelector('.stream'), box = s.getBoundingClientRect(), composer = document.querySelector('.composer').getBoundingClientRect()
  const seen = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.bottom <= composer.top + 1 }
  const owners = [...document.querySelectorAll('.msg.owner')], leads = [...document.querySelectorAll('.msg.lead')]
  return JSON.stringify({ over: s.scrollHeight - s.clientHeight, top: Math.round(s.scrollTop), gap: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight), owner: owners.at(-1)?.textContent.includes('Scroll me down') && seen(owners.at(-1)), lead: seen(leads.at(-1)), leads: leads.length })
})()`

test.skipIf(!canDraw)('T-2044: sending a message scrolls the chat to its bottom, at desktop size and on a touch phone; a reply alone never pulls the reader down', async () => {
  const page = await chromePage()
  try {
    type At = { over: number; top: number; gap: number; owner: boolean; lead: boolean; leads: number }
    const at = () => page.run<At>(CHAT_AT)
    const sizes = [
      { name: 'desktop', width: 1280, height: 600, touch: false },
      { name: 'phone', width: 375, height: 740, touch: true },
    ]
    for (const size of sizes) {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false })
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: size.touch, maxTouchPoints: size.touch ? 5 : 1 })
      await page.cdp('Page.navigate', { url: `file://${preview}?page=now` })
      await pause(2000)
      const first = await at()
      expect(`${size.name}: overflows ${first.over > 200}`).toBe(`${size.name}: overflows true`)
      // the owner scrolls up to read, then writes and sends
      await page.run(`(document.querySelector('.stream').scrollTop = 0, '{}')`)
      await pause(300)
      expect(`${size.name}: up at ${(await at()).top}`).toBe(`${size.name}: up at 0`)
      await page.run(`(document.querySelector('.composer-input').focus(), '{}')`)
      await page.cdp('Input.insertText', { text: 'Scroll me down' })
      await pause(200)
      await page.run(`(document.querySelector('[data-action="send"]').click(), '{}')`)
      await pause(1200)
      const sent = await at()
      expect(`${size.name}: sent ${sent.gap <= 1} ${sent.owner}`).toBe(`${size.name}: sent true true`)
      // the lead's answer streams in and lands below, still in view
      await pause(3000)
      const answered = await at()
      expect(`${size.name}: answered ${answered.leads > first.leads} ${answered.gap <= 1} ${answered.lead}`).toBe(`${size.name}: answered true true true`)
      // reading older messages while the lead answers: its reply does not pull the view down
      await page.run(`(document.querySelector('.composer-input').focus(), '{}')`)
      await page.cdp('Input.insertText', { text: 'Scroll me down again' })
      await pause(200)
      await page.run(`(document.querySelector('[data-action="send"]').click(), '{}')`)
      await pause(1200)
      await page.run(`(document.querySelector('.stream').scrollTop = 0, '{}')`)
      await pause(3000)
      const reading = await at()
      expect(`${size.name}: reading at ${reading.top}, ${reading.leads > answered.leads}`).toBe(`${size.name}: reading at 0, true`)
    }
  } finally {
    await page.close()
  }
}, 120000)
