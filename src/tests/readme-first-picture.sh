#!/bin/sh
# T-1315: the first picture after the logo in README.md is docs/architecture.svg (then docs/demo.svg), and it exists.
# Not a `claude plugin test` file: that runtime can't read README.md or docs/. Run: sh src/tests/readme-first-picture.sh
set -u
here="$(cd "$(dirname "$0")/../.." && pwd)"
srcs="$(grep -o '<img [^>]*src="[^"]*"' "$here/README.md" | sed 's/.*src="//; s/"$//' | grep '^docs/' | head -3 | tr '\n' ' ')"
want="docs/logo.svg docs/architecture.svg docs/demo.svg "
fails=0
if [ "$srcs" != "$want" ]; then echo "FAIL: README pictures are '$srcs', want '$want'"; fails=1; fi
if [ ! -f "$here/docs/architecture.svg" ]; then echo "FAIL: docs/architecture.svg is missing"; fails=1; fi
[ "$fails" -eq 0 ] && echo "ok: README shows docs/architecture.svg first after the logo"
exit "$fails"
