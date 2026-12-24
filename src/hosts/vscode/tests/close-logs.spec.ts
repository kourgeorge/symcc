// T-1691: once close() resolves, the lead-news and activity log lines written just before are on disk (the process may exit right after).
import { test, expect } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { tellLead } from '../../../engine/engine'
import { logEvents } from '../../../engine/app/events'
import { CURSOR_FEATURES, openCursorSession } from '../session'
import { fakeSdk } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const git = (repo: string, ...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo })
const read = (f: string) => readFile(f, 'utf8').catch(() => '')
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

test('close waits for the lead-news and events log writes', async () => {
  const repo = await mkdtemp('/tmp/symcc-close-logs-')
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(`${repo}/.gitignore`, '.symcc/\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '--no-verify', '-qm', 'init')
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const s = await openCursorSession({ root: repo, sdk, pluginRoot: PLUGIN_ROOT, sessionId: 'close-logs', features: { ...CURSOR_FEATURES, panel: false } })
  try {
    await s.command('symcc-init')
    // a board update for the lead goes out 1.5 s after the line is told; close right after it is sent
    tellLead(s.host, '✓ T-1 "A" merged.', { kind: 'done' })
    await pause(1700)
    // a board write: its activity log line may still be on its way when close starts
    await s.tool('add', { title: 'Log me', details: 'Done when: x.', why: 'a test', origin_by: 'owner' })
    // an activity-log append that takes 1.5 s, started just before close: close has to wait for it
    const run = s.host.run.bind(s.host)
    const slow = { ...s.host, run: async (cmd: readonly string[], init?: Parameters<typeof run>[1]) => {
      if (cmd.some(a => a.endsWith('/events.jsonl'))) await pause(1500)
      return run(cmd, init)
    } } as typeof s.host
    void logEvents([{ type: 'slow-marker' } as never], slow)
  } finally {
    await s.close()
  }
  try {
    const news = await read(`${repo}/.symcc/lead-news.jsonl`)
    const events = await read(`${repo}/.symcc/events.jsonl`)
    expect(news.includes('T-1')).toBe(true)
    expect(events.includes('slow-marker')).toBe(true)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
}, 30_000)
