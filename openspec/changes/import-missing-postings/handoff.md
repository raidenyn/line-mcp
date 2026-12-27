# Handoff — import-missing-postings

## Change

- Change id: `import-missing-postings`
- Change folder: `openspec/changes/import-missing-postings/`
- Issue: https://github.com/raidenyn/line-mcp/issues/259 (task `statement-reconciliation/m1/6`)

## State

- Current task: `1.1 Add entries of a statement in the ledger` (planning complete, no code written)
- Head commit: the commit that adds this folder, on `feat/259-import-genuinely-missing-postings-exactl`
- Tasks: `0` of `8` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Planning reviews of proposal, design, specs, tasks and plan by claudeAgent/claude-opus-5-6#medium — clean

## Remaining

- Tasks 1.1 to 3.1 of `tasks.md`, in this order, by `plan.md`. Run `pnpm run build` once first.
- The pull request says `Closes raidenyn/line-mcp#259` and reports each acceptance criterion with its evidence, the size against the estimate, and effects on later tasks.

## Risks

- The change is larger than the estimate of the task (about 650 lines, 11 files): refund pairs touch every figure. If it does not fit, the issue's rule "If it does not fit" applies; tasks 1.1 to 1.3 and 1.4 to 1.5 are the two coherent parts.
- `COUNTS_IN_TOTALS` needs the window parameters in every query: a reader without them fails loudly.
