// The Guide, "How symcc works", for someone new: the path a piece of work takes, in a picture and a sentence a step;
// what keeps the project safe, each layer with its state in this window (serve's own, view.settings) and a way to
// change it; where things are on the disk; how one board works in several repositories; and the board's words. The
// pictures are inline SVG in the theme's colours, each at most its own size, with a narrow one for a narrow page.
import { useId, type CSSProperties, type ReactNode } from 'react'
import type { BoardPage, PanelSetting, PanelView } from '../../protocol'
import type { EditorInfo, Say } from './App'
import { tell } from './bridge'
import { Icon, TaskId } from './parts'
import { Collapsible } from './ui'
import './guide.css'

type Props = { view: PanelView; editor: EditorInfo | null; onSay: Say; onPage: (page: BoardPage) => void; onSettings: (section?: string) => void }

export function GuidePage({ view, onPage, onSettings }: Props) {
  const layers = safetyLayers(view)
  const on = layers.filter(l => l.state.tone === 'good').length
  return (
    <div className="page guide">
      <div className="toolbar">
        <b>How symcc works</b>
      </div>
      <p className="page-about">
        symcc runs a small team on your project. You talk to one lead; it puts the work on a board, and workers build it side by side, each in a folder of its own. Nothing reaches your branch until it passes the checks you set.
      </p>
      <Collapsible heading="The flow" open className="view">
        <Flow view={view} onPage={onPage} />
      </Collapsible>
      <Collapsible heading="What keeps your project safe" open className="view" description={view.settings ? `${on} of ${layers.length} on here` : ''}>
        <Safety view={view} layers={layers} onSettings={onSettings} />
      </Collapsible>
      <Collapsible heading="Where things are" open className="view">
        <Places view={view} />
      </Collapsible>
      <Collapsible heading="Several repositories" open className="view">
        <Repos view={view} onSettings={onSettings} />
      </Collapsible>
      <Collapsible heading="Words on the board" open className="view">
        <Words view={view} />
      </Collapsible>
    </div>
  )
}

/* ---------- the pictures' parts ---------- */

/** The codicons the pictures use, as the icon font's own characters (codicon.css), so they are the board's icons. */
const GLYPH = {
  account: '\ueb99',
  beaker: '\uea79',
  'bell-dot': '\ueb9a',
  'circle-large-outline': '\uebb5',
  'circle-slash': '\ueabd',
  'comment-discussion': '\ueac7',
  eye: '\uea70',
  files: '\ueaf0',
  folder: '\uea83',
  'git-branch': '\uec6f',
  'git-merge': '\ueafe',
  loading: '\ueb19',
  organization: '\uea7e',
  pass: '\ueba4',
  project: '\ueb30',
  repo: '\uea62',
  shield: '\ueb53',
  terminal: '\uea85',
  warning: '\uea6c',
} as const
type Glyph = keyof typeof GLYPH
type Tone = 'good' | 'warn' | 'ask' | 'run' | 'dim'

/**
 * One picture: an SVG at most its own size, scaled down with the page. `narrow` marks the pair a page shows one of,
 * by its width (guide.css); `children` gets the arrowhead to end a line with.
 */
function Figure({ label, width, height, narrow, children }: { label: string; width: number; height: number; narrow?: boolean; children: (head: string) => ReactNode }) {
  const id = `dia${useId().replace(/[^\w-]/g, '')}`
  return (
    <svg className={`dia${narrow === undefined ? '' : narrow ? ' dia-narrow' : ' dia-wide'}`} viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width }} role="img" aria-label={label}>
      <defs>
        <marker id={`${id}-head`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path className="dia-head" d="M1 1.2L7 4L1 6.8z" />
        </marker>
      </defs>
      {children(`url(#${id}-head)`)}
    </svg>
  )
}

const G = ({ x, y, name, tone, big = false }: { x: number; y: number; name: Glyph; tone?: Tone; big?: boolean }) => (
  <text x={x} y={y} className={`dia-glyph${big ? ' big' : ''}${tone ? ` is-${tone}` : ''}`}>
    {GLYPH[name]}
  </text>
)

const Box = ({ x, y, w, h, ghost = false }: { x: number; y: number; w: number; h: number; ghost?: boolean }) => <rect className={`dia-box${ghost ? ' ghost' : ''}`} x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx={5.5} />

const Line = ({ d, head, both = false, dashed = false }: { d: string; head: string; both?: boolean; dashed?: boolean }) => <path className={`dia-line${dashed ? ' dashed' : ''}`} d={d} markerEnd={head} {...(both ? { markerStart: head } : {})} />

