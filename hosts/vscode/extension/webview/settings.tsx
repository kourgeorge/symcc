// The Settings page: every setting of the board, of its roles, task types, projects and scouts, and of the extension,
// in one place.
import type { BoardPage, PanelView } from '../../protocol'
import type { EditorInfo, Lead, Say } from './App'

export function SettingsPage({ view }: { view: PanelView; editor: EditorInfo | null; lead: Lead; onSay: Say; onPage: (page: BoardPage) => void }) {
  return <div className="page-settings">{view.settings ? `${view.settings.groups.length} groups` : 'Loading the settings…'}</div>
}
