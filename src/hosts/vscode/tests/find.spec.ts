// How the editor extension finds the symcc it runs (../extension/src/find.ts): the harnesses' records, what each copy
// holds, the newest copy whose contract fits, and the one message when none does; and how it updates and installs
// symcc (../extension/src/update.ts). Run with `npx -y bun test ./tests/` in src/hosts/vscode/ (or `npm test` there).
import { test, expect } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { CLAUDE, COPILOT, OPENCODE, SETTING, choiceFor, choose, compareVersions, describe, devCopy, editorRipgrep, fit, modelsUnheard, nodeFits, pick, places, safetyUnheard, sandboxUnheard, sourceOf, stateOf, tilde, type Copy, type FindFs } from '../extension/src/find'
import { cloneSteps, installSteps, notFound, onPath, shellLine, updateSteps } from '../extension/src/update'

/** Files by path; a folder lists what is under it; `links` maps a link to its target. */
function memFs(files: Record<string, string>, links: Record<string, string> = {}): FindFs {
  return {
    read: p => files[p],
    list: p => [...new Set(Object.keys(files).flatMap(f => (f.startsWith(`${p}/`) ? [f.slice(p.length + 1).split('/')[0]!] : [])))],
    real: p => links[p] ?? (p in files ? p : undefined),
    isFile: p => p in files,
  }
}
const copyAt = (root: string, version: string, protocol?: number): Record<string, string> => ({
  [`${root}/.claude-plugin/plugin.json`]: JSON.stringify({ name: 'symcc', version }),
  ...(protocol === undefined ? {} : { [`${root}/editor/serve.json`]: JSON.stringify({ protocol }), [`${root}/editor/serve.mjs`]: '' }),
})

test("each harness's copies are found: Claude Code's record, Copilot CLI's copy and folder, OpenCode's link and cache", () => {
  const H = '/home/d'
  const fs = memFs(
    {
      [`${H}/.claude/plugins/installed_plugins.json`]: JSON.stringify({ version: 2, plugins: { 'symcc@symcc': [{ scope: 'user', installPath: `${H}/.claude/plugins/cache/symcc/symcc/0.5.42` }], 'other@x': [{ installPath: '/nope' }] } }),
      [`${H}/.copilot/installed-plugins/symcc/symcc/README.md`]: '',
      [`${H}/.copilot/installed-plugins/other/thing/README.md`]: '',
      [`${H}/.copilot/settings.json`]: JSON.stringify({ extraKnownMarketplaces: { mine: { source: { source: 'directory', path: '/src/symcc' } }, off: { source: { source: 'directory', path: '/src/off' } } }, enabledPlugins: { 'symcc@mine': true } }),
      '/src/symcc/.github/plugin/marketplace.json': JSON.stringify({ plugins: [{ name: 'symcc', source: './' }] }),
      [`${H}/.cache/opencode/npm/git-symcc-abc/100/node_modules/symcc/README.md`]: '',
      [`${H}/.cache/opencode/npm/git-symcc-abc/250/node_modules/symcc/README.md`]: '',
    },
    { [`${H}/.config/opencode/plugins/symcc`]: '/src/clone/opencode' },
  )
  expect(places({}, H, fs)).toEqual([
    { root: `${H}/.claude/plugins/cache/symcc/symcc/0.5.42`, from: CLAUDE },
    { root: `${H}/.copilot/installed-plugins/symcc/symcc`, from: COPILOT },
    { root: '/src/symcc', from: COPILOT },
    { root: '/src/clone', from: OPENCODE },
    { root: `${H}/.cache/opencode/npm/git-symcc-abc/250/node_modules/symcc`, from: OPENCODE },
  ])
  // CLAUDE_CONFIG_DIR and COPILOT_HOME move the records
  const moved = memFs({ '/c/plugins/installed_plugins.json': JSON.stringify({ plugins: { 'symcc@m': [{ installPath: '/x' }] } }), '/k/installed-plugins/m/symcc/a': '' })
  expect(places({ CLAUDE_CONFIG_DIR: '/c', COPILOT_HOME: '/k' }, H, moved)).toEqual([
    { root: '/x', from: CLAUDE },
    { root: '/k/installed-plugins/m/symcc', from: COPILOT },
  ])
})

