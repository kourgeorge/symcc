#!/bin/sh
# T-645, trimmed by T-1561: engine/engine.ts may list names no host uses any more. On a copy of the project, the hosts
# stop using engine names; tests/engine-names.mjs must then still exit 0 and note them. A bad line in engine/engine.ts
# still fails. (Direct engine imports in a host file are tests/host-free.sh's check, tested in tests/typecheck-script.sh.)
# Usage: sh tests/engine-drift.sh [folder]; tests/host-free.sh runs it
set -u
root=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for d in hooks engine hosts opencode tests types; do [ -d "$root/$d" ] && cp -R "$root/$d" "$tmp/$d"; done
if command -v node >/dev/null 2>&1; then js=node; else js=bun; fi
fail() { echo "engine-drift: $1" >&2; exit 1; }

# hosts stop using engine names: every host file on the copy is emptied
for f in $(find "$tmp/hosts/claude" "$tmp/hosts/opencode" "$tmp/hosts/node" "$tmp/opencode" "$tmp/hosts/vscode" "$tmp/hosts/copilot" -type f \( -name '*.ts' -o -name '*.tsx' \) -not -path '*/node_modules/*' 2>/dev/null) "$tmp/hooks/register.tsx"; do
  [ -f "$f" ] && : > "$f"
done
# but a few names stay in use: through engine/engine.ts (over several lines too), directly in the extension's webview;
# a host's tests/ folder is not read
mkdir -p "$tmp/hosts/claude" "$tmp/hosts/opencode" "$tmp/hosts/vscode/tests" "$tmp/hosts/vscode/extension"
printf "import { S } from '../../engine/engine'\n" > "$tmp/hosts/claude/engine-probe.ts"
printf "import {\n  pump,\n} from '../../engine/engine'\n" > "$tmp/hosts/opencode/engine-probe.ts"
first=$(grep -oE 'export (type )?\{ *[A-Za-z_]+' "$tmp/engine/engine.ts" | grep -oE '[A-Za-z_]+$' | grep -vxE 'S|pump|type' | head -1)
second=$(grep -oE 'export (type )?\{ *[A-Za-z_]+' "$tmp/engine/engine.ts" | grep -oE '[A-Za-z_]+$' | grep -vxE "S|pump|type|$first" | head -1)
printf "import { %s } from '../../../engine/engine'\n" "$first" > "$tmp/hosts/vscode/extension/drift-probe.ts"
printf "import { %s } from '../../../engine/engine'\n" "$second" > "$tmp/hosts/vscode/tests/drift-probe.ts"

# the notes go to a file: with every host emptied they are long, and `echo | grep -q` would break the pipe
"$js" "$tmp/tests/engine-names.mjs" "$tmp" > "$tmp/out.txt" 2>&1 || fail "engine-names failed on drift (it must only note it): $(cat "$tmp/out.txt")"
has() { grep -q "$1" "$tmp/out.txt"; }
has 'which no host imports any more' || fail "no note for the dropped host imports"
has 'exports S, which no host imports' && fail "a name imported from engine/engine.ts did not count as imported"
has 'exports pump, which no host imports' && fail "a name imported over several lines did not count as imported"
has "exports $first, which no host imports" && fail "a name the extension imports did not count as imported"
has "exports $second, which no host imports" || fail "a host's tests/ folder was read"

# the shape of engine/engine.ts itself still fails
printf "\nconst x = 1\n" >> "$tmp/engine/engine.ts"
"$js" "$tmp/tests/engine-names.mjs" "$tmp" >/dev/null 2>&1 && fail "a non-re-export line in engine/engine.ts passed"
echo "engine-drift: names no host imports are only noted (exit 0); a bad line in engine/engine.ts still fails"
