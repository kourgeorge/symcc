// Turning things on and off: opening on start, notify (voice, sounds or off), enabled/disabled, and the spoken lines.
import { DEFAULT_NAME } from '../name'
import { type Board, type Notify, notifyKind, NOTIFY_CHOICES, isNotify } from './board-file'

/** Should the board panel open by itself when a session starts? Yes unless the board turned it off. */
export const openOnStart = (b: Partial<Pick<Board, 'open_on_start'>>) => b.open_on_start !== false

// ---------------- notify: voice, sound 1 to 7 or off ----------------

/** The system a session runs on, as far as notify cares. */
export type NotifySystem = 'mac' | 'linux' | 'windows' | 'other'

/** What this machine can play (found once per session, without playing anything). */
export type Playable = { system: NotifySystem; sound: boolean; voice: boolean }

/**
 * The default notify for a machine: "sound 2" where it can play sounds, else voice where it can only speak, else off.
 */
export const bestNotify = (can: Pick<Playable, 'sound' | 'voice'>): Notify => (can.sound ? 'sound 2' : can.voice ? 'voice' : 'off')

/**
 * The notify setting in use: the board's own choice, or (none saved) the best this machine can
 * play. Without `can` (the machine not known yet) an unsaved choice reads as 'sound 2'.
 */
export const notifyOf = (b: Partial<Pick<Board, 'notify'>>, can?: Pick<Playable, 'sound' | 'voice'>): Notify => (isNotify(b.notify) ? b.notify : can ? bestNotify(can) : 'sound 2')

/**
 * A typed or picked notify choice as a Notify, or null: "Sound 2", "sound  2" and "sound2" all read as "sound 2".
 * The old bare "sound" is not a choice any more (it needs a set number).
 */
export const readNotify = (x: unknown): Notify | null => {
  const w = typeof x === 'string' ? x.trim().toLowerCase().replace(/^sound\s*([1-7])$/, 'sound $1') : x
  return isNotify(w) ? w : null
}

/** What a bad notify value is told. */
export const NOTIFY_MUST = 'notify must be voice, sound 1, sound 2, sound 3, sound 4, sound 5, sound 6, sound 7 or off'

/** Does this machine play `n`? off always "plays" (nothing); every sound set needs the sound player. */
export const canPlay = (n: Notify, can: Pick<Playable, 'sound' | 'voice'>) => n === 'off' || !!can[notifyKind(n) === 'voice' ? 'voice' : 'sound']

/** The notify choices this machine can play, in order: voice and the 7 sounds when found, off always. */
export const notifyChoices = (can: Pick<Playable, 'sound' | 'voice'>): Notify[] => NOTIFY_CHOICES.filter(n => canPlay(n, can))

/** What is missing for `n` here, with what to install: "no speech program found (install espeak or speech-dispatcher)". */
export function missingText(n: 'sound' | 'voice', system: NotifySystem): string {
  if (n === 'voice') {
    if (system === 'mac') return 'no speech program found (the say command is missing)'
    if (system === 'linux') return 'no speech program found (install espeak or speech-dispatcher)'
    if (system === 'windows') return 'no speech program found (PowerShell is missing)'
    return 'no speech program found (voice works on macOS, Linux and Windows)'
  }
  if (system === 'mac') return 'no sound player found (the afplay command or its sounds are missing)'
  if (system === 'linux') return 'no sound player found (install pulseaudio-utils or libcanberra, and the freedesktop sound theme)'
  if (system === 'windows') return 'no sound player found (PowerShell is missing)'
  return 'no sound player found (sound works on macOS, Linux and Windows)'
}

/** Why `n` can't be turned on here ("voice isn't available here: no speech program found (...)"), or '' when it can. */
export function notifyRefusal(n: Notify, can: Playable): string {
  if (n === 'off' || canPlay(n, can)) return ''
  return `${n} isn't available here: ${missingText(notifyKind(n) === 'voice' ? 'voice' : 'sound', can.system)}`
}

/** The one-time note when the saved choice can't play on this machine, or '' when it can. */
export function unplayableNote(n: Notify, can: Playable): string {
  if (n === 'off' || canPlay(n, can)) return ''
  return `notify is '${n}' but no ${n === 'voice' ? 'speech program' : 'sound player'} was found here; nothing will play`
}

