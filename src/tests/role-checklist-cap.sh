#!/bin/sh
# Every built-in role's checklist (the lines after the front matter) is within the 15-line cap (MAX_CHECKLIST_LINES in src/engine/core/roles.ts).
cd "$(dirname "$0")/../.." || exit 1
grep -q 'MAX_CHECKLIST_LINES = 15' src/engine/core/roles.ts || { echo "cap constant is not 15"; exit 1; }
bad=0
for f in src/roles/*.md; do
  n=$(awk 'BEGIN{d=0} d>=2 && NF {c++} /^---[ \t]*$/ && d<2 {d++} END{print c+0}' "$f")
  if [ "$n" -gt 15 ]; then echo "$f has $n checklist lines (at most 15)"; bad=1; fi
done
[ "$bad" = 0 ] && echo "ok"
exit $bad
