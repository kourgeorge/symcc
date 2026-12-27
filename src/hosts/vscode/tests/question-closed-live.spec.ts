// T-2064: a question closed in another window (answered on its board) leaves the running VS Code panel at once, with no
// Reload Window: the driving session draws another window's board change on its 2 s board watch.
import { test, expect } from 'bun:test'
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { openCursorSession } from '../session'
import type { PanelView } from '../protocol'
import { statusOf } from '../board'
import { SLOW_MS, SLOW_TEST_MS, fakeSdk, until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

/** Every place the panel offers a question as open: Needs you, the chat's open cards and pinned dock, the counts, the status bar. */
function offersOpen(v: PanelView, id: string): string[] {
  const out: string[] = []
  if (v.needs.some(n => n.id === id)) out.push('needs')
  // an ask with no said is open: the chat's card has buttons and the dock pins it (question-dock.tsx openAsks)
  if ((v.asks ?? []).some(a => a.need.id === id && a.said === undefined)) out.push('chat asks')
  if (v.counts.needs > 0) out.push('count')
  if (statusOf(v).needs > 0) out.push('status')
  return out
}

test('a question answered in another window leaves every surface of the live panel without a reload', async () => {
  const repo = await mkdtemp('/tmp/symcc-question-closed-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'none' }))
  let last: PanelView | undefined
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'question-closed', onView: v => void (last = v) })
  try {
    await s.command('symcc-init')
    for (const scout of ['org-mem-review', 'org-reflection']) await s.command('symcc-scout', `${scout} pause`)
    const added = await s.tool('question', { action: 'add', text: '15 tasks merged since 0.7.29. Release a new version?', options: ['Yes', 'Not yet'] })
    const id = /Q-\d+/.exec(added)?.[0] ?? ''
    expect(id).toMatch(/^Q-\d+$/)
    await until(() => !!last && offersOpen(last, id).includes('chat asks') && offersOpen(last, id).includes('needs'), SLOW_MS, 'the open question on the panel')

    // another window answers it on its board: it writes board.json itself, this session hears nothing
    const file = `${repo}/.symcc/board.json`
    const b = JSON.parse(await readFile(file, 'utf8')) as { questions: Record<string, unknown>[] }
    b.questions = b.questions.map(q => (q.id === id ? { ...q, answer: 'Not yet', answered_at: new Date().toISOString(), answered_by: 'board' } : q))
    await writeFile(`${file}.other`, JSON.stringify(b, null, 2))
    await rename(`${file}.other`, file)

    await until(() => !!last && offersOpen(last, id).length === 0, SLOW_MS, `${id} gone from every surface`)
    expect(offersOpen(last!, id)).toEqual([])
    // a file caught mid-write (cut short) is not drawn, and the watch reports nothing (no "broken" copy, toast or lead
    // message): the next look draws the whole file
    const whole = await readFile(file, 'utf8')
    await writeFile(file, whole.slice(0, Math.floor(whole.length / 2)))
    await new Promise(r => setTimeout(r, 3_000))
    expect((await readdir(`${repo}/.symcc`)).filter(n => n.includes('.broken-'))).toEqual([])
    await writeFile(`${file}.other`, whole)
    await rename(`${file}.other`, file)
    // the panel keeps following: a second change in another window is drawn too
    const later = await s.tool('question', { action: 'add', text: 'Another question?', options: ['Yes', 'No'] })
    const id2 = /Q-\d+/.exec(later)?.[0] ?? ''
    await until(() => !!last && offersOpen(last, id2).includes('needs'), SLOW_MS, 'the second question on the panel')
    const b2 = JSON.parse(await readFile(file, 'utf8')) as { questions: Record<string, unknown>[] }
    b2.questions = b2.questions.map(q => (q.id === id2 ? { ...q, dropped: true, answered_at: new Date().toISOString() } : q))
    await writeFile(`${file}.other`, JSON.stringify(b2, null, 2))
    await rename(`${file}.other`, file)
    await until(() => !!last && offersOpen(last, id2).length === 0, SLOW_MS, `${id2} gone from every surface`)
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, SLOW_TEST_MS)
