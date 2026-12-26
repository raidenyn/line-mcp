## Context

`classify_transactions` already takes five lists in one call, stored whole or not at all, and tags are the merged example of a
list that is no classification. The request, the wording rules, the constraints with their sources and the rejected
alternatives are in `brainstorm.md`; this file says where each part goes. Paths are under `packages/bank-mcp/src` unless they
start with another folder.

The approach was tried in a throwaway copy of f60cf01, outside the repository: with all parts below in place, the tests of
`packages/bank-mcp`, `packages/server`, `tests/smoke/mock-line-smoke.test.ts`, `tests/architecture`, `tests/release`,
`tests/support` and `pnpm run lint` pass.

## Goals / Non-Goals

**Goals:**
- One place for the owner's own words about a payment: on its row, set in the same call as the answers.
- A comment that no other write touches and that touches nothing else.
- Skills that store what the owner explained without being asked, and never replace it unasked.

**Non-Goals:**
- Everything that "Out of scope" in `brainstorm.md` and "Not in this change" in `proposal.md` name.
- A larger request limit. About 90 comments of full length in Russian fit into the 100 kB of today.

## Decisions

The request, limits, refusals, result, revision and the lack of a log are settled in `brainstorm.md`, Key Decisions.

### Storage: schema step 13

`ALTER TABLE ledger_transactions ADD COLUMN comment TEXT NULL`. `NULL` is the only form of "no comment"; an empty text is never
stored. Every other `UPDATE` of the table names its columns, so none of them changes. The step needs no backfill.

### Module `ledger/comments.ts`

It holds `COMMENT_MAX`, the entry and result types, `COMMENTS_SCHEMA` and `parseComments`, as `ledger/duplicates.ts` does for
marks. `parseComments` turns a text that is empty after the trim into `null`, so the store knows only "this text" and "none".
It uses `parseText` for `transaction_id` and `requireString` of `ledger/validation.ts`, which refuses a lone surrogate, for `text`;
`requireString` becomes an export. `parseText` itself does not fit the text: it refuses an empty one and more than 200 characters.

### Store

`LedgerStore.classify` works in the order of today: check the arguments, replay the key, compare the revision, plan every list on
the state before the call, write, raise the revision. Comments are planned last, by `planComments`: it refuses an unknown id through
`requireTransactions`, like the other lists, and keeps only the entries that differ from what is stored. What it keeps is
written, counted for the result and decides whether the revision rises. The order against the other lists does not matter,
because a comment changes nothing that they read, except a tag entry with `has_comment` in its filter, which sees the
state before the call like every tag entry.

`traceClassification` and `logChange` are not called, and `fingerprint` in `ledger/acknowledge.ts` stays as it is.

### Complexity of `classify` and of its handler

`classify` has a cognitive complexity of 30, its limit in `biome.json`, and the handler of `classify_transactions` has 28, also its
limit. A sixth list would exceed both. Limits may only go down, so both are split:

- `classify` into `planClassify`, `applyClassified` (answers, acknowledged pages and marks, with their one trace entry per transaction) and `classifyResult`. The counts of the result move to where their types are: `markResult` in `ledger/duplicates.ts`, `decisionResult` in `ledger/corrections.ts`, and `commentResult` in the new module. The limit of `ledger-store.ts` becomes 27, the highest value left in the file.
- The handler gets a table from each list argument to its parser, in the order of today, with `comments` last. The override of `classify-transactions.ts` goes away.

Behavior does not change by the split; the existing tests of the five lists are the check.

### List and filter

`comment` stands after `tags` in a row, always present. `has_comment` is one more entry in the table `HAS` of `ledger/filter-sql.ts`,
the schema and the parser of `ledger/filter.ts`. `list_transactions`, `analyze_transactions` and tagging by filter share these.

### Guides and skills

The rules for the assistant have one home each, and the other places point there:

| Rule | Home |
| --- | --- |
| Shape, limits, effect, "do not overwrite" | the guide of `classify_transactions`, section Comments; in short in the tool description |
| When to store, wording, several rows, copies | the skill `daily-report`, section "Keep what the owner explained" |
| How a row with a comment is shown | the skill `period-report`, "Report wording"; `daily-report` puts many rows of a merchant on one line, and there a row with a comment gets a line of its own |

`identify-merchant` refers to the section of `daily-report` and says only what is its own: hand the explanation back, or store it when
it works alone, also when the row needs no category. It must not put a comment into a web search, as it may not with the bank message.
The other documents to update are listed in `proposal.md`, Impact.

### Tests

- New `tools/comments.test.ts`: every state, replace and remove, all lists together, the write keys, each refusal with every table compared, the limits, two owners, the filter, and a comment that stays when facts, rate, merchant or mark change.
- The lists of schema steps, columns, filter fields and row fields in the existing tests grow.
- `packages/server/src/ledger-rollback.test.ts`: comments survive a run of v0.2.0. `tests/smoke/mock-line-smoke.test.ts`: a comment on the compiled server.
- `packages/server/src/skills.test.ts` sends every example call of a skill, so it gets a value for the new placeholder `<comment>`.
- Whether an assistant follows the skill shows only in a trial by hand (`pnpm run skill-trial`), as in the earlier skill changes. It is evidence and no gate.

## Risks / Trade-offs

- [A replaced comment is gone, without a log] → the tool description, the guide and the skill say not to overwrite; the owner accepted this.
- [An assistant stores its own guess as the owner's words] → the skill and the tool description forbid it; the server cannot check it.
- [A comment holds private text and reaches every client that lists transactions] → the same clients see the bank messages already; no refusal and no idempotency record repeats a comment, and the skill keeps it out of web searches.
- [A change of comments raises the revision, so an old `expected_revision` gets a `conflict`] → as with tags, by the requirement Classification revision.
- [The split of `classify` touches the code of five working lists] → it moves code without a change in behavior, in the same task as its tests.

## Migration Plan

Step 13 runs at the first start, in one transaction with its record; a failure leaves the file as it was. After a rollback to
v0.2.0, which has no ledger tables, the column and its texts stay in the file and are there again after the next upgrade. An
unreleased build at step 12 has no step to run on such a file and ignores the column, because its statements name their columns.

## Open Questions

None.
