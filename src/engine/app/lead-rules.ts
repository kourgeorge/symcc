// T-2052: the lead's rules tool. It lists and changes the board folder's .<name>/lead.md (the rules the owner confirmed,
// in three parts; see core/lead-rules.ts) and keeps every change as one JSON line in .<name>/lead-rules-history.jsonl.
// The lead changes rules only on the owner's word or an org-reflection proposal the owner applied.
import { leadRuleAdd, leadRuleRemove, leadRuleReplace, leadRulesFile, leadRulesHistoryFile, leadRulesHistoryText, leadRulesList, type LeadRulesChange } from '../core/lead-rules'
import { leadRulesLive, type LeadRulesLive } from '../core/live-lead-rules'
import { localOffset } from '../core/days'
import type { Host } from '../host'
import { S, updateView } from './state'
import { now, oneAtATime, path, safeWrite } from './store'

/** What the lead's rules tool gets (see TOOLS in tools.ts). */
export type LeadRulesInput = { action?: unknown; text?: unknown; part?: unknown; which?: unknown; by?: unknown; reason?: unknown; limit?: unknown }

/** The file's text (null when it is missing); `problem` says why a file that is there can't be read. */
async function readFile(host: Host, rel: string): Promise<{ text: string | null; problem?: string }> {
  const file = path(rel)
  try {
    return { text: String(await host.fs.read(file)) }
  } catch (e) {
    const code = (e as { code?: unknown })?.code
    const missing = code === 'ENOENT' || code === 'ENOTDIR' || (!code && !(await Promise.resolve().then(() => host.fs.exists(file)).catch(() => true)))
    return missing ? { text: null } : { text: null, problem: String((e as Error)?.message || e || 'read failed').slice(0, 200) }
  }
}

/** The reason given, as one short line ('' for none). */
const reasonOf = (r: unknown) => (typeof r === 'string' ? r.replace(/\s+/g, ' ').trim().slice(0, 300) : '')

/** Appends `c` to the history file (read and written whole, one save at a time); the answer's note when that failed, else ''. */
async function keepChange(host: Host, c: LeadRulesChange): Promise<string> {
  const rel = leadRulesHistoryFile(S.N.dir)
  return oneAtATime(rel, async () => {
    const h = await readFile(host, rel)
    // a history file that is there but can't be read is never written over
    if (h.problem) return ` (not kept in ${rel}: it can't be read: ${h.problem})`
    const old = String(h.text ?? '')
    const text = `${old && !old.endsWith('\n') ? `${old}\n` : old}${JSON.stringify(c)}\n`
    try {
      await safeWrite(host, path(rel), text, "the lead rules' history")
      return ''
    } catch (e) {
      return ` (not kept in ${rel}: ${String((e as Error)?.message || e).slice(0, 200)})`
    }
  })
}

/**
 * T-2053: the Live tab's Lead rules section (core/live-lead-rules.ts) from the two files as they are now; a file
 * that is missing or can't be read counts as empty. Every board draws it from the view's `lead_rules` (publish puts it there).
 */
export async function leadRulesNow(host: Host, nowMs = Date.now()): Promise<LeadRulesLive> {
  const rules = await readFile(host, leadRulesFile(S.N.dir)).catch(() => ({ text: null }))
  const history = await readFile(host, leadRulesHistoryFile(S.N.dir)).catch(() => ({ text: null }))
  return leadRulesLive(rules.text, history.text, localOffset(nowMs))
}

/**
 * The lead's rules tool. list (the default): every rule numbered, under its part; add: `text` at the end of part
 * `part` (refused when it has the same words as a rule there); remove: the rule `which` names (its number or text); replace: `by`
 * in the place of the rule `which` names (with `part`, moved to the end of that part); history: the latest `limit`
 * changes, newest first. Each change writes one history line with the optional `reason`.
 */
export async function leadRulesTool(host: Host, a: LeadRulesInput): Promise<string> {
  if (!S.root) return 'No project folder yet.'
  const file = leadRulesFile(S.N.dir)
  const action = typeof a.action === 'string' && a.action.trim() ? a.action.trim().toLowerCase() : 'list'
  if (action === 'history') {
    const rel = leadRulesHistoryFile(S.N.dir)
    const h = await readFile(host, rel)
    if (h.problem) return `${rel} can't be read (${h.problem}).`
    const n = Number(a.limit)
    return leadRulesHistoryText(h.text, rel, Number.isFinite(n) && n >= 1 ? Math.floor(n) : 20)
  }
  if (action === 'list') {
    const r = await readFile(host, file)
    return r.problem ? `${file} can't be read (${r.problem}): no rules shown; fix it first.` : leadRulesList(r.text, file)
  }
  if (!['add', 'remove', 'replace'].includes(action)) throw new Error(`action must be list, add, remove, replace or history (got ${JSON.stringify(a.action)})`)
  const reason = reasonOf(a.reason)
  const change = await oneAtATime(file, async (): Promise<string | LeadRulesChange> => {
    const r = await readFile(host, file)
    if (r.problem) return `Nothing changed: ${file} can't be read (${r.problem}); fix it first.`
    const save = (text: string) => safeWrite(host, path(file), text, "the lead's rules")
    const at = now()
    const why = reason ? { reason } : {}
    if (action === 'add') {
      const x = leadRuleAdd(r.text, a.part, a.text)
      if (!x.text) return `Not added: ${x.why}.`
      await save(x.text)
      return { at, action: 'add', part: x.part!, new: x.added!, ...why }
    }
    if (a.which === undefined || a.which === null || a.which === '') throw new Error(`${action} needs which: the rule's number (see action list) or its text`)
    if (action === 'remove') {
      const x = leadRuleRemove(r.text, a.which)
      if (!x.text) return `Nothing removed: ${x.why}.`
      await save(x.text)
      return { at, action: 'remove', part: x.removed!.part, old: x.removed!.text, ...why }
    }
    const x = leadRuleReplace(r.text, a.which, a.by ?? a.text, a.part)
    if (!x.text) return `Not replaced: ${x.why}.`
    await save(x.text)
    return { at, action: 'replace', part: x.part!, ...(x.part !== x.old!.part ? { from: x.old!.part } : {}), old: x.old!.text, new: x.now!, ...why }
  })
  if (typeof change === 'string') return change
  const kept = await keepChange(host, change)
  // T-2053: every board's Lead rules section shows the change now
  const lead_rules = await leadRulesNow(host).catch(() => undefined)
  if (lead_rules) await updateView(host, v => ({ ...v, lead_rules }) as typeof v)
  const said =
    change.action === 'add' ? `Added to ${file} under "${change.part}": "${change.new}".`
    : change.action === 'remove' ? `Removed from ${file} ("${change.part}"): "${change.old}".`
    : `Replaced in ${file}: "${change.old}" is now "${change.new}"${change.from ? `, moved from "${change.from}" to "${change.part}"` : ` under "${change.part}"`}.`
  return `${said}${kept}`
}
