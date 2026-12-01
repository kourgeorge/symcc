// The editor extension's settings that choose what runs or where the agents' traffic goes (the symcc copy, the Node,
// the proxy) or how far the agents reach (the safety switches, the sandbox and the folders it opens) can't come from a
// project's .vscode/settings.json: they are "machine" settings, set only in the user's own settings. Otherwise opening
// a repository could run its own code as serve, send the agents' API keys through its proxy, or turn the workers'
// checks or sandbox off. And the extension's settings as the board's Settings page reads and changes them
// (../extension/src/editor-settings.ts).
import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { EDITOR_CHOICES, EDITOR_DEFAULTS, editorSettingValue, editorSettings } from '../extension/src/editor-settings'

const MACHINE_ONLY = ['symcc.pluginPath', 'symcc.nodePath', 'symcc.proxy', 'symcc.safety.toolList', 'symcc.safety.checkCalls', 'symcc.safety.undoCheck', 'symcc.safety.sandbox', 'symcc.safety.sandboxWritable']

type Property = { type?: string; default?: unknown; scope?: string; markdownDescription?: string; description?: string; enum?: string[]; markdownEnumDescriptions?: string[] }
const properties = async () =>
  (JSON.parse(await readFile(new URL('../extension/package.json', import.meta.url), 'utf8')) as { contributes: { configuration: { properties: Record<string, Property> } } }).contributes.configuration.properties

test("the settings that pick the symcc copy, the Node, the proxy, the safety switches and the workers' sandbox are machine settings, not per project", async () => {
  const props = await properties()
  expect(MACHINE_ONLY.map(k => `${k}=${props[k]?.scope ?? 'window'}`)).toEqual(MACHINE_ONLY.map(k => `${k}=machine`))
})

test('the extension does not run in a workspace the owner has not trusted', async () => {
  const pkg = JSON.parse(await readFile(new URL('../extension/package.json', import.meta.url), 'utf8')) as {
    capabilities?: { untrustedWorkspaces?: { supported?: boolean | string } }
  }
  expect(pkg.capabilities?.untrustedWorkspaces?.supported).toBe(false)
})

test("the settings the Settings page shows are the extension's own, each with the default package.json gives it and words for the owner; the three switches are on unless turned off", async () => {
  const props = await properties()
  expect(Object.entries(EDITOR_DEFAULTS).map(([k, d]) => [k, props[`symcc.${k}`]?.default])).toEqual(Object.entries(EDITOR_DEFAULTS))
  for (const k of Object.keys(EDITOR_DEFAULTS)) expect(!!(props[`symcc.${k}`]?.markdownDescription ?? props[`symcc.${k}`]?.description)).toBe(true)
  expect([EDITOR_DEFAULTS['safety.toolList'], EDITOR_DEFAULTS['safety.checkCalls'], EDITOR_DEFAULTS['safety.undoCheck'], EDITOR_DEFAULTS['safety.sandbox']]).toEqual([true, true, true, false])
})

test("symcc.source, the harness whose symcc runs, is a machine setting too, with auto and the three harnesses as its choices, each with words; the page may write only one of them, and any other value reads as auto", async () => {
  const source = (await properties())['symcc.source']
  expect([source?.scope, source?.default, source?.enum]).toEqual(['machine', 'auto', ['auto', 'claude-code', 'copilot-cli', 'opencode']])
  expect(EDITOR_CHOICES.source).toEqual(source?.enum)
  expect(source?.markdownEnumDescriptions?.filter(Boolean).length).toBe(4)
  expect([editorSettings(k => (k === 'source' ? 'opencode' : undefined)).source, editorSettings(k => (k === 'source' ? 'zed' : undefined)).source]).toEqual(['opencode', 'auto'])
  expect(editorSettingValue('source', ' copilot-cli ')).toEqual({ key: 'source', value: 'copilot-cli' })
  expect(editorSettingValue('source', 'zed')).toEqual({ why: 'symcc.source is auto, claude-code, copilot-cli or opencode, not "zed"' })
})

test("the extension's settings read as the page shows them, a value of the wrong kind as the default; the page may write only a setting the extension has, with a value of its kind", () => {
  const stored: Record<string, unknown> = { agents: 'copilot', proxy: 7, notify: 'yes', 'safety.checkCalls': false, 'safety.sandboxWritable': ['~/.npm', 3, '/opt/cache'] }
  expect(editorSettings(k => stored[k])).toEqual({ ...EDITOR_DEFAULTS, agents: 'copilot', 'safety.checkCalls': false, 'safety.sandboxWritable': ['~/.npm', '/opt/cache'] })
  expect(editorSettingValue('safety.toolList', false)).toEqual({ key: 'safety.toolList', value: false })
  expect(editorSettingValue('proxy', ' http://proxy:8080 ')).toEqual({ key: 'proxy', value: 'http://proxy:8080' })
  expect(editorSettingValue('safety.sandboxWritable', [' ~/.npm ', '', '/opt/cache'])).toEqual({ key: 'safety.sandboxWritable', value: ['~/.npm', '/opt/cache'] })
  expect(editorSettingValue('safety.toolList', 'off')).toEqual({ why: 'symcc.safety.toolList is on or off, not "off"' })
  expect(editorSettingValue('safety.sandboxWritable', '~/.npm')).toEqual({ why: 'symcc.safety.sandboxWritable is a list of folders, not "~/.npm"' })
  expect(editorSettingValue('agents', null)).toEqual({ why: 'symcc.agents is a text, not null' })
  expect(editorSettingValue('constructor', 'x')).toEqual({ why: 'symcc has no setting constructor' })
  expect(editorSettingValue('http.proxy', 'x')).toEqual({ why: 'symcc has no setting http.proxy' })
})
