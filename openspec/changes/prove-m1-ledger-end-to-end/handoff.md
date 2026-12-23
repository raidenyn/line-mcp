# Handoff — prove-m1-ledger-end-to-end

## Change

- Change id: `prove-m1-ledger-end-to-end`
- Change folder: `openspec/changes/prove-m1-ledger-end-to-end/`

## State

- Current task: `1.1 contract tests` (the plan is complete and reviewed; nothing is implemented)
- Head commit: `1395690` plus the planning commit on `fix/144-prove-the-m1-ledger-end-to-end`
- Tasks: `0` of `5` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 12 passed
- The three tests of `plan.md`, run in a scratch copy of the repository — 17 contract tests, 1 rollback test and the smoke scenario pass; each fails on the broken line its task names

## Remaining

- Tasks 1.1 to 2.2, after the conductor's instruction to implement

## Risks

- Session error and Hourly fetch are not observed; the owner deferred both on 2026-12-23 to before the M4 release
