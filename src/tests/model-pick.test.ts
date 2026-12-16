// T-1730: pickModel turns a role's or scout's model: into a model the client has, one rule for every client.
import { expect, test } from 'claude-code/testing'
import { modelVersion, pickModel, type ModelRef } from '../engine/core/model-pick'

const BED_NEW = { id: 'anthropic.claude-sonnet-4-5-20250929-v1:0', provider: 'bedrock' }
const BED_OLD = { id: 'anthropic.claude-sonnet-4-20250514-v1:0', provider: 'bedrock' }
const LEAD = { id: 'gpt-5', provider: 'openai' }

test('rule 1: no name, inherit or default gives the lead model; with no lead, none', () => {
  for (const n of [undefined, '', 'inherit', 'default']) {
    expect(pickModel(n, [BED_NEW], LEAD)).toEqual({ model: LEAD })
    expect(pickModel(n, [BED_NEW])).toEqual({})
    expect(pickModel(n, undefined)).toEqual({})
  }
})

test('rule 2: no list passes the name through as written, with no why', () => {
  expect(pickModel('sonnet', undefined, LEAD)).toEqual({ model: { id: 'sonnet' } })
  expect(pickModel('openai/gpt-5', undefined)).toEqual({ model: { id: 'openai/gpt-5' } })
})

test('rule 3: an exact id or provider/id match is used with no why', () => {
  const list = [{ id: 'claude-sonnet-4-5', provider: 'a' }, { id: 'gpt-5', provider: 'openai' }]
  expect(pickModel('gpt-5', list)).toEqual({ model: { id: 'gpt-5', provider: 'openai' } })
  expect(pickModel('a/claude-sonnet-4-5', list)).toEqual({ model: { id: 'claude-sonnet-4-5', provider: 'a' } })
})

test('rule 4: a family word picks the newest of that family, in either list order', () => {
  for (const list of [[BED_OLD, BED_NEW], [BED_NEW, BED_OLD]]) {
    const p = pickModel('sonnet', list)
    expect(p.model).toEqual(BED_NEW)
    expect(p.why).toBe(`sonnet isn't available here; used bedrock/${BED_NEW.id}`)
  }
  for (const list of [[{ id: 'claude-sonnet-5' }, { id: 'claude-sonnet-5-5' }], [{ id: 'claude-sonnet-5-5' }, { id: 'claude-sonnet-5' }]]) {
    expect(pickModel('claude-sonnet-4-5', list).model).toEqual({ id: 'claude-sonnet-5-5' })
  }
  expect(pickModel('opus[1m]', [{ id: 'claude-sonnet-5-5' }, { id: 'claude-opus-5-5' }]).model).toEqual({ id: 'claude-opus-5-5' })
})

test('rule 4: versions read the numbers next to the family word, ignoring dates and provider tails', () => {
  expect(modelVersion('claude-3-5-sonnet', 'sonnet')).toEqual([3, 5])
  expect(modelVersion('claude-3-5-sonnet-20241022', 'sonnet')).toEqual([3, 5])
  expect(modelVersion('claude-sonnet-4-5', 'sonnet')).toEqual([4, 5])
  expect(modelVersion('claude-sonnet-4', 'sonnet')).toEqual([4, 0])
  expect(modelVersion(BED_OLD.id, 'sonnet')).toEqual([4, 0])
  expect(modelVersion('claude-sonnet-4-5@20250929', 'sonnet')).toEqual([4, 5])
  expect(pickModel('sonnet', [{ id: 'claude-sonnet-4' }, { id: 'claude-3-5-sonnet' }]).model).toEqual({ id: 'claude-sonnet-4' })
})

test("rule 4: the lead's provider wins a tie, then no preview, then alphabetical", () => {
  const list: ModelRef[] = [{ id: 'claude-sonnet-4-5', provider: 'b' }, { id: 'claude-sonnet-4-5', provider: 'c' }, { id: 'claude-sonnet-4-5', provider: 'a' }]
  expect(pickModel('sonnet', list, { id: 'x', provider: 'c' }).model).toEqual({ id: 'claude-sonnet-4-5', provider: 'c' })
  expect(pickModel('sonnet', list, LEAD).model).toEqual({ id: 'claude-sonnet-4-5', provider: 'a' })
  expect(pickModel('sonnet', [{ id: 'claude-sonnet-4-5-preview' }, { id: 'claude-sonnet-4-5' }]).model).toEqual({ id: 'claude-sonnet-4-5' })
})

test('rule 4: the family must be a whole word (personnet is not sonnet)', () => {
  const p = pickModel('sonnet', [{ id: 'personnet-2' }, { id: 'gpt-5' }], { id: 'lead-x' })
  expect(p.model).toEqual({ id: 'lead-x' })
  expect(pickModel('sonnet', [{ id: 'gpt-5' }, { id: 'personnet-2' }]).model).toEqual({ id: 'gpt-5' })
  expect(pickModel('personnet', [{ id: 'claude-sonnet-4' }, { id: 'x/personnet' }]).model).toEqual({ id: 'x/personnet' })
})

test('rule 5: a listed id ending in /<name> is used, with why', () => {
  const p = pickModel('gpt-5', [{ id: 'claude-sonnet-4' }, { id: 'openai/gpt-5' }])
  expect(p.model).toEqual({ id: 'openai/gpt-5' })
  expect(p.why).toBe("gpt-5 isn't available here; used openai/gpt-5")
  expect(pickModel('gpt-5', [{ id: 'gpt-5', provider: 'openai' }, { id: 'zz' }]).why).toBeUndefined()
})

test("rule 6: else the lead's model, else the first listed one, with why", () => {
  const list = [{ id: 'm1', provider: 'p' }, { id: 'm2' }]
  expect(pickModel('foo', list, LEAD)).toEqual({ model: LEAD, why: "foo isn't available here; used openai/gpt-5" })
  expect(pickModel('foo', list)).toEqual({ model: { id: 'm1', provider: 'p' }, why: "foo isn't available here; used p/m1" })
  const none = pickModel('foo', [])
  expect(none.model).toBeUndefined()
  expect(typeof none.why).toBe('string')
})

test('T-1733: Inherit, DEFAULT and other capitals are rule 1 too', () => {
  for (const n of ['Inherit', 'INHERIT', 'Default', 'DEFAULT', ' inherit ']) {
    expect(pickModel(n, [BED_NEW], LEAD)).toEqual({ model: LEAD })
    expect(pickModel(n, [BED_NEW])).toEqual({})
  }
})

test('T-1733: a size tag like 1m or 200k is not read as a minor version', () => {
  expect(modelVersion('claude-sonnet-4-1m', 'sonnet')).toEqual([4, 0])
  expect(modelVersion('claude-sonnet-4-200k', 'sonnet')).toEqual([4, 0])
  expect(modelVersion('claude-sonnet-4-5-1m', 'sonnet')).toEqual([4, 5])
  for (const list of [[{ id: 'claude-sonnet-4-1m' }, { id: 'claude-sonnet-4-0' }, { id: 'claude-sonnet-4-5' }], [{ id: 'claude-sonnet-4-5' }, { id: 'claude-sonnet-4-1m' }]]) {
    expect(pickModel('sonnet', list).model).toEqual({ id: 'claude-sonnet-4-5' })
  }
})
