// T-635, softened by T-645: reports how hooks/engine.ts differs from the engine names the hosts import. The list may
// lag behind the hosts: a host starting or stopping to use an engine name only prints a note here (exit 0), it never
// fails the tests. Refresh hooks/engine.ts from these notes (last done in T-1556).
// Not a `claude plugin test` file (that runtime can't read files): tests/host-free.sh runs it with node or bun.
// Usage: node tests/engine-names.mjs [folder]. It reads every static `import [type] { ... } from '...'` and
// `export [type] { ... } from '...'` in the host files (hooks/claude/, hooks/register.tsx, hooks/opencode/ but
// board-view.ts and its board-view-*.ts parts, hosts/node/, opencode/, hosts/vscode/ with its extension/, hooks/copilot/;
// not their tests/, node_modules/ or dist/ folders) that names an engine file (hooks/app/, hooks/core/, hooks/process/,
// hooks/board.ts, hooks/name.ts, hooks/host.ts, hooks/opencode/board-view(-*).ts, types/, prompts/, kinds/), and the
// `export { ... } from` lines of hooks/engine.ts. A name a host imports from hooks/engine.ts counts as imported too
// (T-1559). It notes (drift, exit 0)
//   1. a host imports an engine name hooks/engine.ts does not export;
//   2. a host imports a value (not `type`) that hooks/engine.ts exports only as a type;
//   3. hooks/engine.ts exports a name no host imports;
//   4. a host imports all of an engine file (`import * as`) or its default, so its names can't be listed;
//   5. a host reaches an engine file some other way (`import D, { a }`, `export *`, `import('...')`, `require`), which
//      this script can't read, so a name it uses may be missing above (T-1556).
// It fails (exit 1) only on the shape of hooks/engine.ts itself, which host work never changes: a line that is not a
// comment or an `export { ... } from '<engine file>'`, a renamed name, or a name exported twice. It also fails when a
// Claude Code host file (hooks/claude/, hooks/register.tsx; T-1559), a Node host file (hosts/node/), a Copilot CLI
// host file (hooks/copilot/; T-1557), an OpenCode host file (hooks/opencode/ but the board-view files, opencode/;
// T-1558) or a VS Code/Cursor host file outside extension/ (serve's side of hosts/vscode/;
// T-1560) reaches an engine file directly: those hosts import the engine only through hooks/engine.ts.
// tests/engine.test.ts checks each value hooks/engine.ts exports is the same as in its source file.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'

const root = resolve(process.argv[2] || join(dirname(new URL(import.meta.url).pathname), '..'))
const ENGINE = 'hooks/engine.ts'
if (!existsSync(join(root, ENGINE))) { console.log('engine-names: no hooks/engine.ts here, nothing to check'); process.exit(0) }

const walk = d => !existsSync(join(root, d)) ? [] : readdirSync(join(root, d)).flatMap(n => {
  const p = join(d, n)
  if (statSync(join(root, p)).isDirectory()) return n === 'tests' || n === 'node_modules' || n === 'dist' ? [] : walk(p)
  return /\.tsx?$/.test(n) && !n.endsWith('.d.ts') ? [p] : []
})
const hosts = [...walk('hooks/claude'), ...(existsSync(join(root, 'hooks/register.tsx')) ? ['hooks/register.tsx'] : []),
  ...walk('hooks/opencode').filter(f => !/^hooks\/opencode\/board-view(-[a-z]+)?\.ts$/.test(f)), ...walk('hosts/node'), ...walk('opencode'),
  ...walk('hosts/vscode'), ...walk('hooks/copilot')]

// a module path from the root, no .ts/.tsx, no /index; is it on the engine side?
const modOf = (file, spec) => relative(root, resolve(root, dirname(file), spec)).replace(/\.tsx?$/, '').replace(/\/index$/, '')
const isEngine = m => /^hooks\/(app|core|process)\//.test(m) || /^hooks\/(board|name|host)$/.test(m) || /^hooks\/opencode\/board-view(-[a-z]+)?$/.test(m) || /^(types|prompts|kinds)(\/|$)/.test(m)
// the host files that reach the engine only through hooks/engine.ts (T-1559 Claude Code; T-1557 Node and Copilot CLI;
// T-1558 OpenCode, whose board-view files are engine, not in `hosts`), and serve's side of hosts/vscode/ (T-1560; not
// extension/: its webview is bundled for the browser, where all of hooks/engine.ts would pull in Node code)
const throughEngine = file => file === 'hooks/register.tsx' || /^(hooks\/claude|hooks\/copilot|hooks\/opencode|opencode)\//.test(file) || file.startsWith('hosts/node/') ||
  (file.startsWith('hosts/vscode/') && !file.startsWith('hosts/vscode/extension/'))
