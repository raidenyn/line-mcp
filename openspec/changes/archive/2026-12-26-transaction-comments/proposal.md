## Why

When the assistant asks what a payment was, the owner often says more than a category can hold: "оплата школы Ники, разбили
на два перевода: банк не пропускает больше 50 000 за раз". Today the ledger keeps only the category, and the explanation is
lost when the conversation ends. Months later neither the owner nor the assistant can say why the row is there. The skills
of the review ask these questions already, so each review can lose more of them. An optional comment on the row keeps the
owner's own words where the payment is, and brings them back in every list and report.

## What Changes

- **`classify_transactions`** gets `comments: [{ transaction_id, text }]`. An entry sets or replaces the comment of a row, and
  an empty text removes it. The text is kept as written, up to 500 characters after outer white space is removed; a longer one
  is refused. The result has the numbers set and removed.
  - From: a call has at least one of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`.
  - To: `comments` is one more of these. The call is still stored whole or not at all.
- **Rows of `list_transactions`** get `comment`, a text or `null`.
- **The filter set** gets `has_comment`, for `list_transactions`, `analyze_transactions` and tagging by filter.
- **A comment is no classification.** It fits a row in any state, checked ones included, and changes no state, category, mark,
  fact, total, trace entry or change-log entry. It needs no `ack_token` and makes no token stale, except that of a page listed
  with `has_comment`. It stays with its row when the bank message, a rate or a duplicate mark changes. A call that set or
  removed one raises the classification revision.
- **The skills** say when to store a comment and when not to:
  - `daily-report` stores in its one call what the owner explains beyond a category, and what the assistant knows for certain
    about this payment, never a guess or a search result. It never overwrites the owner's words unless the owner corrects
    them, and carries the comment of a copy over to the row that stays.
  - `identify-merchant` hands the owner's explanation back with the id of the row, or stores it when it works alone, also when
    the row needs no category because its merchant has only one.
  - "Report wording" in `period-report` shows the comment of a row unchanged.

All of this is additive: existing calls keep working, and existing rows have `comment: null`.

Not in this change: comments on merchants, categories or accounts; several comments on a row; a history of comments; showing who
wrote one; a search in the text of comments; a breakdown by comment.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: adds requirements for the comments of transactions, a comment and its transaction, comments and page
  tokens, the result of a call with comments, the refused and the invalid comments, and the comment filter. The schema steps,
  the transaction row, the filter set, the transactions without a value in a filter, the answers of the owner, the invalid
  answers, the classification revision and the decisions after a rollback change accordingly.
- `agent-skills`: adds requirements for the owner's explanation of a payment and for a comment that exists already. The one
  write for the report, the answer for the asked row, the merchants before the review, the rows in a report and the
  content of a merchant search change accordingly.

## Impact

- **`packages/bank-mcp`**: a new module `src/ledger/comments.ts`; schema step 13, a nullable column `comment` on
  `ledger_transactions`; the store, the filter, and the tools `classify_transactions` and `list_transactions`.
- **Existing tests**: the lists of schema steps, filter fields and row fields grow, in `ledger-store.test.ts`, `filter.test.ts`,
  `contracts.test.ts` and `list-transactions.test.ts`; the skill check gets a value for a new placeholder if a skill needs one.
- **Documentation**: the guides of `classify_transactions` and `list_transactions`, the overviews of `bank-mcp` and `server`, the skills `daily-report`,
  `identify-merchant` and `period-report`, `README.md` and `docs/ARCHITECTURE.md`.
- **Unchanged**: the number of tools, guides and skills, the refresh, the LINE cache, the figures, the trace, the change log and
  the dependencies.
