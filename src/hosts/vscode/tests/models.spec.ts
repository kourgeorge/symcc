// The owner's own model providers as the editor extension keeps them (../extension/src/models.ts): the models line
// serve gets on stdin with the keys, what the Settings page is told (which ids have a key, never a key), what it may
// write, and the steps of symcc: Add a model provider…; and the engine (../extension/src/engine.ts) giving serve that
// line first, at each start, in no log line.
import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_TEMPLATES, providersFrom, type ProviderTemplate } from '../providers'
import { Engine } from '../extension/src/engine'
import { CURSOR_KEY, addressProblem, editorModels, keyIdProblem, keptIds, modelIdsOf, modelsLine, placeholderAt, providersToWrite, secretId, secretName, suggestedId, suggestedName, takenIds, templateProvider, withProvider } from '../extension/src/models'

const lab = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'https://llm.example.com/v1', models: [{ id: 'qwen3' }] }
const template = (id: string): ProviderTemplate => PROVIDER_TEMPLATES.find(t => t.id === id)!

test('the models line holds the well-formed providers, every key kept by its id, and the Cursor API key apart', () => {
  const keys = new Map([
    ['lab', 'sk-lab'],
    [CURSOR_KEY, 'crsr-key'],
    ['gone', 'sk-gone'],
  ])
  expect(modelsLine([lab, { id: 'Bad Id', baseUrl: 'https://x' }], keys)).toEqual({ op: 'models', providers: providersFrom([lab]).providers, keys: { lab: 'sk-lab', gone: 'sk-gone' }, cursorKey: 'crsr-key' })
  expect(modelsLine(undefined, new Map())).toEqual({ op: 'models', providers: [], keys: {} })
})

test("the Settings page is told which ids have a key and whether a Cursor API key is kept, never a key, and what was left out of symcc.providers", () => {
  const keys = new Map([
    ['gone', 'sk-gone'],
    [CURSOR_KEY, 'crsr-key'],
  ])
  const told = editorModels([lab, { ...lab, id: 'lab' }, { id: 'az', name: 'Azure', type: 'azure', baseUrl: 'https://team.openai.azure.com', models: [] }], keys.keys())
  expect(told.providers.map(p => p.id)).toEqual(['lab', 'az'])
  expect(told.keys).toEqual({ lab: false, az: false, gone: true })
  expect(told.cursorKey).toBe(true)
  expect(told.problems).toEqual(['a provider is named "lab" already'])
  expect(JSON.stringify(told)).not.toContain('sk-gone')
  expect(JSON.stringify(told)).not.toContain('crsr-key')
  expect(editorModels(undefined, [])).toEqual({ providers: [], keys: {}, cursorKey: false, problems: [] })
})

test('the page may write symcc.providers only as a list that is well formed throughout; else it is told why and nothing is written', () => {
  expect(providersToWrite([lab])).toEqual({ providers: providersFrom([lab]).providers })
  expect(providersToWrite([])).toEqual({ providers: [] })
  expect(providersToWrite(undefined)).toEqual({ why: 'symcc.providers is a list of providers' })
  expect(providersToWrite([lab, { ...lab, id: 'pw', headers: { Authorization: 'Bearer x' } }])).toEqual({
    why: "provider pw: header Authorization is left out: a key goes in the provider's key, kept in the editor's secret storage",
  })
})

test('each key has a secret storage name of its own, the Cursor API key too, and the global state lists only ids that can have one', () => {
  expect([secretName('lab'), secretName(CURSOR_KEY)]).toEqual(['symcc.apiKey.lab', 'symcc.apiKey.cursor'])
  expect([secretId('symcc.apiKey.lab'), secretId('symcc.apiKey.'), secretId('other.lab')]).toEqual(['lab', undefined, undefined])
  expect([keyIdProblem(CURSOR_KEY), keyIdProblem('lab'), typeof keyIdProblem('Lab Server'), typeof keyIdProblem('auto')]).toEqual([undefined, undefined, 'string', 'string'])
  expect(keptIds(['lab', CURSOR_KEY, 'lab', 3, 'No Way'])).toEqual(['lab', CURSOR_KEY])
  expect(keptIds('lab')).toEqual([])
})

test("an address is asked for until it is a real http or https one, its template's placeholder filled in and no key in it", () => {
  expect(placeholderAt('https://<host>/v1')).toEqual([8, 14])
  expect(placeholderAt('https://api.openai.com/v1')).toBe(undefined)
  expect(addressProblem('https://<host>/v1')).toBe('Put the real value in place of <host>')
  expect(addressProblem('https://llm.example.com/<v')).toBe('An http or https address, such as https://llm.example.com/v1')
  expect(addressProblem('llm.example.com')).toBe('An http or https address, such as https://llm.example.com/v1')
  expect(addressProblem('ftp://llm.example.com')).toBe('An http or https address, such as https://llm.example.com/v1')
  expect(addressProblem('https://me:pw@llm.example.com/v1')).toBe("Leave the key out of the address: symcc keeps it apart, in the editor's secret storage")
  expect(addressProblem('https://llm.example.com/v1?api_key=abc')).toBe("Leave the key out of the address: symcc keeps it apart, in the editor's secret storage")
  expect([addressProblem(' https://llm.example.com/v1 '), addressProblem('http://localhost:11434/v1')]).toEqual([undefined, undefined])
})

