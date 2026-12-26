// T-1953: a done task's page shows the files its merge changed (core's Changes section, read with engine's
// mergedChanges from git), and opens them in VS Code's own diff: one file side by side, or all of them.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { nodeHost, runCommand } from '../../node/host'
import { S, mergedChanges, type BoardTask } from '../../../engine/engine'
import { resetMergedChanges } from '../../../engine/app/changes'
import { mergedDiffRef } from '../session'
import { MERGED_HINT, panelView } from '../view'
import { openBoard, type BoardSession } from '../board'
import { projectWorktrees } from '../worktrees'
import type { EditorAction } from '../contract'

const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const head = async (repo: string) => (await git(repo, 'rev-parse', 'HEAD')).stdout.trim()
const at = '2026-12-25T10:00:00.000Z'
const doneTask = (merged: string, more: Partial<BoardTask> = {}) =>
  ({ id: 'T-7', title: 'Tidy files', details: '', files: [], status: 'done', note: '', priority: 1, after: [], attempts: 1, timeline: [], branch: null, created_at: at, updated_at: at, merged, ...more }) as BoardTask

/** A repo with main's first commit and task T-7's merged commit: a.txt edited, add.txt added, del.txt deleted, old.txt renamed. */
async function repoWithTask() {
  const repo = await mkdtemp(join(tmpdir(), 'symcc-t1953-'))
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, 'a.txt'), 'one\ntwo\nthree\n')
  await writeFile(join(repo, 'del.txt'), 'gone\nsoon\n')
  await writeFile(join(repo, 'old.txt'), 'a long enough line to be found again\nand another one\nand a third one\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const before = await head(repo)
  await writeFile(join(repo, 'a.txt'), 'one\nTWO\nthree\nfour\n')
  await writeFile(join(repo, 'add.txt'), 'new\n')
  await unlink(join(repo, 'del.txt'))
  await git(repo, 'mv', 'old.txt', 'new.txt')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '--no-verify', '-qm', 'T-7: Tidy files\n\nSymcc-Task: T-7')
  const merged = await head(repo)
  const was = S.root
  S.root = repo
  resetMergedChanges()
  const host = nodeHost({ root: repo, agents: {} as never, say: () => undefined })
  return { repo, before, merged, host, done: () => ((S.root = was), rm(repo, { recursive: true, force: true })) }
}

const pageOf = (v: ReturnType<typeof panelView>, id: string) => [...v.tasks, ...(v.doneDays ?? []).flatMap(d => d.tasks)].find(t => t.id === id)
const failure = (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message)

test('T-1953: a done task with commits gets a Changes section: its files with +added -removed, from git', async () => {
  const w = await repoWithTask()
  try {
    const t = doneTask(w.merged)
    const merged = { 'T-7': await mergedChanges(w.host, t, { editor: true }) }
    const page = pageOf(panelView({ tasks: [t], mode: 'auto' } as never, { project: 'p', dir: '.symcc', nowMs: Date.parse(at), merged }), 'T-7')!
    expect(page.changes?.title).toBe(`Changes (5 files, merged ${w.merged.slice(0, 7)})`)
    const rows = Object.fromEntries(page.changes!.rows.map(r => [r.file, r.segs.map(s => s.text).join('').replace(/\s+/g, ' ').trim()]))
    expect(rows).toEqual({ 'a.txt': 'a.txt +2 -1', 'add.txt': 'add.txt +1 -0', 'del.txt': 'del.txt +0 -2', 'new.txt': 'new.txt +3 -0', 'old.txt': 'old.txt +0 -3' })
    // +N green, -N red, as Claude Code's rows
    const a = page.changes!.rows.find(r => r.file === 'a.txt')!.segs
    expect(a.find(s => s.text.trim() === '+2')?.color).toBe('success')
    expect(a.find(s => s.text.trim() === '-1')?.color).toBe('error')
    expect(page.changes!.hint).toBe(MERGED_HINT)
    expect(page.changes!.gone).toBeUndefined()
    // a page the view has no read for yet asks for it; an investigation, an errand and a task with no merge get none
    expect(pageOf(panelView({ tasks: [t], mode: 'auto' } as never, { project: 'p', dir: '.symcc', nowMs: Date.parse(at), merged: {} }), 'T-7')!.changes?.unread).toBe(true)
    for (const other of [doneTask(w.merged, { kind: 'investigation' }), doneTask(w.merged, { kind: 'errand' }), doneTask('', { merged: undefined })]) {
      const v = panelView({ tasks: [other], mode: 'auto' } as never, { project: 'p', dir: '.symcc', nowMs: Date.parse(at), merged: {} })
      expect(pageOf(v, 'T-7')!.changes).toBeUndefined()
    }
  } finally {
    await w.done()
  }
}, 60_000)

