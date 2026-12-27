## Context

A saved statement keeps versions, and `ledger_statements.current_version` names the one in force. Only a draft gets a new version today; `save` refuses to change an open statement. A match ties an entry of one version to a transaction. An overlap blocks links and additions of both statements for good.
The decisions and constraints are in `brainstorm.md`; this file adds the contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

What is there and is used as it is:

- `LedgerStore.write(owner, keys, work)` returns the stored answer of a repeated key, else runs `work` and stores its answer, in one database transaction. What `work` throws undoes all of it.
- `StatementStore.current()` gives the version in force; `plan()` checks a submission; `writeVersion()` stores one.
- `writeOverride` sets all of what lies over a transaction; `Override` is what a match keeps in `replaced`. `laidOver` works out what a link lays over it. `adjusted` raises a revision and writes the history.
- `StatementComparison.requireCurrent(owner, statementId, token)` throws `conflict` with `details.reason: "stale_comparison"`.
- `EVIDENCE_CHANGED` in `ledger/filter-sql.ts` says whether the message of a linked transaction still fits its link.

## Goals / Non-Goals

**Goals:** a changed bill takes the place of the one in force only by the owner's decisions, all at once; a purchase has one active posting over all statements; every retry and interruption leaves either the old state or the new one.

**Non-Goals:** automatic acceptance of a version, settlement of a changed billed amount, investigation, closure, the guided review conversation, undo of a switch (the owner stages the earlier bill again).

## Decisions

### Schema step 19

```sql
ALTER TABLE ledger_statements ADD COLUMN staged_version INTEGER NULL;
ALTER TABLE ledger_statement_entries ADD COLUMN informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0, 1));
CREATE UNIQUE INDEX ledger_statement_matches_reference ON ledger_statement_matches (entry) WHERE state = 'reference';
CREATE TABLE ledger_statement_overlap_reviews (
  one            TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
  other          TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
  owner          TEXT NOT NULL,
  one_coverage   TEXT NOT NULL,   -- canonical JSON of what the statement covered
  other_coverage TEXT NOT NULL,
  reason         TEXT NOT NULL,
  reviewed_at    INTEGER NOT NULL,
  PRIMARY KEY (one, other),
  CHECK (one < other)
);
```

`staged_version` is a version number, as `current_version`. `state` of a match has four values now:

| `state` | Meaning | `replaced` |
|---|---|---|
| `active` | a link; at most one for an entry and one for a transaction | what the transaction had before its first link |
| `rejected` | the owner undid the pair, or a switch dropped it | `NULL` |
| `reference` | an informational entry that refers to the transaction; at most one for an entry | `NULL` |
| `superseded` | a link or a reference of a version that is no longer in force | `NULL` |

Every reader that asks for `active` stays right. Versions, sections and entries are still only inserted and deleted.

### Staging

**`preview`** of an open statement that says something else keeps `save_as: null` and `validation_token: null` and gets `replacement`; in every other case `replacement` is `null`:

```ts
replacement: { save_as: 'staged' | 'unchanged'; validation_token: string } | null
```

`unchanged` means that this content is staged already. The token is that of `tokenOf` with the first element `'replacement'` in place of `'statement'`: owner, content hash, statement with its revision, overlaps with theirs. `save` still answers `conflict` `statement_open`; its `action` names both ways: stage it, or delete the statement and save this one.

**`stage`** takes `statement`, `statement_id`, `expected_revision`, `validation_token` and `idempotency_key`, all required. Inside `write()` after `requireWrites('Replacing statements')`, the first that fails ends the call:

1. the checks of `plan()`, as for a save: account, cards, days, `billing_currency`, unknown statement (`not_found`), another account (`invalid_argument`), the identity of another statement (`statement_exists`);
2. the statement in force is a draft: `conflict` `statement_draft`, corrected with `save`;
3. the content is that of the staged version: success with `reused: true`, nothing written;
4. the content is that of the version in force: `conflict` `statement_unchanged`;
5. another revision: `conflict` with `details.current_revision`;
6. another token: `conflict` `stale_token`.

Then the version `MAX(version) + 1` is written with its own state and problems, `staged_version` points to it and the revision of the statement rises. Date, cards, reference, state and `current_version` of the statement stay. An earlier staged version stays readable with `get`.

