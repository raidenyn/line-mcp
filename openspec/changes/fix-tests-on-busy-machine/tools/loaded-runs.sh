#!/usr/bin/env bash
# loaded-runs.sh <runs> <loops>: run the three fixed test files <runs> times in a row
# while <loops> busy Node processes load the machine. Stops at the first failure.
set -u
runs=${1:?runs}
loops=${2:?loops}
cd "$(dirname "$0")/../../../.." || exit 1

pids=()
log=$(mktemp)
trap 'kill "${pids[@]}" 2>/dev/null; rm -f "$log"' EXIT
for _ in $(seq "$loops"); do
  timeout 1800 node -e 'for(;;);' &
  pids+=($!)
done

for run in $(seq "$runs"); do
  if pnpm exec vitest run --reporter=dot \
      packages/bank-mcp/src/regex-executor.test.ts \
      packages/bank-mcp/src/tools/list-transactions.test.ts \
      tests/smoke/process-harness.test.ts >"$log" 2>&1; then
    echo "run $run: passed ($(grep -oE 'Tests +[0-9]+ passed \([0-9]+\)' "$log")) loadavg $(cut -d' ' -f1-3 /proc/loadavg)"
  else
    cat "$log"
    echo "run $run: FAILED loadavg $(cut -d' ' -f1-3 /proc/loadavg)"
    exit 1
  fi
done
