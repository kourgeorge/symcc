// The board panel's title and tabs (T-2101, from App.tsx): the page lists, the header with its logo, mode and buttons,
// a phone's one-row header and its bottom tab bar.
import { useCallback, useRef, useState } from 'react'
import type { PanelView, SymccUpdate } from '../../protocol'
import { ask, boundTo, tell, webBoard } from './bridge'
import { DEVICE_SOUND_LABEL } from '../../../web/web-words'
import { browserStore, deviceSoundOn, playOnPage, setDeviceSound } from '../../../web/web-notice'
import { useDismiss } from './use-dismiss'
import { LOGO_PLAY_MS, logoAnswer, logoArgs, logoClicks } from './logo'
import { Confirm, reloadWords, updateWords } from './settings-controls'
import { Icon } from './parts'
import { ModeMenu, NewLink } from './screens'
import type { EditorInfo, Page, Say, TabPage } from './App'

/** The tabs' pages, with the icon the sidebar's Go to and the phone's bottom bar show for each. */
export const PAGES: { page: TabPage; icon: string; word: string }[] = [
  { page: 'now', icon: 'pulse', word: 'Now' },
  { page: 'board', icon: 'checklist', word: 'Tasks' },
  { page: 'trees', icon: 'repo-forked', word: 'Worktrees' },
  { page: 'scouts', icon: 'telescope', word: 'Scouts' },
  { page: 'memory', icon: 'book', word: 'Memory' },
]

/** The pages the title-bar buttons open; a pressed button goes back to the tab it opened over. */
export const ASIDE: { page: Exclude<Page, TabPage>; icon: string; word: string }[] = [
  { page: 'settings', icon: 'settings-gear', word: 'Settings' },
  { page: 'guide', icon: 'question', word: 'How symcc works' },
]

/**
 * T-2043: a phone's bottom bar: Chat, Now (the Chat page's Now views as a page of their own), Tasks, Scouts, and More,
 * whose list holds the other pages. `now` is the Chat page with its chat or with its Now views.
 */
export type PhoneTab = 'chat' | 'now' | 'board' | 'scouts' | 'more'
const tabOf = (page: TabPage) => PAGES.find(p => p.page === page)!
/** The 'now' page's tab where the chat is a page (a phone, a narrow panel): the lead's chat, with the Now views */
export const CHAT = { icon: 'comment-discussion', word: 'Chat' }
export const PHONE_TABS: { tab: PhoneTab; icon: string; word: string }[] = [
  { ...CHAT, tab: 'chat' },
  { ...tabOf('now'), tab: 'now' },
  { ...tabOf('board'), tab: 'board' },
  { ...tabOf('scouts'), tab: 'scouts' },
  { tab: 'more', icon: 'ellipsis', word: 'More' },
]
const MORE: { page: Page; icon: string; word: string }[] = [tabOf('trees'), tabOf('memory'), ...ASIDE]
export const phoneTab = (page: Page, nowPane: boolean): PhoneTab => (page === 'now' ? (nowPane ? 'now' : 'chat') : page === 'board' || page === 'scouts' ? page : 'more')

/** The symcc the panel runs, as "v0.7.15", with a hover that names the extension's version too when the two differ. */
export function headVersion(editor: EditorInfo | null): { text: string; title: string } | null {
  const symcc = editor?.symcc?.version
  if (!symcc) return null
  const ext = editor?.version
  return { text: `v${symcc}`, title: ext && ext !== symcc ? `symcc ${symcc} (from ${editor.symcc!.from}), extension ${ext}` : `symcc ${symcc}` }
}

/**
 * T-1847: a newer symcc, next to Settings (the panel's header and the sidebar's head). Update does what Settings → symcc
 * in use's Update does, with its question while workers run; Reload restarts symcc from the newer copy installed already.
 * None in the web board, nor with no newer symcc. `asking` is kept by the page, so its question stays as the page draws again.
 */
