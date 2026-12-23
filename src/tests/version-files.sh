#!/bin/sh
# T-1316: plugin.json and marketplace.json say the same version, and CHANGELOG.md has a section for it.
# Run: sh src/tests/version-files.sh
set -u
here="$(cd "$(dirname "$0")" && cd ../.. && pwd)"
a="$(grep -m1 '"version"' "$here/.claude-plugin/plugin.json" | sed 's/.*: *"\([^"]*\)".*/\1/')"
b="$(grep -m1 '"version"' "$here/.claude-plugin/marketplace.json" | sed 's/.*: *"\([^"]*\)".*/\1/')"
fails=0
if [ -z "$a" ] || [ "$a" != "$b" ]; then echo "FAIL: plugin.json says '$a', marketplace.json says '$b'"; fails=1; fi
if ! grep -q "^## $a " "$here/CHANGELOG.md"; then echo "FAIL: CHANGELOG.md has no '## $a' section"; fails=1; fi
# T-1862: the website's board numbers end no more than 1 day before the newest version's CHANGELOG date.
# SYMCC_STATS_FILE points the check at another copy (for testing the check itself).
stats="${SYMCC_STATS_FILE:-$here/website/data/symcc-stats.json}"
rel="$(grep -m1 "^## $a (" "$here/CHANGELOG.md" | sed -n 's/.*(\([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\)).*/\1/p')"
to="$(grep -m1 '"to"' "$stats" 2>/dev/null | sed -n 's/.*: *"\([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}\)".*/\1/p')"
if [ -z "$rel" ]; then echo "FAIL: CHANGELOG.md '## $a' has no (YYYY-MM-DD) date"; fails=1
elif [ -z "$to" ]; then echo "FAIL: $stats has no \"to\" date"; fails=1
else
  gap="$(echo "$rel $to" | awk '
    function day(s,  y, m, d) { y = substr(s, 1, 4) + 0; m = substr(s, 6, 2) + 0; d = substr(s, 9, 2) + 0
      if (m < 3) { y--; m += 12 }
      return 365 * y + int(y / 4) - int(y / 100) + int(y / 400) + int((153 * (m - 3) + 2) / 5) + d }
    { print day($1) - day($2) }')"
  if [ "$gap" -gt 1 ]; then
    echo "FAIL: $stats ends $to, $gap days before $a ($rel); run: bun scripts/site-stats.ts"; fails=1
  fi
fi
[ "$fails" -eq 0 ] && echo "ok: both version files say $a, CHANGELOG has its section and board numbers end $to"
exit "$fails"
