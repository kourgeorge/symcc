// T-1987: the words of a web board bound to VS Code's chat (web-bind.ts), in one place: web-front.ts puts them on the
// page (page.html reads them there) and the webview draws them. No Node here: the webview imports this file.

/** The badge on a bound page: whose chat this is. */
export const boundBadge = (folder: string): string => `Bound to VS Code · ${folder} — the same chat as VS Code`

/** What a bound page says by each of VS Code's settings it shows read-only. */
export const BOUND_SET = 'set in VS Code'

/** What a bound page says once its event stream drops: VS Code, which served it, closed. */
export const BOUND_CLOSED = 'VS Code closed — this board was bound to its chat. Reopen VS Code, or start an own web board with /symcc-web.'
