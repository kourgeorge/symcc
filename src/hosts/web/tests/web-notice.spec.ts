// T-2045: the web board plays symcc's notices in the browser (web-notice.ts): voice says the line, sound N chimes (done
// and needs you apart, each set its own), off and "Sound on this device: off" play nothing, and nothing before the first tap.
import { expect, test } from 'bun:test'
import { DEVICE_SOUND_KEY } from '../web-words'
import { chimeTones, deviceSoundOn, playOnPage, setDeviceSound, startWebNotices, WAKE_MS, type AudioLike, type NoticeWindow, type WebNotice } from '../web-notice'

type Handler = (e: { data?: unknown }) => void
/** A browser window as far as the player uses it: its events, storage, speech and Web Audio, each kept for the test. */
function fakeWindow(stored: Record<string, string> = {}) {
  const on = new Map<string, Handler[]>()
  const docOn = new Map<string, Handler[]>()
  const add = (m: Map<string, Handler[]>) => (t: string, f: Handler) => void m.set(t, [...(m.get(t) ?? []), f])
  const remove = (m: Map<string, Handler[]>) => (t: string, f: Handler) => void m.set(t, (m.get(t) ?? []).filter(g => g !== f))
  const spoken: { text: string; volume: number }[] = []
  const tones: { hz: number; type: string }[] = []
  const store = { ...stored }
  const doc = { visibilityState: 'visible', addEventListener: add(docOn), removeEventListener: remove(docOn) }
  class Audio implements AudioLike {
    currentTime = 0
    destination = {}
    createOscillator() {
      const o = { type: '', hz: 0 }
      return {
        connect: () => undefined,
        get type() {
          return o.type
        },
        set type(v: string) {
          o.type = v
        },
        frequency: { setValueAtTime: (v: number) => void (o.hz = v), linearRampToValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
        start: () => void tones.push({ hz: o.hz, type: o.type }),
        stop: () => undefined,
      }
    }
    createGain() {
      const p = { setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined }
      return { connect: () => undefined, gain: p }
    }
  }
  class Say {
    volume = 1
    constructor(public text: string) {}
  }
  const w: NoticeWindow = {
    addEventListener: add(on),
    removeEventListener: remove(on),
    document: doc,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => void (store[k] = v) },
    speechSynthesis: { speak: u => void spoken.push({ text: (u as Say).text, volume: (u as Say).volume }) },
    SpeechSynthesisUtterance: Say,
    AudioContext: Audio,
  }
  const fire = (m: Map<string, Handler[]>, t: string, e: { data?: unknown } = {}) => (m.get(t) ?? []).forEach(f => f(e))
  return {
    w,
    store,
    doc,
    spoken,
    tones,
    tap: (t = 'pointerdown') => fire(on, t),
    send: (data: unknown) => fire(on, 'message', { data }),
    shown: () => fire(docOn, 'visibilitychange'),
    listeners: () => [...on.values(), ...docOn.values()].reduce((n, l) => n + l.length, 0),
  }
}

const notice = (more: Partial<WebNotice> = {}): WebNotice => ({ type: 'web-notice', line: 'symcc: T-3 done', needsYou: false, notify: 'voice', set: 1, ...more })
// what was spoken out loud (the unlock speaks an empty, silent line), and the tones of real chimes (not the unlock's silent one)
const said = (f: ReturnType<typeof fakeWindow>) => f.spoken.filter(s => s.text).map(s => s.text)
const chimed = (f: ReturnType<typeof fakeWindow>) => f.tones.slice(1)

test('nothing plays before the first tap; after it, voice speaks the line with speechSynthesis', () => {
  const f = fakeWindow()
  const stop = startWebNotices(f.w, () => 100_000)
  f.send(notice())
  f.send(notice({ notify: 'sound 3', set: 3 }))
  expect(f.spoken).toEqual([])
  expect(f.tones).toEqual([])

  f.tap()
  // the tap wakes speech and audio, silently, and plays nothing that came before it
  expect(f.spoken).toEqual([{ text: '', volume: 0 }])
  expect(f.tones.length).toBe(1)
  f.send(notice({ line: 'symcc: T-3 done' }))
  f.send(notice({ line: 'symcc: T-9 needs you', needsYou: true }))
  expect(said(f)).toEqual(['symcc: T-3 done', 'symcc: T-9 needs you'])
  // a second tap does not unlock again
  f.tap('click')
  expect(f.spoken.length).toBe(3)
  stop()
  expect(f.listeners()).toBe(0)
  f.send(notice())
  expect(said(f).length).toBe(2)
})

test('sound N plays a chime: done and needs you differ, and each set has its own', () => {
  const f = fakeWindow()
  startWebNotices(f.w, () => 100_000)
  f.tap('touchend')
  f.send(notice({ notify: 'sound 2', set: 2 }))
  const done = chimed(f)
  expect(done).toEqual(chimeTones(2, false).map(t => ({ hz: t.hz, type: t.wave })))
  f.tones.length = 1
  f.send(notice({ notify: 'sound 2', set: 2, needsYou: true }))
  const needs = chimed(f)
  expect(needs).toEqual(chimeTones(2, true).map(t => ({ hz: t.hz, type: t.wave })))
  expect(JSON.stringify(needs) === JSON.stringify(done)).toBe(false)
  expect(said(f)).toEqual([])

  const sets = [1, 2, 3, 4, 5, 6, 7].map(s => JSON.stringify(chimeTones(s, false)))
  expect(new Set(sets).size).toBe(7)
  const needSets = [1, 2, 3, 4, 5, 6, 7].map(s => JSON.stringify(chimeTones(s, true)))
  expect(new Set(needSets).size).toBe(7)
  // a set out of range or not a number still chimes (as set 1, or the nearest)
  expect(chimeTones(0, false)).toEqual(chimeTones(1, false))
  expect(chimeTones(99, true)).toEqual(chimeTones(7, true))
  expect(chimeTones(Number.NaN, false)).toEqual(chimeTones(1, false))
})

