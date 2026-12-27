## Design Summary

A saved, open statement can be replaced by a corrected or reissued one, at the owner's word, without counting a purchase twice or losing one. `reconcile_transactions` gets four actions and no tool is new.

1. **Stage.** `stage` stores the changed bill as a staged version. The version in force stays in force: comparisons, links and additions go on with it.
2. **Review and switch.** The first call of `activate` changes nothing and shows what the switch would do: which links stay because their entry did not change, which links need the owner because their entry changed, disappeared or cannot be told apart, and which other statements overlap. The confirming call carries the owner's decision for each such link and switches the version and all links in one database transaction. `discard` drops a staged version.
3. **Overlap.** `confirm_overlap` records that the owner looked at two overlapping statements and they are two bills. The overlap then blocks nothing, until the coverage of one of them changes. `activate` takes the same confirmation for the new version.
4. **One posting across cycles.** An entry can be `informational`: printed on the bill, not posted by it. It counts in no sum, is never added and never takes a purchase; a `link` of it only refers to the purchase. An adjustment that a later bill posts by itself is an entry of its own, also when it names the merchant and day of a purchase that an earlier bill has.

Two capabilities change: `expense-ledger` and `agent-skills` (`save-statement`).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/7 in https://github.com/raidenyn/line-mcp/issues/260, from the RFC accepted by the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Statement identity, Comparison and writes, Decisions to approve). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at c190a9a: #259 merged as #276 and is the only dependency. There is no other start condition and no assumption in force. Nothing found asks for a change of the scope, a criterion or a contract.

Assumptions, read in the code at c190a9a (paths under `packages/bank-mcp/src`):
- Every reader takes the version in force from `ledger_statements.current_version`, so a further row in `ledger_statement_versions` changes nothing for them — `ledger/statement-store.ts` `STATEMENT_ROWS`; drafts number their next version from the current one, which is also the highest.
- A match belongs to one entry of one version and its `state` has no CHECK; one active match per entry and per transaction is kept by two partial unique indexes — `ledger/schema.ts` steps 16 and 17.
- A match keeps in `replaced` what the transaction had before the link; `writeOverride` puts it back — `ledger/statement-links.ts`, `ledger/overrides.ts`.
- `write()` undoes everything when its work throws, also nested calls — `ledger/ledger-store.ts`.
- A transaction linked to another statement is a candidate of an entry by its merchant alone, so an adjustment of 10.00 beside a purchase of 3,485.00 is `prior_decision` and can never be added — `ledger/statement-match.ts` `isCandidate`, `decisions`.
- An overlap blocks links and additions for good, also with the owner's yes — spec Statements that cannot be linked.
- The hint of a late alert reads the operations `link`, `unlink` and `statement_deleted` of the history and ignores others — `ledger/filter-sql.ts` `provenTwo`.
- `better-sqlite3` turns foreign keys on; `ON DELETE CASCADE` removes the rows of a deleted statement also for an older release that does not know the table; superseding a match and inserting its successor in one transaction keeps both unique indexes — tried on 2026-12-27 in memory, SQLite 3.53.2.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; comments and user choices are kept — the task, Conditions.
- Keep the prior version active until changed or dropped links are resolved; switch atomically without deleting purchases — the RFC, Statement identity.
- Page position is not identity; identical entries stay separate; pairs are never made by order — the RFC, Statement identity, Comparison and writes.
- Every replacement needs the owner; accepting one automatically is M2 — the RFC, Statement identity.
- A difference in the original amount is never settled by a link — the RFC, investigate original amounts.
- Writes need a retry key, the current token and the revision; a stale call changes nothing; new LINE messages are read first — the task, contract saved version; the RFC, Comparison and writes.
- `BANK_RECONCILIATION_WRITES=off` refuses every new write while reads go on; a copy is made before the additive migration — the task, Guard.
- Only completed operations are offered: no settlement, investigation or closure — the task, Out of scope. The guided review conversation is m1/8.
- Cognitive complexity of a function at most 15; no new dependency; no change to messenger-only tools — `AGENTS.md`, the task.
- Existing tests are not changed to make them pass — the task. Assertions that state exactly what this change redefines (the list of actions, the number of the last schema step) follow the changed requirement.

## Approach and alternatives

**Chosen: actions of their own beside `save`.** `save` goes on refusing an open statement, so no client that repeats a save can start a replacement by accident.
- `save` that stages by itself: one action less, but "saved" would then sometimes mean "not in force", and a promise of the present contract would turn round.

**Chosen: `activate` in two calls, like `delete`.** The first call is the review and gives the token of the second. Agents know the pattern from the same tool.

**Chosen: a link of the old version is superseded and the new version gets its own.** The old version keeps its record, and a late `unlink` with the old id is `stale_link`, as the RFC asks. Moving the row to the new entry would rewrite what the old version said.

**Chosen: an entry is unchanged only when card, dates, time, description, direction, amounts and kind are all equal, and the number of such entries is the same on both versions.** Equal entries cannot be told apart, so with the same number any assignment says the same, and with another number the owner decides. Page and order never count.
- Matching by similarity and moving links by itself: that is the guess that the RFC forbids.

**Chosen: `informational` as a field of an entry.** Leaving such lines out, as today, loses the reference that the RFC describes; keeping them as normal entries breaks the arithmetic or claims the purchase.

## Key Decisions

Settled by the task or the RFC: the previous version stays active until the switch; the owner approves; no purchase is deleted or hidden; one active posting for a purchase across statements.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

