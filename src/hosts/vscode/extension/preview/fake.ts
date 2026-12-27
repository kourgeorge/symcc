// A stand-in for the extension in a plain browser: demo data (made up, for looking at the panel) and replies that
// act like the engine's, so every card and button can be tried. Loaded before the webview's bridge.
import type { BoardPage, Provider, ProviderModel } from '../../contract'
import type { ChatItem, FromWebview, LeadSettings, ModelInfo, PanelLane, PanelNeed, PanelNews, PanelOrgMem, PanelOrgNote, PanelSettings, PanelStage, PanelStation, PanelStep, PanelTask, PanelTrack, PanelView, PanelWorktree, SlashItem, ToWebview } from '../../protocol'
import { LANE_STAGES, STAGE_FALLBACK, STAGE_IDS, STAGE_LABEL_SETS } from '../../../../engine/core/stages'
import { BAND_STAGE } from '../../../../engine/core/banner'
import { depFacts } from '../../../../engine/core/dep-facts'
import { copilotModels } from '../../copilot-models'
import { providerModelInfos, providersFrom, type ProviderCheckStep } from '../../providers'
import { keyWords } from '../webview/models'
import { viewShare } from '../../view-share'
import { board, copies, editor, kinds, projects, roles, scouts, secrets, setKinds, setProjects, setRoles, setScout, settings, withKeys } from './fake-settings'

const now = Date.now()
const m = (min: number) => now - min * 60_000
const theme = new URLSearchParams(location.search).get('theme')
document.body.classList.add(theme === 'light' ? 'vscode-light' : 'vscode-dark')
const state = new URLSearchParams(location.search).get('state')
// ?busy=1 (or ?state=busy): start with the lead mid-turn so busy composer controls (Queue, Steer, Stop) can be previewed directly
const busyParam = new URLSearchParams(location.search).get('busy')
if (new URLSearchParams(location.search).get('surface') === 'side') document.body.dataset.surface = 'side'
// ?state=off: no board here yet; ?state=disabled: a board symcc was turned off on
if (state === 'off' || state === 'disabled') (window as unknown as { __off: boolean }).__off = true
// ?sandbox=none: this machine can't sandbox; ?sandbox=on: the workers' commands run in it, with one folder more
const sandbox = new URLSearchParams(location.search).get('sandbox')
// ?agents=copilot: the lead and the workers on GitHub Copilot's agents
const copilot = new URLSearchParams(location.search).get('agents') === 'copilot'
// ?page=settings (or guide, board, …): the panel opens at that page
const page = new URLSearchParams(location.search).get('page') as BoardPage | null
// ?editor=none: an extension from before the Settings page, which sends no `editor`
const oldExtension = new URLSearchParams(location.search).get('editor') === 'none'

/**
 * For looking at a page: ?click=<selector> clicks something on it (a task's row on the Board, the model chip on Now).
 * On the Settings page it also scrolls to what it clicked, ?q= types a search, ?at=safety picks a section in its table
 * of contents, ?open=role:general opens a row and ?press=<a button's words> presses that button in the opened row
 * (Fetch models). A headless screenshot is taken once the page has loaded, so each step runs the moment what it needs
 * is drawn, not after a timer.
 */
const press = new URLSearchParams(location.search).get('press')
function shot() {
  const q = new URLSearchParams(location.search)
  const find = q.get('q')
  const at = q.get('at')
  const open = q.get('open')
  const click = q.get('click')
  if (!find && !at && !open && !click) return
  const when = (look: () => Element | null | undefined, then: (el: Element) => void) => {
    const here = look()
    if (here) return then(here)
    const watch = new MutationObserver(() => {
      const el = look()
      if (el) (watch.disconnect(), then(el))
    })
    watch.observe(document.body, { childList: true, subtree: true, attributes: true })
  }
  if (page !== 'settings') return void (click && when(() => document.querySelector(click), el => (el as HTMLElement).click()))
  // the page's tab panel shows a moment after the page is drawn; until then nothing on it has a place to scroll to
  when(
    () => (document.querySelector('.set-list')?.clientHeight ? document.querySelector('.set-search') : null),
    field => {
      if (find) ((field as HTMLInputElement).value = find), field.dispatchEvent(new Event('input'))
      if (at) document.querySelector<HTMLElement>(`[data-toc="${at}"]`)?.click()
      if (click) {
        // vscode-elements listen inside their shadow roots (a checkbox on its label)
        const el = document.querySelector<HTMLElement>(click)
        ;(el?.shadowRoot?.querySelector<HTMLElement>('label') ?? el)?.click()
        el?.closest('.set-item')?.scrollIntoView({ block: 'start' })
      }
      if (!open) return
      const row = document.getElementById(`settings-${open.replace(/[^\w-]/g, '-')}`)
      row?.querySelector<HTMLElement>('.set-row-head')?.click()
      when(
        () => row?.querySelector('.set-edit'),
        () => {
          row?.scrollIntoView({ block: 'start' })
          if (press) [...(row?.querySelectorAll<HTMLElement>('vscode-button, button') ?? [])].find(b => b.textContent?.trim().startsWith(press))?.click()
        },
      )
    },
  )
}
shot()

// T-1907: the stages come from core's stage list, as view.ts sends them (stages, laneColumns, each task's track)
const stages: PanelStage[] = LANE_STAGES.map(s => ({ id: s.id, label: s.label, names: STAGE_LABEL_SETS.slice(0, 3).map(set => set[s.id]), agent: s.agent }))
const stations4: PanelStation[] = STAGE_IDS.filter(s => s !== 'you')
// T-1951: each station's stage, for the band icon view.ts sends with a running lane
const STATION_PHASE: Partial<Record<PanelStation, keyof typeof BAND_STAGE>> = { work: 'worker', check: 'checker', queue: 'queue', tests: 'test' }
const lane = (id: string, title: string, at: number, sinceMin: number, more: Partial<PanelLane> = {}): PanelLane => ({ id, title, kind: '', stations: [...stations4], at, skipped: [], sinceMs: m(sinceMin), tryNo: 1, tries: 3, agent: at === 0 || at === 1, ...(stations4[at] !== 'done' ? { running: stages.find(s => s.id === stations4[at])!.label, icon: BAND_STAGE[STATION_PHASE[stations4[at]!] ?? 'worker'].icon } : {}), ...more })
const laneColumns = (ls: readonly PanelLane[]): PanelStation[] => STAGE_IDS.filter(s => ls.some(l => l.doneMs === undefined && l.stations.includes(s)))

/** A made-up task's track: the checker is on, review tasks pass you; a failed one failed at tests, as the demo's T-40. */
function track(status: PanelTask['status']): PanelTrack {
  const stations: PanelStation[] = status === 'review' ? [...STAGE_IDS] : stations4
  const at = stations.indexOf(status === 'done' ? 'done' : status === 'review' ? 'you' : status === 'failed' ? 'tests' : STAGE_FALLBACK)
  return { stations, at }
}

const task = (id: string, title: string, status: PanelTask['status'], word: string, more: Partial<PanelTask> = {}): PanelTask => ({ id, title, status, word, kind: '', role: 'general', attempts: status === 'todo' || status === 'backlog' ? 0 : 1, needsYou: false, actions: [], sessions: [], track: track(status), ...more })

