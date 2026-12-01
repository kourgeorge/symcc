// The Guide: how symcc works, in pictures, with what keeps the project safe as it is set now.
import type { BoardPage, PanelView } from '../../protocol'
import type { EditorInfo, Say } from './App'

export function GuidePage({ view }: { view: PanelView; editor: EditorInfo | null; onSay: Say; onPage: (page: BoardPage) => void; onSettings: (section?: string) => void }) {
  return <div className="page-guide">{view.project}</div>
}
