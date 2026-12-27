// T-1679: symcc's lead tools over MCP (src/hosts/node/mcp.ts) on a scratch git repo with the fake `claude -p`: initialize,
// tools/list, add and board, a worker run and merge while the server runs, a bad tool name, and stdout holding only JSON-RPC.
import { test, expect } from 'bun:test'
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { runCommand, PLUGIN_ROOT } from '../host'
import { TOOLS } from '../../../engine/app/tools'

const FAKE = `${PLUGIN_ROOT}/src/hosts/node/tests/fake-claude.sh`
const MAIN = `${PLUGIN_ROOT}/src/hosts/node/main.ts`
const MCP = `${PLUGIN_ROOT}/src/hosts/node/mcp.ts`

test('T-1679, T-1698: the MCP server lists and runs the lead tools; alone it starts nothing and says so; a serve session started after it runs the task', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', dir, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.resume()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let serve: any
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
      expect(names).toContain('rules')
      expect(names).toContain('guide')
      expect(names).toContain('command')
      expect((await callText('guide')).length).toBeGreaterThan(100)
      // T-2051: the board folder's .symcc/lead.md (the lead's rules) ends the `guide` tool's text; owner.md is never read
      expect(await callText('guide')).not.toContain('### Your rules (from')
      await writeFile(`${dir}/.symcc/owner.md`, '## Replies\n- MCP-OLD-PROFILE: long answers.\n')
      expect(await callText('guide')).not.toContain('MCP-OLD-PROFILE')
      await writeFile(`${dir}/.symcc/lead.md`, '## Decide on your own\n- MCP-RULE: give +30 min.\n')
      const withRules = await callText('guide')
      expect(withRules).toContain('### Your rules (from .symcc/lead.md;')
      expect(withRules).toContain('"How to work": habits for talking, planning and writing)\n\n## Decide on your own\n- MCP-RULE: give +30 min.')
      expect(withRules).not.toContain('MCP-OLD-PROFILE')
      // T-2052: the rules tool lists the same file
      expect(await callText('rules')).toContain('1. MCP-RULE: give +30 min.')
      await rm(`${dir}/.symcc/lead.md`, { recursive: true, force: true })
      await rm(`${dir}/.symcc/owner.md`, { recursive: true, force: true })

      await callText('settings', { test_sets: [{ name: 'always', commands: ['test -f hello.txt'] }] })
      const added = await callText('add', { title: 'Say hello', details: 'Write hello.txt', files: ['hello.txt'], why: 'test', origin_by: 'owner', request: 'test' })
      expect(added).toContain('T-1')
      expect(await callText('board')).toContain('Say hello')

      // T-1698: with no serve session the server drives nothing, claims no lead.json, and says so in news and board
      await new Promise<void>(r => setTimeout(() => r(), 2500))
      expect(await readFile(`${dir}/.symcc/lead.json`, 'utf8').then(() => true, () => false)).toBe(false)
      expect(await readFile(`${dir}/hello.txt`, 'utf8').then(() => true, () => false)).toBe(false)
      expect(JSON.parse(await callText('news', {})).note).toContain('no `symcc serve` is running here')
      expect(await callText('board')).toContain('no `symcc serve` is running here, so nothing starts; start it with `bun')
      expect((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.instructions).toContain('no `symcc serve` is running here')

      // a serve session started after the server claims the board and runs the task: the worker edits, tests pass, the task merges
      serve = spawn('bun', [MAIN, '--root', dir, '--claude', FAKE, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
      serve.stdout.resume()
      serve.stderr.resume()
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
      if (serve) {
        const gone = new Promise<void>(r => serve.on('close', () => r()))
        serve.kill('SIGTERM')
        await gone
      }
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

test('T-1719: --claude and --model are serve options: the MCP server refuses them with exit 2', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-opt-'))
  try {
    for (const opt of ['--model', '--claude']) {
      const r = await runCommand(['bun', MCP, '--root', dir, opt, 'x'], { cwd: dir, timeoutMs: 60_000 })
      expect(r.exitCode).toBe(2)
      expect(r.stdout).toBe('')
      expect(r.stderr).toContain(`unknown option ${opt}`)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)

test('T-1694: with a serve session driving, the MCP server starts no work, add runs in serve, news reads serve\'s log, and closing it leaves serve alone', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-serve-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  const wait = (ms: number) => new Promise<void>(r => setTimeout(() => r(), ms))
  const exists = (f: string) => readFile(f, 'utf8').then(() => true, () => false)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  const until = async (f: () => Promise<boolean>, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end && !(await f()); await wait(200)); }
  let workerPid = 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let serve: any
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    // a worker that is quick until the flag file exists, then slow and editing another file
    await writeFile(`${dir}-claude.sh`, `#!/bin/sh\nif [ -f "${dir}-slow" ]; then FAKE_SLEEP=60 FAKE_EDIT=other.txt; export FAKE_SLEEP FAKE_EDIT; fi\nexec sh ${FAKE} "$@"\n`)
    await runCommand(['chmod', '+x', `${dir}-claude.sh`])
    const claude = `${dir}-claude.sh`
    await runCommand(['bun', MAIN, '--root', dir, '--claude', claude, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    serve = spawn('bun', [MAIN, '--root', dir, '--claude', claude, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_PID: `${dir}/worker.pid` } })
    serve.stdout.resume()
    serve.stderr.on('data', (c: unknown) => process.stderr.write(`[serve] ${String(c)}`))
    const serveClosed = new Promise<void>(r => serve.on('close', () => r()))
    await until(() => exists(`${dir}/.symcc/lead.json`), 60_000)
    const lead = await readFile(`${dir}/.symcc/lead.json`, 'utf8')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FAKE_PID: `${dir}/mcp-worker.pid` } })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.on('data', (c: unknown) => process.stderr.write(`[mcp] ${String(c)}`))
    // T-1716: wait for exit, not close: a worker serve started can hold the closed server's pipes open until it ends
    const closed = new Promise<void>(r => child.on('exit', () => r()))
    let n = 0
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any }> => {
      const id = ++n
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`server exited before ${method}`)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const end = Date.now() + 60_000; Date.now() < end; await wait(50)) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    const callText = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text as string
    const addArgs = (title: string) => ({ title, details: `Write ${title}`, files: ['hello.txt', 'other.txt'], why: 'test', origin_by: 'owner', request: 'test' })
    try {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      expect(init.result.instructions).toContain('symcc serve')
      expect(init.result.instructions).toContain('news')
      await callText('settings', { test_sets: [{ name: 'always', commands: ['test -f hello.txt'] }] })
      await wait(1500)
      expect(await exists(`${dir}/mcp-worker.pid`)).toBe(false)

      // add through the server: serve runs it and merges it
      // T-1715: serve notices the board change on its 2 s timer, not at its next 30 s heartbeat. Measured against serve's
      // own heartbeats (lead.json's `heartbeat`, written before the beat pumps), not a wall clock, so a busy machine that
      // slows both timers doesn't fail it (T-1868): add right after a beat; the try must start before the beat after it
      const beat = async () => (JSON.parse(await readFile(`${dir}/.symcc/lead.json`, 'utf8')) as { heartbeat: number }).heartbeat
      const beatBefore = await beat()
      await until(async () => (await beat()) !== beatBefore, 120_000)
      const beatAt = await beat()
      expect(beatAt).not.toBe(beatBefore)
      expect(await callText('add', addArgs('First'))).toContain('T-1')
      const startedAt = async () => {
        const t = (JSON.parse(await readFile(`${dir}/.symcc/board.json`, 'utf8')) as { tasks: { id: string; runs?: { started: string }[] }[] }).tasks.find(x => x.id === 'T-1')
        return t?.runs?.[0] ? Date.parse(t.runs[0].started) : 0
      }
      // the first beat after beatAt that was seen while waiting (0: none came before the try started)
      let nextBeat = 0
      await until(async () => {
        const b = await beat()
        if (b !== beatAt && !nextBeat) nextBeat = b
        return (await startedAt()) > 0
      }, 120_000)
      const started = await startedAt()
      expect(started).toBeGreaterThan(0)
      if (nextBeat) expect(started).toBeLessThan(nextBeat)
      // the merge takes about 5 s alone and over a minute on a busy machine: no time bound, only that serve did it
      await until(async () => (await git('log', '--format=%s', 'main')).stdout.includes('First'), 240_000)
      expect((await git('log', '--format=%s', 'main')).stdout).toContain('First')
      expect(await exists(`${dir}/worker.pid`)).toBe(true)
      expect(await exists(`${dir}/mcp-worker.pid`)).toBe(false)

      // news: what serve wrote to the log
      let news: { updates: { id: number; text: string }[]; last: number } = { updates: [], last: 0 }
      await until(async () => (news = JSON.parse(await callText('news', {}))).updates.some((u: { text: string }) => u.text.includes('T-1')), 30_000)
      expect(news.updates.some(u => u.text.includes('T-1'))).toBe(true)
      const file = (await readFile(`${dir}/.symcc/lead-news.jsonl`, 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l) as { id: number })
      expect(file.some(u => u.id === news.last)).toBe(true)
      expect(JSON.parse(await callText('news', { since: news.last })).updates).toEqual([])
      await until(async () => raw.includes('notifications/resources/updated'), 15_000)
      expect(raw).toContain('symcc://news')

      // a slow second task runs in serve; closing the server leaves it, and lead.json, alone
      await writeFile(`${dir}-slow`, '1')
      await rm(`${dir}/worker.pid`, { recursive: true, force: true })
      expect(await callText('add', addArgs('Second'))).toContain('T-2')
      await until(() => exists(`${dir}/worker.pid`), 120_000)
      workerPid = Number((await readFile(`${dir}/worker.pid`, 'utf8')).trim())
      expect(workerPid).toBeGreaterThan(0)
      child.stdin.end()
      await closed
      expect(alive(workerPid)).toBe(true)
      expect(await readFile(`${dir}/.symcc/lead.json`, 'utf8').then(t => (JSON.parse(t) as { session: string }).session)).toBe((JSON.parse(lead) as { session: string }).session)
      expect(await callText('board').catch(() => 'closed')).toBe('closed')
    } finally {
      child.stdin.end()
      await closed
      serve.kill('SIGTERM')
      await serveClosed
    }
  } finally {
    if (workerPid && alive(workerPid)) { try { process.kill(workerPid, 'SIGKILL') } catch { /* gone */ } }
    await rm(`${dir}-claude.sh`, { recursive: true, force: true })
    await rm(`${dir}-slow`, { recursive: true, force: true })
    await rm(dir, { recursive: true, force: true })
  }
}, 600_000)

