## Context

`brainstorm.md` holds the choices with their reasons, the constraints with their sources and the rejected alternatives. This file fixes the contracts and the
pairing rules. Paths are under `packages/bank-mcp/src` unless they start with another folder. `ledger/comparison.ts` exists and is about periods of an analysis; it is not touched.

## Goals / Non-Goals

**Goals:**
- The contract "comparison": results with ids, reasons, eligibility and gaps, and a token that a later write checks in its own database transaction.
- One pure function that pairs entries and transactions, without a database or a clock.

**Non-Goals:**
- Writing a link, an assignment, an addition or any decision; closing a statement; judging a change of a settlement.

## Decisions

### Modules

| File | What it has |
| --- | --- |
| `ledger/merchant-words.ts` (new) | `merchantFit(a, b): 'same' \| 'other' \| 'unknown'`, `significantWords(text)`; pure |
| `ledger/message-evidence.ts` (new) | `isHold(text)`, `statesAmount(text, minor, digits)`; pure |
| `ledger/statement-match.ts` (new) | the types below and `matchStatement(input): MatchResult`; pure |
| `ledger/statement-comparison.ts` (new) | `StatementComparison`: reads the input, calls `matchStatement`, arithmetic, token, pages |
| `ledger/statement-store.ts` | `current(owner, statementId)`: the statement row, its parsed `Statement` and entry ids, overlaps and blockers; `remove` deletes the matches first; `comparison` offers the class above |
| `ledger/ledger-store.ts` | more of `StatementHost`: `source(number)`, `merchantOf(owner)`, `read(work)` (one database transaction); `publishRefresh` stores `unread_since` |
| `ledger/refresh.ts` | `readSource` reports the oldest message it did not reach |
| `tools/reconcile-transactions.ts` | the action `compare` |

### Schema step 16

```sql
CREATE TABLE ledger_statement_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  entry TEXT NOT NULL REFERENCES ledger_statement_entries(id),
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
  state TEXT NOT NULL,              -- active or rejected; no CHECK, later tasks add values
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (entry, transaction_id)
);
CREATE UNIQUE INDEX ledger_statement_matches_entry ON ledger_statement_matches (entry) WHERE state = 'active';
CREATE UNIQUE INDEX ledger_statement_matches_transaction ON ledger_statement_matches (transaction_id) WHERE state = 'active';
ALTER TABLE ledger_sources ADD COLUMN unread_since INTEGER NULL;
```

No code of this change writes the table; the comment of the step says that m1/5 does. It is what `compare` reads prior links and decisions from.

### Unread messages

`readSource` works through its plan and stops after `FAILURE_LIMIT` failures in a row. It then answers `unreadSince`, the smallest `createdAtMs` of the planned reads it did not
reach, `null` when it reached all. When it answers `null` because the templates cannot be used, `unreadSince` is 0. `ingest` hands `publishRefresh` one `{ source, since }` for each source it read, and `publishRefresh`
sets the column in its transaction. Every ingest reads the whole record of a source, so the latest value is the right one. `null` is stored for a source that was read whole.
A standalone source is never read and keeps `NULL`.

### Input of the pairing

```ts
interface EntryFacts {
  entry_id: string; section: number; card_id: string | null;
  transaction_date: string | null; transaction_time: string | null; posting_date: string | null; // complete days only, else null
  occurred_at: number | null;             // of date and time in the timezone of the source
  description: string; direction: 'in' | 'out';   // debit is out, credit is in
  billed: number; amount: number; currency: string; // the original amount and currency when printed, else the billed ones
  merchant: number | null;                // of the owner's merchants, for the description
}
interface RowFacts {
  id: string; seq: number; date: string; occurred_at: number | null; amount: number; currency: string; direction: 'in' | 'out';
  base_amount: number | null; merchant_code: string | null; merchant: number | null;
  account: string | null; card: string | null;    // by ACCOUNT_JOIN; account null: unassigned
  origin: 'line' | 'manual' | 'statement'; revision: number; hidden: boolean; duplicate_of: string | null;
  hold: boolean;
  correction: {                           // the pending proposal of ledger_corrections, else null
    id: string; date: string; amount: number; currency: string; direction: 'in' | 'out'; merchant_code: string | null; merchant: number | null;
    same_account: boolean;                // its account_identifier is the stored one
  } | null;
  linked_entry: string | null;            // the entry of its active match, of any statement
}
interface MessageFacts { message_id: string; transaction_id: string | null; sent_at: number; date: string; text: string; read: 'failed' | 'deferred' | 'unparsed' }
```

Rows are those of the account's source, in one query: with a day in the window from the earliest search day of the entries and the period to the latest, or with a pending correction whose day is in it, and also every row that an entry of the version has an active or a rejected
match with, whatever its day. Rows of other sources are never read. Messages are those of the source that failed, are due, or have no transaction, when they were sent in the window; and the failed and due messages of every row that was read, whenever they were sent.
`date` of a message is its day in the timezone of the source. A message is `failed` with `read_failed_at` or `reread_failed_at`, else `deferred` with `reread_due`, else `unparsed`.