test('a copy says its version and contract; one from before editor/ has no contract', () => {
  const fs = memFs({ ...copyAt('/a', '0.5.42', 1), ...copyAt('/b', '0.5.30') })
  expect(describe('/a', CLAUDE, fs)).toEqual({ root: '/a', from: CLAUDE, version: '0.5.42', protocol: 1, serve: '/a/editor/serve.mjs', webview: '/a/editor/webview' })
  expect(describe('/b', OPENCODE, fs)?.protocol).toBe(undefined)
  expect(describe('/none', CLAUDE, fs)).toBe(undefined)
})

test("the newest copy whose contract fits wins; else one message says what to update", () => {
  const c = (version: string, from: string, protocol?: number): Copy => ({ root: `/${from}/${version}`, from, version, ...(protocol === undefined ? {} : { protocol }), serve: '', webview: '' })
  const speaks = { low: 1, high: 1 }
  expect(choose([c('0.5.42', CLAUDE, 1), c('0.5.50', COPILOT, 1), c('0.6.0', OPENCODE, 2)], speaks).copy?.version).toBe('0.5.50')
  expect(choose([c('0.5.30', OPENCODE)], speaks).problem).toEqual({ kind: 'old', text: 'symcc 0.5.30 from OpenCode is too old for this extension: it has no editor files yet. Update symcc: opencode plugin update (or git pull in the clone you linked).' })
  expect(choose([c('0.5.30', OPENCODE), c('0.7.0', CLAUDE, 2)], speaks).problem).toEqual({ kind: 'new', text: 'symcc 0.7.0 from Claude Code is newer than this extension: it speaks protocol 2, and the extension speaks 1. Update the symcc extension.' })
  expect(choose([c('0.5.41', CLAUDE, 0)], { low: 1, high: 2 }).problem?.text).toBe('symcc 0.5.41 from Claude Code is too old for this extension: it speaks protocol 0, and the extension speaks 1 to 2. Update symcc: claude plugin marketplace update symcc && claude plugin update symcc@symcc.')
  expect(choose([], speaks)).toEqual({ copies: [] })
})

test("each copy's state: it fits, or it is too old (no editor files yet, or an older protocol) or too new for the extension, and why; a problem names the copy it is about", () => {
  const c = (version: string, protocol?: number): Copy => ({ root: `/c/${version}`, from: OPENCODE, version, ...(protocol === undefined ? {} : { protocol }), serve: '', webview: '' })
  const speaks = { low: 1, high: 2 }
  expect([fit(c('0.5.30'), speaks), fit(c('0.5.41', 0), speaks), fit(c('0.6.9', 2), speaks), fit(c('0.7.0', 3), { low: 1, high: 1 })]).toEqual([
    { kind: 'old', why: 'it has no editor files yet' },
    { kind: 'old', why: 'it speaks protocol 0, and the extension speaks 1 to 2' },
    { kind: 'fits', why: '' },
    { kind: 'new', why: 'it speaks protocol 3, and the extension speaks 1' },
  ])
  expect(choose([c('0.5.20'), c('0.5.30'), c('0.5.25', 0)], speaks).top).toEqual(c('0.5.30'))
  expect(choose([c('0.6.9', 1)], speaks).top).toBe(undefined)
})

