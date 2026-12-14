// T-1679: symcc's lead tools over MCP (hosts/node/mcp.ts) on a scratch git repo with the fake `claude -p`: initialize,
// tools/list, add and board, a worker run and merge while the server runs, a bad tool name, and stdout holding only JSON-RPC.
import { test, expect } from 'bun:test'
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { runCommand, PLUGIN_ROOT } from '../host'
import { TOOLS } from '../../../hooks/app/tools'

const FAKE = `${PLUGIN_ROOT}/hosts/node/tests/fake-claude.sh`
const MAIN = `${PLUGIN_ROOT}/hosts/node/main.ts`
const MCP = `${PLUGIN_ROOT}/hosts/node/mcp.ts`

test('T-1679: the MCP server lists and runs the lead tools, and its engine runs a task to done', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', dir, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir, '--claude', FAKE], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.resume()
    let n = 0
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any; error?: any }> => {
      const id = ++n
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const until = Date.now() + 60_000; Date.now() < until; await new Promise<void>(r => setTimeout(() => r(), 50))) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    const callText = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text as string
    try {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      expect(typeof init.result.serverInfo.name).toBe('string')
      expect(init.result.instructions).toContain('guide')

      const names = (await rpc('tools/list')).result.tools.map((t: { name: string }) => t.name)
      for (const t of TOOLS()) expect(names).toContain(t.name)
      expect(names).toContain('guide')
      expect(names).toContain('command')
      expect((await callText('guide')).length).toBeGreaterThan(100)

      await callText('settings', { test_sets: [{ name: 'always', commands: ['test -f hello.txt'] }] })
      const added = await callText('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'test', origin_by: 'owner', request: 'test' })
      expect(added).toContain('T-1')
      expect(await callText('board')).toContain('Say hello')

      // the engine runs while the server runs: the worker edits, tests pass, the task merges
      let board = ''
      for (const until = Date.now() + 90_000; Date.now() < until; await new Promise<void>(r => setTimeout(() => r(), 500))) {
        board = await callText('board', { task: 'T-1' })
        if (/done/i.test(board) && (await git('log', '--format=%s', 'main')).stdout.includes('Say hello')) break
      }
      expect(await readFile(`${dir}/hello.txt`, 'utf8')).toContain('fake worker')

      // T-1680: the finished task reached the lead as news: a notification was pushed and the news tool serves it
      let news: { updates: { id: number; text: string }[]; last: number } = { updates: [], last: 0 }
      for (const until = Date.now() + 30_000; Date.now() < until && !news.updates.some(u => u.text.includes('T-1')); await new Promise<void>(r => setTimeout(() => r(), 300))) {
        news = JSON.parse(await callText('news', {}))
      }
      expect(news.updates.length).toBeGreaterThan(0)
      expect(news.updates.some(u => u.text.includes('T-1'))).toBe(true)
      expect(raw).toContain('notifications/resources/updated')
      expect(raw).toContain('symcc://news')
      expect(JSON.parse(await callText('news', { since: news.last })).updates).toEqual([])
      expect((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.instructions).toContain('news')

      const bad = await rpc('tools/call', { name: 'no_such_tool', arguments: {} })
      expect(bad.error.message).toContain('no_such_tool')

      // a line that is JSON but not an object gets an error, and the server keeps answering
      child.stdin.write('null\n')
      expect(Object.keys((await rpc('ping')).result ?? { x: 1 }).length).toBe(0)
      expect(raw).toContain('-32600')
    } finally {
      child.stdin.end()
      await new Promise<void>(r => child.on('close', () => r()))
    }
    const lines = raw.split('\n').filter(Boolean)
    expect(lines.length).toBeGreaterThan(5)
    for (const l of lines) expect(JSON.parse(l).jsonrpc).toBe('2.0')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 240_000)

test('T-1690: the MCP server refuses an unknown option and a --root that is not a folder, and opens no session', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-bad-'))
  try {
    for (const args of [['--rot', dir], ['--root', `${dir}/no/such`]]) {
      const r = await runCommand(['bun', MCP, ...args], { cwd: dir, timeoutMs: 60_000 })
      expect(r.exitCode).toBe(2)
      expect(r.stdout).toBe('')
      expect(r.stderr.trim().split('\n').length).toBe(1)
      expect(r.stderr).toContain(args[0] === '--rot' ? 'unknown option --rot' : 'is not a folder')
    }
    expect(await readFile(`${dir}/.symcc`, 'utf8').then(() => true, () => false)).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)

test('T-1693: closing the MCP server\'s stdin lets go of lead.json at once, while the worker is still running', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-lead-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  const wait = (ms: number) => new Promise<void>(r => setTimeout(() => r(), ms))
  const exists = (f: string) => readFile(f, 'utf8').then(() => true, () => false)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  let workerPid = 0
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', dir, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir, '--claude', FAKE], {
      cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FAKE_SLEEP: '60', FAKE_PID: `${dir}/worker.pid` },
    })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.resume()
    const closed = new Promise<void>(r => child.on('close', () => r()))
    let n = 0
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any }> => {
      const id = ++n
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const until = Date.now() + 60_000; Date.now() < until; await wait(50)) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    try {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      await rpc('tools/call', { name: 'add', arguments: { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'test', origin_by: 'owner', request: 'test' } })
      for (const until = Date.now() + 60_000; Date.now() < until && !(await exists(`${dir}/worker.pid`)); await wait(200));
      workerPid = Number((await readFile(`${dir}/worker.pid`, 'utf8')).trim())
      expect(workerPid).toBeGreaterThan(0)
      expect(await exists(`${dir}/.symcc/lead.json`)).toBe(true)
      child.stdin.end()
      // lead.json goes first: watch both, and the claim must be gone no later than the worker (closing then stops it)
      let goneAt = 0
      let deadAt = 0
      for (const until = Date.now() + 15_000; Date.now() < until && !(goneAt && deadAt); await wait(5)) {
        if (!goneAt && !(await exists(`${dir}/.symcc/lead.json`))) goneAt = Date.now()
        if (!deadAt && !alive(workerPid)) deadAt = Date.now()
      }
      expect(goneAt).toBeGreaterThan(0)
      if (deadAt) expect(goneAt).toBeLessThan(deadAt + 1)
    } finally {
      child.stdin.end()
      await closed
    }
  } finally {
    if (workerPid && alive(workerPid)) { try { process.kill(workerPid, 'SIGKILL') } catch { /* gone */ } }
    await rm(dir, { recursive: true, force: true })
  }
}, 240_000)
