#!/bin/sh
# Type-checks the VS Code extension the way its release does: install in src/hosts/vscode and
# src/hosts/vscode/extension, then run each package's own typecheck. Quiet unless something fails.
# Usage: scripts/typecheck-extension.sh [folder]   (folder defaults to the repo this script is in)
root="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

run() {
  dir="$1"; shift
  if ! (cd "$dir" && "$@") >"$log" 2>&1; then
    cat "$log" >&2
    echo "typecheck-extension: '$*' failed in $dir" >&2
    exit 1
  fi
}

for dir in "$root/src/hosts/vscode" "$root/src/hosts/vscode/extension"; do
  run "$dir" npm ci --prefer-offline --no-audit --no-fund
done
run "$root/src/hosts/vscode" npm run typecheck
run "$root/src/hosts/vscode/extension" npm run typecheck
echo "typecheck-extension: no type errors"
