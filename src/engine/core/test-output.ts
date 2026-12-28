// Failing tests: when a try is retried, and how much of the test output the next worker sees.
import type { SymccTask } from '../../types'
import { DEFAULT_AUTO_RETRIES } from './board-file'
import { testOutputHeading } from './test-output-heading'

/** 'retry' while fewer than `max` tries were used, else 'fail'. */
const retryOrFail = (tries: number | undefined, max: number): 'retry' | 'fail' => ((tries ?? 0) < max ? 'retry' : 'fail')

// ---------------- when the tests fail ----------------

/** How much of the failing test output the next worker is shown (the end of it). */
export const TEST_OUTPUT_CHARS = 3000

/**
 * A task's try failed (its tests or the checker failed, or it clashed with the branch it merges into, T-548).
 * 'retry': send it back to "todo" so a new worker fixes it; 'fail': it already had `max` automatic retries
 * (counted in test_tries), so the lead decides.
 */
export function onTestFail(t: Pick<SymccTask, 'test_tries'>, max = DEFAULT_AUTO_RETRIES): 'retry' | 'fail' {
  return retryOrFail(t.test_tries, max)
}

/** How much room the failed tests get, in front of the end of long test output (see testTail). */
export const FAIL_BLOCK_CHARS = 4000

/** At most this many error lines are kept with each "(fail)" line (the first ones). */
export const FAIL_ERROR_LINES = 12

/** The line in front of the failed tests that testTail keeps from long test output (`n` of them failed). */
export const failedTestsHead = (n: number) => `${n} failed ${n === 1 ? 'test' : 'tests'}, each "(fail)" line with its error (the end of the output comes after):`

const MARK_LINE = /^\((pass|fail|skip|todo)\)\s/
const FILE_LINE = /^\S.*\.test\.[cm]?[jt]sx?:$/
/** The runner's count lines at the end: " 935 pass", " 1 fail", " 3 expect() calls", "Ran 936 tests across 43 files." */
const SUMMARY_LINE = /^\s*(\d+ (pass|fail|skip|todo)|\d+ expect\(\) calls?|Ran \d+ tests?\b)/

/**
 * Every failing test in test output, as one block each: the test file's line (for the first failure in that
 * file), then the "(fail) <name>" line with its error in the order printed: the indented lines right after it
 * (`claude plugin test`), or the lines from "error:" (or a named error such as "TypeError:") down to it (plain `bun test` prints the error above). Each error keeps at most
 * FAIL_ERROR_LINES lines of at most 300 characters. [] when nothing failed.
 */
export function failBlocks(output: string): string[] {
  const lines = String(output ?? '').split('\n').map(l => l.replace(/\s+$/, ''))
  const blocks: string[] = []
  let file = ''
  let fileShown = ''
  let lastMark = -1
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (FILE_LINE.test(l)) {
      file = l
      lastMark = i
      continue
    }
    if (!MARK_LINE.test(l)) continue
    if (!l.startsWith('(fail)')) {
      lastMark = i
      continue
    }
    const prev = lines.slice(lastMark + 1, i)
    const from = prev.findIndex(a => /^\w*error:/i.test(a.trim()))
    const before = from < 0 ? [] : prev.slice(from)
    const after: string[] = []
    let j = i + 1
    for (; j < lines.length; j++) {
      const a = lines[j]!
      if (MARK_LINE.test(a) || FILE_LINE.test(a) || SUMMARY_LINE.test(a) || (a !== '' && !/^\s/.test(a))) break
      after.push(a)
    }
    while (after.length && after.at(-1)!.trim() === '') after.pop()
    // in the order printed: plain bun's error above the "(fail)" line, `claude plugin test`'s below it
    const tidy = (part: string[]) => part.filter((a, k) => a.trim() !== '' || (k > 0 && part[k - 1]!.trim() !== ''))
    const cut = (a: string) => (a.length > 300 ? a.slice(0, 299) + '…' : a)
    const above = tidy(before)
    const below = tidy(after)
    const up = above.slice(0, FAIL_ERROR_LINES).map(cut)
    const down = below.slice(0, FAIL_ERROR_LINES - up.length).map(cut)
    const left = above.length + below.length - up.length - down.length
    if (left > 0) down.push(`  … (${left} more error lines)`)
    const head = file && file !== fileShown ? [file] : []
    fileShown = file || fileShown
    blocks.push([...head, ...up, l, ...down].join('\n'))
    // past this test's own error lines, so the next "(fail)" never takes them as its error
    lastMark = j - 1
  }
  return blocks
}