test('T-1698: serve then the MCP server, serve stops: after the beat (30 s) the MCP server still starts no worker and lead.json stays gone', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-stop-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  const wait = (ms: number) => new Promise<void>(r => setTimeout(() => r(), ms))
  const exists = (f: string) => readFile(f, 'utf8').then(() => true, () => false)
  const until = async (f: () => Promise<boolean>, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end && !(await f()); await wait(200)); }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let serve: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let child: any
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', dir, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    serve = spawn('bun', [MAIN, '--root', dir, '--claude', FAKE, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
    serve.stdout.resume()
    let serveErr = ''
    serve.stderr.setEncoding('utf8')
    serve.stderr.on('data', (c: string) => (serveErr += c))
    const serveClosed = new Promise<void>(r => serve.on('close', () => r()))
    // T-1788: wait for serve's "driving the board" line, not just lead.json: serve writes lead.json during its start but
    // listens for SIGTERM only after that line, so a SIGTERM sent in between (a busy machine) killed it with lead.json left
    await until(async () => serveErr.includes('symcc serve: driving the board'))
    expect(serveErr).toContain('symcc serve: driving the board')
    expect(await exists(`${dir}/.symcc/lead.json`)).toBe(true)
    child = spawn('bun', [MCP, '--root', dir], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FAKE_PID: `${dir}/mcp-worker.pid` } })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.resume()
    // T-1716: wait for exit, not close: a worker serve started can hold the closed server's pipes open until it ends
    const closed = new Promise<void>(r => child.on('exit', () => r()))
    let n = 0
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any }> => {
      const id = ++n
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`server exited before ${method}`)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const end = Date.now() + 60_000; Date.now() < end; await wait(50)) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    const callText = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text as string
    try {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      serve.kill('SIGTERM')
      await serveClosed
      expect(await exists(`${dir}/.symcc/lead.json`)).toBe(false)
      expect(await callText('add', { title: 'Late', details: 'Write hello.txt', files: ['hello.txt'], why: 'test', origin_by: 'owner', request: 'test' })).toContain('T-1')
      expect(await callText('command', { name: 'symcc-drive' })).toContain('never drives')
      await wait(35_000)
      expect(await exists(`${dir}/.symcc/lead.json`)).toBe(false)
      expect(await exists(`${dir}/mcp-worker.pid`)).toBe(false)
      expect(await exists(`${dir}/hello.txt`)).toBe(false)
      expect(await callText('board', { task: 'T-1' })).toContain('[to do]')
      expect(JSON.parse(await callText('news', {})).note).toContain('no `symcc serve` is running here')
      // the call after all that still works
      expect(Object.keys((await rpc('ping')).result ?? { x: 1 }).length).toBe(0)
    } finally {
      child.stdin.end()
      await closed
    }
  } finally {
    if (serve && serve.exitCode === null) serve.kill('SIGKILL')
    await rm(dir, { recursive: true, force: true })
  }
}, 240_000)