/* ---------- the flow ---------- */

type Item = { glyph: Glyph; tone?: Tone; text: string }
type Node = { glyph: Glyph; tone?: Tone; title: string; sub?: string; mono?: boolean; items?: Item[] }

const flowNodes = (branch: string): Node[] => [
  { glyph: 'account', title: 'You' },
  { glyph: 'comment-discussion', title: 'The lead', sub: 'your chat' },
  {
    glyph: 'project',
    title: 'The board',
    items: [
      { glyph: 'circle-large-outline', text: 'Up next' },
      { glyph: 'loading', tone: 'run', text: 'Running' },
      { glyph: 'bell-dot', tone: 'ask', text: 'Needs you' },
    ],
  },
  {
    glyph: 'organization',
    title: 'Workers',
    items: [
      { glyph: 'folder', text: 'own folder' },
      { glyph: 'git-branch', text: 'own branch' },
      { glyph: 'loading', tone: 'run', text: 'one task each' },
    ],
  },
  {
    glyph: 'shield',
    title: 'Checks',
    items: [
      { glyph: 'files', text: 'its files only' },
      { glyph: 'eye', text: 'checker' },
      { glyph: 'beaker', text: 'tests' },
      { glyph: 'account', text: 'your approval' },
    ],
  },
  { glyph: 'git-merge', tone: 'good', title: 'Your branch', sub: branch, mono: true },
]

/** A node with a few items under its title, one item a row (`cols` 2: two a row). */
function ListNode({ n, x, y, w, h, cols = 1 }: { n: Node; x: number; y: number; w: number; h: number; cols?: number }) {
  const col = (w - 16) / cols
  return (
    <g>
      <Box x={x} y={y} w={w} h={h} />
      <G x={x + 18} y={y + 19} name={n.glyph} tone={n.tone} />
      <text x={x + 32} y={y + 23} className="dia-title">
        {n.title}
      </text>
      {(n.items ?? []).map((it, i) => {
        const cx = x + (i % cols) * col
        const cy = y + 48 + Math.floor(i / cols) * 20
        return (
          <g key={it.text}>
            <G x={cx + 18} y={cy - 4} name={it.glyph} tone={it.tone} />
            <text x={cx + 32} y={cy}>
              {it.text}
            </text>
          </g>
        )
      })}
    </g>
  )
}

/** A node of a title and a word under it: in a column (`row` false), or in one line. */
function WordNode({ n, x, y, w, h, row = false }: { n: Node; x: number; y: number; w: number; h: number; row?: boolean }) {
  const sub = n.sub ? `dia-dim dia-small${n.mono ? ' dia-mono' : ''}` : ''
  if (row)
    return (
      <g>
        <Box x={x} y={y} w={w} h={h} />
        <G x={x + 18} y={y + h / 2} name={n.glyph} big tone={n.tone} />
        <text x={x + 34} y={y + h / 2 + 4}>
          <tspan className="dia-title">{n.title}</tspan>
          {n.sub && (
            <tspan dx={7} className={sub}>
              {n.sub}
            </tspan>
          )}
        </text>
      </g>
    )
  const cx = x + w / 2
  return (
    <g>
      <Box x={x} y={y} w={w} h={h} />
      <G x={cx} y={y + (n.sub ? 20 : 24)} name={n.glyph} big tone={n.tone} />
      <text x={cx} y={y + (n.sub ? 42 : 47)} textAnchor="middle" className="dia-title">
        {n.title}
      </text>
      {n.sub && (
        <text x={cx} y={y + 56} textAnchor="middle" className={sub}>
          {n.sub}
        </text>
      )}
    </g>
  )
}

const FLOW_LABEL = 'How work moves: you talk with the lead; the lead puts tasks on the board, where they wait in Up next, then run; each runs with a worker in its own folder and branch; its change passes the checks (its files only, the checker, the tests, your approval) and merges into your branch. What needs you comes back to you from the board.'