/**
 * T-1871: the test file of the first failing test in test output: the last file line ("src/a.test.ts:") above its
 * "(fail)" line, without the colon. undefined when no test failed or no file line comes before it.
 */
export function firstFailFile(output: string | undefined): string | undefined {
  let file: string | undefined
  for (const raw of String(output ?? '').split('\n')) {
    const l = raw.replace(/\s+$/, '')
    if (FILE_LINE.test(l)) file = l.slice(0, -1)
    else if (/^\s*\(fail\)\s/.test(l)) return file
  }
  return undefined
}

/**
 * T-1871: the start of the note of a task whose merge tests run again with no new worker (its first failing test failed
 * other tasks too). It stays on the task from the failed run ("todo") through the run again ("review"), so a reload in
 * between finds it again (app/approve.ts, retestNow).
 */
export const RETEST_NOTE = 'tests failed on a test other tasks failed too; running its merge tests again with no new worker'

/** T-1871: whether task `t`'s merge tests are to run again (or running again) with no new worker (see RETEST_NOTE). */
export const retestNoted = (t: { note?: string }): boolean => String(t.note ?? '').startsWith(RETEST_NOTE)

/** Whether `file` (a test file as the runner printed it, maybe relative to a subfolder) is one of `changed` (paths from the repo root). */
export const changedFile = (changed: readonly string[], file: string): boolean => {
  const f = file.replace(/^\.\//, '')
  return changed.some(c => c === f || c.endsWith(`/${f}`) || f.endsWith(`/${c}`))
}

/** Past the room for errors, at most this many failing tests keep their short "(fail)" line (with its test file line); the rest are only counted. */
export const FAIL_LINES_SHOWN = 30

/** And those short lines take at most this many characters in all. */
export const FAIL_LINES_CHARS = 3000

/** The line after the short "(fail)" lines, for the `m` failing tests left out. */
export const moreFailingLine = (m: number) => `… and ${m} more failing ${m === 1 ? 'test' : 'tests'}`

/**
 * The test output a task keeps (test_output), so it fits in the next worker's prompt: all of it when it is at
 * most `n` characters; else the failing tests (failBlocks: with their error while FAIL_BLOCK_CHARS last, then
 * only the "(fail)" lines, up to FAIL_LINES_SHOWN of them in FAIL_LINES_CHARS, then "… and M more failing tests"),
 * then the last `n` characters. So it stays under about FAIL_BLOCK_CHARS + FAIL_LINES_CHARS + `n`, however many
 * tests fail. The heading in front says how many failed in all. The "$ command (exit N)" first line stays first.
 */
export function testTail(output: string, n = TEST_OUTPUT_CHARS): string {
  const s = String(output ?? '').trim()
  if (s.length <= n) return s
  const end = '…' + s.slice(-n)
  const blocks = failBlocks(s)
  if (!blocks.length) return end
  const first = s.slice(0, s.indexOf('\n') < 0 ? s.length : s.indexOf('\n'))
  const kept: string[] = []
  let used = 0
  let shortUsed = 0
  let shortShown = 0
  let left = 0
  for (const b of blocks) {
    if (used + b.length <= FAIL_BLOCK_CHARS) {
      used += b.length
      kept.push(b)
      continue
    }
    const short = b.split('\n').filter(l => FILE_LINE.test(l) || l.startsWith('(fail)')).map(l => (l.length > 300 ? l.slice(0, 299) + '…' : l)).join('\n')
    if (shortShown < FAIL_LINES_SHOWN && shortUsed + short.length <= FAIL_LINES_CHARS) {
      shortShown++
      shortUsed += short.length
      kept.push(short)
    } else left++
  }
  if (left) kept.push(moreFailingLine(left))
  return [...(first.startsWith('$ ') ? [first] : []), failedTestsHead(blocks.length), ...kept, end].join('\n')
}

export { testOutputHeading }
