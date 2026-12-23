# Handoff — fix-tests-on-busy-machine

## Change

- Change id: `fix-tests-on-busy-machine`
- Change folder: `openspec/changes/archive/2026-12-23-fix-tests-on-busy-machine/`

## State

- Current task: `none — change complete and archived; pull request #202 open`
- Head commit: `a8be719` (merge of `main`) or later on `fix/200-fix-the-tests-that-fail-on-a-busy-machin` (first load proof at `01808a3`)
- Tasks: `5` of `5` complete

## Verified

- `bash openspec/changes/archive/2026-12-23-fix-tests-on-busy-machine/tools/loaded-runs.sh 20 18` — exit 0: 20 runs in a row,
  130 of 130 tests each. Load: 18 busy `node -e 'for(;;);'` processes on 6 cores; 1-minute load average
  between 17.8 and 34.7 during the runs (10.4 before the start).
- `./verify task-end` — passed.
- After the merge of `main` (#201), the same load command again: 20 runs, 132 of 132 tests each.

## Remaining

- Mark pull request #202 ready after its head review, then merge.

## Risks

- The limit is wall time: a worker that gets no CPU for longer than the limit still reports a timeout.