Answer: `{ statement_id, revision, reused, staged, overlaps }`, with `staged` as in the record below and `overlaps` the ids that the staged version overlaps.

**The record** of a statement (`list`, `get`) has `staged: { version_id, version, state, problems, created_at }` only while one is staged. An element of `overlaps` has `reviewed: true` only when a confirmation holds. Records without either stay as they are.

**`discard`** takes `statement_id`, `version_id`, `expected_revision` and `idempotency_key`. Order: unknown statement, revision, then `conflict` `nothing_staged` when nothing or another version is staged. It sets `staged_version` to `NULL` and raises the revision. Answer: `{ statement_id, discarded, revision }`.

A draft in force never has a staged version, so the numbering of `save` (the version in force plus one) stays right. A deletion removes staged versions with the rest and its first call counts them.

### Which entries are the same (`ledger/statement-versions.ts`, pure)

The key of an entry is the canonical JSON of card, `transaction_date`, `transaction_time`, `posting_date`, description, direction, billed amount, original amount, original currency and `informational`. Page and order are not in it. Entries of one key are a group.

- The group has the same number of entries in both versions: the entries are partners, in the order of saving. Inside a group any assignment says the same.
- The number differs, and both have some: no entry of it has a partner; its old entries are `alike`.
- Only the old version has it: no partner; the entry changed or is gone.

```ts
export interface VersionEntry { entry_id: string; key: string }
export interface Correspondence { partner: Map<string, string>; alike: Set<string>; removed: string[]; added: string[] }
export function correspond(old: readonly VersionEntry[], next: readonly VersionEntry[]): Correspondence;
```

`removed` and `added` are the entries without a partner, in the order of saving.

### The review (`ledger/statement-replacement.ts`)

`StatementReplacement.review(owner, statementId)` reads only. It takes every `active` and `reference` match of the version in force:

- **Kept:** the entry has a partner, and for a link `evidence_changed` is false. No decision is needed or taken for it.
- **To review**, with every reason that holds: `entry_changed` (no partner), `entries_alike` (`alike`, in place of `entry_changed`), `evidence_changed` (links only).

A **free** entry of the staged version is one that no kept match takes. The candidates of a match to review are the free entries of the same card, direction and kind (posted for a link, informational for a reference) with the same original amount and currency or the same description, in the order of saving. They help the owner; a decision may name any free entry.

**First call of `activate`:** `statement_id`, optional `limit` and `cursor`. Order: arguments, `requireReconciliationWrites`, a refresh of the source of the statement (as `compare` does), `not_found`, `conflict` `nothing_staged`. It writes nothing in the statement. Answer:

```ts
{
  statement_id, current_revision,
  active: VersionSummary, staged: VersionSummary,       // version_id, version, state, problems, statement_date, bank_reference, period_from, period_to, cards, entries
  changes: { unchanged: number, removed: number, added: number },
  links: { kept: number, to_review: number },           // references included
  items: Item[],                                        // a page of all
  overlaps: Overlap[],                                  // of the staged version; reviewed: true when a confirmation holds for its coverage
  blocked_by: ['draft'] | [],
  confirm_token: string | null,                         // null while blocked_by is not empty
  next_cursor, refreshed, last_refresh_at …             // the fetch fields of compare
}
type Item =
  | { kind: 'link' | 'reference', link_id, reasons, entry, transaction, added_from_statement: boolean, candidates: Entry[] /* at most 10 */, candidates_total }
  | { kind: 'entry_removed' | 'entry_added', entry }
```

`items` has the matches to review first, by their old entry, then the entries of `removed` that no such match names, then those of `added`. So the owner sees every line that disappears, linked or not. `transaction` is the row as `list_transactions` answers it, from `host.answer`. `added_from_statement` says that the row stays counted when its link is dropped and that the owner should decide about hiding it.

Pages work as for `compare`: `limit` as there, the cursor holds the token and the position, a later page fetches nothing and, when the token is no longer that of the ledger, answers `conflict` `stale_token`. The cursor of another tool action or statement is refused like any other.

**`confirm_token`** is the SHA-256 of the canonical JSON of `'activation'`, the owner, the statement and its revision, the id of the staged version, every match with its state and revision, the revision, evidence state and pending correction of its transaction, every rejected pairing of the version in force, and the overlaps with their revisions and confirmations. For a later page it is worked out also while `blocked_by` is not empty and then kept in the cursor only.