test('T-1720: with serve driving, approve and run through the MCP server return at once and serve does the work (merge; start past max_parallel)', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-req-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  const wait = (ms: number) => new Promise<void>(r => setTimeout(() => r(), ms))
  const exists = (f: string) => readFile(f, 'utf8').then(() => true, () => false)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  const until = async (f: () => Promise<boolean>, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end && !(await f()); await wait(200)); }
  const statusOf = async (id: string) => (JSON.parse(await readFile(`${dir}/.symcc/board.json`, 'utf8')) as { tasks: { id: string; status: string }[] }).tasks.find(t => t.id === id)?.status
  const pids: number[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let serve: any
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    await writeFile(`${dir}-claude.sh`, `#!/bin/sh\nif [ -f "${dir}-slow" ]; then FAKE_SLEEP=60 FAKE_EDIT=other.txt; export FAKE_SLEEP FAKE_EDIT; fi\nexec sh ${FAKE} "$@"\n`)
    await runCommand(['chmod', '+x', `${dir}-claude.sh`])
    const claude = `${dir}-claude.sh`
    await runCommand(['bun', MAIN, '--root', dir, '--claude', claude, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    serve = spawn('bun', [MAIN, '--root', dir, '--claude', claude, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_PID: `${dir}/worker.pid` } })
    serve.stdout.resume()
    serve.stderr.on('data', (c: unknown) => process.stderr.write(`[serve] ${String(c)}`))
    const serveClosed = new Promise<void>(r => serve.on('close', () => r()))
    await until(() => exists(`${dir}/.symcc/lead.json`), 60_000)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.on('data', (c: unknown) => process.stderr.write(`[mcp] ${String(c)}`))
    const closed = new Promise<void>(r => child.on('exit', () => r()))
    let n = 0
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any }> => {
      const id = ++n
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const end = Date.now() + 60_000; Date.now() < end; await wait(50)) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    const callText = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text as string
    const addArgs = (title: string) => ({ title, details: `Write ${title}`, files: ['hello.txt', 'other.txt'], why: 'test', origin_by: 'owner', request: 'test' })
    try {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      await callText('settings', { mode: 'review' })
      // (a) approve: the finished task waits in review; approve through the server answers at once and serve merges it
      expect(await callText('add', addArgs('First'))).toContain('T-1')
      await until(async () => (await statusOf('T-1')) === 'review')
      expect(await statusOf('T-1')).toBe('review')
      const t0 = Date.now()
      const sent = await callText('approve', { task: 'T-1' })
      expect(Date.now() - t0).toBeLessThan(5_000)
      expect(sent).toContain('T-1: approve sent to symcc serve; see news')
      await until(async () => (await git('log', '--format=%s', 'main')).stdout.includes('First'))
      expect((await git('log', '--format=%s', 'main')).stdout).toContain('First')
      expect((await statusOf('T-1')) === undefined).toBe(false)
      // the request is gone from the board
      expect(await readFile(`${dir}/.symcc/board.json`, 'utf8')).not.toContain('driver_requests')

      // (b) run now: max_parallel 1 and one task running; run on a second task makes serve start it
      await callText('settings', { max_parallel: 1 })
      await writeFile(`${dir}-slow`, '1')
      await rm(`${dir}/worker.pid`, { recursive: true, force: true })
      expect(await callText('add', addArgs('Second'))).toContain('T-2')
      await until(() => exists(`${dir}/worker.pid`))
      pids.push(Number((await readFile(`${dir}/worker.pid`, 'utf8')).trim()))
      expect(await callText('add', addArgs('Third'))).toContain('T-3')
      await wait(3_000)
      expect(await statusOf('T-3')).toBe('todo')
      await rm(`${dir}/worker.pid`, { recursive: true, force: true })
      const r0 = Date.now()
      const ran = await callText('run', { task: 'T-3' })
      expect(Date.now() - r0).toBeLessThan(5_000)
      expect(ran).toContain('T-3: run now sent to symcc serve; see news')
      await until(() => exists(`${dir}/worker.pid`), 30_000)
      expect(await exists(`${dir}/worker.pid`)).toBe(true)
      pids.push(Number((await readFile(`${dir}/worker.pid`, 'utf8')).trim()))
      expect(await statusOf('T-3')).toBe('doing')
    } finally {
      child.stdin.end()
      await closed
      serve.kill('SIGTERM')
      await serveClosed
    }
  } finally {
    for (const p of pids) if (p && alive(p)) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
    await rm(`${dir}-claude.sh`, { recursive: true, force: true })
    await rm(`${dir}-slow`, { recursive: true, force: true })
    await rm(dir, { recursive: true, force: true })
  }
}, 300_000)

