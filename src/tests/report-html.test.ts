// T-1972: a worker's report (.symcc/reports/T-n-try-N.md) as one formatted, self-contained page, opened by
// /symcc-task T-n report [N] in every client and named by the lead's board tool view "report".
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { type Board, addTask, emptyBoard, patchTask, parseCommand } from '../engine/board'
import { S, leadQueue, meanwhile } from '../engine/app/state'
import { saveBoard } from '../engine/app/store'
import { runCommand } from '../engine/app/symcc'
import { runTool } from '../engine/app/tools'
import { reportHtml, reportHtmlFile } from '../engine/core/report-html'
import { scoutToolRefusal } from '../engine/core/scouts'
import { fakeHost, memoryFs } from './fake-host'

const ROOT = '/repo'
const ISO = '2026-11-13T00:00:00.000Z'
const MD = [
  '## What I found',
  '',
  'The **cache** is *stale* and `load()` reads it.',
  '',
  '| File | Lines |',
  '|---|---:|',
  '| a.ts | 12 |',
  '',
  '- first',
  '- second',
  '',
  '```ts',
  'const x = 1 < 2',
  '```',
  '',
  '<script>alert(1)</script>',
  '',
  '[bad](javascript:alert(1)) and [good](https://example.com/a_b)',
].join('\n')

