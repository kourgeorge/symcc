// T-2015: the owner's profile (<board folder>/.<name>/owner.md): the preferences the owner confirmed, short lines under
// headings. Only the lead gets it, at the end of its guide (app/symcc.ts leadGuideText); workers, checkers and scouts don't.

/** The most of the file's text that goes into the lead's guide; a longer file is cut with a note saying so. */
export const OWNER_PROFILE_MAX_CHARS = 4000

/** The profile's path, relative to the board folder. */
export const ownerProfileFile = (dir: string) => `${dir}/owner.md`

/** The section heading, naming the file. */
export const ownerProfileHeading = (dir: string) =>
  `### The owner's preferences (from ${ownerProfileFile(dir)}; the owner confirmed each; take them into account when you plan, recommend, write tasks and talk to the owner)`

/** The note that ends a cut profile. */
export const ownerProfileCutNote = (dir: string) => `(cut: the rest is in ${ownerProfileFile(dir)})`

/** The guide's section for the profile's text: the heading, then the text (cut at OWNER_PROFILE_MAX_CHARS, with a note); '' for no or empty text. */
export function ownerProfileSection(text: string | null | undefined, dir: string): string {
  const body = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!body) return ''
  let shown = body
  if (body.length > OWNER_PROFILE_MAX_CHARS) {
    let cut = body.slice(0, OWNER_PROFILE_MAX_CHARS)
    // end on a whole line when one ends in the last half, and never split an emoji's two halves
    const line = cut.lastIndexOf('\n')
    if (line > OWNER_PROFILE_MAX_CHARS / 2) cut = cut.slice(0, line)
    else if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
    shown = `${cut.replace(/\s+$/, '')}\n${ownerProfileCutNote(dir)}`
  }
  return `${ownerProfileHeading(dir)}\n\n${shown}`
}
