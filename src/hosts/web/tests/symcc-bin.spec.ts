// T-2078: bin/symcc, the `symcc web [folder]` launcher. Run through a symlink in another folder (as when it is linked
// into the PATH), it finds the symcc folder, starts the web board for the folder it is given and prints a link that
// answers 200 with its token; with no or bad arguments it prints the usage line and exits non-zero.
import { afterAll, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { fetch } = globalThis as unknown as { fetch: (url: string) => Promise<{ status: number }> }

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'bin', 'symcc')
const USAGE = 'usage: symcc web [folder] [--local] [--tunnel] [--no-open]\n'
const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'symcc-bin-'))
  dirs.push(d)
  return d
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms))

test('symcc web <repo> --local --no-open, run through a symlink, prints a link that answers 200 with its token', async () => {
  const dir = await tmp()
  const root = join(dir, 'project')
  for (const args of [['init', '-q', root], ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'first']]) {
    const r = spawnSync('git', args, { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  }
  const link = join(dir, 'path-bin', 'symcc')
  spawnSync('mkdir', ['-p', dirname(link)], { encoding: 'utf8' })
  spawnSync('ln', ['-s', bin, link], { encoding: 'utf8' })
  const dead = 'http://127.0.0.1:9'
  // HOME in the temp folder: never the owner's own ~/.symcc/web-settings.json
  const env = { ...process.env, HOME: dir, SYMCC_CACHE: join(dir, 'cache'), HTTPS_PROXY: dead, HTTP_PROXY: dead, https_proxy: dead, http_proxy: dead }
  const child = spawn(link, ['web', root, '--local', '--no-open'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout!.on('data', c => void (out += c.toString()))
  child.stderr!.on('data', c => void (err += c.toString()))
  try {
    let url: string | undefined
    for (let i = 0; i < 300 && !url; i++) {
      url = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0]
      if (!url) await pause(100)
    }
    if (!url) throw new Error(`no link printed:\n${out}\n${err}`)
    expect(out).toContain('symcc board for ')
    // --local: the one link only
    expect(out.match(/https?:\/\//g)?.length).toBe(1)
    expect((await fetch(url)).status).toBe(200)
    expect((await fetch(url.replace(/token=.*/, 'token=wrong'))).status).toBe(403)
  } finally {
    child.kill('SIGTERM')
  }
  for (let i = 0; i < 100 && child.pid && alive(child.pid); i++) await pause(100)
  expect(alive(child.pid!)).toBe(false)
}, 90_000)

test('symcc with no arguments, another command, an unknown option or two folders prints the usage line and exits non-zero; --help exits 0', () => {
  for (const args of [[], ['board'], ['web', '--bogus'], ['web', '/a', '/b']]) {
    const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 30_000 })
    expect(r.status).toBe(2)
    expect(r.stderr.endsWith(USAGE)).toBe(true)
    expect(r.stdout).toBe('')
  }
  const help = spawnSync(bin, ['web', '--help'], { encoding: 'utf8', timeout: 30_000 })
  expect(help.status).toBe(0)
  expect(help.stdout).toBe(USAGE)
})

test('symcc web says so when node is not on the PATH', () => {
  const r = spawnSync('/bin/sh', [bin, 'web', '--no-open'], { encoding: 'utf8', timeout: 30_000, env: { PATH: '/nonexistent' } })
  expect(r.status).toBe(127)
  expect(r.stderr).toContain('node was not found on the PATH')
})
