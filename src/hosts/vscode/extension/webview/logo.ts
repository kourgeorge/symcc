// The logo in the board's header: a double click on it plays this board's notify sound. The sound itself is played by the
// engine (src/engine/app/voice.ts playBoardSound, asked with the slash command /symcc-settings sound); the page only finds
// the double click and animates the logo. T-2133: on the web board (a phone, say) the page asks /symcc-settings sound page
// instead: the engine works out the sound and plays nothing, and the page plays it in the browser (web-notice.ts playOnPage).

import type { PageSound } from '../../../web/web-notice'

/** The /symcc-settings arguments a logo double click sends: the web board plays the sound itself. */
export const logoArgs = (web: boolean): string => (web ? 'sound page' : 'sound')

type LogoReply = { page_sound?: PageSound; said?: string }

function readReply(text: string): LogoReply | null {
  if (!text.startsWith('{')) return null
  try {
    return JSON.parse(text) as LogoReply
  } catch {
    return null
  }
}

/**
 * The line to show for the engine's answer `text` to a logo double click: on the web board an answer with a page_sound
 * is played with `play` (what it says, '' when it played); any other answer shows its first line as it is.
 */
export function logoAnswer(text: string, play: (s: PageSound) => string): string {
  const a = readReply(text)
  const s = a?.page_sound
  if (!s || typeof s.notify !== 'string') return text.split('\n')[0] ?? text
  return play(s) || (a?.said ?? `played ${s.notify}`)
}

/** Two clicks within this many milliseconds are a double click (src/engine/core/logo.ts DOUBLE_CLICK_MS). */
export const DOUBLE_CLICK_MS = 400
/** How long the logo animates, in milliseconds (the CSS animation in styles.css lasts as long). */
export const LOGO_PLAY_MS = 1000

/**
 * A click handler for the logo: it calls `play` on the second of two clicks within DOUBLE_CLICK_MS (and starts counting
 * again after it), and does nothing on a single or a slow click. Returns whether this click played.
 */
export function logoClicks(play: () => void, now: () => number = Date.now): () => boolean {
  let last: number | null = null
  return () => {
    const t = now()
    if (last !== null && t >= last && t - last <= DOUBLE_CLICK_MS) {
      last = null
      play()
      return true
    }
    last = t
    return false
  }
}
