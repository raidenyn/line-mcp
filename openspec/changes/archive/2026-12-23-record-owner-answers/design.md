## Context

Every transaction is `unidentified` and without a category or mark; the columns exist since schema step 2 and nothing
writes them. Categories exist since step 8. The decisions, constraints and rejected alternatives are in `brainstorm.md`;
this file adds the contract of the tool and how the parts work together. All paths are under `packages/bank-mcp/src`
unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- One call that stores any number of the owner's answers, whole or not at all.
- One place in the code that sets `checked` and one that writes the trace, which the later tasks of M2 reuse.
- Totals without internal transfers wherever `counts_in_totals` is used.

**Non-Goals:**
- `tags`, `acknowledge`, `corrections`, `duplicates` and automatic categories (keys 12 to 19).
- Showing the trace, partial refunds, splits, undo.

## Decisions

### Request and result of `classify_transactions`

| Argument | Shape |
| --- | --- |
| `answers` | required, at least one `{ transaction_id, category?, refunded? }`, with `category`, `refunded` or both |
| `idempotency_key`, `expected_revision` | as on the other writes; the revision is the owner's classification revision |

The result is `{ checked, changed, open, classification_revision }`:

- `checked`: transactions that were open and are checked now;
- `changed`: transactions that were checked before and have another answer now, 0 or 1;
- `open`: the owner's transactions still open after the call, over all sources and without marked duplicates.

The input schema is `z.looseObject`, as in `list_transactions`, so an argument of a later task reaches the check and is
refused, not dropped. `tools/list` shows the shape of an entry (`ANSWERS_SCHEMA`); the handler does the checks (`parseAnswers`).

### Meaning of an entry

The entry is applied to the stored values: `category` replaces the category, `refunded` the mark, and what is left out stays.

| Before | Entry | Effect |
| --- | --- | --- |
| open | a category, `refunded: true` or both | `checked`, with an entry in the trace |
| open | `refunded: false` alone | `invalid_argument` |
| checked | other values result | changed, with an entry in the trace; at most one per call |
| checked | the same values result | nothing; it does not count towards the limit |
| any | neither a category nor the mark would be left | `invalid_argument` |

### Refusals and their order

| Order | Refusal | Code | Details |
| --- | --- | --- | --- |
| 1 | unknown argument; `answers` missing, no list or empty; in an entry: wrong type, unknown field, transaction named before, `uncategorised`, neither category nor `refunded` | `invalid_argument` | `field`: the argument, `answers`, `answers[<i>]` or `answers[<i>].<name>` |
| 2 | (a repeated idempotency key returns its stored answer; with other arguments it is `conflict`) | | |
| 3 | no source yet | `setup_required` | the action hint |
| 4 | stale `expected_revision` | `conflict` | `current_revision` |
| 5 | per entry, in the order of the list: unknown transaction | `not_found` | `transaction_id` |
| | unknown category | `not_found` | `field`: `answers[<i>].category`, `value` |
| | an entry that leaves no answer | `invalid_argument` | `field`: `answers[<i>].category` |
| 6 | more than one checked transaction would change | `invalid_argument` | `field: "answers"`, `transaction_ids` |

Ids are compared after trimming, as `transaction_ids` of `list_transactions` are. `<i>` counts from 0. Lookups go through the owner's own rows only.

### Store

`LedgerStore.classify(owner, answers, keys)` runs in `write`, so the replay, the checks, the answers, the trace, the
revision and the idempotency record are one database transaction. It first plans every entry (`planAnswer`) on the state
before the call, then checks the limit, and only then writes. SQLite serialises it with a refresh: a re-read reads the
state inside its own write transaction and skips a transaction that was checked meanwhile. A template write whose effect
was shown before an answer is refused at its confirmation, because its token covers the state of the transactions.

`traceClassification(id, setBy, now)` copies the resulting values from the row, so an entry cannot differ from what is
stored. Key 12 calls it with `auto`.

`ledger/answers.ts` holds the types, `ANSWERS_SCHEMA` and `parseAnswers`, as `ledger/filter.ts` does for the filter.

### Schema step 9

- `ledger_owners.classification_revision INTEGER NOT NULL DEFAULT 1`. The settings and their revision stay apart from it, and no answer of `manage_accounts` shows it.
- `ledger_classification_trace(id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of)` with an index on `transaction_id`. `set_by` is `auto` or `owner`. `merchant` and `category` are names as of the entry; `merchant` stays `NULL` until merchants exist.

A transaction without an entry has never been classified. Existing rows get none.

### Totals rule

`COUNTS_IN_TOTALS` gets a `NOT EXISTS` over `ledger_categories` for a category of the owner with `built_in = 1`. It needs
only the transaction `t`, so it works in the list, whose query joins the category, and in the unvalued remainder, whose
query does not. "internal transfer" is the only built-in category; another one would have to decide about this rule.

### List

A row gets `refunded` after `category`. The answer gets `classification_revision` before `next_cursor`, read without an
await after the page, so both show one state. An answer that a filter depends on may remove rows between two pages; in
ingest order the cursor neither repeats nor skips others, as today.

### Tests

- `tools/classify-transactions.test.ts` (new) drives the tool with two owners; it compares every table an answer may touch before and after each refusal.
- `ledger/refresh.test.ts`: a changed message, a changed template and a restart leave the answers alone.
- `ledger/ledger-store.test.ts`: step 9 on a ledger at step 8.
- `contracts.test.ts` gets the tool, its write keys and the new table in its lists.
- `packages/server/src/ledger-isolation.test.ts` answers through the tool instead of writing the column.

## Risks / Trade-offs

- [The server's JSON limit of 100 kB per request holds 700 answers of 140 bytes each, more with short category names] → the guide says so. The limit belongs to `@raidenyn/mcp-runtime` and is left alone; an HTTP client gets its existing error and nothing is stored.
- [An agent answers for the owner without asking] → the server cannot tell; the description and the guide say to send only what the owner decided. The trace shows when an answer was stored.
- [A wrong answer cannot be taken back to open] → intended (Undo postponed); another answer replaces it.
- [The trace keeps an old name after a category is renamed] → intended: it says what was set at that time.

## Migration Plan

Step 9 runs at the first start, in one transaction with its record; a failure leaves the file as it was. A rollback needs
nothing: the released code has no ledger. No release is dispatched before the end of M4.

## Open Questions

None.
