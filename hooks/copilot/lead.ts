// host.lead for GitHub Copilot CLI (T-957): the lead is the Copilot session the extension joined (the owner's own
// chat). A board update is a session.send into it with source "automation-symcc": mode "enqueue" (an idle session
// starts a turn about 1 s later, a busy one gets it once its turn ends), and "immediate" for an urgent one (a worker
// needs the owner, its time is up), which a busy lead takes at its next tool boundary (tested in T-955).
// The extension restarts on /clear or a session replace, so nothing here is kept in memory that the board needs:
// the board and lead.json stay on disk, as in every host. The lead's usage is read from the session's own log (T-1298).
import type { Host, HostLead, LeadSend, LeadUsage } from '../host'
import { jsonObj } from '../core/text'
import { cleanTokens } from '../core/runs'
import type { LeadCall } from '../core/stats'
import { shortHome } from '../core/banner'
import type { CpSend, CpSession } from './sdk'

/** The source every send of symcc's carries, so Copilot (and symcc's prompt hook) can tell it from the owner's typing. */
export const SYMCC_SOURCE = 'automation-symcc' as const

/** Why a board update can't be given yet: the extension hasn't joined its session. */
export const NOT_JOINED = "symcc's Copilot extension has not joined its session yet"

/** The send for board update `text`: enqueue, or immediate when urgent. */
export const leadSend = (text: string, how?: LeadSend): CpSend => ({ prompt: text, mode: how?.urgent ? 'immediate' : 'enqueue', source: SYMCC_SOURCE })

/** Where the lead's calls come from, as /<name>-stats full says it. */
export const LEAD_LOGS = "Copilot's session log"

/**
 * The lead's calls in a session's events.jsonl `jsonl`: only `session.usage_record` lines are read, only their usage
 * numbers. A call of a sub-agent (an agentId on the line, or a source session that is not `session`) is not the lead's.
 * A broken or unknown line is skipped; each call counts once (by its usage id).
 */
export function leadCalls(jsonl: string, session: string): LeadCall[] {
  const byId = new Map<string, LeadCall>()
  for (const line of String(jsonl ?? '').split('\n')) {
    if (!line.includes('session.usage_record')) continue
    const o = jsonObj(line)
    const d = o?.data as Record<string, unknown> | undefined
    if (!o || o.type !== 'session.usage_record' || !d || typeof d !== 'object') continue
    const u = d.usage as Record<string, unknown> | undefined
    if (!u || typeof u !== 'object') continue
    if (o.agentId || d.agentId || u.agentId) continue
    const src = d.sourceSessionId ?? u.sourceSessionId
    if (typeof src === 'string' && src && src !== session) continue
    const tokens = cleanTokens({ input: u.inputTokens, output: u.outputTokens, cache_read: u.cacheReadTokens, cache_write: u.cacheWriteTokens })
    const acc = u.accounting as { usageId?: unknown } | undefined
    const id = typeof acc?.usageId === 'string' ? acc.usageId : ''
    const atMs = Date.parse(typeof o.timestamp === 'string' ? o.timestamp : '')
    if (!tokens || !id || !Number.isFinite(atMs)) continue
    byId.set(id, { id, atMs, session, tokens, from: LEAD_LOGS })
  }
  return [...byId.values()]
}

/** The lead's usage from ~/.copilot/session-state/<session id>/events.jsonl; a problem line (no usage) when it can't be read. */
export async function leadUsage($: Pick<Host, 'env' | 'fs'>, session: string | undefined): Promise<LeadUsage> {
  const home = (await $.env('HOME')) || (await $.env('USERPROFILE'))
  if (!home || !session) return { leadProblem: "can't find Copilot's session log (no session or HOME)" }
  const path = `${home}/.copilot/session-state/${session}/events.jsonl`
  const text = await $.fs.read(path).catch(() => null)
  if (text === null) return { leadProblem: `no session log at ${shortHome(path, home)}` }
  const lead = leadCalls(text, session)
  return { lead, leadSessions: lead.length ? 1 : 0, leadFrom: LEAD_LOGS }
}

/**
 * host.lead over the joined session (`session()`, undefined before the join). `sent` is told each prompt symcc sends,
 * so the prompt hook doesn't take it for the owner's. A send before the join rejects, so symcc's own retry keeps it
 * (app/tell.ts).
 */
export function copilotLead(session: () => CpSession | undefined, sent: (prompt: string) => void = () => undefined, files?: Pick<Host, 'env' | 'fs'>): HostLead {
  return {
    async send(text, how) {
      const s = session()
      if (!s) throw new Error(NOT_JOINED)
      const msg = leadSend(text, how)
      sent(msg.prompt)
      return s.send(msg)
    },
    usage: async () => (files ? leadUsage(files, session()?.sessionId) : {}),
  }
}
