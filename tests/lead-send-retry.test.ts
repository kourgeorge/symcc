// T-490: a board update whose send to the lead fails is not lost: its lines go back to the front of the queue (still
// urgent if they were), one debug line is logged, and it goes out once with the next update, or after LEAD_RETRY_MS.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { fakeHost } from './fake-host'
import { leadQueue, urgentLines } from '../engine/app/state'
import { tellLead, noteForLead, takeBoardUpdate, LEAD_RETRY_MS } from '../engine/app/tell'
import type { LeadSend } from '../engine/host'

/** A host that wakes the lead at once, whose lead.send rejects `fails` times; its timers fire only when the test says. */
function world(fails: number) {
  const sent: { text: string; urgent: boolean }[] = []
  const logged: string[] = []
  const due: { ms: number; run: () => void; off: boolean }[] = []
  let left = fails
  const f = fakeHost({
    lead: {
      send: async (text: string, how?: LeadSend) => {
        if (left > 0) {
          left--
          throw new Error('the lead session is gone')
        }
        sent.push({ text, urgent: how?.urgent === true })
      },
    },
    clock: {
      after: (ms, run) => {
        const t = { ms, run, off: false }
        due.push(t)
        return { cancel: () => void (t.off = true) }
      },
    },
    ui: { log: (text, o) => void (o?.to === 'debug' && logged.push(text)) },
  })
  /** Runs the timers that are set now (and not cancelled), then lets the sends settle. */
  const tick = async () => {
    for (const t of due.splice(0)) if (!t.off) t.run()
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  return { host: f.host, sent, logged, due, tick }
}

test('a board update whose send fails goes back in the queue, still urgent, and arrives once with the next update', async () => {
  const w = world(1)
  noteForLead('The owner approved T-1')
  tellLead(w.host, 'T-5 needs you.', { urgent: true })
  await w.tick()
  // the send failed: nothing arrived, the line waits again (still urgent), one debug line
  expect(w.sent).toEqual([])
  expect(leadQueue).toEqual(['T-5 needs you.'])
  expect(urgentLines.has('T-5 needs you.')).toBe(true)
  expect(w.logged.length).toBe(1)
  expect(w.logged[0]).toContain('the lead session is gone')
  // not a tight loop: one retry, two minutes away
  expect(w.due.map(t => t.ms)).toEqual([LEAD_RETRY_MS])
  // the next update carries it at once (the retry wait is dropped), once and urgent
  tellLead(w.host, 'T-6 was merged.')
  expect(w.due.filter(t => !t.off).map(t => t.ms)).toEqual([1500])
  await w.tick()
  // the urgent line goes first in its own update; the routine one follows apart
  expect(w.sent.length).toBe(2)
  expect(w.sent[0]!.urgent).toBe(true)
  expect(w.sent[0]!.text).toContain('Meanwhile (nothing to answer):\n- The owner approved T-1\n\nT-5 needs you.')
  expect(w.sent[0]!.text).not.toContain('T-6 was merged.')
  expect(w.sent[1]!.urgent).toBe(false)
  expect(w.sent[1]!.text).toContain('T-6 was merged.')
  expect(leadQueue).toEqual([])
  expect(urgentLines.size).toBe(0)
  // nothing more goes out
  await w.tick()
  expect(w.sent.length).toBe(2)
})

test('with no new update, a failed board update is tried again after the retry wait, and not sent twice', async () => {
  const w = world(1)
  tellLead(w.host, 'T-7 failed its tests.')
  await w.tick()
  expect(w.sent).toEqual([])
  await w.tick() // the retry timer
  expect(w.sent.length).toBe(1)
  expect(w.sent[0]!.urgent).toBe(false)
  expect(w.sent[0]!.text).toContain('T-7 failed its tests.')
  expect(w.due).toEqual([])
  expect(w.logged.length).toBe(1)
})

test('an urgent line and a routine line queued together go out as two updates, urgent first', async () => {
  const w = world(0)
  tellLead(w.host, '✓ T-5 merged.')
  tellLead(w.host, 'T-6 needs you.', { urgent: true })
  await w.tick()
  expect(w.sent.map(x => x.urgent)).toEqual([true, false])
  expect(w.sent[0]!.text).toContain('T-6 needs you.')
  expect(w.sent[0]!.text).not.toContain('T-5 merged')
  expect(w.sent[1]!.text).toContain('✓ T-5 merged.')
})

test('a failed urgent send does not make the routine update urgent, and both are retried', async () => {
  const w = world(1)
  tellLead(w.host, '✓ T-5 merged.')
  tellLead(w.host, 'T-6 needs you.', { urgent: true })
  await w.tick()
  // the urgent send failed; the routine one went out, not urgent
  expect(w.sent.map(x => x.urgent)).toEqual([false])
  expect(leadQueue).toEqual(['T-6 needs you.'])
  expect(urgentLines.has('T-6 needs you.')).toBe(true)
  await w.tick() // the retry timer
  expect(w.sent.map(x => x.urgent)).toEqual([false, true])
  expect(w.sent[1]!.text).toContain('T-6 needs you.')
})

test('takeBoardUpdate returns one text with every waiting line', () => {
  const w = world(0)
  tellLead(w.host, 'a routine line')
  tellLead(w.host, 'an urgent line', { urgent: true })
  const text = takeBoardUpdate()!
  expect(text).toContain('a routine line')
  expect(text).toContain('an urgent line')
  expect(text.split('Board update:').length).toBe(2)
  expect(leadQueue).toEqual([])
  expect(urgentLines.size).toBe(0)
})
