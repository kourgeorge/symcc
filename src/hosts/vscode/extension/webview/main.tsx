// The order of webview.css. Each page's .tsx imports its own CSS file too, but the bundle keeps a file where it is first
// imported, so this list fixes the order: rules that tie win by coming later. A new page's CSS file goes here as well.
import './guide.css'
import './settings.css'
import './styles.css'
import './now.css'
import './chat.css'
import './board.css'
import './timeline.css'
import './scouts.css'
import './worktrees.css'
import './sidebar.css'
import './deps.css'
import './session.css'
import { createRoot } from 'react-dom/client'
import { startWebNotices, type NoticeWindow } from '../../../web/web-notice'
import { App } from './App'
import { surface, webBoard } from './bridge'
import { Sidebar } from './sidebar'
import { markCodicons } from './ui'

markCodicons()
// T-2045: the web board says or chimes symcc's notices here too; VS Code's panel leaves them to the extension
if (webBoard) startWebNotices(window as unknown as NoticeWindow)
createRoot(document.getElementById('root')!).render(surface === 'side' ? <Sidebar /> : <App />)