// every module name after `from`, a bare `import`, `import(` or `require(`, to find the ones STATEMENT doesn't read (note 5)
const ANY_SPEC = /(?:\bfrom|\bimport|\brequire)[ \t]*\(?[ \t]*['"](\.[^'"]+)['"]/g

// `import|export [type] { a, type B, c as d } from '...'` statements, over several lines too
const STATEMENT = /(?:^|\n)[ \t]*(import|export)[ \t]+(type[ \t]+)?(\{[^}]*\}|\*[ \t]+as[ \t]+\w+|\w+)[ \t]+from[ \t]+['"]([^'"]+)['"]/g
const namesIn = (list, allTypes) => list.replace(/[{}]/g, '').split(',').map(s => s.trim()).filter(Boolean).map(s => {
  const type = allTypes || /^type\s/.test(s)
  const [name, as] = s.replace(/^type\s+/, '').split(/\s+as\s+/)
  return { name, as: as ?? name, type }
})

const fails = []
const notes = []
// what the hosts import: name -> { value: imported as a value somewhere, where: ['file (module)'] }
const used = new Map()
for (const file of hosts) {
  const text = readFileSync(join(root, file), 'utf8')
  // where each module name STATEMENT read starts (it ends one before the statement's closing quote)
  const read = new Set()
  for (const m of text.matchAll(STATEMENT)) read.add(m.index + m[0].length - 1 - m[4].length)
  for (const m of text.matchAll(ANY_SPEC)) {
    const at = m.index + m[0].length - 1 - m[1].length
    const line = text.slice(text.lastIndexOf('\n', at) + 1, text.indexOf('\n', at) < 0 ? undefined : text.indexOf('\n', at))
    if (/^\s*(\/\/|\/?\*)/.test(line) || !isEngine(modOf(file, m[1]))) continue
    if (throughEngine(file)) fails.push(`${file} imports ${modOf(file, m[1])} directly: import it from ${ENGINE} (${line.trim()})`)
    if (read.has(at)) continue
    notes.push(`${file} reaches ${modOf(file, m[1])} in a way this script can't read (${line.trim()}): use \`import { ... } from\``)
  }
  for (const m of text.matchAll(STATEMENT)) {
    if (!m[4].startsWith('.')) continue
    const mod = modOf(file, m[4])
    if (!isEngine(mod) && mod !== 'hooks/engine') continue
    if (m[3].startsWith('*')) { notes.push(`${file} imports all of ${mod} (${m[3].trim()}): name what it uses`); continue }
    if (!m[3].startsWith('{')) { notes.push(`${file} imports the default of ${mod} (${m[3].trim()}): hooks/engine.ts lists named exports only`); continue }
    for (const { name, type } of namesIn(m[3], !!m[2])) {
      const u = used.get(name) ?? { value: false, where: [] }
      u.value ||= !type
      u.where.push(`${file} (${mod})`)
      used.set(name, u)
    }
  }
}

// what hooks/engine.ts exports: name -> { value }
const listed = new Map()
const engineText = readFileSync(join(root, ENGINE), 'utf8')
for (const m of engineText.matchAll(STATEMENT)) {
  const mod = modOf(ENGINE, m[4])
  if (m[1] !== 'export' || !m[3].startsWith('{')) { fails.push(`${ENGINE}: only \`export { ... } from\` lines: ${m[0].trim()}`); continue }
  if (!isEngine(mod)) fails.push(`${ENGINE} re-exports from ${mod}, which is not an engine file`)
  for (const { name, as, type } of namesIn(m[3], !!m[2])) {
    if (as !== name) fails.push(`${ENGINE} renames ${name} to ${as}: keep each name as in its source file`)
    if (listed.has(name)) fails.push(`${ENGINE} exports ${name} twice`)
    listed.set(name, { value: !type })
  }
}
// every line is a comment, blank, or part of an `export { ... } from` statement
const rest = engineText.replace(STATEMENT, '\n').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'))
for (const l of rest) fails.push(`${ENGINE}: a line that is not a re-export: ${l}`)

for (const [name, u] of [...used].sort()) {
  const e = listed.get(name)
  if (!e) notes.push(`${ENGINE} is missing ${name}, imported by ${u.where.join(', ')}`)
  else if (u.value && !e.value) notes.push(`${ENGINE} exports ${name} as a type, but ${u.where.join(', ')} import it as a value`)
}
for (const name of [...listed.keys()].sort()) {
  if (!used.has(name)) notes.push(`${ENGINE} exports ${name}, which no host imports any more`)
}

for (const n of notes) console.log('engine-names: note (the list lags behind the hosts): ' + n)
if (fails.length) {
  for (const f of fails) console.error('engine-names: ' + f)
  process.exit(1)
}
if (notes.length) console.log(`engine-names: hooks/engine.ts lists ${listed.size} names; ${notes.length} differences from the hosts' imports (only a note)`)
else console.log(`engine-names: hooks/engine.ts lists the ${listed.size} engine names the hosts import`)
