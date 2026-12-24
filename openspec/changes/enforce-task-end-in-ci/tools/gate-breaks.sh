#!/usr/bin/env bash
# gate-breaks.sh: run the commands of the CI job `verify-task-end`, read from ci.yml, in scratch
# clones of the current commit. A lint break and a broken spec with a failing smoke test must
# fail the gate; a change to a package test only must pass. The repository is not changed.
set -u
# Not by folder depth: archiving moves this script.
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel) || exit 1
work=$(mktemp -d) || exit 1
trap 'rm -rf "$work"' EXIT

(cd "$repo" && node -e '
  const { parse } = require("yaml");
  const ci = parse(require("node:fs").readFileSync(".github/workflows/ci.yml", "utf8"));
  const runs = ci.jobs["verify-task-end"].steps.filter((step) => step.run).map((step) => step.run);
  if (runs.length !== 3) throw new Error(`expected 3 run steps, found ${runs.length}`);
  console.log(runs.join("\n"));
') >"$work/job.sh" || exit 1
echo "job commands:"
sed 's/^/  /' "$work/job.sh"

break_lint() {
  printf 'const unused = 1;\n' >scripts/probe.mjs
}

break_tests() {
  printf "import { expect, it } from 'vitest';\n\nit('breaks on purpose', () => {\n  expect(1).toBe(2);\n});\n" \
    >tests/smoke/probe.test.ts
  mkdir -p openspec/specs/probe-break
  printf '# probe-break Specification\n\n## Purpose\n\nA spec without requirements.\n' \
    >openspec/specs/probe-break/spec.md
}

break_pass() {
  printf '// A right change to a package test only.\n' >>packages/line-mcp/src/auth/oauth-router.test.ts
}

# probe <case>: the exit code of the job's commands goes to <case>.code, the output to <case>.log.
probe() {
  local dir=$work/$1 start
  start=$(date +%s)
  (
    set -e
    git init -q "$dir"
    cd "$dir"
    git fetch -q "$repo" refs/remotes/origin/main:refs/remotes/origin/main
    git fetch -q "$repo" HEAD
    git checkout -q --detach FETCH_HEAD
    git config user.name probe
    git config user.email probe@example.invalid
    "break_$1"
    git add -A
    git commit -qm 'test: probe the gate'
  ) >"$work/$1.log" 2>&1 || {
    echo setup >"$work/$1.code"
    return
  }
  (cd "$dir" && bash -e "$work/job.sh") >>"$work/$1.log" 2>&1
  echo $? >"$work/$1.code"
  echo $(($(date +%s) - start)) >"$work/$1.seconds"
}

failed=0

# report <case> <0 = must pass, 1 = must fail> <outcome line>...
report() {
  local name=$1 want=$2 code line ok=1
  shift 2
  code=$(cat "$work/$name.code")
  [ "$code" = setup ] && ok=0
  if [ "$want" = 0 ]; then [ "$code" = 0 ] || ok=0; else [ "$code" != 0 ] || ok=0; fi
  for line in "$@"; do grep -q "^$line" "$work/$name.log" || ok=0; done
  echo "case $name: exit $code in $(cat "$work/$name.seconds" 2>/dev/null || echo '?') s"
  grep -E '^(changed|lint|openspec|instructions|rules|tests|verify): ' "$work/$name.log" | sed 's/^/  /'
  if [ "$ok" = 1 ]; then
    echo "  as expected"
  else
    failed=1
    echo "  NOT as expected, log:"
    cat "$work/$name.log"
  fi
}

probe lint &
probe tests &
wait
probe pass

report lint 1 'lint: failed'
report tests 1 'openspec: failed' 'tests: failed'
report pass 0 'changed: passed' 'verify: task-end passed'
exit "$failed"
