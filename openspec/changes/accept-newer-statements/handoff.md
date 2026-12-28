# Handoff — accept-newer-statements

## Change

- Change id: `accept-newer-statements`
- Change folder: `openspec/changes/accept-newer-statements/`
- Issue: https://github.com/raidenyn/line-mcp/issues/283 (`statement-reconciliation/m2/7`)

## State

- Current task: `1.1` — not started; the planning is complete and nothing is implemented
- Head commit: the commit that adds this file, on `feat/283-accept-newer-bills-that-differ-only-in-f`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — all items pass
- Planning reviews of the proposal, design, specs, tasks and plan — each ended clean; `brainstorm.md`, "Decided without you", has the rounds

## Remaining

- Tasks 1.1 to 3.2 of `tasks.md`, in their order, by `plan.md`

## Risks

- The refactoring of `entryBlockers` (1.3) could change a comparison or its token; its existing tests stay unedited.
- An older build that runs in between does not mark the versions it takes away, so the owner may be asked once more than needed; 3.1 rehearses it.

### Older build

Old build: `acb7fce` (the merge base with `origin/main`, 21 schema steps), from `git archive` into a scratch folder. A synthetic ledger: a standalone account, one purchase of 100.00 USD linked and settled at 3,495.00 THB, a newer bill at 3,505.00 put in force with `order_basis: "printed"`. Writes on, one copy of the data root for each case, one server at a time.

- Old list: the row shows 100.00 USD counted at 3505.00, one link, version 2, and three history entries, the last `set_settlement` without `order_basis`; no error.
- Old stage: a bill at 3515.00 was staged as version 3 and discarded; version 2 stayed in force at 3505.00 and the statement went to revision 5.
- Old unset: `unset_settlement` was accepted; the purchase counted at 21.50 by the served rate, the link stayed and version 2 stayed in force.
- Reopened: this branch shows `set_settlement(printed)` again on all three copies; the bill discarded by the old build, staged again, is `automatic.allowed: true` (no `stale_replay`); after the old unset the comparison says `settlement_reversed`.

That matches design § Migration Plan.
