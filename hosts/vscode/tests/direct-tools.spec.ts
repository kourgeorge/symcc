// The direct leader's read-only tools (../direct-tools.ts) on a temp project, through the Node host's fs.
import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeFs } from '../../node/host'
import { DIRECT_TOOL_DEFS, GREP_MAX_MATCHES, LIST_MAX_ENTRIES, MAX_ANSWER_BYTES, READ_MAX_LINES, runDirectTool } from '../direct-tools'

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'direct-tools-')))
  await mkdir(join(root, 'src'))
  await mkdir(join(root, '.symcc'))
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'src/a.ts'), 'one\ntwo needle\nthree\n')
  await writeFile(join(root, 'src/b.md'), 'needle in md\n')
  await writeFile(join(root, 'node_modules/n.ts'), 'needle\n')
  await writeFile(join(root, '.symcc/board.json'), '{"needle":1}')
  await writeFile(join(root, '.symcc/notes.md'), 'needle note\n')
  return root
}

const fsOf = () => nodeFs
const run = (root: string, name: string, args: unknown) => runDirectTool(fsOf(), root, name, args)

test('read_file reads a file, a window of lines, and says how to read on', async () => {
  const root = await project()
  expect((await run(root, 'read_file', { path: 'src/a.ts' }))!.text).toBe('1\tone\n2\ttwo needle\n3\tthree\n4\t')
  expect((await run(root, 'read_file', { path: join(root, 'src/a.ts'), offset: 2, limit: 1 }))!.text).toContain('2\ttwo needle\n[lines 2-2 of 4; use offset 3')
})

test('list_dir lists entries, folders with a slash, and hides live files', async () => {
  const root = await project()
  expect((await run(root, 'list_dir', { path: '.' }))!.text).toBe('.symcc/\nnode_modules/\nsrc/')
  expect((await run(root, 'list_dir', { path: '.symcc' }))!.text).toBe('notes.md')
})

test('grep finds lines, honours path and glob, skips node_modules and live files', async () => {
  const root = await project()
  const all = (await run(root, 'grep', { pattern: 'needle' }))!.text.split('\n').sort()
  expect(all).toEqual(['.symcc/notes.md:1: needle note', 'src/a.ts:2: two needle', 'src/b.md:1: needle in md'])
  expect((await run(root, 'grep', { pattern: 'needle', glob: '*.ts' }))!.text).toBe('src/a.ts:2: two needle')
  expect((await run(root, 'grep', { pattern: 'needle', path: 'src/b.md' }))!.text).toBe('src/b.md:1: needle in md')
  expect((await run(root, 'grep', { pattern: 'zzz' }))!.text).toBe('(no matches)')
})

test('paths outside the project, .., links out, and live files are refused', async () => {
  const root = await project()
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'direct-out-')))
  await writeFile(join(outside, 'secret.txt'), 'x')
  await symlink(outside, join(root, 'link'))
  const cases: [string, unknown][] = [
    ['read_file', { path: '/etc/hosts' }],
    ['read_file', { path: '../x' }],
    ['read_file', { path: 'src/../../x' }],
    ['list_dir', { path: '..' }],
    ['grep', { pattern: 'a', path: '/' }],
    ['read_file', { path: '.symcc/board.json' }],
    ['read_file', { path: `${root}/.symcc/./board.json` }],
    ['read_file', { path: '.SYMCC/board.json' }],
    ['read_file', { path: '.symcc/Board.JSON' }],
    ['read_file', { path: 'link/secret.txt' }],
    ['list_dir', { path: 'link' }],
  ]
  for (const [name, args] of cases) {
    const r = (await run(root, name, args))!
    expect(r.isError).toBe(true)
    expect(r.text.startsWith('Refused:')).toBe(true)
    expect(r.text.includes('\n')).toBe(false)
  }
  expect((await run(root, 'read_file', { path: 'src/../src/a.ts' }))!.isError).toBe(false)
  expect(await run(root, 'nope', {})).toBe(undefined)
})

test('the caps hold: lines, entries, matches and answer size', async () => {
  const root = await project()
  await writeFile(join(root, 'big.txt'), Array.from({ length: 2000 }, (_, i) => `needle ${i}`).join('\n'))
  const read = (await run(root, 'read_file', { path: 'big.txt', limit: 99999 }))!.text
  expect(read.split('\n').length).toBe(READ_MAX_LINES + 1)
  const g = (await run(root, 'grep', { pattern: 'needle', path: 'big.txt' }))!.text
  expect(g.split('\n').length).toBe(GREP_MAX_MATCHES + 1)
  expect(g.endsWith(`[stopped at ${GREP_MAX_MATCHES} matches]`)).toBe(true)
  await mkdir(join(root, 'many'))
  for (let i = 0; i < LIST_MAX_ENTRIES + 5; i++) await writeFile(join(root, 'many', `f${i}`), '')
  expect((await run(root, 'list_dir', { path: 'many' }))!.text.endsWith('[5 more entries not shown]')).toBe(true)
  await writeFile(join(root, 'wide.txt'), `${'y'.repeat(300)}\n`.repeat(READ_MAX_LINES))
  expect((await run(root, 'read_file', { path: 'wide.txt' }))!.text.length < MAX_ANSWER_BYTES + 100).toBe(true)
})

test('the schemas are JSON schema objects', () => {
  expect(DIRECT_TOOL_DEFS.map(d => d.name)).toEqual(['read_file', 'list_dir', 'grep'])
  for (const d of DIRECT_TOOL_DEFS) {
    const again = JSON.parse(JSON.stringify(d.inputSchema))
    expect(again.type).toBe('object')
    expect(typeof d.description).toBe('string')
    for (const key of again.required) expect(again.properties[key].type).toBe('string')
    for (const p of Object.values(again.properties) as { type: string }[]) expect(['string', 'integer']).toContain(p.type)
  }
})
