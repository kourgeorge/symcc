// The web board on a phone (T-1828): every page's CSS keeps phone rules under one query, narrow and touch, so VS Code's
// mouse-driven panel and its narrow sidebar look as before at any width; a touch screen with no hover also gets what a
// hover shows. If Chrome and the built preview (node build.mjs in src/hosts/vscode/extension) are here, each page is
// also drawn at 375px in headless Chrome: nothing may stick out past the screen, except inside a box that scrolls itself.
import { test, expect, mock } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PanelBranches } from '../protocol'
import { panelView } from '../view'
import { emptyBoard } from '../../../engine/engine'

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
    'styles.css': [':root', '--row: 40px', '.icon-btn', '.phone-head', '.tabbar', 'vscode-button', '.choice {', '.choice-own vscode-textfield'],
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
  for (const file of ['now.css', 'chat.css', 'styles.css', 'now.tsx', 'App.tsx', 'chrome.tsx', 'screens.tsx'])
    for (const sel of ['now-bar', 'now-scrim', 'now-drawer', 'NowBar', 'nowSummary']) expect(`${file} ${sel}: ${read(file).includes(sel)}`).toBe(`${file} ${sel}: false`)
})

test('T-2043: the phone tabs reuse the board page words, with no second copy of page names', () => {
  const app = read('chrome.tsx')
  expect(app).toContain("const MORE: { page: Page; icon: string; word: string }[] = [tabOf('trees'), tabOf('memory'), ...ASIDE]")
  for (const tab of ['now', 'board', 'scouts']) expect(app).toContain(`{ ...tabOf('${tab}'), tab: `)
  for (const word of ["'Worktrees'", "'Memory'", "'Settings'", "'How symcc works'", "'Tasks'", "'Scouts'"]) expect(`${word}: ${app.split(word).length - 1}`).toBe(`${word}: 1`)
  expect(read('sidebar.tsx')).toContain('...TAB_PAGES, ...ASIDE')
})

