// Small pieces every page uses: the mark, icons, time words, a task's stages in one line and the lead's Markdown,
// drawn as elements (never as HTML).
import { memo, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileLinkWords } from '../../../../engine/core/file-view'
import type { PanelIdle, PanelLane, PanelSize, PanelStage, PanelStation } from '../../protocol'
import { tell, webBoard } from './bridge'
import { Button } from './ui'

/** The G clef outline from Bravura, SIL Open Font License 1.1: a filled shape, its box from 0,0 and 100 units tall. */
const CLEF =
  'M21.4,38.9C21.3,38.2 21.4,38.2 21.8,37.8C27.9,32.1 32.6,24.8 32.6,16.1C32.6,11.2 31.2,6.3 28.9,2.8C28,1.6 26.5,0 25.9,0C25.1,0 23.3,1.5 22.2,2.7C18,7.4 16.6,14.5 16.6,20.4C16.6,23.7 17,27.4 17.4,29.8C17.5,30.5 17.6,30.6 16.9,31.2C8.7,37.9 0,46.1 0,57.6C0,67.5 6.8,76.9 20.7,76.9C22,76.9 23.5,76.8 24.7,76.5C25.3,76.4 25.4,76.4 25.5,77.1C26.2,80.9 27.1,85.8 27.1,88.5C27.1,96.9 21.4,97.9 18,97.9C14.9,97.9 13.4,97 13.4,96.3C13.4,95.9 14,95.7 15.3,95.3C17,94.8 19.1,93.3 19.1,90C19.1,86.8 17.1,84.2 13.6,84.2C9.8,84.2 7.5,87.2 7.5,90.7C7.5,94.4 9.7,100 18.3,100C22.2,100 29.6,98.3 29.6,88.6C29.6,85.4 28.5,80 27.9,76.4C27.8,75.7 27.8,75.8 28.6,75.5C34.4,73.2 38.2,68.3 38.2,61.9C38.2,54.6 32.9,48.2 24.5,48.2C23,48.2 23,48.2 22.8,47.2ZM26.8,8.8C28.6,8.8 30.2,10.4 30.2,13.5C30.2,19.8 24.8,24.9 20.3,28.9C19.9,29.2 19.6,29.2 19.5,28.4C19.3,26.9 19.2,25 19.2,23.2C19.2,14.3 23.3,8.8 26.8,8.8ZM20.6,47.6C20.7,48.7 20.7,48.6 19.7,49C14.7,50.7 11.4,55.2 11.4,60C11.4,65.1 14.1,68.8 18,70.1C18.5,70.3 19.1,70.4 19.5,70.4C20,70.4 20.2,70.2 20.2,69.8C20.2,69.4 19.8,69.2 19.4,69.1C17,68.1 15.3,65.6 15.3,63C15.3,59.7 17.5,57.3 21,56.3C21.9,56.1 22,56.2 22.1,56.8L24.9,73.7C25.1,74.4 25,74.4 24.1,74.5C23.2,74.7 22.1,74.8 21,74.8C11,74.8 4.6,69.3 4.6,61.4C4.6,58 5.1,53.5 9.9,48.2C13.3,44.4 15.9,42.3 18.6,40.1C19.1,39.6 19.2,39.7 19.4,40.3ZM24.5,56.7C24.4,56 24.4,55.8 25.1,55.9C29.7,56.3 33.5,60.1 33.5,65.1C33.5,68.7 31.4,71.6 28.2,73.2C27.5,73.6 27.4,73.6 27.3,72.9Z'

/** symcc's mark: the treble clef, in the text's own color like the activity bar's icon. */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="symcc">
      <g transform="translate(11 3) scale(0.26)">
        <path d={CLEF} />
      </g>
    </svg>
  )
}

