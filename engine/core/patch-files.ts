// Reading a patch's file names (the "*** Add File: ", "*** Update File: ", "*** Delete File: " and "*** Move to: "
// lines), shared by the Copilot and OpenCode guards (T-1695), so both read a patch by one rule.
//
// Copilot's patch reader (native, like Codex's) splits lines on \n only and trims each line of every Unicode space
// (\v, \f, \u0085, \u00a0, \u2000-\u200a, \u3000, ...), and OpenCode's trims each line too, so the guards do the same:
// a JS regex's `.`, `^`/`$` and `\s` would stop at or miss some of those, and a header could hide behind one or end
// early at a \r.
const SPACE = '\\s\\u0085'
const LEAD_SPACE = new RegExp(`^[${SPACE}]+`)
const EDGE_SPACE = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g')
const HEADER = new RegExp(`^\\*\\*\\*[${SPACE}]*(?:(?:add|update|delete)[${SPACE}]+file|move[${SPACE}]+to)[${SPACE}]*:([^\\n]*)$`, 'i')
// Characters a header line may not hold: control characters but tab, line and paragraph separators, \u0085, and
// the byte order mark, since readers split or trim on them differently.
const ODD_CHAR = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029\ufeff]/

/** A patch's header lines: every \n-line that starts with "***" once its leading spaces are stripped. */
const patchHeaders = (text: string) => text.split('\n').filter(line => line.replace(LEAD_SPACE, '').startsWith('***'))

/** The files a patch's text adds, changes, deletes or moves to; lenient on spaces and case, so no header slips past. */
export function patchFiles(text: string): string[] {
  const out: string[] = []
  for (const line of patchHeaders(text)) {
    const m = HEADER.exec(line.replace(LEAD_SPACE, ''))
    const p = (m?.[1] ?? '').replace(EDGE_SPACE, '')
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

/** Whether a patch's text has a header line holding a character readers may read differently (see ODD_CHAR). */
export function patchOddHeader(text: string): boolean {
  return patchHeaders(text).some(line => ODD_CHAR.test(line))
}

/** The refusal of an agent's patch call with an odd character in a header line. */
export const patchOddText = "Refused: symcc can't read this patch's file names safely; remove control characters (like \\r) and odd line breaks from its '***' lines."
