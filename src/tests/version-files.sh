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
[ "$fails" -eq 0 ] && echo "ok: both version files say $a and CHANGELOG has its section"
exit "$fails"
