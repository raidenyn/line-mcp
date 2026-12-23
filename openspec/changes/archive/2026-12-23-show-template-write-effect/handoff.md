# Handoff — show-template-write-effect

## Change

- Change id: `show-template-write-effect`
- Change folder: `openspec/changes/show-template-write-effect/`

## State

- Current task: `none — tasks complete; apply reviews next`
- Head commit: `18d8e49` on `feat/141-show-the-effect-of-a-template-write-befo`
- Tasks: `6` of `6` complete

## Verified

- `./verify task-end` — passed at ca8a287
- `pnpm exec vitest run packages/bank-mcp packages/server` and `pnpm run test:smoke` — passed at the commits named in `tasks.md`

## Remaining

- The apply reviews, verification and finalize

## Risks

- None known.

## Changed existing assertions

- `register-tools.test.ts`: saves confirm their writes; the deactivate, "still deactivated" and timezone checks read `structuredContent` instead of answer texts.
- `trusted-tenant.test.ts`, `ledger-isolation.test.ts`: writes are confirmed; the template list is read from `structuredContent`.
- `tests/support/smoke-helpers.ts`: `status: saved` instead of the old answer texts; templates and presets from `structuredContent`.
- `tests/smoke/mock-line-smoke.test.ts`: `recent` 11 → 13, 4 → 5 and 2 → 3, because the first call of a write refreshes a registered chat.

## Size

25 files, 2121 insertions and 325 deletions outside `openspec/` against `origin/main`.
