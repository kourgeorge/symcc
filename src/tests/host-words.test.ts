// T-475: the texts the owner sees name no host in the shared code (src/engine/app/, src/engine/core/; src/tests/host-free.sh greps
// them for "Claude" and "ctrl+x"): they take the host's words (HostWords.assistant, app, backToBoard). With Claude
// Code's words they read as before; a host that leaves the words out gets symcc's own. The version is read through
// the Host (host.plugin.version), and from the plugin's manifest when the host gives none.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost } from './fake-host'
import { SYMCC_WORDS, wordsOf, ALL_FEATURES } from '../engine/host'
import { CLAUDE_WORDS } from '../hosts/claude/host'
import { S, useName, loadVersion } from '../engine/app/state'
import { COMMANDS } from '../engine/app/symcc'
import { manual } from '../engine/app/manual'

const offCommand = () => COMMANDS().find(c => c.name === `${S.N.name}-disable`)!.description

test("Claude Code's words keep its texts as they were", () => {
  useName(fakeHost({ words: CLAUDE_WORDS }).host)
  expect(S.W.assistant).toBe('Claude')
  expect(S.W.app).toBe('Claude Code')
  expect(S.W.backToBoard).toBe('ctrl+x tab')
  expect(offCommand()).toBe(`Disable ${S.N.name} for this project: Claude works as normal, nothing runs; the board is kept; "here" turns it off in this window only`)
  expect(manual('')).toContain(`disable ${S.N.name} for this project: Claude works as normal (no lead`)
})

test('a host with no such words gets symcc\'s own, which name no host', () => {
  useName(fakeHost({ words: { tool: (_n, t) => t, fileTools: 'read, edit and write', planMode: 'Plan', askPopup: '' } }).host)
  expect(S.W).toMatchObject({ assistant: 'the assistant', app: 'the app', backToBoard: '' })
  expect(offCommand()).toContain('the assistant works as normal')
  for (const text of [offCommand(), manual('')]) {
    expect(text).not.toContain('Claude')
    expect(text).not.toContain('ctrl+x')
  }
})

test("T-517: /symcc's description says what it does on each host: Claude Code's panel, or the text board and the palette", () => {
  useName(fakeHost({ words: CLAUDE_WORDS }).host)
  const main = (features?: Parameters<typeof COMMANDS>[0]) => COMMANDS(features).find(c => c.name === S.N.name)!.description
  expect(main()).toBe(`Open the ${S.N.name} board panel: tasks and scouts; tasks lists the open tasks in the chat, status shows the Live tab as text, html writes the board as a web page and opens it`)
  expect(main({ ...ALL_FEATURES, panel: false })).toBe(`Show the ${S.N.name} board as text (the panel: ctrl+p, "${S.N.name} board"); tasks lists the open tasks in the chat, status shows the Live tab as text, html writes the board as a web page and opens it`)
})

test('wordsOf fills in only the words a host leaves out', () => {
  expect(wordsOf(CLAUDE_WORDS)).toEqual(CLAUDE_WORDS)
  expect(wordsOf({ ...CLAUDE_WORDS, app: undefined }).app).toBe(SYMCC_WORDS.app)
})

test('the version comes from host.plugin.version when the host gives one', async () => {
  const reads: string[] = []
  const { host } = fakeHost({ plugin: { version: async () => '1.2.3' }, fs: { read: async p => (reads.push(p), '{"version":"9.9.9"}') } })
  await loadVersion(host)
  expect(S.version).toBe('1.2.3')
  expect(reads).toEqual([])
})

test('a version that rejects leaves none, and never throws', async () => {
  await loadVersion(fakeHost({ plugin: { version: async () => Promise.reject(new Error('no')) } }).host)
  expect(S.version).toBe('')
})