### The switch

**Confirming call:** `confirm_token`, `expected_revision`, `reason` and `idempotency_key` come together; a part of them is `invalid_argument` with the missing one. With them, optional `decisions` and `overlap_ids`; without them, these two are refused, and with them `limit` and `cursor` are.

- `decisions`: 1 to 500 objects `{ link_id, entry_id }` or `{ link_id, drop: true }`, no `link_id` and no `entry_id` twice.
- `overlap_ids`: 1 to 100 statement ids, none twice.
- `reason`: `parseProof`, as for an unlink.

Order in the tool: arguments, `ledger.replayed`, `requireReconciliationWrites`, refresh, `write()`. In the write, the first that fails ends the call:

1. `requireWrites`; unknown statement `not_found`; `expected_revision` (`details.current_revision`); `nothing_staged`; a staged version with problems `blocked` with `blocked_by: ["draft"]`; the identity of another statement `statement_exists`;
2. the token of a new review: `conflict` `stale_token`;
3. a `link_id` that is no match of the version in force: `not_found` with `decisions[<i>].link_id`; one that is kept: `conflict` `not_in_review` with its `link_id`;
4. matches to review without a decision: `conflict` `undecided` with `link_ids`;
5. an `overlap_ids` element that is no overlap of the staged version: `not_found` with `overlap_ids[<i>]`; overlaps neither confirmed before nor named: `conflict` `overlap_unreviewed` with `statement_ids`;
6. an `entry_id` that is not of the staged version: `not_found` with `decisions[<i>].entry_id`;
7. moves that do not fit: `conflict` with `details.refused`, one `{ field, link_id, entry_id, transaction_id, reason, … }` for each, with the first reason that holds: `entry_linked` (a kept match takes it), `other_kind`, then for a link and a reference `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs`, `amount_differs`, as `link` judges them.

These last ones are judged on the transaction as it is without the old link (below). A changed billed amount alone is no refusal; the difference shows as a settlement in `compare`.

**What is written**, in this order. Before the first step the transaction of every rejected pairing of the version and of every dropped link is read once without its active link, of whatever statement: `withoutLink(owner, id)` in `statement-links.ts` writes the `replaced` of that link with `writeOverride`, reads with `readDecided`, and writes the override back; without a link it only reads. That is the *bare* reading of step 6.

1. Every `active` and `reference` match of the version in force becomes `superseded`, a dropped one `rejected`; its revision rises and `replaced` becomes `NULL`. This frees the unique indexes.
2. For each moved or dropped link, `writeOverride(replaced)`: the transaction is as before its first link. Then moves are judged with `readDecided`.
3. Kept: a new match of the partner with a new `link_id`, the same `state`, `replaced` and times. Nothing else of the transaction changes, neither revision nor history, since the partner says the same.
4. Moved link: `laidOver` of the new entry over the transaction as step 2 left it, a new `active` match whose `replaced` is the one of the old match, and `adjusted` with the operation `relink`: evidence `Statement entry <new id>`, the reason of the call, the shown values before the switch and after it, `linked: true` on both sides. Moved reference: a new `reference` match only.
5. Dropped link: `adjusted` with the operation `unlink`, as for an unlink. Dropped reference: nothing more.
6. Rejected pairings, `link_id` `NULL`, never over a match of steps 3 and 4 (`ON CONFLICT DO NOTHING`):
   - a rejected pairing of an entry with a partner goes to the partner;
   - one without a partner goes to each entry of `added` that could be paired;
   - one of an informational entry goes to its partner only, never to an entry of `added`: what a line did not refer to says nothing about a posting;
   - a dropped link goes to the partner of its entry, if there is one, and to each entry of `added`, each only if it could be paired.
   "Could be paired" is `couldPair` in `ledger/statement-match.ts`: posted, `relationOf` not `null`, equal direction, original amount and currency, and the shown day within `pairDays`. It is asked of the bare reading and of the transaction as it is after steps 2 to 5, and one of the two is enough: a link that stays, here or on another statement, lays its own day and card over the transaction, and once it is taken back the pair would fit again.
7. The statement takes date, cards, reference and number of the staged version, `state` `open`, `staged_version` `NULL`, a higher revision. The confirmed overlaps are stored with the new coverage.