test("symcc.source keeps a harness, not a folder: the newest copy that fits from that harness only, or from any for auto; a harness with none says so, and one with only an old copy names it", () => {
  const c = (version: string, from: string, protocol?: number): Copy => ({ root: `/${from}/${version}`, from, version, ...(protocol === undefined ? {} : { protocol }), serve: '', webview: '' })
  const speaks = { low: 1, high: 1 }
  const all = [c('0.6.9', CLAUDE, 1), c('0.6.8', COPILOT, 1), c('0.6.10', COPILOT, 1), c('0.5.30', OPENCODE)]
  expect(pick(all, '', 'auto', speaks).copy).toEqual(c('0.6.10', COPILOT, 1))
  expect(pick(all, '', 'claude-code', speaks).copy).toEqual(c('0.6.9', CLAUDE, 1))
  expect(pick(all, '', 'copilot-cli', speaks).copies.map(x => x.version)).toEqual(['0.6.8', '0.6.10'])
  const old = pick(all, '', 'opencode', speaks)
  expect([old.copy, old.problem?.kind, old.top]).toEqual([undefined, 'old', c('0.5.30', OPENCODE)])
  expect(old.problem?.text).toBe('symcc 0.5.30 from OpenCode is too old for this extension: it has no editor files yet. Update symcc: opencode plugin update (or git pull in the clone you linked).')
  expect(pick([c('0.6.9', CLAUDE, 1)], '', 'opencode', speaks)).toEqual({ copies: [], problem: { kind: 'source', text: 'symcc.source is OpenCode, but OpenCode has no symcc on this machine.' } })
  expect(pick([], '', 'auto', speaks).problem).toEqual({ kind: 'none', text: 'symcc is not installed on this machine yet: install it with Claude Code, Copilot CLI or OpenCode, then look again.' })
  expect([sourceOf(CLAUDE), sourceOf(COPILOT), sourceOf(OPENCODE), sourceOf(SETTING)]).toEqual(['claude-code', 'copilot-cli', 'opencode', undefined])
})

test("symcc.pluginPath wins over symcc.source; a folder a harness installed is named for that harness (through a link too), any other for the setting, and one with no symcc says so", () => {
  const H = '/home/d'
  const claude = `${H}/.claude/plugins/cache/symcc/symcc/0.6.9`
  const fs = memFs({ ...copyAt(claude, '0.6.9', 1), ...copyAt('/src/symcc', '0.6.10', 1), ...copyAt(`${H}/pinned`, '0.6.9', 1) }, { [`${H}/pinned`]: claude })
  const all = [describe(claude, CLAUDE, fs)!]
  const speaks = { low: 1, high: 1 }
  expect(pick(all, `${claude}/`, 'opencode', speaks, fs).copy).toMatchObject({ root: `${claude}/`, from: CLAUDE, version: '0.6.9' })
  expect(pick(all, `${H}/pinned`, 'auto', speaks, fs).copy).toMatchObject({ root: `${H}/pinned`, from: CLAUDE })
  expect(pick(all, '/src/symcc', 'claude-code', speaks, fs).copy).toMatchObject({ root: '/src/symcc', from: SETTING, version: '0.6.10' })
  expect(pick(all, '/nowhere', 'auto', speaks, fs)).toEqual({ copies: [], problem: { kind: 'path', text: 'symcc.pluginPath is /nowhere, which holds no symcc (no .claude-plugin/plugin.json there).' } })
})