test("a new provider is offered an id that is free (its template's, or its host's first word) and a name; ill-formed entries keep theirs", () => {
  const setting = [lab, { id: 'openai', baseUrl: 'not an address' }]
  const taken = takenIds(setting)
  expect(taken).toEqual(['lab', 'openai'])
  expect(suggestedId(template('openai'), 'https://api.openai.com/v1', taken)).toBe('openai-2')
  expect(suggestedId(template('ollama'), 'http://localhost:11434/v1', taken)).toBe('ollama')
  expect(suggestedId(template('compatible'), 'https://api.together.example/v1', taken)).toBe('together')
  expect(suggestedId(template('compatible'), 'https://lab.example.com/v1', taken)).toBe('lab-2')
  expect(suggestedId(template('compatible'), 'http://127.0.0.1:8000/v1', taken)).toBe('local')
  expect(suggestedId(template('compatible'), 'https://cursor.example.com/v1', taken)).toBe('cursor-2')
  expect(suggestedName(template('compatible'), 'http://localhost:1234/v1')).toBe('localhost:1234')
  expect(suggestedName(template('anthropic'), 'https://api.anthropic.com')).toBe('Anthropic')
  expect(withProvider(setting, providersFrom([lab]).providers[0]!)).toEqual([...setting, providersFrom([lab]).providers[0]])
  expect(withProvider({ not: 'a list' }, providersFrom([lab]).providers[0]!)).toEqual(providersFrom([lab]).providers)
})

test("every template, filled in as symcc: Add a model provider… asks, makes a provider symcc.providers keeps as it is, its models from a comma-separated answer", () => {
  expect(modelIdsOf(' qwen3, meta-llama/Llama-3.3-70B ,, qwen3 ')).toEqual(['qwen3', 'meta-llama/Llama-3.3-70B'])
  expect(modelIdsOf('')).toEqual([])
  for (const t of PROVIDER_TEMPLATES) {
    const baseUrl = `${t.baseUrl.replace('<host>', 'llm.example.com').replace('<resource>', 'team')}/`
    expect(addressProblem(baseUrl)).toBe(undefined)
    const p = templateProvider(t, { baseUrl, id: suggestedId(t, baseUrl, []), name: suggestedName(t, baseUrl), models: modelIdsOf('one, two') })
    expect(providersFrom([p])).toEqual({ providers: [p], problems: [] })
    expect([p.type, p.wireApi, p.baseUrl.endsWith('/'), p.models]).toEqual([t.type, t.wireApi, false, [{ id: 'one' }, { id: 'two' }]])
  }
  expect(templateProvider(template('ollama'), { baseUrl: 'http://localhost:11434/v1', id: 'ollama', name: ' ', models: [] }).name).toBe('ollama')
})

test("serve's first line on stdin is the models line, ahead of any line sent while it starts, again at each start; no log line holds a key", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'symcc-engine-'))
  const serve = join(dir, 'serve.mjs')
  // a stand-in serve: up after a moment, it hands back each line it reads, with its command line
  await writeFile(
    serve,
    [
      "import { createInterface } from 'node:readline'",
      "const out = o => process.stdout.write(JSON.stringify(o) + '\\n')",
      "createInterface({ input: process.stdin }).on('line', l => out({ event: 'webview', message: { got: JSON.parse(l), args: process.argv.slice(2) } }))",
      "setTimeout(() => out({ event: 'ready', version: '9.9.9', protocol: 1, models: true }), 300)",
    ].join('\n'),
  )
  const got: { got: Record<string, unknown>; args: string[] }[] = []
  const logs: string[] = []
  let key = 'sk-first'
  const engine = new Engine(
    { root: dir, serve: () => serve, node: () => process.execPath, args: () => ['--models', 'stdin'], first: () => modelsLine([lab], new Map([['lab', key]])) },
    { state: () => undefined, ready: () => undefined, webview: m => void got.push(m as never), editor: () => undefined, log: l => void logs.push(l) },
  )
  const until = async (n: number) => {
    for (let i = 0; i < 200 && got.length < n; i++) await new Promise(r => setTimeout(r, 25))
  }
  try {
    engine.start()
    engine.send({ op: 'say', text: 'hello' })
    await until(2)
    expect(got.map(m => m.got.op)).toEqual(['models', 'say'])
    expect(got[0]).toMatchObject({ got: { keys: { lab: 'sk-first' } }, args: ['--root', dir, '--models', 'stdin'] })
    key = 'sk-second'
    await engine.restart()
    await until(3)
    expect(got[2]?.got).toMatchObject({ op: 'models', keys: { lab: 'sk-second' } })
    expect(logs.some(l => l.startsWith('starting: ') && l.endsWith('--models stdin'))).toBe(true)
    expect(logs.join('\n')).not.toContain('sk-first')
    expect(logs.join('\n')).not.toContain('sk-second')
  } finally {
    await engine.stop()
    await rm(dir, { recursive: true, force: true })
  }
})
