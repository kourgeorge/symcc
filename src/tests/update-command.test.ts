// T-1284: /symcc-update checks GitHub for a newer symcc and updates it for the client it runs in; the banner says when one is out.
import { expect } from 'claude-code/testing'
import { newerVersion, checkForUpdate, forgetUpdateCheck } from '../engine/app/update-check'
import { runCommand, COMMANDS } from '../engine/app/symcc'
import { S } from '../engine/app/state'
import { SYMCC_WORDS } from '../engine/host'
import { bannerLines, bannerText, emptyBoard } from '../engine/board'
import { test } from './reset'
import { fakeHost, done } from './fake-host'

const URL = 'https://raw.githubusercontent.com/kourgeorge/symcc/main/.claude-plugin/marketplace.json'
const market = (version: string) => JSON.stringify({ plugins: [{ name: 'symcc', version }] })

const WORDS = {
  claude: { ...SYMCC_WORDS, updateWith: 'claude' as const, updateDone: 'Close and reopen Claude Code (in VS Code: reload the window)' },
  copilot: { ...SYMCC_WORDS, updateWith: 'copilot' as const, updateDone: 'Restart Copilot CLI' },
  opencode: { ...SYMCC_WORDS, updateWith: 'opencode' as const, updateDone: 'Restart OpenCode' },
  extension: { ...SYMCC_WORDS },
}

/** A host with a fake fetch (answering `text`, or failing when null) and a fake run that records every command. */
function setup(client: keyof typeof WORDS, text: string | null, clone = false, failOn = '') {
  forgetUpdateCheck()
  S.W = WORDS[client]
  S.version = '0.6.4'
  S.versionRead = true
  S.guardOnly = false
  const urls: unknown[][] = []
  const ran: string[] = []
  const base = fakeHost({
    run: async argv => {
      ran.push(argv.join(' '))
      if (argv[0] === 'git' && argv[1] === 'rev-parse') return clone ? done({ stdout: 'true\n' }) : done({ exitCode: 128 })
      if (failOn && argv.join(' ') === failOn) return done({ exitCode: 1, stderr: 'boom' })
      return done({ stdout: `ok: ${argv.join(' ')}` })
    },
  }).host
  const host = {
    ...base,
    httpFetch: async (...a: unknown[]) => {
      urls.push(a)
      if (text === null) throw new Error('offline')
      return { ok: true, text }
    },
  }
  return { host, urls, ran }
}

const cmd = async (host: ReturnType<typeof setup>['host']) => (await runCommand(host, 'symcc-update', ''))!.text
const updates = (ran: string[]) => ran.filter(r => !r.startsWith('git rev-parse'))

test('newerVersion compares all three parts', () => {
  expect(newerVersion('0.6.4', '0.6.5')).toBe(true)
  expect(newerVersion('0.6.4', '0.7.0')).toBe(true)
  expect(newerVersion('0.6.4', '0.6.4')).toBe(false)
  expect(newerVersion('0.6.5', '0.6.4')).toBe(false)
  expect(newerVersion('0.6.4', 'x')).toBe(false)
})

test('the command is in the list', () => {
  expect(COMMANDS().some(c => c.name === 'symcc-update')).toBe(true)
})

test('Claude Code: a newer version runs both plugin commands in order, then says to reopen', async () => {
  const { host, ran } = setup('claude', market('0.6.5'))
  const text = await cmd(host)
  expect(ran).toEqual(['claude plugin marketplace update symcc', 'claude plugin update symcc@symcc'])
  expect(text).toContain('$ claude plugin marketplace update symcc')
  expect(text).toContain('ok: claude plugin update symcc@symcc')
  expect(text).toContain('Close and reopen Claude Code (in VS Code: reload the window) to start 0.6.5.')
})

test('Copilot CLI: its two plugin commands, then restart', async () => {
  const { host, ran } = setup('copilot', market('0.6.5'))
  const text = await cmd(host)
  expect(ran).toEqual(['copilot plugin marketplace update symcc', 'copilot plugin update symcc@symcc'])
  expect(text).toContain('Restart Copilot CLI to start 0.6.5.')
})

