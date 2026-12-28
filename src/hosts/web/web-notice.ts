// T-2045: the web board says or chimes symcc's notices in the browser, as the driving computer does through its speakers
// (engine voice.ts). The engine writes each notice once (its line, needs you or not, the choice and sound set), the front
// (web-front.ts) tells the tabs listening then {type:'web-notice'}, and this file plays it: voice through speechSynthesis,
// sound N as a short chime of Web Audio tones made here (no sound files). A browser plays only after a tap, so the first
// tap or key on the page unlocks it; a notice plays only while the page is on screen, and none is kept for later.
// T-2133: the logo's double click plays the board's sound here too (playOnPage), with the sound the engine picked.
// No DOM types here (the root typecheck has none): the browser's parts are typed as far as this file uses them.

import { DEVICE_SOUND_KEY } from './web-words'

/** What a tab is told of one notice: the line said, whether it needs you, the choice ('voice' or 'sound N') and its set. */
export type WebNotice = { type: 'web-notice'; line: string; needsYou: boolean; notify: string; set: number }

/** One tone of a chime: its pitch, when it starts after the first (seconds), how long it sounds, and its wave. */
export type Tone = { hz: number; at: number; len: number; wave: 'sine' | 'triangle' | 'square' | 'sawtooth' }

/** A notice that comes this soon after the page came back on screen was held while it was hidden: it is not played. */
export const WAKE_MS = 1500

// each set's own pitch (C5 up the scale) and wave, so sets 1-7 sound apart as the computer's sounds do
const SET_HZ = [523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77]
const SET_WAVE: Tone['wave'][] = ['sine', 'triangle', 'sine', 'triangle', 'sine', 'triangle', 'sine']

/** The chime of sound set `set` (1-7): done rises in two notes, needs you calls three times, high-low-high. */
export function chimeTones(set: number, needsYou: boolean): Tone[] {
  const i = Math.min(Math.max(Math.round(set) || 1, 1), 7) - 1
  const hz = SET_HZ[i]!
  const wave = SET_WAVE[i]!
  if (!needsYou)
    return [
      { hz, at: 0, len: 0.16, wave },
      { hz: hz * 1.5, at: 0.14, len: 0.3, wave },
    ]
  return [
    { hz: hz * 2, at: 0, len: 0.12, wave },
    { hz: hz * 1.5, at: 0.13, len: 0.12, wave },
    { hz: hz * 2, at: 0.26, len: 0.28, wave },
  ]
}

/** What the player needs of the browser (tests give their own). */
export type NoticeDevice = {
  /** says `line` aloud (false: this browser has no speech) */
  speak: (line: string) => boolean | void
  /** plays `tones` (false: this browser has no audio) */
  chime: (tones: Tone[]) => boolean | void
  /** on the first tap: gets the browser's audio and speech going (they play only from a tap) */
  unlock: () => void
  /** whether the page is on screen */
  visible: () => boolean
  /** "Sound on this device" */
  soundOn: () => boolean
  now: () => number
}

export type NoticePlayer = {
  /** a tap, click or key on the page */
  tap: () => void
  /** the page came back on screen */
  shown: () => void
  /** plays message `m` if it is a notice this page should play now: what it did, or null */
  play: (m: unknown) => 'voice' | 'sound' | null
  /** T-2133: plays the logo's sound `s` now (a double click on it): '' when it played, else why not */
  now: (s: PageSound) => string
}

/** T-2133: the logo's sound as the engine worked it out (engine voice.ts PageSound): the choice, its set and the line voice says. */
export type PageSound = { notify: string; set: number; line: string }

export function noticePlayer(d: NoticeDevice): NoticePlayer {
  let unlocked = false
  let shownAt = -Infinity
  return {
    tap() {
      if (unlocked) return
      unlocked = true
      d.unlock()
    },
    shown() {
      shownAt = d.now()
    },
    play(m) {
      const n = m as Partial<WebNotice> | null
      if (n?.type !== 'web-notice' || typeof n.line !== 'string' || typeof n.notify !== 'string') return null
      if (!unlocked || !d.visible() || !d.soundOn() || d.now() - shownAt < WAKE_MS) return null
      if (n.notify === 'voice') {
        if (!n.line) return null
        d.speak(n.line)
        return 'voice'
      }
      if (!/^sound [1-7]$/.test(n.notify)) return null
      d.chime(chimeTones(typeof n.set === 'number' ? n.set : 1, n.needsYou === true))
      return 'sound'
    },
    now(s) {
      if (!d.soundOn()) return 'sound is off on this device'
      if (!unlocked) {
        unlocked = true
        d.unlock()
      }
      if (s.notify === 'voice') return s.line && d.speak(s.line) !== false ? '' : 'could not play voice on this device'
      if (!/^sound [1-7]$/.test(s.notify)) return `could not play ${s.notify} on this device`
      return d.chime(chimeTones(s.set, false)) !== false ? '' : `could not play ${s.notify} on this device`
    },
  }
}

type Store = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }

