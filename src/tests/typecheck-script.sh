#!/bin/sh
# Checks scripts/typecheck.sh (T-361, T-9). Not a `claude plugin test` file: that runtime can't run processes.
# Run: sh src/tests/typecheck-script.sh
# 1. Clean worktree (no .claude-plugin/types): deliberate type errors and strict noUncheckedIndexedAccess must fail
#    (exit 1), Claude-only files are skipped, fixed host-neutral code passes (exit 0), missing tsconfig.json exits 2.
# 2. Generated-types environment (with .claude-plugin/types/tsconfig.json): Claude-only files and strict checks run
#    against the generated Claude Code types, src/hosts/opencode stays excluded, and fixed code passes.
# 3. TypeScript cache/retry (bun and npm fallback) and host-free checks.
set -u
here="$(cd "$(dirname "$0")/../.." && pwd)"
script="$here/scripts/typecheck.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fails=0
bad() { echo "FAIL: $1"; fails=$((fails + 1)); }

mkdir -p "$tmp/hooks" "$tmp/src/hosts/claude"
cp "$here/tsconfig.json" "$tmp/tsconfig.json"
cp "$here/tsconfig.claude.json" "$tmp/tsconfig.claude.json"
printf 'const n: number = "not a number"\nexport { n }\n' > "$tmp/hooks/bad.ts"
# noUncheckedIndexedAccess must be on even without .claude-plugin/types (strict settings, not loose ones)
printf 'const a: string[] = []\nconst s: string = a[0]\nexport { s }\n' > "$tmp/hooks/strict.ts"
# Claude-only file: skipped in clean worktrees, checked when .claude-plugin/types/tsconfig.json is present
printf "import { register } from 'claude-code'\nregister(123)\n" > "$tmp/src/hosts/claude/only.ts"

# 1. Clean worktree without .claude-plugin/types
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 1 ] || bad "clean worktree type error: expected exit 1, got $code: $out"
echo "$out" | grep -q "hooks/bad.ts.*TS2322" || bad "clean worktree: bad.ts error not shown: $out"
echo "$out" | grep -q "hooks/strict.ts.*TS2322" || bad "clean worktree strict settings: a[0] as string was not caught: $out"
echo "$out" | grep -q "src/hosts/claude/only.ts" && bad "clean worktree: Claude-only file should be skipped without .claude-plugin/types: $out"

printf 'const n: number = 1\nexport { n }\n' > "$tmp/hooks/bad.ts"
printf 'const a: string[] = []\nconst s: string = a[0] ?? ""\nexport { s }\n' > "$tmp/hooks/strict.ts"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "clean worktree fixed code: expected exit 0, got $code: $out"
echo "$out" | grep -q "no type errors" || bad "clean worktree fixed code: missing success line: $out"
echo "$out" | grep -q ".claude-plugin/types/tsconfig.json not found" || bad "clean worktree fixed code: should note missing Claude types: $out"

mv "$tmp/tsconfig.json" "$tmp/tsconfig.away"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 2 ] || bad "missing tsconfig.json: expected exit 2, got $code: $out"
echo "$out" | grep -q "tsconfig.json is missing" || bad "missing tsconfig.json: unclear message: $out"
mv "$tmp/tsconfig.away" "$tmp/tsconfig.json"

# 2. Generated-types environment with .claude-plugin/types/tsconfig.json
mkdir -p "$tmp/.claude-plugin/types/claude-code" "$tmp/src/hosts/opencode"
cat > "$tmp/.claude-plugin/types/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023"],
    "module": "esnext",
    "jsx": "react-jsx",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "skipLibCheck": false,
    "types": [],
    "paths": {
      "claude-code": ["./claude-code/index.d.ts"]
    }
  },
  "include": ["../../hooks/**/*"]
}
JSON
printf "declare module 'claude-code' {\n  export function register(name: string): void\n}\n" > "$tmp/.claude-plugin/types/claude-code/index.d.ts"
printf "declare const CLAUDE_ONLY_GLOBAL: string\n" > "$tmp/.claude-plugin/types/ambient.d.ts"
printf 'const a: string[] = []\nconst s: string = a[0]\nexport { s }\n' > "$tmp/src/hosts/claude/strict.ts"
# src/hosts/opencode must remain excluded by tsconfig.claude.json
printf "import { missing } from '@opencode/missing'\nexport { missing }\n" > "$tmp/src/hosts/opencode/ignored.ts"

