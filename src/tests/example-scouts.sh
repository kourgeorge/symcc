#!/bin/sh
# Checks the shipped example scouts (T-599): every examples/scouts/*.md has front matter with a whole
# every_minutes above 0 (0 = on demand is allowed only for ideabot) and instructions after it; the EXAMPLES list in src/tests/example-scouts.test.tsx names
# exactly the files in the folder; and that test's copies of big-files.md, backlog-review.md and the built-in
# org-mem-review.md (BIG_FILES, BACKLOG_REVIEW, ORG_MEM_REVIEW) match the real files.
# T-2014: the built-in scouts (src/scouts/*.md) are checked the same way, run at their pace (org-mem-review every
# day, org-reflection every 2 days), are named exactly by BUILT_IN in src/tests/built-in-scouts.test.ts with the
# same every_minutes, and none of them is also an example. T-2029: that test's REFLECTION_GATE is a line of the real
# org-reflection.md.
# Plugin tests can't read the real folder, so this is what ties them to it. Usage: sh src/tests/example-scouts.sh
set -eu

root="$(cd "$(dirname "$0")/../.." && pwd)"
dir="$root/examples/scouts"
built="$root/src/scouts"
test_file="$root/src/tests/example-scouts.test.tsx"
built_test="$root/src/tests/built-in-scouts.test.ts"
fail=0

for f in "$dir"/*.md "$built"/*.md; do
  name=$(basename "$f")
  if [ "$(sed -n 1p "$f")" != "---" ]; then echo "example-scouts: $name does not start with front matter (---)"; fail=1; continue; fi
  every=$(awk 'NR > 1 && /^---$/ { exit } NR > 1 && /^every_minutes:/ { sub(/^every_minutes:[ ]*/, ""); print }' "$f")
  case $every in
    ''|*[!0-9]*) echo "example-scouts: $name has no whole every_minutes ($every)"; fail=1 ;;
    *) [ "$every" -gt 0 ] || [ "$name" = ideabot.md ] || { echo "example-scouts: $name has every_minutes 0"; fail=1; } ;;
  esac
  body=$(awk 'n >= 2 { print } /^---$/ { n++ }' "$f" | tr -d '[:space:]')
  [ -n "$body" ] || { echo "example-scouts: $name has no instructions after its front matter"; fail=1; }
done

on_disk=$(cd "$dir" && ls *.md | sed 's/\.md$//' | sort | tr '\n' ' ')
listed=$(sed -n "s/^const EXAMPLES = \[\(.*\)\]$/\1/p" "$test_file" | tr -d "' " | tr ',' '\n' | sort | tr '\n' ' ')
if [ "$on_disk" != "$listed" ]; then
  echo "example-scouts: EXAMPLES in src/tests/example-scouts.test.tsx ($listed) is not the examples folder ($on_disk)"
  fail=1
fi

for pair in BIG_FILES:examples/scouts/big-files ORG_MEM_REVIEW:src/scouts/org-mem-review BACKLOG_REVIEW:examples/scouts/backlog-review; do
  const=${pair%%:*}
  file=${pair#*:}
  copy=$(awk -v c="$const" '$0 ~ "^const " c " = `" { on = 1; sub("^const " c " = `", "") } on && /^`$/ { exit } on { print }' "$test_file")
  if [ "$copy" != "$(cat "$root/$file.md")" ]; then
    echo "example-scouts: $const in src/tests/example-scouts.test.tsx differs from $file.md"
    fail=1
  fi
done

# T-2014: the built-in scouts' pace, the test's stand-ins for them, and no built-in name among the examples
every_of() { awk 'NR > 1 && /^---$/ { exit } NR > 1 && /^every_minutes:/ { sub(/^every_minutes:[ ]*/, ""); print }' "$1"; }
for pair in org-mem-review:1440 org-reflection:2880; do
  name=${pair%%:*}
  want=${pair#*:}
  [ -f "$built/$name.md" ] || { echo "example-scouts: src/scouts/$name.md is missing"; fail=1; continue; }
  [ "$(every_of "$built/$name.md")" = "$want" ] || { echo "example-scouts: src/scouts/$name.md does not have every_minutes $want"; fail=1; }
done
built_on_disk=$(cd "$built" && ls *.md | sort | tr '\n' ' ')
built_listed=$(sed -n "s/^  '\([a-z0-9-]*\.md\)': '---[^']*every_minutes: \([0-9]*\).*/\1/p" "$built_test" | sort | tr '\n' ' ')
if [ "$built_on_disk" != "$built_listed" ]; then
  echo "example-scouts: BUILT_IN in src/tests/built-in-scouts.test.ts ($built_listed) is not src/scouts/ ($built_on_disk)"
  fail=1
fi
for f in "$built"/*.md; do
  name=$(basename "$f")
  copy_every=$(sed -n "s/^  '$name': '---[^']*every_minutes: \([0-9]*\).*/\1/p" "$built_test")
  [ "$copy_every" = "$(every_of "$f")" ] || { echo "example-scouts: BUILT_IN's $name in src/tests/built-in-scouts.test.ts has every_minutes $copy_every, src/scouts/$name has $(every_of "$f")"; fail=1; }
  [ ! -f "$dir/$name" ] || { echo "example-scouts: $name is a built-in scout and an example; drop it from examples/scouts/"; fail=1; }
done

# T-2029: the test's REFLECTION_GATE (org-reflection's NOTHING rule for boards with fewer than 20 finished tasks) is a
# whole line of the real src/scouts/org-reflection.md
gate=$(sed -n "s/^const REFLECTION_GATE = '\(.*\)'$/\1/p" "$built_test")
if [ -z "$gate" ]; then
  echo "example-scouts: REFLECTION_GATE is missing from src/tests/built-in-scouts.test.ts"
  fail=1
elif ! grep -qxF -- "$gate" "$built/org-reflection.md"; then
  echo "example-scouts: src/scouts/org-reflection.md does not have REFLECTION_GATE's line from src/tests/built-in-scouts.test.ts"
  fail=1
fi

[ $fail -eq 0 ] && echo "example-scouts: ok"
exit $fail
