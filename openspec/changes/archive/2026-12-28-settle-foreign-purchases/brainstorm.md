## Design Summary

After an entry of a bill is linked to a purchase, `adjust_transactions` can settle that purchase at the amount the bank billed. A settlement lies over the transaction, as a purchase date does: the value that the message, the bank or a rate gives stays stored under it, goes on being kept up to date, and comes back when the settlement is taken away. The server takes the amount from the linked entry; a caller never sends one.

Two operations are added. `set_settlement` settles by itself (actor `agent`) when the entry prints the same foreign amount as the purchase and nothing stands in the way, and with the owner's yes (`owner_confirmed: true`, actor `owner`) in the cases that need judgement. `unset_settlement` takes only the settlement away and is remembered for that pairing. A comparison offers the action `settle` for each linked entry whose purchase does not show the billed amount, with the reasons that block it.

Every reader of a base amount or a rate goes over to the shown value: rows, figures, the unvalued remainder, comparisons, late alerts and page tokens. Everything that works on what a message says (corrections, late rates, the change log, the cross-check of balances) stays with the stored one.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m2/5` (issue #281) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- M1 is merged and closed, and the last schema step is 19 — `packages/bank-mcp/src/ledger/schema.ts`; commits #276 to #280 on `main`; milestone 5 closed.
- Only `ledger/overrides.ts` writes what lies over a transaction, and every link stores all of it as JSON in `ledger_statement_matches.replaced` — read in `overrides.ts`, `statement-links.ts`, `statement-replacement.ts`, `statement-additions.ts`.
- `base_amount` and `fx_rate` of a transaction are read for showing in one place each for lists, the unvalued remainder, figures, comparisons, late alerts and page tokens — search over `packages/bank-mcp/src`; the list of readers is in `design.md`.
- A correction works out the stated base amount from the stored column, so the settlement may not be written there — `ledger/corrections.ts`, `ledger-store.ts` (`pendingCorrections`, `valuedFacts`).
- better-sqlite3 12.11.1 ignores a key of a parameter object that the statement does not name, so an older build that reads `replaced` with a `settlement` in it goes on working — tried in a scratch script; the run of a real older build is a rehearsal of the apply phase.
- An older build ignores schema steps it does not know, and additive columns — `applySchemaSteps` and the round trip in `packages/server/src/ledger-rollback.test.ts`.
Constraints: `AGENTS.md` (Hard rules, Code style, Workflow), `.agents/hooked-rules/`, and the task's Design constraints: isolate owners; no PDF, full card number, credential or merchant text in logs; a copy before a migration; `BANK_RECONCILIATION_WRITES=off` refuses new writes while reads go on; no new dependency; synthetic data in tests; existing tests are not changed to pass, but for those the task names and the lists that a new step, field or operation extends.

## Approach and alternatives

**Chosen: two columns on `ledger_transactions` and one more part of the override.** The amount and the entry of a settlement are nullable columns beside `purchase_date`, written by `overrides.ts` alone. The shown value is `COALESCE(settled_amount, base_amount)`, one SQL helper beside `shownDate`. Link, unlink, move, revert and deletion get it through the override they already carry; a deletion also has to keep the evidence of a link that set neither day nor account, which it takes back today.

**A table of its own.** It would need a join in each hot query and a second thing for each path that carries the override. It gains nothing: a transaction has at most one settlement.

**Writing the billed amount into `base_amount`.** Rejected: the next read of the message would propose a correction, an older build would show the settled value as the bank's own, and the value under it would be lost.

**The rule for what may be settled lives once**, as the action `settle` of a comparison. The write makes that comparison inside its own database transaction and uses its answer, so what is offered and what is accepted cannot drift apart.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**Storage**
- Step 20: `settled_amount` and `settled_entry` on `ledger_transactions`, `settlement_reversed` on `ledger_statement_matches`.
- `settled_entry` has no foreign key: the entry goes with a deleted statement, the settlement stays.
- JSON in `replaced` without a settlement, from before the upgrade or by an older build, reads as none.

**When a settlement fits**
- The four never-cases: another direction, another foreign currency, other original amounts of one currency, and a purchase in the base currency whose own amount differs from what the bill prints. The first can only arise when a correction after the link turned the purchase round; the contract does not name it, and settling it would make a refund of a purchase.
- `original_in_base` stands for an original printed in the base currency; `original_missing` for none printed.
- The codes of a gap in the evidence are worked out for the linked transaction with the rules of `link`; `near_cutoff` by the day of its message, since a link lays the printed day over it. They count as gaps of the comparison like any other.
- The four new codes are about one pair, so they are not listed in `gaps`.

**Writing**
- Refusal lists, first that holds: `stale`, `not_linked`, `hidden`, `marked_duplicate`, `no_change`, `not_settleable`, `blocked`, `needs_owner`. `not_linked` is the same for an ended link, a reference, a link of another transaction, statement or owner, and an unknown id.
- An unknown transaction is `not_found` before anything is fetched.
- An owner's yes also accepts the present message as the evidence, as a confirmed link does; otherwise the same amount or day would be reported for ever. A message that names another card stays reported, as after a confirmed link: a settlement does not change the account.
- A settlement changes the evidence in no other case.
- An owner's yes that was not needed is stored as the owner's: the call says that they said so.

**Taking back**
- `unset_settlement` on a linked transaction keeps the evidence of the link. On one that is not linked it clears the evidence too when nothing else lies over the transaction, so that an untouched transaction is not reported as changed.
- Deleting the statement ends the pairing, and with it a remembered reversal, as it ends a rejected pairing today.

**Moves**
- A settled link that the owner moves to an entry whose printed original has the amount and currency of the purchase takes its billed amount, also when that is in the base currency. In every other case the settlement goes and the comparison shows the link as any other.
- What an unlink puts back stays that of the first link.
- A remembered reversal goes with every kept and every moved link. Only the owner's yes to a settlement, an unlink, a dropped link or the deletion ends it.

**History and answers**
- Links, unlinks, moves, deletions and reverts name base amount, rate and settlement in their old and new values only when a settlement lies on one side. The history from before the upgrade and of links without a settlement stays as it is.
- `overrides` of a row does not name the settlement: the row has `settlement`. The filter `has_override` and the check of `revert` count it all the same, for added rows too.
- A page token covers the value under a settlement too, since the row shows it.

## Work decisions

Design: detailed — where the value lies, which readers use which value and the order of refusals are contracts that `m2/6`, `m2/7` and M3 build on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — schema, override, comparison and tool build on each other and share `ledger-store.ts` and `statement-comparison.ts`, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (conductor instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for the planning reviews (the conductor's instruction names 5, which is also the default).
- Proposal review: round 2 of 5 ended clean; its three low findings (gaps of the evidence, evidence after a deletion, the filter `has_override`) are fixed.
- Design review: round 2 of 5 ended clean; its two low findings (money fields in the answer of a move, where the comparison keeps the flag) are fixed.
- Specs review: round 3 of 5 ended clean; its two low findings (gaps of a linked transaction, what changed evidence is measured against) are fixed.
- Tasks review: round 2 of 5 ended clean; its two low findings (separate copies for the older build, the file of the money values) are fixed.
- Plan review: round 1 of 5 ended clean; its five low findings (a move that is refused, the named ids, the ledger at step 19, two tests that were not named) are fixed.
- A pair near the end of the period that needed your yes for its link needs it for its settlement too.
- A purchase whose direction no longer agrees with the entry is never settled, also with your yes. The task does not name this case.
- Your yes to a settlement also accepts the amount and day that the bank message says now, so that the same change is not reported again. A message that names another card stays reported.
- An older server version that takes a link back leaves the settlement on the payment. `unset_settlement` or `revert` takes it away after the next upgrade. Keep `BANK_RECONCILIATION_WRITES=off` while an older version runs.
- Deleting a statement also forgets that you took a settlement of it back. After importing the same bill again, the settlement is offered as a new one.
- Apply whole-branch review: round 2 of 5 ended clean. Round 1 found one high finding, texts of `revert` and `has_override` that left out
  settlements; it is fixed. Its three low findings are deferred, and one of round 2 (the guide of `adjust_transactions` and the money fields
  of a `revert`).
- An override without a settlement is stored without the key, so that the stored form of before does not change.
- The test of the shown value lives in `bank-mcp/src/tools`, since a test of `ledger/` may not import the tools.
- An unlink after a re-import can bring back a settlement that you took back, as "before the link" then had it. `unset_settlement` removes it.
- Head review: round 1 of 5 ended clean with four low findings, all fixed: evidence left on a row after a second deletion, a fetch
  before the `not_found` of a mixed call, the missing tests of a draft and an overlap, and two texts.
- The verify gate asked for a second opinion on the new tests, corrected after a failed run. A reviewer that edited nothing accepted them.

## Open Questions

None.

## Questions to the owner

### 2026-12-28: the secret scan flags an example value of a guide

PR #284: the required check `check` failed because gitleaks (`generic-api-key`) flags the made-up idempotency key of the second
example in `packages/bank-mcp/docs/guide/tools/adjust_transactions.md`, line 112 of commit 2030de1. It is not a secret. The scan
reads every commit of the pull request and history is not rewritten, so may an entry for it go into `.gitleaksignore`, as for the
similar example of PR #276?

Answer: "Ignore it": add one fingerprint line for that commit, and shorten the example value so that the squash commit on `main`
is not flagged again.