test("choosing a copy keeps its harness in symcc.source (and clears symcc.pluginPath) when the harness's folder for it moves with each update, or the harness picks it anyway; a clone that isn't its harness's pick, or any other folder, is kept as symcc.pluginPath", () => {
  const H = '/home/d'
  const speaks = { low: 1, high: 1 }
  const at = (root: string, from: string, version: string, protocol?: number): Copy => ({ root, from, version, ...(protocol === undefined ? {} : { protocol }), serve: '', webview: '' })
  const claude = at(`${H}/.claude/plugins/cache/symcc/symcc/0.6.8`, CLAUDE, '0.6.8', 1)
  const claudeNewer = at(`${H}/.claude/plugins/cache/symcc/symcc/0.6.9`, CLAUDE, '0.6.9', 1)
  const npm = at(`${H}/.cache/opencode/npm/git-symcc-abc/250/node_modules/symcc`, OPENCODE, '0.6.9', 1)
  const linked = at('/src/clone', OPENCODE, '0.6.10', 1)
  const oldLinked = at('/src/old-clone', OPENCODE, '0.6.7', 1)
  const all = [claude, claudeNewer, npm, linked, oldLinked]
  const fs = memFs({})
  expect([choiceFor(claude, all, speaks, {}, H, fs), choiceFor(npm, all, speaks, {}, H, fs), choiceFor(linked, all, speaks, {}, H, fs)]).toEqual([
    { source: 'claude-code', pluginPath: '' },
    { source: 'opencode', pluginPath: '' },
    { source: 'opencode', pluginPath: '' },
  ])
  expect(choiceFor(oldLinked, all, speaks, {}, H, fs)).toEqual({ pluginPath: '/src/old-clone' })
  expect(choiceFor(at('/src/symcc', SETTING, '0.6.11', 1), all, speaks, {}, H, fs)).toEqual({ pluginPath: '/src/symcc' })
})

test("the picker says of each copy whether it is in use, too old for the extension (and why) or newer than it, and writes the home folder as ~ but on Windows", () => {
  const speaks = { low: 1, high: 1 }
  const at = (version: string, protocol?: number): Copy => ({ root: `/c/${version}`, from: CLAUDE, version, ...(protocol === undefined ? {} : { protocol }), serve: '', webview: '' })
  expect([stateOf(at('0.6.9', 1), speaks, true), stateOf(at('0.6.8', 1), speaks, false), stateOf(at('0.5.30'), speaks, false), stateOf(at('0.5.41', 0), speaks, false), stateOf(at('0.7.0', 2), speaks, false)]).toEqual([
    'In use',
    '',
    'Too old for this extension: it has no editor files yet',
    'Too old for this extension: it speaks protocol 0, and the extension speaks 1',
    'Newer than this extension: it speaks protocol 2, and the extension speaks 1',
  ])
  expect([tilde('/home/d/.claude/plugins', '/home/d', 'linux'), tilde('/home/d', '/home/d', 'darwin'), tilde('/home/dx/symcc', '/home/d', 'linux'), tilde('/src/symcc', '/home/d', 'linux')]).toEqual(['~/.claude/plugins', '~', '/home/dx/symcc', '/src/symcc'])
  expect(tilde('C:\\Users\\d\\symcc', 'C:\\Users\\d', 'win32')).toBe('C:\\Users\\d\\symcc')
})

test("each copy updates the way it came: a copy its harness keeps with that harness's commands, from the home folder; a clone (OpenCode's link, Copilot CLI's marketplace folder, symcc.pluginPath) with git pull there; any other folder can't be", () => {
  const H = '/home/d'
  const at = (root: string, from: string): Copy => ({ root, from, version: '0.5.30', serve: '', webview: '' })
  const fs = memFs({ '/src/clone/.git/HEAD': '', '/src/worktree/.git': 'gitdir: /src/clone/.git/worktrees/w', '/src/plain/README.md': '' })
  const claude = ['claude plugin marketplace update symcc', 'claude plugin update symcc@symcc']
  const copilot = ['copilot plugin marketplace update symcc', 'copilot plugin update symcc@symcc']
  expect(updateSteps(at(`${H}/.claude/plugins/cache/symcc/symcc/0.5.30`, CLAUDE), {}, H, fs)).toEqual({ steps: claude, cwd: H })
  expect(updateSteps(at(`${H}/pinned`, CLAUDE), {}, H, fs)).toEqual({ steps: claude, cwd: H })
  expect(updateSteps(at(`${H}/.copilot/installed-plugins/symcc/symcc`, COPILOT), {}, H, fs)).toEqual({ steps: copilot, cwd: H })
  expect(updateSteps(at('/k/installed-plugins/symcc/symcc', COPILOT), { COPILOT_HOME: '/k' }, H, fs)).toEqual({ steps: copilot, cwd: H })
  expect(updateSteps(at(`${H}/.cache/opencode/npm/git-symcc-6d63880f6904/1795357073442/node_modules/symcc`, OPENCODE), {}, H, fs)).toEqual({ steps: ['opencode plugin update'], cwd: H })
  const pull = (cwd: string) => ({ steps: ['git pull --ff-only'], cwd })
  expect([updateSteps(at('/src/clone', OPENCODE), {}, H, fs), updateSteps(at('/src/clone', COPILOT), {}, H, fs), updateSteps(at('/src/worktree', SETTING), {}, H, fs)]).toEqual([pull('/src/clone'), pull('/src/clone'), pull('/src/worktree')])
  expect(updateSteps(at('/src/plain', SETTING), {}, H, fs)).toEqual({ why: "/src/plain is no git clone, so it can't be updated from here: update it the way you got it, or choose another symcc." })
})