export const Icon = ({ name, label }: { name: string; label?: string }) => <span className={`codicon codicon-${name}${name === 'loading' ? ' codicon-modifier-spin' : ''}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />

/** T-2119: every page's Back, drawn as the session page's: a small bordered button, the arrow-left icon and where it goes. */
export const BackButton = ({ children, onClick, title, 'data-action': action }: { children: string; onClick: () => void; title?: string; 'data-action'?: string }) => (
  <button type="button" className="back-btn" data-action={action} onClick={onClick} title={title}>
    <Icon name="arrow-left" />
    <span>{children}</span>
  </button>
)

/** The time now, again every `ms`. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** "now", "4m", "2h", "3d" ago. */
export function ago(atMs: number | undefined, now: number): string {
  if (atMs === undefined) return ''
  const s = Math.max(0, Math.round((now - atMs) / 1000))
  if (s < 45) return 'now'
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86_400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86_400)}d`
}

/** "38s", "4m 10s", "1h 5m". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

export const clock = (atMs: number) => new Date(atMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function dayWord(atMs: number, now: number): string {
  const d = new Date(atMs).setHours(0, 0, 0, 0)
  const today = new Date(now).setHours(0, 0, 0, 0)
  if (d === today) return 'Today'
  if (d === today - 86_400_000) return 'Yesterday'
  return new Date(atMs).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
}

export const tokensWord = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`)

/** A change's size in the board's words, its added lines green and its removed lines red. */
export function Size({ size }: { size: PanelSize }) {
  return (
    <span className="size">
      {size.map((p, i) => (
        <span key={i} className={p.tone === 'added' ? 'add' : p.tone === 'removed' ? 'del' : undefined}>
          {p.text}
        </span>
      ))}
    </span>
  )
}

/** Why nothing runs, in the board's words; when all is done, what to do next and the first backlog items (`compact`: the line only). */
export function IdleNote({ idle, onTask, compact = false }: { idle: PanelIdle; onTask: (id: string) => void; compact?: boolean }) {
  if (idle.kind !== 'done') return <p className="empty"><Linked text={idle.text} onTask={onTask} /></p>
  return (
    <div className="idle">
      <p className="empty">
        <Icon name="pass" /> <Linked text={idle.text} onTask={onTask} />
      </p>
      {!compact && idle.hint && <p className="empty">{idle.hint}</p>}
      {!compact && idle.next.length > 0 && (
        <ul className="rows">
          {idle.next.map(t => (
            <li key={t.id}>
              <button type="button" className="row" onClick={() => onTask(t.id)}>
                <Icon name="circle-large-outline" />
                <span className="task-ref">{t.id}</span>
                <span className="title"><Linked text={t.title} /></span>
              </button>
            </li>
          ))}
          {idle.more > 0 && <li className="empty">and {idle.more} more in the backlog</li>}
        </ul>
      )}
    </div>
  )
}

/** A stage's word, from core's stage list in the panel view (view.stages); a stage's id is its word when the list is absent. */
export function stageWord(id: PanelStation, stages?: readonly PanelStage[]): string {
  return stages?.find(s => s.id === id)?.label ?? id
}

/** A task's stages in one line ("work › check › queue › tests › done"): passed ones checked, the current one bold. */
export function Stages({ lane, stages }: { lane: PanelLane; stages?: readonly PanelStage[] }) {
  const done = lane.doneMs !== undefined
  const at = done ? lane.stations.length - 1 : lane.at
  return (
    <ol className="stages" aria-label={`${lane.id} is at ${stageWord(lane.stations[at]!, stages)}, stage ${at + 1} of ${lane.stations.length}`}>
      {lane.stations.map((s, i) => (
        <li key={s} className={i < at || done ? 'passed' : i === at ? 'here' : lane.skipped.includes(s) ? 'skipped' : ''}>
          {(i < at || done) && <Icon name="check" />}
          {i === at && !done && <Icon name={s === 'you' ? 'bell-dot' : 'loading'} />}
          {stageWord(s, stages)}
        </li>
      ))}
    </ol>
  )
}

/** A task id in a piece of text: "T-12", also inside a branch name like symcc/board/T-12. */
const TASK_ID = /\b(T-\d+)\b/

/**
 * T-1885: a task id (T-12) in the one look every id has (.task-ref in styles.css: bold, in one accent), a button that
 * opens the task when `onTask` is given, else a span (for one inside a row that is a button already).
 */
export function TaskId({ id, onTask, children }: { id: string; onTask?: (id: string) => void; children?: ReactNode }) {
  return onTask ? (
    <button type="button" className="task-ref" onClick={() => onTask(id)}>
      {children ?? id}
    </button>
  ) : (
    <span className="task-ref">{children ?? id}</span>
  )
}

