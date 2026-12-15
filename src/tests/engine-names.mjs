// T-635, softened by T-645, trimmed by T-1561: checks the shape of src/engine/engine.ts and notes the names in it that no
// host uses any more. Not a `claude plugin test` file (that runtime can't read files): src/tests/host-free.sh runs it with
// node or bun. Usage: node src/tests/engine-names.mjs [folder].
// It reads every static `import [type] { ... } from '...'` and `export [type] { ... } from '...'` in the host files
// (src/hosts/claude/, hooks/register.tsx, src/hosts/opencode/, src/hosts/node/,
// opencode/, src/hosts/vscode/ with its extension/, src/hosts/copilot/; not their src/tests/, node_modules/ or dist/ folders) that
// names src/engine/engine.ts or an engine file (the extension's webview still imports engine files directly), and the
// `export { ... } from` lines of src/engine/engine.ts. A name src/engine/engine.ts exports that no host imports is only a note
// (exit 0), never a failure.
// It fails (exit 1) only on the shape of src/engine/engine.ts itself: a line that is not a comment or an
// `export { ... } from '<engine file>'`, a renamed name, or a name exported twice.
// Elsewhere: src/tests/host-free.sh fails when a host file imports an engine file directly (T-1561); the type check fails
// when a host imports a name src/engine/engine.ts lacks; src/tests/engine.test.ts checks each value src/engine/engine.ts exports is
// the same as in its source file.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'

const root = resolve(process.argv[2] || join(dirname(new URL(import.meta.url).pathname), '..', '..'))
const ENGINE = 'src/engine/engine.ts'
if (!existsSync(join(root, ENGINE))) { console.log('engine-names: no src/engine/engine.ts here, nothing to check'); process.exit(0) }

const walk = d => !existsSync(join(root, d)) ? [] : readdirSync(join(root, d)).flatMap(n => {
  const p = join(d, n)
  if (statSync(join(root, p)).isDirectory()) return n === 'tests' || n === 'node_modules' || n === 'dist' ? [] : walk(p)
  return /\.tsx?$/.test(n) && !n.endsWith('.d.ts') ? [p] : []
})
const hosts = [...walk('src/hosts/claude'), ...(existsSync(join(root, 'hooks/register.tsx')) ? ['hooks/register.tsx'] : []),
  ...walk('src/hosts/opencode'),...walk('src/hosts/node'), ...walk('opencode'),
  ...walk('src/hosts/vscode'), ...walk('src/hosts/copilot')]
// T-1709: a moved folder must not leave this check with nothing to read (it would pass, checking nothing)
if (!hosts.length) { console.error(`engine-names: found ${ENGINE} but no host files under src/hosts/, hooks/ or opencode/`); process.exit(1) }

// a module path from the root, no .ts/.tsx, no /index; is it on the engine side?
const modOf = (file, spec) => relative(root, resolve(root, dirname(file), spec)).replace(/\.tsx?$/, '').replace(/\/index$/, '')
const isEngine = m => /^src\/engine\/(app|core|process)\//.test(m) || /^src\/engine\/(board|name|host)$/.test(m) || /^src\/engine\/board-view(-[a-z]+)?$/.test(m) || /^src\/(types|prompts|kinds)(\/|$)/.test(m)

// `import|export [type] { a, type B, c as d } from '...'` statements, over several lines too
const STATEMENT = /(?:^|\n)[ \t]*(import|export)[ \t]+(type[ \t]+)?(\{[^}]*\}|\*[ \t]+as[ \t]+\w+|\w+)[ \t]+from[ \t]+['"]([^'"]+)['"]/g
const namesIn = (list, allTypes) => list.replace(/[{}]/g, '').split(',').map(s => s.trim()).filter(Boolean).map(s => {
  const type = allTypes || /^type\s/.test(s)
  const [name, as] = s.replace(/^type\s+/, '').split(/\s+as\s+/)
  return { name, as: as ?? name, type }
})

// the names the hosts import from src/engine/engine.ts or an engine file
const used = new Set()
for (const file of hosts) {
  for (const m of readFileSync(join(root, file), 'utf8').matchAll(STATEMENT)) {
    if (!m[4].startsWith('.') || !m[3].startsWith('{')) continue
    const mod = modOf(file, m[4])
    if (mod === 'src/engine/engine' || isEngine(mod)) for (const { name } of namesIn(m[3], !!m[2])) used.add(name)
  }
}

const fails = []
const listed = new Set()
const engineText = readFileSync(join(root, ENGINE), 'utf8')
for (const m of engineText.matchAll(STATEMENT)) {
  const mod = modOf(ENGINE, m[4])
  if (m[1] !== 'export' || !m[3].startsWith('{')) { fails.push(`${ENGINE}: only \`export { ... } from\` lines: ${m[0].trim()}`); continue }
  if (!isEngine(mod)) fails.push(`${ENGINE} re-exports from ${mod}, which is not an engine file`)
  for (const { name, as } of namesIn(m[3], !!m[2])) {
    if (as !== name) fails.push(`${ENGINE} renames ${name} to ${as}: keep each name as in its source file`)
    if (listed.has(name)) fails.push(`${ENGINE} exports ${name} twice`)
    listed.add(name)
  }
}
// every line is a comment, blank, or part of an `export { ... } from` statement
const rest = engineText.replace(STATEMENT, '\n').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'))
for (const l of rest) fails.push(`${ENGINE}: a line that is not a re-export: ${l}`)

const unused = [...listed].filter(name => !used.has(name)).sort()
for (const name of unused) console.log(`engine-names: note: ${ENGINE} exports ${name}, which no host imports any more`)
if (fails.length) {
  for (const f of fails) console.error('engine-names: ' + f)
  process.exit(1)
}
if (unused.length) console.log(`engine-names: ${ENGINE} lists ${listed.size} names; ${unused.length} no host imports any more (only a note); ${hosts.length} host files read`)
else console.log(`engine-names: ${ENGINE} lists the ${listed.size} engine names the hosts import; ${hosts.length} host files read`)