test("symcc installs with each harness as website/guide/clients.md says (Copilot CLI's marketplace added only when Copilot doesn't know it yet), or as a clone in a folder", () => {
  const H = '/home/d'
  const knows = memFs({ [`${H}/.copilot/settings.json`]: JSON.stringify({ extraKnownMarketplaces: { symcc: { source: { source: 'github', repo: 'kourgeorge/symcc' } } } }) })
  const none = memFs({})
  expect(installSteps(CLAUDE, {}, H, none)).toEqual({ steps: ['claude plugin install symcc --marketplace kourgeorge/symcc'], cwd: H })
  expect(installSteps(COPILOT, {}, H, none)).toEqual({ steps: ['copilot plugin marketplace add kourgeorge/symcc', 'copilot plugin install symcc@symcc'], cwd: H })
  expect(installSteps(COPILOT, {}, H, knows)).toEqual({ steps: ['copilot plugin install symcc@symcc'], cwd: H })
  expect(installSteps(OPENCODE, {}, H, none)).toEqual({ steps: ['opencode plugin add github:kourgeorge/symcc'], cwd: H })
  expect(installSteps(SETTING, {}, H, none)).toBe(undefined)
  expect(cloneSteps('/src')).toEqual({ steps: ['git clone https://github.com/kourgeorge/symcc symcc'], cwd: '/src' })
})

test('the steps run through cmd.exe on Windows (Windows PowerShell 5 has no &&) and /bin/sh elsewhere, each once the one before worked', () => {
  const steps = ['copilot plugin marketplace update symcc', 'copilot plugin update symcc@symcc']
  const line = 'copilot plugin marketplace update symcc && copilot plugin update symcc@symcc'
  expect(shellLine(steps, 'win32')).toEqual({ shell: 'cmd.exe', args: ['/d', '/c'], line })
  expect([shellLine(steps, 'linux'), shellLine(steps, 'darwin')]).toEqual([
    { shell: '/bin/sh', args: ['-c'], line },
    { shell: '/bin/sh', args: ['-c'], line },
  ])
  expect(shellLine(['opencode plugin update'], 'linux').line).toBe('opencode plugin update')
  expect([notFound('linux'), notFound('win32')]).toEqual(['command not found', 'is not recognized as an internal or external command'])
})

test("a harness's command is on the PATH when a folder of it holds the command, on Windows with one of PATHEXT's endings and in any case of the variables' names", () => {
  const posixFs = memFs({ '/home/d/.local/bin/claude': '', '/usr/bin/git': '', '/opt/opencode/bin/opencode/README.md': '' })
  const env = { PATH: '/usr/bin:/home/d/.local/bin:/opt/opencode/bin' }
  expect(['claude', 'git', 'copilot', 'opencode'].map(c => onPath(c, env, 'linux', posixFs))).toEqual([true, true, false, false])
  expect(onPath('claude', {}, 'linux', posixFs)).toBe(false)
  const winFs = memFs({ 'C:\\Users\\d\\AppData\\Roaming\\npm\\copilot.cmd': '', 'C:\\Program Files\\nodejs\\opencode.cmd': '', 'C:\\tools\\claude': '' })
  const winEnv = { Path: 'C:\\Windows;C:\\Users\\d\\AppData\\Roaming\\npm;"C:\\Program Files\\nodejs";C:\\tools', PathExt: '.COM;.EXE;.BAT;.CMD' }
  expect(['copilot', 'opencode', 'claude'].map(c => onPath(c, winEnv, 'win32', winFs))).toEqual([true, true, false])
  expect(onPath('copilot', { PATH: 'C:\\Users\\d\\AppData\\Roaming\\npm' }, 'win32', winFs)).toBe(true)
})

