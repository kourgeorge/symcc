// The owner's own providers and keys as serve holds them (../models-config.ts): the wait for the first models line,
// each later line in place of the one before, and keys taken out of any text going out.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { afterModels, modelsStore, scrubbed } from '../models-config'
import { fakeSdk } from './fake-sdk'

const lab = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', models: [{ id: 'qwen3' }] }
const KEY = 'sk-lab-0123456789abcdef'

/** Whether `p` has settled within `ms`. */
const settledWithin = (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), ms))])

test('without --models stdin there are no providers, and nothing waits for a line', async () => {
  const store = modelsStore()
  expect(await settledWithin(store.ready, 50)).toBe(true)
  expect(store.known()).toBe(true)
  expect(store.now()).toEqual({ providers: [], keys: {} })
})

test("the first models line ends the wait: its providers as symcc keeps them, only text keys, the Cursor key, and what was left out (never a key)", async () => {
  const store = modelsStore({ wait: true, waitMs: 5000 })
  expect(store.known()).toBe(false)
  expect(await settledWithin(store.ready, 50)).toBe(false)
  const problems = store.set({ providers: [lab, { ...lab, id: 'Bad Id' }, { ...lab, id: 'h', headers: { Authorization: `Bearer ${KEY}` } }], keys: { lab: ` ${KEY} `, h: 7, gone: '' }, cursorKey: 'crsr-0123456789' })
  expect(await settledWithin(store.ready, 50)).toBe(true)
  expect(store.known()).toBe(true)
  expect(store.now().providers.map(p => p.id)).toEqual(['lab', 'h'])
  expect(store.now().providers[1]!.headers).toBe(undefined)
  expect(store.now().keys).toEqual({ lab: KEY })
  expect(store.now().cursorKey).toBe('crsr-0123456789')
  expect(problems.length).toBe(2)
  expect(problems.join('\n')).not.toContain(KEY)
})

test('with no line within the wait serve goes on without providers; a line after it still comes in, and says so', async () => {
  const store = modelsStore({ wait: true, waitMs: 60 })
  let changes = 0
  store.onChange(() => changes++)
  await store.ready
  expect([store.known(), store.now().providers.length, changes]).toEqual([false, 0, 0])
  store.set({ providers: [lab], keys: {} })
  expect([store.known(), store.now().providers.length, changes]).toEqual([true, 1, 1])
})

test('stdin that ends stops the wait at once', async () => {
  const store = modelsStore({ wait: true, waitMs: 5000 })
  store.giveUp()
  expect(await settledWithin(store.ready, 50)).toBe(true)
  expect(store.known()).toBe(false)
})

test('each models line takes the place of the one before, keys and all, and is told of', () => {
  const store = modelsStore({ wait: true, waitMs: 5000 })
  const seen: string[] = []
  store.onChange(() => seen.push(store.now().providers.map(p => `${p.id}:${store.now().keys[p.id] ? 'key' : 'none'}`).join(',')))
  store.set({ providers: [lab], keys: { lab: KEY }, cursorKey: 'crsr-0123456789' })
  store.set({ providers: [lab, { ...lab, id: 'local' }], keys: {} })
  store.set({ providers: 'nonsense', keys: { lab: KEY } })
  expect(seen).toEqual(['lab:key', 'lab:none,local:none', ''])
  expect(store.now().cursorKey).toBe(undefined)
})

test('scrub takes every key out of a text, as it is and as JSON writes it; a short placeholder stays', () => {
  const store = modelsStore({ wait: true, waitMs: 5000 })
  store.set({ providers: [lab], keys: { lab: KEY, local: 'ollama' }, cursorKey: 'crsr-"quoted"-key' })
  expect(store.scrub(`401: Incorrect API key provided: ${KEY}.`)).toBe('401: Incorrect API key provided: [key].')
  expect(store.scrub(JSON.stringify({ text: 'crsr-"quoted"-key' }))).toBe('{"text":"[key]"}')
  expect(store.scrub('ollama runs here')).toBe('ollama runs here')
  expect(scrubbed('no secrets here', [])).toBe('no secrets here')
})

test('agents and the model list wait for the first models line', async () => {
  const store = modelsStore({ wait: true, waitMs: 5000 })
  const inner = fakeSdk(async () => ({ status: 'finished', result: 'ok' }))
  const sdk = afterModels(inner, store.ready)
  const made = sdk.create({ model: 'composer-2.5', cwd: '/tmp', tools: {}, disallowedTools: [] })
  const listed = sdk.models!()
  expect(await settledWithin(made, 50)).toBe(false)
  expect(inner.agents.length).toBe(0)
  store.set({ providers: [], keys: {} })
  await made
  await listed
  expect(inner.agents.length).toBe(1)
  expect([sdk.name, sdk.defaultModel]).toEqual(['Cursor', 'composer-2.5'])
})
