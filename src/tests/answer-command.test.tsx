// T-1967: Claude Code registers /symcc-answer from the shared COMMANDS() list, and the typed command answers a waiting
// task and a question for you.
import { expect, mock } from 'claude-code/testing'
import { test } from './reset'
import type { On } from 'claude-code'
import { inProject } from './project'
import { ran, slash } from './fakes'
import { askShape } from './ask-shape'
import { emptyBoard, readBoard, addQuestion } from '../engine/board'

const BOARD = '/proj/.symcc/board.json'
const VIEW = { view: { shape: 'view-1', value: { tasks: [], working: [], scouts: [], mode: 'paused' } }, tab: 'tasks' }

const task = (id: string, status: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, details: '', files: [], status, note: '', priority: 0, after: [], attempts: 0, timeline: [], branch: null, created_at: '', updated_at: '', origin: { by: 'owner', why: 'x', at: '' }, merge_into: 'main', ...askShape(extra) })

/** A paused board in memory with T-1 waiting on a question and Q-1 for the owner; safeWrite's temp file, mv and the lock work on it. */
function world(on: On) {
  const [b] = addQuestion({ ...emptyBoard(), mode: 'paused', tasks: [task('T-1', 'waiting', 'Add search', { question: 'Which database?' })] } as never, 'Add a scout?', ['yes', 'no'], '2026-11-18T10:00:00.000Z')
  const files: Record<string, string> = { [BOARD]: JSON.stringify(b) }
  const mine = (p: string) => p.startsWith('/proj/.symcc/board')
  const written = new Set<string>()
  on('state.set', (_, e, next) => (written.add(e.key), next(e)))
  on('state.get', (_, e, next) => (written.has(e.key) ? next(e) : e.key in VIEW ? { value: { value: VIEW[e.key as keyof typeof VIEW], version: 1 } } : next(e)))
  on('fs.exists', async (_, e, next) => (mine(e.path) ? { value: e.path in files } : await Promise.resolve(next(e)).catch(() => ({ value: false }))))
  on('fs.read', (_, e, next) => {
    if (!mine(e.path)) return next(e)
    if (!(e.path in files)) throw new Error('no file')
    return { value: files[e.path]! }
  })
  on('fs.write', (_, e, next) => (mine(e.path) ? ((files[e.path] = String(e.text)), { value: undefined }) : next(e)))
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    const [from, to] = argv.slice(-2) as [string, string]
    if (argv[0] === 'ln' && mine(to)) {
      if (to in files) return { value: ran({ exitCode: 1, stderr: 'File exists' }) }
      files[to] = files[from] ?? ''
    }
    if (argv[0] === 'mv' && from in files) ((files[to] = files[from]!), delete files[from])
    if (argv[0] === 'rm') for (const p of argv.slice(1).filter(x => !x.startsWith('-'))) delete files[p]
    return { value: ran() }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('session.repo', () => ({ value: { root: '/proj' } }) as never)
  inProject(on)
  on('session.id', () => ({ value: 'me' }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  mock.clock(on, { now: 1_800_000_000_000 })
  return () => readBoard(files[BOARD] ?? null).board
}

test('T-1967: Claude Code has /symcc-answer from COMMANDS(); it answers a waiting task and a question for you', async ($, on) => {
  const board = world(on)
  await $.session.start({ cwd: '/proj' } as never)
  const run = async (args: string) => String((await $.command.run(slash('symcc-answer', args))).text)
  expect(await run('')).toContain('/symcc-answer T-5 <answer>')
  await run('T-1 postgres')
  const t1 = board().tasks.find(t => t.id === 'T-1')!
  expect(t1.status).not.toBe('waiting')
  expect(JSON.stringify(t1)).toContain('postgres')
  expect(await run('Q-1 yes')).toContain('Q-1 answered: yes')
  expect(board().questions?.[0]?.answered_at).toBeTruthy()
})
