// openCursorSession with features.panel off (a headless entry): /symcc answers with the text board and asks for no panel.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { CURSOR_FEATURES, openCursorSession } from '../session'
import { fakeSdk } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })

test('with features.panel off, /symcc returns the text board and asks for no panel', async () => {
  const repo = await mkdtemp('/tmp/symcc-no-panel-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  // --no-verify: a machine's own commit hooks (a global hooks folder) can take seconds per commit and aren't under test
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const opens: (string | undefined)[] = []
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'no-panel', features: { ...CURSOR_FEATURES, panel: false }, onOpen: page => void opens.push(page) })
  try {
    await s.command('symcc-init')
    const r = await s.message('/symcc')
    expect(!!r.said).toBe(true)
    expect(r.said!.includes('Board opened')).toBe(false)
    expect(opens).toEqual([])
  } finally {
    await s.close()
    await rm(repo, { recursive: true, force: true })
  }
}, 60_000)
