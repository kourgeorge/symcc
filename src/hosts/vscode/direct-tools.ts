// The direct leader's read-only tools (T-1684): a chat model has no file tools of its own, so symcc hands it these
// three next to its own TOOLS(): read_file, list_dir and grep, all inside the project. No shell, no writes.
// Paths are relative to the project root (or absolute inside it); anything outside, and symcc's live files, is refused.
import type { Host } from '../../engine/engine'

/** A tool's definition, the same shape as ToolDef in agents.ts. */
export type DirectToolDef = { name: string; description: string; inputSchema: Record<string, unknown> }

/** What a tool answers: the text, or a one-line reason it refused (isError). */
export type DirectToolResult = { text: string; isError: boolean }

export const READ_MAX_LINES = 500
export const LIST_MAX_ENTRIES = 300
export const GREP_MAX_MATCHES = 100
export const GREP_MAX_FILES = 3000
export const MAX_ANSWER_BYTES = 40_000
const LINE_MAX_CHARS = 400
const SKIP_DIRS = new Set(['.git', 'node_modules'])

/** symcc's live files (they change all the time; the board, stats and doctor tools show them instead). */
export const LIVE_FILES = ['board.json', 'lead.json', 'events.jsonl', 'processes.json', 'slow.log'] as const

export const DIRECT_TOOL_DEFS: DirectToolDef[] = [
  {
    name: 'read_file',
    description: `Reads a text file inside the project, with line numbers. Shows at most ${READ_MAX_LINES} lines; use offset (first line, from 1) and limit to read on.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path, relative to the project root.' },
        offset: { type: 'integer', minimum: 1, description: 'First line to show (default 1).' },
        limit: { type: 'integer', minimum: 1, maximum: READ_MAX_LINES, description: `Lines to show (default and most ${READ_MAX_LINES}).` },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_dir',
    description: `Lists the entries of a folder inside the project (folders end with /). Shows at most ${LIST_MAX_ENTRIES}.`,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Folder path, relative to the project root ("." is the root).' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'grep',
    description: `Finds lines matching a regular expression in the files under a folder of the project. Shows at most ${GREP_MAX_MATCHES} matches as path:line: text.`,
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'A JavaScript regular expression.' },
        path: { type: 'string', description: 'Folder or file to search (default: the project root).' },
        glob: { type: 'string', description: 'Only files whose path matches, e.g. "*.ts" or "src/**/*.ts".' },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
]

const refuse = (text: string): DirectToolResult => ({ text, isError: true })
const ok = (text: string): DirectToolResult => ({ text: capBytes(text), isError: false })

function capBytes(text: string): string {
  if (text.length <= MAX_ANSWER_BYTES) return text
  return `${text.slice(0, MAX_ANSWER_BYTES)}\n[cut: the answer is over ${MAX_ANSWER_BYTES} characters]`
}

/** `root` with no trailing slash. */
const trimRoot = (root: string) => (root.length > 1 ? root.replace(/\/+$/, '') : root)

/**
 * The path `input` as a project-relative one ('' is the root), or a refusal. `..` pieces are folded first, so one that
 * stays inside is fine and one that leaves is refused.
 */
export function inside(root: string, input: string): { rel: string } | { refusal: string } {
  const base = trimRoot(root)
  const raw = input.trim() === '' ? '.' : input.trim()
  const full = raw.startsWith('/') ? raw : `${base}/${raw}`
  const parts: string[] = []
  for (const piece of full.split('/')) {
    if (piece === '' || piece === '.') continue
    if (piece === '..') {
      if (!parts.length) return { refusal: `Refused: ${input} is outside the project.` }
      parts.pop()
    } else parts.push(piece)
  }
  const rootParts = base.split('/').filter(Boolean)
  const same = rootParts.every((p, i) => parts[i] === p)
  if (!same) return { refusal: `Refused: ${input} is outside the project.` }
  const rel = parts.slice(rootParts.length)
  if (isLive(rel)) return { refusal: `Refused: ${rel.join('/')} is a symcc live file; use the board, stats and doctor tools.` }
  return { rel: rel.join('/') }
}

/** Whether the project-relative pieces name one of symcc's live files (.symcc/<file>). */
function isLive(rel: string[]): boolean {
  // Case-insensitive: macOS and Windows file systems ignore letter case.
  const low = rel.map(p => p.toLowerCase())
  const i = low.findIndex(p => p.startsWith('.') && p.length > 1 && p !== '.git')
  if (i < 0 || low.length !== i + 2) return false
  return low[i] === '.symcc' && (LIVE_FILES as readonly string[]).includes(low[i + 1] ?? '')
}

const join = (root: string, rel: string) => (rel ? `${trimRoot(root)}/${rel}` : trimRoot(root))

/** A link must not lead out of the project: its real path has to stay under the real root. */
async function linkRefusal(fs: Pick<Host['fs'], 'stat'>, root: string, rel: string, input: string): Promise<string | undefined> {
  try {
    const real = (await fs.stat(join(root, rel), { resolve: true })).realPath
    if (!real) return undefined
    const realRoot = (await fs.stat(trimRoot(root), { resolve: true })).realPath ?? trimRoot(root)
    if (real !== realRoot && !real.startsWith(`${realRoot}/`)) return `Refused: ${input} leads outside the project.`
  } catch {
    // a missing path is answered by the tool itself
  }
  return undefined
}

function str(args: unknown, key: string): string | undefined {
  const v = (args as Record<string, unknown> | null)?.[key]
  return typeof v === 'string' ? v : undefined
}

function int(args: unknown, key: string): number | undefined {
  const v = (args as Record<string, unknown> | null)?.[key]
  return typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : undefined
}

async function readFile(fs: Pick<Host['fs'], 'read' | 'stat'>, root: string, args: unknown): Promise<DirectToolResult> {
  const path = str(args, 'path')
  if (path === undefined) return refuse('Refused: read_file needs a path.')
  const at = inside(root, path)
  if ('refusal' in at) return refuse(at.refusal)
  const link = await linkRefusal(fs, root, at.rel, path)
  if (link) return refuse(link)
  let text: string
  try {
    const st = await fs.stat(join(root, at.rel))
    if (st.kind !== 'file') return refuse(`Refused: ${path} is not a file.`)
    text = await fs.read(join(root, at.rel))
  } catch {
    return refuse(`Can't read ${path}: no such file.`)
  }
  if (text.includes('\0')) return refuse(`Refused: ${path} is not a text file.`)
  const lines = text.split('\n')
  const offset = Math.max(1, int(args, 'offset') ?? 1)
  const limit = Math.min(READ_MAX_LINES, Math.max(1, int(args, 'limit') ?? READ_MAX_LINES))
  const shown = lines.slice(offset - 1, offset - 1 + limit)
  if (!shown.length) return ok(`(${path} has ${lines.length} lines; nothing at line ${offset})`)
  const body = shown.map((l, i) => `${offset + i}\t${l.length > LINE_MAX_CHARS ? `${l.slice(0, LINE_MAX_CHARS)}…` : l}`).join('\n')
  const end = offset - 1 + shown.length
  return ok(end < lines.length ? `${body}\n[lines ${offset}-${end} of ${lines.length}; use offset ${end + 1} to read on]` : body)
}

