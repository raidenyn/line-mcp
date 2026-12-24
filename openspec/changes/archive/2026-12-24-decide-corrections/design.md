## Context

`ledger_corrections` holds the proposals, and nothing decides them. `LedgerStore.classify` already stores answers, tags
and tokens in one database transaction, each planned on the state before the call. The decisions, constraints and rejected
alternatives are in `brainstorm.md` (Key Decisions, Outcome). Paths are under `packages/bank-mcp/src`.

## Goals / Non-Goals

**Goals:** decide any number of proposals in one call, whole or not at all; store exactly the values the row shows by the
same calculation; leave no way for an accepted correction to be proposed again.

**Non-Goals:** other ways to accept; a change of classification; undo; a fetch or a rate lookup in the call.

## Decisions

- **Order in `classify`:** revision check, plan answers, tags, tokens and decisions, then write answers, tokens, tags and decisions, then the revision and the counts. A tag filter `needs_review: true` or a token in the same call therefore still sees the transaction as waiting.
- **Values:** `before` is what the log holds of the transaction now (`loggedValues`, extracted from `applyReread`); `proposed` is `{ ...before, ...valuedFacts(facts) }`, so state and reversal mark are the stored ones on both sides.
- **Accept** writes through `replaceFacts`, the update extracted from `applyReread`: seven facts, `base_amount`, `fx_rate`. A stated amount is stored without a rate, which is how `storedFacts` recognises it at the next read. No other column is written: the stored balance and `balance_mismatch` stay.
- **Late rate:** an accepted transaction without a base amount is found by `ratesToAsk` and `valueLate` like any other unvalued one. Neither changes.
- **Rejections:** nothing to do; `IN_FORCE` reads the decisions by `seq`.
- **Two calls at once:** the check for `pending` and the write are in one database transaction, so one of two deciding calls, or a refresh that replaced the proposal, wins, and the other call is `conflict`.
- **Shapes:** argument, result and `details` are in Key Decisions of `brainstorm.md` and in the specs. All fields are additive.

## Risks / Trade-offs

- [The owner decides on a proposal that a refresh has just replaced] → the id is of the old one, so the call is `conflict` and names it.
- [Accepting many proposals makes one long write] → a few indexed statements per decision; the request limit of 100 kB allows about 1,000.
- [An accepted merchant code does not fit the category] → the guide says that category and merchant stay and how to answer again.
- [The balance stored with the transaction is that of the first read] → it only serves the informative cross-check of later transactions, as today for every checked transaction.

## Migration Plan

None: no schema step. An older server ignores the decisions `accepted` and `rejected`. No release is dispatched before the end of M4.

## Open Questions

None.
