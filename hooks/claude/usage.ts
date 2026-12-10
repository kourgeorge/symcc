// Claude Code's token usage and turn end fields. Only the Claude Code adapter knows these names; the rest of
// symcc works on SymccTokens (input, output, cache_write, cache_read) and TurnEnd (see app/workers.ts).
import { cleanTokens } from '../engine'
import type { TurnEnd, SymccTokens } from '../engine'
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
  // T-1613: on an error the session's own error text (its error message, else its last text) goes with the end, so the lead can tell a login or provider problem from a context limit
  // T-1615: the last text counts only when it looks like a session error line, not the agent's own progress words
  const last = String(e.answer ?? '').trim()
  const said = e.reason === 'error' ? errorSaid(e.error) || (/API Error|Please run \/login|authentication_failed|"error"\s*:/i.test(last) ? last : '') : ''
  return { reason: e.reason, ...(said ? { error: said } : {}), ...(e.reason === 'refusal' ? { refusal: e.refusal } : {}), ...(background ? { background } : {}), ...stop }
}

/** An error value (a string, an Error or an object with a message) as text. */
function errorSaid(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error.trim()
  const m = (error as { message?: unknown }).message
  return typeof m === 'string' ? m.trim() : ''
}