/** The flow, left to right: you and the lead, the board, the workers, the checks, your branch; what needs you loops back. */
function FlowWide({ branch }: { branch: string }) {
  const nodes = flowNodes(branch)
  const cols = [
    { x: 0, w: 72 },
    { x: 104, w: 96 },
    { x: 232, w: 120 },
    { x: 384, w: 128 },
    { x: 544, w: 132 },
    { x: 708, w: 96 },
  ]
  const top = 8
  const tall = 120
  const mid = top + tall / 2
  const short = 64
  const at = (i: number) => cols[i]!
  return (
    <Figure label={FLOW_LABEL} width={804} height={172} narrow={false}>
      {head => (
        <>
          {nodes.map((n, i) =>
            n.items ? <ListNode key={n.title} n={n} x={at(i).x} y={top} w={at(i).w} h={tall} /> : <WordNode key={n.title} n={n} x={at(i).x} y={mid - short / 2} w={at(i).w} h={short} />,
          )}
          {cols.slice(1).map((c, i) => (
            <Line key={i} d={`M${at(i).x + at(i).w + 5} ${mid}H${c.x - 5}`} head={head} both={i === 0} />
          ))}
          <Line d={`M${at(2).x + at(2).w / 2} ${top + tall + 4}V148H${at(0).w / 2}V${mid + short / 2 + 5}`} head={head} />
          <text x={(at(0).w / 2 + at(2).x + at(2).w / 2) / 2} y={165} textAnchor="middle" className="dia-dim dia-small">
            needs you: a question, a review, a failure
          </text>
        </>
      )}
    </Figure>
  )
}

/** The same flow top to bottom, for a narrow page; what needs you loops back on the right. */
function FlowNarrow({ branch }: { branch: string }) {
  const nodes = flowNodes(branch)
  const narrowW = 156
  const wide = 284
  const gap = 28
  const heights = nodes.map(n => (n.items ? 72 : 40))
  const tops = heights.map((_, i) => heights.slice(0, i).reduce((s, h) => s + h + gap, 0))
  const y = (i: number) => tops[i]!
  const h = (i: number) => heights[i]!
  const arrowX = narrowW / 2
  const loopX = 316
  return (
    <Figure label={FLOW_LABEL} width={340} height={y(5) + h(5) + 2} narrow>
      {head => (
        <>
          {nodes.map((n, i) => (n.items ? <ListNode key={n.title} n={n} x={0} y={y(i)} w={wide} h={h(i)} cols={2} /> : <WordNode key={n.title} n={n} x={0} y={y(i)} w={narrowW} h={h(i)} row />))}
          {nodes.slice(1).map((_, i) => (
            <Line key={i} d={`M${arrowX} ${y(i) + h(i) + 5}V${y(i + 1) - 5}`} head={head} both={i === 0} />
          ))}
          <Line d={`M${wide + 4} ${y(2) + h(2) / 2}H${loopX}V${h(0) / 2}H${narrowW + 5}`} head={head} />
          <text x={(narrowW + loopX) / 2} y={h(0) / 2 - 6} textAnchor="middle" className="dia-dim dia-small">
            needs you
          </text>
        </>
      )}
    </Figure>
  )
}

function Flow({ view, onPage }: { view: PanelView; onPage: (page: BoardPage) => void }) {
  const branch = view.branch || 'main'
  return (
    <div className="guide-body">
      <FlowWide branch={branch} />
      <FlowNarrow branch={branch} />
      <ol className="guide-steps">
        <li>
          <b>You and the lead.</b> You say what you want in the chat. The lead asks when something is unclear, then plans the work.
        </li>
        <li>
          <b>The board.</b> The lead writes the work as tasks. A task waits in Up next and runs when a worker is free.
        </li>
        <li>
          <b>Workers.</b> Each task gets a worker of its own, in its own folder (a git worktree) on its own branch, so workers never touch your checkout or each other's work.
        </li>
        <li>
          <b>Checks.</b> When a worker hands back, its change is checked: only its task's files, the checker if it is on, your tests, and your approval in approve merge mode.
        </li>
        <li>
          <b>Your branch.</b> A change that passes merges into <code>{branch}</code>, and the worker's folder goes.
        </li>
        <li>
          <b>Needs you.</b> A worker's question, a change waiting for your approval and a failure all wait under Needs you, in the Chat tab's Now pane and in the sidebar. Your answer sends the work on.
        </li>
      </ol>
      <p className="guide-links">
        <button type="button" className="link" onClick={() => onPage('now')}>
          Tell the lead what you want
        </button>
        <button type="button" className="link" onClick={() => onPage('board')}>
          Open the Tasks tab
        </button>
      </p>
    </div>
  )
}

/* ---------- what keeps the project safe ---------- */

type State = { icon: Glyph; tone: Tone; word: string; short: string; why?: string }
const ON: State = { icon: 'pass', tone: 'good', word: 'On', short: 'On' }
const OFF: State = { icon: 'circle-slash', tone: 'dim', word: 'Off', short: 'Off' }
const ALWAYS: State = { icon: 'pass', tone: 'good', word: 'Always on', short: 'Always' }
const UNKNOWN: State = { icon: 'circle-large-outline', tone: 'dim', word: 'Not known', short: 'Not known' }
const onOff = (on: boolean | undefined): State => (on === undefined ? UNKNOWN : on ? ON : OFF)
const notHere = (why: string, warn = false): State => ({ icon: warn ? 'warning' : 'circle-slash', tone: warn ? 'warn' : 'dim', word: 'Not available here', short: 'Not here', why })