A new entry has no other match before the switch, since nothing can act on a staged version. No transaction is added, hidden or removed. After it, an old `link_id` is `stale_link` for `unlink`, and an old entry id is `not_found` for `link` and `add_transactions`; a retry of an addition with its own key gets its stored answer.

`relink` is a name of its own because `provenTwo` (late alerts) reads `link`, `unlink` and `statement_deleted` to see how two postings were proven; a move proves nothing new.

Answer: `{ statement_id, version_id, version, previous_version_id, revision, kept: number, moved: [{ kind, old_link_id, entry_id, transaction_id, link_id, link_revision, revision, date, occurred_at, account_id, card_id }], dropped: [{ kind, link_id, transaction_id, revision, still_counted }], overlaps_confirmed: string[] }`. `still_counted` is true for a dropped link of a transaction of origin `statement` that is neither hidden nor marked as a duplicate.

### Overlaps (`ledger/statement-overlaps.ts`)

The coverage of a statement is the canonical JSON of account, sorted cards, statement date and period of the version in force. A confirmation holds while both stored coverages equal the present ones; it is compared at each read, so nothing has to clear it. Storing one again for the same two takes the place of the earlier row.

`blockers()` counts only overlaps without a holding confirmation, for `blocked_by` of the record, the comparison, `link` and additions, for both statements alike. `preview` counts a confirmation when the submitted statement has the coverage it was given for.

**`confirm_overlap`** takes `statement_id`, `comparison_token`, `overlap_ids`, `reason` and `idempotency_key`, all required. Inside `write()`: `requireWrites('Confirming overlaps')`, `requireCurrent`, then an id that is no overlap of the statement `not_found` with `overlap_ids[<i>]`. An id confirmed already is stored again with the new reason. No fetch, no revision rises: the token of either comparison changes since `automatic_actions` does, and the comparison token takes `reviewed` in beside the revision. Answer: `{ statement_id, confirmed, automatic_actions }`.

### Informational entries

The entry field `informational: true` (`false` is taken and left out). `StatementEntry.informational?: true` is set only when true, so `contentHash`, stored hashes and existing answers stay; an answered entry has the field only when true.

| Where | Rule for such an entry |
|---|---|
| `checkStatement` | in no debit or credit sum; no `incomplete_date`; no posting warning |
| `matchStatement` | not in its input; no pair, no group, no days of "Transactions without an entry" |
| Result | `prior_decision`, reasons `informational` and, with a reference, `referenced` |
| `transactions` | the referenced one; else those that would be candidates by their amounts, by the rule for a transaction linked to another statement (next section), not hidden; `[]` without a complete date |
| `settlement`, `messages`, `automatic_action` | `null`, `[]`, `{ action: null, allowed: false, blocked_by: [] }`; it is in no gap |
| `arithmetic` | in neither sum, and not in `entries` or `linked_entries` |
| `counts` | under `prior_decision` |

Its results are worked out by a function `referenceResults` beside `matchStatement`. The searched window still spans its days, so that the transaction is read.

**`link`** of one: `transaction_linked` does not apply, the other refusals do; it needs `owner_confirmed` with a reason, since the comparison never calls it certain. It writes a match `reference` and nothing over the transaction: no revision, no history. The answer has the same fields as for a link, with the unchanged revision. `requireUnblocked` holds as for a link. `writeMatch` gets the state as an argument.
**`unlink`** of its `link_id` makes the match `rejected`; the answer and the refusals (`stale_link`) are those of an unlink. `item.link` of `compare` names the active link or the reference. `statement_links` of a row, `has_statement_link` and the deletion count stay for links only.
**`add_transactions`** refuses it with `not_addable`, by the present check.

### Which transactions stand in the way of an entry (`isCandidate`)

The merchant of a transaction counts as evidence only while nothing else holds it:

- **Linked to an entry of another statement** (`candidateByAmount`): candidate when exact within `searchDays`; or on the days of a pair (`nearDays`, as now) with an amount within a tenth: in the same currency the original amounts, in another one the base amount against the billed one; or, in another currency, without a base amount. The same merchant alone no longer makes it one. The same rule holds for a transaction marked as a duplicate of such a one, so that a settled late alert does not stand in the way either.
- **Hidden, of origin `statement`**, also when it is linked elsewhere: candidate only when exact within `searchDays` and its relation to the card of the entry is `own`.
- Every other transaction: as now. A rejected pairing still makes a candidate whatever the amounts.

