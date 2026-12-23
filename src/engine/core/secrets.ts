// T-1884: the general secret filter (moved out of core/org-mem.ts): text that looks like a secret, and that text with those parts hidden. Pure, no imports.
/**
 * Text that looks like a secret: a key=value with a secret-ish name, a known token prefix, or a private key (long random tokens: see longToken).
 * T-1584: the key=value's secret word may be one part of a longer name joined by "_", "." or "-", with parts in front
 * (DB_PASSWORD=, CURSOR_API_KEY=, AWS_SECRET_ACCESS_KEY=, my.db.password:) or after it (SECRET_KEY_BASE=, TOKEN_FILE=;
 * token_count: 5 is hidden too), so the secret word only needs no letter or digit right before it. $1 is the secret word,
 * the parts after it and the "=" or ":"; the parts in front stay outside the match. The secret word must be a whole part,
 * so input_tokens: 100, max_tokens=4096 and "1.2M tokens" stay.
 */
const SECRET = [
  /(?<![A-Za-z0-9])((?:password|passwd|pwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key)(?:[_.-][A-Za-z0-9]+)*\b\s*[:=]\s*)\S+/i,
  /\b(?:sk-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})/,
  /-----BEGIN [A-Z ]*KEY-----/,
]

/** A file or folder name made of short words: "word-word-word", maybe with an ".ext" (e.g. research-a-short-notice.md). */
const NAME_LIKE = /^[A-Za-z0-9]{1,24}(?:[-_.][A-Za-z0-9]{1,24})+$/

/**
 * Whether word `w` looks like a long random token (a key or password): 32 or more characters of letters and digits
 * mixed, with no path or name separators. A path (has "/") or a hyphenated name (NAME_LIKE) is not one.
 */
function longToken(w: string): boolean {
  const s = w.replace(/^[`'"([{<]+|[`'")\]}>.,;:!?]+$/g, '')
  if (s.length < 32 || s.includes('/') || NAME_LIKE.test(s)) return false
  return /^[A-Za-z0-9+=_-]+$/.test(s) && /[A-Za-z]/.test(s) && /\d/.test(s)
}

/** Whether `s` looks like it holds a secret (see SECRET and longToken). */
export const looksSecret = (s: string): boolean => SECRET.some(r => r.test(s)) || s.split(/\s+/).some(longToken)

/**
 * `s` with every secret-looking part (see looksSecret) put as "[hidden]": a key=value's value, a known token, a long random word,
 * and the user and password of an address (postgres://app:pass@db -> postgres://[hidden]@db; the last "@" before a "/" or space ends them).
 * With `longTokens: false` long random words (longToken) stay, for text that rightly holds 40-character commit ids (commit messages).
 */
export function hideSecrets(s: string, o: { longTokens?: boolean } = {}): string {
  let out = s.replace(/-----BEGIN [A-Z ]*KEY-----[\s\S]*/g, '[hidden]')
  out = out.replace(/(:\/\/)[^\s/]+@/g, '$1[hidden]@')
  out = out.replace(new RegExp(SECRET[0]!.source, 'gi'), '$1[hidden]')
  out = out.replace(new RegExp(SECRET[1]!.source, 'g'), '[hidden]')
  if (o.longTokens === false) return out
  return out
    .split(/(\s+)/)
    .map(w => (longToken(w) ? '[hidden]' : w))
    .join('')
}
