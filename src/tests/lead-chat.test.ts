// T-2066: the Claude Code lead's chat read from its session log (src/hosts/web/lead-chat.ts): owner, lead and note
// items in the web chat's shape; thinking, tool results and sidechains left out; a half line waits; a missing log gives
// nothing; the history is capped.
import { expect } from 'claude-code/testing'
import { test } from './reset'
import { followLog, logChat, sessionLogPath, utf8Bytes, webSaid, PART_BYTES, type LogChatItem } from '../hosts/web/lead-chat'

let t = Date.parse('2026-12-27T09:00:00.000Z')
const ts = () => new Date((t += 1000)).toISOString()
let u = 0
const base = () => ({ parentUuid: null, isSidechain: false, uuid: `u${++u}`, timestamp: ts(), sessionId: 's1' })
const owner = (text: string) => JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed' })
const asst = (id: string, content: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...base(), type: 'assistant', message: { model: 'claude-opus-5-5', id, type: 'message', role: 'assistant', content, usage: { input_tokens: 4, output_tokens: 5 } }, ...extra })
const said = (id: string, text: string) => asst(id, [{ type: 'text', text }])
const tool = (id: string, name: string, input: unknown, call = `toolu_${++u}`) => asst(id, [{ type: 'tool_use', id: call, name, input }])
const result = (call: string, body: string) => JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: [{ tool_use_id: call, type: 'tool_result', content: body }] } })
const thinking = (id: string) => asst(id, [{ type: 'thinking', thinking: 'secret thoughts', signature: 'x' }])

const brief = (items: LogChatItem[]) => items.map(i => `${i.who}: ${i.text}${i.sent ? ` (${i.sent})` : ''}${i.steps ? ` [${i.steps.map(s => (s.kind === 'tool' ? `${s.tool}: ${s.text}` : 'text')).join(' | ')}]` : ''}`)

test('T-2066: owner, lead text and tool lines become chat items; thinking, tool results and sidechains are left out', () => {
  const log = [
    owner('can we bind the web to claude code?'),
    thinking('m1'),
    tool('m1', 'Bash', { command: 'git log --oneline -3', description: 'Show recent commits' }, 'toolu_a'),
    result('toolu_a', 'b29a03c4 secret tool output'),
    tool('m2', 'Read', { file_path: '/repo/src/a.ts' }, 'toolu_b'),
    result('toolu_b', 'file body'),
    asst('m3', [{ type: 'text', text: 'Here is the design.' }, { type: 'tool_use', id: 'toolu_c', name: 'mcp__symcc__add', input: { title: 'Bind 1/3', kind: 'feature' } }]),
    result('toolu_c', 'added T-2066'),
    said('m4', 'Added T-2066.'),
    // a subagent's lines (sidechain) are not the main chat
    JSON.stringify({ ...base(), isSidechain: true, type: 'assistant', message: { id: 'sub', role: 'assistant', content: [{ type: 'text', text: 'subagent words' }] } }),
    JSON.stringify({ ...base(), isSidechain: true, type: 'user', message: { role: 'user', content: 'subagent prompt' } }),
    // meta, attachments, other line types
    JSON.stringify({ ...base(), type: 'user', isMeta: true, message: { role: 'user', content: '<local-command-caveat>caveat</local-command-caveat>' } }),
    JSON.stringify({ ...base(), type: 'attachment', attachment: { type: 'hook_success', content: 'hook output' } }),
    JSON.stringify({ type: 'file-history-snapshot', messageId: 'x' }),
    'broken {',
    JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: 'The symcc plugin sent a message:\n[symcc] Board update:\n\n✓ T-1 merged\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns.' } }),
    said('m5', '✓ T-1 merged'),
    JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: '<command-name>/symcc-web</command-name>\n            <command-message>symcc-web</command-message>\n            <command-args>bind</command-args>' } }),
    JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: '<local-command-stdout>bound</local-command-stdout>' } }),
    JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
  ].join('\n')
  const { items } = logChat(log)
  expect(brief(items)).toEqual([
    'owner: can we bind the web to claude code?',
    'lead: Added T-2066. [Bash: Show recent commits | Read: /repo/src/a.ts | text | symcc add: Bind 1/3 | text]',
    'note: [symcc] Board update:',
    'lead: ✓ T-1 merged [text]',
    'owner: /symcc-web bind',
    'note: Interrupted',
  ])
  const text = JSON.stringify(items)
  for (const hidden of ['secret', 'file body', 'added T-2066', 'subagent', 'caveat', 'hook output', 'bound']) expect(text.includes(hidden)).toBe(false)
  // the lead item: its key, the time of its last line, tool steps with the call ids
  const lead = items[1]!
  expect(lead.key.startsWith('lead-')).toBe(true)
  expect(lead.atMs > items[0]!.atMs).toBe(true)
  expect(lead.steps!.filter(s => s.kind === 'tool').map(s => s.callId)).toEqual(['toolu_a', 'toolu_b', 'toolu_c'])
  expect(lead.steps!.every(s => s.kind !== 'tool' || s.status === 'completed')).toBe(true)
  // a turn that ends on a tool call keeps its last words as its text
  expect(logChat([owner('go'), said('a', 'Looking.'), tool('b', 'Grep', { pattern: 'foo' })].join('\n')).items[1]!.text).toBe('Looking.')
  // a tool whose target is nested (AskUserQuestion), or has none, or a very long one
  const ask = logChat([owner('q'), tool('a', 'AskUserQuestion', { questions: [{ question: 'Add the 3 tasks?', options: [{ label: 'Yes' }] }] }), tool('b', 'TodoWrite', {}), tool('c', 'Bash', { command: 'x'.repeat(5000) })].join('\n')).items[1]!
  expect(ask.steps!.map(s => s.text)).toEqual(['Add the 3 tasks?', '', 'x'.repeat(159) + '…'])
})

