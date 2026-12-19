// Builds what the plugin ships for editors into <out> (scripts/build-editor.sh runs it; see there):
//   serve.mjs        serve, from main.ts, with the Copilot SDK, undici and https-proxy-agent inside. The Cursor SDK stays
//                    out (its license keeps it out of symcc; ./sdk-fetch.ts fetches it), and so does the Copilot SDK's own
//                    runtime: koffi, which only that runtime uses, is a stub, and serve runs the owner's copilot CLI.
//   serve-web.mjs    the web board's server, from ../web/serve-web.ts, so /symcc-web runs it with Node (T-1836).
//   serve.json       the contract's number ({"protocol": 1}), so an extension can choose a copy without starting it.
//   webview/         the board's webview (webview.js, webview.css) and codicons, from extension/webview/.
//   THIRD-PARTY-NOTICES.md  the licenses of the open packages inside both.
// Usage: node build-editor.mjs <out>   (from src/hosts/vscode, after npm ci here and in extension/)
import { build } from 'esbuild'
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

const out = process.argv[2]
if (!out) throw new Error('build-editor: name the folder to build into')

const editorBuild = {
  name: 'editor-build',
  setup(b) {
    // copilot.ts imports the SDK by a name in a variable, so dist/engine.mjs needn't have it; here it goes inside
    b.onLoad({ filter: /hosts[\\/]vscode[\\/]copilot\.ts$/ }, async a => {
      const text = await readFile(a.path, 'utf8')
      if (!text.includes('await import(COPILOT_SDK)')) throw new Error('build-editor: copilot.ts no longer imports the SDK as await import(COPILOT_SDK)')
      return { contents: text.replace('await import(COPILOT_SDK)', "await import('@microsoft/copilot-sdk')"), loader: 'ts' }
    })
    b.onResolve({ filter: /^koffi$/ }, () => ({ path: 'koffi', namespace: 'stub' }))
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: "export default new Proxy({}, { get() { throw new Error(\"symcc's editor build has no in-process Copilot runtime\") } })",
      loader: 'js',
    }))
  },
}

// Only packages from this repository's node_modules go inside. A package found in a node_modules folder above the
// repository (say ~/node_modules on the build machine) stays an outside require, as on a clean machine, so the build
// doesn't change, or ship someone's stray code, with the folder it runs in.
const repoRoot = resolve('..', '..', '..')
const insideRepo = {
  name: 'inside-repo',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, async a => {
      if (a.pluginData?.insideRepo || a.path.startsWith('node:')) return undefined
      const r = await b.resolve(a.path, { kind: a.kind, importer: a.importer, resolveDir: a.resolveDir, namespace: a.namespace, pluginData: { insideRepo: true } })
      if (r.errors.length || r.external || !r.path) return undefined
      const rel = relative(repoRoot, r.path)
      return rel.startsWith('..') || isAbsolute(rel) ? { path: a.path, external: true } : undefined
    })
  },
}

const serve = await build({
  entryPoints: ['main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'tsconfig.json',
  outfile: join(out, 'serve.mjs'),
  external: ['@cursor/sdk'],
  plugins: [editorBuild, insideRepo],
  banner: { js: "// Built by scripts/build-editor.sh from src/hosts/vscode/main.ts: do not edit by hand.\nimport { createRequire as __symccRequire } from 'node:module'; const require = __symccRequire(import.meta.url);" },
  metafile: true,
  logLevel: 'warning',
})

// T-1836: the web board's server (src/hosts/web/serve-web.ts) for Node, so /symcc-web needs no bun
const serveWeb = await build({
  entryPoints: ['../web/serve-web.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'tsconfig.json',
  outfile: join(out, 'serve-web.mjs'),
  plugins: [insideRepo],
  banner: { js: "// Built by scripts/build-editor.sh from src/hosts/web/serve-web.ts: do not edit by hand.\nimport { createRequire as __symccRequire } from 'node:module'; const require = __symccRequire(import.meta.url);" },
  metafile: true,
  logLevel: 'warning',
})

const webview = await build({
  entryPoints: { webview: 'extension/webview/main.tsx' },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  tsconfig: 'extension/tsconfig.json',
  jsx: 'automatic',
  plugins: [insideRepo],
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  outdir: join(out, 'webview'),
  metafile: true,
  logLevel: 'warning',
})
const protocol = /^export const PROTOCOL = (\d+)$/m.exec(await readFile('contract.ts', 'utf8'))?.[1]
if (!protocol) throw new Error("build-editor: contract.ts has no line 'export const PROTOCOL = <number>'")
await writeFile(join(out, 'serve.json'), `${JSON.stringify({ protocol: Number(protocol) })}\n`)
await mkdir(join(out, 'webview', 'codicons'), { recursive: true })
for (const f of ['codicon.css', 'codicon.ttf']) await cp(`extension/node_modules/@vscode/codicons/dist/${f}`, join(out, 'webview', 'codicons', f))

// the packages that put code into the built files, and codicons
const roots = new Set(['extension/node_modules/@vscode/codicons'])
const used = [serve, serveWeb, webview].flatMap(r => Object.values(r.metafile.outputs).flatMap(o => Object.entries(o.inputs).flatMap(([input, i]) => (i.bytesInOutput > 0 ? [input] : []))))
for (const input of used) {
  const m = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replace(/\\/g, '/'))
  if (m) roots.add(m[1])
}
const packages = []
for (const root of roots) {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const file = (await readdir(root)).sort().find(f => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  packages.push({ name: pkg.name, version: pkg.version, license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'see its package'), repo, text: file ? (await readFile(join(root, file), 'utf8')).trim() : undefined })
}
// the clef of the webview's mark (extension/webview/parts.tsx) comes from a font, not from a package found above
packages.push({
  name: 'Bravura',
  version: '1.392',
  license: 'OFL-1.1',
  text: 'The treble clef of symcc\'s mark is the G clef outline of the Bravura music font.\nCopyright © 2019, Steinberg Media Technologies GmbH (http://www.steinberg.net/), with Reserved Font Name "Bravura".\nThis Font Software is licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org',
})
const seen = new Set()
const notices = packages
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1))
  .filter(p => !seen.has(`${p.name}@${p.version}`) && seen.add(`${p.name}@${p.version}`))
  .map(p => `## ${p.name} ${p.version} (${p.license})\n\n${p.text ? p.text.replace(/^/gm, '    ') : `Its package names this license and holds no license file.${p.repo ? ` Source: ${p.repo.replace(/^git\+/, '')}` : ''}`}\n`)
await writeFile(join(out, 'THIRD-PARTY-NOTICES.md'), `# Third-party notices\n\nserve.mjs and webview/ hold these open-source packages. Their licenses follow.\n\n${notices.join('\n')}`)
console.log(`build-editor: wrote ${resolve(out)}`)
