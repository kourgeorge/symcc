// Test sets: which test commands a merge runs for the files it changed, and the file pattern matcher they (and a task's files) use.

/**
 * T-1317: a named set of test commands. `when` lists file patterns, the same as a task's files (a folder like "site/",
 * one file like "README.md", or a glob like "src/**\/*.ts"): the set runs when the task changed at least one matching file; empty or missing: it always runs.
 */
export type TestSet = { name: string; when?: string[]; commands: string[] }

/** T-1137: the optional settings of one project. */
export type ProjectSettings = { /** T-1196: the repo's real absolute path (~ expanded); repoOf reads it */ path?: string; /** T-1317: the project's own test sets (they replace the board's) */ test_sets?: TestSet[] }

/** T-1317: whether `v` is a usable list of test sets. */
export const isTestSets = (v: unknown): v is TestSet[] =>
  Array.isArray(v) && v.every(x => x && typeof x === 'object' && typeof x.name === 'string' && x.name.trim() !== '' && Array.isArray(x.commands) && x.commands.every((c: unknown) => typeof c === 'string') && (x.when === undefined || (Array.isArray(x.when) && x.when.every((c: unknown) => typeof c === 'string'))))

/** Whether `file` matches `pattern`: a file, a folder ("site/" or "site": everything inside), or a glob (`*`, `**`, `?`). Task files and test set `when` use it. */
export function matchesPath(pattern: string, file: string): boolean {
  const re = (g: string) => {
    let s = g.trim().replace(/^\.\//, '')
    if (s.endsWith('/')) s += '**'
    let out = ''
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!
      if (c === '*') {
        if (s[i + 1] === '*') {
          const slash = s[i + 2] === '/'
          out += slash ? '(?:.*/)?' : '.*'
          i += slash ? 2 : 1
        } else out += '[^/]*'
      } else if (c === '?') out += '[^/]'
      else if ('\\^$+.()|{}[]'.includes(c)) out += '\\' + c
      else out += c
    }
    return new RegExp(`^${out}$`)
  }
  if (['.', './'].includes(pattern.trim())) return true // the whole project
  const n = pattern.trim().replace(/^\.\//, '')
  return re(n).test(file) || (!/[*?]/.test(n) && file.startsWith(n.replace(/\/$/, '') + '/'))
}

/** T-1317: whether changed file `file` matches test set pattern `pattern` (same patterns as a task's files). */
export const matchesWhen = (pattern: string, file: string): boolean => pattern.trim() !== '' && matchesPath(pattern, file)

/**
 * T-1153: whether `p` can be a project name: one plain name (letters, digits, . _ -), never "." or "..", a hidden
 * name, or anything with a slash. T-1196: only a name rule; where the repo is comes from the project's `path`.
 */
export const isProjectName = (p: unknown): p is string => typeof p === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(p) && p !== '..' && p.length <= 200

/** T-1153: the settings of task `t`'s project on board `b` (none for a task with no project, or a project with none set). */
const projectOf = (b: { projects?: Record<string, ProjectSettings> }, t?: object | null): ProjectSettings | undefined => {
  const p = (t as { project?: unknown } | null | undefined)?.project
  return isProjectName(p) && b.projects && Object.prototype.hasOwnProperty.call(b.projects, p) ? b.projects[p] : undefined
}

/** T-1317: the test sets task `t`'s merge may run: its project's own (none when it has none) for a task of a project, else the board's. */
export const testSetsOf = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t?: object | null): TestSet[] => {
  const p = (t as { project?: unknown } | null | undefined)?.project
  return p === undefined || p === null || p === '' ? (b.test_sets ?? []) : (projectOf(b, t)?.test_sets ?? [])
}

/** T-1431: every command of the test sets task `t`'s merge may run (each once, before the changed files are known): what a prompt lists. */
export const testCommandsOf = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t?: object | null): string[] =>
  [...new Set(testSetsOf(b, t).flatMap(s => s.commands).map(c => c.trim()).filter(Boolean))]

/**
 * T-1317: the test commands a merge of task `t` runs for the files it `changed`: each test set with no `when` or with a `when` that matches a changed file, in order; each command once.
 */
export const testCommandsFor = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t: object | null | undefined, changed: readonly string[]): string[] =>
  [...new Set(testPlan(b, t, changed).filter(x => x.ran).flatMap(x => x.commands).map(c => c.trim()).filter(Boolean))]

/** T-1358: one part of a test run: a test set; `ran` is false (with `why`) for a set none of whose `when` files changed. */
export type TestPlanItem = { name: string; commands: string[]; ran: boolean; why?: string }

/** T-1358: why a set with `when` patterns was skipped: "no hosts/ file changed" / "no hosts/ or README.md file changed". */
/** One test set's `when` patterns, trimmed, blanks dropped; empty means the set always runs. */
export const whenOf = (s: { when?: string[] }): string[] => (s.when ?? []).map(w => w.trim()).filter(Boolean)
/** `whenOf` as words: "hosts/ or README.md". */
export const whenWords = (s: { when?: string[] }): string => whenOf(s).join(' or ')
export const skippedWhy = (when: readonly string[]): string => `no ${when.map(w => w.trim()).filter(Boolean).join(' or ')} file changed`

/**
 * T-1358: what a merge of task `t` tests for the files it `changed`, part by part: each
 * test set, in order, ran or skipped. testCommandsFor is the commands of the parts that ran.
 */
export const testPlan = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t: object | null | undefined, changed: readonly string[]): TestPlanItem[] => {
  return testSetsOf(b, t).map((s): TestPlanItem => {
    const when = whenOf(s)
    const ran = !when.length || when.some(w => changed.some(f => matchesWhen(w, f)))
    return { name: s.name, commands: s.commands, ran, ...(ran ? {} : { why: skippedWhy(when) }) }
  })
}

/**
 * T-1358: whether task `t` has test sets to choose from (its project's own, else the board's): more than one set, or a set with a `when`.
 * T-1431: one set with no `when` (the old plain test commands) always runs whole, so it shows nothing new.
 */
export const hasTestSets = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t: object | null | undefined): boolean => {
  const sets = testSetsOf(b, t)
  return sets.length > 1 || sets.some(s => whenOf(s).length > 0)
}

/**
 * How many test commands a merge turn on board `b` may run, for its time limit (finishLimitMs): the limit is set before
 * the changed files are known, so it counts every command the task's sets could run (each once).
 */
export const mergeTestCount = (b: { test_sets?: TestSet[]; projects?: Record<string, ProjectSettings> }, t?: object | null): number =>
  new Set(testSetsOf(b, t).flatMap(s => s.commands).map(c => c.trim()).filter(Boolean)).size