test('T-2101: App.tsx, chrome.tsx and screens.tsx import one way: the new files take only types from App, screens nothing from chrome', () => {
  const imports = (file: string) => [...read(file).matchAll(/^import (type )?[^\n]* from '\.\/(\w[\w-]*)'$/gm)].map(m => `${m[1] ? 'type ' : ''}${m[2]}`)
  for (const file of ['chrome.tsx', 'screens.tsx']) expect(imports(file).filter(i => i.endsWith('App'))).toEqual(['type App'])
  expect(imports('screens.tsx').filter(i => i.endsWith('chrome'))).toEqual([])
  expect(imports('chrome.tsx')).toContain('screens')
  for (const file of ['chrome', 'screens']) expect(imports('App.tsx')).toContain(file)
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
  const sizes = [px(phone, '.composer-input', 'min-height'), px(phone, '.composer-bar', 'min-height'), px(phone, '.chip', 'height'), px(phone, '.send', 'height'), px(phone, '.send', 'width'), px(phone, '.composer-bar .icon-btn', 'height')]
  expect(sizes).toEqual([32, 32, 32, 32, 32, 32])
  // T-2149: Queue, Steer and Stop are equal icon-only rectangles, a little wider than tall, at least 40px tall
  const [btnW, btnH, stopW] = [px(phone, '.composer-btn', 'width'), px(phone, '.composer-btn', 'height'), px(phone, '.composer-btn.composer-stop', 'width')]
  expect(`${btnW > btnH} ${btnH >= 40} ${stopW === btnW}`).toBe('true true true')
  expect(rule(phone, '.composer-btn-word')).toContain('display: none')
  expect(offPhone(read('chat.css'))).not.toContain('.composer-btn-word')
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
    // T-2084: at 320px Memory is under More, and it opens the page with Lead rules first, then Organizational memory
    const narrowMore = await layout('page=now&click=.tabbar-tab%5Bdata-tab%3Dmore%5D')
    expect(narrowMore.menu).toContain('Memory')
    await draw('page=now')
    await run(`(document.querySelector('.tabbar-tab[data-tab="more"]').click(), '{}')`)
    await pause(300)
    await run(`([...document.querySelectorAll('.tabbar-more [role="menuitem"]')].find(m => m.textContent.trim() === 'Memory').click(), '{}')`)
    await pause(800)
    const memory = await run<{ page: string; parts: string[]; titles: string[]; W: number; scrollW: number }>(`JSON.stringify({ page: document.querySelector('.page-panel')?.dataset.page, parts: [...document.querySelectorAll('[data-memory-part]')].map(e => e.dataset.memoryPart), titles: [...document.querySelectorAll('.memory-part-title')].map(e => e.textContent), W: innerWidth, scrollW: document.documentElement.scrollWidth })`)
    expect(memory).toEqual({ page: 'memory', parts: ['lead-rules', 'org-mem'], titles: ['Lead rules', 'Organizational memory'], W: 320, scrollW: 320 })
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

// T-2047: the Now page's Branches, drawn as the webview draws it (React mocked to plain markup, as chat.spec.ts does)
type VNode = { type: unknown; props: Record<string, unknown> }
type Renderable = VNode | string | number | boolean | null | undefined | Renderable[]
const FRAGMENT = Symbol.for('symcc.test.fragment')
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function html(node: Renderable): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(String(node))
  if (Array.isArray(node)) return node.map(html).join('')
  const { type, props } = node
  const children = props.children as Renderable
  if (typeof type === 'function') return html((type as (p: Record<string, unknown>) => Renderable)(props))
  if (typeof type !== 'string') return html(children)
  const attrs = Object.entries(props)
    .filter(([k, v]) => k !== 'children' && k !== 'key' && v !== undefined && v !== false && typeof v !== 'function')
    .map(([k, v]) => {
      const name = k === 'className' ? 'class' : k
      if (name === 'style' && typeof v === 'object' && v) return `style="${esc(Object.entries(v).map(([p, x]) => `${p.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}:${String(x)}`).join(';'))}"`
      return v === true ? name : `${name}="${esc(String(v))}"`
    })
    .join(' ')
  return `<${type}${attrs ? ' ' + attrs : ''}>${html(children)}</${type}>`
}
type BranchesExports = { BranchesView: (p: { blocks?: readonly PanelBranches[]; onTask: (id: string) => void }) => Renderable }
let branchesView: Promise<BranchesExports> | undefined
function loadBranches(): Promise<BranchesExports> {
  branchesView ??= loadWebview<BranchesExports>('now-branches.tsx')
  return branchesView
}
let mocked = false
/** a webview module with React mocked to plain markup and the bridge and ui stubbed */
async function loadWebview<T>(name: string): Promise<T> {
  const from = join(webview, name)
  if (!mocked) {
    mocked = true
    const el = (type: unknown, props: Record<string, unknown> | null, key?: unknown): VNode => ({ type, props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) } })
    const tag = (name: string) => (props: Record<string, unknown>) => el(name, props)
    const pkg = (name: string, factory: () => Record<string, unknown>) => {
      let at = name
      try {
        at = createRequire(from).resolve(name)
      } catch {
        // not installed: the bare name
      }
      mock.module(at, factory)
    }
    const jsx = { Fragment: FRAGMENT, jsx: el, jsxs: el, jsxDEV: el }
    pkg('react', () => ({ Fragment: FRAGMENT, createElement: (t: unknown, p: Record<string, unknown> | null, ...c: Renderable[]) => el(t, { ...(p ?? {}), children: c.length <= 1 ? c[0] : c }), useState: <T,>(init: T | (() => T)) => [typeof init === 'function' ? (init as () => T)() : init, () => undefined], useEffect: () => undefined, useLayoutEffect: () => undefined, useMemo: <T,>(fn: () => T) => fn(), useCallback: <T,>(fn: T) => fn, useRef: <T,>(current: T) => ({ current }), useId: () => 'test-id', memo: <T,>(fn: T) => fn, createContext: <T,>(value: T) => ({ _currentValue: value, Provider: ({ children }: { children?: Renderable }) => children ?? null }), useContext: <T,>(ctx: { _currentValue: T }) => ctx._currentValue }))
    pkg('react/jsx-runtime', () => jsx)
    pkg('react/jsx-dev-runtime', () => jsx)
    pkg('react-markdown', () => ({ default: ({ children }: { children?: Renderable }) => el('div', { className: 'md-content', children }) }))
    pkg('remark-gfm', () => ({ default: () => undefined }))
    mock.module(join(webview, 'bridge.ts'), () => ({ ask: async () => undefined, tell: () => undefined, onMessage: () => () => undefined, getDraft: () => '', setDraft: () => undefined, getSelectedTask: () => null, setSelectedTask: () => undefined, getTimelineOpen: () => null, setTimelineOpen: () => undefined, getWebviewState: () => ({}), patchWebviewState: () => ({}), surface: 'panel', webBoard: false, boundTo: () => undefined, boundClient: () => 'vscode' }))
    mock.module(join(webview, 'ui.ts'), () => ({ Badge: tag('span'), Button: tag('button'), Collapsible: tag('section'), ProgressRing: tag('span'), TabHeader: tag('button'), TabPanel: tag('div'), Tabs: tag('div'), Textarea: tag('textarea'), Textfield: tag('input'), ToolbarButton: tag('button'), Checkbox: tag('input'), Option: tag('option'), SingleSelect: tag('select'), markCodicons: () => undefined, focusMe: () => undefined, valueOf: (e: { target: { value?: string } | null }) => e.target?.value ?? '' }))
  }
  return (await import(from)) as T
}
/** BranchesView's markup with the phone query answering `phone` (no matchMedia at all: VS Code's tests, a bun probe) */
async function drawBranches(blocks: readonly PanelBranches[] | undefined, phone: boolean): Promise<string> {
  const { BranchesView } = await loadBranches()
  const g = globalThis as Record<string, unknown>
  const had = g.matchMedia
  g.matchMedia = (q: string) => ({ matches: phone && q.includes('max-width: 480px') && q.includes('pointer: coarse'), addEventListener: () => undefined, removeEventListener: () => undefined })
  try {
    return html(BranchesView({ blocks, onTask: () => undefined }))
  } finally {
    g.matchMedia = had
  }
}
/** a board with 9 tasks on branches (one too many: "+1 more"), main with 9 recent commits, some far behind; with `repos`, a board with projects */
function branchBoard(repos = false) {
  const nowMs = Date.now()
  const iso = (ms: number) => new Date(nowMs - ms).toISOString()
  const sha = (n: number) => String(n).repeat(40)
  const ids = ['T-1894', 'T-1892', 'T-1896', 'T-1889', 'T-1880', 'T-1881', 'T-1882', 'T-1883', 'T-1884']
  const statuses = ['doing', 'paused', 'review', 'waiting', 'failed', 'doing', 'doing', 'doing', 'doing']
  const tasks = ids.map((id, i) => ({ id, title: `A long task title for ${id} that would never fit a phone`, status: statuses[i], branch: `symcc/${id}`, ...(repos ? { project: 'client' } : {}), created_at: iso(3_600_000), updated_at: iso(60_000), files: ['src/'], attempts: 1, runs: [{ started: iso(600_000) }], timeline: [] }))
  const commits = Array.from({ length: 9 }, (_, i) => ({ sha: sha(i + 1), at: nowMs - (2 + i * 10) * 60_000 }))
  const figs = Object.fromEntries(ids.map((id, i) => [id, { ahead: 3 + i * 4, behind: [0, 3, 3, 25, 1, 2, 120, 0, 4][i]!, base: sha(1 + (i % 7)) }]))
  const branches = { into: 'main', commits, tasks: figs, at: nowMs, ...(repos ? { repos: [{ project: 'client', name: 'billing-client', into: 'main', commits, tasks: figs }] } : {}) }
  return panelView({ ...emptyBoard(), tasks, branches } as never, { project: 'p', dir: '/tmp/p', nowMs }).branches
}

