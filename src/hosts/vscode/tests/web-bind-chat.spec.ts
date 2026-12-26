// T-2023: /symcc-web bind in VS Code (../extension/src/web-bind-chat.ts) asks nothing (no quick pick, no chat question),
// always serves for a phone on Wi-Fi too, and puts the links in the chat one per line, not in a notification; a serve
// from before note lines still gets the notification. The window, serve and web board are fakes.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import type { ExtensionLine } from '../contract'
import { BOUND_AGAIN, BOUND_FRESH, webBindToChat, type BoundWeb } from '../extension/src/web-bind-chat'

const WARNING = 'Anyone on your network who has this link can control the board; use --local to keep it on this machine.'
const URLS = ['http://127.0.0.1:4567/?t=tok', 'http://192.168.1.20:4567/?t=tok', 'http://10.0.0.5:4567/?t=tok']

function fakes(o: { notes?: boolean; fromChat?: boolean; page?: string | undefined; fail?: string; replacing?: number; fresh?: boolean; urls?: string[]; pick?: string } = {}) {
  const calls: string[] = []
  const sent: ExtensionLine[] = []
  const starts: { local: boolean }[] = []
  const infos: string[] = []
  const warnings: string[] = []
  const copied: string[] = []
  const opened: string[] = []
  const urls = o.urls ?? URLS
  const web: BoundWeb = { url: urls[0]!, urls: () => urls, warning: WARNING }
  const window = {
    showInformationMessage: async (text: string) => (infos.push(text), o.pick),
    showWarningMessage: async (text: string) => (warnings.push(text), undefined),
    showQuickPick: async () => (calls.push('showQuickPick'), undefined),
  }
  const run = () =>
    webBindToChat({
      window,
      notes: () => o.notes ?? true,
      send: line => void sent.push(line),
      fromChat: o.fromChat ?? true,
      page: async () => ('page' in o ? o.page : '<html>'),
      version: '1.2.3',
      update: () => void calls.push('update'),
      up: async () => void calls.push('up'),
      start: async s => {
        starts.push({ local: s.local })
        if (o.fail) throw new Error(o.fail)
        if (o.replacing) s.replacing({ pid: o.replacing })
        return web
      },
      bind: async start => {
        const w = await start()
        return w && { web: w, fresh: o.fresh ?? true }
      },
      copy: async text => void copied.push(text),
      open: async url => void opened.push(url),
      log: () => undefined,
    })
  return { run, calls, sent, starts, infos, warnings, copied, opened }
}

test('T-2023: bind from the chat asks nothing, starts for Wi-Fi too, and posts every link on its own line in the chat, with the warning', async () => {
  const f = fakes()
  await f.run()
  expect(f.calls).toEqual(['up'])
  expect(f.starts).toEqual([{ local: false }])
  expect(f.sent).toEqual([{ op: 'note', text: BOUND_FRESH, links: URLS, after: WARNING }])
  expect(f.infos).toEqual([])
  expect(f.warnings).toEqual([])
})

test('T-2023: from the command palette it asks nothing either; a bound board again and a replaced /symcc-web go in the same chat note', async () => {
  const f = fakes({ fromChat: false, fresh: false, replacing: 4242, urls: [URLS[0]!] })
  await f.run()
  expect(f.calls).toEqual(['up'])
  expect(f.starts).toEqual([{ local: false }])
  expect(f.sent).toEqual([{ op: 'note', text: BOUND_AGAIN, links: [URLS[0]!], after: `${WARNING}\n\nReplaced the web board /symcc-web started (pid 4242) with this window's.` }])
  expect(f.infos).toEqual([])
})

test('T-2023: a symcc with no web board, or a bind that fails, warns and says it in the chat too when bind came from there', async () => {
  const none = fakes({ page: undefined })
  await none.run()
  expect(none.starts).toEqual([])
  expect(none.warnings).toEqual(['symcc: the symcc in use (1.2.3) has no web board; update it.'])
  expect(none.sent).toEqual([{ op: 'note', text: 'symcc: the symcc in use (1.2.3) has no web board; update it.' }])
  const failed = fakes({ fail: 'port in use' })
  await failed.run()
  expect(failed.warnings).toEqual(["symcc couldn't open this chat on the web: port in use"])
  expect(failed.sent).toEqual([{ op: 'note', text: "symcc couldn't open this chat on the web: port in use" }])
  const palette = fakes({ fail: 'port in use', fromChat: false })
  await palette.run()
  expect(palette.warnings.length).toBe(1)
  expect(palette.sent).toEqual([])
  // after a failure the next bind still works
  const next = fakes()
  await next.run()
  expect(next.sent.length).toBe(1)
})

test('T-2023: a serve from before note lines gets the links in a notification, one per line, with Copy and Open', async () => {
  const f = fakes({ notes: false, pick: 'Copy' })
  await f.run()
  expect(f.sent).toEqual([])
  expect(f.infos).toEqual([[BOUND_FRESH, ...URLS, WARNING].join('\n')])
  expect(f.copied).toEqual([URLS.join('\n')])
  const o = fakes({ notes: false, pick: 'Open' })
  await o.run()
  expect(o.opened).toEqual([URLS[0]!])
})
