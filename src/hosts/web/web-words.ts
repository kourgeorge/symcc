// T-1987: the words of a web board bound to VS Code's chat (web-bind.ts), in one place: web-front.ts puts them on the
// page (page.html reads them there) and the webview draws them. No Node here: the webview imports this file.

/** The badge on a bound page: whose chat this is. */
export const boundBadge = (folder: string): string => `Bound to VS Code · ${folder} — the same chat as VS Code`

/** What a bound page says by each of VS Code's settings it shows read-only. */
export const BOUND_SET = 'set in VS Code'

/** What a bound page says once its event stream drops: VS Code, which served it, closed. */
export const BOUND_CLOSED = 'VS Code closed — this board was bound to its chat. Reopen VS Code, or start an own web board with /symcc-web.'

/** T-2038: the web board's Appearance choices; page.html keeps the one picked in this browser's localStorage under APPEARANCE_KEY. */
export type Appearance = 'system' | 'dark' | 'light'
export const APPEARANCE_KEY = 'symcc-web-appearance'
export const APPEARANCES: { value: Appearance; label: string; description: string }[] = [
  { value: 'system', label: 'System', description: "Follows this device's light or dark setting" },
  { value: 'dark', label: 'Dark', description: 'Always dark' },
  { value: 'light', label: 'Light', description: 'Always light' },
]
export const APPEARANCE_ABOUT = 'Light or dark, for this board in this browser. Kept in this browser only; VS Code follows its own theme.'

/** What page.html puts on window for the webview: the Appearance in use, and a change to it (painted at once). */
export type AppearanceApi = { get: () => Appearance; set: (next: Appearance) => Appearance }

/** T-2045: the web board's own switch for the notify voice or chimes in this browser (web-notice.ts), kept in its localStorage; on unless 'off' */
export const DEVICE_SOUND_KEY = 'symcc-web-sound'
export const DEVICE_SOUND_LABEL = 'Sound on this device'
export const DEVICE_SOUND_ABOUT =
  "Says or chimes the board's alert (Alert above) in this browser too, once you tapped the page, while it is on screen. Off mutes this browser only, e.g. a board open on the computer that already plays it."
