// Small helpers shared by the other modules in core/. Not re-exported from board.ts.
/** Reads `{ session, <key> }` JSON: the session a string, the number finite; null if it isn't that. */
export function parseStamp<K extends string>(text: string | null, key: K, emptyOk: boolean): ({ session: string } & Record<K, number>) | null {
  try {
    const l = JSON.parse(text ?? '') as Record<string, unknown>
    const n = l[key]
    if (typeof l.session !== 'string' || (!emptyOk && !l.session) || !isNum(n)) return null
    return { session: l.session, [key]: n } as { session: string } & Record<K, number>
  } catch {
    return null
  }
}

// eslint-disable-next-line no-control-regex
export const clean = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n)

/** A path made safe to show: control characters (newlines, terminal escapes) become "?". A name may hold any character but NUL. */
// eslint-disable-next-line no-control-regex
export const shownPath = (p: string) => p.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?')

export const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A list as words: "a", "a and b", "a, b and c"; `last` is the word before the last item ("or"). '' for none. */
export const joinWords = (xs: readonly string[], last = 'and') => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}` : (xs[0] ?? ''))

/** Each item in double quotes, for joinWords: ["a", "b"] → ['"a"', '"b"']. */
export const quoted = (xs: readonly string[]) => xs.map(x => `"${x}"`)

/** `s` as one word for a POSIX shell: in single quotes, where the shell takes every character as it is; each ' written as '\''. */
export const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** `s` as one word for a POSIX shell (sh, bash, zsh): as it is when it holds only plain characters (and starts with no =, which zsh reads as a program's path), else shQuote. */
export const shellQuote = (s: string): string => (/^[\w./:@%+,-][\w./:@%+,=-]*$/.test(s) ? s : shQuote(s))

/** `s` cut to `n` characters, ending with "…" when cut. */
export const ellipsis = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`)

/** "1 task", "2 tasks"; `many` for words that don't just add an s ("tries"). */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A task id's number ("T-12" → 12; 0 when there is none), for ordering. */
export const num = (id: string) => Number(id.replace(/\D/g, '')) || 0

/**
 * A file's front matter (the lines between the opening and closing `---`) and the body after it.
 * `lines` is null when the file has no front matter; then the body is the whole text.
 */
export function splitFrontMatter(text: string): { lines: string[] | null; body: string } {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?/.exec(text)
  return m ? { lines: m[1]!.split('\n'), body: text.slice(m[0].length) } : { lines: null, body: text }
}

/** A front matter `key: value` line as its lowercased key and trimmed value, or null for other lines. */
export function frontMatterLine(line: string): { key: string; value: string } | null {
  const kv = /^\s*([a-z_]+)\s*:\s*(.*?)\s*$/i.exec(line)
  return kv ? { key: kv[1]!.toLowerCase(), value: kv[2]! } : null
}

/** Whether `x` is a plain object (not null, not an array). */
export const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
/** Whether `x` is a finite number. */
export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** `text` read as a JSON object, or null when it isn't one. */
export const jsonObj = (text: string | null | undefined): Record<string, unknown> | null => {
  try {
    const raw = JSON.parse(String(text ?? ''))
    return isObj(raw) ? raw : null
  } catch {
    return null
  }
}