/** One layer between a worker's action and your branch: its name in the picture's two lines, its state here, and its words. */
type Layer = { n: number; name: string; lines: [string, string]; state: State; does: string; who: string; off?: string; section: string; more?: ReactNode }

const setting = (view: PanelView, name: string): PanelSetting | undefined => view.settings?.groups.flatMap(g => g.settings).find(s => s.name === name)
/** A choice setting's value as the owner reads it, with what it means in the board's words ("ask: it merges, and the lead is told"). */
const said = (s: PanelSetting | undefined) => (s ? [s.shown, s.choices?.find(c => c.value === s.value)?.note].filter(Boolean).join(': ') : '')

function safetyLayers(view: PanelView): Layer[] {
  const safety = view.settings?.safety
  const agents = view.settings?.agents
  const cursor = (agents?.id ?? 'cursor') === 'cursor'
  const theirs = agents?.name ?? ''
  const sandbox: State = !safety
    ? UNKNOWN
    : !cursor
      ? notHere(`symcc's sandbox is for Cursor's agents only: ${theirs}'s workers run their shell commands without it.`)
      : safety.sandbox === 'none'
        ? notHere(safety.sandboxWhy ?? 'This machine has no sandbox symcc can use.', true)
        : onOff(safety.sandbox === 'on')
  return [
    {
      n: 1,
      name: 'Tools it has',
      lines: ['Tools', 'it has'],
      state: !safety ? UNKNOWN : cursor ? onOff(safety.toolList) : notHere(`${theirs}'s agents keep their own list of refused tools.`),
      does: "Each agent gets only the tools its job needs: files, search, the shell, its to-do list and symcc's own tools. Only workers may edit, and only roles that ask for the web get it.",
      who: "For Cursor's workers, checkers and scouts; the lead keeps its own tools.",
      off: "Off, they get every tool of Cursor's SDK but the few symcc never gives, as in symcc 0.6.7.",
      section: 'safety',
    },
    {
      n: 2,
      name: 'Checked before it runs',
      lines: ['Checked', 'before it runs'],
      state: onOff(safety?.checkCalls),
      does: "symcc reads each shell command and each file write before it runs, and refuses what the agent may not do: a write outside its folder, an edit outside its task's files, an edit by a scout or a checker. A worker that needs another file asks you for it.",
      who: "For every agent, Cursor's and Copilot's.",
      off: "Off, commands and writes run unchecked, as symcc 0.6.7 ran Cursor's agents. What a worker changed is still checked when it hands back and before the merge.",
      section: 'safety',
    },
    {
      n: 3,
      name: 'Sandbox',
      lines: ['Sandbox', 'where it writes'],
      state: sandbox,
      does: "A worker's shell commands may write only in its own folder, a /tmp of its own and the folders you add. Reading and the network stay open: it limits where commands write, and it is no jail.",
      who: "For Cursor's workers, on Linux and macOS.",
      off: 'Off, the default, commands may write wherever your user can, as before; the check before each command still applies.',
      section: 'safety',
      ...(safety?.sandbox === 'on' && cursor && safety.writable.length
        ? {
            more: (
              <p className="dim">
                It may also write in{' '}
                {safety.writable.map((w, i) => (
                  <span key={w}>
                    {i ? ', ' : ''}
                    <code>{w}</code>
                  </span>
                ))}
                .
              </p>
            ),
          }
        : {}),
    },
    {
      n: 4,
      name: 'Before it hands back',
      lines: ['Before it', 'hands back'],
      state: onOff(safety?.undoCheck),
      does: "When a worker ends its turn with files changed outside its task's files, symcc gives it a turn or two to undo them first.",
      who: "For every worker, Cursor's and Copilot's.",
      off: 'Off, the worker hands back as it is and the merge refuses that try, as symcc did before it had this check.',
      section: 'safety',
    },
    {
      n: 5,
      name: 'Before it merges',
      lines: ['Before it', 'merges'],
      state: ALWAYS,
      does: `Every change passes these before it reaches ${view.branch || 'your branch'}, whatever the agents. They stay on; what they ask for is yours to set.`,
      who: 'For every task.',
      section: 'checks',
    },
  ]
}

