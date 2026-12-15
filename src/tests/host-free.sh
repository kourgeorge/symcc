#!/bin/sh
# Guards the host-free code (T-372, step 9 of docs/research/host-independence.md): src/engine/app/ and src/engine/core/, with
# what they import (src/engine/board.ts, name.ts, host.ts, src/types/index.d.ts, src/prompts/, src/kinds/), must load in another program
# (an OpenCode plugin, a standalone client) with no Claude Code. Not a `claude plugin test` file: that runtime can't
# read files or run processes. scripts/typecheck.sh runs it. Usage: sh src/tests/host-free.sh [folder]
# It fails when one of those files
#   1. imports 'claude-code' (or 'claude-code/...'), OpenCode ('@opencode/...'), a Node built-in ('node:...', 'fs',
#      ...), Bun, or anything in src/hosts/ (a client: src/hosts/claude/, src/hosts/opencode/, ...) or hooks/register.tsx;
#   2. names a Claude Code tool in its code ('Read', 'WebSearch', mcp__..., not in comments): those live in src/hosts/claude/;
#   3. does not type-check with no Claude Code types loaded (plain es2023, "types": []);
#   4. (src/engine/app/ and src/engine/core/ only) says "Claude" or "ctrl+x" in its code, not in comments (T-475): the texts the
#      owner sees take those from the host's words (HostWords.assistant, app, backToBoard; claude/host.ts CLAUDE_WORDS).
# The engine's other host-free files (T-634, step S1 of docs/research/standalone-app.md section 12): src/engine/process/ and
# the board's view helpers in src/engine/board-view.ts and its parts (board-view-*.ts, T-798) get check 1 only
# (imports), so a later standalone client can load them too; so does src/engine/engine.ts (T-635). They may still name
# Claude Code tools and words (the `claude -p` runner does).
set -u
root=${1:-"$(cd "$(dirname "$0")/../.." && pwd)"}
cd "$root"
[ -f "$root/scripts/find-bun.sh" ] && { . "$root/scripts/find-bun.sh"; find_bun || true; }
fails=0
bad() { echo "host-free: $1" >&2; fails=$((fails + 1)); }
# tsc: scripts/typecheck.sh passes its cached copy in SYMCC_TSC (run with SYMCC_TSC_RUN, T-480); run alone, use bunx
have_tsc() { [ -n "${SYMCC_TSC:-}" ] || command -v bunx >/dev/null 2>&1; }
tsc() {
  if [ -n "${SYMCC_TSC:-}" ]; then "${SYMCC_TSC_RUN:-node}" "$SYMCC_TSC" "$@"; else bunx -p typescript@5.9.3 tsc "$@"; fi
}

# the shared files (those that exist: scripts/typecheck.sh's own test runs it on a small copy)
# every .ts and .tsx file under src/engine/app/ and src/engine/core/, sub-folders too
shared=$(find src/engine/app src/engine/core -type f \( -name '*.ts' -o -name '*.tsx' \) 2>/dev/null | sort)
files=$(printf '%s\n' $shared; ls src/engine/board.ts src/engine/name.ts src/engine/host.ts src/types/index.d.ts src/prompts/*.ts src/kinds/*.ts 2>/dev/null)
files=$(echo $files)
# imports only (T-634): every .ts file under src/engine/process/, src/engine/board-view.ts and its parts (T-798), and
# src/engine/engine.ts (T-635)
imports_only=$(echo $(find src/engine/process -type f \( -name '*.ts' -o -name '*.tsx' \) 2>/dev/null | sort; ls src/engine/board-view.ts src/engine/board-view-*.ts src/engine/engine.ts 2>/dev/null))
[ -n "$files$imports_only" ] || { echo "host-free: no shared files here, nothing to check"; exit 0; }
# T-1709: with the engine here, an empty list means a moved folder left a check reading nothing (it would pass)
count() { set -- $1; echo $#; }
if [ -f src/engine/engine.ts ]; then
  [ "$(count "$shared")" -gt 0 ] || bad "found no files under src/engine/app/ or src/engine/core/"
  [ "$(count "$imports_only")" -gt 0 ] || bad "found no files under src/engine/process/"
fi

# the code without its comment lines (// ..., and the * lines of /** ... */ blocks), as "file:line:text"
code() { [ -n "$files" ] || return 0; grep -nHvE '^[[:space:]]*(//|/?\*)' $files; }
imports_code() { grep -nHvE '^[[:space:]]*(//|/?\*)' $files $imports_only; }

