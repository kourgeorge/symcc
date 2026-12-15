#!/bin/sh
# Strict TypeScript check of the repo.
# Uses the committed host-neutral tsconfig.json so checks work in a clean git worktree without
# opening the project in Claude Code first. When Claude Code's generated types exist at
# .claude-plugin/types/tsconfig.json, also runs tsconfig.claude.json for strict checking of the
# Claude Code adapter and tests.
# The TypeScript version is pinned so results don't change by themselves. TypeScript is installed
# once into a cache folder outside git (shared by all worktrees) via bun or npm and reused, so
# later runs need no network and don't depend on bunx loading it on the fly (T-480).
# Usage: scripts/typecheck.sh [folder]   (folder defaults to the repo this script is in)
# SYMCC_TS_CACHE sets the cache folder (default: ~/.cache/symcc/typescript-<version>).
set -eu

TS_VERSION=5.9.3

. "$(dirname "$0")/find-bun.sh"
root=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
cd "$root"

if [ ! -f tsconfig.json ]; then
  echo "typecheck: $root/tsconfig.json is missing." >&2
  exit 2
fi

cache=${SYMCC_TS_CACHE:-"${XDG_CACHE_HOME:-${HOME:-/tmp}/.cache}/symcc/typescript-$TS_VERSION"}
tsc="$cache/node_modules/typescript/bin/tsc"

# The cached copy counts only if it is complete and the pinned version.
cached_ok() {
  [ -f "$tsc" ] && grep -q "\"version\": *\"$TS_VERSION\"" "$cache/node_modules/typescript/package.json" 2>/dev/null
}

# Install into a fresh folder next to the cache, then move it in whole, so a failed or
# half-done install never leaves a broken cache behind.
install_ts() {
  parent=$(dirname "$cache")
  mkdir -p "$parent"
  stage=$(mktemp -d "$parent/.install.XXXXXX")
  printf '{ "name": "symcc-typescript-cache", "private": true }\n' > "$stage/package.json"
  if [ "$installer" = bun ]; then
    ok=0
    (cd "$stage" && bun add --exact "typescript@$TS_VERSION" >"$stage/install.log" 2>&1) && ok=1 || ok=0
  else
    ok=0
    (cd "$stage" && npm install --no-audit --no-fund --save-exact "typescript@$TS_VERSION" >"$stage/install.log" 2>&1) && ok=1 || ok=0
  fi
  if [ "$ok" -eq 1 ] && [ -f "$stage/node_modules/typescript/bin/tsc" ]; then
    rm -rf "$cache"
    mv "$stage" "$cache" 2>/dev/null || rm -rf "$stage" # another run may have just put it there
    return 0
  fi
  sed 's/^/typecheck:   /' "$stage/install.log" >&2 2>/dev/null || true
  rm -rf "$stage"
  return 1
}

if ! cached_ok; then
  find_bun || true
  if command -v bun >/dev/null 2>&1; then
    installer=bun
  elif command -v npm >/dev/null 2>&1; then
    installer=npm
  else
    echo "typecheck: neither bun nor npm is on PATH, so TypeScript $TS_VERSION can't be installed into $cache." >&2
    exit 2
  fi
  echo "typecheck: installing TypeScript $TS_VERSION into $cache" >&2
  if ! install_ts; then
    echo "typecheck: install failed, retrying once" >&2
    if ! install_ts; then
      echo "typecheck: couldn't install TypeScript $TS_VERSION into $cache (see above)." >&2
      exit 2
    fi
  fi
  if ! cached_ok; then
    echo "typecheck: TypeScript $TS_VERSION in $cache looks incomplete; delete that folder and try again." >&2
    exit 2
  fi
fi

if command -v node >/dev/null 2>&1; then run=node
elif find_bun; then run=bun
else
  echo "typecheck: neither node nor bun is on PATH, so tsc can't run." >&2
  exit 2
fi

if ! "$run" "$tsc" --noEmit --pretty false -p tsconfig.json; then
  echo "typecheck: type errors found (see above)" >&2
  exit 1
fi

if [ -f .claude-plugin/types/tsconfig.json ]; then
  claude_cfg=.claude-plugin/types/tsconfig.json
  if [ -f tsconfig.claude.json ]; then
    claude_cfg=tsconfig.claude.json
  fi
  if ! "$run" "$tsc" --noEmit --pretty false -p "$claude_cfg"; then
    echo "typecheck: type errors found with Claude Code types (see above)" >&2
    exit 1
  fi
  echo "typecheck: no type errors (host-neutral + Claude Code types)"
else
  echo "typecheck: no type errors (host-neutral; .claude-plugin/types/tsconfig.json not found, skipping Claude Code-only files)"
fi

# src/engine/app/ and src/engine/core/ must stay free of Claude Code (T-372): see src/tests/host-free.sh.
# It runs tsc from the same cached copy.
if [ -f src/tests/host-free.sh ] && ! SYMCC_TSC="$tsc" SYMCC_TSC_RUN="$run" sh src/tests/host-free.sh "$root"; then
  echo "typecheck: host-bound code found in src/engine/app/ or src/engine/core/ (see above)" >&2
  exit 1
fi

# The contract between serve and the editor extension changes only with its number reconsidered.
if [ -f src/tests/editor-contract.sh ] && ! sh src/tests/editor-contract.sh "$root"; then
  exit 1
fi

# T-1647: the shell checks in src/tests/ that nothing else runs. This is the one list; a new such check gets its name here.
# version-files.sh is in it too: plugin.json, marketplace.json and CHANGELOG.md agree between releases as well, so a
# release that bumps only one of them fails here. Each takes a few seconds (test-files-script.sh about ten).
SHELL_CHECKS="no-kind-name-checks role-checklist-cap timeline-helper version-files readme-first-picture prompt-sections-first node-host-script test-files-script"
find_bun || true
for check in $SHELL_CHECKS; do
  [ -f "src/tests/$check.sh" ] || continue
  if ! out=$(sh "src/tests/$check.sh" "$root" 2>&1); then
    echo "$out" >&2
    echo "typecheck: src/tests/$check.sh failed (see above)" >&2
    exit 1
  fi
done
echo "typecheck: shell checks ok ($SHELL_CHECKS)"

# editor/ is built from the engine and src/hosts/vscode/, and rebuilt before a release: only a note here, since every engine
# change would otherwise rebuild it (and parallel tasks would clash on the built file).
if [ -f scripts/build-editor.sh ] && [ -d src/hosts/vscode/node_modules ] && [ -d src/hosts/vscode/extension/node_modules ]; then
  sh scripts/build-editor.sh --check >/dev/null 2>&1 || echo "typecheck: note: editor/ is out of date; run sh scripts/build-editor.sh before a release"
fi