test('T-1972: a report with a heading, a table, a list, code and a script tag becomes a page with the script escaped', () => {
  const html = reportHtml(MD, 'T-5 try 1: Look into it', '/repo/.symcc/reports/T-5-try-1.md')
  expect(html).toContain('<h2>What I found</h2>')
  expect(html).toContain('<strong>cache</strong>')
  expect(html).toContain('<em>stale</em>')
  expect(html).toContain('<code>load()</code>')
  expect(html).toContain('<table>')
  expect(html).toContain('<td>a.ts</td>')
  expect(html).toContain('<ul>')
  expect(html).toContain('<li>first</li>')
  expect(html).toContain('<pre')
  expect(html).toContain('const x = 1 &lt; 2')
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  expect(html).toContain('href="https://example.com/a_b"')
  expect(/javascript:/i.test(html.replace(/>[^<]*</g, '><'))).toBe(false)
  // one self-contained page: no script, no outside files
  expect(/<script/i.test(html)).toBe(false)
  expect(/<link[^>]*href/i.test(html)).toBe(false)
  expect(/src="/i.test(html)).toBe(false)
  expect(html).toContain('<title>T-5 try 1: Look into it</title>')
  expect(reportHtmlFile('.symcc/reports/T-5-try-2.md')).toBe('.symcc/reports/T-5-try-2.html')
})

/** The fake Host: every command it runs is kept; `uname` says macOS, so the open path runs `open <file>`. */
function world(mtimes = new Map<string, number>()) {
  const files = new Map<string, string>()
  const ran: string[][] = []
  const w = { files, ran, mtimes, opens: 'ok' as 'ok' | 'fail' | 'throw', host: undefined as unknown as ReturnType<typeof fakeHost>['host'] }
  const { host } = fakeHost({
    run: async argv => {
      ran.push([...argv])
      const [cmd, ...rest] = argv
      const ok = { exitCode: 0, stdout: '', stderr: '' }
      const fail = { exitCode: 1, stdout: '', stderr: '' }
      // the board save's lock and rename (as task-commands.test.ts)
      if (cmd === 'ln') return files.has(rest[1]!) ? fail : (files.set(rest[1]!, files.get(rest[0]!)!), ok)
      if (cmd === 'mv') return files.has(rest[1]!) ? (files.set(rest[2]!, files.get(rest[1]!)!), files.delete(rest[1]!), ok) : fail
      if (cmd === 'rm') return rest.filter(x => !x.startsWith('-')).forEach(p => files.delete(p)), ok
      if (w.opens === 'fail') return fail
      if (w.opens === 'throw') throw new Error('no shell')
      return { ...ok, stdout: cmd === 'uname' ? 'Darwin\n' : '' }
    },
    fs: memoryFs(files, p => mtimes.get(p) ?? 0),
    agents: { spawn: async () => Promise.reject(new Error('no agents in this world')) },
  })
  S.root = ROOT
  S.writing = Promise.resolve()
  S.driving = false
  S.enabledNow = true
  leadQueue.splice(0)
  meanwhile.splice(0)
  w.host = host
  return w
}

/** T-1 has reports of try 1 and try 2; T-2 has none. */
async function seed(w: ReturnType<typeof world>): Promise<Board> {
  let b = emptyBoard()
  for (const title of ['Look into it', 'Not yet']) b = addTask(b, { origin: { why: 'a test' }, title, files: ['src/'], merge_into: 'main' }, ISO)[0]
  b = patchTask(b, 'T-1', {
    status: 'review',
    attempts: 2,
    runs: [
      { started: ISO, ended: ISO, report: '.symcc/reports/T-1-try-1.md' },
      { started: ISO, ended: ISO, report: '.symcc/reports/T-1-try-2.md' },
    ],
  } as never, ISO)
  await saveBoard(w.host, b)
  w.files.set(`${ROOT}/.symcc/reports/T-1-try-1.md`, '## Try one\n\nold answer')
  w.files.set(`${ROOT}/.symcc/reports/T-1-try-2.md`, '## Try two\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  return b
}

/** What /symcc-task answers, as text. */
const task = async (w: ReturnType<typeof world>, args: string) => {
  const r = await runCommand(w.host, 'symcc-task', args)
  return typeof r === 'string' ? r : (r as { text: string }).text
}
const opened = (w: ReturnType<typeof world>) => w.ran.filter(a => a[0] === 'open').map(a => a[1])

test('T-1972: /symcc-task T-n report [N] is parsed; a wrong one gives the usage line', () => {
  expect(parseCommand('symcc-task', 'T-5 report')).toEqual({ kind: 'report', id: 'T-5' })
  expect(parseCommand('symcc-task', 't5 REPORT 2')).toEqual({ kind: 'report', id: 'T-5', try: 2 })
  expect(parseCommand('symcc-task', 'T-5 report try-3')).toEqual({ kind: 'report', id: 'T-5', try: 3 })
  for (const bad of ['T-5 report x', 'T-5 report 0', 'T-5 report 1 2']) expect(parseCommand('symcc-task', bad)).toMatchObject({ kind: 'bad', message: expect.stringContaining('report [N]') })
})

test('T-1972: /symcc-task T-n report writes the latest try as a page and opens it; a named try, a missing one, no report', async () => {
  const w = world()
  await seed(w)
  const page2 = `${ROOT}/.symcc/reports/T-1-try-2.html`
  const said = await task(w, 'T-1 report')
  expect(said).toContain(page2)
  expect(said).toContain('opened in your browser')
  expect(w.files.get(page2)).toContain('<h2>Try two</h2>')
  expect(w.files.get(page2)).toContain('<table>')
  expect(opened(w)).toEqual([page2])

  const page1 = `${ROOT}/.symcc/reports/T-1-try-1.html`
  expect(await task(w, 'T-1 report 1')).toContain(page1)
  expect(w.files.get(page1)).toContain('<h2>Try one</h2>')
  expect(opened(w)).toEqual([page2, page1])

  expect(await task(w, 'T-1 report 7')).toContain('T-1 has no report of try 7. Its reports: try 1, try 2.')
  expect(await task(w, 'T-2 report')).toContain('T-2 has no report yet')
  expect(await task(w, 'T-9 report')).toContain('T-9 is not on the board.')
  expect(opened(w)).toEqual([page2, page1])
})

test('T-1972: where nothing opens it answers the full path; the page is rewritten only when the report is newer', async () => {
  const w = world()
  await seed(w)
  const page = `${ROOT}/.symcc/reports/T-1-try-2.html`
  const md = `${ROOT}/.symcc/reports/T-1-try-2.md`
  w.opens = 'fail'
  const said = await task(w, 'T-1 report')
  expect(said).toContain(page)
  expect(said).toContain('open it in your browser')
  // a page newer than its report is kept; a newer report rewrites it
  w.files.set(page, 'kept')
  w.mtimes.set(page, 20)
  w.mtimes.set(md, 10)
  await task(w, 'T-1 report')
  expect(w.files.get(page)).toBe('kept')
  w.mtimes.set(md, 30)
  await task(w, 'T-1 report')
  expect(w.files.get(page)).toContain('<h2>Try two</h2>')
  // a host whose run throws still answers, and the next call works
  w.opens = 'throw'
  expect(await task(w, 'T-1 report')).toContain(page)
  expect(await task(w, 'T-1 report 1')).toContain(`${ROOT}/.symcc/reports/T-1-try-1.html`)
})

test('T-1972: the lead\'s board tool view report answers the page path without opening it; scouts are refused', async () => {
  const w = world()
  await seed(w)
  const said = await runTool(w.host, 'board', { view: 'report', task: 'T-1', try: 1 })
  expect(said.split('\n')[0]).toBe(`${ROOT}/.symcc/reports/T-1-try-1.html`)
  expect(opened(w)).toEqual([])
  expect(await runTool(w.host, 'board', { view: 'report', task: 'T-2' })).toContain('T-2 has no report yet')
  await expect(runTool(w.host, 'board', { view: 'report' })).rejects.toThrow()
  for (const who of ['scout', 'checker'] as const) expect(scoutToolRefusal('board', 'symcc', { view: 'report', task: 'T-1' }, who)).toContain('only for the lead')
})
