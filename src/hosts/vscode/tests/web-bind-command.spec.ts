// T-1988: /symcc-web bind typed in the editor's chat (../main.ts): with SYMCC_EDITOR_WEB_BIND=1 (an extension that does
// the web-bind action) serve asks the editor with {do:'web-bind'} and says what comes next; without it (an extension
// from before) it says to update the extension and asks nothing. serve runs on a scratch repository with a home folder
// of its own and a proxy where nothing answers, so it reaches no service.
// Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../../node/host'
import { until } from './fake-sdk'

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

type Line = { event?: string; id?: number; ok?: boolean; text?: string; action?: { do?: string } }

async function closedPort(): Promise<number> {
  const s = createServer()
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  await new Promise<void>(r => s.close(() => r()))
  return port
}

/** serve as an extension runs it, `binds`: with the extension's SYMCC_EDITOR_WEB_BIND */
async function serve(binds: boolean) {
  const base = await mkdtemp('/tmp/symcc-web-bind-command-')
  const repo = `${base}/repo`
  await runCommand(['git', 'init', '-q', '-b', 'main', repo], { cwd: base })
  const proxy = `http://127.0.0.1:${await closedPort()}`
  const env: Record<string, string | undefined> = { ...process.env, HOME: base, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
  delete env.SYMCC_EDITOR_WEB_BIND
  if (binds) env.SYMCC_EDITOR_WEB_BIND = '1'
  for (const k of Object.keys(env)) if (/^(cursor_api_key|grok_build_api_key|gh_token|github_token|copilot_github_token)$/i.test(k)) delete env[k]
  const child = spawn(process.execPath, [`${PLUGIN_ROOT}/src/hosts/vscode/main.ts`, '--root', repo], { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines: Line[] = []
  createInterface({ input: child.stdout! }).on('line', l => {
    try {
      lines.push(JSON.parse(l) as Line)
    } catch {
      // not a JSON line
    }
  })
  child.stderr!.on('data', () => undefined)
  const exited = new Promise<number | null>(r => child.on('exit', code => r(code)))
  const write = (o: unknown) => void child.stdin!.write(`${JSON.stringify(o)}\n`)
  // a board in the folder first, as /symcc-web runs only there
  write({ id: 100, op: 'command', name: 'symcc-init' })
  await until(() => lines.some(l => l.id === 100), 60_000, 'symcc-init')
  return {
    write,
    async answer(id: number) {
      await until(() => lines.some(l => l.id === id), 30_000, `the answer ${id}`)
      return lines.find(l => l.id === id)!
    },
    binds: () => lines.filter(l => l.event === 'editor' && l.action?.do === 'web-bind').length,
    async end() {
      child.stdin!.end()
      const code = await Promise.race([exited, new Promise<null>(r => setTimeout(() => (child.kill('SIGKILL'), r(null)), 30_000))])
      await rm(base, { recursive: true, force: true })
      return code
    },
  }
}

test('T-1988: with an extension that binds, /symcc-web bind asks it with a web-bind action, each time; the next command still works', async () => {
  const s = await serve(true)
  try {
    s.write({ id: 1, op: 'command', name: 'symcc-web', args: 'bind' })
    const a = await s.answer(1)
    expect(a.ok).toBe(true)
    expect(a.text).toContain('VS Code asks who can open the web board')
    await until(() => s.binds() === 1, 10_000, 'the web-bind action')
    s.write({ id: 2, op: 'command', name: 'symcc-web', args: 'bind' })
    await s.answer(2)
    await until(() => s.binds() === 2, 10_000, 'a second web-bind action')
    s.write({ id: 3, op: 'command', name: 'symcc-web', args: 'nonsense' })
    expect((await s.answer(3)).text).toContain('Usage: /symcc-web [keep|stop|bind]')
    expect(s.binds()).toBe(2)
  } finally {
    expect(await s.end()).toBe(0)
  }
}, 90_000)

test('T-1988: with an extension from before (no SYMCC_EDITOR_WEB_BIND), /symcc-web bind says to update the extension and sends no web-bind action', async () => {
  const s = await serve(false)
  try {
    s.write({ id: 1, op: 'command', name: 'symcc-web', args: 'bind' })
    const a = await s.answer(1)
    expect(a.text).toContain('Update the symcc extension to bind')
    expect(s.binds()).toBe(0)
  } finally {
    expect(await s.end()).toBe(0)
  }
}, 90_000)