test("the Set up view has the next step for each reason symcc can't run, as links to the extension's own commands (and the editor's Settings and Extensions view) beside the terminal commands", async () => {
  type Pkg = { contributes: { commands: { command: string }[]; viewsWelcome: { view: string; when: string; contents: string }[] } }
  const pkg = JSON.parse(await readFile(new URL('../extension/package.json', import.meta.url), 'utf8')) as Pkg
  const welcome = (kind: string) => pkg.contributes.viewsWelcome.find(v => v.view === 'symcc.setup' && v.when === `symcc.problem == ${kind}`)?.contents ?? ''
  const ours = new Set(pkg.contributes.commands.map(c => c.command))
  for (const kind of ['none', 'old', 'new', 'node', 'path', 'source']) {
    const links = [...welcome(kind).matchAll(/\]\(command:([\w.]+)/g)].map(m => m[1]!)
    expect(links.length).toBeGreaterThan(0)
    expect(links.filter(c => !ours.has(c) && c !== 'workbench.action.openSettings' && c !== 'workbench.extensions.search')).toEqual([])
  }
  expect([welcome('none'), welcome('old'), welcome('source')].map(t => [t.includes('(command:symcc.install)'), t.includes('(command:symcc.update)'), t.includes('(command:symcc.chooseSymcc)')])).toEqual([
    [true, false, false],
    [false, true, true],
    [true, false, true],
  ])
  expect(welcome('none')).toContain('claude plugin install symcc --marketplace kourgeorge/symcc')
  expect(welcome('old')).toContain('claude plugin marketplace update symcc && claude plugin update symcc@symcc')
  expect(['symcc.chooseSymcc', 'symcc.update', 'symcc.install', 'symcc.choosePlugin', 'symcc.findPlugin'].filter(c => !ours.has(c))).toEqual([])
})

test("symcc.safety.sandbox on, and a symcc from before the sandbox (its ready line says nothing of it): the owner is told the workers are not sandboxed, and how to update; nothing when the setting is off, or serve heard it", () => {
  const old = { version: '0.6.7' }
  expect(sandboxUnheard(true, old, CLAUDE)).toBe(
    "symcc.safety.sandbox is on, but symcc 0.6.7 from Claude Code is from before the sandbox: its workers' shell commands run without it. Update symcc: claude plugin marketplace update symcc && claude plugin update symcc@symcc.",
  )
  expect(sandboxUnheard(true, old, '')).toBe("symcc.safety.sandbox is on, but symcc 0.6.7 is from before the sandbox: its workers' shell commands run without it. Update symcc: install a newer symcc.")
  expect([sandboxUnheard(false, old, CLAUDE), sandboxUnheard(true, { version: '0.6.8', sandbox: true }, CLAUDE), sandboxUnheard(true, { version: '0.6.8', sandbox: false }, CLAUDE)]).toEqual([undefined, undefined, undefined])
})

