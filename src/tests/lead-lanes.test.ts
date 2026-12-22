import { expect } from 'claude-code/testing'
import { leadTurnEnded } from '../engine/engine'
import { ownerTyped, sessionEnd } from '../engine/app/symcc'
import { noteForLead, tellLead, turnClock, ROUTINE_LEAD_WINDOW_MS, OWNER_TURN_HOLD_MS, LEAD_RETRY_MS } from '../engine/app/tell'
import { S } from '../engine/app/state'
import { fakeHost } from './fake-host'
import { test as resetTest } from './reset'

type Timer = { at: number; run: () => void; cancelled: boolean }

// The owner's turn is timed by turnClock (Date.now); each test pins it to the fake clock below, so real time passing
// on a busy machine can't shorten a timer (T-1870). The runtime's Date is read-only, so it can't be pinned itself.
let now = 0
const test = (name: string, body: () => Promise<void>): void =>
  resetTest(name, async () => {
    const realNow = turnClock.now
    now = 0
    turnClock.now = () => now
    try {
      await body()
    } finally {
      turnClock.now = realNow
    }
  })

function world() {
  const timers: Timer[] = []
  const sent: { text: string; urgent: boolean }[] = []
  const { host } = fakeHost({
    lead: {
      send: async (text, how) => void sent.push({ text, urgent: how?.urgent === true }),
    },
    clock: {
      after: (ms, run) => {
        const timer = { at: now + ms, run, cancelled: false }
        timers.push(timer)
        return { cancel: () => void (timer.cancelled = true) }
      },
    },
  })

  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  const advance = async (ms: number) => {
    const end = now + ms
    while (true) {
      timers.sort((a, b) => a.at - b.at)
      const timer = timers.find(t => !t.cancelled && t.at <= end)
      if (!timer) break
      timer.cancelled = true
      now = timer.at
      timer.run()
      await settle()
    }
    now = end
    await settle()
  }
  return { host, sent, advance }
}

test('routine merge and org-mem lines 2.4 seconds apart share one delayed update', async () => {
  const w = world()
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  await w.advance(2400)
  tellLead(w.host, 'Suggested for org-mem: T-1', { kind: 'done' })
  await w.advance(ROUTINE_LEAD_WINDOW_MS - 2400 - 1)
  expect(w.sent).toEqual([])
  await w.advance(1)
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.text.indexOf('T-1 merged.')).toBeLessThan(w.sent[0]!.text.indexOf('Suggested for org-mem: T-1'))
  expect(w.sent[0]!.text).toContain('Nothing else; no questions, no new tasks unless something above needs them.')
})

test('routine lines wait for the owner turn to end; urgent lines still go promptly and every line arrives once', async () => {
  const w = world()
  ownerTyped('Add all of them')
  noteForLead('The owner approved T-3.')
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  tellLead(w.host, 'Suggested for org-mem: T-1', { kind: 'done' })
  await w.advance(ROUTINE_LEAD_WINDOW_MS)
  expect(w.sent).toEqual([])

  tellLead(w.host, 'The owner answered your question Q-1 (yes). Act on it.', { kind: 'done' })
  await w.advance(1499)
  expect(w.sent).toEqual([])
  await w.advance(1)
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.text).toContain('The owner answered your question Q-1')
  expect(w.sent[0]!.text).not.toContain('T-1 merged.')
  // the owner's own actions are no routine line: they go with the first update sent
  expect(w.sent[0]!.text).toContain('The owner approved T-3.')

  tellLead(w.host, 'T-2 needs you.', { urgent: true })
  await w.advance(1499)
  expect(w.sent).toHaveLength(1)
  await w.advance(1)
  expect(w.sent).toHaveLength(2)
  expect(w.sent[1]!.urgent).toBe(true)
  leadTurnEnded(w.host)
  await w.advance(0)
  expect(w.sent).toHaveLength(3)
  const joined = w.sent.map(s => s.text).join('\n')
  for (const line of ['T-1 merged.', 'Suggested for org-mem: T-1', 'The owner answered your question Q-1', 'T-2 needs you.', 'The owner approved T-3.']) {
    expect(joined.split(line).length - 1).toBe(1)
  }
  expect(w.sent[2]!.text).toContain('T-1 merged.')
  expect(w.sent[2]!.text.indexOf('T-1 merged.')).toBeLessThan(w.sent[2]!.text.indexOf('Suggested for org-mem: T-1'))
})

test('held routine lines release after five minutes when the owner turn has no end signal', async () => {
  const w = world()
  ownerTyped('Add all of them')
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  // tell.ts counts the hold from the owner's prompt with the real Date.now(), which this world's fake clock can't
  // stop: on a busy machine some real ms pass before tellLead sets the hold timer, and it is that much shorter.
  const realMsSpent = Date.now() - S.ownerTurnAt
  await w.advance(OWNER_TURN_HOLD_MS - realMsSpent - 1)
  expect(w.sent).toEqual([])
  await w.advance(realMsSpent + 1)
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.text).toContain('T-1 merged.')
})