let needs: PanelNeed[] = [
  { id: 'T-44', kind: 'asks', title: 'Which date format should the invoice CSV use for issued_at?', meta: 'T-44 · CSV export for invoices · question from the worker', choices: ['ISO 8601 (2026-11-23)', 'Locale (23/11/2026)', 'Answer…'], actions: [], sinceMs: m(4) },
  {
    id: 'T-39',
    kind: 'review',
    title: 'Rate-limit login attempts',
    meta: 'T-39 · ready for review',
    text: '+84 −12 in 3 files · tests passed',
    reportResult: 'partial',
    files: [
      { file: 'src/auth/limit.ts', added: 61, removed: 0 },
      { file: 'src/auth/login.ts', added: 9, removed: 12 },
      { file: 'test/auth/limit.test.ts', added: 14, removed: 0 },
    ],
    choices: [],
    actions: [{ id: 'approve', label: 'Approve', primary: true }, { id: 'show-changes', label: 'Show changes' }, { id: 'reject', label: 'Reject…', ask: 'What is wrong, for the next worker' }],
    sinceMs: m(9),
  },
  { id: 'T-40', kind: 'failed', title: 'Upgrade undici to 7', meta: 'T-40 · failed · try 2', text: 'tests failed: `npm test` (exit 1): 2 proxy tests time out after 5000 ms', reportResult: 'blocked', choices: [], actions: [{ id: 'retry', label: 'Retry', primary: true }, { id: 'drop', label: 'Drop', ask: 'Why (optional)' }], sinceMs: m(17) },
]

const lanes: PanelLane[] = [
  lane('T-42', 'CSV export for invoices', 0, 4.2, { agentId: 'cursor-1-a' }),
  lane('T-43', 'Fix the flaky date test', 3, 0.6, { agent: false, tokens: 48_200 }),
  lane('T-45', 'Webhook retry backoff', 0, 1.1, { tokens: 31_900, agentId: 'cursor-2-b', tryNo: 2, reportResult: 'partial' }),
  { ...lane('T-38', 'Dark mode toggle', 4, 0), doneMs: m(3), agent: false, tokens: 72_400, reportResult: 'done', size: [{ text: '+212', tone: 'added' }, { text: ' ' }, { text: '−38', tone: 'removed' }] },
]

let pausedTask = true

const next = [
  task('T-46', 'Paginate the customer list', 'todo', 'up next', {
    after: ['T-42'],
    blocks: ['T-47'],
    afterInfo: { 'T-42': { status: 'doing', title: 'CSV export for invoices' } },
  }),
  task('T-47', 'Docs for the export API', 'todo', 'up next', {
    kind: 'docs',
    after: ['T-42', 'T-46'],
    afterInfo: {
      'T-42': { status: 'doing', title: 'CSV export for invoices' },
      'T-46': { status: 'todo', title: 'Paginate the customer list' },
    },
  }),
  task('T-48', 'Remove the old v1 routes', 'todo', 'up next', {
    after: ['T-41'],
    afterInfo: { 'T-41': { status: 'paused', title: 'Migrate billing webhooks to v2' } },
  }),
  task('T-49', 'Cache tax rates per region', 'todo', 'up next'),
]

const news: PanelNews[] = [
  { key: 'n1', task: 'T-42', title: 'CSV export for invoices', tone: 'other', kind: 'created', text: 'created by the owner', atMs: m(31) },
  { key: 'n2', task: 'T-39', title: 'Rate-limit login attempts', tone: 'other', kind: 'created', text: 'created by the owner', atMs: m(31) },
  { key: 'n5', task: 'T-43', title: 'Fix the flaky date test', tone: 'other', kind: 'created', text: 'created by the lead', atMs: m(19) },
  { key: 'n3', task: 'T-40', title: 'Upgrade undici to 7', tone: 'bad', kind: 'failed', text: 'tests failed', why: 'tests failed: `…` (exit 1): 2 proxy tests time out after 5000 ms', reportResult: 'blocked', atMs: m(17) },
  { key: 'n4', task: 'T-38', title: 'Dark mode toggle', tone: 'good', kind: 'merged', text: 'merged', reportResult: 'done', atMs: m(3) },
]

let chat: ChatItem[] = [
  { key: 'c1', who: 'owner', text: 'Add CSV export to invoices, and make the login rate limit 5 tries a minute.', atMs: m(32) },
  {
    key: 'c2',
    who: 'lead',
    text: 'Two tasks:\n- **T-42** CSV export for invoices\n- **T-39** rate-limit login attempts\n\nThey touch different files, so both run now. I set T-39 to wait for your review before it merges.',
    atMs: m(31),
    model: 'Composer 2.5',
    steps: [
      { atMs: m(31.9), kind: 'thinking', text: 'Two separate asks. Check the board for anything on invoices or login first, so I do not add a duplicate.' },
      { atMs: m(31.85), kind: 'tool', tool: 'symcc_board', callId: 'b0', status: 'completed', text: 'list' },
      { atMs: m(31.8), kind: 'tool', tool: 'read', callId: 'r0', status: 'completed', text: 'src/auth/login.ts' },
      { atMs: m(31.75), kind: 'tool', tool: 'symcc_add_task', callId: 'a1', status: 'completed', text: 'CSV export for invoices' },
      { atMs: m(31.7), kind: 'tool', tool: 'symcc_add_task', callId: 'a2', status: 'completed', text: 'Rate-limit login attempts' },
    ],
  },
  { key: 'c2b', who: 'owner', text: '/symcc tasks', atMs: m(30) },
  { key: 'c2c', who: 'note', text: '**Needs you** (1)\n- T-44 CSV export for invoices: a question\n\n**Running** (2)\n- T-42 CSV export for invoices\n- T-39 Rate-limit login attempts', atMs: m(30) },
  {
    key: 'c2d',
    who: 'lead',
    model: 'Claude Opus 5.5 · Extra High',
    text: [
      '## Where the invoice work stands',
      '',
      'Three pieces, in the order they merge:',
      '',
      '1. **CSV export** (T-42): the writer is in `src/invoices/csv.ts`; it waits on your date-format answer.',
      '',
      '2. **Rate limit** (T-39): 5 tries a minute per account, kept in `src/auth/limit.ts:18`. Ready for review.',
      '   - the counter resets on a successful login',
      '   - a locked account gets a `429` with `Retry-After`',
      '',
      '3. **Backoff** (T-45): second try; the first one hit the flaky date test.',
      '',
      '| Task | Files | Lines | Tests |',
      '| --- | --- | ---: | --- |',
      '| T-42 | 4 | +212 −8 | running |',
      '| T-39 | 3 | +84 −12 | passed |',
      '| T-45 | 2 | +37 −5 | not yet |',
      '',
      'The limit itself is one line:',
      '',
      '```ts',
      'export const LOGIN_LIMIT = { tries: 5, perMs: 60_000 } as const',
      '```',
      '',
      '```diff',
      '@@ -12,3 +12,4 @@ export async function login(req: Request) {',
      '-  const user = await users.find(req.body.email)',
      '+  await limiter.take(req.body.email)',
      '+  const user = await users.find(req.body.email)',
      '   if (!user) return unauthorized()',
      '```',
      '',
      '> Nothing else needs you right now. See [the rate-limit RFC](https://datatracker.ietf.org/doc/html/rfc6585) for 429.',
    ].join('\n'),
    atMs: m(20),
  },
  { key: 'c2e', who: 'error', text: 'Could not reach the test runner for T-40; retrying once the worker reconnects.', atMs: m(16) },
  { key: 'c3', who: 'lead', text: 'T-39 is ready for your review. T-40 failed its tests twice: the proxy tests time out on undici 7. Retry it with a longer timeout, or drop it?', atMs: m(8), model: 'Composer 2.5' },
  { key: 'c4', who: 'owner', text: 'Retry T-40 with a 15s proxy test timeout, and hold T-39 until I check the diff.', sent: 'steered', atMs: m(5) },
]