NODE='fs|fs/promises|path|os|child_process|process|crypto|util|events|stream|url|http|https|net|tty|readline|buffer|assert|zlib|worker_threads|module|vm'
hits=$(imports_code | grep -E "(from|import|require)[[:space:]]*\(?[[:space:]]*['\"]" |
  grep -E "['\"](claude-code(/[^'\"]*)?|@opencode/[^'\"]*|node:[^'\"]*|bun(:[^'\"]*)?|($NODE))['\"]|['\"][^'\"]*(/hosts/|/hosts['\"]|/claude/|/claude['\"]|/opencode/|/opencode['\"]|register(\.tsx)?['\"])")
if [ -n "$hits" ]; then
  echo "$hits" | while IFS= read -r hit; do echo "host-free: a host-bound import (keep it in src/hosts/): $hit" >&2; done
  fails=$((fails + 1))
fi

# T-1561 (S5 in docs/research/standalone-app.md): a host reaches the engine only through src/engine/engine.ts. A host file
# (src/hosts/claude/, hooks/register.tsx, src/hosts/opencode/, opencode/, src/hosts/node/, src/hosts/vscode/,
# src/hosts/copilot/; not their src/tests/, node_modules/ or dist/ folders) fails when one of its imports names an engine file
# directly. The one exception: src/hosts/vscode/extension/, the webview bundled for the browser, where all of
# src/engine/engine.ts would pull in Node code.
host_files=$( (ls hooks/register.tsx 2>/dev/null
  find src/hosts/claude src/hosts/opencode opencode src/hosts/node src/hosts/vscode src/hosts/copilot -type f \( -name '*.ts' -o -name '*.tsx' \) \
    -not -name '*.d.ts' -not -path '*/tests/*' -not -path '*/node_modules/*' -not -path '*/dist/*' \
    -not -path 'src/hosts/vscode/extension/*' 2>/dev/null) | sort)
