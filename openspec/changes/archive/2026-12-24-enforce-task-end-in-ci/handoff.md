# Handoff — enforce-task-end-in-ci

## Change

- Change id: `enforce-task-end-in-ci`
- Change folder: `openspec/changes/archive/2026-12-24-enforce-task-end-in-ci/`

## State

- Current task: `none — change complete; archive and pull request`
- Head commit: `e8fbb56` on `fix/218-enforce-verify-task-end-on-main-so-that` (code; later commits are records)
- Tasks: `4` of `4` complete

## Verified

- `pnpm exec vitest run tests/release` — 229/229 passed
- `./verify task-end` at `463cfdc` — passed in 87 s
- `bash openspec/changes/archive/2026-12-24-enforce-task-end-in-ci/tools/gate-breaks.sh` (then in the
  unarchived change folder) at `e8fbb56` — exit 0, output below

```text
job commands:
  pnpm install --frozen-lockfile
  pnpm run build
  ./verify task-end
case lint: exit 1 in 43 s
  changed: failed (exit code 1) in 4091 ms
  lint: failed (exit code 1) in 27284 ms
  openspec: passed in 2119 ms
  instructions: passed in 184 ms
  rules: passed in 258 ms
  tests: not run (waits for changed, lint)
  verify: task-end failed.
  as expected
case tests: exit 1 in 85 s
  changed: passed in 11227 ms
  lint: passed in 26602 ms
  openspec: failed (exit code 1) in 2379 ms
  instructions: passed in 308 ms
  rules: passed in 289 ms
  tests: failed (exit code 1) in 41945 ms
  verify: task-end failed.
  as expected
case pass: exit 0 in 88 s
  changed: passed in 13152 ms
  lint: passed in 26824 ms
  openspec: passed in 1411 ms
  instructions: passed in 160 ms
  rules: passed in 200 ms
  tests: passed in 48910 ms
  verify: task-end passed in 76376 ms.
  as expected
```

## Remaining

- The pull request: checks, head review, then the owner merges it and adds `verify-task-end` to the ruleset.

## Risks

- The gate step took 61 s on a GitHub runner (job `verify-task-end`, head `389b443`), below the
  200 s at which `plan.md` raises the timeout. A `package.json` change runs the unit suites twice.