**Staging**
- A staged bill may have problems and is kept, but only one without problems can be activated.
- One staged version at a time. Staging another one takes its place; earlier ones stay readable like every old version, and `discard` only takes the mark away.
- A staged version may correct the statement date, the reference or the cards, but not the account, as for a draft. The identity of another statement is refused at `stage` and again at `activate`.

**Review**
- A link stays by itself only when its entry is unchanged and the message of its payment still says what it said (`evidence_changed: false`). Every other link is in the review.
- For each link in the review the owner names the entry of the new version it moves to, or drops it. A call that leaves one out is refused.
- A move is judged and written as if the old link were not there: the payment first gets back what the old link had replaced, then the new entry is laid over it. The new match, moved or kept, inherits what the old one had replaced, so an unlink still gives back what was there before the first link.
- A move obeys the refusals of `link`: another account, direction or original amount cannot be confirmed away. A changed billed amount alone can: the difference shows as a settlement, which M2 updates.
- A dropped link acts as an unlink: the payment gets back its own day and account and stays in lists and totals.
- A payment that was added from the bill also stays when its link is dropped. When it was wrong, the owner hides it, and the corrected entry can then be added: a hidden payment that was added from a statement is a candidate only of an entry of its own card with exactly its amount and currency.
- An overlap of the new version that is not confirmed stops the switch. The confirming call can carry the confirmation.
- Rejected pairings stay for unchanged entries. A dropped link, and a rejected pairing whose entry changed or cannot be told apart, become a rejected pairing with each new or changed entry that the comparison could pair with the payment by itself, now or once its card is known: a card that is the same or could be, the same direction, original amount and currency, within the days of a pair. Other links of the payment do not matter for this, and the entry it was moved to is left out. Nothing is rejected with any other entry. So nothing the owner undid is linked again without them, and a payment added under a misread card, direction or amount does not stand in the way of the corrected entry.
- The review and the answer of the switch name each dropped payment that was added from the bill as still counted, and the guide has the owner decide about hiding it before the corrected entry is added.

**Overlap**
- A review is bound to what both statements cover: account, cards, statement date and period. Links or corrected entries do not end it; a changed coverage does. The stored coverage is compared at each read, so a confirmation holds again when exactly the coverage it was given for comes back.
- It needs the owner's reason and cannot be taken back: a wrong confirmation is settled by deleting or replacing one of the two.
- Tokens: `stage` takes the one that `preview` gives for a changed open statement in a new field `replacement`; `activate` takes the one of its own first call; `confirm_overlap` takes the one of `compare`, which already covers the revisions of both statements. `discard` names the version and the revision, which say all of it.
- `confirm_overlap` fetches nothing, since it decides about two saved statements.

**One posting**
- A purchase linked to another statement is a candidate of an entry only when their amounts are equal, within a tenth, or cannot be compared. Its merchant alone does not make it one. For a purchase in another currency its base amount is compared with the billed amount, so a THB 10.00 adjustment of a USD purchase of THB 3,485.00 is a posting of its own; only a purchase without a base amount cannot be compared.
- An informational entry is `prior_decision` with the reason `informational` and names the purchases with its amount. Only the owner can refer it to one.
- A reference changes nothing of the payment, not even its revision. It is a match with a state of its own, `reference`, so the one active match of the purchase stays. `unlink` takes it back. At a switch it is kept or reviewed like a link. A link cannot move to an informational entry, nor a reference to a posted one: the owner drops it.
- The field is stored only when it is true, so the content hash of every other bill stays as it is.

## Work decisions

Design: detailed — the correspondence of entries, the order of the switch and the refusals are contracts that M2 (automatic settlement versions) and M3 (closure) build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — schema, store, matcher and tool build on each other and share `statement-store.ts` and `reconcile-transactions.ts`, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Replacing is `stage` and `activate`; `save` still refuses to change an open statement.
- Every replacement needs your yes with a reason, also one that changes no link.
- A dropped link leaves the payment visible and counted, also one that was added from the bill; you hide it when it was wrong.
- A `version_id` that is not the staged one answers `nothing_staged` also when it is another owner's, as for an id that nobody has; the scenario Records of another owner says so.
- Proposal review: round 3 of 5 ended clean; its two low findings (a rejected pairing for a payment without a card yet, a hidden payment on the account instead of a card) are fixed.
- Design review: round 2 of 5 ended clean; its two low findings (a marked double of a purchase on another bill, a rejected reference that would have become a rejected posting) are fixed.
- Specs review: round 1 of 5 ended clean; its five low findings (wording, exceptions between requirements) are fixed.
- Tasks review: round 1 of 5 ended clean; its four low findings (Verify patterns, one refusal text, two scenarios without a task) are fixed.
- Plan review: round 1 of 5 ended clean; its six low findings (interfaces, impossible test cases, one order of rules) are fixed.
- Two overlapping statements can be linked and added from once you confirm that they are two bills. The confirmation ends when the card, date or period of one changes, and cannot be taken back otherwise.
- New optional entry field `informational` for lines that a bill prints but does not post.
- An entry of a later bill near the merchant and day of a purchase that another bill has, with an amount more than a tenth apart, counts as a posting of its own and can be added.
- When a purchase added from a bill was misread (amount, card or direction), you hide it after the switch and add the corrected entry. Until you hide it, both would count if the corrected entry were added first; the answers and the skill say so.
- Apply review: round 2 of 5 ended clean. Round 1 found three low problems (a duplicate mark not in the confirm token, a reference answered before its link, one read per pair when links are dropped); all are fixed.
- Verify gate: it counted no pass after two tests were added later than a failed run; the round 2 reviewer accepted them (`statement-replacement.test.ts` and `statement-review.test.ts` only gain lines). The failed runs were time limits under load.

## Open Questions

None.
