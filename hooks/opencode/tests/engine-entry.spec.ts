// T-1558 (step S4 of docs/architecture.md "Engine and clients"): the OpenCode host reaches the engine only through
// hooks/engine.ts. Every non-test file in hooks/opencode/ and opencode/ is read, and each relative import it names is
// resolved: none may be an engine file (hooks/app/, hooks/core/, hooks/process/, hooks/board.ts, hooks/name.ts,
// hooks/host.ts, hooks/opencode/board-view(-*).ts, types/, prompts/, kinds/), the same list as tests/engine-names.mjs.
// board-view.ts and its board-view-*.ts parts count as engine (hooks/engine.ts re-exports them), so they are not read
// as host files, and they may not import hooks/engine.ts (that would be an import loop).
import { test, expect } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { PLUGIN_ROOT } from '../host'

const BOARD_VIEW = /^board-view(-[a-z]+)?\.ts$/
const isEngine = (m: string) =>
  /^hooks\/(app|core|process)\//.test(m) || /^hooks\/(board|name|host)$/.test(m) || /^hooks\/opencode\/board-view(-[a-z]+)?$/.test(m) ||
  /^(types|prompts|kinds)(\/|$)/.test(m)

/** The .ts files (not .d.ts) right in `folder` (a path from the plugin root), as paths from the plugin root. */
async function tsFiles(folder: string): Promise<string[]> {
  return (await readdir(`${PLUGIN_ROOT}/${folder}`, { withFileTypes: true }))
    .map(d => d.name).filter(n => n.endsWith('.ts') && !n.endsWith('.d.ts')).sort().map(n => `${folder}/${n}`)
}

/** Every relative module a file imports or re-exports (comment lines skipped), as a path from the plugin root with no .ts. */
async function importsOf(file: string): Promise<string[]> {
  const code = (await readFile(`${PLUGIN_ROOT}/${file}`, 'utf8')).split('\n').filter(l => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n')
  return [...code.matchAll(/(?:\bfrom|\bimport|\brequire)[ \t]*\(?[ \t]*['"](\.[^'"]+)['"]/g)].map(m =>
    resolve(dirname(`${PLUGIN_ROOT}/${file}`), m[1] ?? '').slice(PLUGIN_ROOT.length + 1).replace(/\.tsx?$/, '').replace(/\/index$/, ''))
}

test('the OpenCode host imports no engine file directly, only hooks/engine.ts', async () => {
  const hosts = [...(await tsFiles('hooks/opencode')).filter(f => !BOARD_VIEW.test(f.slice('hooks/opencode/'.length))), ...(await tsFiles('opencode'))]
  expect(hosts).toContain('hooks/opencode/plugin.ts')
  expect(hosts).toContain('opencode/tui.ts')
  const direct: string[] = []
  const viaEntry: string[] = []
  for (const file of hosts) {
    for (const mod of await importsOf(file)) {
      if (isEngine(mod)) direct.push(`${file} imports ${mod}`)
      if (mod === 'hooks/engine') viaEntry.push(file)
    }
  }
  expect(direct).toEqual([])
  // the check reads real imports: the plugin and the TUI do reach the engine, through the entry
  expect(viaEntry).toContain('hooks/opencode/plugin.ts')
  expect(viaEntry).toContain('hooks/opencode/tui.ts')
})

test("board-view.ts and its parts (engine files) don't import hooks/engine.ts, so there is no import loop", async () => {
  const parts = (await tsFiles('hooks/opencode')).filter(f => BOARD_VIEW.test(f.slice('hooks/opencode/'.length)))
  expect(parts).toContain('hooks/opencode/board-view.ts')
  const loops: string[] = []
  for (const file of parts) if ((await importsOf(file)).includes('hooks/engine')) loops.push(file)
  expect(loops).toEqual([])
})
