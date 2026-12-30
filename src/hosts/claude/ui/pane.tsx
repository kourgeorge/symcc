// The board panel: picks the page to draw (Settings, a scout, the Scouts list, a task, a question for the owner, the Live tab, or the task list).
import { S, orgMemNow, orgMemView } from '../../../engine/engine'
import { type $ } from '../panel'
import { arrows, rowStops } from './arrows'
import { listPage } from './list'
import { type PaneEvent, type PaneHook, type PaneParts, paneParts } from './parts'
import { scoutEditPage, scoutsPage } from './scouts-page'
import { settingsPage } from './settings'
import { taskPage } from './task-page'
import { questionPage } from './question-page'
import { listPageVs } from './vscode-list'
import { livePage, stopLiveTick } from './live'
import { livePageVs } from './vscode-live'
import { orgMemPage } from './orgmem'
import { memoryPagePane } from './memory'
import { claudeHost } from '../host'

/** The board panel: the list (each task a button), or one task with its actions; or the Scouts or Settings view. */
export async function renderPane($: $, e: PaneEvent, next: Parameters<PaneHook>[2]) {
  if (e.requestId !== S.N.pane) return next(e)
  // T-1400: a panel placed later (the terminal got wider) is drawn without openPane seeing isPlaced; the band drops its "board closed" hint now
  if (!S.paneOpen) (S.paneOpen = true), $.ui.invalidate('ui.render')
  arrows.move = false // the page's footer sets it when its key line says "↑↓ move"
  arrows.rows = new Set() // the page marks its list rows with row()
  const pane = await paneParts($, e)
  const tree = await page($, pane)
  arrows.stops = rowStops(tree, arrows.rows)
  return tree
}

/** The Live tab; or (T-2085, T-2110) the Memory tab, the Memory page drawn over it (y, see parts.tsx's go), or the
 *  Organizational memory page opened from the Memory page (T-687; in VS Code from the Live tab's org-mem line). */
async function liveTab($: $, pane: PaneParts) {
  const memory = orgMemView.memory && !pane.vscode
  // T-2171: the terminal Live page shows no notes and redraws every second: it reads no org-mem
  if (!orgMemView.open && !memory && !pane.vscode) return livePage($, pane)
  const om = await orgMemNow(claudeHost($))
  if (!orgMemView.open && !memory) return livePageVs($, pane, om.notes)
  // the pages don't blink: no redraw timer while they are shown
  stopLiveTick()
  return orgMemView.open ? orgMemPage($, pane, om.notes, om.file) : memoryPagePane($, pane, om.notes)
}

/** The page the board panel shows now. */
function page($: $, pane: PaneParts) {
  // the Live tab redraws itself while it is shown (see live.tsx); any other page stops that
  if (!pane.onLive || pane.t) stopLiveTick()
  if (pane.onSettings) return settingsPage($, pane)
  if (pane.onScouts && S.draft) return scoutEditPage($, pane)
  if (pane.onScouts) return scoutsPage($, pane)
  if (pane.t) return taskPage($, pane, pane.t)
  if (pane.q) return questionPage($, pane, pane.q)
  if (pane.onLive) return liveTab($, pane)
  // VS Code's side panel has its own Tasks page: readable rows, buttons, no key hints (see vscode-list.tsx)
  return pane.vscode ? listPageVs($, pane) : listPage($, pane)
}