const GATE_LABEL = (layers: Layer[]) => `What one worker action passes on its way to your branch: ${layers.map(l => `${l.n}, ${l.name}: ${l.state.word}`).join('; ')}.`

/** A gate across the action's path, solid when its layer is on, dashed when off, dotted when it can't be here. */
const gateClass = (s: State) => `dia-gate${s.tone === 'good' ? '' : s === OFF ? ' off' : ' none'}`

/** One worker action, left to right through the five layers into your branch. */
function GatesWide({ layers, branch }: { layers: Layer[]; branch: string }) {
  const mid = 60
  const from = 112
  const to = 708
  const slot = (to - from) / layers.length
  return (
    <Figure label={GATE_LABEL(layers)} width={804} height={126} narrow={false}>
      {head => (
        <>
          <WordNode n={{ glyph: 'terminal', title: 'A worker', sub: 'runs or writes' }} x={0} y={mid - 32} w={from - 8} h={64} />
          <WordNode n={{ glyph: 'git-merge', tone: 'good', title: 'Your branch', sub: branch, mono: true }} x={to} y={mid - 32} w={96} h={64} />
          <Line d={`M${from - 3} ${mid}H${to - 5}`} head={head} />
          {layers.map((l, i) => {
            const x = from + slot * (i + 0.5)
            return (
              <g key={l.n}>
                <text x={x} y={mid - 38} textAnchor="middle">
                  <tspan className="dia-dim">{l.n}</tspan>
                  <tspan dx={5}>{l.lines[0]}</tspan>
                </text>
                <text x={x} y={mid - 24} textAnchor="middle">
                  {l.lines[1]}
                </text>
                <path className={gateClass(l.state)} d={`M${x} ${mid - 15}V${mid + 15}`} />
                <G x={x} y={mid + 31} name={l.state.icon} tone={l.state.tone} />
                <text x={x} y={mid + 54} textAnchor="middle" className="dia-small">
                  {l.state.short}
                </text>
              </g>
            )
          })}
        </>
      )}
    </Figure>
  )
}

/** The same path top to bottom, for a narrow page. */
function GatesNarrow({ layers, branch }: { layers: Layer[]; branch: string }) {
  const rail = 18
  const first = 66
  const step = 36
  const end = first + step * layers.length - 6
  return (
    <Figure label={GATE_LABEL(layers)} width={320} height={end + 38} narrow>
      {head => (
        <>
          <WordNode n={{ glyph: 'terminal', title: 'A worker', sub: 'runs a command or writes a file' }} x={0} y={0} w={300} h={36} row />
          <Line d={`M${rail} 41V${end - 5}`} head={head} />
          {layers.map((l, i) => {
            const y = first + step * i
            return (
              <g key={l.n}>
                <path className={gateClass(l.state)} d={`M${rail - 11} ${y}H${rail + 11}`} />
                <text x={rail + 22} y={y + 4}>
                  <tspan className="dia-dim">{l.n}</tspan>
                  <tspan dx={6}>{l.name}</tspan>
                </text>
                <G x={238} y={y} name={l.state.icon} tone={l.state.tone} />
                <text x={250} y={y + 4} className="dia-small">
                  {l.state.short}
                </text>
              </g>
            )
          })}
          <WordNode n={{ glyph: 'git-merge', tone: 'good', title: 'Your branch', sub: branch, mono: true }} x={0} y={end} w={200} h={36} row />
        </>
      )}
    </Figure>
  )
}

