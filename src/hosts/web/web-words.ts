// T-1987: the words of a web board bound to VS Code's chat (web-bind.ts), or (T-2067) to a Claude Code session's, in
// one place: web-front.ts puts them on the page (page.html reads them there) and the webview draws them. No Node here:
// the webview imports this file.

/**
 * T-2067: whose chat a bound page is: VS Code's (the extension serves it, web-bind.ts) or a Claude Code session's (the
 * helper src/hosts/vscode/claude-bind.ts serves it; web-front.ts puts data-bound-client="claude" on the page).
 */
export type BoundClient = 'vscode' | 'claude'
const APP: Record<BoundClient, string> = { vscode: 'VS Code', claude: 'Claude Code' }

/** The badge on a bound page: whose chat this is. */
export const boundBadge = (folder: string, client: BoundClient = 'vscode'): string =>
  client === 'claude' ? `Bound to Claude Code · ${folder} — the same chat as the terminal` : `Bound to VS Code · ${folder} — the same chat as VS Code`

/** T-2067: the badge's help line (its tooltip), or '' when there is none. */
export const boundHelp = (client: BoundClient = 'vscode'): string => (client === 'claude' ? 'Permission prompts stay in the terminal: answer them there.' : '')

/** What a bound page says by each setting it shows read-only. */
export const boundSet = (client: BoundClient = 'vscode'): string => `set in ${APP[client]}`
export const BOUND_SET = boundSet('vscode')

/**
 * What a bound page says once its event stream stayed down past BOUND_GRACE_MS (T-2118): it can't reach the client
 * that served it, which may have closed. page.html reads it from data-closed; with engine state 'starting' (still
 * trying, boundReconnecting) or 'stopped' (no connection) it tells the webview which of the two screens to draw.
 */
export const boundClosed = (client: BoundClient = 'vscode'): string =>
  `No connection to ${APP[client]}. It may be closed, or the network or link is down. ` +
  (client === 'claude' ? 'Run /symcc-web bind in Claude Code again, or start an own web board with /symcc-web.' : 'Reopen VS Code, or start an own web board with /symcc-web.')
export const BOUND_CLOSED = boundClosed('vscode')

/** T-2118: what a bound page says while its stream is down and it is still trying to reach the client. */
export const boundReconnecting = (client: BoundClient = 'vscode'): string => `Reconnecting to ${APP[client]}…`

/** T-2118: the no-connection screen's button: reconnect now (page.html's window.symccReconnect); it keeps trying anyway. */
export const BOUND_RETRY = 'Try again'

/** T-2118: how long page.html shows "Reconnecting…" before it says there is no connection (page.html holds the same number). */
export const BOUND_GRACE_MS = 10_000

/** T-2067: what a page bound to Claude Code answers for the chat's own commands that steer an editor's lead (/model, /plan, ...). */
export const notInClaude = (command: string): string => `${command} is not in Claude Code's web board: type it in the terminal.`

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
