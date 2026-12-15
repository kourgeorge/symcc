#!/bin/sh
# Checks the shipped example scouts (T-599): every examples/scouts/*.md has front matter with a whole
# every_minutes above 0 (0 = on demand is allowed only for ideabot and org-reflection) and instructions after it; the EXAMPLES list in src/tests/example-scouts.test.tsx names
# exactly the files in the folder; and that test's copies of big-files.md, org-mem-review.md and backlog-review.md
# (BIG_FILES, ORG_MEM_REVIEW, BACKLOG_REVIEW) match the real files.
# Plugin tests can't read the real folder, so this is what ties them to it. Usage: sh src/tests/example-scouts.sh
set -eu

root="$(cd "$(dirname "$0")/../.." && pwd)"
dir="$root/examples/scouts"
test_file="$root/src/tests/example-scouts.test.tsx"
fail=0

for f in "$dir"/*.md; do
  name=$(basename "$f")
  if [ "$(sed -n 1p "$f")" != "---" ]; then echo "example-scouts: $name does not start with front matter (---)"; fail=1; continue; fi
  every=$(awk 'NR > 1 && /^---$/ { exit } NR > 1 && /^every_minutes:/ { sub(/^every_minutes:[ ]*/, ""); print }' "$f")
  case $every in
    ''|*[!0-9]*) echo "example-scouts: $name has no whole every_minutes ($every)"; fail=1 ;;
    *) [ "$every" -gt 0 ] || [ "$name" = ideabot.md ] || [ "$name" = org-reflection.md ] || { echo "example-scouts: $name has every_minutes 0"; fail=1; } ;;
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

for pair in BIG_FILES:big-files ORG_MEM_REVIEW:org-mem-review BACKLOG_REVIEW:backlog-review; do
  const=${pair%%:*}
  file=${pair#*:}
  copy=$(awk -v c="$const" '$0 ~ "^const " c " = `" { on = 1; sub("^const " c " = `", "") } on && /^`$/ { exit } on { print }' "$test_file")
  if [ "$copy" != "$(cat "$dir/$file.md")" ]; then
    echo "example-scouts: $const in src/tests/example-scouts.test.tsx differs from examples/scouts/$file.md"
    fail=1
  fi
done

[ $fail -eq 0 ] && echo "example-scouts: ok"
exit $fail
