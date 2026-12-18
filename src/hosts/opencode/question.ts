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

/** The call's questions as they are (objects; anything else as {}), in order. */
const rawQuestions = (input: unknown): Record<string, unknown>[] => {
  const qs = (input as { questions?: unknown } | null)?.questions
  return Array.isArray(qs) ? qs.map(q => (q && typeof q === 'object' ? (q as Record<string, unknown>) : {})) : []
}

/** T-1796: the call as popupCall reads it: OpenCode names "several answers allowed" `multiple`, Claude Code's
 *  pop-up (which the engine reads) `multiSelect`; a question with `multiple: true` gets `multiSelect: true` too. */
export function asPopupInput(input: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(input.questions)) return input
  return { ...input, questions: (input.questions as unknown[]).map(q => (q && typeof q === 'object' && (q as { multiple?: unknown }).multiple === true ? { ...(q as object), multiSelect: true } : q)) }
}

/** T-1796: a board answer to a `multiple` question as OpenCode's list of picks: the board joins the picked labels
 *  with ", "; split back at each ", " that ends one of the question's labels (so a label with a comma stays whole),
 *  and any words after the picks are one more entry. */
export function splitPicks(answer: string, labels: readonly string[]): string[] {
  const out: string[] = []
  let rest = answer
  while (rest) {
    const hit = [...labels].sort((a, b) => b.length - a.length).find(l => rest === l || rest.startsWith(`${l}, `))
    if (!hit) {
      out.push(rest)
      break
    }
    out.push(hit)
    rest = rest.slice(hit.length + 2)
  }
  return out
}

/** The tool result when the board answered: the answers in the shape the form's tool declares, and the words the lead reads. */
function boardResult(input: unknown, answers: Record<string, string>, context: readonly string[]): OcToolResult {
  const asked = questionsOf(input)
  const raw = rawQuestions(input)
  const labelsOf = (i: number): string[] => {
    const os = raw[i]?.options
    return Array.isArray(os) ? os.map(o => (o && typeof (o as { label?: unknown }).label === 'string' ? (o as { label: string }).label : '')).filter(Boolean) : []
  }
  const list = asked.map((q, i) => (!answers[q] ? [] : raw[i]?.multiple === true ? splitPicks(answers[q]!, labelsOf(i)) : [answers[q]!]))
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
        const r = await popupCall(host, undefined, asPopupInput(input as Record<string, unknown>), async () => asPopupResult(input, await run(input, { ...c, signal })), () => {})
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