/** Text with each task id (T-12) in the id look, a link to it when `onTask` is given. */
export function Linked({ text, onTask }: { text: string; onTask?: (id: string) => void }) {
  if (!TASK_ID.test(text)) return <>{text}</>
  const parts = text.split(TASK_ID)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <TaskId key={i} id={p} onTask={onTask} />
        ) : (
          p
        ),
      )}
    </>
  )
}

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[]; tagName?: string; properties?: { className?: unknown } }

/** A remark step: each task id in the text (never in code or a link) becomes a link to the task. */
const taskLinks = () => (tree: MdNode) => {
  const walk = (n: MdNode) => {
    if (!n.children || n.type === 'link') return
    n.children = n.children.flatMap(c => {
      if (c.type !== 'text' || !c.value || !TASK_ID.test(c.value)) return (walk(c), [c])
      return c.value.split(TASK_ID).map((part, i): MdNode => (i % 2 ? { type: 'link', url: `#task:${part}`, children: [{ type: 'text', value: part }] } : { type: 'text', value: part })).filter(p => p.type === 'link' || p.value)
    })
  }
  walk(tree)
}

/**
 * T-2072: a remark step for the board's notes: each line break in the text stays a line break (Markdown alone joins
 * the lines of a paragraph into one), so a command's reply, such as /symcc-web's links, keeps one line per line.
 */
export const lineBreaks = () => (tree: MdNode) => {
  const walk = (n: MdNode) => {
    if (!n.children) return
    n.children = n.children.flatMap(c => {
      if (c.type !== 'text' || !c.value?.includes('\n')) return (walk(c), [c])
      return c.value.split('\n').flatMap((part, i): MdNode[] => [...(i ? [{ type: 'break' }] : []), ...(part ? [{ type: 'text', value: part }] : [])])
    })
  }
  walk(tree)
}

const textOf = (n: MdNode | undefined): string => (!n ? '' : n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(textOf).join(''))

/** A file path (src/a.ts, ./x/y.md:12, README.md#L4) the owner can open, with its line; null for anything else. */
export function pathOf(text: string): { path: string; line?: number } | null {
  const m = /^((?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)*[\w@.+-]+)(?::(\d+)(?::\d+)?|#L(\d+))?$/.exec(text.trim())
  if (!m || /:\/\//.test(text)) return null
  const path = m[1]!
  const last = path.split('/').pop() ?? ''
  // a branch (origin/main, symcc/T-4) has a slash too: a path names a file with its extension, or starts like one
  // a slash command (/clear, /symcc-settings) is one "/word" with no extension
  const named = /^\/[^/.]+$/.test(path) ? false : path.includes('/') ? /\.\w{1,10}$/.test(last) || /^(?:~|\.{1,2}|\.[\w-]+)?\//.test(path) : /^[\w.-]+\.(?:[cm]?[jt]sx?|json[c5]?|md|mdx|css|s[ac]ss|html?|py|go|rs|java|kt|rb|php|sh|ya?ml|toml|lock|txt|sql|c|h|cc|cpp|hpp|cs|swift|vue|svelte|xml|ini|env|gradle)$/i.test(path)
  if (!named || /^[.\d]+$/.test(path) || path.length > 240) return null
  const line = Number(m[2] ?? m[3])
  return { path, ...(Number.isFinite(line) && line > 0 ? { line } : {}) }
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))
  const lines = text.replace(/\n$/, '').split('\n')
  const diff = lang === 'diff' || lang === 'patch'
  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{lang || 'text'}</span>
        <button type="button" className="icon-btn" onClick={copy} aria-label={copied ? 'Copied' : 'Copy the code'} title={copied ? 'Copied' : 'Copy'}>
          <Icon name={copied ? 'check' : 'copy'} />
        </button>
      </div>
      <pre>
        {diff ? (
          <code className="diff">
            {lines.map((l, i) => (
              <span key={i} className={/^\+(?!\+\+)/.test(l) ? 'add' : /^-(?!--)/.test(l) ? 'del' : l.startsWith('@@') ? 'hunk' : undefined}>
                {l || ' '}
              </span>
            ))}
          </code>
        ) : (
          <code>{lines.join('\n')}</code>
        )}
      </pre>
    </div>
  )
}

