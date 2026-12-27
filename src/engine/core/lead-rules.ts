// T-2051 (was T-2015's owner.md): the lead's rules (<board folder>/.<name>/lead.md), the rules the owner confirmed, in
// three parts: "Decide on your own", "Always ask" and "How to work". Only the lead gets it, at the end of its guide
// (app/symcc.ts leadGuideText); workers, checkers and scouts don't. T-2052: the lead changes it only with its rules tool
// (app/lead-rules.ts; the pure parts below: leadRulesOf, leadRuleAdd, leadRuleRemove, leadRuleReplace), and every
// change is one JSON line in <board folder>/.<name>/lead-rules-history.jsonl.
import { sameLesson } from './org-mem'
import { looksSecret } from './secrets'

/** The most of the file's text that goes into the lead's guide; a longer file is cut with a note saying so. */
export const LEAD_RULES_MAX_CHARS = 4000

/** The file's three headings, in order. */
export const LEAD_RULES_PARTS = ['Decide on your own', 'Always ask', 'How to work'] as const

/** The rules' path, relative to the board folder. */
export const leadRulesFile = (dir: string) => `${dir}/lead.md`

/** The section heading, naming the file and what each of its three parts means. */
export const leadRulesHeading = (dir: string) =>
  `### Your rules (from ${leadRulesFile(dir)}; the owner confirmed each. "Decide on your own": do it without asking, as if the owner had already answered, and tell the owner in one line which rule you used. "Always ask": never decide it alone, even in auto mode or where this guide says you may decide. "How to work": habits for talking, planning and writing)`

/** The note that ends cut rules. */
export const leadRulesCutNote = (dir: string) => `(cut: the rest is in ${leadRulesFile(dir)})`

/** The guide's section for the rules' text: the heading, then the text (cut at LEAD_RULES_MAX_CHARS, with a note); '' for no or empty text. */
export function leadRulesSection(text: string | null | undefined, dir: string): string {
  const body = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!body) return ''
  let shown = body
  if (body.length > LEAD_RULES_MAX_CHARS) {
    let cut = body.slice(0, LEAD_RULES_MAX_CHARS)
    // end on a whole line when one ends in the last half, and never split an emoji's two halves
    const line = cut.lastIndexOf('\n')
    if (line > LEAD_RULES_MAX_CHARS / 2) cut = cut.slice(0, line)
    else if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
    shown = `${cut.replace(/\s+$/, '')}\n${leadRulesCutNote(dir)}`
  }
  return `${leadRulesHeading(dir)}\n\n${shown}`
}

// ---------------- T-2052: reading and changing the rules (the lead's rules tool) ----------------

/** One of the three parts. */
export type LeadRulesPart = (typeof LEAD_RULES_PARTS)[number]

/** A rule in the file: its number (1, 2, … across the parts, in the file's order), its part, its text, and its lines [start, end). */
export type LeadRule = { n: number; part: LeadRulesPart; text: string; start: number; end: number }

/** The history file's path, relative to the board folder. */
export const leadRulesHistoryFile = (dir: string) => `${dir}/lead-rules-history.jsonl`

/** One line of the history file: when, which action, the part (for a move, `from` is the old one), the old and new text, and why. */
export type LeadRulesChange = { at: string; action: 'add' | 'remove' | 'replace'; part: LeadRulesPart; from?: LeadRulesPart; old?: string; new?: string; reason?: string }

/** The part `s` names (any letter case, a trailing ":" or "#" left out; also "decide", "ask", "how"); null for none. */
export function leadRulesPartOf(s: unknown): LeadRulesPart | null {
  const w = String(s ?? '').replace(/^#+\s*/, '').replace(/[:\s]+$/, '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (!w) return null
  const short: Record<string, LeadRulesPart> = { decide: 'Decide on your own', ask: 'Always ask', how: 'How to work' }
  return LEAD_RULES_PARTS.find(p => p.toLowerCase() === w) ?? short[w] ?? null
}

/** The rules' text as lines (no BOM, \n line ends; '' gives none). */
const linesOf = (text: string | null | undefined): string[] => {
  const t = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  return t ? t.split('\n') : []
}

const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/
const BULLET = /^\s*(?:[-*•+]|\d+[.)])\s+(.*\S)\s*$/

/**
 * The rules in the file, numbered in its order: under one of the three headings, each list line ("- ...", "1. ...")
 * is a rule, with the indented lines after it; any other line there is a rule of its own. Lines before the first
 * heading and under any other heading are not rules (they are kept as they are).
 */