test('T-1953: a file opens with the refs before and after the merge: added, deleted and renamed files; All files lists each once', async () => {
  const w = await repoWithTask()
  try {
    const t = doneTask(w.merged)
    const one = async (file: string) => (await mergedDiffRef(w.host, t, 'T-7', w.repo, file)).files
    const ref = await mergedDiffRef(w.host, t, 'T-7', w.repo, 'a.txt')
    expect({ repo: ref.repo, before: ref.before, after: ref.after }).toEqual({ repo: w.repo, before: w.before, after: w.merged })
    expect(ref.files).toEqual([{ path: 'a.txt', status: 'modified' }])
    expect(await one('add.txt')).toEqual([{ path: 'add.txt', status: 'added' }])
    expect(await one('del.txt')).toEqual([{ path: 'del.txt', status: 'deleted' }])
    // a rename pairs up (git diff -M), from either of its rows
    expect(await one('new.txt')).toEqual([{ path: 'new.txt', old: 'old.txt', status: 'renamed' }])
    expect(await one('old.txt')).toEqual([{ path: 'new.txt', old: 'old.txt', status: 'renamed' }])
    const all = await mergedDiffRef(w.host, t, 'T-7', w.repo)
    expect(all.files.map(f => f.path).sort()).toEqual(['a.txt', 'add.txt', 'del.txt', 'new.txt'])
    expect(await failure(mergedDiffRef(w.host, t, 'T-7', w.repo, 'nope.txt'))).toBe("nope.txt isn't one of T-7's files")

    // the board sends the editor the diff-ref action: one file, or all of them
    const editor: EditorAction[] = []
    const session = { view: () => ({}), diffRef: (task: string, file?: string) => mergedDiffRef(w.host, t, task, w.repo, file), mergedRead: async () => undefined } as unknown as BoardSession
    const b = openBoard({ session: () => session, root: w.repo, agents: 'cursor', choices: [], proxy: '', toWebview: () => undefined, editor: a => void editor.push(a) })
    await b.fromWebview({ type: 'diff-ref', id: 1, task: 'T-7', file: 'del.txt' }, 'panel')
    await b.fromWebview({ type: 'diff-ref', id: 2, task: 'T-7' }, 'panel')
    expect(editor).toEqual([
      { do: 'diff-ref', repo: w.repo, before: w.before, after: w.merged, title: `T-7 (merged ${w.merged.slice(0, 7)})`, files: [{ path: 'del.txt', status: 'deleted' }] },
      { do: 'diff-ref', repo: w.repo, before: w.before, after: w.merged, title: `T-7 (merged ${w.merged.slice(0, 7)})`, files: all.files, all: true },
    ])
  } finally {
    await w.done()
  }
}, 60_000)

test("T-1953: a done task whose commits git no longer has shows one dim line, no files, and opens nothing", async () => {
  const w = await repoWithTask()
  try {
    const t = doneTask('f'.repeat(40))
    const merged = { 'T-7': await mergedChanges(w.host, t, { editor: true }) }
    const changes = pageOf(panelView({ tasks: [t], mode: 'auto' } as never, { project: 'p', dir: '.symcc', nowMs: Date.parse(at), merged }), 'T-7')!.changes
    expect(changes).toEqual({ title: 'Changes', rows: [], hint: '', note: 'its commits are no longer in this repo', gone: true })
    expect(await failure(mergedDiffRef(w.host, t, 'T-7', w.repo))).toBe("T-7's commits are no longer in this repo")
  } finally {
    await w.done()
  }
}, 60_000)

test('T-1953: a merged file whose name starts with a dash opens: git reads <ref>:<file> as one word', async () => {
  const w = await repoWithTask()
  try {
    await writeFile(join(w.repo, '-dash.txt'), 'dashed\n')
    await git(w.repo, 'add', '--', '-dash.txt')
    await git(w.repo, 'commit', '--no-verify', '-qm', 'T-7: dash')
    const sha = await head(w.repo)
    const wt = projectWorktrees(w.host, w.repo, () => [], () => 'main')
    expect(await wt.show(w.repo, sha, '-dash.txt')).toBe('dashed\n')
    expect(await wt.show(w.repo, w.before, '-dash.txt')).toBe('')
    expect(await failure(wt.show(w.repo, sha, 'a\0b'))).toBe('no such file')
  } finally {
    await w.done()
  }
}, 60_000)
