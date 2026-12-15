// The owner's own model providers (../providers.ts): what symcc.providers may hold, how a model is named in the menus,
// and what a Copilot session is given for them. Keys never sit in a provider: they come from the editor's secret storage.
import { test, expect } from 'bun:test'
import { PROVIDER_TEMPLATES, copilotInference, modelKey, modelOf, providerIdProblem, providerModelInfos, providersFrom } from '../providers'

const vllm = { id: 'lab', name: 'Lab vLLM', type: 'openai', baseUrl: 'https://llm.example.com/v1/', models: [{ id: 'meta-llama/Llama-3.3-70B', name: 'Llama 3.3 70B', contextTokens: 131072 }, { id: 'qwen3', efforts: ['low', 'medium', 'high'] }] }

test('a well-formed provider is kept as it is, its address without a trailing slash', () => {
  const { providers, problems } = providersFrom([vllm])
  expect(problems).toEqual([])
  expect(providers[0]).toEqual({ ...vllm, type: 'openai', baseUrl: 'https://llm.example.com/v1' } as never)
})

test('a provider with a bad id, a template placeholder or a password in its address is left out, and says why', () => {
  const { providers, problems } = providersFrom([
    { ...vllm, id: 'Lab Server' },
    { ...vllm, id: 'cursor' },
    { ...vllm, id: 'azure1', type: 'azure', baseUrl: 'https://<resource>.openai.azure.com' },
    { ...vllm, id: 'pw', baseUrl: 'https://me:secret@llm.example.com/v1' },
    { ...vllm, id: 'odd', type: 'bedrock' },
    vllm,
    { ...vllm, name: 'again' },
  ])
  expect(providers.map(p => p.id)).toEqual(['lab'])
  expect(problems.length).toBe(6)
  expect(problems[3]).toContain('keep the key in its key')
  expect(problems[5]).toBe('a provider is named "lab" already')
  expect(providerIdProblem('lab', ['lab'])).toBe('a provider is named "lab" already')
  expect(providerIdProblem('my-lab-2')).toBe(undefined)
})

test('a header that carries a key is left out of a provider: keys belong in the secret storage', () => {
  const { providers, problems } = providersFrom([{ ...vllm, headers: { Authorization: 'Bearer x', 'X-Team': 'infra' } }])
  expect(providers[0]?.headers).toEqual({ 'X-Team': 'infra' })
  expect(problems).toEqual(["provider lab: header Authorization is left out: a key goes in the provider's key, kept in the editor's secret storage"])
})

test('something that is no list of providers holds none', () => {
  expect(providersFrom(undefined)).toEqual({ providers: [], problems: [] })
  expect(providersFrom({ id: 'lab' }).providers).toEqual([])
})

test('every template that needs filling in is refused until it is', () => {
  for (const t of PROVIDER_TEMPLATES) {
    const r = providersFrom([{ id: 'p', name: t.label, type: t.type, baseUrl: t.baseUrl, models: [] }])
    expect(r.providers.length).toBe(t.baseUrl.includes('<') ? 0 : 1)
  }
})

test("a model is picked as <provider>/<model>, even when the model's own id holds a slash", () => {
  const { providers } = providersFrom([vllm])
  const key = modelKey(providers[0]!, providers[0]!.models[0]!)
  expect(key).toBe('lab/meta-llama/Llama-3.3-70B')
  expect(modelOf(key, providers)?.model.name).toBe('Llama 3.3 70B')
  expect(modelOf('lab/nope', providers)).toBe(undefined)
  expect(modelOf('composer-2.5', providers)).toBe(undefined)
})

test('the menus list the models of the providers that are on, each under its provider, with its reasoning efforts', () => {
  const { providers } = providersFrom([vllm, { ...vllm, id: 'old', off: true }])
  const infos = providerModelInfos(providers)
  expect(infos.map(m => [m.id, m.label, m.provider])).toEqual([
    ['lab/meta-llama/Llama-3.3-70B', 'Llama 3.3 70B', 'Lab vLLM'],
    ['lab/qwen3', 'qwen3', 'Lab vLLM'],
  ])
  expect(infos[1]?.variants.find(v => v.isDefault)?.params).toEqual({ reasoning: 'medium' })
  expect(infos[1]?.options[0]?.values.map(v => v.label)).toEqual(['Low', 'Medium', 'High'])
})

test("a Copilot session gets each provider that is on with its key, and its models with what they can do", () => {
  const { providers } = providersFrom([vllm, { id: 'az', name: 'Azure', type: 'azure', baseUrl: 'https://team.openai.azure.com', azureApiVersion: '2024-10-21', models: [{ id: 'gpt-4o-deploy', vision: true }] }, { ...vllm, id: 'local', baseUrl: 'http://localhost:11434/v1' }])
  const inference = copilotInference(providers, { lab: 'sk-lab', az: 'az-key' })
  expect(inference.providers).toEqual([
    { name: 'lab', type: 'openai', baseUrl: 'https://llm.example.com/v1', apiKey: 'sk-lab' },
    { name: 'az', type: 'azure', baseUrl: 'https://team.openai.azure.com', apiKey: 'az-key', azure: { apiVersion: '2024-10-21' } },
    { name: 'local', type: 'openai', baseUrl: 'http://localhost:11434/v1' },
  ])
  expect(inference.models.find(m => m.provider === 'az')).toEqual({ id: 'gpt-4o-deploy', provider: 'az', name: 'gpt-4o-deploy', capabilities: { supports: { toolCalls: true, vision: true, reasoningEffort: false } } })
  expect(inference.models.find(m => m.id === 'meta-llama/Llama-3.3-70B')?.maxContextWindowTokens).toBe(131072)
})
