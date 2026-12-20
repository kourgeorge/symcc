// T-1847: whether a newer symcc is out for the copy the extension runs (../extension/src/latest.ts): where that copy
// updates from (as ../extension/src/update.ts updateSteps does), the version there, and what the Update button says.
import { test, expect } from 'bun:test'
import { CLAUDE, COPILOT, OPENCODE, SETTING, type Copy, type FindFs } from '../extension/src/find'
import { latestSource, latestVersion, updateState } from '../extension/src/latest'

const home = '/home/me'
const fakeFs = (files: Record<string, string>, dirs: Record<string, string[]> = {}): FindFs => ({
  read: p => files[p],
  list: p => dirs[p] ?? [],
  real: p => p,
  isFile: p => p in files,
})
const copy = (from: string, root: string, version = '0.9.1'): Copy => ({ root, from, version, protocol: 1, serve: `${root}/editor/serve.mjs`, webview: `${root}/editor/webview` })
const RAW = 'https://raw.githubusercontent.com/kourgeorge/symcc/HEAD/.claude-plugin/plugin.json'

test("a Claude Code copy updates from the symcc marketplace Claude Code records: its GitHub repository's default branch", () => {
  const c = copy(CLAUDE, `${home}/.claude/plugins/cache/symcc/symcc/0.9.1`)
  const known = JSON.stringify({ symcc: { source: { source: 'github', repo: 'someone/symcc-fork' } } })
  expect(latestSource(c, {}, home, fakeFs({ [`${home}/.claude/plugins/known_marketplaces.json`]: known }))).toEqual({ url: 'https://raw.githubusercontent.com/someone/symcc-fork/HEAD/.claude-plugin/plugin.json' })
  // none recorded: symcc's own repository, which `claude plugin install symcc --marketplace kourgeorge/symcc` adds
  expect(latestSource(c, {}, home, fakeFs({}))).toEqual({ url: RAW })
  // a marketplace in a folder: its plugin.json
  const dir = JSON.stringify({ symcc: { source: { source: 'directory', path: '/src/symcc' } } })
  expect(latestSource(c, {}, home, fakeFs({ [`${home}/.claude/plugins/known_marketplaces.json`]: dir }))).toEqual({ file: '/src/symcc/.claude-plugin/plugin.json' })
})

test('Copilot CLI and OpenCode copies update from symcc on GitHub; a clone from the GitHub branch it pulls', () => {
  const settings = JSON.stringify({ extraKnownMarketplaces: { symcc: { source: { source: 'github', repo: 'kourgeorge/symcc' } } } })
  expect(latestSource(copy(COPILOT, `${home}/.copilot/installed-plugins/symcc/symcc`), {}, home, fakeFs({ [`${home}/.copilot/settings.json`]: settings }))).toEqual({ url: RAW })
  expect(latestSource(copy(OPENCODE, `${home}/.cache/opencode/npm/git-symcc-1/3/node_modules/symcc`), {}, home, fakeFs({}))).toEqual({ url: RAW })
  const clone = '/code/symcc'
  const git = fakeFs(
    { [`${clone}/.git/HEAD`]: 'ref: refs/heads/dev\n', [`${clone}/.git/config`]: '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:kourgeorge/symcc.git\n[branch "dev"]\n\tremote = origin\n\tmerge = refs/heads/dev\n' },
    { [clone]: ['.git'] },
  )
  expect(latestSource(copy(SETTING, clone), {}, home, git)).toEqual({ url: 'https://raw.githubusercontent.com/kourgeorge/symcc/dev/.claude-plugin/plugin.json' })
})

test("a copy symcc can't update (no clone, no harness's) is never looked for", () => {
  expect(latestSource(copy(SETTING, '/somewhere/symcc'), {}, home, fakeFs({}))).toBeUndefined()
})

test('the version there; no network or any error says nothing', async () => {
  const at = { url: RAW }
  expect(await latestVersion(at, async () => JSON.stringify({ name: 'symcc', version: '0.9.4' }))).toBe('0.9.4')
  expect(await latestVersion(at, async () => undefined)).toBeUndefined()
  expect(await latestVersion(at, async () => '<html>not found</html>')).toBeUndefined()
  expect(await latestVersion(at, async () => Promise.reject(new Error('offline')))).toBeUndefined()
  expect(await latestVersion(undefined, async () => '{"version":"9.9.9"}')).toBeUndefined()
  // after a failed look, the next works
  expect(await latestVersion(at, async () => '{"version":"0.9.5"}')).toBe('0.9.5')
  expect(await latestVersion({ file: '/m/plugin.json' }, async () => undefined, fakeFs({ '/m/plugin.json': '{"version":"1.0.0"}' }))).toBe('1.0.0')
})

test('the button: Reload when a newer copy is installed, Update when a newer one is out, nothing when the same', () => {
  const run = { version: '0.9.1' }
  expect(updateState(run, run, '0.9.4')).toEqual({ kind: 'update', version: '0.9.4', running: '0.9.1' })
  expect(updateState(run, run, '0.9.1')).toBeNull()
  expect(updateState(run, run, '0.9.0')).toBeNull()
  expect(updateState(run, run, undefined)).toBeNull()
  expect(updateState(run, { version: '0.9.4' }, '0.9.4')).toEqual({ kind: 'reload', version: '0.9.4', running: '0.9.1' })
  expect(updateState(undefined, run, '0.9.4')).toBeNull()
})
