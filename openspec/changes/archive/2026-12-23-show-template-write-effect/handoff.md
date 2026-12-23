# Handoff — show-template-write-effect

## Change

- Change id: `show-template-write-effect`
- Change folder: `openspec/changes/show-template-write-effect/`

## State

- Current task: `finalize — draft PR, head review, merge`
- Head commit: see the branch; `origin/main` merged after #184
- Tasks: `6` of `6` complete

## Verified

- `./verify task-end` — passed after the merge
- Apply review, 2 rounds, clean; `verify.md`: PASS_WITH_WARNINGS (before the merge)

## Remaining

- The finalize flow from its first step not done

## Risks

- None known.

## Changed existing assertions

- `register-tools.test.ts`: saves confirm their writes; the deactivate, "still deactivated" and timezone checks read `structuredContent` instead of answer texts.
- `trusted-tenant.test.ts`, `ledger-isolation.test.ts`: writes are confirmed; the template list is read from `structuredContent`.
- `tests/support/smoke-helpers.ts`: `status: saved` instead of the old answer texts; templates and presets from `structuredContent`.
- `tests/smoke/mock-line-smoke.test.ts`: `recent` 7 → 9 (11 → 13 before `origin/main` was merged), 4 → 5 and 2 → 3, because the first call of a write refreshes a registered chat.

- `legacy-categories.test.ts` (from #184): its template write is confirmed.

## Size

25 files, 2121 insertions and 325 deletions outside `openspec/` against `origin/main`.
