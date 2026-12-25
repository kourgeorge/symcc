// T-245: symcc's entry points (src/engine/app/symcc.ts) take a Host and plain values, not Claude Code's events, so an
// OpenCode plugin or a standalone app can call them the way register.tsx does for Claude Code. These call them
// with a Host written by hand (no `$`), and check that register.tsx still exports what it did.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { CLAUDE_WORDS } from '../hosts/claude/host'
import { fakeHost } from './fake-host'
import { commandNames, parseCommand } from '../engine/board'
import { COMMAND_WORDS } from '../engine/core/commands'
import { ALL_FEATURES } from '../engine/host'
import { S, heard, stopped, toolName, useName } from '../engine/app/state'
import * as app from '../engine/app/symcc'
import * as wiring from '../../hooks/register'

/** The shared fake Host with no files and no screen: enough for the entry points that answer before touching the project. */
function bareHost() {
  return fakeHost({
    session: { id: async () => 's1', root: async () => '/p' },
    agents: { spawn: async () => ({}) },
    run: async () => ({ exitCode: 1, stdout: '', stderr: '' }),
  }).host
}

test('register.tsx still exports BOARD_OPENED and registerAll, now from app/ and claude/', () => {
  expect(wiring.BOARD_OPENED).toBe(app.BOARD_OPENED)
  expect(typeof wiring.registerAll).toBe('function')
})

test('the slash commands symcc registers are the ones runCommand takes', () => {
  const names = app.COMMANDS().map(c => c.name)
  expect(names).toContain(S.N.name)
  for (const n of names) expect(commandNames(S.N.name).includes(n) || n === `${S.N.name}-stats` || n === `${S.N.name}-doctor` || n === `${S.N.name}-update` || n === `${S.N.name}-web` || n === `${S.N.name}-answer`).toBe(true)
})

test('T-1969: every name in COMMANDS() is in COMMAND_WORDS and parses through parseCommand, and commandNames() is exactly them', () => {
  const names = app.COMMANDS().map(c => c.name)
  expect([...commandNames(S.N.name)].sort()).toEqual([...names].sort())
  for (const n of names) {
    if (n !== S.N.name) expect((COMMAND_WORDS as readonly string[]).includes(n.slice(S.N.name.length + 1))).toBe(true)
    expect(parseCommand(n, '', S.N.name)).not.toBeNull()
  }
  for (const w of ['stats', 'doctor', 'update', 'web', 'answer']) expect(parseCommand(`${S.N.name}-${w}`, ' fix  b-T-5 ', S.N.name)).toEqual({ kind: w, args: ' fix  b-T-5 ' })
})

test('T-1967: /symcc-answer is in COMMANDS() once, so every host registers it from there', () => {
  const names = app.COMMANDS().map(c => c.name)
  expect(names.filter(n => n === `${S.N.name}-answer`).length).toBe(1)
  for (const f of [{ ...ALL_FEATURES, panel: false }, ALL_FEATURES]) expect(app.COMMANDS(f).map(c => c.name)).toContain(`${S.N.name}-answer`)
})

test('T-1967: the /symcc-settings hint names project test_sets and orgmem delete N; the /symcc-scout hint clears agents with none', () => {
  const settings = app.COMMANDS().find(c => c.name === `${S.N.name}-settings`)!
  for (const t of [settings.description, settings.argumentHint!]) for (const w of ['project <name> test_sets', 'orgmem delete N']) expect(t).toContain(w)
  const scout = app.COMMANDS().find(c => c.name === `${S.N.name}-scout`)!
  expect(scout.description).toContain('agents <cursor|copilot|none>')
  expect(scout.description).not.toContain('inherit')
})

test('runCommand answers null for a command that is not symcc\'s', async () => {
  expect(await app.runCommand(bareHost(), 'compact', '')).toBe(null)
})

test('ownerTyped keeps the trimmed text and skips a blank one', () => {
  app.ownerTyped('   ')
  expect(heard.owner).toBeFalsy()
  app.ownerTyped('  add search  ')
  expect(heard.owner?.text).toBe('add search')
})

test('toolCall refuses a stopped agent, and leaves a tool that is not symcc\'s to the host', async () => {
  const host = bareHost()
  stopped.add('a1')
  expect(await app.toolCall(host, 'Read', 'a1', {})).toEqual({ deny: `${S.N.name} stopped this agent. Do nothing more; answer "stopped" and end.` })
  expect(await app.toolCall(host, 'Read', undefined, {})).toBe(null)
  expect(app.isSymccTool('Read')).toBe(false)
  expect(app.isSymccTool(toolName('board'))).toBe(true)
  // symcc's own words: its tools are called by their plain names
  expect(app.isSymccTool('board')).toBe(true)
  expect(app.isSymccTool('ask_owner')).toBe(true)
})

test("a host's words name symcc's tools: Claude Code's are mcp__<name>__<tool>, and only those count as symcc's there", () => {
  useName(fakeHost({ words: CLAUDE_WORDS }).host)
  expect(toolName('board')).toBe('mcp__symcc__board')
  expect(app.isSymccTool('mcp__symcc__board')).toBe(true)
  expect(app.isSymccTool('mcp__symcc__ask_owner')).toBe(true)
  expect(app.isSymccTool('board')).toBe(false)
})

test('toolCallFailed: the lead\'s own call goes on, its call of a symcc tool gets the error', () => {
  const host = bareHost()
  expect(app.toolCallFailed(host, 'Read', undefined, { kind: 'timeout' })).toBe(null)
  const r = app.toolCallFailed(host, toolName('board'), undefined, { kind: 'error', message: 'boom' })
  expect(r && 'result' in r ? r.result : '').toContain(`error: ${S.N.name} couldn't run this tool`)
})