test('T-2066: a message typed while the lead works goes in as steered; the turn goes on in one item, after it', () => {
  const log = [
    owner('start'),
    tool('m1', 'Bash', { command: 'ls' }),
    JSON.stringify({ ...base(), type: 'attachment', attachment: { type: 'queued_command', prompt: 'also this', commandMode: 'prompt', origin: { kind: 'human' } } }),
    said('m2', 'Done, and also this.'),
  ].join('\n')
  expect(brief(logChat(log).items)).toEqual(['owner: start', 'owner: also this (steered)', 'lead: Done, and also this. [Bash: ls | text]'])
})

test('T-2066: lines read in parts make the same items as read at once; the history keeps the newest items', () => {
  const lines = [owner('one'), tool('m1', 'Bash', { description: 'list' }), said('m2', 'two'), owner('three'), said('m3', 'four')]
  const whole = logChat(lines.join('\n')).items
  let r = logChat('')
  for (const l of lines) r = logChat(l, r.items, r.open)
  expect(brief(r.items)).toEqual(brief(whole))
  expect(r.items.map(i => i.key)).toEqual(whole.map(i => i.key))
  const many: string[] = []
  for (let i = 0; i < 400; i++) many.push(owner(`message ${i}`))
  const capped = logChat(many.join('\n')).items
  expect(capped.length).toBe(300)
  expect(capped[0]!.text).toBe('message 100')
  expect(capped[299]!.text).toBe('message 399')
  expect(logChat(many.join('\n'), [], undefined, 5).items.map(i => i.text)).toEqual(['message 395', 'message 396', 'message 397', 'message 398', 'message 399'])
})

