// T-1423: the lead's OpenCode `question` form is tied to the board. plugin.ts wraps the built-in tool (the tool editor's
// update) with questionWrap: the call goes through popupCall (src/engine/app/questions.ts) as Claude Code's AskUserQuestion
// does, so whichever the owner answers first closes the other. An answer in the form closes the board question (or goes
// into the task). An answer on the board ends the form: the wrapper runs OpenCode's own tool with a signal of its own and
// aborts it, which cancels the open form (OpenCode removes it from the chat and the call ends); the lead's tool result
// is then the board's answer, in the full shape the built-in tool declares ({ output, content, metadata }).
import type { Host } from '../../engine/engine'
import { popupCall } from '../../engine/engine'
import type { OcEditableTool, OcToolContext, OcToolResult } from './ctx'

/** The texts of a call's questions (`questions[].question`), in order ('' for one without a text). */
const questionsOf = (input: unknown): string[] => {
  const qs = (input as { questions?: unknown } | null)?.questions
  return Array.isArray(qs) ? qs.map(q => (q && typeof (q as { question?: unknown }).question === 'string' ? (q as { question: string }).question : '')) : []
}

/** What the form's own answer looks like to popupCall (a pop-up result: answers keyed by the question's text); `raw` is OpenCode's result, passed back as it was. */
function asPopupResult(input: unknown, raw: OcToolResult) {
  const given = (raw.output as { answers?: unknown } | undefined)?.answers
  const list: unknown[] = Array.isArray(given) ? given : []
  const answers: Record<string, string> = {}
  questionsOf(input).forEach((q, i) => {
    const a = list[i]
    if (q) answers[q] = Array.isArray(a) ? a.join(', ') : typeof a === 'string' ? a : ''
  })
  return { result: { answers }, raw }
}

/** The tool result when the board answered: the answers in the shape the form's tool declares, and the words the lead reads. */
function boardResult(input: unknown, answers: Record<string, string>, context: readonly string[]): OcToolResult {
  const asked = questionsOf(input)
  const list = asked.map(q => (answers[q] ? [answers[q]!] : []))
  const said = asked.map((q, i) => `"${q}"="${list[i]!.length ? list[i]!.join(', ') : 'Unanswered'}"`).join(', ')
  return { output: { answers: list }, content: `The owner answered on the board: ${said}. ${context.join(' ')}`.trim(), metadata: { answers: list } }
}

/**
 * The editor's update for OpenCode's `question` tool: the lead's calls (session `lead()`) go through popupCall; every
 * other session's call runs as OpenCode made it.
 */
export function questionWrap(host: Host, lead: () => string | undefined): (tool: OcEditableTool) => void {
  return tool => {
    const run = tool.execute
    tool.execute = async (input: unknown, c: OcToolContext) => {
      const id = lead()
      if (!id || c.sessionID !== id || typeof input !== 'object' || !input) return run(input, c)
      const stop = new AbortController()
      const signal = c.signal ? AbortSignal.any([c.signal, stop.signal]) : stop.signal
      try {
        const r = await popupCall(host, undefined, input as Record<string, unknown>, async () => asPopupResult(input, await run(input, { ...c, signal })), () => {})
        if ('raw' in r) {
          const notes = (r as { context?: readonly string[] }).context ?? []
          return notes.length ? { ...r.raw, content: `${r.raw.content ?? ''}\n${notes.join('\n')}`.trim() } : r.raw
        }
        return boardResult(input, r.result.answers, r.context)
      } finally {
        // when the board answered first the form is still open: this ends it
        stop.abort()
      }
    }
  }
}
