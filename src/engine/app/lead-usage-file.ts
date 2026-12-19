// T-1293: the lead's usage kept in <dir>/lead-usage.json (see src/engine/core/lead-usage.ts); the stats and the Live tab read it.
import { S } from './state'
import { path, safeWrite } from './store'
import type { Host, LeadUsage } from '../host'
import type { StatsRange } from '../core/stats'
import { addLeadCalls, leadUsageBroken, parseLeadUsage, type LeadUsageFile } from '../core/lead-usage'

export const leadUsageFile = () => path(`${S.N.dir}/lead-usage.json`)

/**
 * Asks the host for the lead's calls in `range` and adds the new ones to the saved file (each call once). Gives what the host
 * answered (null when it can't or didn't) and the saved file as it is now. A host without leadUsage adds nothing.
 */
export async function recordLeadUsage(host: Host, range: StatsRange, nowMs: number): Promise<{ usage: LeadUsage | null; file: LeadUsageFile }> {
  const file = leadUsageFile()
  const text = await host.fs.read(file).catch(() => null)
  if (!host.features.leadUsage) return { usage: null, file: parseLeadUsage(text) }
  const usage = await host.lead.usage(S.root, range, nowMs).catch(() => null)
  // a file that exists but can't be read (e.g. over the host's read limit) is never overwritten: that would lose its history
  // T-1814: nor is one that reads but isn't a JSON object (cut off mid-write), nor any file while the board data is newer (T-1206: read-only)
  const unreadable = text === null && (await host.fs.exists(file).catch(() => false))
  const keep = unreadable || leadUsageBroken(text) || !!S.newerData
  const next = !keep && usage && Array.isArray(usage.lead) ? addLeadCalls(text, usage.lead, nowMs) : null
  const saved = next !== null && (await safeWrite(host, file, next, 'lead-usage.json').then(() => true, () => false))
  return { usage, file: parseLeadUsage(saved ? next : text) }
}