test('T-1723: pause and mode paused through the MCP server end the worker in serve within seconds; resume starts a fresh try', async () => {
  const dir = await realpath(await mkdtemp('/tmp/symcc-node-mcp-stop-'))
  const git = (...args: string[]) => runCommand(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
  const wait = (ms: number) => new Promise<void>(r => setTimeout(() => r(), ms))
  const exists = (f: string) => readFile(f, 'utf8').then(() => true, () => false)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  const until = async (f: () => Promise<boolean> | boolean, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end && !(await f()); await wait(200)); }
  const task = async (id: string) => (JSON.parse(await readFile(`${dir}/.symcc/board.json`, 'utf8')) as { tasks: { id: string; status: string; attempts: number }[] }).tasks.find(t => t.id === id)
  const pids: number[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let serve: any
  try {
    await git('init', '-q', '-b', 'main')
    await writeFile(`${dir}/readme.txt`, 'x')
    await writeFile(`${dir}/.gitignore`, '.scratch/\n')
    await git('add', '.')
    await git('commit', '--no-verify', '-qm', 'init')
    await runCommand(['bun', MAIN, '--root', dir, '--claude', FAKE, 'cmd', 'symcc-init'], { cwd: dir, timeoutMs: 120_000 })
    serve = spawn('bun', [MAIN, '--root', dir, '--claude', FAKE, 'serve'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_PID: `${dir}/worker.pid`, FAKE_SLEEP: '120' } })
    serve.stdout.resume()
    serve.stderr.on('data', (c: unknown) => process.stderr.write(`[serve] ${String(c)}`))
    const serveClosed = new Promise<void>(r => serve.on('close', () => r()))
    await until(() => exists(`${dir}/.symcc/lead.json`), 60_000)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const child: any = spawn('bun', [MCP, '--root', dir], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
    let raw = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c: string) => (raw += c))
    child.stderr.on('data', (c: unknown) => process.stderr.write(`[mcp] ${String(c)}`))
    const closed = new Promise<void>(r => child.on('exit', () => r()))
    let n = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpc = async (method: string, params: unknown = {}): Promise<{ result?: any }> => {
      const id = ++n
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const end = Date.now() + 60_000; Date.now() < end; await wait(50)) {
        const hit = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(m => m.id === id)
        if (hit) return hit
      }
      throw new Error(`no answer to ${method}`)
    }
    const callText = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text as string
    const workerPid = async () => Number((await readFile(`${dir}/worker.pid`, 'utf8')).trim())
    try {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
      await callText('settings', { mode: 'auto' })
      expect(await callText('add', { title: 'Slow', details: 'Write hello.txt', files: ['hello.txt'], why: 'test', origin_by: 'owner', request: 'test' })).toContain('T-1')
      await until(() => exists(`${dir}/worker.pid`))
      const first = await workerPid()
      pids.push(first)
      expect(alive(first)).toBe(true)
      // pause through the server: serve's own worker ends within a few seconds
      const said = await callText('pause', { task: 'T-1' })
      expect(said).toContain('symcc serve stops its worker')
      await until(() => !alive(first), 15_000)
      expect(alive(first)).toBe(false)
      await until(async () => (await task('T-1'))?.status === 'paused', 15_000)
      expect((await task('T-1'))?.status).toBe('paused')
      // resume starts a fresh try
      await rm(`${dir}/worker.pid`, { recursive: true, force: true })
      await callText('resume', { task: 'T-1' })
      await until(() => exists(`${dir}/worker.pid`), 30_000)
      const second = await workerPid()
      pids.push(second)
      expect(second).not.toBe(first)
      expect(alive(second)).toBe(true)
      expect((await task('T-1'))?.attempts).toBe(2)
      // mode paused through the server ends every running worker
      await callText('settings', { mode: 'paused' })
      await until(() => !alive(second), 15_000)
      expect(alive(second)).toBe(false)
      await until(async () => (await task('T-1'))?.status === 'todo', 15_000)
      expect((await task('T-1'))?.status).toBe('todo')
    } finally {
      child.stdin.end()
      await closed
      serve.kill('SIGTERM')
      await serveClosed
    }
  } finally {
    for (const p of pids) if (p && alive(p)) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
    await rm(dir, { recursive: true, force: true })
  }
}, 300_000)
