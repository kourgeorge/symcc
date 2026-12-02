---
every_minutes: 240
---
Find real bugs. Look for:
- wrong conditions and off-by-one errors,
- values that may be missing (null, nil, None, undefined, an empty value) where the
  code assumes they are not,
- error results that are ignored or swallowed,
- resources not closed or cleaned up on an error path,
- races, and two things changing the same data at once,
- integer, date, time-zone and rounding mistakes,
- a changed function whose callers were not all updated (grep every use of it),
- a loop or retry that can run forever.

Start from what changed since your last run (`git log`), then widen to the rest.
Prove each finding: give file:line and explain it in one sentence, or run a read-only
command and show the output.
Report at most 3 findings, the most important first.
Skip typos, style and anything already on the board or just finished. If you find
nothing, start your report with NOTHING.