async function listDir(fs: Pick<Host['fs'], 'list' | 'stat'>, root: string, args: unknown): Promise<DirectToolResult> {
  const path = str(args, 'path') ?? '.'
  const at = inside(root, path)
  if ('refusal' in at) return refuse(at.refusal)
  const link = await linkRefusal(fs, root, at.rel, path)
  if (link) return refuse(link)
  let entries
  try {
    entries = await fs.list(join(root, at.rel))
  } catch {
    return refuse(`Can't list ${path}: no such folder.`)
  }
  const names = entries
    .filter(e => !isLive([...at.rel.split('/').filter(Boolean), e.name]))
    .map(e => (e.kind === 'dir' ? `${e.name}/` : e.name))
    .sort()
  const shown = names.slice(0, LIST_MAX_ENTRIES)
  const more = names.length > shown.length ? `\n[${names.length - shown.length} more entries not shown]` : ''
  return ok(shown.length ? shown.join('\n') + more : '(empty folder)')
}

/** A glob ("*.ts", "src/**\/*.ts") as a test on a project-relative path; one with no "/" tests the file name. */
function globTest(glob: string): (rel: string) => boolean {
  const g = glob.trim()
  let src = ''
  for (let i = 0; i < g.length; i++) {
    const c = g[i] ?? ''
    if (c === '*' && g[i + 1] === '*') {
      i++
      if (g[i + 1] === '/') {
        i++
        src += '(?:.*/)?'
      } else src += '.*'
    } else if (c === '*') src += '[^/]*'
    else if (c === '?') src += '[^/]'
    else src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  const re = new RegExp(`^${src}$`)
  return g.includes('/') ? rel => re.test(rel) : rel => re.test(rel.slice(rel.lastIndexOf('/') + 1))
}

async function grep(fs: Pick<Host['fs'], 'read' | 'list' | 'stat'>, root: string, args: unknown): Promise<DirectToolResult> {
  const pattern = str(args, 'pattern')
  if (!pattern) return refuse('Refused: grep needs a pattern.')
  let re: RegExp
  try {
    re = new RegExp(pattern)
  } catch {
    return refuse(`Refused: ${pattern} is not a valid regular expression.`)
  }
  const path = str(args, 'path') ?? '.'
  const at = inside(root, path)
  if ('refusal' in at) return refuse(at.refusal)
  const link = await linkRefusal(fs, root, at.rel, path)
  if (link) return refuse(link)
  const glob = str(args, 'glob')
  let wanted: (rel: string) => boolean
  try {
    wanted = glob ? globTest(glob) : () => true
  } catch {
    return refuse(`Refused: ${glob} is not a valid glob.`)
  }
  const out: string[] = []
  let files = 0
  let capped = ''
  const scanFile = async (rel: string) => {
    if (!wanted(rel)) return
    files++
    let text: string
    try {
      text = await fs.read(join(root, rel))
    } catch {
      return
    }
    if (text.includes('\0')) return
    const lines = text.split('\n')
    for (let i = 0; i < lines.length && !capped; i++) {
      const line = lines[i] ?? ''
      if (!re.test(line)) continue
      const l = line.length > LINE_MAX_CHARS ? `${line.slice(0, LINE_MAX_CHARS)}…` : line
      out.push(`${rel}:${i + 1}: ${l}`)
      if (out.length >= GREP_MAX_MATCHES) capped = `[stopped at ${GREP_MAX_MATCHES} matches]`
    }
  }
  const walk = async (rel: string) => {
    let entries
    try {
      entries = await fs.list(join(root, rel))
    } catch {
      return
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (capped) return
      if (files >= GREP_MAX_FILES) {
        capped = `[stopped after ${GREP_MAX_FILES} files]`
        return
      }
      const child = rel ? `${rel}/${e.name}` : e.name
      if (e.isLink || isLive(child.split('/'))) continue
      if (e.kind === 'dir') {
        if (!SKIP_DIRS.has(e.name)) await walk(child)
      } else if (e.kind === 'file') await scanFile(child)
    }
  }
  let start
  try {
    start = await fs.stat(join(root, at.rel))
  } catch {
    return refuse(`Can't search ${path}: no such file or folder.`)
  }
  if (start.kind === 'dir') await walk(at.rel)
  else await scanFile(at.rel)
  if (!out.length) return ok(capped || '(no matches)')
  return ok(capped ? `${out.join('\n')}\n${capped}` : out.join('\n'))
}

/** Runs the direct tool `name` on the project at `root`; undefined when `name` is not one of these three. */
export async function runDirectTool(
  fs: Pick<Host['fs'], 'read' | 'list' | 'stat'>,
  root: string,
  name: string,
  args: unknown,
): Promise<DirectToolResult | undefined> {
  if (name === 'read_file') return readFile(fs, root, args)
  if (name === 'list_dir') return listDir(fs, root, args)
  if (name === 'grep') return grep(fs, root, args)
  return undefined
}
