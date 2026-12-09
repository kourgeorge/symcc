#!/bin/sh
# T-645: hooks/engine.ts may lag behind the hosts. On a copy of the project, a host file gets a new engine import and
# another loses one; tests/engine-names.mjs must then still exit 0 and print both differences as notes.
# (tests/engine.test.ts never looks at the hosts, so host work can't fail it either.) Usage: sh tests/engine-drift.sh [folder]; tests/host-free.sh runs it
set -u
root=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for d in hooks hosts opencode tests types; do [ -d "$root/$d" ] && cp -R "$root/$d" "$tmp/$d"; done
if command -v node >/dev/null 2>&1; then js=node; else js=bun; fi
fail() { echo "engine-drift: $1" >&2; exit 1; }

# hosts stop using engine names: every host file on the copy is emptied (so it holds whatever names they use today)
for f in $(find "$tmp/hooks/claude" "$tmp/hooks/opencode" "$tmp/hosts/node" "$tmp/opencode" "$tmp/hosts/vscode" "$tmp/hooks/copilot" -type f \( -name '*.ts' -o -name '*.tsx' \) -not -path '*/node_modules/*' 2>/dev/null) "$tmp/hooks/register.tsx"; do
  case "$f" in */board-view.ts|*/board-view-*.ts) ;; *) [ -f "$f" ] && : > "$f" ;; esac
done
# and a host starts to use an engine name hooks/engine.ts does not list: in each host folder the script reads (T-1556:
# hosts/vscode/ and hooks/copilot/ too), one more in a host's tests/ folder (not read), and one through `export *`
# (a shape the script can't read, so it says so). hooks/claude/, hosts/node/, hooks/copilot/, the OpenCode host and
# hosts/vscode/ (outside extension/) may import the engine only through hooks/engine.ts (T-1559, T-1557, T-1558, T-1560,
# checked below): a name they import from there counts as imported, and one hooks/engine.ts lacks is noted. The direct
# imports go in the extension's folder, the one place a host may still import an engine file.
mkdir -p "$tmp/hooks/claude" "$tmp/hooks/opencode" "$tmp/hosts/vscode/tests" "$tmp/hooks/copilot" "$tmp/hosts/node" "$tmp/hosts/vscode/extension"
printf "import { notListedAnywhereT645 } from '../../../hooks/app/state'\n" > "$tmp/hosts/vscode/extension/drift-any.ts"
printf "import { S } from '../engine'\n" > "$tmp/hooks/claude/engine-probe.ts"
printf "import { pump, notListedEntryT1558 } from '../engine'\n" > "$tmp/hooks/opencode/engine-probe.ts"
printf "import {\n  notListedVscodeT1556,\n} from '../../hooks/engine'\n" > "$tmp/hosts/vscode/drift-probe.ts"
printf "import type { NotListedCopilotT1556 } from '../engine'\n" > "$tmp/hooks/copilot/drift-probe.ts"
printf "import { notListedTestT1556 } from '../../../hooks/app/state'\n" > "$tmp/hosts/vscode/tests/drift-probe.ts"
printf "export * from '../../../hooks/app/state'\n" > "$tmp/hosts/vscode/extension/drift-shape.ts"

# the notes go to a file: with every host emptied they are long, and `echo | grep -q` would break the pipe
"$js" "$tmp/tests/engine-names.mjs" "$tmp" > "$tmp/out.txt" 2>&1 || fail "engine-names failed on drift (it must only note it): $(cat "$tmp/out.txt")"
has() { grep -q "$1" "$tmp/out.txt"; }
has 'is missing notListedAnywhereT645' || fail "no note for the new host import"
has 'is missing notListedVscodeT1556' || fail "no note for the new hosts/vscode/ import"
has 'is missing NotListedCopilotT1556' || fail "no note for the new hooks/copilot/ import"
has 'notListedTestT1556' && fail "a host's tests/ folder was read: $(grep notListedTestT1556 "$tmp/out.txt")"
has "drift-shape.ts reaches hooks/app/state in a way this script can't read" || fail "no note for an import shape the script can't read"
has 'which no host imports any more' || fail "no note for the dropped host import"
has 'exports S, which no host imports' && fail "a name imported from hooks/engine.ts did not count as imported"
has 'exports pump, which no host imports' && fail "a name the OpenCode host imports from hooks/engine.ts did not count as imported"
has 'is missing notListedEntryT1558' || fail "no note for a new name imported through hooks/engine.ts"

# T-1559, T-1557, T-1558: a Claude Code, Node, Copilot CLI or OpenCode host file that imports an engine file directly,
# not through hooks/engine.ts, fails
for p in "hooks/claude/direct-probe.ts:../app/state" "hosts/node/direct-probe.ts:../../hooks/app/state" \
  "hooks/copilot/direct-probe.ts:../app/state" "hooks/opencode/direct-probe.ts:../app/state" "opencode/direct-probe.ts:../hooks/app/state"; do
  f=${p%%:*}
  printf "import { S } from '%s'\n" "${p#*:}" > "$tmp/$f"
  "$js" "$tmp/tests/engine-names.mjs" "$tmp" > "$tmp/out.txt" 2>&1 && fail "$f importing hooks/app/state directly passed"
  has "$f imports hooks/app/state directly" || fail "no reason for the direct import in $f: $(cat "$tmp/out.txt")"
  rm "$tmp/$f"
done
# T-1560: so does a VS Code/Cursor host file (serve's side of hosts/vscode/), over several lines too
printf "import {\n  S,\n} from '../../hooks/app/state'\n" > "$tmp/hosts/vscode/direct-probe.ts"
"$js" "$tmp/tests/engine-names.mjs" "$tmp" > "$tmp/out.txt" 2>&1 && fail "a hosts/vscode/ file importing hooks/app/state directly passed"
has 'hosts/vscode/direct-probe.ts imports hooks/app/state directly' || fail "no reason for the direct import in hosts/vscode/: $(cat "$tmp/out.txt")"
rm "$tmp/hosts/vscode/direct-probe.ts"
# but the extension's webview (bundled for the browser, not a host that runs the engine) may import an engine file
mkdir -p "$tmp/hosts/vscode/extension/webview"
printf "import { S } from '../../../../hooks/app/state'\n" > "$tmp/hosts/vscode/extension/webview/direct-probe.ts"
"$js" "$tmp/tests/engine-names.mjs" "$tmp" > "$tmp/out.txt" 2>&1 || fail "an engine import in the extension's webview failed: $(cat "$tmp/out.txt")"
rm "$tmp/hosts/vscode/extension/webview/direct-probe.ts"

# the shape of hooks/engine.ts itself still fails
printf "\nconst x = 1\n" >> "$tmp/hooks/engine.ts"
"$js" "$tmp/tests/engine-names.mjs" "$tmp" >/dev/null 2>&1 && fail "a non-re-export line in hooks/engine.ts passed"
echo "engine-drift: drift is only noted (exit 0), in every host folder; a direct engine import in hooks/claude/, hosts/node/, hooks/copilot/, the OpenCode host or hosts/vscode/ and a bad line in hooks/engine.ts still fail"