out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 1 ] || bad "generated types error: expected exit 1, got $code: $out"
echo "$out" | grep -q "src/hosts/claude/only.ts.*TS2345" || bad "generated types: Claude-only type error not caught: $out"
echo "$out" | grep -q "src/hosts/claude/strict.ts.*TS2322" || bad "generated types: strict a[0] error not caught: $out"
echo "$out" | grep -q "src/hosts/opencode/ignored.ts" && bad "generated types: src/hosts/opencode should stay excluded: $out"

# Host-neutral tsconfig.json must not pick up .claude-plugin/types/ ambient declarations even when generated types exist
printf 'export const leaked: string = CLAUDE_ONLY_GLOBAL\n' > "$tmp/hooks/leak.ts"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 1 ] || bad "generated types ambient leak: expected exit 1, got $code: $out"
echo "$out" | grep -q "hooks/leak.ts.*TS2304" || bad "generated types ambient leak: host-neutral tsconfig loaded .claude-plugin/types: $out"
rm -f "$tmp/hooks/leak.ts"

printf "import { register } from 'claude-code'\nregister('ok')\n" > "$tmp/src/hosts/claude/only.ts"
printf 'const a: string[] = []\nconst s: string = a[0] ?? ""\nexport { s }\n' > "$tmp/src/hosts/claude/strict.ts"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "generated types fixed code: expected exit 0, got $code: $out"
echo "$out" | grep -q "Claude Code types" || bad "generated types fixed code: should note Claude Code types ran: $out"

rm -rf "$tmp/.claude-plugin" "$tmp/src/hosts/opencode" "$tmp/src/hosts/claude/only.ts" "$tmp/src/hosts/claude/strict.ts"