export function leadRulesOf(text: string | null | undefined): LeadRule[] {
  const lines = linesOf(text)
  const out: LeadRule[] = []
  let part: LeadRulesPart | null = null
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const h = HEADING.exec(l)
    if (h) {
      part = leadRulesPartOf(h[1])
      continue
    }
    if (!part || !l.trim()) continue
    const last = out.at(-1)
    // an indented line right after a rule goes on with it
    if (last && last.end === i && /^\s+\S/.test(l) && !BULLET.test(l)) {
      last.text = `${last.text} ${l.trim()}`
      last.end = i + 1
      continue
    }
    const b = BULLET.exec(l)
    out.push({ n: out.length + 1, part, text: (b ? b[1]! : l).trim(), start: i, end: i + 1 })
  }
  return out
}

/** The rule `which` names: its number, else its text (the same words, else the one rule containing it or near-matching it). */
export function leadRuleFind(rules: LeadRule[], which: unknown): { rule?: LeadRule; why?: string } {
  const w = String(which ?? '').trim()
  if (!w) return { why: 'which is empty: give the rule\'s number (see action list) or its text' }
  if (/^#?\d+$/.test(w)) {
    const r = rules.find(x => x.n === Number(w.replace('#', '')))
    return r ? { rule: r } : { why: `there is no rule ${w} (${rules.length ? `the rules are 1-${rules.length}` : 'there are no rules yet'})` }
  }
  const plain = (s: string) => s.toLowerCase().replace(/^[-*•\s]+/, '').replace(/\s+/g, ' ').trim()
  const same = rules.filter(x => plain(x.text) === plain(w))
  if (same.length === 1) return { rule: same[0] }
  const near = same.length ? same : rules.filter(x => plain(x.text).includes(plain(w)) || sameLesson(x.text, w))
  if (near.length === 1) return { rule: near[0] }
  if (near.length > 1) return { why: `"${w}" matches rules ${near.map(x => x.n).join(', ')}: give the number` }
  return { why: `no rule matches "${w}" (see action list for the numbers)` }
}

/** A new rule's text, cleaned (one line, no list mark), or why it can't be one. */
function cleanRule(s: unknown): { text?: string; why?: string } {
  const t = String(s ?? '').replace(/\s+/g, ' ').replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, '').trim()
  if (!t) return { why: 'the rule is empty' }
  if (HEADING.test(t)) return { why: 'a rule can\'t be a heading' }
  if (looksSecret(t)) return { why: 'the rule looks like a secret' }
  return { text: t }
}

/** The words of `s`, lower case, for comparing (case, spacing and punctuation left out; a text with no letters or digits stays as it is). */
const ruleWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || s.trim().toLowerCase()

/**
 * T-2070: the rule already there (in any part, other than `but`) with the same words as `text`. A longer or narrower
 * rule ("… on a security task", "but decide it when …") is not a repeat, so the lead can save exceptions.
 */
const repeatOf = (rules: LeadRule[], text: string, but?: LeadRule) => rules.find(x => x !== but && ruleWords(x.text) === ruleWords(text))

/** `lines` with `line` (a rule) added at the end of part `part` (the part's heading is added, in the three parts' order, when it is missing). */
function insertRule(lines: string[], part: LeadRulesPart, line: string): string[] {
  const out = [...lines]
  const heads = out.map((l, i) => ({ i, h: HEADING.exec(l) })).filter(x => x.h).map(x => ({ i: x.i, part: leadRulesPartOf(x.h![1]) }))
  const at = heads.find(x => x.part === part)
  if (at) {
    const next = heads.find(x => x.i > at.i)?.i ?? out.length
    // after the part's last non-empty line
    let end = next
    while (end > at.i + 1 && !out[end - 1]!.trim()) end--
    out.splice(end, 0, line)
    return out
  }
  // the heading goes before the first later part's heading, else at the end
  const later = LEAD_RULES_PARTS.slice(LEAD_RULES_PARTS.indexOf(part) + 1)
  const before = heads.find(x => x.part && later.includes(x.part))
  const block = [`## ${part}`, line, '']
  if (before) {
    out.splice(before.i, 0, ...block)
    return out
  }
  while (out.length && !out.at(-1)!.trim()) out.pop()
  return [...out, ...(out.length ? [''] : []), ...block]
}

/** The file's text made from `lines`, ending with one newline. */
const textOf = (lines: string[]) => `${lines.join('\n').replace(/\s+$/, '')}\n`

/** add: `rule` at the end of part `part`; refused when it is empty, looks secret, or has the same words as a rule there (in any part). */
export function leadRuleAdd(text: string | null | undefined, part: unknown, rule: unknown): { text?: string; added?: string; part?: LeadRulesPart; why?: string } {
  const p = leadRulesPartOf(part)
  if (!p) return { why: `part must be one of ${LEAD_RULES_PARTS.map(x => `"${x}"`).join(', ')}` }
  const c = cleanRule(rule)
  if (!c.text) return { why: c.why }
  const rules = leadRulesOf(text)
  const twin = repeatOf(rules, c.text)
  if (twin) return { why: `it repeats rule ${twin.n} [${twin.part}]: "${twin.text}" (use replace to change that rule)` }
  return { text: textOf(insertRule(linesOf(text), p, `- ${c.text}`)), added: c.text, part: p }
}