/** This browser's localStorage, if it lets the page have one. */
export const browserStore = (): Store | undefined => {
  try {
    return (globalThis as { localStorage?: Store }).localStorage
  } catch {
    return undefined
  }
}

/** "Sound on this device": on unless this browser was set off (or has no storage). */
export const deviceSoundOn = (store: Store | undefined): boolean => {
  try {
    return store?.getItem(DEVICE_SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}
/** Sets "Sound on this device" in this browser; what it is now. */
export const setDeviceSound = (store: Store | undefined, on: boolean): boolean => {
  try {
    store?.setItem(DEVICE_SOUND_KEY, on ? 'on' : 'off')
  } catch {
    // a browser with storage off keeps it for this page only
  }
  return on
}

type Param = { setValueAtTime: (v: number, t: number) => void; linearRampToValueAtTime: (v: number, t: number) => void; exponentialRampToValueAtTime: (v: number, t: number) => void }
type AudioNodeLike = { connect: (to: unknown) => unknown }
export type AudioLike = {
  currentTime: number
  state?: string
  destination: unknown
  resume?: () => unknown
  createOscillator: () => AudioNodeLike & { type: string; frequency: Param; start: (t: number) => void; stop: (t: number) => void }
  createGain: () => AudioNodeLike & { gain: Param }
}

/** Plays `tones` on `ctx`: each a soft tone (at `volume`) that fades out. */
export function playTones(ctx: AudioLike, tones: Tone[], volume = 0.25): void {
  const t0 = ctx.currentTime + 0.02
  for (const t of tones) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = t.wave
    osc.frequency.setValueAtTime(t.hz, t0 + t.at)
    gain.gain.setValueAtTime(0.0001, t0 + t.at)
    gain.gain.linearRampToValueAtTime(Math.max(volume, 0.0001), t0 + t.at + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + t.at + t.len)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(t0 + t.at)
    osc.stop(t0 + t.at + t.len + 0.02)
  }
}

type Listen = (type: string, f: (e: { data?: unknown }) => void, capture?: boolean) => void
/** The parts of the browser's window the web board's notices use. */
export type NoticeWindow = {
  addEventListener: Listen
  removeEventListener: Listen
  document: { visibilityState: string; addEventListener: Listen; removeEventListener: Listen }
  localStorage?: Store
  speechSynthesis?: { speak: (u: unknown) => void; resume?: () => void }
  SpeechSynthesisUtterance?: new (text: string) => { volume: number }
  AudioContext?: new () => AudioLike
  webkitAudioContext?: new () => AudioLike
}

const TAPS = ['pointerdown', 'touchend', 'click', 'keydown']

let pagePlayer: ((s: PageSound) => string) | null = null
/** T-2133: plays the logo's sound `s` in this page (once startWebNotices runs): '' when it played, else why not. */
export function playOnPage(s: PageSound): string {
  return pagePlayer ? pagePlayer(s) : `could not play ${s.notify} on this device`
}

/** Starts playing the web board's notices in this window; returns what stops it. */
export function startWebNotices(w: NoticeWindow, now: () => number = Date.now): () => void {
  let audio: AudioLike | undefined
  const store = (() => {
    try {
      return w.localStorage
    } catch {
      return undefined
    }
  })()
  const player = noticePlayer({
    speak: line => {
      const Say = w.SpeechSynthesisUtterance
      if (!Say || !w.speechSynthesis) return false
      w.speechSynthesis.resume?.()
      w.speechSynthesis.speak(new Say(line))
      return true
    },
    chime: tones => {
      if (!audio) return false
      if (audio.state === 'suspended') audio.resume?.()
      playTones(audio, tones)
      return true
    },
    unlock: () => {
      try {
        const Ctx = w.AudioContext ?? w.webkitAudioContext
        audio = Ctx ? new Ctx() : undefined
        audio?.resume?.()
        // a phone's audio wakes only for a sound started in the tap: a silent one does it
        if (audio) playTones(audio, [{ hz: 440, at: 0, len: 0.01, wave: 'sine' }], 0.0001)
      } catch {
        audio = undefined
      }
      try {
        const Say = w.SpeechSynthesisUtterance
        if (Say && w.speechSynthesis) {
          const hush = new Say('')
          hush.volume = 0
          w.speechSynthesis.speak(hush)
        }
      } catch {
        // no speech here: voice says nothing
      }
    },
    visible: () => w.document.visibilityState === 'visible',
    soundOn: () => deviceSoundOn(store),
    now,
  })
  const tap = () => player.tap()
  const message = (e: { data?: unknown }) => void player.play(e.data)
  const seen = () => {
    if (w.document.visibilityState === 'visible') player.shown()
  }
  for (const t of TAPS) w.addEventListener(t, tap, true)
  w.addEventListener('message', message)
  w.document.addEventListener('visibilitychange', seen)
  const playNow = (s: PageSound) => player.now(s)
  pagePlayer = playNow
  return () => {
    if (pagePlayer === playNow) pagePlayer = null
    for (const t of TAPS) w.removeEventListener(t, tap, true)
    w.removeEventListener('message', message)
    w.document.removeEventListener('visibilitychange', seen)
  }
}
