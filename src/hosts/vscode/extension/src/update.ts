// How the extension updates the symcc it runs and installs one: the commands for each copy and each harness (those
// https://kourgeorge.github.io/symcc/clients.html gives), the shell they run in on each platform, and whether a harness's command is on the PATH. The
// extension runs them where the owner sees them, in the terminal panel. No vscode here, so the host's tests
// (src/hosts/vscode/tests/find.spec.ts) run it.
import { posix, win32 } from 'node:path'
import { CLAUDE, COPILOT, OPENCODE, copilotKnowsSymcc, harnessKeeps, nodeFindFs, type Copy, type FindFs } from './find'

/** Commands that run one after another in folder `cwd`, each once the one before it worked. */
export type Steps = { steps: string[]; cwd: string }

/** symcc's repository on GitHub, which every harness installs from. */
export const REPO = 'kourgeorge/symcc'

/** The command each harness's steps run. */
export const COMMAND: Readonly<Record<string, string>> = { [CLAUDE]: 'claude', [COPILOT]: 'copilot', [OPENCODE]: 'opencode' }

/** How copy `c` is updated: its harness's own commands for a copy the harness keeps, git pull in a clone, or why it can't be from here. */
export function updateSteps(c: Copy, env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): Steps | { why: string } {
  if (harnessKeeps(c, env, home)) {
    if (c.from === CLAUDE) return { steps: ['claude plugin marketplace update symcc', 'claude plugin update symcc@symcc'], cwd: home }
    if (c.from === COPILOT) return { steps: ['copilot plugin marketplace update symcc', 'copilot plugin update symcc@symcc'], cwd: home }
    return { steps: ['opencode plugin update'], cwd: home }
  }
  if (fs.list(c.root).includes('.git')) return { steps: ['git pull --ff-only'], cwd: c.root }
  return { why: `${c.root} is no git clone, so it can't be updated from here: update it the way you got it, or choose another symcc.` }
}

/** How symcc is installed with harness `from`; Copilot CLI's marketplace is added only when Copilot doesn't know it yet. */
export function installSteps(from: string, env: Record<string, string | undefined>, home: string, fs: FindFs = nodeFindFs): Steps | undefined {
  if (from === CLAUDE) return { steps: [`claude plugin install symcc --marketplace ${REPO}`], cwd: home }
  if (from === COPILOT) return { steps: [...(copilotKnowsSymcc(env, home, fs) ? [] : [`copilot plugin marketplace add ${REPO}`]), 'copilot plugin install symcc@symcc'], cwd: home }
  if (from === OPENCODE) return { steps: [`opencode plugin add github:${REPO}`], cwd: home }
  return undefined
}

/** A clone of symcc in folder `parent`, as `parent`/symcc. */
export const cloneSteps = (parent: string): Steps => ({ steps: [`git clone https://github.com/${REPO} symcc`], cwd: parent })

/**
 * The shell that runs `steps` on `platform`, and its command line: cmd.exe on Windows, as Windows PowerShell 5 has no
 * && and may refuse npm's .ps1 shims; /bin/sh elsewhere, as the owner's own shell may have no && (nushell).
 */
export function shellLine(steps: readonly string[], platform: string): { shell: string; args: string[]; line: string } {
  const line = steps.join(' && ')
  return platform === 'win32' ? { shell: 'cmd.exe', args: ['/d', '/c'], line } : { shell: '/bin/sh', args: ['-c'], line }
}

/** What that shell says of a command it can't find on its PATH. */
export const notFound = (platform: string) => (platform === 'win32' ? 'is not recognized as an internal or external command' : 'command not found')

/** Whether `command` is in a folder on `env`'s PATH (on Windows with one of PATHEXT's endings). A hint: a terminal's PATH can have more. */
export function onPath(command: string, env: Record<string, string | undefined>, platform: string, fs: FindFs = nodeFindFs): boolean {
  const win = platform === 'win32'
  // Windows names its variables in any case (Path, PATHEXT)
  const get = (name: string) => (win ? Object.entries(env).find(([k]) => k.toUpperCase() === name)?.[1] : env[name]) ?? ''
  const ends = win ? (get('PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(e => e.toLowerCase()) : ['']
  const p = win ? win32 : posix
  return get('PATH')
    .split(p.delimiter)
    .map(d => d.replace(/"/g, ''))
    .filter(Boolean)
    .some(dir => ends.some(e => fs.isFile(p.join(dir, command + e))))
}