test('T-2047: on a phone a Branches row is its graph, its id, state mark and "+3 ↓2"; main has 4 dots and no sha; elsewhere the full words', async () => {
  const blocks = branchBoard()
  const phone = await drawBranches(blocks, true)
  const desk = await drawBranches(blocks, false)
  const shown = (markup: string) => markup.replace(/<[^>]+>/g, '')
  const main = (markup: string) => markup.slice(markup.indexOf('class="branch-main"'), markup.indexOf('</li>', markup.indexOf('class="branch-main"')))
  // phone: no sha · age, no "commits"/"behind" words, at most 4 commits; the short figures; "+N more" stays
  expect(shown(phone)).not.toContain('1111111')
  expect(shown(phone)).not.toMatch(/commits?|behind|ago/)
  expect(shown(phone)).toContain('T-1892 ‖ +7 ↓3')
  expect(shown(phone)).toContain('+1 more')
  expect(main(phone).match(/class="branch-commit"/g)?.length).toBe(4)
  // the full words stay in each row's tooltip and accessible name; a tap still opens the task
  expect(phone).toContain('title="T-1892 ‖ paused · +7 commits · 3 behind · open on the Tasks tab"')
  expect(phone).toContain('aria-label="T-1892 ‖ paused · +7 commits · 3 behind"')
  expect(main(phone)).toContain('title="main · 1111111')
  // VS Code and a wide screen: as before
  expect(shown(desk)).toContain('1111111 · 2 min ago')
  expect(shown(desk)).toContain('T-1892 ‖ paused · +7 commits · 3 behind')
  expect(main(desk).match(/class="branch-commit"/g)?.length).toBe(7)
  expect(desk).not.toContain('aria-label="T-')
  expect(await drawBranches(blocks, false)).toBe(html((await loadBranches()).BranchesView({ blocks, onTask: () => undefined })))
  // a board with projects: the repo's name only on a phone, and where its tasks merge into elsewhere
  const repos = branchBoard(true)
  const head = (markup: string) => shown(markup.slice(markup.lastIndexOf('<', markup.indexOf('branch-repo')), markup.indexOf('</li>', markup.indexOf('branch-repo'))))
  expect(head(await drawBranches(repos, true)).trim()).toBe('billing-client')
  expect(head(await drawBranches(repos, false))).toContain('billing-client · merges into main')
})

