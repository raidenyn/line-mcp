# Handoff — guide-statement-review

## Change

- Change id: `guide-statement-review`
- Change folder: `openspec/changes/guide-statement-review/`
- Issue: https://github.com/raidenyn/line-mcp/issues/261 (task `statement-reconciliation/m1/8`)

## State

- Current task: `3.1`; then the whole-branch review, the receipt and `finalize`
- Head commit: the commit that holds this file, on `feat/261-guide-the-agent-through-a-statement-revi`
- Tasks: `5` of `5` complete with this commit

## Verified

- `pnpm exec openspec validate guide-statement-review --strict` — passed
- `./verify` — passed after each of tasks 1.1–2.1; the passes are flagged because `skills.test.ts` changed
  after a failed run (an unused helper), until a non-editing reviewer or the owner accepts it
- `./verify task-end` — run on the commit that holds this file (task 3.1)

## Remaining

- The whole-branch review, `apply.md`, `verify.md`, the pull request and its merge.

## Risks

- None known beyond those in `design.md`.