test('off, an unknown choice, other messages and "Sound on this device: off" play nothing', () => {
  const f = fakeWindow()
  startWebNotices(f.w, () => 100_000)
  f.tap()
  f.send(notice({ notify: 'off' }))
  f.send(notice({ notify: 'sound 9' }))
  f.send(notice({ line: '' }))
  f.send({ type: 'view', tasks: [] })
  f.send(null)
  f.send('symcc: T-3 done')
  expect(said(f)).toEqual([])
  expect(chimed(f)).toEqual([])

  setDeviceSound(f.w.localStorage, false)
  expect(f.store[DEVICE_SOUND_KEY]).toBe('off')
  f.send(notice())
  f.send(notice({ notify: 'sound 1' }))
  expect(said(f)).toEqual([])
  expect(chimed(f)).toEqual([])
  // set on again, the next notice plays
  setDeviceSound(f.w.localStorage, true)
  f.send(notice())
  expect(said(f)).toEqual(['symcc: T-3 done'])

  // a browser set off before the page opened stays off
  const g = fakeWindow({ [DEVICE_SOUND_KEY]: 'off' })
  startWebNotices(g.w, () => 100_000)
  g.tap()
  g.send(notice())
  expect(said(g)).toEqual([])
})

test('"Sound on this device" is on by default and when storage fails', () => {
  expect(deviceSoundOn(undefined)).toBe(true)
  expect(deviceSoundOn({ getItem: () => null, setItem: () => undefined })).toBe(true)
  expect(deviceSoundOn({ getItem: () => 'on', setItem: () => undefined })).toBe(true)
  expect(deviceSoundOn({ getItem: () => 'off', setItem: () => undefined })).toBe(false)
  const broken = {
    getItem: (): string | null => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('denied')
    },
  }
  expect(deviceSoundOn(broken)).toBe(true)
  expect(setDeviceSound(broken, false)).toBe(false)
})

test('nothing plays while the page is hidden, nor what was held while it was (it is not kept for later)', () => {
  let now = 100_000
  const f = fakeWindow()
  startWebNotices(f.w, () => now)
  f.tap()
  f.doc.visibilityState = 'hidden'
  f.shown()
  f.send(notice({ line: 'symcc: T-1 done' }))
  expect(said(f)).toEqual([])
  // back on screen: what comes at once was held while hidden and is dropped; a new one later plays
  f.doc.visibilityState = 'visible'
  f.shown()
  f.send(notice({ line: 'symcc: T-1 done' }))
  expect(said(f)).toEqual([])
  now += WAKE_MS + 1
  f.send(notice({ line: 'symcc: T-2 done' }))
  expect(said(f)).toEqual(['symcc: T-2 done'])
})

test('a browser with no speech or Web Audio plays nothing and does not throw', () => {
  const f = fakeWindow()
  const bare: NoticeWindow = { ...f.w, speechSynthesis: undefined, SpeechSynthesisUtterance: undefined, AudioContext: undefined }
  startWebNotices(bare, () => 100_000)
  f.tap()
  f.send(notice())
  f.send(notice({ notify: 'sound 5', set: 5 }))
  expect(f.spoken).toEqual([])
  expect(f.tones).toEqual([])
})

test("T-2133: the logo's double click plays the engine's sound in the page: the chime or speechSynthesis, else says why not", () => {
  const f = fakeWindow()
  const stop = startWebNotices(f.w, () => 100_000)
  // the double click is a tap: it unlocks the audio first
  f.tap('pointerdown')
  expect(playOnPage({ notify: 'sound 3', set: 3, line: 'symcc: web app' })).toBe('')
  expect(chimed(f)).toEqual(chimeTones(3, false).map(t => ({ hz: t.hz, type: t.wave })))
  expect(playOnPage({ notify: 'voice', set: 2, line: 'symcc: web app' })).toBe('')
  expect(said(f)).toEqual(['symcc: web app'])
  // played even right after the page came back on screen (it is a click, not a held notice)
  f.shown()
  expect(playOnPage({ notify: 'voice', set: 2, line: 'symcc: web app' })).toBe('')
  expect(said(f).length).toBe(2)
  // "Sound on this device: off" plays nothing and says so
  setDeviceSound(f.w.localStorage, false)
  expect(playOnPage({ notify: 'sound 3', set: 3, line: 'x' })).toBe('sound is off on this device')
  expect(said(f).length).toBe(2)
  setDeviceSound(f.w.localStorage, true)
  stop()
  expect(playOnPage({ notify: 'sound 3', set: 3, line: 'x' })).toBe('could not play sound 3 on this device')
  // a browser with no speech or Web Audio says it could not play
  const bare: NoticeWindow = { ...f.w, speechSynthesis: undefined, SpeechSynthesisUtterance: undefined, AudioContext: undefined }
  startWebNotices(bare, () => 100_000)
  f.tap()
  expect(playOnPage({ notify: 'voice', set: 1, line: 'symcc: web app' })).toBe('could not play voice on this device')
  expect(playOnPage({ notify: 'sound 2', set: 2, line: 'symcc: web app' })).toBe('could not play sound 2 on this device')
})