test('OpenCode from GitHub: opencode plugin update; from a clone: git pull', async () => {
  const a = setup('opencode', market('0.6.5'), false)
  const text = await cmd(a.host)
  expect(updates(a.ran)).toEqual(['opencode plugin update'])
  expect(text).toContain('Restart OpenCode to start 0.6.5.')
  const b = setup('opencode', market('0.6.5'), true)
  await cmd(b.host)
  expect(updates(b.ran)).toEqual(['git pull'])
})

test('the extension: nothing runs, the steps are printed', async () => {
  const { host, ran } = setup('extension', market('0.6.5'))
  const text = await cmd(host)
  expect(ran).toEqual([])
  expect(text).toContain('git pull in <symcc clone>')
  expect(text).toContain('cd <symcc clone>/src/hosts/vscode && npm ci')
  expect(text).toContain('<symcc clone>/src/hosts/vscode/extension/symcc.vsix')
  expect(text).not.toContain('<symcc clone>/hosts/')
  expect(text).toContain('symcc: Restart symcc')
})

test('T-2139: typed on a web tab, /symcc-update is refused: nothing is fetched or run; without the flag it updates', async () => {
  const { host, ran, urls } = setup('claude', market('0.6.5'))
  for (const how of [{ web: true }, { opens: false }]) {
    expect((await runCommand(host, 'symcc-update', '', how))!.text).toBe('Update symcc on the computer (it restarts symcc and this page).')
  }
  expect(ran).toEqual([])
  expect(urls).toEqual([])
  expect(await cmd(host)).toContain('Close and reopen Claude Code (in VS Code: reload the window) to start 0.6.5.')
  expect(ran).toEqual(['claude plugin marketplace update symcc', 'claude plugin update symcc@symcc'])
})

test('the same version: up to date, nothing runs', async () => {
  const { host, ran } = setup('claude', market('0.6.4'))
  expect(await cmd(host)).toBe('symcc 0.6.4 is up to date.')
  expect(ran).toEqual([])
})

test('a failing fetch: the plain message, nothing runs', async () => {
  const { host, ran } = setup('claude', null)
  expect(await cmd(host)).toBe("I couldn't check for updates (no network?).")
  expect(ran).toEqual([])
})

test('a failing command shows its output and the manual steps, and stops', async () => {
  const { host, ran } = setup('claude', market('0.6.5'), false, 'claude plugin marketplace update symcc')
  const text = await cmd(host)
  expect(ran).toEqual(['claude plugin marketplace update symcc'])
  expect(text).toContain('boom')
  expect(text).toContain('Run the steps yourself')
  expect(text).toContain('claude plugin update symcc@symcc')
})

test('the request is the one address and nothing else', async () => {
  const { host, urls } = setup('claude', market('0.6.5'))
  S.root = '/Users/someone/secret-project'
  await cmd(host)
  expect(urls).toEqual([[URL]])
})

test('the banner line shows only with a newer version', () => {
  const b = emptyBoard()
  const lines = (v?: string) => bannerLines({ ...b, ...(v ? { newer_version: v } : {}) }, '/p', '/h', true, 100, 0, 'symcc').map(bannerText)
  expect(lines().some(l => l.includes('is out'))).toBe(false)
  expect(lines('0.6.5').some(l => l.includes('symcc 0.6.5 is out · /symcc-update'))).toBe(true)
})

test('the session check sets the banner version once, and only for a newer one', async () => {
  const a = setup('claude', market('0.6.5'))
  S.fresh = true
  await checkForUpdate(a.host)
  await checkForUpdate(a.host)
  expect(a.urls.length).toBe(1)
  expect(S.newerVersion).toBe('0.6.5')
  const same = setup('claude', market('0.6.4'))
  S.newerVersion = ''
  S.fresh = true
  await checkForUpdate(same.host)
  expect(S.newerVersion).toBe('')
  const bad = setup('claude', null)
  S.fresh = true
  await checkForUpdate(bad.host)
  expect(S.newerVersion).toBe('')
})