function Safety({ view, layers, onSettings }: { view: PanelView; layers: Layer[]; onSettings: (section?: string) => void }) {
  const branch = view.branch || 'main'
  return (
    <div className="guide-body">
      <p>
        Every action of a worker passes these layers, in this order. They catch honest mistakes, such as a worker writing outside its task; they are not a security boundary against an agent that works around them on purpose. Turning a layer off makes it work the way symcc did before it had it. The checks before the merge always stay.
      </p>
      {!view.settings && <p className="dim">This symcc doesn't say which layers are on in this window; Settings has them.</p>}
      <GatesWide layers={layers} branch={branch} />
      <GatesNarrow layers={layers} branch={branch} />
      <ol className="layers">
        {layers.map(l => (
          <li key={l.n} className="layer">
            <div className="layer-head">
              <span className={`layer-mark is-${l.state.tone}`}>
                <Icon name={l.state.icon} />
              </span>
              <span className="layer-name">
                <span className="dim">{l.n}</span>
                {l.name}
              </span>
              <span className={`layer-state is-${l.state.tone}`}>{l.state.word}</span>
              <button type="button" className="link" aria-label={`Change ${l.name.toLowerCase()} in Settings`} onClick={() => onSettings(l.section)}>
                Change
              </button>
            </div>
            <div className="layer-body">
              {l.state.why && <p>{l.state.why}</p>}
              <p>{l.does}</p>
              {l.n === 5 && <MergeChecks view={view} onSettings={onSettings} />}
              {l.more}
              <p className="dim">{l.who}</p>
              {l.off && <p className="dim">{l.off}</p>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

type Check = { icon: Glyph; tone: Tone; name: string; what: ReactNode; section?: string }
const check = (on: boolean, name: string, what: ReactNode): Check => ({ icon: on ? 'pass' : 'circle-slash', tone: on ? 'good' : 'dim', name, what })

/** The checks before a merge as this board sets them: the scope check, the checker, the tests, code without tests, your approval. */
function MergeChecks({ view, onSettings }: { view: PanelView; onSettings: (section?: string) => void }) {
  const checker = setting(view, 'checker')
  const tests = setting(view, 'test_sets')
  const untested = setting(view, 'tests_with_changes')
  const sets = tests?.value ? tests.shown : ''
  const mode = view.modes.find(m => m.mode === view.mode)
  const rows: Check[] = [
    check(true, "Only its task's files", 'always: a try that changed other files does not merge'),
    ...(checker ? [check(checker.value === 'on', 'Checker', said(checker))] : []),
    ...(tests ? [sets ? check(true, 'Tests', <code>{sets}</code>) : { icon: 'warning' as const, tone: 'warn' as const, name: 'Tests', what: 'none set: changes merge without a test run' }] : []),
    ...(untested ? [check(untested.value !== 'off', 'Code without tests', said(untested))] : []),
    { ...check(view.mode === 'review', 'Your approval', mode ? `${mode.name}: ${mode.meaning}` : view.mode), section: 'work' },
  ]
  return (
    <ul className="checks">
      {rows.map(r => (
        <li key={r.name}>
          <span className={`is-${r.tone}`}>
            <Icon name={r.icon} />
          </span>
          <span>{r.name}</span>
          <span className="checks-what">{r.what}</span>
          {r.section && (
            <button type="button" className="link" aria-label={`Change ${r.name.toLowerCase()} in Settings`} onClick={() => onSettings(r.section)}>
              Change
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/* ---------- where things are ---------- */

/** A worker's branch: it leaves your branch, takes the worker's commits, and merges back once the checks pass. */
function Branches({ branch, task }: { branch: string; task: string }) {
  const main = 30
  const side = 78
  const dots = [72, 124, 334]
  return (
    <Figure label={`A worker's branch, symcc/<board>/${task}, starts from ${branch}, holds the worker's commits, and merges back into ${branch} once the checks pass.`} width={448} height={112}>
      {head => (
        <>
          <text x={0} y={main + 4} className="dia-mono">
            {branch}
          </text>
          <Line d={`M44 ${main}H440`} head={head} />
          <path className="dia-line" d={`M124 ${main}C148 ${main} 146 ${side} 170 ${side}H286C310 ${side} 310 ${main} 334 ${main}`} />
          {dots.map(x => (
            <circle key={x} className={`dia-dot${x === 334 ? ' is-good' : ''}`} cx={x} cy={main} r={4} />
          ))}
          {[190, 228, 266].map(x => (
            <circle key={x} className="dia-dot" cx={x} cy={side} r={4} />
          ))}
          <text x={124} y={main - 14} textAnchor="middle" className="dia-dim dia-small">
            a task starts
          </text>
          <text x={334} y={main - 14} textAnchor="middle" className="dia-dim dia-small">
            merged after the checks
          </text>
          <text x={228} y={side + 22} textAnchor="middle" className="dia-mono dia-dim">
            symcc/&lt;board&gt;/<tspan className="task-ref">{task}</tspan>
          </text>
          <text x={228} y={side - 12} textAnchor="middle" className="dia-dim dia-small">
            the worker's commits
          </text>
        </>
      )}
    </Figure>
  )
}

function Places({ view }: { view: PanelView }) {
  const dir = view.dir
  const branch = view.branch || 'main'
  const task = view.lanes.find(l => l.doneMs === undefined)?.id ?? view.tasks[0]?.id ?? 'T-1'
  const rows: { depth: number; icon: string; name: string; about: string; open?: string }[] = [
    { depth: 0, icon: 'folder-opened', name: view.project, about: `your project, on its branch ${branch}` },
    { depth: 1, icon: 'folder-opened', name: dir, about: "symcc's own folder", open: dir },
    { depth: 2, icon: 'json', name: 'board.json', about: 'the board: every task and setting', open: `${dir}/board.json` },
    { depth: 2, icon: 'folder', name: 'sessions', about: 'what each agent did, a file each', open: `${dir}/sessions` },
    { depth: 2, icon: 'folder-opened', name: 'worktrees', about: "the workers' folders", open: `${dir}/worktrees` },
    { depth: 3, icon: 'folder', name: task, about: `a worker's folder: a git worktree on its own branch` },
    { depth: 2, icon: 'folder', name: 'reports', about: "the checkers' reports", open: `${dir}/reports` },
    { depth: 2, icon: 'file', name: view.orgMem.file.split('/').pop() ?? 'org-mem.md', about: 'notes every new worker, checker and scout reads', open: view.orgMem.file },
    { depth: 2, icon: 'folder', name: 'roles · kinds · scouts', about: 'your own roles, task types and scouts' },
  ]
  return (
    <div className="guide-body">
      <p>symcc keeps the board and what its agents did in plain files in your project. A file or folder below opens from its row.</p>
      <ul className="places" aria-label="symcc's files in your project">
        {rows.map(r => {
          const inner = (
            <>
              <span className="places-name">
                <Icon name={r.icon} />
                <span>{r.name}</span>
              </span>
              <span className="places-about">{r.about}</span>
            </>
          )
          const depth = { '--depth': r.depth } as CSSProperties
          return (
            <li key={`${r.depth}-${r.name}`}>
              {r.open ? (
                <button type="button" className="places-row" style={depth} title={`Open ${r.open}`} onClick={() => tell({ type: 'open-file', path: r.open! })}>
                  {inner}
                </button>
              ) : (
                <div className="places-row" style={depth}>
                  {inner}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <Branches branch={branch} task={task} />
      <p>
        Each worker works on its own branch, <code>symcc/&lt;board&gt;/<TaskId id={task} /></code>, where <code>&lt;board&gt;</code> is the name symcc gave this board. The branch starts from <code>{branch}</code> and holds the worker's commits. Once the checks pass it merges back, and the branch and the folder go. Your branch moves only this way.
      </p>
    </div>
  )
}

/* ---------- several repositories ---------- */

const REPOS_SHOWN = 3

type Repo = { name: string; about: string; ghost: boolean }

/** The repositories the board works in, as the picture shows them: this folder's, the first projects, or a place for one. */
function reposOf(view: PanelView): { repos: Repo[]; more: number; label: string } {
  const projects = view.settings?.projects ?? []
  const repos: Repo[] = [
    { name: view.project, about: 'this folder · tasks with no project', ghost: false },
    ...projects.map(p => ({ name: p.name, about: `${p.path.replace(/^\/home\/[^/]+|^\/Users\/[^/]+/, '~')}${p.openTasks ? ` · ${p.openTasks} open task${p.openTasks === 1 ? '' : 's'}` : ''}`, ghost: false })),
  ].slice(0, REPOS_SHOWN)
  const real = repos.length
  if (real < 2) repos.push({ name: 'another repository', about: 'add it as a project', ghost: true })
  const label = `One board works in ${real === 1 ? 'one repository so far' : 'several repositories'}: ${repos.filter(r => !r.ghost).map(r => r.name).join(', ')}. A task goes to its project's repository and merges into that repository's branch.`
  return { repos, more: 1 + projects.length - real, label }
}

/** A repository's box: its name (a project's, or this folder's) and a line about it. */
function RepoBox({ r, x, y, w }: { r: Repo; x: number; y: number; w: number }) {
  return (
    <g>
      <Box x={x} y={y} w={w} h={44} ghost={r.ghost} />
      <G x={x + 18} y={y + 22} name="repo" big />
      <text x={x + 34} y={y + 19} className={r.ghost ? 'dia-dim' : 'dia-mono'}>
        {r.name}
      </text>
      <text x={x + 34} y={y + 34} className="dia-dim dia-small">
        {r.about}
      </text>
    </g>
  )
}

/** One board, its tasks going to this folder's repository or to a project's, each merging into that repository's branch. */
function ReposWide({ view }: { view: PanelView }) {
  const { repos, more, label } = reposOf(view)
  const pitch = 56
  const listH = repos.length * pitch - 12
  const boardY = (listH - 64) / 2
  const mid = boardY + 32
  const left = 236
  return (
    <Figure label={label} width={520} height={listH + (more > 0 ? 24 : 2)} narrow={false}>
      {head => (
        <>
          <WordNode n={{ glyph: 'project', title: 'One board', sub: `${view.dir}/board.json`, mono: true }} x={0} y={boardY} w={156} h={64} />
          {repos.map((r, i) => (
            <g key={r.name}>
              <Line d={`M161 ${mid}C200 ${mid} 196 ${i * pitch + 22} ${left - 5} ${i * pitch + 22}`} head={head} dashed={r.ghost} />
              <RepoBox r={r} x={left} y={i * pitch} w={284} />
            </g>
          ))}
          {more > 0 && (
            <text x={left + 34} y={listH + 18} className="dia-dim dia-small">
              and {more} more
            </text>
          )}
        </>
      )}
    </Figure>
  )
}

/** The same, the board above its repositories, for a narrow page. */
function ReposNarrow({ view }: { view: PanelView }) {
  const { repos, more, label } = reposOf(view)
  const pitch = 56
  const top = 64
  const trunk = 18
  const listH = top + repos.length * pitch
  return (
    <Figure label={label} width={320} height={listH + (more > 0 ? 14 : -10)} narrow>
      {head => (
        <>
          <WordNode n={{ glyph: 'project', title: 'One board', sub: `${view.dir}/board.json`, mono: true }} x={0} y={0} w={260} h={36} row />
          {repos.map((r, i) => (
            <g key={r.name}>
              <Line d={`M${trunk} 41V${top + i * pitch + 22}H${40 - 5}`} head={head} dashed={r.ghost} />
              <RepoBox r={r} x={40} y={top + i * pitch} w={280} />
            </g>
          ))}
          {more > 0 && (
            <text x={74} y={listH + 8} className="dia-dim dia-small">
              and {more} more
            </text>
          )}
        </>
      )}
    </Figure>
  )
}

function Repos({ view, onSettings }: { view: PanelView; onSettings: (section?: string) => void }) {
  return (
    <div className="guide-body">
      <ReposWide view={view} />
      <ReposNarrow view={view} />
      <p>
        One board can run work in several repositories. Each is a project: a name and the folder of a git repository anywhere on your disk. A task that names a project works in a worktree of that repository (kept here, under <code>{view.dir}/worktrees</code>), on a branch there; it is tested with that project's test commands and merges into that repository's branch. A task with no project works in {view.project}.
      </p>
      {view.settings?.workspace && <p>This board's folder is not a git repository, so every change task names a project; an investigation or an errand may have none.</p>}
      <p className="guide-links">
        <button type="button" className="link" onClick={() => onSettings('projects')}>
          Add a repository in Settings
        </button>
        <span className="dim">or ask the lead to add one.</span>
      </p>
    </div>
  )
}

/* ---------- the board's words ---------- */

function Words({ view }: { view: PanelView }) {
  const modes = (
    <>
      The board's modes, with paused; the mode menu at the top of the board switches them.
      <ul className="words-modes">
        {view.modes.map(m => (
          <li key={m.mode}>
            <b>{m.name}</b>
            {m.mode === view.mode && <span className="dim"> (now)</span>}: {m.meaning}
          </li>
        ))}
      </ul>
    </>
  )
  const words: [string, ReactNode][] = [
    ['Lead', 'The agent you chat with. It turns what you ask into tasks, keeps the board moving and tells you what happened.'],
    [
      'Task',
      <>
        One piece of work on the board, with an id like <code>T-12</code>, the files it may change, and a status: backlog, up next, running, review, done and a few more.
      </>,
    ],
    ['Try', "One worker's go at a task. A task whose tests fail gets a new try by itself, up to the retries set in Settings."],
    ['Worker', 'An agent that does one task in its own worktree and stops when it hands back.'],
    ['Checker', 'An agent that did not write the change and tries to break it before the tests. Off unless you turn it on.'],
    ['Scout', 'An agent that looks over the project on a timer and reports what it finds. It never changes files; the lead turns findings into tasks.'],
    ['Needs you', 'What waits for you: questions, changes to review, failures. It comes first in the Chat tab\'s Now pane and in the sidebar.'],
    ['Approve merge, auto merge', modes],
    [
      'Worktree',
      <>
        A second checkout of your repository that shares its history: the folder <code>{view.dir}/worktrees/T-12</code> where one worker works, on its own branch.
      </>,
    ],
    [
      'Org memory',
      <>
        Short notes, {view.orgMem.max} lines at most, that every new worker, checker and scout reads, in <code>{view.orgMem.file}</code>. Agents suggest them; the lead decides what goes in.
      </>,
    ],
  ]
  return (
    <div className="guide-body">
      <dl className="words">
        {words.map(([w, d]) => (
          <div key={w}>
            <dt>{w}</dt>
            <dd>{d}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
