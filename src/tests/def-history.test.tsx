// T-1496: every change the roles or kinds tool makes is committed in that folder's own git repo (.symcc/roles, .symcc/kinds).
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost } from './fake-host'
import { entry } from './fakes'
import { S } from '../engine/app/state'
import { runTool } from '../engine/app/tools'
import { resetDefGitWarned } from '../engine/app/def-files'
import { defCommitMessage } from '../engine/board'

const ROOT = '/proj'
const PLUGIN = '/plugin'

type Git = { args: string[]; cwd: string | undefined }

/** A fake $ whose git is recorded: `files` are the folder's files (name -> text), `gitDirs` the folders that have a .git. */
function setup(folder: 'roles' | 'kinds', files: Record<string, string> = {}, failGit = false) {
  const dir = `${ROOT}/.symcc/${folder}`
  const builtIn: Record<string, string> = { 'general.md': '---\ndescription: a plain worker\n---\n', 'tester.md': '---\ndescription: writes tests\n---\n- cover errors\n' }
  const gitDirs = new Set<string>()
  const gits: Git[] = []
  const toasts: string[] = []
  // what each commit saw in the folder when it was made
  const committed: { message: string; author: string; files: Record<string, string> }[] = []
  const where = (p: string): [Record<string, string>, string] | null => {
    if (p === dir) return [files, '']
    if (p.startsWith(`${dir}/`)) return [files, p.slice(dir.length + 1)]
    if (folder === 'roles' && p === `${PLUGIN}/src/roles`) return [builtIn, '']
    if (folder === 'roles' && p.startsWith(`${PLUGIN}/src/roles/`)) return [builtIn, p.slice(PLUGIN.length + 11)]
    return null
  }
  const $ = fakeHost({
    plugin: { root: PLUGIN },
    fs: {
      exists: async (p: string) => {
        if (p === `${dir}/.git`) return gitDirs.has(dir)
        const w = where(p)
        return !!w && (w[1] === '' || w[1] in w[0])
      },
      list: async (p: string) => {
        const w = where(p)
        if (!w || w[1] !== '') return []
        return [...Object.keys(w[0]).map(n => entry(n)), ...(p === dir && gitDirs.has(dir) ? [entry('.git', 'dir')] : [])]
      },
      read: async (p: string) => {
        const w = where(p)
        if (!w || !(w[1] in w[0])) throw new Error('no file')
        return w[0][w[1]]!
      },
      write: async (p: string, text: string) => {
        const w = where(p)
        if (w) w[0][w[1]] = String(text)
      },
    },
    run: async (argv: readonly string[], opts?: { cwd?: string }) => {
      if (argv[0] === 'rm') {
        const w = where(argv[argv.length - 1]!)
        if (w) delete w[0][w[1]]
      }
      if (argv[0] === 'git') {
        gits.push({ args: argv.slice(1), cwd: opts?.cwd })
        if (failGit) return { exitCode: 127, stdout: '', stderr: 'git: not found' }
        const rest = argv.slice(1)
        if (rest[0] === 'init') gitDirs.add(opts?.cwd ?? '')
        if (rest.includes('diff')) return { exitCode: 1, stdout: '', stderr: '' }
        if (rest.includes('commit')) {
          const at = rest.findIndex(a => a.startsWith('user.name='))
          committed.push({ message: rest[rest.indexOf('-m') + 1]!, author: rest[at]!.slice(10), files: { ...files } })
        }
      }
      return { exitCode: 0, stdout: '', stderr: '' }
    },
    ui: { refresh: () => undefined, toast: (t: unknown) => void toasts.push(String(t)), log: () => undefined, status: () => undefined },
    clock: { after: () => ({ cancel() {} }) },
  }).host
  S.root = ROOT
  S.roles = []
  resetDefGitWarned()
  return { $, files, gits, toasts, committed, dir }
}

/** the git commands that change something (init, add, commit): only these belong to the history */
const writes = (gits: Git[]) => gits.filter(g => ['init', 'add'].includes(g.args[0]!) || g.args.includes('commit'))

const call = async ($: unknown, tool: string, args: Record<string, unknown>) => String(await runTool($ as never, tool, args as never))

