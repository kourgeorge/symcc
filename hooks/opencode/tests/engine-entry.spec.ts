// T-1558 (step S4 of docs/architecture.md "Engine and clients"): the OpenCode host reaches the engine only through
// hooks/engine.ts (tests/engine-names.mjs, run by scripts/typecheck.sh, fails on a direct import). board-view.ts and
// its board-view-*.ts parts count as engine (hooks/engine.ts re-exports them), so they may not import hooks/engine.ts:
// that would be an import loop.
import { test, expect } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { PLUGIN_ROOT } from '../host'

const BOARD_VIEW = /^board-view(-[a-z]+)?\.ts$/

/** Every relative module a file imports or re-exports (comment lines skipped), as a path from the plugin root with no .ts. */
async function importsOf(file: string): Promise<string[]> {
  const code = (await readFile(`${PLUGIN_ROOT}/${file}`, 'utf8')).split('\n').filter(l => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n')
  return [...code.matchAll(/(?:\bfrom|\bimport|\brequire)[ \t]*\(?[ \t]*['"](\.[^'"]+)['"]/g)].map(m =>
    resolve(dirname(`${PLUGIN_ROOT}/${file}`), m[1] ?? '').slice(PLUGIN_ROOT.length + 1).replace(/\.tsx?$/, '').replace(/\/index$/, ''))
}

test("board-view.ts and its parts (engine files) don't import hooks/engine.ts, so there is no import loop", async () => {
  const parts = (await readdir(`${PLUGIN_ROOT}/hooks/opencode`, { withFileTypes: true }))
    .map(d => d.name).filter(n => BOARD_VIEW.test(n)).sort().map(n => `hooks/opencode/${n}`)
  expect(parts).toContain('hooks/opencode/board-view.ts')
  const loops: string[] = []
  for (const file of parts) if ((await importsOf(file)).includes('hooks/engine')) loops.push(file)
  expect(loops).toEqual([])
  // the check reads real imports: the plugin does reach the engine, through the entry
  expect(await importsOf('hooks/opencode/plugin.ts')).toContain('hooks/engine')
})