export function UpdateButton({ update, editor, running, asking, onAsking }: { update: SymccUpdate | null; editor: EditorInfo | null; running: number; asking: boolean; onAsking: (on: boolean) => void }) {
  if (!update || editor?.web || webBoard) return null
  const reload = update.kind === 'reload'
  const word = reload ? 'Reload' : 'Update'
  const title = reload ? `symcc ${update.version} is installed (you run ${update.running}): reload to use it` : `symcc ${update.version} is out (you run ${update.running})`
  const go = () => {
    onAsking(false)
    tell(reload ? { type: 'restart' } : { type: 'update-symcc' })
  }
  return (
    <span className="head-update-wrap">
      <button type="button" className="chip head-update" data-action="header-update" title={title} aria-label={`${word} symcc: ${title}`} onClick={() => (running ? onAsking(!asking) : go())}>
        <Icon name="sync" />
        <span>{word}</span>
        <span className="head-update-dot" aria-hidden="true" />
      </button>
      {asking && (
        <span className="head-update-ask">
          <Confirm text={reload ? reloadWords(running) : updateWords(running)} yes={reload ? 'Reload and restart' : 'Update and restart'} onYes={go} onNo={() => onAsking(false)} />
        </span>
      )}
    </span>
  )
}

export function Header({
  view,
  editor,
  page,
  onToggle,
  onSay,
  update,
  updateAsking,
  onUpdateAsking,
  actions = true,
}: {
  view: PanelView
  editor: EditorInfo | null
  page: Page
  onToggle: (p: Exclude<Page, TabPage>) => void
  onSay: Say
  update: SymccUpdate | null
  updateAsking: boolean
  onUpdateAsking: (on: boolean) => void
  /** T-2058/T-2128: false where the title sits at the tabs' left (over the chat on a wide panel) and HeadActions at their right */
  actions?: boolean
}) {
  const c = view.counts
  const version = headVersion(editor)
  return (
    <div className="head">
      <Logo onSay={onSay} />
      <span className="head-name">
        <span className="head-product">symcc</span>
        {version && (
          <span className="head-version dim" title={version.title}>
            {version.text}
          </span>
        )}
        <span className="head-sep dim">·</span>
      </span>
      <span className="head-project" title={view.branch ? `New tasks merge into ${view.branch}` : undefined}>
        <b>{view.project}</b>
        {view.branch && (
          <span className="dim">
            <Icon name="git-branch" />
            {view.branch}
          </span>
        )}
      </span>
      <span className="head-counts dim">
        {c.running} running · {c.next} up next · {c.doneToday} done today
      </span>
      <ModeMenu view={view} onSay={onSay} />
      {actions && <HeadActions view={view} editor={editor} page={page} onToggle={onToggle} update={update} updateAsking={updateAsking} onUpdateAsking={onUpdateAsking} />}
    </div>
  )
}

/** Update (when there is one), Settings and How symcc works: the header's buttons, at the tabs' right */
export function HeadActions({ view, editor, page, onToggle, update, updateAsking, onUpdateAsking }: Omit<Parameters<typeof Header>[0], 'onSay' | 'actions'>) {
  return (
    <span className="head-actions">
      <UpdateButton update={update} editor={editor} running={view.counts.running} asking={updateAsking} onAsking={onUpdateAsking} />
      {ASIDE.map(a => (
        <button key={a.page} type="button" className="icon-btn" title={a.word} aria-label={a.word} aria-pressed={page === a.page} onClick={() => onToggle(a.page)}>
          <Icon name={a.icon} />
        </button>
      ))}
    </span>
  )
}

/** The logo: a double click plays this board's sound (/symcc-settings sound) on the machine, or on the web board in this
 *  page (/symcc-settings sound page, T-2133), and the logo bounces for a second. */
function Logo({ onSay }: { onSay: Say }) {
  const [playing, setPlaying] = useState(false)
  const click = useRef(
    logoClicks(() => {
      setPlaying(true)
      setTimeout(() => setPlaying(false), LOGO_PLAY_MS)
      ask({ type: 'command', name: 'symcc-settings', args: logoArgs(webBoard) }).then(t => t && onSay(logoAnswer(t, playOnPage)), (e: Error) => onSay(e.message, true))
    }),
  )
  return (
    <button type="button" className={`head-logo${playing ? ' playing' : ''}`} title="Double-click to hear this board's sound" aria-label="symcc" onClick={() => click.current()}>
      {'\u{1D11E}'}
    </button>
  )
}

/**
 * T-2043: a phone's one-row header: "𝄞 symcc v0.7.x · project · branch" (the branch shortens first, the version never
 * goes), the mode as a chip, and ⋯ with Settings, How symcc works and Update (when there is one).
 */