### Days of an entry

| Printed | Pair days | Search days |
| --- | --- | --- |
| purchase date | from 1 before to 1 after | from 5 before to 5 after |
| posting date only | from 5 before to 1 after | from 45 before to 5 after |
| neither complete | none | none |

### Relation of a row to an entry

`own`: the row's card is the card of the section, or both have none and the row is of the statement's account. `unsure`: the row is unassigned, or it is of the statement's account and exactly
one of the two has a card. Any other row, of another card or account, is no candidate, whatever else agrees.

With a section for the account itself, the rows of the account's cards are `unsure` to it, also those of a card without a section.

### Pairing

`exact` means the same direction, currency and amount. A row is `clean` when it is `own`, not hidden, not marked as a duplicate, no hold, without a pending correction, without an active match, and
not rejected for this entry.

1. **Linked.** An entry with an active match is `prior_decision` with the reason `linked`. The row is used.
2. **Same merchant.** Edges join an unlinked entry and a clean row that are exact, within the pair days and `same` by merchant. For each connected group:
   - one entry and one row: a pair;
   - else, when the *strong* edges give each entry and each row of the group exactly one partner: these pairs, with the reason `same_day` or `same_time`. An edge is strong when both have a time and they are at most 15 minutes apart, or when one has no time and both have the same purchase day. An entry without a purchase date has no strong edge;
   - else every entry of the group is `ambiguous` with the reason `several_candidates`.

   The pairs of a group all become `ambiguous` with `several_candidates` as well when a *rival* fits one of its entries: a row of no pair of this step and without an active match, `own` or `unsure`, exact, within the pair days, not `other` by merchant, not hidden, not marked, no hold and not rejected for this entry. A row with a pending correction can be a rival, by its stored or by its proposed facts as in step 4. They fall as well when one of their rows is `unsure` to another unlinked entry and is exact, within its pair days, not `other` by merchant and not rejected for it; that entry then gets the row in step 4. The check is repeated over all groups until no further pair falls, since the row of a fallen pair can be a rival of another group.
3. **Other merchant.** The same with the entries without a result and the clean rows of no group of step 2, with edges that are exact and within the pair days, whatever the merchant. Rivals count here whatever their merchant too, but the rows of the pairs kept in step 2 are none. A pair is `description_difference`, with the reason `merchant_differs` or `merchant_missing`. There are no strong edges here: a larger group is `ambiguous`.
4. **Candidates.** For each entry that is `ambiguous` by now or has no result, every `own` or `unsure` row of the same direction in the search days is a candidate when one of the conditions below holds. Only the rows that step 1 linked to this version and the rows of the pairs that stayed in step 2 are left out, because these are settled. The rows of an ambiguous group and of a `description_difference` are not settled and stay candidates:
   - exact, on any search day and whatever the merchant;
   - the same currency and another amount, and either within the pair days and `same` by merchant, or within the *near days* and within 10 % of the amount;
   - another currency, within the near days, and `same` by merchant, or without a base amount, or with one within 10 % of the billed amount.

   A row with a pending correction is one also when its proposed facts meet one of these conditions, since the owner may accept them: with the relation of the row when `same_account`, else as `unsure`. A proposal has no base amount. The reason is then `correction_pending`.
   A row whose pairing with this entry was rejected is always a candidate, whatever its day, amount, direction or account, with the only reason `pairing_rejected`, also when step 1 or 2 settled it with another entry. So the entry is never added by itself.

   The near days are the pair days when a purchase date is printed, else all search days: a posting date says little about the day of the purchase.

   A row marked as a duplicate is left out when the transaction it duplicates is a candidate too, or is settled with the same direction, currency and amount. A rejected pairing with the marked row stays.
5. **Result.** An entry that steps 2 or 3 made `ambiguous` stays so, with its candidates and their reasons, and always with `several_candidates`. For the others:
   - no candidate: `statement_only`; an entry without a complete day is `ambiguous` with the reason `date_incomplete` instead;
   - every candidate is a prior decision (hidden, marked, linked elsewhere, or rejected for this entry): `prior_decision`;
   - one candidate, which no other entry has among its rows and whose only reason is `amount_differs`: `amount_difference`;
   - else `ambiguous`.

   The reasons are those of the candidates, sorted, each once: `hidden`, `marked_duplicate`, `linked_elsewhere`, `pairing_rejected`, `authorization_hold`, `correction_pending`, `unassigned`, `card_unclear`, `date_differs`
   (outside the pair days), `amount_differs`, `currency_differs`, `merchant_differs` (`other`), `merchant_missing` (`unknown`), and `several_candidates` with more than one, or with one that another entry has among its rows too. An `ambiguous` result always has a reason.
   A row is linked elsewhere when it has an active match with any entry that is not of the compared version, also one of an older version of the same statement.