test('the owner turn closes five minutes after the owner\'s prompt, so a later routine line waits only its own window', async () => {
  const w = world()
  tellLead(w.host, 'T-0 needs you.', { urgent: true })
  await w.advance(1500)
  expect(w.sent).toHaveLength(1)
  ownerTyped('hello')
  await w.advance(60 * 60_000)
  noteForLead('The owner approved T-3.')
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  await w.advance(ROUTINE_LEAD_WINDOW_MS)
  expect(w.sent).toHaveLength(2)
  expect(w.sent[1]!.text).toContain('T-1 merged.')
  expect(w.sent[1]!.text).toContain('The owner approved T-3.')
})

test('the session end lets every held line go at once, so a host that exits right after loses none', async () => {
  const w = world()
  ownerTyped('Add all of them')
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  tellLead(w.host, 'Suggested for org-mem: T-1', { kind: 'done' })
  await w.advance(1000)
  expect(w.sent).toEqual([])
  await sessionEnd(w.host)
  await w.advance(0)
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.text).toContain('T-1 merged.')
  expect(w.sent[0]!.text).toContain('Suggested for org-mem: T-1')
  await w.advance(OWNER_TURN_HOLD_MS)
  expect(w.sent).toHaveLength(1)
})

test('an urgent update whose send fails during the owner turn is retried at two minutes, as before', async () => {
  let fails = 1
  const w = world()
  const send = w.host.lead.send
  w.host.lead.send = async (text, how) => {
    if (fails-- > 0) throw new Error('busy')
    return send(text, how)
  }
  ownerTyped('hi')
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  tellLead(w.host, 'T-2 needs you.', { urgent: true })
  await w.advance(1500)
  expect(w.sent).toEqual([])
  await w.advance(LEAD_RETRY_MS - 1)
  expect(w.sent).toEqual([])
  await w.advance(1)
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.urgent).toBe(true)
  expect(w.sent[0]!.text).toContain('T-2 needs you.')
  expect(w.sent[0]!.text).not.toContain('T-1 merged.')
  leadTurnEnded(w.host)
  await w.advance(0)
  expect(w.sent).toHaveLength(2)
  expect(w.sent[1]!.text).toContain('T-1 merged.')
  const joined = w.sent.map(s => s.text).join('\n')
  for (const line of ['T-1 merged.', 'T-2 needs you.']) expect(joined.split(line).length - 1).toBe(1)
})

test('a lead turn end with no owner turn open does not cut a routine line\'s window short', async () => {
  const w = world()
  tellLead(w.host, 'T-1 merged.', { kind: 'done' })
  leadTurnEnded(w.host)
  await w.advance(ROUTINE_LEAD_WINDOW_MS - 1)
  expect(w.sent).toEqual([])
  await w.advance(1)
  expect(w.sent).toHaveLength(1)
})

test('a clock that runs a timer at once leaves each timer slot empty, so the next tellLead starts a new timer', async () => {
  const asked: number[] = []
  const sent: string[] = []
  const { host } = fakeHost({
    lead: { send: async text => void sent.push(text) },
    clock: {
      after: (ms, run) => {
        asked.push(ms)
        run()
        return { cancel: () => {} }
      },
    },
  })
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  const slotsEmpty = () => expect([S.leadTimer, S.leadRoutineTimer, S.leadHoldTimer]).toEqual([null, null, null])

  // the send timer (leadTimer)
  tellLead(host, 'T-1 needs you.')
  slotsEmpty()
  tellLead(host, 'T-2 needs you.')
  slotsEmpty()
  expect(asked.filter(ms => ms === 1500)).toHaveLength(2)

  // the routine window (leadRoutineTimer)
  await settle()
  tellLead(host, 'T-3 merged.', { kind: 'done' })
  slotsEmpty()
  await settle()
  tellLead(host, 'T-4 merged.', { kind: 'done' })
  slotsEmpty()
  expect(asked.filter(ms => ms === ROUTINE_LEAD_WINDOW_MS)).toHaveLength(2)

  // the owner's turn limit (leadHoldTimer): inside an owner's turn the routine window runs at once, then the turn limit does
  await settle()
  ownerTyped('hi')
  tellLead(host, 'T-5 merged.', { kind: 'done' })
  slotsEmpty()
  await settle()
  ownerTyped('again')
  tellLead(host, 'T-6 merged.', { kind: 'done' })
  slotsEmpty()
  expect(asked.filter(ms => ms > ROUTINE_LEAD_WINDOW_MS).length).toBeGreaterThanOrEqual(2)
  await settle()
  const joined = sent.join('\n')
  for (const line of ['T-1 needs you.', 'T-2 needs you.', 'T-3 merged.', 'T-4 merged.', 'T-5 merged.', 'T-6 merged.']) expect(joined).toContain(line)
})