test('a roles edit makes the folder a git repo and commits as symcc with a message naming the role and action', async () => {
  const { $, files, gits, committed, dir } = setup('roles')
  expect(await call($, 'roles', { action: 'edit', name: 'tester', description: 'new text' })).toContain('saved role tester')
  expect(gits[0]).toEqual({ args: ['init', '-q', '-b', 'main'], cwd: dir })
  expect(writes(gits).every(g => g.cwd === dir)).toBe(true)
  expect(gits.some(g => g.args.join(' ') === 'add -A')).toBe(true)
  expect(committed.length).toBe(1)
  expect(committed[0]!.message).toBe('role tester: edit')
  expect(committed[0]!.author).toBe(S.N.author.name)
  expect(committed[0]!.files['tester.md']).toBe(files['tester.md'])
  expect(files['tester.md']).toContain('new text')
  // a second edit: the repo is there, so no init, and a second commit
  expect(await call($, 'roles', { action: 'edit', name: 'tester', description: 'newer text' })).toContain('saved role tester')
  expect(gits.filter(g => g.args[0] === 'init').length).toBe(1)
  expect(committed.map(c => c.message)).toEqual(['role tester: edit', 'role tester: edit'])
})

test('reset and remove commit the deletion', async () => {
  const { $, files, committed } = setup('roles', { 'tester.md': '---\ndescription: mine\n---\n', 'mobile.md': '---\ndescription: phones\n---\n' })
  expect(await call($, 'roles', { action: 'reset', name: 'tester' })).toContain('built-in role again')
  expect(await call($, 'roles', { action: 'remove', name: 'mobile' })).toContain('removed role mobile')
  expect(committed.map(c => c.message)).toEqual(['role tester: reset to built-in', 'role mobile: remove'])
  expect(committed[1]!.files['mobile.md']).toBe(undefined)
  expect(Object.keys(files)).toEqual([])
})

test('a kinds edit is committed in .symcc/kinds', async () => {
  const { $, gits, committed, dir } = setup('kinds')
  expect(await call($, 'kinds', { action: 'add', name: 'chore', description: 'small upkeep' })).toContain('added task type chore')
  expect(dir.endsWith('/.symcc/kinds')).toBe(true)
  expect(writes(gits).length).toBe(3)
  expect(writes(gits).every(g => g.cwd === dir)).toBe(true)
  expect(committed.map(c => c.message)).toEqual(['kind chore: add'])
})

test('when git fails the file is still written, the answer is ok and there is one toast', async () => {
  const { $, files, toasts } = setup('roles', {}, true)
  expect(await call($, 'roles', { action: 'edit', name: 'tester', description: 'new text' })).toContain('saved role tester')
  expect(files['tester.md']).toContain('new text')
  expect(await call($, 'roles', { action: 'edit', name: 'tester', description: 'again' })).toContain('saved role tester')
  expect(files['tester.md']).toContain('again')
  expect(toasts.filter(t => t.includes('git history')).length).toBe(1)
})

test('the roles list has no line for .git', async () => {
  const { $ } = setup('roles', { 'tester.md': '---\ndescription: mine\n---\n' })
  await call($, 'roles', { action: 'edit', name: 'tester', description: 'x' })
  expect(await call($, 'roles', {})).not.toContain('.git')
})

test('a secret in the name is hidden in the commit message', () => {
  expect(defCommitMessage('role', 'general', 'edit')).toBe('role general: edit')
  expect(defCommitMessage('role', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', 'edit')).toContain('[hidden]')
})

test('T-1499: a roles edit with a reason commits it in the message; without one the message is as before', async () => {
  const { $, committed } = setup('roles', { 'tester.md': '---\ndescription: mine\n---\n' })
  await call($, 'roles', { action: 'edit', name: 'tester', description: 'a', reason: 'from T-123: workers forgot the OpenCode side' })
  await call($, 'roles', { action: 'edit', name: 'tester', description: 'b' })
  expect(committed.map(c => c.message)).toEqual(['role tester: edit (from T-123: workers forgot the OpenCode side)', 'role tester: edit'])
  expect(defCommitMessage('role', 'general', 'edit', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789')).toContain('[hidden]')
})