// each Branches row: how many lines its words take, and how far it reaches; the page's width
const ROWS = `(() => JSON.stringify({
  W: innerWidth,
  scrollW: document.documentElement.scrollWidth,
  rows: [...document.querySelectorAll('.branch-graph > li')].map(li => {
    const words = li.querySelector('.title') ?? li.querySelector('.branch-name') ?? li
    const range = document.createRange()
    range.selectNodeContents(words)
    const rects = [...range.getClientRects()].filter(r => r.width > 0)
    const tall = Math.max(...rects.map(r => r.height))
    const lines = Math.round((Math.max(...rects.map(r => r.bottom)) - Math.min(...rects.map(r => r.top))) / tall)
    const r = li.getBoundingClientRect()
    return { text: li.textContent.trim(), lines, right: Math.round(r.right), cut: words.scrollWidth > words.clientWidth + 1 }
  }),
  dots: document.querySelectorAll('.branch-main .branch-commit').length,
}))()`

test.skipIf(!existsSync(CHROME))('T-2047: at 360px on a touch screen each Branches row stays one line, nothing past the screen; at a desktop width the full words show', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'symcc-branches-'))
  const profile = join(dir, 'profile')
  const page = (markup: string) => {
    const file = join(dir, `page-${Math.random().toString(36).slice(2)}.html`)
    writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${read('styles.css')}\n${read('now.css')}</style></head><body><div class="now"><aside class="now-views"><div class="views">${markup}</div></aside></div></body></html>`)
    return file
  }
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
    type Seen = { W: number; scrollW: number; rows: { text: string; lines: number; right: number; cut: boolean }[]; dots: number }
    const draw = async (markup: string) => {
      await cdp('Page.navigate', { url: `file://${page(markup)}` })
      await pause(500)
      return JSON.parse((await cdp('Runtime.evaluate', { expression: ROWS, returnByValue: true })).result?.result?.value ?? '{}') as Seen
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: false })
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    for (const blocks of [branchBoard(), branchBoard(true)]) {
      const phone = await draw(await drawBranches(blocks, true))
      expect(phone.rows.length).toBe(blocks![0]!.rows.length + 1 + (blocks![0]!.repo ? 1 : 0))
      for (const r of phone.rows) expect(`${r.text}: ${r.lines} line, to ${r.right}px of ${phone.W}, cut ${r.cut}`).toBe(`${r.text}: 1 line, to ${Math.min(r.right, phone.W)}px of ${phone.W}, cut false`)
      expect(phone.scrollW).toBe(phone.W)
      expect(phone.dots).toBe(4)
      expect(phone.rows.map(r => r.text).join('\n')).not.toMatch(/1111111|commits?|behind/)
    }
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false })
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    const desk = await draw(await drawBranches(branchBoard(), false))
    expect(desk.rows.map(r => r.text)).toContain('T-1892 ‖ paused · +7 commits · 3 behind')
    expect(desk.rows[0]!.text).toContain('1111111 · 2 min ago')
    expect(desk.dots).toBe(7)
    for (const r of desk.rows) expect(`${r.text}: ${r.lines} line`).toBe(`${r.text}: 1 line`)
    ws.close()
  } finally {
    chrome.kill()
    await pause(300)
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)

// T-2048: the Running view's lanes, drawn as the webview draws them, each running one with its current step
type LanesExports = { LaneRow: (p: Record<string, unknown>) => Renderable }
const LONG_STEP = 'cd src/hosts/vscode && bun test tests/webview-phone.spec.ts tests/chat.spec.ts --timeout 600000 2>&1 | tail -40'
async function drawLanes(): Promise<{ markup: string; ids: string[] }> {
  const { LaneRow } = await loadWebview<LanesExports>('now-lanes.tsx')
  const nowMs = Date.now()
  const iso = (ms: number) => new Date(nowMs - ms).toISOString()
  const ids = ['T-2101', 'T-2102', 'T-2103']
  const tasks = ids.map(id => ({ id, title: `A long running task title for ${id} that wraps on a phone`, status: 'doing', branch: `symcc/${id}`, created_at: iso(3_600_000), updated_at: iso(60_000), files: ['src/'], attempts: 1, runs: [{ started: iso(600_000) }], timeline: [] }))
  const view = panelView({ ...emptyBoard(), tasks } as never, { project: 'p', dir: '/tmp/p', nowMs })
  const steps = [
    { atMs: nowMs, kind: 'tool', tool: 'Bash', text: LONG_STEP, status: 'running' },
    { atMs: nowMs, kind: 'thinking', text: 'which file holds the lane row' },
    { atMs: nowMs, kind: 'text', text: 'x' },
  ]
  const markup = view.lanes.map((lane, i) => html(LaneRow({ lane, step: steps[i], task: view.tasks.find(t => t.id === lane.id), stages: view.stages, columns: view.laneColumns, onSay: () => undefined, onTask: () => undefined }))).join('')
  return { markup: `<ul class="rows lanes">${markup}</ul>`, ids: view.lanes.map(l => l.id) }
}

test("T-2048: a running lane's current step is a line of its own, lane-step, which only the phone rule hides", async () => {
  const { markup, ids } = await drawLanes()
  expect(ids.length).toBe(3)
  expect(markup.match(/class="row-sub lane-step"/g)?.length).toBe(3)
  expect(markup).toContain(`Bash: ${esc(LONG_STEP)}`)
  expect(/\.row-sub\.lane-step \{[^}]*display: none/.test(blocks(read('now.css'), PHONE))).toBe(true)
  expect(offPhone(read('now.css'))).not.toContain('lane-step')
})

