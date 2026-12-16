// T-1732: a role's `model:` on Cursor goes through the engine's pickModel against the SDK's model list: a family word
// lands on a listed model of that family, an unlisted name falls back with a why, and with no list it goes as before.
import { test, expect } from 'bun:test'
import { sdkAgents } from '../agents'
import type { SdkModelInfo } from '../sdk'
import { fakeSdk, until } from './fake-sdk'

const info = (id: string): SdkModelInfo => ({ id, label: id, options: [], variants: [{ params: {}, isDefault: true }] })

async function started(models: SdkModelInfo[] | Error, model: string | undefined, o: { workerModel?: string; leadModel?: string } = {}) {
  const sdk = fakeSdk(async () => ({ status: 'finished', result: 'ok' }), models instanceof Error ? [] : models)
  let listings = 0
  if (models instanceof Error)
    sdk.models = async () => {
      listings++
      throw models
    }
  const lines: string[] = []
  const agents = sdkAgents({
    sdk,
    model: 'lead-sdk-model',
    ...(o.workerModel ? { workerModel: o.workerModel } : {}),
    ...(o.leadModel ? { leadModel: () => o.leadModel } : {}),
    onEnd: () => undefined,
    onTool: async () => '',
    log: l => void lines.push(l),
  })
  const spawn = async (m: string | undefined) => {
    const at = sdk.agents.length
    await agents.spawn({ kind: 'worker', prompt: 'do it', name: 'w', description: 'T-1', cwd: '/tmp', ...(m ? { model: m } : {}) })
    await until(() => sdk.agents[at]?.turns.length === 1)
    return sdk.agents[at]!.options.model
  }
  const first = await spawn(model)
  const again = await spawn(model)
  await agents.stopAll()
  return { model: first, again, lines, listings: () => listings }
}

test('a role model "sonnet" starts the agent on the listed Sonnet', async () => {
  const r = await started([info('claude-4.5-sonnet'), info('gpt-5')], 'sonnet')
  expect(r.model).toBe('claude-4.5-sonnet')
  expect(r.lines.some(l => /sonnet isn't available here; used claude-4\.5-sonnet/.test(l))).toBe(true)
})

test('with no Sonnet listed, "sonnet" uses the worker model, else the lead model, else the default, and says why', async () => {
  const list = [info('gpt-5'), info('composer-2.5')]
  const w = await started(list, 'sonnet', { workerModel: 'gpt-5' })
  expect(w.model).toBe('gpt-5')
  expect(w.lines.some(l => /sonnet isn't available here; used gpt-5/.test(l))).toBe(true)
  const lead = await started(list, 'sonnet', { leadModel: 'composer-2.5' })
  expect(lead.model).toBe('composer-2.5')
  expect(lead.lines.some(l => /sonnet isn't available here; used composer-2\.5/.test(l))).toBe(true)
  const def = await started(list, 'sonnet')
  expect(def.model).toBe('lead-sdk-model')
})

test('an unlisted "foo-model" falls back with a why instead of going to the SDK as written; a listed name goes as is', async () => {
  const r = await started([info('claude-4.5-sonnet'), info('gpt-5')], 'foo-model')
  expect(r.model).toBe('lead-sdk-model')
  expect(r.lines.some(l => /foo-model isn't available here; used lead-sdk-model/.test(l))).toBe(true)
  const ok = await started([info('claude-4.5-sonnet'), info('gpt-5')], 'gpt-5')
  expect(ok.model).toBe('gpt-5')
  expect(ok.lines.some(l => /isn't available/.test(l))).toBe(false)
})

test('"inherit" and no model behave as before: the worker model, else the lead model', async () => {
  const list = [info('claude-4.5-sonnet'), info('gpt-5')]
  expect((await started(list, 'inherit')).model).toBe('lead-sdk-model')
  expect((await started(list, 'inherit', { workerModel: 'gpt-5' })).model).toBe('gpt-5')
  expect((await started(list, undefined, { leadModel: 'claude-4.5-sonnet' })).model).toBe('claude-4.5-sonnet')
})

test('a failing model list keeps the old rule, and the next start still lists again and works', async () => {
  const r = await started(new Error('offline'), 'sonnet')
  expect([r.model, r.again]).toEqual(['lead-sdk-model', 'lead-sdk-model'])
  expect(r.listings()).toBe(2)
  expect(r.lines.some(l => /couldn't list Cursor's models: offline/.test(l))).toBe(true)
  const named = await started(new Error('offline'), 'foo-model')
  expect([named.model, named.again]).toEqual(['foo-model', 'foo-model'])
})
