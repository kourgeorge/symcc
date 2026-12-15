// Claude Code's token usage and turn end fields. Only the Claude Code adapter knows these names; the rest of
// symcc works on SymccTokens (input, output, cache_write, cache_read) and TurnEnd (see app/workers.ts).
import { cleanTokens, isUsageLimit } from '../../engine/engine'
import type { TurnEnd, SymccTokens } from '../../engine/engine'
import { stopBackground } from './background'

/** Token usage as Claude Code reports it (a turn result's usage, or a session log line's message.usage). */
export type ClaudeUsage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }

/**
 * The tokens a turn result reports, each kind kept apart (input, output, cache writes, cache
 * reads), or undefined if it reports none. The worker's turn result gives token counts only, no dollar cost.
 */
export function usageTokens(u: ClaudeUsage | undefined): SymccTokens | undefined {
  if (!u) return undefined
  return cleanTokens({ input: u.input_tokens, output: u.output_tokens, cache_write: u.cache_creation_input_tokens, cache_read: u.cache_read_input_tokens })
}

/**
 * How a turn ended, from Claude Code's turn.complete event: its reason, the refusal on a refusal alone, and the
 * agent's own background commands still running (`background`, from its SubagentStop; see background.ts) when known.
 */
export function turnEnd(e: { reason: TurnEnd['reason']; refusal?: TurnEnd['refusal']; agentId?: string; error?: unknown; answer?: string }, background?: readonly string[]): TurnEnd {
  // T-724: with commands still running, the agent's own ones can be stopped (by their task ids, see stopBackground)
  const agentId = e.agentId
  const stop = background?.length && agentId ? { stopBackground: () => stopBackground(agentId) } : {}
  // On an error, keep a real error message (e.error). Else keep the last text only when it is a usage-limit line
  // (isUsageLimit) or a real API error line (see isApiErrorLine). Nothing else: a worker's progress words never count.
  // isUsageLimit alone tells the lead to tell the owner instead of retrying; the API error match only passes the text on.
  const last = String(e.answer ?? '').trim()
  const said = e.reason === 'error' ? errorSaid(e.error) || (isUsageLimit(last) || isApiErrorLine(last) ? last : '') : ''
  return { reason: e.reason, ...(said ? { error: said } : {}), ...(e.reason === 'refusal' ? { refusal: e.refusal } : {}), ...(background ? { background } : {}), ...stop }
}

/** A real API error line: starts with "API Error", or has "API Error: " and 3 digits, or has "type":"error". */
function isApiErrorLine(text: string): boolean {
  return /^API Error/.test(text) || /API Error: \d{3}/.test(text) || /"type":\s*"error"/.test(text)
}

/** An error value (a string, an Error or an object with a message) as text. */
function errorSaid(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error.trim()
  const m = (error as { message?: unknown }).message
  return typeof m === 'string' ? m.trim() : ''
}
