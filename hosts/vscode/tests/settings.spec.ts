// The editor extension's settings that choose what runs or where the agents' traffic goes (the symcc copy, the Node,
// the proxy, the owner's own model providers) or how far the agents reach (the safety switches, the sandbox and the
// folders it opens) can't come from a project's .vscode/settings.json: they are "machine" settings, set only in the
// user's own settings. Otherwise opening a repository could run its own code as serve, send the agents' API keys
// through its proxy or to its own endpoint, or turn the workers' checks or sandbox off. And the extension's settings as
// the board's Settings page reads and changes them (../extension/src/editor-settings.ts), and its commands.
import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { EDITOR_CHOICES, EDITOR_DEFAULTS, editorSettingValue, editorSettings } from '../extension/src/editor-settings'
import { PROVIDER_TYPES, providerIdProblem } from '../providers'

const MACHINE_ONLY = ['symcc.pluginPath', 'symcc.nodePath', 'symcc.proxy', 'symcc.safety.toolList', 'symcc.safety.checkCalls', 'symcc.safety.undoCheck', 'symcc.safety.sandbox', 'symcc.safety.sandboxWritable', 'symcc.providers']

type Schema = { type?: string; default?: unknown; enum?: string[]; pattern?: string; required?: string[]; additionalProperties?: unknown; properties?: Record<string, Schema>; items?: Schema }
type Property = Schema & { scope?: string; markdownDescription?: string; description?: string; markdownEnumDescriptions?: string[] }
type Pkg = { contributes: { commands: { command: string; title: string; category?: string }[]; configuration: { properties: Record<string, Property> } } }
const pkg = async () => JSON.parse(await readFile(new URL('../extension/package.json', import.meta.url), 'utf8')) as Pkg
const properties = async () => (await pkg()).contributes.configuration.properties

test("the settings that pick the symcc copy, the Node, the proxy, the safety switches, the workers' sandbox and the owner's model providers are machine settings, not per project", async () => {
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

test("symcc.providers is described as symcc keeps a provider (../providers.ts): an id the menus can name, one of the APIs, no key anywhere in it", async () => {
  const p = (await properties())['symcc.providers']
  expect([p?.type, p?.default, p?.items?.type, p?.items?.required, p?.items?.additionalProperties]).toEqual(['array', [], 'object', ['id', 'baseUrl'], false])
  const f = p?.items?.properties ?? {}
  expect(Object.keys(f)).toEqual(['id', 'name', 'type', 'baseUrl', 'wireApi', 'azureApiVersion', 'headers', 'models', 'off'])
  const id = new RegExp(f.id?.pattern ?? '')
  for (const v of ['lab', 'my-lab-2', 'a', 'x'.repeat(40), 'Lab', 'my lab', '-lab', 'x'.repeat(41), '']) expect(`${v}=${id.test(v)}`).toBe(`${v}=${!providerIdProblem(v)}`)
  expect([f.type?.enum, f.type?.default, f.wireApi?.enum]).toEqual([[...PROVIDER_TYPES], 'openai', ['completions', 'responses']])
  expect(Object.keys(f.models?.items?.properties ?? {})).toEqual(['id', 'name', 'contextTokens', 'outputTokens', 'vision', 'efforts'])
  expect([f.models?.items?.required, f.models?.items?.additionalProperties]).toEqual([['id'], false])
  expect(p?.markdownDescription).toContain('Keys are not kept here: **symcc: Set an API key…**')
  expect(JSON.stringify(p)).not.toMatch(/"(apiKey|key|token)"/)
})

test('every command package.json lists is one the extension registers, and back, each in the symcc category; the two for model providers ask more, so their titles end in …', async () => {
  const { commands } = (await pkg()).contributes
  const source = await readFile(new URL('../extension/src/extension.ts', import.meta.url), 'utf8')
  const registered = [...source.matchAll(/registerCommand\('([\w.]+)'/g)].map(m => m[1]!)
  expect(commands.map(c => c.command).sort()).toEqual([...registered].sort())
  expect(commands.filter(c => c.category !== 'symcc').map(c => c.command)).toEqual([])
  expect(commands.filter(c => c.command === 'symcc.addProvider' || c.command === 'symcc.setApiKey').map(c => c.title)).toEqual(['Add a model provider…', 'Set an API key…'])
})

test('T-6: symcc.workerAgents is exposed in package.json, editor-settings, and extension.ts (--worker-agents + restart)', async () => {
  const props = await properties()
  const wa = props['symcc.workerAgents']
  expect([wa?.type, wa?.default]).toEqual(['string', ''])
  expect(wa?.markdownDescription).toContain('symcc.agents')
  expect(EDITOR_DEFAULTS.workerAgents).toBe('')
  expect(editorSettings(k => (k === 'workerAgents' ? 'copilot' : undefined)).workerAgents).toBe('copilot')
  expect(editorSettingValue('workerAgents', ' copilot ')).toEqual({ key: 'workerAgents', value: 'copilot' })
  expect(editorSettingValue('workerAgents', '')).toEqual({ key: 'workerAgents', value: '' })
  expect(editorSettingValue('workerAgents', 123)).toEqual({ why: 'symcc.workerAgents is a text, not 123' })
  const extSource = await readFile(new URL('../extension/src/extension.ts', import.meta.url), 'utf8')
  expect(extSource).toContain("'--worker-agents'")
  expect(extSource).toContain("'symcc.workerAgents'")
})