const SESSIONS: Record<string, PanelTask['sessions']> = {
  'T-45': [
    { label: 'Try 2', agent: 'cursor-2-b', running: true },
    { label: 'Try 1', agent: 'cursor-0-y', running: false },
  ],
  'T-40': [
    { label: 'Try 2', agent: 'cursor-3-c', running: false },
    { label: 'Try 1', agent: 'cursor-0-z', running: false },
  ],
  'T-39': [{ label: 'Try 1', agent: 'cursor-4-d', running: false }],
}

/** A time as the board's timeline writes it ("14:05"). */
const hm = (ms: number) => new Date(ms).toTimeString().slice(0, 5)
const step = (min: number, kind: PanelStep['kind'], text: string, more: Partial<PanelStep> = {}): PanelStep => ({ atMs: m(min), kind, text, ...more })
const tool = (min: number, name: string, text: string, status: PanelStep['status'] = 'completed') => step(min, 'tool', text, { tool: name, status, callId: `${name}-${min}` })
const steps: Record<string, PanelStep[]> = {
  'cursor-1-a': [step(4.2, 'status', 'running'), step(4.1, 'thinking', 'The invoice model has issued_at as a Date; the CSV needs one format. I should ask the owner which one.'), tool(4, 'read', 'src/invoices/model.ts'), tool(3.9, 'grep', 'issued_at'), step(3.8, 'text', 'Asked the owner which date format the CSV uses.'), tool(3.7, 'symcc_ask', 'Which date format should the invoice CSV use for issued_at?')],
  'cursor-2-b': [
    step(1.1, 'status', 'running'),
    step(1.05, 'thinking', 'Try 1 retried at once and hammered the endpoint. Read the retry loop first, then add exponential backoff with jitter.'),
    tool(1, 'read', 'src/webhooks/deliver.ts'),
    tool(0.9, 'grep', 'retryDelay'),
    tool(0.7, 'edit', 'src/webhooks/deliver.ts'),
    step(0.5, 'text', 'Backoff is in: 1s, 2s, 4s up to 5 tries, with up to 20% jitter. Running the webhook tests now.'),
    tool(0.2, 'shell', 'npm test -- test/webhooks', 'running'),
  ],
  'cursor-3-c': [step(20, 'status', 'running'), tool(19, 'shell', 'npm install undici@7'), tool(18, 'shell', 'npm test', 'error'), step(17.5, 'text', 'Two proxy tests time out after 5000 ms on undici 7; I could not make them pass.'), step(17.4, 'status', 'finished')],
  lead: [step(32, 'status', 'running'), tool(31.8, 'symcc_add_task', 'CSV export for invoices'), tool(31.7, 'symcc_add_task', 'Rate-limit login attempts'), step(31.6, 'status', 'finished')],
}
const models: ModelInfo[] = [
  { id: 'default', label: 'Auto', options: [], variants: [{ params: {}, isDefault: true }] },
  { id: 'composer-2.5', label: 'Composer 2.5', options: [{ id: 'fast', label: 'Fast', values: [{ value: 'false', label: 'Off' }, { value: 'true', label: 'Fast' }] }], variants: [{ params: { fast: 'true' }, isDefault: true }, { params: { fast: 'false' } }] },
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    options: [
      { id: 'context', label: 'Context', values: [{ value: '300k', label: '300K' }, { value: '1m', label: '1M' }] },
      { id: 'effort', label: 'Effort', values: ['low', 'medium', 'high', 'xhigh', 'max'].map(v => ({ value: v, label: v === 'xhigh' ? 'Extra High' : v[0]!.toUpperCase() + v.slice(1) })) },
    ],
    variants: ['300k', '1m'].flatMap(c => ['low', 'medium', 'high', 'xhigh', 'max'].map(e => ({ params: { context: c, effort: e }, ...(c === '1m' ? { maxMode: true } : {}), ...(c === '300k' && e === 'high' ? { isDefault: true } : {}) }))),
  },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', options: [{ id: 'reasoning', label: 'Reasoning', values: ['low', 'medium', 'high'].map(v => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) })) }], variants: ['low', 'medium', 'high'].map(v => ({ params: { reasoning: v }, ...(v === 'medium' ? { isDefault: true } : {}) })) },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', options: [], variants: [{ params: {}, isDefault: true }] },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', options: [], variants: [{ params: {}, isDefault: true }] },
]
const slash: SlashItem[] = [
  { name: 'symcc', description: 'Open the symcc board panel: tasks and scouts', kind: 'symcc' },
  { name: 'symcc-task', description: 'Open one symcc task, or approve, reject or diff it, or do one of its other actions', kind: 'symcc', hint: '<T-id> [approve|reject <reason>|diff [file]]' },
  { name: 'symcc-stats', description: 'Show symcc time and token stats: the whole team, totals, averages per task and per try', kind: 'symcc', hint: '[full|html] [7d]' },
  { name: 'tdd', description: 'Test-driven development. Use when the user wants to build features or fix bugs test-first', kind: 'skill', scope: 'user' },
  { name: 'grill-me', description: 'A relentless interview to sharpen a plan or design.', kind: 'skill', scope: 'user' },
  { name: 'release-notes', description: 'Write the release notes for the next tag from the merged tasks', kind: 'skill', scope: 'project' },
]
const efforts = ['low', 'medium', 'high', 'xhigh', 'max']
const copilotList = copilotModels([
  { id: 'auto', name: 'Auto' },
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', supportedReasoningEfforts: efforts },
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', supportedReasoningEfforts: efforts },
  { id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', supportedReasoningEfforts: efforts },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', supportedReasoningEfforts: efforts },
  { id: 'gpt-5.3-codex', name: 'GPT-5.3-Codex', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', supportedReasoningEfforts: ['low', 'medium', 'high'] },
  { id: 'grok-4.7', name: 'Grok 4.7', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'mai-code-2', name: 'MAI Code 2', supportedReasoningEfforts: efforts },
])
let lead: LeadSettings = copilot
  ? { mode: 'agent', model: { id: 'claude-sonnet-5.5', params: [{ id: 'reasoning', value: 'high' }] }, modelLabel: 'Claude Sonnet 5.5 · High' }
  : { mode: 'agent', model: { id: 'claude-opus-5-5', params: [{ id: 'context', value: '300k' }, { id: 'effort', value: 'high' }] }, modelLabel: 'Claude Opus 5.5' }

const leadTurn = (): PanelStep[] => {
  const t = Date.now()
  return [
    { atMs: t - 9000, kind: 'status', text: 'running' },
    { atMs: t - 8000, kind: 'thinking', text: 'The owner wants a status page. Check what the board has on monitoring first.' },
    { atMs: t - 6000, kind: 'tool', tool: 'symcc_board', callId: 'b1', status: 'completed', text: 'list' },
    { atMs: t - 4000, kind: 'tool', tool: 'read', callId: 'r1', status: 'completed', text: 'src/health/index.ts' },
    { atMs: t - 2000, kind: 'tool', tool: 'shell', callId: 's1', status: 'running', text: 'rg -n "uptime" src' },
  ]
}

/** T-1998: the hand-built tasks get engine core's depFacts, as the real view does (view-task.ts depIndex), so the
 *  preview's dependency map shows the same stuck and loop marks. */
function withDepFacts(v: PanelView): PanelView {
  const facts = depFacts(v.tasks.map(t => ({ id: t.id, status: t.status, after: t.after ?? [], blocks: t.blocks ?? [] })), () => 'missing')
  const add = (t: PanelTask): PanelTask => {
    const f = facts.get(t.id)
    return f && Object.keys(f).length ? { ...t, depFacts: f } : t
  }
  return { ...v, tasks: v.tasks.map(add), next: v.next.map(add) }
}

/** ?state=idle: all done, nothing running or waiting, a backlog left. */
function view(): PanelView {
  const v = withDepFacts(busyView())
  if (state !== 'idle') return v
  const backlog = v.tasks.filter(t => t.status === 'backlog')
  return {
    ...v,
    needs: [],
    lanes: [],
    laneColumns: [],
    next: [],
    tasks: v.tasks.filter(t => t.status === 'done' || t.status === 'backlog'),
    counts: { needs: 0, running: 0, next: 0, doneToday: 6, backlog: backlog.length },
    idle: { kind: 'done', text: 'All done · last merged T-38, 4m ago', hint: `Tell the lead what's next, or move one of ${backlog.length} backlog items to todo.`, next: backlog.map(t => ({ id: t.id, title: t.title })), more: 0 },
    upNext: { tasks: [], more: 0 },
  }
}

function busyView(): PanelView {
  const off = (window as unknown as { __off?: boolean }).__off
  return {
    on: !off,
    ...(off ? { off: state === 'disabled' ? 'symcc is off in this project.' : 'symcc is not set up in this project yet.' } : {}),
    project: 'billing-service',
    branch: 'main',
    mode,
    modes: [
      { mode: 'paused', name: 'paused', meaning: 'no work runs; tasks in review can still be approved or rejected' },
      { mode: 'review', name: 'approve merge', meaning: 'work runs; finished tasks wait for your approve or reject' },
      { mode: 'auto', name: 'auto merge', meaning: 'work runs; finished tasks that pass merge on their own' },
    ],
    maxParallel: 3,
    needs,
    lanes,
    stages,
    laneColumns: laneColumns(lanes),
    next,
    tasks: [
      ...needs.filter(n => n.id.startsWith('T-')).map(n =>
        task(
          n.id,
          n.id === 'T-44' ? 'CSV export for invoices' : n.title,
          n.kind === 'failed' ? 'failed' : n.kind === 'review' ? 'review' : 'waiting',
          n.kind === 'failed' ? 'failed' : n.kind === 'review' ? 'ready for review' : 'waits for you',
          {
            needsYou: true,
            actions: n.actions,
            sessions: SESSIONS[n.id] ?? [],
            attempts: SESSIONS[n.id]?.length ?? 1,
            ...(n.reportResult ? { reportResult: n.reportResult } : {}),
            ...(n.id === 'T-39'
              ? {
                  done: 'Added per-account rate limiting (5 tries/min) and unit tests; distributed Redis store still pending.',
                  timelineCount: 4,
                  timeline: [
                    { mark: '✓', tone: 'good', at: hm(m(9)), label: 'try 1', said: 'tests passed', result: 'ready for review' },
                    { mark: '✓', tone: 'good', at: hm(m(11)), who: 'checker', said: 'no problems found' },
                    { mark: '●', tone: 'step', at: hm(m(24)), who: 'worker', label: 'try 1', said: 'worker started' },
                    { mark: '○', tone: 'other', at: hm(m(31)), said: 'created by the owner' },
                  ],
                }
              : n.id === 'T-40'
                ? {
                    timelineCount: 4,
                    timeline: [
                      { mark: '✗', tone: 'bad', at: hm(m(17)), label: 'try 2', said: 'tests failed', result: '2 proxy tests timed out after 5000 ms' },
                      { mark: '●', tone: 'step', at: hm(m(20)), who: 'worker', label: 'try 2', said: 'worker started' },
                      { mark: '✗', tone: 'bad', at: hm(m(29)), label: 'try 1', said: 'tests failed', result: '2 proxy tests timed out' },
                      { mark: '○', tone: 'other', at: hm(m(45)), said: 'created by the owner' },
                    ],
                  }
                : {}),
          },
        ),
      ),
      task('T-42', 'CSV export for invoices', 'doing', 'running', {
        after: ['T-31'],
        blocks: ['T-46', 'T-47'],
        afterInfo: { 'T-31': { status: 'done', title: 'Sketch CSV ideas' } },
        state: [
          [{ text: '▶ doing', color: 'ide', bold: true }, { text: ' · ', color: 'inactive' }, { text: 'worker', color: 'text' }, { text: ' · ', color: 'inactive' }, { text: '⏱ 4m', color: 'inactive' }],
          [{ text: 'change', color: 'suggestion' }, { text: ' · ', color: 'inactive' }, { text: 'general', color: 'ide' }, { text: ' · ', color: 'inactive' }, { text: 'try 1/3', color: 'inactive' }],
          [{ text: '♟ from you', color: 'claude' }],
        ],
        timelineCount: 3,
        timeline: [
          { mark: '●', tone: 'step', at: hm(m(3.7)), who: 'worker', label: 'try 1', said: 'asked owner for issued_at date format' },
          { mark: '●', tone: 'step', at: hm(m(4.2)), who: 'worker', label: 'try 1', said: 'worker started' },
          { mark: '○', tone: 'other', at: hm(m(31)), said: 'created by the owner' },
        ],
      }),
      ...(pausedTask
        ? [
            task('T-41', 'Migrate billing webhooks to v2', 'paused', 'paused', {
              blocks: ['T-48'],
              actions: [{ id: 'resume', label: 'Resume', primary: true }, { id: 'drop', label: 'Drop', ask: 'Why (optional)' }],
              timelineCount: 2,
              timeline: [
                { mark: '○', tone: 'other', at: hm(m(14)), who: 'you', said: 'paused while checking v2 payload schema' },
                { mark: '●', tone: 'step', at: hm(m(26)), who: 'worker', label: 'try 1', said: 'worker started' },
              ],
            }),
          ]
        : [task('T-41', 'Migrate billing webhooks to v2', 'todo', 'up next', { blocks: ['T-48'] })]),
      task('T-43', 'Fix the flaky date test', 'doing', 'running', {
        kind: 'bug',
        details: 'The date test fails around midnight UTC because it builds “today” from the local clock.',
        state: [
          [{ text: '▶ doing', color: 'ide', bold: true }, { text: ' · ', color: 'inactive' }, { text: 'test', color: 'text' }, { text: ' · ', color: 'inactive' }, { text: '⏱ 11m', color: 'inactive' }],
          [{ text: 'bug', color: 'suggestion' }, { text: ' · ', color: 'inactive' }, { text: 'general', color: 'ide' }, { text: ' · ', color: 'inactive' }, { text: 'try 1/3', color: 'inactive' }],
          [{ text: '◆ lead', color: 'success' }],
        ],
      }),
      task('T-45', 'Webhook retry backoff', 'doing', 'running', {
        attempts: 2,
        reportResult: 'partial',
        sessions: SESSIONS['T-45']!,
        actions: [{ id: 'pause', label: 'Pause', primary: true }, { id: 'drop', label: 'Drop', ask: 'Why (optional)' }],
        timelineCount: 6,
        timeline: [
          { mark: '●', tone: 'step', at: hm(m(1.1)), who: 'worker', label: 'try 2', said: 'worker started' },
          { mark: '✗', tone: 'bad', at: hm(m(9)), who: 'you', label: 'try 1', said: 'sent back: retry with backoff, not at once' },
          { mark: '↺', tone: 'warn', at: hm(m(12)), who: 'checker', label: 'try 1', said: 'found problems: retries at once, no backoff; 2 tests skipped' },
          { mark: '○', tone: 'other', at: hm(m(14)), who: 'worker', label: 'try 1', said: 'handed back for review' },
          { mark: '●', tone: 'step', at: hm(m(22)), who: 'worker', label: 'try 1', said: 'worker started' },
          { mark: '○', tone: 'other', at: hm(m(40)), said: 'created by the lead' },
        ],
        checker: {
          title: 'Checker (try 1) · symcc-T-45-checker',
          ok: false,
          file: '.symcc/reports/T-45-try-1-checker.md',
          text: 'Found problems.\n\n1. `deliver()` retries at once after a 5xx; the task asks for exponential backoff.\n2. `test/webhooks/retry.test.ts` skips the two timeout tests (`it.skip`).\n\nThe rest looks right: the payload is signed once and reused.',
        },
      }),
      ...next,
      task('T-38', 'Dark mode toggle', 'done', 'done', {
        reportResult: 'done',
        done: 'Added a dark mode toggle to the settings page. The choice is kept per user and follows the system theme until set.',
        size: [{ text: 'merged 7c1e2f9a' }, { text: ' · ' }, { text: '6 files' }, { text: ' · ' }, { text: '+212', tone: 'added' }, { text: ' ' }, { text: '−38', tone: 'removed' }],
        timelineCount: 3,
        timeline: [
          { mark: '✓', tone: 'good', at: hm(m(3)), who: 'you', label: 'try 1', said: 'approved and merged 7c1e2f9a' },
          { mark: '✓', tone: 'good', at: hm(m(6)), label: 'try 1', said: 'tests passed' },
          { mark: '●', tone: 'step', at: hm(m(18)), who: 'worker', label: 'try 1', said: 'worker started' },
        ],
      }),
      task('T-50', 'Try a faster CSV writer', 'backlog', 'backlog', { kind: 'investigation' }),
      task('T-52', 'Export invoices as PDF too', 'backlog', 'backlog'),
      task('T-53', 'Remember the last CSV filter per user', 'backlog', 'backlog'),
      task('T-31', 'Sketch CSV ideas', 'done', 'done', { blocks: ['T-42'] }),
    ],
    news,
    scouts,
    counts: { needs: needs.length, running: 3, next: next.length, doneToday: 6, backlog: 3 },
    idle: { kind: 'waiting', text: 'Nothing running · 2 waiting: T-46 waits for T-42, T-47 waits for T-46', next: [], more: 0 },
    upNext: { tasks: [], more: next.length },
    orgMem: orgMem(),
    leadRules: {
      title: 'Lead rules',
      parts: [
        { name: 'Decide on your own', rules: ['Retry a task once when its tests time out.', 'Merge a done task when every test set passes.'] },
        { name: 'Always ask', rules: ['Anything that touches src/billing/.'] },
        { name: 'How to work', rules: [] },
      ],
      none: '(none yet)',
      empty: '',
      changesLabel: 'Latest changes',
      changes: [
        { date: '2026-11-23', what: 'added to Always ask: "Anything that touches src/billing/."', reason: 'you said billing needs your eye' },
        { date: '2026-11-22', what: 'added to Decide on your own: "Retry a task once when its tests time out."', reason: '' },
      ],
      reasonSep: ' — ',
    },
    memory: {
      title: 'Memory',
      parts: [
        { key: 'lead-rules', title: 'Lead rules', about: 'How the lead works with you', count: 3 },
        { key: 'org-mem', title: 'Organizational memory', about: 'What every agent knows', count: 7 },
      ],
      summary: 'Memory: 3 rules · 7 notes',
    },
    ...(state === 'follows' && !drives ? { follows: { parts: [{ text: 'this window follows (driver started Nov 26 09:12, active 2 min ago); ' }, { text: '/symcc-drive', command: true }, { text: ' to drive from here' }], button: 'Drive here', command: 'symcc-drive' } } : {}),
    dir: '.symcc',
    nowMs: Date.now(),
    settings: withSandbox(settings(copilot ? AGENTS[1]! : AGENTS[0]!)),
  }
}

const withSandbox = (s: PanelSettings): PanelSettings =>
  sandbox === 'none' ? { ...s, safety: { ...s.safety, sandbox: 'none', sandboxWhy: 'bwrap is not installed on this machine.' } } : sandbox === 'on' ? { ...s, safety: { ...s.safety, sandbox: 'on', writable: ['~/.npm', '~/.cache/ms-playwright'] } } : s

let notes: Omit<PanelOrgNote, 'key' | 'head' | 'ask'>[] = [
  { n: 7, date: '2026-11-23', topic: 'tests', text: 'Run one test file with npm test -- test/invoices; the whole suite takes four minutes.' },
  { n: 6, date: '2026-11-22', topic: 'git', text: 'Rebase on main before asking for review; main moves several times a day.' },
  { n: 5, date: '2026-11-21', topic: 'tests', text: 'The date tests pin TZ=UTC in package.json; never build today from the local clock.' },
  { n: 4, date: '2026-11-20', topic: 'api', text: 'Every route returns errors as { error, code }; reuse src/http/errors.ts.' },
  { n: 3, date: '2026-11-19', topic: 'ci', text: 'CI skips the e2e job on branches named symcc/*; run npm run e2e locally when touching routes.' },
  { n: 2, date: '2026-11-18', topic: 'api', text: 'Money is integer cents everywhere; format it only in src/format/money.ts.' },
  { n: 1, date: '', topic: 'unsorted', text: 'Ask Dana before changing anything under src/billing/legacy.' },
]
function orgMem(): PanelOrgMem {
  const file = '.symcc/org-mem.md'
  const counts = new Map<string, number>()
  for (const x of notes) counts.set(x.topic, (counts.get(x.topic) ?? 0) + 1)
  const topics = [...counts].map(([topic, count]) => ({ topic, count })).sort((a, b) => (a.topic === 'unsorted' ? 1 : b.topic === 'unsorted' ? -1 : b.count - a.count || a.topic.localeCompare(b.topic)))
  return {
    file,
    max: 60,
    title: 'Organizational memory (org-mem)',
    subtitle: 'Notes shared with workers, checkers and scouts',
    about: `Notes for the agents: symcc puts ${file} (at most 60 lines) into every new worker's, checker's and scout's prompt. Agents may suggest notes right after they hand back a task (one short follow-up question); the lead decides what goes in. You may edit the file by hand too.`,
    empty: 'No notes yet.',
    topics,
    notes: notes.map(x => {
      const head = `#${x.n} · ${x.date || 'written by hand'}`
      return { ...x, key: x.n.toString(16).padStart(6, '0'), head, ask: `Delete note ${head} from ${file}?` }
    }),
  }
}

const ROOT = '/home/dana/src/billing-service'
const tree = (task: string, more: Partial<PanelWorktree>): PanelWorktree => ({ path: `${ROOT}/.symcc/worktrees/${task}`, where: `.symcc/worktrees/${task}`, kind: 'task', task, branch: `symcc/power-falcon/${task}`, head: 'a1b2c3d4e', base: 'main', ahead: 0, behind: 0, files: [], dirty: 0, untracked: 0, commits: [], lastCommitMs: m(12), ...more })
let worktrees: PanelWorktree[] = [
  tree('T-42', { ahead: 2, behind: 1, dirty: 3, untracked: 1, files: [{ file: 'src/invoices/csv.ts', added: 148, removed: 0 }, { file: 'src/invoices/routes.ts', added: 31, removed: 6 }, { file: 'test/invoices/csv.test.ts', added: 33, removed: 2 }], commits: [{ sha: '9f1c2ab', subject: 'Add the CSV writer for invoices', atMs: m(9) }, { sha: '4d7e0aa', subject: 'Route GET /invoices.csv', atMs: m(3) }] }),
  tree('T-43', { ahead: 1, files: [{ file: 'test/dates.test.ts', added: 6, removed: 4 }], commits: [{ sha: '17bd2e0', subject: 'Build “today” from UTC in the date test', atMs: m(1) }] }),
  tree('T-45', { ahead: 1, behind: 4, dirty: 2, files: [{ file: 'src/webhooks/retry.ts', added: 29, removed: 5 }, { file: 'test/webhooks/retry.test.ts', added: 8, removed: 0 }], commits: [{ sha: 'c0ffee1', subject: 'Back off webhook retries exponentially', atMs: m(14) }] }),
  tree('T-39', { ahead: 3, files: [{ file: 'src/auth/limit.ts', added: 61, removed: 0 }, { file: 'src/auth/login.ts', added: 9, removed: 12 }, { file: 'test/auth/limit.test.ts', added: 14, removed: 0 }], commits: [{ sha: 'b16b00b', subject: 'Limit login attempts to 5 a minute', atMs: m(11) }, { sha: '0ddba11', subject: 'Answer 429 with Retry-After', atMs: m(10) }, { sha: 'facade1', subject: 'Test the login limit', atMs: m(9) }] }),
  tree('T-40', { ahead: 1, behind: 7, files: [{ file: 'package.json', added: 1, removed: 1 }, { file: 'package-lock.json', added: 40, removed: 38 }], commits: [{ sha: 'deadbe7', subject: 'Upgrade undici to 7', atMs: m(17) }], lastCommitMs: m(17) }),
  tree('T-31', { dirty: 2, files: [{ file: 'notes/csv-ideas.md', added: 12, removed: 0 }], lastCommitMs: m(60 * 26) }),
  { path: ROOT, where: 'billing-service', kind: 'main', branch: 'main', head: '3e4f5a6b7', base: 'origin/main', ahead: 2, behind: 0, files: [{ file: 'README.md', added: 3, removed: 1 }], dirty: 1, untracked: 0, commits: [{ sha: '3e4f5a6', subject: 'Merge T-38: Dark mode toggle', atMs: m(4) }, { sha: '8a9b0c1', subject: 'Merge T-37: Cache tax rates', atMs: m(70) }], lastCommitMs: m(4) },
  { path: '/home/dana/orca/billing-service/pricing-page', where: '~/orca/billing-service/pricing-page', kind: 'other', branch: 'dana/pricing-page', head: '5566778', base: 'origin/dana/pricing-page', ahead: 0, behind: 0, files: [], dirty: 0, untracked: 0, commits: [], lastCommitMs: m(60 * 5) },
]

const AGENTS = [
  { id: 'cursor', name: 'Cursor' },
  { id: 'copilot', name: 'GitHub Copilot' },
]

/** The account's models, then the owner's own of the providers that are on, as serve lists them. */
const modelList = (): ModelInfo[] => [...(copilot ? copilotList : models), ...providerModelInfos(editor.models?.providers ?? [])]

const listed = (...ids: string[]): ProviderModel[] => ids.map(id => ({ id }))
/** What each demo endpoint lists for Fetch models: a big server's many models on the lab one (and on a new one), a few elsewhere. */
const LISTED: Record<string, ProviderModel[]> = {
  lab: [
    { id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct', contextTokens: 262144 },
    { id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct', contextTokens: 262144 },
    { id: 'Qwen/Qwen3-235B-A22B-Instruct-2507', contextTokens: 262144 },
    { id: 'Qwen/Qwen3-32B', contextTokens: 131072 },
    { id: 'openai/gpt-oss-120b', contextTokens: 131072 },
    { id: 'openai/gpt-oss-20b', contextTokens: 131072 },
    { id: 'deepseek-ai/DeepSeek-V3.1', contextTokens: 163840 },
    { id: 'deepseek-ai/DeepSeek-R1-Distill-Llama-70B', contextTokens: 131072 },
    { id: 'meta-llama/Llama-3.3-70B-Instruct', contextTokens: 131072 },
    { id: 'meta-llama/Llama-4-Scout-17B-16E-Instruct', contextTokens: 327680, vision: true },
    { id: 'mistralai/Devstral-Small-2507', contextTokens: 131072 },
    { id: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506', contextTokens: 131072, vision: true },
    { id: 'google/gemma-3-27b-it', contextTokens: 131072, vision: true },
    { id: 'zai-org/GLM-4.5-Air', contextTokens: 131072 },
    ...listed('ibm-granite/granite-4.0-h-small', 'microsoft/phi-4', 'nvidia/Llama-3.3-Nemotron-Super-49B-v1.5', 'moonshotai/Kimi-K2-Instruct', 'BAAI/bge-m3', 'intfloat/e5-mistral-7b-instruct'),
  ],
  azure: [{ id: 'gpt-5-mini', contextTokens: 400000, vision: true }, { id: 'gpt-5', contextTokens: 400000, vision: true }, { id: 'gpt-4.1', contextTokens: 1047576, vision: true }],
  openai: listed('gpt-5.1', 'gpt-5', 'gpt-5-mini', 'gpt-4.1'),
  ollama: listed('llama3.3:70b', 'qwen3:32b', 'gemma3:27b', 'deepseek-r1:32b'),
}

/** Provider `p` checked as serve does it: its address, its key (one that needs a key and has none stops there), then its models or one answer. */
function checked(p: Provider, what: 'models' | 'test', model?: string): { steps: ProviderCheckStep[]; models?: ProviderModel[]; text: string } {
  const host = /^\w+:\/\/([^/]+)/.exec(p.baseUrl)?.[1] ?? p.baseUrl
  const has = secrets.has(p.id)
  const steps: ProviderCheckStep[] = [{ step: 'Address', ok: true, text: `${host} answered`, ms: 38 }]
  if (!has && keyWords(p, false).warn) {
    steps.push({ step: 'Key', ok: false, text: `${p.name} asks for a key, and none is set: set its key, then check again.`, ms: 112 })
    return { steps, text: 'The check stopped at the key.' }
  }
  steps.push({ step: 'Key', ok: true, text: has ? 'the key was taken' : 'the server asked for none', ms: 9 })
  if (what === 'models') {
    const list = LISTED[p.id] ?? LISTED.lab!
    steps.push({ step: 'Models', ok: true, text: `the server lists ${list.length}`, ms: 164 })
    return { steps, models: list, text: `Found ${list.length} models.` }
  }
  steps.push({ step: 'Answer', ok: true, text: `${model} said “Ready.” through the agents' runtime`, ms: 1730 })
  return { steps, text: `${model} answered.` }
}
// T-2037: the view goes out the way serve sends it, slim, and each page asks for what it draws
const share = viewShare()
const send = (msg: ToWebview) => window.dispatchEvent(new MessageEvent('message', { data: msg.type === 'view' ? { ...msg, view: share.view(msg.view) } : msg }))
const later = (ms: number, fn: () => void) => setTimeout(fn, ms)
let busy = state === 'busy' || busyParam === '1' || busyParam === 'true'
let mode: PanelView['mode'] = 'review'
let drives = false
const net = new URLSearchParams(location.search).get('state') === 'net'

const PREVIEW_STATE_KEY = 'symcc.preview.webviewState'

window.acquireVsCodeApi = () => ({
  getState<T>(): T | undefined {
    try {
      const raw = sessionStorage.getItem(PREVIEW_STATE_KEY)
      return raw ? (JSON.parse(raw) as T) : undefined
    } catch {
      return undefined
    }
  },
  setState<T>(next: T): T {
    try {
      sessionStorage.setItem(PREVIEW_STATE_KEY, JSON.stringify(next))
    } catch {
      // ignore storage quota / private mode failures
    }
    return next
  },
  postMessage(msg: FromWebview) {
    if (msg.type === 'ready') {
      send({ type: 'engine', engine: { state: 'ready' } })
      send({ type: 'chat', items: chat, busy })
      send({ type: 'view', view: view() })
      send({ type: 'steps', all: busy ? { ...steps, lead: [...steps.lead!, ...leadTurn()] } : steps })
      send({ type: 'lead', settings: lead })
      send({ type: 'models', models: modelList() })
      send({ type: 'slash', items: slash })
      send({ type: 'agents', list: AGENTS, current: copilot ? 'copilot' : 'cursor' })
      editor.settings.agents = copilot ? 'copilot' : 'cursor'
      if (!oldExtension) send({ type: 'editor', ...editor })
      if (net) send({ type: 'network', problem: { text: 'the lead could not run: Network request failed', proxy: '', service: copilot ? 'GitHub Copilot' : 'Cursor' } })
      if (page) send({ type: 'go', page })
      return
    }
    if (msg.type === 'restart' || msg.type === 'log' || msg.type === 'session' || msg.type === 'open-file' || msg.type === 'open-board' || msg.type === 'open-settings') return
    if (msg.type === 'get-task' || msg.type === 'get-part') {
      const r = share.ask(msg, 'panel')
      if (r.answer) send(r.answer)
      if (r.view) window.dispatchEvent(new MessageEvent('message', { data: { type: 'view', view: r.view } }))
      return
    }
    if (msg.type === 'session-read') {
      const list = msg.agent === 'lead' && busy ? [...(steps.lead ?? []), ...leadTurn()] : (steps[msg.agent] ?? [])
      send({ type: 'session-data', id: msg.id, agent: msg.agent, steps: list, source: list.length ? 'memory' : 'empty' })
      return void send({ type: 'reply', id: msg.id, ok: true, text: '' })
    }
    // the extension keeps what is well formed in symcc.providers and tells the page again; serve lists its models again
    if (msg.type === 'providers-set') {
      if (!editor.models) return
      editor.models = { ...editor.models, ...providersFrom(msg.providers) }
      withKeys()
      return void later(250, () => (send({ type: 'editor', ...editor }), send({ type: 'models', models: modelList() })))
    }
    // the editor's masked input, where the owner types the key (here at once), or the key deleted
    if (msg.type === 'api-key') {
      if (!editor.models) return
      editor.models = { ...editor.models, ...(msg.provider === 'cursor' ? { cursorKey: !msg.forget } : {}) }
      if (msg.provider !== 'cursor') void (msg.forget ? secrets.delete(msg.provider) : secrets.add(msg.provider))
      withKeys()
      return void later(msg.forget ? 150 : 900, () => send({ type: 'editor', ...editor }))
    }
    // serve sends the steps first, then answers; at once for a screenshot (?press=), which can't wait for a timer
    if (msg.type === 'provider-check') {
      const r = checked(msg.provider, msg.what, msg.model)
      const answer = () => (send({ type: 'provider-checked', id: msg.id, provider: msg.provider.id, steps: r.steps, ...(r.models ? { models: r.models } : {}) }), send({ type: 'reply', id: msg.id, ok: true, text: r.text }))
      return press ? answer() : void later(msg.what === 'test' ? 1400 : 700, answer)
    }
    // the extension writes symcc.<key>; one serve runs with restarts it, so the board comes again with it
    if (msg.type === 'editor-setting') {
      editor.settings = { ...editor.settings, [msg.key]: msg.value }
      send({ type: 'editor', ...editor })
      if (msg.key === 'notify') return
      later(300, () => send({ type: 'engine', engine: { state: 'starting' } }))
      return void later(1600, () => (send({ type: 'engine', engine: { state: 'ready' } }), send({ type: 'view', view: view() })))
    }
    // the editor's picker of which symcc to use, and the update in its terminal: here the next copy, or the same one a
    // version on, and serve comes back from it
    if (msg.type === 'choose-symcc' || msg.type === 'update-symcc') {
      const s = editor.symcc ?? copies[0]!
      const bump = (v: string) => v.replace(/\d+$/, n => String(Number(n) + 1))
      editor.symcc = msg.type === 'choose-symcc' ? copies[(copies.indexOf(s) + 1) % copies.length]! : { ...s, version: bump(s.version), root: s.root.endsWith(s.version) ? `${s.root.slice(0, -s.version.length)}${bump(s.version)}` : s.root }
      later(msg.type === 'choose-symcc' ? 600 : 2000, () => send({ type: 'engine', engine: { state: 'starting' } }))
      return void later(msg.type === 'choose-symcc' ? 1800 : 3200, () => (send({ type: 'editor', ...editor }), send({ type: 'engine', engine: { state: 'ready' } }), send({ type: 'view', view: view() })))
    }
    // the folder dialog: a folder that fits what it asks for
    if (msg.type === 'pick-folder') {
      const path = /symcc/i.test(msg.title) ? '/home/dana/src/symcc' : /sandbox/i.test(msg.title) ? '/home/dana/.cache/pip' : '/home/dana/src/invoice-pdf'
      return void later(300, () => send({ type: 'reply', id: msg.id, ok: true, text: path }))
    }
    // serve restarts with the other agents: here, the page reloads with them
    if (msg.type === 'agents-set') return void location.assign(`?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(location.search)), agents: msg.agents })}`)
    if (msg.type === 'models-for') return send({ type: 'agent-models', agents: msg.agents, models: [...(msg.agents === 'copilot' ? copilotList : models), ...providerModelInfos(editor.models?.providers ?? [])] })
    // at once: a headless screenshot is taken as the page loads, before any timer fires
    if (msg.type === 'worktrees') return send({ type: 'worktrees', list: worktrees, atMs: Date.now() })
    if (msg.type === 'worktree') {
      const w = worktrees.find(x => x.path === msg.path)
      const text = msg.action === 'copy' ? "Copied the folder's path." : msg.action === 'remove' ? `Removed ${w?.where}. Its branch ${w?.branch} is kept.` : ''
      if (msg.action === 'remove') later(500, () => ((worktrees = worktrees.filter(x => x.path !== msg.path)), send({ type: 'worktrees', list: worktrees, atMs: Date.now() })))
      return void later(300, () => send({ type: 'reply', id: msg.id, ok: true, text }))
    }
    if (msg.type === 'lead-set') return void ((lead = msg.settings), send({ type: 'lead', settings: lead }))
    if (msg.type === 'lead-stop') {
      if (!busy) return
      busy = false
      chat = [...chat, { key: `s${Date.now()}`, who: 'note', text: 'You stopped the lead.', atMs: Date.now() }]
      return send({ type: 'chat', items: chat, busy })
    }
    const reply = (text: string) => later(450, () => send({ type: 'reply', id: msg.id, ok: true, text }))
    if (msg.type === 'summarize') {
      reply('')
      return later(900, () => ((chat = [...chat, { key: `z${Date.now()}`, who: 'note', text: 'The lead summarized the chat so far to free its memory.', atMs: Date.now() }]), send({ type: 'chat', items: chat, busy })))
    }
    if (msg.type === 'send') {
      const wasBusy = busy
      chat = [
        ...chat,
        {
          key: `o${Date.now()}`,
          who: 'owner',
          text: msg.text,
          atMs: Date.now(),
          ...(wasBusy ? { sent: msg.queue ? 'queued' : 'steered' } : {}),
          ...(msg.images?.length ? { images: msg.images.map(i => `data:${i.mimeType};base64,${i.data}`) } : {}),
        },
      ]
      if (msg.text.startsWith('/symcc')) {
        chat = [...chat, { key: `n${Date.now()}`, who: 'note', text: `${msg.text.split(' ')[0]}: the board has 4 tasks open.`, atMs: Date.now() }]
        send({ type: 'chat', items: chat, busy })
        return reply('')
      }
      if (wasBusy) {
        send({ type: 'chat', items: chat, busy })
        return reply(msg.queue ? 'queued' : 'steered')
      }
      busy = true
      send({ type: 'chat', items: chat, busy })
      reply('sent')
      const turn = leadTurn()
      turn.forEach((s, i) => later(300 + i * 500, () => send({ type: 'step', agent: 'lead', step: { ...s, atMs: Date.now() } })))
      later(3400, () => {
        if (!busy) return
        busy = false
        chat = [...chat, { key: `l${Date.now()}`, who: 'lead', text: 'Got it. I added it to the board as **T-51**; it starts once a worker is free.', atMs: Date.now(), steps: turn.filter(x => x.kind !== 'status').map(x => ({ ...x, status: x.status === 'running' ? 'completed' : x.status })), ...(lead.modelLabel ? { model: lead.modelLabel } : {}) }]
        send({ type: 'chat', items: chat, busy })
      })
      return
    }
    if (msg.type === 'copy-task') return reply(`${msg.task} copied`)
    if (msg.type === 'answer' || msg.type === 'act') {
      const id = msg.type === 'answer' ? msg.need : msg.task
      if (msg.type === 'act' && msg.action === 'show-changes') return reply('')
      if (msg.type === 'act' && msg.action === 'resume' && id === 'T-41') {
        pausedTask = false
        reply(`${id}: resumed`)
        later(450, () => send({ type: 'view', view: view() }))
        return
      }
      reply(msg.type === 'answer' ? `${id} got your answer; it went back to work.` : `${id}: ${msg.action === 'approve' ? 'approved; merging now' : msg.action}`)
      later(700, () => ((needs = needs.filter(n => n.id !== id)), send({ type: 'view', view: view() })))
      return
    }
    if (msg.type === 'mode') {
      mode = msg.mode
      reply(`The board is now in ${msg.mode === 'paused' ? 'paused' : msg.mode === 'review' ? 'approve merge' : 'auto merge'} mode.`)
      later(450, () => send({ type: 'view', view: view() }))
      return
    }
    if (msg.type === 'forget') {
      const gone = notes.find(x => x.n === msg.n)
      notes = notes.filter(x => x !== gone).map(x => (x.n > msg.n ? { ...x, n: x.n - 1 } : x))
      reply(gone ? `Deleted note ${msg.n} from .symcc/org-mem.md${gone.date ? ` (${gone.date})` : ''}.` : `No note ${msg.n}.`)
      later(300, () => send({ type: 'view', view: view() }))
      return
    }
    if (msg.type === 'proxy') {
      reply('symcc restarted with the new proxy.')
      later(450, () => send({ type: 'network', problem: null }))
      return
    }
    if (msg.type === 'command' && msg.name === 'symcc-enable') {
      ;(window as unknown as { __off: boolean }).__off = false
      reply('symcc is on again in this project.')
      return later(450, () => send({ type: 'view', view: view() }))
    }
    if (msg.type === 'command' && msg.name === 'symcc-drive') {
      drives = true
      reply('The other session hands the board over on its next heartbeat; this one drives after that.')
      return later(900, () => send({ type: 'view', view: view() }))
    }
    if (msg.type === 'setting') {
      board[msg.name] = msg.value
      if (msg.name === 'mode' && typeof msg.value === 'string') mode = msg.value as PanelView['mode']
      reply(`${msg.name} is now ${Array.isArray(msg.value) ? msg.value.join(' · ') || 'none' : msg.value}.`)
      return later(450, () => send({ type: 'view', view: view() }))
    }
    if (msg.type === 'def') {
      const list = msg.noun === 'role' ? roles : kinds
      const cur = list.find(x => x.name === msg.name)
      const noun = msg.noun === 'role' ? 'role' : 'task type'
      if (msg.action === 'remove') msg.noun === 'role' ? setRoles(roles.filter(x => x.name !== msg.name)) : setKinds(kinds.filter(x => x.name !== msg.name))
      else if (msg.action === 'add' && !cur) {
        const fields = { description: msg.fields?.description ?? '', off: false, source: 'project' as const, file: `.symcc/${msg.noun === 'role' ? 'roles' : 'kinds'}/${msg.name}.md`, path: `/home/dana/src/billing-service/.symcc/${msg.noun === 'role' ? 'roles' : 'kinds'}/${msg.name}.md` }
        if (msg.noun === 'role') setRoles([...roles, { name: msg.name, skills: [], web: false, prose: false, prompt: msg.fields?.prompt ?? '', ...fields }])
        else setKinds([...kinds, { name: msg.name, body: msg.fields?.body ?? '', ...fields }])
      } else if (cur) {
        const off = msg.action === 'off' ? true : msg.action === 'on' ? false : cur.off
        const own = msg.action === 'reset' ? { source: 'built-in' as const } : cur.source === 'built-in' ? { source: 'replaced' as const, file: `.symcc/${msg.noun === 'role' ? 'roles' : 'kinds'}/${msg.name}.md` } : {}
        const next = { ...cur, ...(msg.action === 'save' ? msg.fields : {}), off, ...own }
        msg.noun === 'role' ? setRoles(roles.map(x => (x.name === msg.name ? (next as typeof x) : x))) : setKinds(kinds.map(x => (x.name === msg.name ? (next as typeof x) : x)))
      }
      reply(msg.action === 'remove' ? `Removed the ${noun} ${msg.name}.` : msg.action === 'reset' ? `The ${noun} ${msg.name} is symcc's again.` : `Saved the ${noun} ${msg.name}; it counts from the next worker on.`)
      return later(450, () => send({ type: 'view', view: view() }))
    }
    if (msg.type === 'project') {
      if (msg.action === 'add') setProjects([...projects, { name: msg.name, path: msg.path ?? '', testSets: [], openTasks: 0 }])
      else if (msg.action === 'remove') setProjects(projects.filter(p => p.name !== msg.name))
      else setProjects(projects.map(p => (p.name !== msg.name ? p : msg.action === 'path' ? { ...p, path: msg.path ?? p.path } : { ...p, testSets: msg.testSets ?? [] })))
      reply(msg.action === 'add' ? `Added the project ${msg.name} (${msg.path}).` : msg.action === 'remove' ? `Removed the project ${msg.name}.` : `Saved the project ${msg.name}.`)
      return later(450, () => send({ type: 'view', view: view() }))
    }
    if (msg.type === 'scout-set') {
      let said: string
      try {
        said = setScout(msg.name, msg.field, msg.value)
      } catch (err) {
        return later(300, () => send({ type: 'reply', id: msg.id, ok: false, text: (err as Error).message }))
      }
      reply(said)
      return later(450, () => send({ type: 'view', view: view() }))
    }
    reply('done')
  },
})
