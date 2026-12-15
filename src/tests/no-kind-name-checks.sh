#!/bin/sh
# T-1299: the engine asks a workflow's traits (workflowOf(t).end, .writesOutside, ...), never a kind's name. Fails on an
# isInvestigation( / isErrand( call, or a === / !== comparison with 'investigation' or 'errand', in src/engine/app/*.ts and
# src/engine/core/task.ts. src/engine/core/workflows.ts, kinds.ts and board-file.ts (the wrappers' own definition) may name them.
# The one allowed comparison is the PROMPT id in WORKER_PROMPT (src/engine/app/workers.ts: workPromptOf(...) === 'investigation').
# Not a `claude plugin test` file (that runtime can't read files). Usage: sh src/tests/no-kind-name-checks.sh [folder]
set -u
root=${1:-"$(cd "$(dirname "$0")/../.." && pwd)"}
cd "$root"
files=$(find src/engine/app -type f \( -name '*.ts' -o -name '*.tsx' \) | sort; echo src/engine/core/task.ts)
# comments are cut off first; the prompt id lines in WORKER_PROMPT are skipped
hits=$(for f in $files; do
  [ -f "$f" ] || continue
  sed -e 's://.*$::' "$f" | grep -nE "\bis(Investigation|Errand)\(|[!=]==[[:space:]]*['\"](investigation|errand)['\"]|['\"](investigation|errand)['\"][[:space:]]*[!=]==" | grep -vE "workPromptOf\(|kind === 'investigation' \? investigationValues" | sed -e "s:^:$f:"
done)
if [ -n "$hits" ]; then
  echo "no-kind-name-checks: a kind name is checked in the engine; ask the workflow's traits instead (workflowOf(t).end ...):" >&2
  echo "$hits" >&2
  exit 1
fi
echo "no-kind-name-checks: ok"
