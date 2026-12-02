// T-1358: which test sets a try's test run used (ran) and which it skipped, kept on the try (its `tests` field) and shown on the task page.
import type { SymccRun } from '../../types'
import type { TestPlanItem } from './board-file'

/** One part of a test run: test_commands or a test set, whether it ran, why it was skipped, and (when it ran) whether it passed. */
export type RunTestPart = { name: string; ran: boolean; why?: string; ok?: boolean }

/** A try's test run: its parts in order, and `same` when the run was skipped because this exact code already passed (T-527). */
export type RunTests = { parts: RunTestPart[]; same?: true }

/** A try as the board keeps it, with the test run saved on it (types/ has no field for it, so it is read through here). */
export type RunWithTests = SymccRun & { tests?: RunTests }

/** The test run saved on try `r`: only a well-formed one, else undefined. */
export function testsOf(r: SymccRun | undefined): RunTests | undefined {
  const x = (r as RunWithTests | undefined)?.tests as unknown
  if (!x || typeof x !== 'object') return undefined
  const parts = (x as RunTests).parts
  if (!Array.isArray(parts) || !parts.length) return undefined
  const ok = parts.filter((p): p is RunTestPart => !!p && typeof p === 'object' && typeof p.name === 'string' && p.name !== '' && typeof p.ran === 'boolean')
  return ok.length ? { parts: ok, ...((x as RunTests).same === true ? { same: true as const } : {}) } : undefined
}

/**
 * The parts of a test run: `plan` (testPlan) run through `cmds` (its commands in order, each once). With `failedAt` (the index of
 * the failing command) the parts before it passed, the part owning it failed, the rest are not marked; without it every part that ran passed.
 */
export function testParts(plan: readonly TestPlanItem[], cmds: readonly string[], failedAt?: number): RunTestPart[] {
  const owner = new Map<string, number>()
  plan.forEach((p, i) => {
    if (p.ran) for (const c of p.commands) if (c.trim() && !owner.has(c.trim())) owner.set(c.trim(), i)
  })
  const owned = (i: number) => cmds.map((c, k) => (owner.get(c) === i ? k : -1)).filter(k => k >= 0)
  return plan.map((p, i): RunTestPart => {
    if (!p.ran) return { name: p.name, ran: false, ...(p.why ? { why: p.why } : {}) }
    if (failedAt === undefined) return { name: p.name, ran: true, ok: true }
    const mine = owned(i)
    if (mine.includes(failedAt)) return { name: p.name, ran: true, ok: false }
    return mine.length && mine.every(k => k < failedAt) ? { name: p.name, ran: true, ok: true } : { name: p.name, ran: true }
  })
}

/** The words of a test run, colored: a part that ran in the text color (✓ passed, ✗ failed), a skipped one dim with why. */
export function testsSegs(t: RunTests): { text: string; color: string }[] {
  const sep = { text: ' · ', color: 'subtle' }
  const parts = t.parts.flatMap((p, i) => [
    ...(i ? [sep] : []),
    ...(p.ran ? [{ text: p.name, color: 'text' }, ...(p.ok === true ? [{ text: ' ✓', color: 'success' }] : p.ok === false ? [{ text: ' ✗', color: 'error' }] : [])] : [{ text: `${p.name} (skipped${p.why ? `: ${p.why}` : ''})`, color: 'inactive' }]),
  ])
  return [...parts, ...(t.same ? [{ text: ' · not run again: this exact code already passed', color: 'inactive' }] : [])]
}

/** The short line a task page shows: "tests: test_commands ✓ · site ✓ · node (skipped: no hosts/ file changed)". */
export const testsLine = (t: RunTests): string => `tests: ${testsSegs(t).map(s => s.text).join('')}`

/** The runs with the last try's test run set to `tests` (no tests or no try: the runs as they are). */
export function withRunTests(runs: SymccRun[] | undefined, tests: RunTests | undefined): SymccRun[] | undefined {
  if (!runs?.length || !tests) return runs
  return [...runs.slice(0, -1), { ...runs.at(-1)!, tests } as SymccRun]
}