test("a safety switch turned off, and a symcc from before the switches (its ready line has no safety): the owner is told it keeps them on, and how to update; nothing when every switch is on, or serve heard them", () => {
  const old = { version: '0.6.7' }
  expect(safetyUnheard(['checkCalls'], old, CLAUDE)).toBe(
    'symcc.safety.checkCalls is off, but symcc 0.6.7 from Claude Code is from before that switch and keeps it on. Update symcc: claude plugin marketplace update symcc && claude plugin update symcc@symcc.',
  )
  expect(safetyUnheard(['toolList', 'checkCalls', 'undoCheck'], old, '')).toBe(
    'symcc.safety.toolList, symcc.safety.checkCalls and symcc.safety.undoCheck are off, but symcc 0.6.7 is from before those switches and keeps them on. Update symcc: install a newer symcc.',
  )
  const heard = { version: '0.6.8', safety: { toolList: false, checkCalls: true, undoCheck: true } }
  expect([safetyUnheard([], old, CLAUDE), safetyUnheard(['toolList'], heard, CLAUDE)]).toEqual([undefined, undefined])
})

test("model providers of the owner's own or a Cursor API key, and a symcc from before them (its ready line has no models): the owner is told their models don't run, and how to update; nothing when neither is set, or serve takes them", () => {
  const old = { version: '0.6.9' }
  expect(modelsUnheard({ providers: true, cursorKey: false }, old, CLAUDE)).toBe(
    "You set model providers of your own (symcc.providers), but symcc 0.6.9 from Claude Code doesn't take model providers yet: its agents run only on their own models. Update symcc: claude plugin marketplace update symcc && claude plugin update symcc@symcc.",
  )
  expect(modelsUnheard({ providers: false, cursorKey: true }, old, '')).toBe(
    "You set a Cursor API key, but symcc 0.6.9 doesn't take that key yet: its Cursor agents use CURSOR_API_KEY or your saved Cursor login instead. Update symcc: install a newer symcc.",
  )
  expect(modelsUnheard({ providers: true, cursorKey: true }, old, OPENCODE)).toContain('You set model providers of your own (symcc.providers) and a Cursor API key, but symcc 0.6.9 from OpenCode')
  expect([modelsUnheard({ providers: false, cursorKey: false }, old, CLAUDE), modelsUnheard({ providers: true, cursorKey: true }, { version: '0.7.0', models: true }, CLAUDE)]).toEqual([undefined, undefined])
})

test('versions compare part by part; Node 22.13 or newer runs serve', () => {
  expect([compareVersions('0.5.10', '0.5.9'), compareVersions('1.0', '1.0.0'), compareVersions('0.5.41', '0.6.0')]).toEqual([1, 0, -1])
  expect([nodeFits('22.12.0'), nodeFits('22.13.0'), nodeFits('24.22.1'), nodeFits('20.19.0')]).toEqual([false, true, true, false])
})

test("in development the extension runs its own clone's builds", () => {
  const fs = memFs({ ...copyAt('/src/symcc', '0.5.41'), '/src/symcc/src/hosts/vscode/dist/engine.mjs': '' })
  expect(devCopy('/src/symcc/src/hosts/vscode/extension', 1, fs)).toEqual({ root: '/src/symcc', from: 'this clone (development)', version: '0.5.41', protocol: 1, serve: '/src/symcc/src/hosts/vscode/dist/engine.mjs', webview: '/src/symcc/src/hosts/vscode/extension/dist' })
  expect(devCopy('/elsewhere/a/b/c/d', 1, fs)).toBe(undefined)
})

test("the editor's ripgrep: Cursor's, then VS Code's", () => {
  const cursor = memFs({ '/app/node_modules/@cursor/ripgrep-linux-x64/bin/rg': '' })
  expect(editorRipgrep('/app', 'linux', 'x64', cursor)).toBe('/app/node_modules/@cursor/ripgrep-linux-x64/bin/rg')
  const code = memFs({ '/app/node_modules/@vscode/ripgrep-universal/bin/darwin-arm64/rg': '' })
  expect(editorRipgrep('/app', 'darwin', 'arm64', code)).toBe('/app/node_modules/@vscode/ripgrep-universal/bin/darwin-arm64/rg')
  expect(editorRipgrep('/app', 'linux', 'x64', memFs({}))).toBe(undefined)
})