ENGINE_FILES='^(src/engine/(app|core|process)(/.*)?|src/engine/(host|board|name)|src/(types|prompts|kinds)(/.*)?|src/engine/board-view(-[a-z]+)?)$'
[ ! -f src/engine/engine.ts ] || [ "$(count "$host_files")" -gt 0 ] || bad "found no host files under src/hosts/, hooks/ or opencode/"
if [ -n "$host_files" ]; then
  direct=$(grep -nHE "(from|import|require)[[:space:]]*\(?[[:space:]]*['\"]\.[^'\"]*['\"]" $host_files | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|/?\*)' |
    while IFS= read -r hit; do
      file=${hit%%:*}; rest=${hit#*:}; line=${rest%%:*}
      # every import path on the line, not just the last (two imports can share a line)
      printf '%s\n' "${rest#*:}" | grep -oE "(from|import|require)[[:space:]]*\(?[[:space:]]*['\"]\.[^'\"]*['\"]" |
        sed -E "s/.*['\"](\.[^'\"]*)['\"]$/\1/" | while IFS= read -r spec; do
        dir=$(cd "$(dirname "$file")/$(dirname "$spec")" 2>/dev/null && pwd -P) || continue
        mod=${dir#"$(pwd -P)"/}/$(basename "$spec"); [ "$dir" = "$(pwd -P)" ] && mod=$(basename "$spec")
        mod=$(printf '%s\n' "$mod" | sed -E 's/\.tsx?$//; s/\/index$//')
        printf '%s\n' "$mod" | grep -qE "$ENGINE_FILES" &&
          echo "host-free: $file:$line imports $mod directly; import it from src/engine/engine.ts instead"
      done
    done)
  if [ -n "$direct" ]; then
    echo "$direct" >&2
    fails=$((fails + 1))
  fi
fi

# src/engine/engine.ts (T-635) lists the engine names; src/tests/engine-names.mjs notes the ones no host imports any more
# (never a failure), and fails only when src/engine/engine.ts itself is not re-exports only
if [ -f src/engine/engine.ts ] && [ -f src/tests/engine-names.mjs ]; then
  if command -v node >/dev/null 2>&1; then js=node; else js=bun; fi
  "$js" src/tests/engine-names.mjs "$root" || bad "src/engine/engine.ts is not a plain list of engine re-exports (see above)"
  # drift (a host starting or stopping to use an engine name) is only noted, never a failure
  if [ -f src/tests/engine-drift.sh ]; then
    sh src/tests/engine-drift.sh "$root" >/dev/null || bad "src/tests/engine-drift.sh: drift in src/engine/engine.ts must only be noted (see above)"
  fi
  # T-1222: docs/architecture.md's export list must list the same modules and names as src/engine/engine.ts
  if [ -f src/tests/engine-doc.mjs ] && [ -f docs/architecture.md ]; then
    "$js" src/tests/engine-doc.mjs "$root" || bad "docs/architecture.md's export list does not match src/engine/engine.ts (see above)"
  fi
fi

# T-926: every host.env / $.env name read in the code Claude Code loads is written out in the Claude host's envGet
if [ -f src/tests/env-names.sh ] && [ -f src/hosts/claude/host.ts ]; then
  sh src/tests/env-names.sh "$root" >/dev/null || bad "src/tests/env-names.sh: an env read is missing from envGet in src/hosts/claude/host.ts (see above)"
fi

# Claude Code's tool names, quoted. Role files use symcc's words (tools: web); only src/hosts/claude/ maps them.
TOOLS='Read|Edit|Write|MultiEdit|NotebookEdit|Bash|BashOutput|KillShell|Glob|Grep|LS|WebSearch|WebFetch|TodoWrite|Task|Agent|AskUserQuestion|ExitPlanMode|EnterPlanMode|Skill'
hits=$(code | grep -E "['\"\`]($TOOLS)['\"\`]|mcp__")
if [ -n "$hits" ]; then
  echo "$hits" | while IFS= read -r hit; do echo "host-free: a Claude Code tool name (keep it in src/hosts/claude/): $hit" >&2; done
  fails=$((fails + 1))
fi

# Texts the owner sees name no host: "Claude", "Claude Code" and Claude Code's keys come from the host's words.
if [ -n "$shared" ]; then
  hits=$(grep -nHvE '^[[:space:]]*(//|/?\*)' $shared | grep -E 'Claude|ctrl\+x')
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: a Claude Code word in a shared text (take it from the host's words, HostWords): $hit" >&2; done
    fails=$((fails + 1))
  fi
fi

# They type-check on their own, with no Claude Code types: an import of 'claude-code' or 'node:...' can't be found then.
if have_tsc; then
  tmp="$(mktemp -d)"
  list=$(printf '%s\n' $shared | grep . | sed "s|.*|\"$root/&\"|" | paste -sd, -)
  if [ -n "$list" ]; then
    printf '{ "compilerOptions": { "target": "es2023", "lib": ["es2023"], "module": "esnext", "jsx": "react-jsx", "moduleResolution": "bundler", "strict": true, "noUncheckedIndexedAccess": true, "noEmit": true, "skipLibCheck": false, "types": [], "typeRoots": [] }, "files": [%s] }\n' "$list" > "$tmp/tsconfig.json"
    if ! out=$(tsc --noEmit --pretty false -p "$tmp/tsconfig.json" 2>&1); then
      echo "$out" | grep "error TS" | sed "s|$root/||" | while IFS= read -r e; do echo "host-free: with no Claude Code types: $e" >&2; done
      fails=$((fails + 1))
    fi
  fi
  rm -rf "$tmp"
else
  bad "no tsc (bunx is not on PATH), so the type check with no Claude Code types was skipped"
fi

# The Node host (src/hosts/node/, T-377) runs symcc with no Claude Code: it may use Node and Bun, but never imports
# 'claude-code' or anything in src/hosts/claude/ or hooks/register.tsx, and it type-checks with its own Node declarations
# (src/hosts/node/env.d.ts, src/hosts/node/tsconfig.json). src/hosts/node/tests/node-host.spec.ts checks the same imports under bun test.
node_files=$(find src/hosts/node -type f \( -name '*.ts' -o -name '*.tsx' \) 2>/dev/null | sort)
if [ -n "$node_files" ]; then
  # a module name after `from` (any line, so a long name list's last line too), a bare `import '...'`, or a dynamic
  # `import('...')`; the name is claude-code(/...), a path through or ending in /claude, or register(.tsx)
  q="['\"\`]"
  nq="[^'\"\`]"
  hits=$(grep -nHE "(^|[^[:alnum:]_\$.])(from|import)[[:space:]]*\(?[[:space:]]*$q(claude-code(/$nq*)?|$nq*/claude(/$nq*)?|$nq*/register(\.tsx)?)$q" $node_files)
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: src/hosts/node/ imports Claude Code (it must run without it): $hit" >&2; done
    fails=$((fails + 1))
  fi
  if [ -f src/hosts/node/tsconfig.json ] && have_tsc; then
    if ! out=$(tsc --noEmit --pretty false -p src/hosts/node/tsconfig.json 2>&1); then
      echo "$out" | grep "error TS" | while IFS= read -r e; do echo "host-free: src/hosts/node/: $e" >&2; done
      fails=$((fails + 1))
    fi
  fi
fi

# The OpenCode plugin (src/hosts/opencode/ and its entries in opencode/, T-462) may use Node, Bun and OpenCode, but never
# imports 'claude-code' or anything in src/hosts/claude/ or hooks/register.tsx, and it type-checks with its own settings
# (src/hosts/opencode/tsconfig.json, with src/hosts/node/env.d.ts's Node declarations and its own OpenCode types in ctx.ts).
oc_files=$(find src/hosts/opencode opencode -type f \( -name '*.ts' -o -name '*.tsx' \) 2>/dev/null | sort)
if [ -n "$oc_files" ]; then
  q="['\"\`]"
  nq="[^'\"\`]"
  hits=$(grep -nHE "(^|[^[:alnum:]_\$.])(from|import)[[:space:]]*\(?[[:space:]]*$q(claude-code(/$nq*)?|$nq*/claude(/$nq*)?|$nq*/register(\.tsx)?)$q" $oc_files)
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: the OpenCode plugin imports Claude Code (it must run without it): $hit" >&2; done
    fails=$((fails + 1))
  fi
  if [ -f src/hosts/opencode/tsconfig.json ] && have_tsc; then
    if ! out=$(tsc --noEmit --pretty false -p src/hosts/opencode/tsconfig.json 2>&1); then
      echo "$out" | grep "error TS" | while IFS= read -r e; do echo "host-free: src/hosts/opencode/: $e" >&2; done
      fails=$((fails + 1))
    fi
  fi
fi

# The Copilot CLI host (src/hosts/copilot/, T-957) is type-checked with the engine (the program parts are given
# in, so it imports no Node), but like the other hosts it never imports 'claude-code', src/hosts/claude/, src/hosts/opencode/
# or hooks/register.tsx, nor a Node built-in or Bun.
cp_files=$(find src/hosts/copilot -type f \( -name '*.ts' -o -name '*.tsx' \) 2>/dev/null | sort)
if [ -n "$cp_files" ]; then
  q="['\"\`]"
  nq="[^'\"\`]"
  hits=$(grep -nHE "(^|[^[:alnum:]_\$.])(from|import)[[:space:]]*\(?[[:space:]]*$q(claude-code(/$nq*)?|node:$nq*|bun(:$nq*)?|$nq*/claude(/$nq*)?|$nq*/opencode(/$nq*)?|$nq*/register(\.tsx)?)$q" $cp_files)
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: the Copilot host imports Claude Code, OpenCode, Node or Bun (its program parts are given in): $hit" >&2; done
    fails=$((fails + 1))
  fi
fi

# The Cursor host (src/hosts/vscode/) may use Node and the Cursor SDK, but never imports 'claude-code' or anything in
# src/hosts/claude/ or hooks/register.tsx. Its type check needs its own packages (npm install in src/hosts/vscode/), so it
# runs there (npm run typecheck), not here. Its build output (dist/) and packages are not looked at.
cursor_files=$(find src/hosts/vscode -type f \( -name '*.ts' -o -name '*.tsx' \) -not -path '*/node_modules/*' -not -path '*/dist/*' 2>/dev/null | sort)
if [ -n "$cursor_files" ]; then
  q="['\"\`]"
  nq="[^'\"\`]"
  hits=$(grep -nHE "(^|[^[:alnum:]_\$.])(from|import)[[:space:]]*\(?[[:space:]]*$q(claude-code(/$nq*)?|$nq*/claude(/$nq*)?|$nq*/register(\.tsx)?)$q" $cursor_files)
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: src/hosts/vscode/ imports Claude Code (it must run without it): $hit" >&2; done
    fails=$((fails + 1))
  fi
fi

# The Copilot extension's entry (copilot/entry.ts, T-960) may use Node and the Copilot SDK, never Claude Code, and it
# type-checks with its own settings (copilot/tsconfig.json: src/hosts/node/env.d.ts plus copilot/sdk.d.ts).
ce_files=$(find copilot -maxdepth 1 -type f -name '*.ts' -not -name '*.d.ts' 2>/dev/null | sort)
if [ -n "$ce_files" ]; then
  q="['\"\`]"
  nq="[^'\"\`]"
  hits=$(grep -nHE "(^|[^[:alnum:]_\$.])(from|import)[[:space:]]*\(?[[:space:]]*$q(claude-code(/$nq*)?|$nq*/claude(/$nq*)?|$nq*/opencode(/$nq*)?|$nq*/register(\.tsx)?)$q" $ce_files)
  if [ -n "$hits" ]; then
    echo "$hits" | while IFS= read -r hit; do echo "host-free: the Copilot extension entry imports Claude Code or OpenCode: $hit" >&2; done
    fails=$((fails + 1))
  fi
  if [ -f copilot/tsconfig.json ] && have_tsc; then
    if ! out=$(tsc --noEmit --pretty false -p copilot/tsconfig.json 2>&1); then
      echo "$out" | grep "error TS" | while IFS= read -r e; do echo "host-free: copilot/: $e" >&2; done
      fails=$((fails + 1))
    fi
  fi
fi

# T-1658: tsconfig.claude.json type-checks src/tests/, hooks/, src/engine/, src/hosts/claude/ and src/hosts/copilot/ with Claude Code's
# types only. A file there that imports src/hosts/vscode/ drags the whole Cursor host in without its own packages and Node
# types, and the type check then fails whenever the generated Claude Code types exist (and passes when they don't).
# Test the Cursor host in src/hosts/vscode/tests/.
hits=$(grep -rnE "(from|import)[[:space:]]*\(?[[:space:]]*(['\"][./]*(src)?/hosts/vscode|['\"]\.\./vscode/)" src/tests hooks src/engine src/hosts/claude src/hosts/copilot --include='*.ts' --include='*.tsx' 2>/dev/null |
  grep -v '/node_modules/')
if [ -n "$hits" ]; then
  echo "$hits" | while IFS= read -r hit; do echo "host-free: imports src/hosts/vscode/ (test it in src/hosts/vscode/tests/ instead): $hit" >&2; done
  fails=$((fails + 1))
fi

echo "host-free: checked $(count "$files") shared files, $(count "$imports_only") import-only engine files and $(count "$host_files") host files"
if [ "$fails" -eq 0 ]; then echo "host-free: src/engine/app/, src/engine/core/, src/engine/process/, src/hosts/node/, src/hosts/vscode/, src/hosts/opencode/ and src/hosts/copilot/ need no Claude Code, and src/engine/engine.ts is re-exports only"; else exit 1; fi