/** The lead's Markdown (GitHub's flavour: tables, task lists, struck text) as elements, never as HTML; `breaks` keeps each line break (the board's notes). */
export const Markdown = memo(function Markdown({ text, onTask, breaks }: { text: string; onTask?: (id: string) => void; breaks?: boolean }) {
  const components: Components = {
    a: ({ href = '', children }) => {
      if (href.startsWith('#task:')) {
        const id = href.slice(6)
        return onTask ? (
          <button type="button" className="task-ref" onClick={() => onTask(id)}>
            {children}
          </button>
        ) : (
          <span className="task-ref">{children}</span>
        )
      }
      const file = /^[a-z][\w+.-]*:/i.test(href) ? null : pathOf(decodeURI(href))
      if (file) return <FileLink file={file}>{children}</FileLink>
      // T-2138: a page the web board serves (/symcc html, /symcc-stats html) opens in a new tab of this browser
      if (href.startsWith('/report-page?'))
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        )
      return (
        <a href={href} title={href}>
          {children}
        </a>
      )
    },
    pre: ({ node }) => {
      const code = (node as MdNode | undefined)?.children?.find(c => c.tagName === 'code')
      const lang = (Array.isArray(code?.properties?.className) ? (code.properties.className as string[]) : []).find(c => c.startsWith('language-'))?.slice(9) ?? ''
      return <CodeBlock lang={lang} text={textOf(code)} />
    },
    code: ({ children }) => {
      if (typeof children === 'string') {
        const taskId = /^T-\d+$/.exec(children.trim())?.[0]
        if (taskId) {
          // a button itself (not TaskId's), so the renderer hands back the element
          return onTask ? (
            <button type="button" className="task-ref" onClick={() => onTask(taskId)}>
              <code>{children}</code>
            </button>
          ) : (
            <span className="task-ref">
              <code>{children}</code>
            </span>
          )
        }
        const file = pathOf(children)
        if (file) {
          return (
            <FileLink file={file}>
              <code>{children}</code>
            </FileLink>
          )
        }
      }
      return <code>{children}</code>
    },
    table: ({ children }) => (
      <div className="md-table">
        <table>{children}</table>
      </div>
    ),
    img: ({ alt }) => <span className="dim">[{alt || 'picture'}]</span>,
    input: ({ checked }) => <input type="checkbox" checked={!!checked} disabled readOnly />,
  }
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={breaks ? [remarkGfm, taskLinks, lineBreaks] : [remarkGfm, taskLinks]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})

/**
 * T-2134: every "open file" button or link. In an editor it opens the file ("Open"); on the web board, with no editor,
 * it shows a read-only copy ("View"), and shows disabled for what the board can't reach (fileLinkWords). `words` makes
 * its text "Open <words>" / "View <words>"; without it the children are the text. `button` draws a secondary Button.
 */
export function FileButton({ path, line, folder, root, words, button, icon, className = 'link', style, children, web = webBoard }: { path: string; line?: number; folder?: boolean; root?: string; words?: string; button?: boolean; icon?: string; className?: string; style?: CSSProperties; children?: ReactNode; web?: boolean }) {
  const f = fileLinkWords(path, { web, folder, root, line })
  const open = () => tell({ type: 'open-file', path, ...(line ? { line } : {}) })
  const text = words === undefined ? children : `${f.word} ${words}`
  if (button)
    return (
      <Button secondary icon={icon} title={f.title} disabled={f.disabled} onClick={open}>
        {text}
      </Button>
    )
  return (
    <button type="button" className={className} style={style} title={f.title} disabled={f.disabled} onClick={open}>
      {text}
    </button>
  )
}

/** A file path the owner can open in the editor (relative to the project, or full: then the web board's server judges it). */
export function FileLink({ file, children, web }: { file: { path: string; line?: number }; children: ReactNode; web?: boolean }) {
  return (
    <FileButton path={file.path} line={file.line} className="md-file" web={web}>
      {children}
    </FileButton>
  )
}