So an adjustment of THB 10.00 beside a purchase of THB 3,485.00, or of USD 100.00 valued at THB 3,485.00, is `statement_only`. A misread purchase that was added, dropped and hidden leaves the corrected entry `statement_only`; until it is hidden it shows as `amount_difference` when only the amount was misread, and is not named when card or direction was, which is why the answers above say `added_from_statement` and `still_counted`.

### Tool

`ACTIONS` gets `stage`, `activate`, `discard`, `confirm_overlap` at its end. New arguments: `decisions`, `overlap_ids`; `reason`, `expected_revision`, `version_id`, `validation_token`, `confirm_token`, `comparison_token` get further uses. Every argument that an action does not use is refused, as now. Texts of the owner and of the bill are in no log, and no error repeats a sent value.

Classes: `StatementReplacement` (`review`, `activate`) and `StatementOverlaps` (`reviewed`, `confirm`, `store`) are made by `StatementStore` and offered as `bankStatements.replacement` and `bankStatements.overlapReviews`, like `links` and `additions`. `stage` and `discard` are in `StatementStore`, which owns the versions. The checks of a pair that need no comparison are exported from `statement-links.ts` and used by both.

### Guides, skill and docs

- `docs/guide/tools/reconcile_transactions.md`: the four actions, their arguments, answers and refusals, one JSON example each; `replacement`; `informational`; `reviewed`; `staged`. `list_transactions.md`: `relink` in the history, and that a switch gives a kept link a new `link_id` without a new revision. `add_transactions.md`: an informational entry and an old entry id are refused.
- `docs/skills/save-statement.md`: how to replace an open statement (preview, stage, show the review, ask for each link, activate), what to do with a payment that is still counted (ask, hide with `adjust_transactions`, compare, add), how to confirm an overlap, and informational lines. The guided review across a whole bill is the next task.
- Tool descriptions, both `docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md` (tools, modules, tables, step 19). The number of tools stays seventeen.

### Tests

`tools/active-versions.test.ts` has `describe` blocks "active version scenario 1" to "3", one for each criterion, through the MCP client with `tools/statement-test-support.ts`. `ledger/statement-versions.test.ts` has tables for the correspondence, `ledger/statement-match.test.ts` for the candidates.
Interruption is tested by a failure thrown at each write of the switch, after which a dump of all tables equals the one before, and by reopening the file. Two owners are in `packages/server/src/ledger-isolation.test.ts`, the calls of the skill in `skills.test.ts`, a rollback in `ledger-rollback.test.ts`, a stage and a switch on the compiled server in `tests/smoke/mock-line-smoke.test.ts`.
Lists of steps, tables and actions in existing tests grow, since the requirement they state does. No other expectation changes.

## Risks / Trade-offs

- [Equal purchases move to the wrong line] → with equal numbers any assignment says the same; with other numbers the owner decides.
- [A changed description or posting day alone asks the owner] → intended: nothing is guessed. The candidate is shown first, so the answer is one word.
- [A misread purchase that was added counts beside the corrected one] → review, answer and skill name it; the owner hides it before the corrected entry is added.
- [Kept links get new ids without a new revision of the row] → an unlink with an old id is refused as `stale_link` and changes nothing.
- [A confirmed overlap hides that one bill was saved twice] → the confirmation needs a reason and names both; the transactions still have one link each, so nothing is counted twice.
- [An adjustment within a tenth of the purchase stays `prior_decision`] → it stays visible with `linked_elsewhere`; the owner records it by hand. Doubt is never added by itself.
- [The review of a bill with 500 links is long] → it is paged, and only matches in question are in it.

## Migration Plan

Step 19 is applied when the ledger opens, after the copy `bank.db.before-step-19`. It adds two columns, an index and an empty table; no stored value changes.

Rollback: `BANK_RECONCILIATION_WRITES=off` refuses `stage`, `activate`, `discard` and `confirm_overlap`, and leaves everything readable. An older version opens the file: it ignores staged versions and references, blocks every overlap, and takes informational entries for posted ones, so its writes must stay off.

## Open Questions

None.
