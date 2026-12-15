// The "Created with" line symcc signs its work with, in a file that imports nothing but the name, so the prompt texts
// (prompts/change.ts, prompts/investigation.ts) can use it while they load. engine/core/commits.ts builds createdWithLine from it.
import { DEFAULT_NAME, cleanName } from '../engine/name'

/** "♪ Created with [symcc](https://github.com/kourgeorge/symcc)", with the plugin's cleaned name. */
export const createdWith = (name: string = DEFAULT_NAME): string => `♪ Created with [${cleanName(name)}](https://github.com/kourgeorge/symcc)`

/** The prompt sentence: end a pull request's body with the symcc line, not the coding tool's own. A prompt passes the placeholder "{{name}}" as `name`. */
export const pullRequestSignLine = (name: string = DEFAULT_NAME): string =>
  `When you open or edit a pull request, end its body with exactly this line instead of the default "Generated with" line the coding tool adds: ${createdWith(DEFAULT_NAME).replace(`[${DEFAULT_NAME}]`, `[${name}]`)}`
