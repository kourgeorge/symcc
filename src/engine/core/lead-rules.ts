// T-2051 (was T-2015's owner.md): the lead's rules (<board folder>/.<name>/lead.md), the rules the owner confirmed, in
// three parts: "Decide on your own", "Always ask" and "How to work". Only the lead gets it, at the end of its guide
// (app/symcc.ts leadGuideText); workers, checkers and scouts don't.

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