export function PhoneHead({
  view,
  editor,
  onPage,
  onSay,
  update,
  updateAsking,
  onUpdateAsking,
}: {
  view: PanelView
  editor: EditorInfo | null
  onPage: (p: Exclude<Page, TabPage>) => void
  onSay: Say
  update: SymccUpdate | null
  updateAsking: boolean
  onUpdateAsking: (on: boolean) => void
}) {
  const version = headVersion(editor)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, box, close)
  return (
    <div className="phone-head">
      <Logo onSay={onSay} />
      <span className="phone-head-name" title={view.branch ? `New tasks merge into ${view.branch}` : undefined}>
        <span className="head-product">symcc</span>
        {version && (
          <span className="head-version dim" title={version.title}>
            {version.text}
          </span>
        )}
        <span className="dim">·</span>
        <b className="phone-head-project">{view.project}</b>
        {view.branch && (
          <>
            <span className="dim">·</span>
            <span className="phone-head-branch dim">{view.branch}</span>
          </>
        )}
      </span>
      <ModeMenu view={view} onSay={onSay} short />
      <span className="phone-head-more" ref={box}>
        <button type="button" className="icon-btn" aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="ellipsis" />
        </button>
        {open && (
          <div className="menu down" role="menu" aria-label="More actions">
            <ul className="menu-list">
              {ASIDE.map(a => (
                <li key={a.page}>
                  <button type="button" className="menu-item" role="menuitem" onClick={() => (close(), onPage(a.page))}>
                    <Icon name={a.icon} />
                    <span>{a.word}</span>
                  </button>
                </li>
              ))}
            </ul>
            {webBoard && <DeviceSoundMenu />}
            {webBoard && !boundTo() && <NewLink onSay={onSay} />}
            <UpdateButton update={update} editor={editor} running={view.counts.running} asking={updateAsking} onAsking={onUpdateAsking} />
          </div>
        )}
      </span>
    </div>
  )
}

/** T-2045: the phone ⋯ menu's "Sound on this device: on/off", kept in this browser (web-notice.ts); Settings has it too. */
export function DeviceSoundMenu() {
  const [on, setOn] = useState(() => deviceSoundOn(browserStore()))
  return (
    <ul className="menu-list">
      <li>
        <button type="button" className="menu-item" role="menuitemcheckbox" aria-checked={on} onClick={() => setOn(setDeviceSound(browserStore(), !on))}>
          <Icon name={on ? 'unmute' : 'mute'} />
          <span>{`${DEVICE_SOUND_LABEL}: ${on ? 'on' : 'off'}`}</span>
        </button>
      </li>
    </ul>
  )
}

/** T-2043: a phone's bottom tab bar; More opens the list of the other pages, and shows as selected while one is open. */
export function TabBar({ current, page, needs, onTab, onPage }: { current: PhoneTab; page: Page; needs: number; onTab: (t: PhoneTab) => void; onPage: (p: Page) => void }) {
  const [more, setMore] = useState(false)
  const box = useRef<HTMLElement>(null)
  const close = useCallback(() => setMore(false), [])
  useDismiss(more, box, close)
  return (
    <nav className="tabbar" aria-label="Pages" ref={box}>
      {PHONE_TABS.map(t => (
        <button
          key={t.tab}
          type="button"
          className="tabbar-tab"
          data-tab={t.tab}
          aria-current={t.tab === current ? 'page' : undefined}
          {...(t.tab === 'more' ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': more } : {})}
          onClick={() => (t.tab === 'more' ? setMore(!more) : (close(), onTab(t.tab)))}
        >
          <Icon name={t.icon} />
          <span className="tabbar-word">{t.word}</span>
          {t.tab === 'now' && !!needs && (
            <span className="tabbar-badge" title={`${needs} need${needs === 1 ? 's' : ''} you`}>
              {needs}
            </span>
          )}
        </button>
      ))}
      {more && (
        <div className="menu up tabbar-more" role="menu" aria-label="More pages">
          <ul className="menu-list">
            {MORE.map(m => (
              <li key={m.page}>
                <button type="button" className="menu-item" role="menuitem" aria-current={m.page === page ? 'page' : undefined} onClick={() => (close(), onPage(m.page))}>
                  <Icon name={m.icon} />
                  <span>{m.word}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
  )
}