/** A log file on a fake host: stat gives its size in bytes; the runner does `tail -c +N | head -c M` on it. */
function logHost(start: string | null) {
  const at = { text: start as string | null, reads: 0, fail: false }
  // each byte as [its character, its place in the character, the character's length]
  let made: { text: string | null; list: [string, number, number][] } = { text: null, list: [] }
  const bytes = () => {
    if (made.text !== at.text) {
      const list: [string, number, number][] = []
      for (const ch of at.text ?? '') {
        const n = utf8Bytes(ch)
        for (let k = 0; k < n; k++) list.push([ch, k, n])
      }
      made = { text: at.text, list }
    }
    return made.list
  }
  const $ = {
    fs: { stat: async () => (at.text === null ? Promise.reject(new Error('ENOENT')) : { kind: 'file', size: utf8Bytes(at.text), mtimeMs: 0, isLink: false }) },
    run: async (a: string[]) => {
      at.reads++
      if (at.fail) return Promise.reject(new Error('spawn failed'))
      expect(a[5]).toBe('/h/.claude/projects/-my-repo/s1.jsonl')
      const from = Number(a[4]) - 1
      if (a[2] === 'tail -c "+$1" "$2" | head -c "$3" | head -n 1 | wc -lc') {
        // the first line's bytes in that part, counted on bytes (as wc does), and whether it ended
        const part = bytes().slice(from, from + Number(a[6]))
        const end = part.findIndex(b => b[0] === '\n')
        return { exitCode: 0, stdout: `       ${end >= 0 ? 1 : 0}     ${end >= 0 ? end + 1 : part.length}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      }
      expect(a.slice(0, 3)).toEqual(['sh', '-c', 'tail -c "+$1" "$2" | head -c "$3"'])
      if (at.text !== null && utf8Bytes(at.text) === at.text.length) return { exitCode: 0, stdout: at.text.slice(from, from + Number(a[6])), stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      // a character cut by the read decodes the way TextDecoder does: one U+FFFD per byte cut off its start, one for
      // an end cut short
      const part = bytes().slice(from, from + Number(a[6]))
      let out = ''
      let i = 0
      while (i < part.length && part[i]![1] > 0) {
        out += '�'
        i++
      }
      while (i < part.length) {
        const [ch, , n] = part[i]!
        out += i + n <= part.length ? ch : '�'
        i += n
      }
      return { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    },
  }
  return { $, at }
}

const PATH = '/h/.claude/projects/-my-repo/s1.jsonl'

test('T-2066: the follower gives the history once, then only new lines; a half line waits for its end', async () => {
  const w = logHost(owner('héllo ✓') + '\n' + said('m1', 'hi 👋') + '\n')
  const f = followLog(w.$ as never, PATH)
  expect(await f.poll()).toBe(true)
  expect(brief(f.items())).toEqual(['owner: héllo ✓', 'lead: hi 👋 [text]'])
  // nothing new: no change, nothing read
  const reads = w.at.reads
  expect(await f.poll()).toBe(false)
  expect(w.at.reads).toBe(reads)
  // a line half written: it waits
  const line = owner('second ✓ message')
  w.at.text += line.slice(0, 30)
  expect(await f.poll()).toBe(false)
  expect(f.items().length).toBe(2)
  w.at.text += line.slice(30)
  expect(await f.poll()).toBe(false)
  w.at.text += '\n' + tool('m2', 'Bash', { command: 'ls' }) + '\n'
  expect(await f.poll()).toBe(true)
  expect(brief(f.items())).toEqual(['owner: héllo ✓', 'lead: hi 👋 [text]', 'owner: second ✓ message', 'lead:  [Bash: ls]'])
  // the turn goes on: the same item grows
  const key = f.items()[3]!.key
  w.at.text += said('m3', 'Done.') + '\n'
  expect(await f.poll()).toBe(true)
  expect(f.items()[3]!.key).toBe(key)
  expect(brief(f.items())[3]).toBe('lead: Done. [Bash: ls | text]')
})

test('T-2066: a missing log gives nothing and no throw; a log that appears, fails to read or is replaced is followed', async () => {
  const w = logHost(null)
  const f = followLog(w.$ as never, PATH)
  expect(await f.poll()).toBe(false)
  expect(f.items()).toEqual([])
  expect(w.at.reads).toBe(0)
  expect(await followLog(w.$ as never, '').poll()).toBe(false)
  w.at.text = owner('first') + '\n'
  w.at.fail = true
  expect(await f.poll()).toBe(false)
  w.at.fail = false
  expect(await f.poll()).toBe(true)
  expect(brief(f.items())).toEqual(['owner: first'])
  // replaced by a shorter log: read again from its start
  w.at.text = owner('new') + '\n'
  expect(await f.poll()).toBe(true)
  expect(brief(f.items())).toEqual(['owner: new'])
  // gone again: nothing changes, no throw
  w.at.text = null
  expect(await f.poll()).toBe(false)
  expect(brief(f.items())).toEqual(['owner: new'])
})

test('T-2066: a big log: the start reads only its end, cuts its first line and keeps the newest items; a huge line is skipped', async () => {
  const filler = owner('x'.repeat(2000))
  const lines: string[] = []
  while (lines.length * filler.length < PART_BYTES + 50_000) lines.push(filler)
  lines.push(owner('last one'))
  const w = logHost(lines.join('\n') + '\n')
  const f = followLog(w.$ as never, PATH, 10)
  expect(await f.poll()).toBe(true)
  // the cut first line's end, then the rest
  expect(w.at.reads).toBe(2)
  expect(f.items().length).toBe(10)
  expect(f.items()[9]!.text).toBe('last one')
  // one line bigger than a whole read part is skipped; the lines after it come through
  w.at.text += owner('y'.repeat(PART_BYTES + 10)) + '\n' + owner('after the big one') + '\n'
  expect(await f.poll()).toBe(true)
  expect(f.items()[9]!.text).toBe('after the big one')
  expect(f.items().some(i => i.text.startsWith('yyy'))).toBe(false)
})

test('T-2066: a line bigger than a read part whose part ends inside a character: the lines after it all come through', async () => {
  for (const lead of ['', 'a', 'aa', 'aaa']) {
    const w = logHost(owner('first') + '\n')
    const f = followLog(w.$ as never, PATH, 5)
    expect(await f.poll()).toBe(true)
    w.at.text += lead + '😀'.repeat(PART_BYTES / 4 + 100) + '\n' + owner('after1') + '\n' + owner('after2') + '\n'
    expect(await f.poll()).toBe(true)
    w.at.text += owner('later') + '\n'
    expect(await f.poll()).toBe(true)
    expect(f.items().map(i => i.text)).toEqual(['first', 'after1', 'after2', 'later'])
  }
})

test('T-2066: lines Claude Code wrote itself are left out; plugin and SDK prompts and API errors are short notes', () => {
  // shaped like real session log lines
  const user = (content: unknown, extra: Record<string, unknown>) => JSON.stringify({ ...base(), type: 'user', userType: 'external', message: { role: 'user', content }, ...extra })
  const log = [
    user('typed by the owner', { origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human' }),
    // the summary after a compaction
    user('This session is being continued from a previous conversation that ran out of context. ' + 'summary '.repeat(2000), { isCompactSummary: true, isVisibleInTranscriptOnly: true, turnOrigin: 'system' }),
    user('only for the transcript', { isVisibleInTranscriptOnly: true }),
    user('<task-notification>\n<task-id>b1</task-id>\n<summary>transcript only notice</summary>\n</task-notification>', { origin: { kind: 'task-notification' }, promptSource: 'system', queueSkipAttachments: true, queueTranscriptOnly: true }),
    user([{ type: 'text', text: '[Image: source: /tmp/clip.png]' }], { isMeta: true, turnCompanion: true }),
    user('<system-reminder> <tools-used-before-summary>Edit</tools-used-before-summary> </system-reminder>', { isMeta: true, turnCompanion: true, queueSkipAttachments: true }),
    user('[Your previous response had no visible output. Please continue and produce a user-visible response.]', { isMeta: true, ownNote: true, turnCompanion: true }),
    user('continue review: wait for suites', { isMeta: true, promptSource: 'system', turnOrigin: 'scheduled' }),
    user('Another Claude session sent a message: <agent-message from="a1">report</agent-message>', { isMeta: true, origin: { kind: 'peer', from: 'a1' }, promptSource: 'system', turnOrigin: 'peer' }),
    user('some system words', { turnOrigin: 'system' }),
    // shown: a plugin's prompt (framed, or sent as the user), an SDK's prompt, a task notice
    user('The symcc plugin sent a message: [symcc] Board update:\n\n✓ T-1 merged', { origin: { kind: 'plugin', name: 'symcc' }, promptRewritten: true, promptSource: 'system', turnOrigin: 'system' }),
    user('INJ-BUSY: reply with only the word BUSYOK\nmore', { origin: { kind: 'plugin', name: 'probe', asUser: true }, promptSource: 'system', turnOrigin: 'system' }),
    user('# Review a pull request\n\nlong body', { promptSource: 'sdk', turnOrigin: 'sdk' }),
    user('<task-notification>\n<task-id>b2</task-id>\n<summary>Monitor event: "wait"</summary>\n</task-notification>', { origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system', queueSkipAttachments: true, turnOrigin: 'task_notification' }),
    asst('e1', [{ type: 'text', text: 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)' }], { isApiErrorMessage: true, failedResponseHadNoToolCall: true }),
    said('m1', 'Back.'),
  ].join('\n')
  expect(brief(logChat(log).items)).toEqual([
    'owner: typed by the owner',
    'note: [symcc] Board update:',
    'note: INJ-BUSY: reply with only the word BUSYOK',
    'note: # Review a pull request',
    'note: Monitor event: "wait"',
    'note: API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)',
    'lead: Back. [text]',
  ])
})

test('T-2066: a big log whose start falls inside a character still reads the next new line', async () => {
  const filler = owner('😀'.repeat(500))
  const body: string[] = []
  while (body.length * utf8Bytes(filler) < PART_BYTES + 10_000) body.push(filler)
  body.push(owner('end'))
  const text = body.join('\n') + '\n'
  // the padding (a broken last line, skipped) that puts the read start on the first byte of an emoji
  const size = utf8Bytes(text)
  let pad = 0
  for (let at = 0, i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i)!)
    if (ch === '😀' && at >= size + 1 - PART_BYTES) {
      pad = at - (size + 1 - PART_BYTES)
      break
    }
    at += utf8Bytes(ch)
    i += ch.length
  }
  for (const shift of [0, 1, 2, 3]) {
    // the read start moves one byte per shift, through the emoji
    const w = logHost(text + 'a'.repeat(pad + shift) + '\n')
    const f = followLog(w.$ as never, PATH, 5)
    expect(await f.poll()).toBe(true)
    expect(f.items()[4]!.text).toBe('end')
    w.at.text += owner('NEW ONE') + '\n'
    expect(await f.poll()).toBe(true)
    expect(f.items().map(i => i.text).slice(3)).toEqual(['end', 'NEW ONE'])
  }
})

test('T-2066: ! bash lines show as the command, their output is left out; a background task notice is a note', () => {
  const user = (content: string) => JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content } })
  const log = [
    user('<bash-input>git status</bash-input>'),
    user('<bash-stdout>On branch x</bash-stdout><bash-stderr></bash-stderr>'),
    user('<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "T-1" completed</summary>\n<result>long body</result>\n</task-notification>'),
    user('<task-notification>\n<task-id>a2</task-id>\n</task-notification>'),
  ].join('\n')
  expect(brief(logChat(log).items)).toEqual(['owner: ! git status', 'note: Agent "T-1" completed', 'note: A background task finished'])
})

test('T-2066: the session log path is under CLAUDE_CONFIG_DIR or ~/.claude; none without a home or id', async () => {
  const env = (vars: Record<string, string>) => ({ env: async (n: string) => vars[n] })
  expect(await sessionLogPath(env({ HOME: '/h' }) as never, '/my/repo', 's1')).toBe(PATH)
  expect(await sessionLogPath(env({ HOME: '/h', CLAUDE_CONFIG_DIR: '/c' }) as never, '/my.repo', 's1')).toBe('/c/projects/-my-repo/s1.jsonl')
  expect(await sessionLogPath(env({}) as never, '/my/repo', 's1')).toBe('')
  expect(await sessionLogPath(env({ HOME: '/h' }) as never, '/my/repo', '')).toBe('')
})

test("T-2067: a message the owner sent from the bound web board (a plugin's prompt, as the user or framed, or queued in a turn) is the owner's, its words whole", () => {
  const plugin = (text: string) => JSON.stringify({ ...base(), type: 'user', message: { role: 'user', content: text }, origin: { kind: 'plugin', name: 'symcc', asUser: true }, turnOrigin: 'plugin' })
  const queued = (prompt: string) => JSON.stringify({ ...base(), type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'plugin', name: 'symcc' } } })
  const long = `${webSaid('Add a CSV export')}\nwith a second line`
  const text = [plugin(long), said('a1', 'Added T-9.'), plugin('The symcc plugin sent a message: From the web board: and tests'), queued(webSaid('one more')), queued('Board update: T-9 done'), plugin('Board update: T-9 merged')].join('\n')
  expect(brief(logChat(text).items)).toEqual([
    'owner: Add a CSV export\nwith a second line',
    'lead: Added T-9. [text]',
    'owner: and tests',
    'owner: one more (steered)',
    'note: Board update: T-9 merged',
  ])
})