/** remove: takes out the rule `which` names (its number or text), with its lines. */
export function leadRuleRemove(text: string | null | undefined, which: unknown): { text?: string; removed?: LeadRule; why?: string } {
  const f = leadRuleFind(leadRulesOf(text), which)
  if (!f.rule) return { why: f.why }
  const lines = linesOf(text)
  lines.splice(f.rule.start, f.rule.end - f.rule.start)
  return { text: textOf(lines), removed: f.rule }
}

/** replace: `by` in the place of the rule `which` names; with `part` another than its own, it moves to the end of that part. Refused when `by` has the same words as another rule. */
export function leadRuleReplace(text: string | null | undefined, which: unknown, by: unknown, part?: unknown): { text?: string; old?: LeadRule; now?: string; part?: LeadRulesPart; why?: string } {
  const rules = leadRulesOf(text)
  const f = leadRuleFind(rules, which)
  if (!f.rule) return { why: f.why }
  const old = f.rule
  const p = part === undefined || part === null || part === '' ? old.part : leadRulesPartOf(part)
  if (!p) return { why: `part must be one of ${LEAD_RULES_PARTS.map(x => `"${x}"`).join(', ')}` }
  const c = by === undefined || by === null || by === '' ? { text: old.text } : cleanRule(by)
  if (!c.text) return { why: c.why }
  if (c.text === old.text && p === old.part) return { why: `rule ${old.n} already says that, under "${p}"` }
  const twin = repeatOf(rules, c.text, old)
  if (twin) return { why: `the new text repeats rule ${twin.n} [${twin.part}]: "${twin.text}"` }
  const lines = linesOf(text)
  if (p === old.part) {
    const mark = /^\s*(?:[-*•+]|\d+[.)])\s+/.exec(lines[old.start]!)?.[0] ?? '- '
    lines.splice(old.start, old.end - old.start, `${mark}${c.text}`)
    return { text: textOf(lines), old, now: c.text, part: p }
  }
  lines.splice(old.start, old.end - old.start)
  return { text: textOf(insertRule(lines, p, `- ${c.text}`)), old, now: c.text, part: p }
}

/** The rules as the tool's list shows them: each part's heading with its rules numbered ("  3. text"), "(none)" for an empty part. */
export function leadRulesList(text: string | null | undefined, file: string): string {
  const rules = leadRulesOf(text)
  if (!rules.length) return `${file} has no rules yet. Add one with action add (text and part: ${LEAD_RULES_PARTS.join(' / ')}).`
  const out = [`${rules.length} rule${rules.length === 1 ? '' : 's'} in ${file}:`]
  for (const p of LEAD_RULES_PARTS) {
    const mine = rules.filter(r => r.part === p)
    out.push('', `${p}:`, ...(mine.length ? mine.map(r => `  ${r.n}. ${r.text}`) : ['  (none)']))
  }
  const size = String(text ?? '').trim().length
  if (size > LEAD_RULES_MAX_CHARS) out.push('', `The file is ${size} characters: your guide shows only the first ${LEAD_RULES_MAX_CHARS}. Remove or shorten rules.`)
  return out.join('\n')
}

/** The history file's changes, oldest first (lines that aren't a change are skipped). */
export function leadRulesChanges(text: string | null | undefined): LeadRulesChange[] {
  const out: LeadRulesChange[] = []
  for (const l of linesOf(text)) {
    if (!l.trim()) continue
    try {
      const c = JSON.parse(l) as LeadRulesChange
      if (c && typeof c === 'object' && typeof c.at === 'string' && typeof c.action === 'string') out.push(c)
    } catch {
      // a broken line is skipped
    }
  }
  return out
}

/** The latest `limit` changes, newest first, one or two lines each; `file` is the history file's path. */
export function leadRulesHistoryText(text: string | null | undefined, file: string, limit = 20): string {
  const all = leadRulesChanges(text)
  if (!all.length) return `No rule changes yet (${file} is empty or missing).`
  const shown = all.slice(-Math.max(1, limit)).reverse()
  const q = (s?: string) => `"${s ?? ''}"`
  const lines = shown.map(c => {
    const when = c.at.slice(0, 16).replace('T', ' ')
    const where = c.from && c.from !== c.part ? `[${c.from} → ${c.part}]` : `[${c.part}]`
    const what = c.action === 'add' ? q(c.new) : c.action === 'remove' ? q(c.old) : `${q(c.old)} → ${q(c.new)}`
    return `${when} UTC ${c.action} ${where} ${what}${c.reason ? ` (reason: ${c.reason})` : ''}`
  })
  return [`The latest ${shown.length} of ${all.length} rule change${all.length === 1 ? '' : 's'}, newest first (${file}):`, ...lines].join('\n')
}