/** Is the plugin on for this project? Yes unless /<name>-disable disabled it (a board without `enabled`, or no board: on). */
export const symccOn = (b: Partial<Pick<Board, 'enabled'>>) => b.enabled !== false

/** The board with the plugin enabled or disabled; nothing else changes (tasks, mode and scouts are kept). */
export const setEnabled = (b: Board, on: boolean): Board => ({ ...b, enabled: on })

/** What every lead tool answers while the plugin is disabled. */
export const offAnswer = (name: string = DEFAULT_NAME) => `${name} is disabled. The owner can turn it back on with /${name}-enable.`

/** A piece of the "disabled" line; `command` marks the part a view draws in its own color (the /<name>-enable command). */
export type OffPart = { text: string; command?: boolean }

/**
 * The "disabled" line in pieces, so every view says the same and can color the command:
 * "symcc is disabled · /symcc-enable to turn it back on". `withName` false leaves the name out ("disabled · /symcc-enable to turn it back on"),
 * for the line under the prompt, where Claude Code already puts "⚠ symcc: " in front.
 */
export type OffHere = 'off' | 'new'

export const offStatusParts = (name: string = DEFAULT_NAME, withName = true, here: OffHere | false | undefined = false): OffPart[] =>
  here === 'new'
    ? [{ text: 'no board here · ' }, { text: `/${name}-init`, command: true }]
    : here
      ? [{ text: `${name} is off in this window · ` }, { text: `/${name}-enable`, command: true }]
      : [
        { text: withName ? `${name} is disabled · ` : 'disabled · ' },
        { text: `/${name}-enable`, command: true },
        { text: ' to turn it back on' },
      ]

/** What every lead tool answers in a window turned off with /<name>-disable here (T-793). */
export const offHereAnswer = (name: string = DEFAULT_NAME) => `${name} is off in this window. /${name}-enable turns it back on.`

/** What every lead tool answers in a new project, a folder with no board in it or above it, where the owner has not run /<name>-init yet (T-795, T-844). */
export const notSetUpAnswer = (name: string = DEFAULT_NAME) => `no ${name} board in this folder · /${name}-init to create one here`

/** The "disabled" line as plain text (see offStatusParts). */
export const offStatusLine = (name: string = DEFAULT_NAME, withName = true, here: OffHere | false | undefined = false) => offStatusParts(name, withName, here).map(p => p.text).join('')

/** The spoken line for tasks just merged: "T-3 done", "T-3 and T-4 done", "T-3, T-4 and T-5 done". '' for none. */
export function spokenDone(ids: string[]): string {
  const xs = [...new Set(ids.map(x => String(x ?? '').trim()).filter(Boolean))]
  if (!xs.length) return ''
  const list = xs.length === 1 ? xs[0]! : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
  return `${list} done`
}

/** The mark a queued item starts with when it is a task that waits for the owner ("T-5 needs you"), not a merged one. */
export const NEEDS_YOU_MARK = '?'

/** The spoken line for tasks waiting for the owner: "T-5 needs you", "T-5 and T-6 need you". '' for none. */
export function spokenNeedsYou(ids: string[]): string {
  const xs = [...new Set(ids.map(x => String(x ?? '').trim()).filter(Boolean))]
  if (!xs.length) return ''
  const list = xs.length === 1 ? xs[0]! : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
  return `${list} ${xs.length === 1 ? 'needs' : 'need'} you`
}

/** The one spoken line for the notify queue: merged ids ("T-3 done") and ids marked with NEEDS_YOU_MARK ("T-5 needs you"). */
export function spokenLine(items: string[]): string {
  const needs = items.filter(x => String(x ?? '').startsWith(NEEDS_YOU_MARK)).map(x => x.slice(NEEDS_YOU_MARK.length))
  const done = items.filter(x => !String(x ?? '').startsWith(NEEDS_YOU_MARK))
  // T-793: a bare mark (no id) is the reminder "needs you" when nobody took over from a closed window
  const bare = needs.includes('') && !needs.some(Boolean) ? 'needs you' : ''
  return [spokenDone(done), spokenNeedsYou(needs), bare].filter(Boolean).join('. ')
}
