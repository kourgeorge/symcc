// The logo in the board's header: a double click on it plays this board's notify sound. The sound itself is played by the
// engine (src/engine/app/voice.ts playBoardSound, asked with the slash command /symcc-settings sound); the page only finds
// the double click and animates the logo.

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
