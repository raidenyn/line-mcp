## Design Summary

A bank message can say only the baht that a card terminal charged, while the bill prints the foreign amount of the same purchase. After the owner linked the two, `set_settlement` with `adopt_original: true` and `owner_confirmed: true` lays the printed original amount, its currency and the billed amount over the transaction in one write. The row then is a purchase of USD 100 with the billed baht as its value, and `settlement.original` holds the baht of its message.

An adoption is a part of the settlement, not a decision beside it: it is stored, kept, moved, given back and logged with the settlement, so no path can take one without the other. What the message says stays in the columns it is in today.

Everything that shows or compares a payment (rows, filters by currency and amount, the breakdown by currency, the unvalued figures, comparisons, refund pairs) reads the shown amount and currency. Everything that works on what a message says (rereads, corrections, rates, the cross-check of balances, changed evidence, the change log) reads the own ones.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m2/6` (issue #282) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- `statement-reconciliation/m2/5` is merged and the last schema step is 20 — PR #284, commit aa07768, `packages/bank-mcp/src/ledger/schema.ts`; issue #281 is closed.
- Every path that gives or takes back a settlement carries the whole value `Settlement` of `overrides.ts` (`writeOverride`, `parseOverride`, `replaced` of a link), so a nested part goes with it — read in `overrides.ts`, `statement-links.ts`, `statement-replacement.ts`, `statement-settlements.ts`, `adjustments.ts`, `statement-additions.ts`.
- The amount and currency of a transaction are read for showing or matching in the list, the filters, the breakdown by currency, the unvalued remainder, the late alert, the rows of a comparison (also a marked duplicate against the row it repeats), the fit of a refund pair and the checks of a link, and nowhere else — search over `packages/bank-mcp/src` for reads of `ledger_transactions`; the list is in `design.md`.
- SQLite can tie the adoption to the settlement by a `CHECK` on an added column, and existing rows survive the `ALTER TABLE` — tried in a scratch script with better-sqlite3 of this repository. `CHECK (adopted_amount > 0 AND settled_amount IS NOT NULL)` fails on existing rows; `CHECK (adopted_amount IS NULL OR (adopted_amount > 0 AND settled_amount IS NOT NULL))` lets them pass, refuses an adoption without a settlement and refuses to clear the settlement alone.
- An older build ignores a schema step it does not know and additive columns — `applySchemaSteps` and the round trip in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints: `AGENTS.md` (Hard rules, Code style, Workflow), `.agents/hooked-rules/`, and the task's Design constraints: isolate owners; no PDF, full card number, credential or merchant text in logs; a copy before a migration; `BANK_RECONCILIATION_WRITES=off` refuses new writes while reads go on; no new dependency; synthetic data in tests; existing tests are not changed to pass, but for the lists that a new step or argument extends.

## Approach and alternatives

**Chosen: two columns beside the settlement, nested in it in the code.** `adopted_amount` and `adopted_currency` on `ledger_transactions`, null without an adoption and tied to `settled_amount` by a check. The shown amount is `COALESCE(adopted_amount, amount)`, one helper beside `shownDate` and `shownBase`. `Settlement` gets a part `adopted`.

**Reading the original from the linked entry.** No columns, but the entry goes when the statement is deleted, and the adoption must stay then. Rejected.

**Writing USD 100 into `amount` and `currency`, and keeping the baht aside.** Every reader would follow by itself, but the next read of the message would propose a correction, late rates would value dollars, and an older build would take the bill's amount for the bank's. Rejected.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**Storage**
- Step 21 adds both columns. No stored value changes.
- `replaced` of a link names `adopted` only when there is one, so the stored form of a plain settlement stays.

**When an adoption fits**
- A row that was not added from a statement, whose own currency is the base currency, linked to an entry with the same direction and an original in another currency. The billed amount may equal the baht of the message: there is still an original to adopt.
- A row that is settled already can adopt too: the settlement is laid again with the original. This cannot arise by `set_settlement` alone, but costs nothing to allow.
- What does not fit is refused under `not_adoptable`, with `because`; a row in a refund pair under `paired`, only when it would fit otherwise.
- `set_settlement` without `adopt_original` on such a pair is refused as before (`not_settleable`).

**Arguments**
- `adopt_original: true` without `owner_confirmed: true` is `invalid_argument`, before any fetch: an agent cannot reach a state where it asks the ledger to adopt by itself.
- `adopt_original` belongs to `set_settlement` alone, where `false` is as absent; another operation refuses it, as it refuses `owner_confirmed`.

**Shown and own**
- An adopted row is an ordinary foreign purchase afterwards: linked again to an entry of the same original, it is settled by the ordinary rule, and keeps the adoption.
- A late alert is compared with an added row by its shown values or by its own, so the adoption of one hides no double count.
- A marked copy of an alert repeats the row it is a copy of by the shown or by the own amounts, so an adoption makes no old copy a candidate of another entry.
- What a pending correction proposes is compared under the adoption, as it is under a printed day.

**Moves**
- A link of an adopted row moves only to an entry that prints the same original amount and currency, as shown before the switch; else `amount_differs`.

**Rows, answers, history**
- `settlement.original` is `{ amount, currency }` of the own facts, or `null` without an adoption.
- Old and new values name `amount` and `currency` only when an adoption lies on one side, so the history and answers of before stay as they are.
- A page token covers the own amount and currency too, since the row shows them.

## Work decisions

Design: detailed — which reader uses which amount, the order of refusals and the rule for moves are contracts that `m2/7` and M3 build on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks share `overrides.ts`, `ledger-store.ts` and `statement-comparison.ts` and build on each other's interfaces, so no split has write scopes of its own.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for the planning reviews (the conductor's instruction names 5, which is also the default).
- Proposal review: round 1 of 5 ended clean; its two low findings (rules that carry over, a payment at the billed amount already) are fixed.
- Design review: round 2 of 5 ended clean. Round 1 found that a marked copy of an adopted alert would have taken the addition of another entry away; it is fixed, with one low finding.
- Specs review: round 1 of 5 ended clean; its three low findings (two scenarios that disagreed, the text on late alerts, a pending correction under an adoption) are fixed.
- Tasks review: round 1 of 5 ended clean; its six low findings (files and checks that the tasks did not name, the own value of a late alert) are fixed.
- Plan review: round 2 of 5 ended clean. Round 1 found two spec scenarios that the matching rules cannot give and a test placed before the code it needs; these and the low findings of both rounds are fixed.
- A payment whose bank message says exactly the billed baht can still take the original of the bill. Its value does not change then.
- `adopt_original` without your yes is refused as a wrong argument, before LINE is asked for anything.
- An older server version cannot take the settlement of an adopted payment back: the database refuses it and nothing changes. Keep `BANK_RECONCILIATION_WRITES=off` while an older version runs.
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (the conductor's instruction names 5, which is also the default).
- Apply review: round 1 of 5 at `b0ea441` had no critical or high finding and two low ones; both are fixed, and round 2 at `83fbc6a` found them addressed.
- Two edits of test files were accepted for the verify gate by a reviewer that edited nothing: a lint-only edit of `adopted-purchases.test.ts`, and three corrected assertions of new tests in `contracts.test.ts` and `adopted-value.test.ts` (the shape of a correction, the revision argument, a ledger for the second owner).
- Head review: round 1 of 5 at `3d8d764` had no critical or high finding and two low ones, both wording in the `adjust_transactions` guide (`currency_differs` without `adopt_original`, and the undo text standing under the adoption heading); both are fixed.

## Open Questions

None.
