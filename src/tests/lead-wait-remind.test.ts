// T-1659: a wait the lead decides (mode auto, ask.for_lead) is brought up again: the health check reminds the lead after an
// hour (once), a new session start tells the lead, and switching to review makes it the owner's question.
import { expect } from 'claude-code/testing'
import { emptyBoard, boardHealth, newFindings, modeOf, find } from '../engine/board'
import { S, leadQueue } from '../engine/app/state'
import { sessionStart } from '../engine/app/symcc'
import { saveBoard, load } from '../engine/app/store'
import { setBoardMode } from '../engine/app/board-mode'
import { takeBoardUpdate } from '../engine/app/tell'
import { addTask, patchTask } from '../engine/core/task'
import { makeAsk } from '../engine/core/questions'
import { liveNeeds } from '../engine/core/live'
import { test } from './reset'
import { fakeHost, memoryFs, done } from './fake-host'
import { pause } from './fakes'
import { tellLeadWaits } from '../engine/app/health'

const ROOT = '/repo'
const now = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()
const old = iso(now - 5 * 3_600_000)

const CASES = [
  { name: 'file request', ask: () => makeAsk('symcc', 'T-1 needs README.md. Allow them?', old, { files: ['README.md'], for_lead: true }), health: /waits for the lead's decision on files \(README.md\), and nothing happened for 5\+ hours/, choice: 'Allow' },
  { name: 'checker stop', ask: () => makeAsk('symcc', 'T-1 was sent back twice by the checker. Merge as is / Keep fixing / Drop', old, { options: ['Merge as is', 'Keep fixing', 'Drop'], for_lead: true }), health: /waits for the lead's decision \(the checker sent it back twice\), and nothing happened for 5\+ hours/, choice: 'Keep fixing' },
]

function board(ask: ReturnType<typeof makeAsk>) {
  let b = addTask({ ...emptyBoard(), mode: 'auto' }, { origin: { why: 'a test' }, title: 'Files', files: ['src/'], after: [] }, old)[0]
  b = patchTask(b, 'T-1', { status: 'waiting', ask, note: 'waiting for the lead', updated_at: old }, old)
  return b
}

for (const c of CASES) {
  test(`T-1659: a lead-decided ${c.name} is reminded, told at session start, and handed to the owner in review`, async () => {
    // health check: after an hour, once, until the task changes
    const b = board(c.ask())
    const found = boardHealth(b, now)
    expect(found.length).toBe(1)
    expect(found[0]!.reason).toBe('lead')
    expect(c.health.test(found[0]!.text)).toBe(true)
    expect(found[0]!.consider).toContain('ask the owner')
    const first = newFindings(found, new Set())
    expect(first.fresh.length).toBe(1)
    expect(newFindings(boardHealth(b, now + 60_000), first.told).fresh.length).toBe(0)
    expect(boardHealth(b, now - 5 * 3_600_000 + 30 * 60_000).length).toBe(0)

    // a new session start tells the lead
    S.root = ROOT
    const files = new Map<string, string>()
    const w = fakeHost({ fs: memoryFs(files), env: async () => undefined, session: { id: async () => 'a', repo: async () => ({ root: ROOT }), root: async () => ROOT },
      run: async argv => {
        const [cmd, ...rest] = argv
        const args = rest.filter(a => !a.startsWith('-'))
        if (cmd === 'mv' || cmd === 'ln') {
          const [from, to] = args as [string, string]
          if (!files.has(from)) return done({ exitCode: 1, stderr: 'No such file' })
          files.set(to, files.get(from)!)
          if (cmd === 'mv') files.delete(from)
        }
        return done()
      },
    })
    await saveBoard(w.host, b)
    await sessionStart(w.host)
    expect((await load(w.host)).tasks.length).toBe(1)
    await pause(50)
    S.driving = true
    S.enabledNow = true
    await tellLeadWaits(w.host)
    await pause(2000)
    const told = [...w.toLead, ...leadQueue, takeBoardUpdate() ?? ''].join('\n')
    const bb = await load(w.host)
    expect(`${S.driving} ${modeOf(bb)} ${bb.tasks.map(t => t.status + JSON.stringify(t.ask))} ${told}`).toContain('T-1 waits for the lead')

    // review: the owner's question, "needs you", with the choices
    const msg = await setBoardMode(w.host, 'review', 'a test')
    expect(msg).toContain('T-1')
    const t = find(await load(w.host), 'T-1')!
    expect(modeOf(await load(w.host))).toBe('review')
    expect(t.ask?.for_lead).toBeUndefined()
    expect(t.note).toBe('waiting for you')
    expect(liveNeeds({ tasks: [t] as never[], max_parallel: 3 }, now, 100).length).toBe(1)
    expect(c.name === 'checker stop' ? t.ask!.options : t.ask!.files).toBeDefined()
  })
}