# 3b. T-480: TypeScript is installed once into a cache and reused; an install is retried once;
# once the cache exists, a failing install (no network) doesn't matter. A fake bun stands in.
mkdir -p "$tmp/fakebin"
cat > "$tmp/fakebin/bun" <<'FAKE'
#!/bin/sh
n=$(cat "$FAKE_BUN_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$FAKE_BUN_COUNT"
if [ "$FAKE_BUN_FAIL" = always ] || [ "$n" -le "$FAKE_BUN_FAIL" ]; then echo "fake bun: no network" >&2; exit 1; fi
mkdir -p node_modules/typescript/bin
printf '{ "name": "typescript", "version": "5.9.3" }\n' > node_modules/typescript/package.json
printf 'console.log("fake tsc ran")\n' > node_modules/typescript/bin/tsc
FAKE
chmod +x "$tmp/fakebin/bun"
fake() { # $1 failures before bun works ("always" = never works); runs the script on the fixed copy
  FAKE_BUN_FAIL=$1 FAKE_BUN_COUNT="$tmp/bun-count" SYMCC_TS_CACHE="$tmp/tscache/ts" PATH="$tmp/fakebin:$PATH" \
    sh "$script" "$tmp" 2>&1
}
rm -f "$tmp/bun-count"
out="$(fake always)"; code=$?
[ "$code" -eq 2 ] || bad "install never works: expected exit 2, got $code: $out"
echo "$out" | grep -q "retrying once" || bad "install never works: no retry: $out"
echo "$out" | grep -q "couldn't install TypeScript" || bad "install never works: unclear message: $out"
[ ! -e "$tmp/tscache/ts" ] || bad "install never works: a broken cache was left behind"
rm -f "$tmp/bun-count"
out="$(fake 1)"; code=$?
[ "$code" -eq 0 ] || bad "install works on the retry: expected exit 0, got $code: $out"
echo "$out" | grep -q "retrying once" || bad "install works on the retry: no retry: $out"
echo "$out" | grep -q "fake tsc ran" || bad "install works on the retry: tsc from the cache did not run: $out"
rm -f "$tmp/bun-count"
out="$(fake always)"; code=$?
[ "$code" -eq 0 ] || bad "cache exists, no network: expected exit 0, got $code: $out"
echo "$out" | grep -q "fake tsc ran" || bad "cache exists, no network: tsc from the cache did not run: $out"
[ ! -f "$tmp/bun-count" ] || bad "cache exists: bun was called again"
rm -rf "$tmp/fakebin" "$tmp/tscache" "$tmp/bun-count" "$tmp/bun.lock"

# 3c. When bun is not on PATH, npm installs TypeScript into the cache.
if command -v node >/dev/null 2>&1; then
  mkdir -p "$tmp/fakebin-npm"
  for tool in sh node dirname mkdir mktemp rm mv sed grep cat; do
    tpath=$(command -v "$tool" 2>/dev/null || true)
    [ -n "$tpath" ] && ln -s "$tpath" "$tmp/fakebin-npm/$tool"
  done
  cat > "$tmp/fakebin-npm/npm" <<'FAKE'
#!/bin/sh
n=$(cat "$FAKE_NPM_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$FAKE_NPM_COUNT"
mkdir -p node_modules/typescript/bin
printf '{ "name": "typescript", "version": "5.9.3" }\n' > node_modules/typescript/package.json
printf 'console.log("fake npm tsc ran")\n' > node_modules/typescript/bin/tsc
FAKE
  chmod +x "$tmp/fakebin-npm/npm"
  out="$(FAKE_NPM_COUNT="$tmp/npm-count" SYMCC_TS_CACHE="$tmp/tscache-npm/ts" BUN_INSTALL= HOME="$tmp/home" PATH="$tmp/fakebin-npm" sh "$script" "$tmp" 2>&1)"; code=$?
  [ "$code" -eq 0 ] || bad "npm fallback: expected exit 0, got $code: $out"
  echo "$out" | grep -q "fake npm tsc ran" || bad "npm fallback: tsc from cache did not run: $out"
  [ "$(cat "$tmp/npm-count" 2>/dev/null || echo 0)" -eq 1 ] || bad "npm fallback: expected 1 npm call"
  rm -rf "$tmp/fakebin-npm" "$tmp/tscache-npm" "$tmp/npm-count"
fi

# 4. T-372: src/tests/host-free.sh (run by the script) fails when src/engine/app/ or src/engine/core/ needs Claude Code.
ts_cache=${SYMCC_TS_CACHE:-"${XDG_CACHE_HOME:-${HOME:-/tmp}/.cache}/symcc/typescript-5.9.3"}
ts_bin="$ts_cache/node_modules/typescript/bin/tsc"
if command -v node >/dev/null 2>&1; then ts_run=node; else ts_run=bun; fi
mkdir -p "$tmp/src/tests" "$tmp/src/engine/app" "$tmp/src/engine/core" "$tmp/src/hosts/claude"
cp "$here/src/tests/host-free.sh" "$tmp/src/tests/host-free.sh"
clean() {
  printf "// a comment may say: import type { On } from 'claude-code', or 'Read'\nimport { c } from '../core/c'\nexport const a = c + 1\n" > "$tmp/src/engine/app/a.ts"
  printf 'export const c = 1\n' > "$tmp/src/engine/core/c.ts"
  printf 'export const x = 1\n' > "$tmp/src/hosts/claude/x.ts"
}
clean
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "host-free code: expected exit 0, got $code: $out"
expect_host_bound() { # $1 what, $2 the file, $3 its text, $4 the message expected
  clean
  printf "$3" > "$tmp/$2"
  out="$(SYMCC_TSC="$ts_bin" SYMCC_TSC_RUN="$ts_run" sh "$tmp/src/tests/host-free.sh" "$tmp" 2>&1)"; code=$?
  [ "$code" -eq 1 ] || bad "$1: expected exit 1, got $code: $out"
  echo "$out" | grep -q "$4" || bad "$1: message not shown: $out"
}
expect_host_bound "claude-code import" src/engine/app/a.ts "import type { On } from 'claude-code'\nexport type A = On\n" "a host-bound import.*src/engine/app/a.ts:1"
expect_host_bound "claude-code/testing import" src/engine/core/c.ts "import { test } from 'claude-code/testing'\nexport const c = test\n" "a host-bound import.*src/engine/core/c.ts:1"
expect_host_bound "node: import" src/engine/core/c.ts "import { readFileSync } from 'node:fs'\nexport const c = readFileSync\n" "a host-bound import.*node:fs"
expect_host_bound "import from src/hosts/claude/" src/engine/app/a.ts "import { x } from '../../hosts/claude/x'\nexport const a = x\n" "a host-bound import.*claude/x"
expect_host_bound "Claude tool name" src/engine/core/c.ts "export const c = ['Read', 'Edit']\n" "a Claude Code tool name.*src/engine/core/c.ts:1"
expect_host_bound "mcp__ tool name" src/engine/app/a.ts "export const a = 'mcp__symcc__board'\n" "a Claude Code tool name"
mkdir -p "$tmp/src/engine/core/sub"
expect_host_bound "claude-code import in a sub-folder" src/engine/core/sub/x.ts "import { atom } from 'claude-code'\nexport const x = atom\n" "a host-bound import.*src/engine/core/sub/x.ts:1"
rm -rf "$tmp/src/engine/core/sub"
expect_host_bound "node: import in a .tsx file" src/engine/app/y.tsx "import { readFileSync } from 'node:fs'\nexport const y = readFileSync\n" "a host-bound import.*src/engine/app/y.tsx:1"
rm -f "$tmp/src/engine/app/y.tsx"
expect_host_bound "needs Claude Code types" src/engine/app/a.ts "export const a: EngineInterface | null = null\n" "with no Claude Code types.*TS2304"
# T-377: src/hosts/node/ may use Node, but never Claude Code or src/hosts/claude/, in any import form
mkdir -p "$tmp/src/hosts/node"
printf "import { readFileSync } from 'node:fs'\nimport { S } from '../../engine/engine'\n// it never imports 'claude-code'\nexport const n = [readFileSync, S]\n" > "$tmp/src/hosts/node/ok.ts"
clean
out="$(SYMCC_TSC="$ts_bin" SYMCC_TSC_RUN="$ts_run" sh "$tmp/src/tests/host-free.sh" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "host-free with a clean src/hosts/node/: expected exit 0, got $code: $out"
expect_host_bound "src/hosts/node/: claude-code import" src/hosts/node/n.ts "import type { On } from 'claude-code'\n" "src/hosts/node/ imports Claude Code.*n.ts:1"
expect_host_bound "src/hosts/node/: dynamic import('claude-code')" src/hosts/node/n.ts "export const m = import('claude-code')\n" "src/hosts/node/ imports Claude Code.*n.ts:1"
expect_host_bound "src/hosts/node/: await import of src/hosts/claude/" src/hosts/node/n.ts "export const h = await import('../../hosts/claude/host')\n" "src/hosts/node/ imports Claude Code.*n.ts:1"
expect_host_bound "src/hosts/node/: multi-line name list" src/hosts/node/n.ts "import { a,\n  b } from '../../hosts/claude/host'\n" "src/hosts/node/ imports Claude Code.*n.ts:2"
expect_host_bound "src/hosts/node/: the src/hosts/claude folder itself" src/hosts/node/n.ts "import { claudeHost } from '../../hosts/claude'\n" "src/hosts/node/ imports Claude Code.*n.ts:1"
rm -rf "$tmp/src/hosts/node"
# T-1561: a host file imports the engine only through src/engine/engine.ts; its src/tests/ and the VS Code webview are not checked
direct="directly; import it from src/engine/engine.ts instead"
mkdir -p "$tmp/src/hosts/node/tests" "$tmp/src/hosts/vscode/extension" "$tmp/src/hosts/opencode" "$tmp/opencode" "$tmp/src/types" "$tmp/src/prompts"
printf "export const t = 1\n" > "$tmp/src/prompts/p.ts"
printf "import { c } from '../../../engine/core/c'\n" > "$tmp/src/hosts/node/tests/t.ts"
printf "import { c } from '../../../engine/core/c'\n" > "$tmp/src/hosts/vscode/extension/w.ts"
printf "import { x } from './x'\nimport { c } from '../../engine/engine'\n// import { c } from '../../engine/core/c'\n" > "$tmp/src/hosts/claude/y.ts"
clean
out="$(SYMCC_TSC="$ts_bin" SYMCC_TSC_RUN="$ts_run" sh "$tmp/src/tests/host-free.sh" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "host-free with engine imports only through src/engine/engine.ts: expected exit 0, got $code: $out"
expect_host_bound "src/hosts/claude/: direct src/engine/core/ import" src/hosts/claude/x.ts "import { c } from '../../engine/core/c'\n" "host-free: src/hosts/claude/x.ts:1 imports src/engine/core/c $direct"
expect_host_bound "src/hosts/claude/: direct import before an engine import on one line" src/hosts/claude/two.ts "import { b } from '../../engine/core/x'; import { a } from '../../engine/engine'\n" "host-free: src/hosts/claude/two.ts:1 imports src/engine/core/x $direct"
expect_host_bound "src/hosts/node/: direct import over several lines" src/hosts/node/n.ts "import {\n  c,\n} from '../../engine/core/c'\n" "host-free: src/hosts/node/n.ts:3 imports src/engine/core/c $direct"
expect_host_bound "src/hosts/opencode/: direct board-view import" src/hosts/opencode/o.ts "import { v } from '../../engine/board-view'\n" "host-free: src/hosts/opencode/o.ts:1 imports src/engine/board-view $direct"
expect_host_bound "opencode/: dynamic import of src/prompts/" opencode/s.ts "export const p = await import('../src/prompts/p')\n" "host-free: opencode/s.ts:1 imports src/prompts/p $direct"
expect_host_bound "hooks/register.tsx: src/engine/app/ import" hooks/register.tsx "import { a } from '../src/engine/app/a'\n" "host-free: hooks/register.tsx:1 imports src/engine/app/a $direct"
rm -rf "$tmp/src/hosts/node" "$tmp/src/hosts/vscode" "$tmp/src/hosts/opencode" "$tmp/opencode" "$tmp/src/types" "$tmp/src/prompts" "$tmp/hooks/register.tsx" "$tmp/src/hosts/claude/y.ts" "$tmp/src/hosts/claude/two.ts"
# T-462: src/engine/app/ and src/engine/core/ never import OpenCode; the OpenCode plugin never imports Claude Code
expect_host_bound "@opencode import" src/engine/app/a.ts "import type { Plugin } from '@opencode/plugin'\nexport type A = Plugin\n" "a host-bound import.*@opencode/plugin"
expect_host_bound "import from src/hosts/opencode/" src/engine/core/c.ts "import { x } from '../../hosts/opencode/host'\nexport const c = x\n" "a host-bound import.*opencode/host"
mkdir -p "$tmp/src/hosts/opencode" "$tmp/opencode"
expect_host_bound "src/hosts/opencode/: claude-code import" src/hosts/opencode/o.ts "import type { On } from 'claude-code'\n" "the OpenCode plugin imports Claude Code.*o.ts:1"
expect_host_bound "src/hosts/opencode/: import of src/hosts/claude/" src/hosts/opencode/o.ts "import { claudeHost } from '../claude/host'\n" "the OpenCode plugin imports Claude Code.*o.ts:1"
rm -f "$tmp/src/hosts/opencode/o.ts"
expect_host_bound "opencode/: import of src/hosts/claude/" opencode/server.ts "export const h = await import('../src/hosts/claude/host')\n" "the OpenCode plugin imports Claude Code.*server.ts:1"
rm -rf "$tmp/src/hosts/opencode" "$tmp/opencode"
# T-634: src/engine/process/ and src/engine/board-view.ts import no host either (imports only: tool names stay allowed)
mkdir -p "$tmp/src/engine/process" "$tmp/src/hosts/opencode"
printf "// the claude -p runner, no import of 'claude-code'\nimport { c } from '../core/c'\nexport const p = [c, 'Read', 'Claude']\n" > "$tmp/src/engine/process/p.ts"
printf "import { c } from './core/c'\nexport const v = c\n" > "$tmp/src/engine/board-view.ts"
clean
out="$(SYMCC_TSC="$ts_bin" SYMCC_TSC_RUN="$ts_run" sh "$tmp/src/tests/host-free.sh" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "host-free with a clean src/engine/process/ and board-view.ts: expected exit 0, got $code: $out"
expect_host_bound "src/engine/process/: claude-code import" src/engine/process/p.ts "import type { On } from 'claude-code'\n" "a host-bound import.*src/engine/process/p.ts:1"
expect_host_bound "src/engine/process/: node: import" src/engine/process/p.ts "import { spawn } from 'node:child_process'\n" "a host-bound import.*src/engine/process/p.ts:1"
expect_host_bound "src/engine/process/: import of src/hosts/opencode/" src/engine/process/p.ts "import { x } from '../../hosts/opencode/host'\n" "a host-bound import.*src/engine/process/p.ts:1"
# put p.ts back to its clean form, so the board-view.ts cases below fail on board-view.ts alone
printf "import { c } from '../core/c'\nexport const p = c\n" > "$tmp/src/engine/process/p.ts"
expect_host_bound "board-view.ts: @opencode import" src/engine/board-view.ts "import type { Plugin } from '@opencode/plugin'\n" "a host-bound import.*board-view.ts:1"
expect_host_bound "board-view.ts: fs import" src/engine/board-view.ts "import { readFileSync } from 'fs'\n" "a host-bound import.*board-view.ts:1"
expect_host_bound "board-view.ts: import of an OpenCode file" src/engine/board-view.ts "import { tui } from '../hosts/opencode/tui'\n" "a host-bound import.*board-view.ts:1"
expect_host_bound "board-view.ts: require of an OpenCode file" src/engine/board-view.ts "const t = require('../hosts/opencode/tui')\n" "a host-bound import.*board-view.ts:1"
# T-798: board-view.ts and its parts (board-view-*.ts) may import each other, but no host
printf "import { c } from './core/c'\nexport * from './board-view-band'\nexport const v = c\n" > "$tmp/src/engine/board-view.ts"
printf "import type { V } from './board-view'\nexport type B = V\n" > "$tmp/src/engine/board-view-band.ts"
clean
out="$(SYMCC_TSC="$ts_bin" SYMCC_TSC_RUN="$ts_run" sh "$tmp/src/tests/host-free.sh" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "host-free with board-view.ts and board-view-band.ts importing each other: expected exit 0, got $code: $out"
expect_host_bound "board-view-band.ts: import of an OpenCode file" src/engine/board-view-band.ts "import { tui } from '../hosts/opencode/tui'\n" "a host-bound import.*board-view-band.ts:1"
expect_host_bound "board-view-band.ts: fs import" src/engine/board-view-band.ts "import { readFileSync } from 'fs'\n" "a host-bound import.*board-view-band.ts:1"
rm -rf "$tmp/src/engine/process" "$tmp/src/hosts/opencode" "$tmp/src/engine/board-view.ts" "$tmp/src/engine/board-view-band.ts"
# and through scripts/typecheck.sh, on code that type-checks fine with Claude Code's types
clean
printf "export const c = 'WebFetch'\n" > "$tmp/src/engine/core/c.ts"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 1 ] || bad "typecheck.sh with a tool name in core: expected exit 1, got $code: $out"
echo "$out" | grep -q "host-bound code found" || bad "typecheck.sh with a tool name in core: unclear message: $out"

# 5. T-1647: the script runs the shell checks in its SHELL_CHECKS list; one failing fails it and is named.
checks=$(sed -n 's/^SHELL_CHECKS="\(.*\)"$/\1/p' "$script")
[ -n "$checks" ] || bad "SHELL_CHECKS list: not found in scripts/typecheck.sh"
for c in $checks; do [ -f "$here/src/tests/$c.sh" ] || bad "SHELL_CHECKS list: src/tests/$c.sh does not exist"; done
cp "$here/src/tests/timeline-helper.sh" "$tmp/src/tests/timeline-helper.sh"
clean
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "shell checks passing (missing ones skipped): expected exit 0, got $code: $out"
echo "$out" | grep -q "typecheck: shell checks ok" || bad "shell checks passing: no ok line: $out"
printf "export const c = 1\nexport const t = { timeline: ['by hand'] }\n" > "$tmp/src/engine/core/c.ts"
out="$(sh "$script" "$tmp" 2>&1)"; code=$?
[ "$code" -eq 1 ] || bad "a failing shell check: expected exit 1, got $code: $out"
echo "$out" | grep -q "typecheck: src/tests/timeline-helper.sh failed" || bad "a failing shell check: not named: $out"
echo "$out" | grep -q "src/engine/core/c.ts:2" || bad "a failing shell check: its own output not shown: $out"
rm -f "$tmp/src/tests/timeline-helper.sh"

if [ "$fails" -eq 0 ]; then echo "typecheck-script: all checks passed"; else exit 1; fi