test.skipIf(!existsSync(CHROME))('T-2048: on a touch phone a running lane shows no current step line; at a desktop width or with a mouse it does', async () => {
  const { markup } = await drawLanes()
  const dir = mkdtempSync(join(tmpdir(), 'symcc-lanes-'))
  const file = join(dir, 'lanes.html')
  writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${read('styles.css')}\n${read('now.css')}</style></head><body><div class="now"><aside class="now-views"><div class="views">${markup}</div></aside></div></body></html>`)
  const page = await chromePage()
  const SEEN = `JSON.stringify({ W: innerWidth, scrollW: document.documentElement.scrollWidth, steps: document.querySelectorAll('.lane-step').length, shown: [...document.querySelectorAll('.lane-step')].filter(e => e.getClientRects().length).length, rows: [...document.querySelectorAll('.lane .row')].filter(e => e.getClientRects().length).length, tracks: [...document.querySelectorAll('.lane .lane-track')].filter(e => e.getClientRects().length).length })`
  const look = async (width: number, touch: boolean) => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false })
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })
    await page.cdp('Page.navigate', { url: `file://${file}` })
    await pause(500)
    return JSON.stringify(await page.run<object>(SEEN))
  }
  try {
    for (const width of [320, 375, 480]) expect(`${width}px touch: ${await look(width, true)}`).toBe(`${width}px touch: ${JSON.stringify({ W: width, scrollW: width, steps: 3, shown: 0, rows: 3, tracks: 3 })}`)
    for (const [width, touch] of [[375, false], [1280, false], [1280, true]] as const) expect(`${width}px ${touch ? 'touch' : 'mouse'}: ${await look(width, touch)}`).toBe(`${width}px ${touch ? 'touch' : 'mouse'}: ${JSON.stringify({ W: width, scrollW: width, steps: 3, shown: 3, rows: 3, tracks: 3 })}`)
  } finally {
    await page.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)

test.skipIf(!existsSync(CHROME))("T-2124: in a narrow Now pane a running lane's track is a line of its own under the title, its dots still under the header's names; a wide one keeps them on one line", async () => {
  const { markup } = await drawLanes()
  const { LaneHeader } = await loadWebview<{ LaneHeader: (p: Record<string, unknown>) => Renderable }>('now-lanes.tsx')
  const view = panelView({ ...emptyBoard(), tasks: [] } as never, { project: 'p', dir: '/tmp/p', nowMs: Date.now() })
  const head = html(LaneHeader({ stages: view.stages, columns: view.laneColumns }))
  const board = `<div class="lanes-board">${head}${markup.replace('class="rows lanes"', 'class="rows lanes-running"')}</div>`
  const dir = mkdtempSync(join(tmpdir(), 'symcc-lanetrack-'))
  const file = join(dir, 'lanes.html')
  writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${read('styles.css')}\n${read('now.css')}\n${read('timeline.css')}</style></head><body><div class="now"><aside class="now-views"><div class="views">${board}</div></aside></div></body></html>`)
  const page = await chromePage()
  // per lane: is the track below the title, does the title get the row's width, and how far its dots are from the header's cells
  const SEEN = `JSON.stringify({ scrollW: document.documentElement.scrollWidth, lanes: [...document.querySelectorAll('.lanes-running .lane .row')].map(row => {
    const t = row.querySelector('.title').getBoundingClientRect(), k = row.querySelector('.lane-track').getBoundingClientRect()
    const mid = r => r.left + r.width / 2
    const heads = [...document.querySelectorAll('.lane-head-cell')].map(e => mid(e.getBoundingClientRect()))
    const dots = [...row.querySelectorAll('.lane-track > .track-stop')].map(e => mid(e.getBoundingClientRect()))
    return { under: k.top >= t.bottom - 1, wide: t.right > k.left, off: Math.round(Math.max(...dots.map((d, i) => Math.abs(d - heads[i])))) }
  }) })`
  const look = async (width: number, touch: boolean) => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false })
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })
    await page.cdp('Page.navigate', { url: `file://${file}` })
    await pause(500)
    return JSON.stringify(await page.run<object>(SEEN))
  }
  const want = (width: number, under: boolean) => JSON.stringify({ scrollW: width, lanes: [0, 1, 2].map(() => ({ under, wide: under, off: 0 })) })
  try {
    for (const [width, touch] of [[320, true], [375, true], [480, true], [560, false]] as const) expect(`${width}px: ${await look(width, touch)}`).toBe(`${width}px: ${want(width, true)}`)
    for (const [width, touch] of [[720, false], [1280, false]] as const) expect(`${width}px: ${await look(width, touch)}`).toBe(`${width}px: ${want(width, false)}`)
  } finally {
    await page.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)

test.skipIf(!existsSync(CHROME))("T-2116: on a touch phone the task page's Waits on / Blocks chips are compact, at most 30px tall, and still wrap inside the screen", async () => {
  // the markup TaskDeps (deps.tsx) draws: a done chip with its state word, a static missing one, many Blocks chips
  const chip = (id: string, status: string, extra = '') => `<button type="button" class="dep-chip is-status-${status}"><i class="codicon codicon-circle-large-outline"></i><span class="task-ref">${id}</span>${extra}</button>`
  const markup = `<div class="task-deps"><div class="task-dep-row"><span class="task-dep-label">Waits on</span><span class="task-dep-chips">${chip('T-2103', 'todo')}${chip('T-2104', 'done', '<span class="dep-chip-state">done</span>')}<span class="dep-chip is-status-missing is-static"><i class="codicon"></i><span class="task-ref">T-9999</span></span></span></div><div class="task-dep-row"><span class="task-dep-label">Blocks</span><span class="task-dep-chips">${Array.from({ length: 14 }, (_, i) => chip(`T-${2110 + i}`, 'doing')).join('')}</span></div></div>`
  const dir = mkdtempSync(join(tmpdir(), 'symcc-depchips-'))
  const file = join(dir, 'deps.html')
  writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${read('styles.css')}\n${read('now.css')}\n${read('deps.css')}\n${read('chat.css')}</style></head><body><div class="board task-page">${markup}</div></body></html>`)
  const page = await chromePage()
  const SEEN = `JSON.stringify({ W: innerWidth, scrollW: document.documentElement.scrollWidth, tallest: Math.max(...[...document.querySelectorAll('.dep-chip')].map(e => e.getBoundingClientRect().height)), tap: Math.min(...[...document.querySelectorAll('button.dep-chip')].map(e => e.getBoundingClientRect().height + parseFloat(getComputedStyle(e, '::after').top) * -2)) })`
  const look = async (width: number, touch: boolean) => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false })
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })
    await page.cdp('Page.navigate', { url: `file://${file}` })
    await pause(500)
    return await page.run<{ W: number; scrollW: number; tallest: number; tap: number }>(SEEN)
  }
  try {
    for (const width of [320, 390, 480]) {
      const seen = await look(width, true)
      expect(`${width}px touch: ${JSON.stringify(seen)} ${seen.tallest <= 30 && seen.tallest >= 24 && seen.tap >= 34 && seen.scrollW === width}`).toBe(`${width}px touch: ${JSON.stringify(seen)} true`)
    }
    // the desktop chip keeps its 20px
    for (const [width, touch] of [[390, false], [1280, true]] as const) expect(`${width}px: ${(await look(width, touch)).tallest}`).toBe(`${width}px: 20`)
  } finally {
    await page.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)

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

// T-2090: each page's main blocks at a phone's width: where each one starts and ends, and whether anything scrolls sideways
const MAIN_BLOCKS = `.stream .msg, .stream .news, .agents-strip > li, .composer-box,
  .now-views .views > .view, .now-views .views > .view > .section-body > .rows > li,
  .board:not(.task-page) > *, .dep-toolbar, .dep-viewport,
  .task-page > *, .task-body > *,
  .trees > *, .scouts > *, .scout-row, .memory > *, .lead-rules > section,
  .set-bar, .set-search, .set-in > section, .set-item,
  .guide > *, .guide-body > p, .guide-body > ol, .guide-body > ul, .guide-body > dl`
const FULL_WIDTH = `(() => {
  const W = innerWidth, name = el => el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].join('.') : '')
  const blocks = [...document.querySelectorAll(${JSON.stringify(MAIN_BLOCKS)})].filter(el => el.getBoundingClientRect().width > 0)
  const narrow = blocks.filter(el => { const r = el.getBoundingClientRect(); return r.left > 8.5 || r.right < W - 8.5 || r.right > W + 0.5 })
  const scrollers = ['html', '.page', '.stream', '.views', '.set-list'].flatMap(s => [...document.querySelectorAll(s)])
  const sideways = scrollers.filter(el => el.scrollWidth > el.clientWidth + 1 || el.clientWidth < W - 0.5)
  return JSON.stringify({
    blocks: blocks.length > 0,
    narrow: [...new Set(narrow.map(el => { const r = el.getBoundingClientRect(); return name(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) }))],
    sideways: sideways.map(el => name(el) + ' ' + el.clientWidth + '/' + el.scrollWidth),
  })
})()`

test.skipIf(!canDraw)('T-2090: on a 390px touch phone every page and its main blocks take the whole screen width, less a small inner padding, and nothing scrolls sideways', async () => {
  const page = await chromePage()
  try {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
    await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    const pages = [
      ['chat', 'page=now'],
      ['live', 'page=now&click=.tabbar-tab%5Bdata-tab%3Dnow%5D'],
      ['tasks and deps', 'page=board'],
      ['task page and timeline', 'page=board&click=.task%20.row'],
      ['worktrees', 'page=trees'],
      ['scouts', 'page=scouts'],
      ['memory', 'page=memory'],
      ['settings', 'page=settings'],
      ['guide', 'page=guide'],
    ]
    // `symcc web`'s page.html puts VS Code's own webview style (body padding 0 20px, a 10px slider) after the board's
    // CSS, where the preview puts its theme block before it; draw each page both ways
    const web = readFileSync(join(extension, '..', '..', 'web', 'page.html'), 'utf8').match(/<style[^>]*>[\s\S]*?<\/style>/)?.[0] ?? ''
    expect(web).toContain('padding: 0 20px')
    const dir = mkdtempSync(join(tmpdir(), 'symcc-web-page-'))
    const asWeb = join(dir, 'web.html')
    const cssLink = '<link rel="stylesheet" href="../dist/preview.css">'
    const html = readFileSync(preview, 'utf8')
    expect(html).toContain(cssLink)
    writeFileSync(asWeb, html.replace(cssLink, `${cssLink}\n${web.replace(/ nonce="[^"]*"/, '')}`).replaceAll('../dist/', `file://${join(extension, 'dist')}/`))
    try {
      for (const [file, order] of [[preview, 'preview'], [asWeb, 'symcc web']] as const)
        for (const [name, query] of pages) {
          await page.cdp('Page.navigate', { url: `file://${file}?${query}` })
          await pause(2000)
          expect(`${order} ${name}: ${JSON.stringify(await page.run(FULL_WIDTH))}`).toBe(`${order} ${name}: ${JSON.stringify({ blocks: true, narrow: [], sideways: [] })}`)
        }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } finally {
    await page.close()
  }
}, 180000)

// T-2096: the pinned question dock, drawn as the webview draws it, in a chat as tall as a phone's screen
type DockExports = { QuestionDock: (p: { asks: readonly unknown[]; pick: unknown; onPick: () => void; onSay: () => void; onTask: () => void }) => Renderable }
test.skipIf(!existsSync(CHROME))('T-2096: on a phone the dock shows the whole question and the answer field, its choices a compact column that scrolls inside it', async () => {
  // the dock's NeedBody shows a worker's report through the chat's module, which imports assistant-ui: stub that package
  // (never chat.tsx itself, which chat.spec.ts loads for real in the same bun run)
  const none = () => null
  const parts = new Proxy({}, { get: () => none })
  let at = '@assistant-ui/react'
  try {
    at = createRequire(join(webview, 'chat.tsx')).resolve(at)
  } catch {
    // not installed: the bare name
  }
  mock.module(at, () => ({ ActionBarPrimitive: parts, AssistantRuntimeProvider: none, ComposerPrimitive: parts, MessagePrimitive: parts, ThreadPrimitive: parts, useAui: none, useAuiState: none, useExternalStoreRuntime: none, useThreadViewportStore: none }))
  const { QuestionDock } = await loadWebview<DockExports>('question-dock.tsx')
  const nowMs = Date.now()
  const question = `Which of these should the worker do first, now that the tests are slow and the docs are stale? ${'Here is more about why it matters. '.repeat(4)}`.trim()
  const options = Array.from({ length: 12 }, (_, i) => `Option ${i + 1}: ${'a long choice that has to wrap on a phone '.repeat(i % 3 ? 1 : 4)}`.trim())
  const asks = panelView({ ...emptyBoard(), tasks: [], questions: [{ id: 'Q-3', by: 'lead', text: question, options, asked_at: new Date(nowMs - 60_000).toISOString() }] } as never, { project: 'p', dir: '/tmp/p', nowMs }).asks ?? []
  const dock = html(QuestionDock({ asks, pick: { key: '', index: 0 }, onPick: () => undefined, onSay: () => undefined, onTask: () => undefined }))
  expect(dock).toContain('class="choices"')
  const dir = mkdtempSync(join(tmpdir(), 'symcc-dock-'))
  const file = join(dir, 'dock.html')
  writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${read('styles.css')}\n${read('now.css')}\n${read('chat.css')}\nhtml, body { height: 100%; margin: 0 } body { display: flex; flex-direction: column }</style></head><body><div class="thread"><div class="stream"><div class="stream-in">The chat</div></div>${dock}<div style="height: 120px; flex: none">composer</div></div></body></html>`)
  const page = await chromePage()
  const SEEN = `(() => {
    const r = s => document.querySelector(s).getBoundingClientRect()
    const d = r('.question-dock'), b = r('.dock-body'), t = document.querySelector('.ask-title'), list = document.querySelector('.choice-list'), field = r('.choice-own input'), first = r('.choice')
    const rows = [...document.querySelectorAll('.choice')]
    const gaps = rows.slice(1, 4).map((b, i) => Math.round(b.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom))
    return JSON.stringify({
      W: innerWidth, scrollW: document.documentElement.scrollWidth,
      dockFits: d.height <= innerHeight / 2 + 1,
      questionWhole: t.scrollHeight <= t.clientHeight + 1 && t.getBoundingClientRect().top >= d.top - 1,
      fieldInDock: field.top >= d.top - 1 && field.bottom <= d.bottom + 1,
      choicesScroll: list.scrollHeight > list.clientHeight,
      indent: first.left - b.left <= 24, fullWidth: first.width >= Math.min(b.width, 520) - 24,
      wrapped: rows.every(b => b.scrollWidth <= b.clientWidth + 1), rows: rows.length,
      gaps: gaps.every(g => g >= 3 && g <= 8),
      fingerTall: rows.every(b => b.getBoundingClientRect().height >= 39.5),
    })
  })()`
  // on a touch phone every choice row is at least a finger's 40px tall, like the phone's buttons; with a mouse it is compact
  const want = (W: number, touch: boolean) => JSON.stringify({ W, scrollW: W, dockFits: true, questionWhole: true, fieldInDock: true, choicesScroll: true, indent: true, fullWidth: true, wrapped: true, rows: 12, gaps: true, fingerTall: touch })
  try {
    for (const [width, touch] of [[320, true], [375, true], [1280, false]] as const) {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 740, deviceScaleFactor: 1, mobile: false })
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 5 : 1 })
      await page.cdp('Page.navigate', { url: `file://${file}` })
      await pause(500)
      expect(`${width}px: ${JSON.stringify(await page.run<object>(SEEN))}`).toBe(`${width}px: ${want(width, touch)}`)
    }
    // a long question on a short screen (a phone on its side, a low window): the choices never shrink away; at least
    // one row shows in the list, and every row and the answer field can be scrolled to inside the dock
    const SHORT = `(() => {
      const d = document.querySelector('.question-dock').getBoundingClientRect(), b = document.querySelector('.dock-body'), list = document.querySelector('.choice-list')
      const rows = [...document.querySelectorAll('.choice')], last = rows[rows.length - 1]
      const reach = el => { el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= d.top - 1 && r.bottom <= d.bottom + 1 }
      return JSON.stringify({ dockFits: d.height <= innerHeight / 2 + 1, aRowShows: list.clientHeight >= rows[0].offsetHeight, firstReached: reach(rows[0]), lastReached: reach(last), fieldReached: reach(document.querySelector('.choice-own input')), scrollW: document.documentElement.scrollWidth <= innerWidth })
    })()`
    const OK = JSON.stringify({ dockFits: true, aRowShows: true, firstReached: true, lastReached: true, fieldReached: true, scrollW: true })
    for (const [width, height, words] of [[740, 375, 120], [667, 375, 120], [1280, 400, 600]] as const) {
      const short = panelView({ ...emptyBoard(), tasks: [], questions: [{ id: 'Q-4', by: 'lead', text: 'word '.repeat(words).trim(), options: ['Yes', 'No', 'Later'], asked_at: new Date(nowMs - 60_000).toISOString() }] } as never, { project: 'p', dir: '/tmp/p', nowMs }).asks ?? []
      writeFileSync(file, readFileSync(file, 'utf8').replace(/<section class="question-dock"[\s\S]*<\/section>/, html(QuestionDock({ asks: short, pick: { key: '', index: 0 }, onPick: () => undefined, onSay: () => undefined, onTask: () => undefined }))))
      await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: width < 1000, maxTouchPoints: width < 1000 ? 5 : 1 })
      await page.cdp('Page.navigate', { url: `file://${file}` })
      await pause(500)
      expect(`${width}x${height}: ${JSON.stringify(await page.run<object>(SHORT))}`).toBe(`${width}x${height}: ${OK}`)
    }
    // a one-line question takes one line: no empty space between it and the choices
    const oneLine = panelView({ ...emptyBoard(), tasks: [], questions: [{ id: 'Q-5', by: 'lead', text: 'Ship it?', options: ['Yes', 'No'], asked_at: new Date(nowMs - 60_000).toISOString() }] } as never, { project: 'p', dir: '/tmp/p', nowMs }).asks ?? []
    writeFileSync(file, readFileSync(file, 'utf8').replace(/<section class="question-dock"[\s\S]*<\/section>/, html(QuestionDock({ asks: oneLine, pick: { key: '', index: 0 }, onPick: () => undefined, onSay: () => undefined, onTask: () => undefined }))))
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: false })
    await page.cdp('Page.navigate', { url: `file://${file}` })
    await pause(500)
    const SNUG = `(() => { const t = document.querySelector('.ask-title'); return JSON.stringify({ text: t.textContent.includes('Ship it?'), oneLine: t.getBoundingClientRect().height <= parseFloat(getComputedStyle(t).lineHeight) * 1.5 }) })()`
    expect(JSON.stringify(await page.run<object>(SNUG))).toBe(JSON.stringify({ text: true, oneLine: true }))
  } finally {
    await page.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)
