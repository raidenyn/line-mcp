## Context

The column `ledger_transactions.reversal` exists since schema step 2 and is always 0; `COUNTS_IN_TOTALS` and the
classification trace read it. No code sets it. The decisions, constraints and rejected alternatives are in `brainstorm.md`;
this file adds how the hint travels and in which order an answer is refused. Paths are under `packages/bank-mcp/src`.

## Goals / Non-Goals

**Goals:**
- One way from the hint to the mark, shared by insert, re-read and the effect of a template write.
- The guard that keeps every automatic write off a checked transaction also covers the mark.

**Non-Goals:**
- A link to the cancelled charge, an argument or filter for the mark, hints in the presets.

## Decisions

### From the template to the row

| Place | What it does |
| --- | --- |
| `NamedTemplateSchema` (`template-store.ts`) | `reversal: z.boolean().optional()`; `tools/list` shows it, and the file holds it as given |
| `readFacts` (`ledger/facts.ts`) | `MessageRead.reversal`, `true` only when the template's `reversal` is exactly `true` |
| `newValues` (`ledger/ledger-store.ts`) | `reversal` among the logged values, after `state` |
| `insertTransaction` | stores the column with the row, logs `new`, traces `auto` |
| `rereadValues` | compares it like every other value, so another mark alone makes a change |
| `applyReread` | passes `read.reversal` to `applyClassification`, then logs `revised` |
| `valueLate`, `checkedRecords` | read the column, so `valued` entries and the old values of an effect hold it |

`reversal` is a member of `MessageRead` and not of `TransactionFacts`: facts are what the message says, and the mark belongs to
the classification.

`applyClassification(id, classification, now, reversal?)` stays the one `UPDATE` of an open transaction, with the condition
`OPEN`. With `reversal` it also sets the mark and compares it, so a change of merchant and mark in one read gives one trace
entry. A merchant write passes none, and the mark stays: only a read of the message knows the hint.

SQLite returns 0 or 1. `fromValuesRow` turns the row into logged values with a boolean; every query that feeds
`rereadValues`, `logChange` or the effect goes through it. A comparison of `0` with `false` would report a change for every row.

### Effect and token

`checkWrite` and `snapshotWrite` need no code: they use `rereadValues` and the logged values. A transaction whose mark alone
changes is in `changed_transactions`, and the token of the write covers the mark.

### Log values

`LoggedValues.reversal` is optional, because entries from before this change lack it. `toLoggedValues` answers `false` for
them. The change log still says nothing of answers and merchant writes, which never change this mark.

### Answers

`parseAnswers` accepts an entry with only `transaction_id`. `planAnswer` decides, in this order:

1. The transaction is not the owner's: `not_found`.
2. No mark, and neither `category` nor `refunded` given: `invalid_argument`, field `answers[i]`, whatever the state.
3. An unknown category: `not_found`.
4. No mark, still open, no category and not `refunded: true`: `invalid_argument`, field `answers[i].category`.
5. The result would have no category, no refunded mark and no reversal mark: `invalid_argument`, field `answers[i].category`.
6. Checked before and the same answer: nothing changes.

Only the conditions on the mark and the place of rule 2 are new. No answer writes the column `reversal`.

### Tests

- `ledger/facts.test.ts`: the hint as `true`, `false`, missing and another value.
- `ledger/refresh.test.ts`: the mark at ingest with and without a merchant; the hint added and removed, with log and trace; mark and merchant changed together; checked transactions; a merchant write and an unreadable message; a late rate.
- `ledger/template-check.test.ts` and `tools/manage-templates.test.ts`: the effect with only the mark changed, the token, the two calls and the refresh after them, a value that is no boolean.
- `tools/classify-transactions.test.ts`: the id alone for open, checked, foreign and unmarked transactions.
- `tools/list-transactions.test.ts`: the row and a log entry without the mark. `template-rollback.test.ts`: the loader of v0.2.0.

## Risks / Trade-offs

- [A template with the hint is too wide and marks real charges] → the effect lists the open transactions first, and the write is confirmed by the owner's agent; removing the hint takes the mark off open ones.
- [A checked transaction keeps a wrong mark] → intended (Checked-is-final); its answer can change category and refunded mark, not this one.
- [The owner forgets to mark the cancelled charge, so it still counts] → intended (RFC); guides and tool descriptions say it.
- [v0.2.0 saves the template again and drops the hint] → as with `timezone`; the revision changes, and the next refresh follows.

## Migration Plan

None: no schema step. The first refresh reads nothing again, because no template changed. After a rollback v0.2.0 ignores the field.

## Open Questions

None.