A pair of step 2 is `settlement_difference` when the row's `base_amount` is not `billed`, with the reason `settlement_differs`, or `not_valued` when it is `null`; else `matched`. In step 3 this only adds the reason.
Every result is the same for any order of the input: groups and lists are sorted by the order of saving and the `seq` of the rows.

**Transactions left.** Every row with an active match of this version is shown at its entry. Of the others, those `own` or `unsure` to at least one section that no entry result names and whose day is in the period are results of their own:
`prior_decision` with `hidden`, `marked_duplicate` or `linked_elsewhere`, else `ledger_only` with `unassigned`, `card_unclear` (only when it is `own` to no section), `authorization_hold`, `correction_pending` where they apply, and `near_cutoff` from the fifth day before the last day of the period on.
Without a period the days are those from the earliest to the latest day of an entry. A card without a section is in scope only through a section for the account itself.

### Merchants and texts

`merchantFit(a, b)`: `unknown` when one is missing; `same` when both have the same merchant of the owner; else by words. Texts are compared after NFKC and lower case, cut at everything that is no letter, mark or digit.
Significant are words of at least 3 characters that are not only digits and not fillers (`the`, `and`, `www`, `com`, `net`, `ltd`, `inc`, `tha`, `thailand`, `bangkok`, `bkk`, `payment`, `purchase`, `card`). They are the `same` when a significant word of one equals one
of the other, or one of at least 4 characters is the start of one of the other, or when the texts are equal without blanks. A text without a significant word is compared whole.

`statesAmount(text, minor, digits)`: a number in the text reads as the amount, exactly, with `.` or `,` as the decimal point and the other one or a blank between thousands; missing decimals are zero, and zeros beyond the decimals of the currency say nothing, unless they are a group of three. Digits of any script count. A blank can also end a number: `30 120.00` has 120.00 as well as 30,120.00.
`isHold(text)`: `\bhold\b`, `authori[sz]ation hold`, `pre-?authori[sz]`, or `กันวงเงิน`, in any case.

### What blocks an action

`automatic_action` of an entry: `{ action, allowed, blocked_by }`. `action` is `link` for `matched` and `settlement_difference`, `add` for `statement_only`, else `null` with `allowed: false` and an empty `blocked_by`. `allowed` is true exactly when there is an action and `blocked_by` is empty.

| Code | Blocks | When |
| --- | --- | --- |
| `draft`, `overlap` | all | as `automatic_actions` of the statement |
| `refresh_failed` | all | the source has a `last_error` |
| `not_caught_up` | all | a LINE source was never caught up, or its last catch-up is on a day before both today and `scope.to`; without a `scope.to` a day before today is enough |
| `unread_messages` | link, add | `unread_since` is not after the end of the entry's last search day |
| `failed_read`, `deferred_read` | link, add | such a message was sent in the search days, or, for `link`, has the `transaction_id` of the row of the pair |
| `near_cutoff` | link | the day of the row is not the printed purchase day of the entry, and is outside the period, or on or after the fifth day before its last day, or the period is not known: it may be the alert of a posting on the next or the last bill |
| `unparsed_message` | add | a message no template reads was sent in the search days and states the billed or the original amount, or holds a significant word of the description |
| `card_unidentified` | add | the source is a LINE chat and the card of the section, or the account of a section without one, has no `identifier` |
| `outside_period` | add | the posting day, or the purchase day without one, is outside the period, or the period is not known |

A standalone source has no fetch and no messages, so only `draft`, `overlap`, `near_cutoff` and `outside_period` can apply to it.

### Answer

```ts
{
  statement: { statement_id, version_id, version, revision, state, period_from, period_to },
  base_currency,
  comparison_token: string,
  automatic_actions: { allowed, blocked_by },      // the codes that block all
  scope: { account_id, cards: string[], covers_account, from, to },  // from and to: the days searched, null when no entry has a complete day and the period is not known
  counts: { matched, settlement_difference, description_difference, amount_difference, ambiguous, statement_only, ledger_only, prior_decision },
  gaps: [{ code, messages?: number, since?: number, card_id?: string | null }],   // every code of the table but draft and overlap whose condition holds, for any entry and whatever its action
  arithmetic: { extracted: Check[], linked: Check[], entries: number, linked_entries: number, unvalued: number },
  items: Item[], next_cursor,
  ...fetchFields                                    // the first page only
}
interface Item {
  result; reasons: string[];
  entry: StatementEntryRecord | null;
  transactions: Row[]; transactions_total: number;  // the pair, or the candidates by seq, at most 10
  settlement: { billed_amount, base_amount, difference } | null; // for one paired or linked transaction; difference = base − billed
  // Row.raw_text only with include_raw_text
  messages: [{ message_id, sent_at, read, raw_text }]; messages_total: number;  // those that block the entry, at most 5
  automatic_action: { action, allowed, blocked_by } | null;      // null for a transaction without an entry
}
```

