// T-2076: on the web board a file's diff opens as text. A web tab has no editor diff, so the board (../board.ts) answers a
// worktree page's file click (`worktree` action `file`) and a done task's Changes file (`diff-ref`) with show-text,
// language 'diff', holding that file's unified diff: the worktree's own diff text (cut to the file), and the engine's
// per-file merged diff (/symcc-task T-n diff <file>). From VS Code's webview (no web mark) the editor's own diff still opens.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { filePatch, openBoard } from '../board'
import type { EditorAction } from '../contract'
import type { ToWebview } from '../protocol'
import { CURSOR_FEATURES, openCursorSession, type CursorSession } from '../session'
import { fakeSdk } from './fake-sdk'
import { load, locked, saveBoard } from '../../../engine/app/store'
import { publish, type BoardTask } from '../../../engine/engine'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

const dirs: string[] = []
const sessions: CursorSession[] = []
afterAll(async () => {
  for (const s of sessions) await s.close()
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

type ShowText = Extract<EditorAction, { do: 'show-text' }>

test('T-2076: from a web tab, a worktree file and a done task\'s Changes file each open as a diff text of that file only; from VS Code the editor\'s diff opens', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'symcc-web-diff-'))
  dirs.push(repo)
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.symcc/\n')
  await writeFile(join(repo, 'a.txt'), 'one\ntwo\nthree\n')
  await writeFile(join(repo, 'b.txt'), 'bee\n')
  await writeFile(join(repo, 'gone.txt'), 'soon gone\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')

  const s = await openCursorSession({ root: repo, sdk: fakeSdk(async () => ({ status: 'finished', result: 'ok' })), pluginRoot: PLUGIN_ROOT, sessionId: 'web-diff', features: CURSOR_FEATURES })
  sessions.push(s)
  await s.command('symcc-init')
  await s.tool('add', { title: 'Tidy files', details: 'Done when: x.', why: 'a test', origin_by: 'owner' })
  // T-1's merged commit: a.txt edited, b.txt edited, new.txt added
  await writeFile(join(repo, 'a.txt'), 'one\nTWO\nthree\n')
  await writeFile(join(repo, 'b.txt'), 'bee\nsting\n')
  await writeFile(join(repo, 'new.txt'), 'fresh\n')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '--no-verify', '-qm', 'T-1: Tidy files\n\nSymcc-Task: T-1')
  const merged = (await git(repo, 'rev-parse', 'HEAD')).stdout.trim()
  await locked(s.host, async () => {
    const b = await load(s.host)
    const t = b.tasks.find(x => x.id === 'T-1')! as BoardTask
    Object.assign(t, { status: 'done', merged })
    await saveBoard(s.host, b)
  })
  await publish(s.host, await load(s.host))
  // the project folder's changes not committed yet: a.txt and b.txt edited, gone.txt deleted
  await writeFile(join(repo, 'a.txt'), 'one\nTWO\nthree\nfour\n')
  await writeFile(join(repo, 'b.txt'), 'BEE\nsting\n')
  await unlink(join(repo, 'gone.txt'))

  const editor: EditorAction[] = []
  const panel: ToWebview[] = []
  const b = openBoard({ session: () => s, root: repo, agents: 'cursor', choices: [], proxy: '', toWebview: m => void panel.push(m), editor: a => void editor.push(a) })
  let id = 0
  const ask = async (m: Record<string, unknown>, web: boolean) => {
    const n = ++id
    editor.length = 0
    await b.fromWebview({ ...m, id: n } as never, 'panel', { web })
    return { reply: panel.find(x => x.type === 'reply' && x.id === n) as { ok: boolean; text: string } | undefined, sent: [...editor] }
  }
  const texts = (sent: EditorAction[]) => sent.filter((a): a is ShowText => a.do === 'show-text')
  const main = (await s.worktrees.list()).find(w => w.kind === 'main')!
  expect(main.files.map(f => f.file).sort()).toEqual(['a.txt', 'b.txt', 'gone.txt'])

  // web: a worktree file is that file's part of the folder's diff, @@ lines and all, no other file's
  const w1 = await ask({ type: 'worktree', path: main.path, action: 'file', file: 'b.txt' }, true)
  expect(w1.reply?.ok).toBe(true)
  const [wt] = texts(w1.sent)
  expect(wt?.language).toBe('diff')
  expect(wt!.content.startsWith('diff --git a/b.txt b/b.txt\n')).toBe(true)
  expect(wt!.content).toContain('@@ -1,2 +1,2 @@')
  expect(wt!.content).toContain('-bee\n+BEE')
  expect(wt!.content).not.toContain('a.txt')
  // a deleted file too
  const [gone] = texts((await ask({ type: 'worktree', path: main.path, action: 'file', file: 'gone.txt' }, true)).sent)
  expect(gone!.content).toContain('-soon gone')
  // a file with no change git shows answers in words, opens nothing; the next ask still works
  const none = await ask({ type: 'worktree', path: main.path, action: 'file', file: 'new.txt' }, true)
  expect({ ok: none.reply?.ok, text: none.reply?.text }).toEqual({ ok: false, text: 'There are no changes git can show for new.txt in ' + main.path.split('/').at(-1) + '.' })
  expect(none.sent).toEqual([])

  // web: a done task's Changes file is the engine's merged diff of that file
  // the session takes the published board in a moment (under load, after an earlier draw's): wait for T-1 done there
  let d1 = await ask({ type: 'diff-ref', task: 'T-1', file: 'a.txt' }, true)
  for (let i = 0; i < 100 && d1.reply?.text === 'T-1 has no merged change to show'; i++) {
    await new Promise(r => setTimeout(r, 100))
    await publish(s.host, await load(s.host))
    d1 = await ask({ type: 'diff-ref', task: 'T-1', file: 'a.txt' }, true)
  }
  expect({ ok: d1.reply?.ok, text: d1.reply?.text }).toEqual({ ok: true, text: '' })
  const [dt] = texts(d1.sent)
  expect(dt?.language).toBe('diff')
  expect(dt!.content).toContain('@@ -1,3 +1,3 @@')
  expect(dt!.content).toContain('-two\n+TWO')
  expect(dt!.content).not.toContain('sting')
  expect(dt!.content).not.toContain('four') // the merge's change, not the folder's
  // All files: each file's diff in one text
  const [all] = texts((await ask({ type: 'diff-ref', task: 'T-1' }, true)).sent)
  expect(all!.language).toBe('diff')
  for (const line of ['+TWO', '+sting', '+fresh']) expect(all!.content).toContain(line)
  expect(all!.content.split('\n').filter(l => l.startsWith('@@')).length).toBe(3)

  // VS Code's webview (no web mark): the editor's own diffs, no text
  const v1 = await ask({ type: 'worktree', path: main.path, action: 'file', file: 'b.txt' }, false)
  expect(v1.sent.map(a => a.do)).toEqual(['diff'])
  const v2 = await ask({ type: 'diff-ref', task: 'T-1', file: 'a.txt' }, false)
  expect(v2.sent.map(a => a.do)).toEqual(['diff-ref'])
}, 60_000)

test('T-2076: filePatch cuts one file out of a diff: exact names first, a rename by its new path, a quoted name, none', () => {
  const patch = [
    '# header',
    'diff --git a/x b/x',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    'diff --git a/y b/x',
    'similarity index 90%',
    'diff --git a/old.txt b/new.txt',
    'rename from old.txt',
    'rename to new.txt',
    'diff --git "a/\\303\\251.txt" "b/\\303\\251.txt"',
    '@@ -1 +1 @@',
    '',
  ].join('\n')
  expect(filePatch(patch, 'x')).toBe('diff --git a/x b/x\n@@ -1 +1 @@\n-1\n+2\n')
  expect(filePatch(patch, 'new.txt')).toBe('diff --git a/old.txt b/new.txt\nrename from old.txt\nrename to new.txt\n')
  expect(filePatch(patch, '"\\303\\251.txt"')).toBe('diff --git "a/\\303\\251.txt" "b/\\303\\251.txt"\n@@ -1 +1 @@\n')
  expect(filePatch(patch, 'nope')).toBe('')
  expect(filePatch('', 'x')).toBe('')
})
