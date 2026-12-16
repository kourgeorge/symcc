// T-1680: the lead's news as a subscription (onLeadNews) plus a lasting log with ids (.symcc/lead-news.jsonl, leadNewsSince).
// The text the lead gets is unchanged (the existing tests read it); here: listeners in order, unsubscribe, a throwing
// listener, the log's ids, rotation, and catching up after a "restart".
import { expect } from 'claude-code/testing'
import { onLeadNews, leadNewsSince, leadNewsWritten, resetLeadNews, publishNews, LEAD_NEWS_MAX_BYTES, type LeadNews } from '../engine/app/lead-news'
import { ROUTINE_LEAD_WINDOW_MS, tellLead, takeBoardUpdate } from '../engine/app/tell'
import { S } from '../engine/app/state'
import type { HostRunResult } from '../engine/host'
import { appendLineRun, fakeHost, memoryFs, done } from './fake-host'
import { test } from './reset'

const ROOT = '/repo'
const LOG = `${ROOT}/.symcc/lead-news.jsonl`

function world() {
  const files = new Map<string, string>()
  const timers: { ms: number; run: () => void }[] = []
  const { host } = fakeHost({
    fs: memoryFs(files),
    run: async (argv): Promise<HostRunResult> => (appendLineRun(files, argv) ? done() : done()),
    clock: { after: (ms, run) => (timers.push({ ms, run }), { cancel: () => undefined }) },
  })
  host.features = { ...host.features, wakeLead: 'next-turn' }
  S.root = ROOT
  S.enabledNow = true
  return { host, files, timers }
}

const tell = async (w: ReturnType<typeof world>, text: string) => {
  tellLead(w.host, text, { kind: 'done' })
  const timer = w.timers.at(-1)
  if (!timer || timer.ms !== ROUTINE_LEAD_WINDOW_MS) throw new Error('the routine update timer was not scheduled')
  timer.run()
  const update = takeBoardUpdate()
  await leadNewsWritten()
  return update
}

test('T-1680: a listener gets each update in order; unsubscribing stops it; the update text is what the lead gets', async () => {
  const w = world()
  const got: LeadNews[] = []
  const off = onLeadNews(n => void got.push(n))
  const u1 = await tell(w, '✓ T-1 "A" merged.')
  await tell(w, '✓ T-2 "B" merged.')
  expect(got.map(n => n.id)).toEqual([1, 2])
  expect(got[0]!.text).toBe(u1!)
  expect(got[0]!.tasks).toEqual(['T-1'])
  expect(got[0]!.urgent).toBe(false)
  off()
  await tell(w, '✓ T-3 "C" merged.')
  expect(got.length).toBe(2)
})

test('T-1680: a throwing listener stops no other and not the engine', async () => {
  const w = world()
  const got: number[] = []
  const a = onLeadNews(() => {
    throw new Error('boom')
  })
  const b = onLeadNews(async () => {
    throw new Error('late boom')
  })
  const c = onLeadNews(n => void got.push(n.id))
  const update = await tell(w, '✓ T-1 "A" merged.')
  expect(update).toContain('T-1')
  expect(got).toEqual([1])
  a()
  b()
  c()
})

test('T-1680: the log has the updates with increasing ids; leadNewsSince returns only what came after, also after a restart', async () => {
  const w = world()
  const { files } = w
  for (let i = 1; i <= 4; i++) await tell(w, `✓ T-${i} "x" merged.`)
  const lines = files.get(LOG)!.trim().split('\n').map(l => JSON.parse(l))
  expect(lines.map(l => l.id)).toEqual([1, 2, 3, 4])
  const since2 = await leadNewsSince(w.host, 2)
  expect(since2.updates.map(n => n.id)).toEqual([3, 4])
  expect(since2.last).toBe(4)
  expect((await leadNewsSince(w.host, 4)).updates).toEqual([])
  expect((await leadNewsSince(w.host)).updates.length).toBe(4)
  // a restart: a fresh session reads the old file and goes on from its last id
  resetLeadNews()
  S.root = ROOT
  S.enabledNow = true
  await tell(w, '✓ T-5 "x" merged.')
  expect((await leadNewsSince(w.host, 3)).updates.map(n => n.id)).toEqual([4, 5])
})

test('T-1680: the log moves to an archive past its size limit', async () => {
  const w = world()
  const { files } = w
  const big = 'x'.repeat(LEAD_NEWS_MAX_BYTES / 2 + 10)
  for (let i = 0; i < 4; i++) {
    publishNews({ urgent: false, text: `${big} ${i}` }, w.host)
    await leadNewsWritten()
  }
  expect([...files.keys()].some(k => k.includes('lead-news-archive-'))).toBe(true)
  expect((await leadNewsSince(w.host)).updates.length).toBeGreaterThan(0)
})