A `Row` has `id`, `date`, `occurred_at`, `amount`, `currency`, `direction`, `base_amount`, `merchant_code`, `account_id`, `card_id`, `origin`, `revision`, `hidden`, `duplicate_of` and, only with `include_raw_text`, `raw_text` (shortened by
`truncateRawText`, `null` without a message). The messages that block always have theirs: they are the evidence. The token does not cover the option. Amounts are exact decimal texts. Items are the entries in the order of saving, then the transactions left by `seq`.

**Arithmetic.** `extracted` is `checkStatement(statement).checks`. `linked` is the same function over the same balances with, in each section, the linked transactions in place of the entries: `billed_amount` is the
`base_amount`, `debit` for `out`. A linked row without a base amount is left out and counted in `unvalued`. Rows of proposed pairs are not in it.

### Token and pages

`comparison_token` is the SHA-256 of `canonicalJson(['comparison', owner, statement id, revision, version id, sorted overlaps as [id, revision], everything of the answer but token, cursor, fetch fields and items, all items before paging])`. The items are hashed before their lists are cut to 10 and 5, each transaction with the id of its pending correction.
A category, tag, comment or the state of a transaction is in none of it.

`StatementComparison.compare(owner, statementId)` works everything out inside `host.read`. `requireCurrent(owner, statementId, token)` does the same and throws `conflict` with `details: { reason: 'stale_comparison' }` when the token
differs; the pages use it, and m1/5 calls it in its write transaction. `better-sqlite3` nests a transaction inside another one as a savepoint.

The tool takes `statement_id`, `include_raw_text` (default false, as in `list_transactions`), `limit` (1 to 200, default 50) and `cursor`. Without a cursor: `setup_required` and `not_found` first, then `refresher.refresh(owner, [source])`, then the comparison. With one: the cursor holds the statement, the token and the number of items before the page;
nothing is fetched, and `requireCurrent` decides. A cursor of another statement or list is `invalid_argument`, as in every list.

`compare` is a read: it takes no `idempotency_key`, does not call `requireWrites`, and stores nothing but what the fetch brings, as `list_transactions`.

### Guide, skill and docs

`docs/guide/tools/reconcile_transactions.md` gets the action, a table of the results, the reasons and the blocking codes with what to do, and says that no tool links or adds yet. The sentences that nothing is compared go, there, in both overviews, the tool description, `README.md` and the skill.
The skill `save-statement` gets a section "Compare" with one executable call, placed between "Save" and "Go on later". `docs/ARCHITECTURE.md` gets the modules, step 16 and `unread_since`.

### Tests

- `ledger/statement-match.test.ts`, `ledger/merchant-words.test.ts`, `ledger/message-evidence.test.ts`: the rules as tables, among them an entry that finds the row of another entry's `description_difference` or ambiguous group, and one property: a shuffled input gives the same result.
- `tools/compare-statements.test.ts`: "comparison scenario 1" to "4" through the tool, on a LINE source with templates and a fake port, with rows of `ledger_statement_matches` put in by SQL.
- `contracts.test.ts`: `describe('contract: comparison')`, the action list, the table; `ledger/refresh.test.ts`: `unread_since`; `ledger/ledger-store.test.ts`, `ledger/backup.test.ts` and `packages/server/src/ledger-rollback.test.ts`: step 16.
- `packages/server/src/ledger-isolation.test.ts`, `skills.test.ts` and `tests/smoke/mock-line-smoke.test.ts`: one call each.

## Risks / Trade-offs

- [A daily purchase of one price with one missing alert makes the whole run of days ambiguous] → the owner decides; nothing is added wrongly. m1/8 guides through it.
- [An OTP or advertisement that names the amount blocks an addition] → it is shown as evidence, and only the automatic addition is blocked.
- [Merchant words are a heuristic] → a wrong `other` can hide only a row whose amount is more than 10 % off, since an exact or near row is a candidate whatever its merchant; a wrong `same` also needs the exact amount, currency, direction, card and day.
- [A hold with other words is not recognised] → it is one candidate among the alerts; a second alert for the settled charge makes the group ambiguous.
- [A table that nothing writes until m1/5] → it is empty, and m1/5 may extend it by a further additive step.
- [Each page works everything out again] → at most 500 entries against the rows of the window, compared in memory by day.

## Migration Plan

Step 16 runs at the first start, after the copy `bank.db.before-step-16`. An older version ignores the table and the column. `unread_since` is `NULL` until the next refresh, and `compare` refreshes first.

## Open Questions

None.
