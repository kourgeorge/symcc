// T-1595: a scout page's Results line reads the archive files only when their size or mtime changed.
import { expect } from 'claude-code/testing'
import type { SymccTask } from '../types'
import { loadScoutResults } from '../engine/app/scouts'
import { findArchived } from '../engine/app/archive'
import { S } from '../engine/app/state'
import { fakeHost, memoryFs } from './fake-host'
import { test } from './reset'

const ROOT = '/repo'
const ARCHIVE = `${ROOT}/.symcc/archive.json`
const NOW = Date.parse('2026-11-13T12:00:00Z')

function task(id: string): SymccTask {
  const at = new Date(NOW - 60_000).toISOString()
  return { id, title: id, details: '', files: [], status: 'done', note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, origin: { by: 'scout', scout: 'bugs', why: '', at }, created_at: at, updated_at: at }
}
const archiveText = (...ids: string[]) => JSON.stringify({ version: 1, tasks: ids.map(task) })

function world(text: string) {
  const files = new Map<string, string>([[ARCHIVE, text]])
  const mtimes = new Map<string, number>()
  const reads: string[] = []
  const fs = memoryFs(files, p => mtimes.get(p) ?? 0)
  const host = fakeHost({ fs: { ...fs, read: async p => (reads.push(p), fs.read(p)) } })
  S.root = ROOT
  return { host: host.host, files, mtimes, archiveReads: () => reads.filter(p => p === ARCHIVE).length }
}

const allLine = async (w: ReturnType<typeof world>, tasks: SymccTask[] = []) => (await loadScoutResults(w.host, ['bugs'], tasks, NOW)).bugs!.split('\n')[1]!

test('T-1595: the archive is read once while its file stays the same, again after it changes', async () => {
  const w = world(archiveText('T-1', 'T-2'))
  expect(await allLine(w)).toContain('in all: 2 tasks')
  expect(await allLine(w)).toContain('in all: 2 tasks')
  expect(w.archiveReads()).toBe(1)
  // the board's own tasks are fresh every call
  expect(await allLine(w, [task('T-9')])).toContain('in all: 3 tasks')
  expect(w.archiveReads()).toBe(1)
  // a new text (new size): read again, and the new task counts
  w.files.set(ARCHIVE, archiveText('T-1', 'T-2', 'T-3'))
  expect(await allLine(w)).toContain('in all: 3 tasks')
  expect(w.archiveReads()).toBe(2)
  // same size, new mtime: read again
  w.files.set(ARCHIVE, archiveText('T-1', 'T-2', 'T-4'))
  w.mtimes.set(ARCHIVE, 5)
  expect(await allLine(w)).toContain('in all: 3 tasks')
  expect(w.archiveReads()).toBe(3)
})

test('T-1595: a broken archive file counts as an empty archive', async () => {
  const w = world(archiveText('T-1', 'T-2'))
  expect(await allLine(w)).toContain('in all: 2 tasks')
  w.files.set(ARCHIVE, '{ not json')
  expect(await allLine(w)).toContain('in all: no tasks')
  expect(await allLine(w, [task('T-9')])).toContain('in all: 1 task')
})

test('T-1649: findArchived reads the archive once, again after it is rewritten, and never caches a broken one', async () => {
  const w = world(archiveText('T-1', 'T-2'))
  expect((await findArchived(w.host, 'T-1'))?.id).toBe('T-1')
  expect((await findArchived(w.host, 'T-2'))?.id).toBe('T-2')
  expect(w.archiveReads()).toBe(1)
  w.files.set(ARCHIVE, archiveText('T-1', 'T-2', 'T-3'))
  expect((await findArchived(w.host, 'T-3'))?.id).toBe('T-3')
  expect(w.archiveReads()).toBe(2)
  w.files.set(ARCHIVE, '{ not json')
  expect((await findArchived(w.host, 'T-1'))?.id).toBe(undefined)
  expect((await findArchived(w.host, 'T-1'))?.id).toBe(undefined)
  expect(w.archiveReads()).toBe(4)
})
