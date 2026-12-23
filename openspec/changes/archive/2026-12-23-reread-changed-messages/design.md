## Context

Task [#136](https://github.com/raidenyn/line-mcp/issues/136) completes the compare step of the ledger's refresh.
`brainstorm.md` holds the decisions, the evidence and the constraints; this file adds the contracts and the exact rules.

Current state (`7f74d8f`): `refreshSources` fetches each source, reads the stored messages whose id is not recorded, and
publishes in one transaction. `ledger_changes` gets a `new` entry per transaction and nobody reads it.

## Goals / Non-Goals

**Goals:** re-read on a changed text or time, the id-change rule, the possible-duplicate flag, a readable change log, "changed since".

**Non-Goals:** the template-change re-read; proposals for checked transactions; marking duplicates; a faster cache read; retention of the change log.

## Decisions

### Modules

```
packages/bank-mcp/src/
  ledger/compare.ts       new: RecordedMessage, PlannedRead, compareMessages()
  ledger/schema.ts        + step 3
  ledger/refresh.ts       plans with compareMessages, runs inside store.oneAtATime
  ledger/ledger-store.ts  recordedMessages (replaces recordedMessageIds), failedMessages, oneAtATime,
                          the write of an outcome, the log and the duplicates in listTransactions
  ledger/filter.ts, ledger/filter-sql.ts   changed_since, POSSIBLE_DUPLICATES
  tools/list-transactions.ts               include_changes, possible_duplicates
```

### Schema step 3

Two nullable columns on `ledger_messages`, each with a partial index:

- `reread_failed_at`: the last read of a message that has a transaction failed at this time. `read_failed_at` cannot say
  it, because of the CHECK of step 2. The two are never set together.
- `duplicate_group`: the lowest record number of a possible-duplicate group, equal on all its records.

### Compare

`compareMessages(recorded, stored): PlannedRead[]`, pure. `recorded` are the ledger's records of one source, `stored` what
`port.read` returns, oldest first. The result keeps that order. Per stored message:

| Stored message | Planned read |
|---|---|
| Known id, text and creation time equal | none |
| Known id, text or creation time differs | for its record |
| New id; one record with its text and minute, gone and imported; no other stored message with them; itself fetched | for the gone record (carried over) |
| New id; a record with its text and minute is gone, any other case | a new record; its possible duplicates are the gone and the surviving records with that text and minute |
| New id otherwise | a new record |

"Gone" means recorded and not stored. A surviving message counts with its stored text and time, a gone one with the
recorded ones. The minute is `floor(createdAtMs / 60000)`, as in `SqliteMessageCache`. Groups are built only for the texts
and minutes of new messages.

The refresh first turns each stored text into UTF-8 and back (`Buffer.from(text).toString()`). The LINE cache keeps half of a surrogate pair, a SQLite
text column does not, so such a message would otherwise look changed on every refresh.

### Refresh

1. Fetch every source, as today.
2. In `store.oneAtATime(owner, …)`: read each source, then publish. The queue is in memory per `LedgerStore`, runs the
   work of one owner in turn, goes on after a failure and never makes one owner wait for another. One process owns the data
   root (`AGENTS.md`), so memory is enough.
3. The plan of a source is the compared messages and then at most five failed ones that the compare did not plan already.
   The five-failures limit counts over both.

Each compared message is recorded after one try, also after a failed one, so messages that always fail become retries and
cannot hold up others.

### Writing an outcome

In the one publish transaction, per outcome:

1. Drop it when its message id is recorded under another record.
2. Insert the record, or update its message id, text, creation time and `imported`.
3. With possible duplicates, give all of them, the record itself and every group they are in the same `duplicate_group`.
4. By the result of the read:

| Read | Record without a transaction | Record with a transaction |
|---|---|---|
| Facts | new transaction, log `new` | facts differ and not checked: replace them, log `revised`; else nothing |
| No template reads it | no transaction | facts stay, log `unreadable` |
| A template failed | `read_failed_at` | facts stay, `reread_failed_at` |

A read that did not fail clears both marks. `revised` never touches the id, `seq`, `first_seen_at`, the state, the category
or a mark. The facts compared are amount, currency, direction, date, instant, account and merchant code.

### Change log

`old_values` and `new_values` are JSON with the seven facts and the state, amounts in minor units. `new` has no old values,
`revised` has both, `unreadable` has neither.

### list_transactions

- Row: `possible_duplicates`, always present: ids of the other transactions of the group in record order, else `[]`.
- `include_changes` (boolean, default false): row field `changes`, a list of `{ kind, at, old_values, new_values }`, oldest
  first. Values have the names of the row; `amount` is decimal text in the entry's own currency. Like `include_raw_text` it
  is not part of the cursor's query, so it may change between pages.
- `filter.changed_since`: a real `YYYY-MM-DD`. A row matches when it has a log entry with
  `at >= startOfDay(changed_since)` in the owner's timezone, of any kind. A day in the future matches nothing.

### Proof

- Criteria 1 and 2: `packages/server/src/ledger-import.test.ts`, with the real export parser, LINE cache, source port and
  tool. The other cases of the compare table: `refresh.test.ts`.
- Criterion 3: `list-transactions.test.ts` over the real tool, templates and store.
- Criterion 4: `refresh.test.ts`, comparing the three tables before and after.
- The queue: a refresh held open while the fetched copy arrives, and `oneAtATime` alone.
- A checked state, which no tool can set yet, is written by the test.

## Risks / Trade-offs

- [Every refresh loads the recorded texts of a source] → about 0.2 s for 20,000 messages, next to a cache read of the same size; a cheaper compare can come later without a contract change.
- [A tool call waits for another refresh of the same owner] → it would otherwise read the same messages itself; each template run has a time limit.
- [A changed bank text can replace right facts with wrong ones] → the log keeps the old values and the row stays open for review.
- [A re-read uses the source's timezone and templates of today] → the rule of the RFC; the log shows the difference.
- [Changed-since returns new rows too] → the guide says so, and `changes` or `first_seen_at` tells them apart.
- [The change log of a row is not bounded] → an entry needs a real change of the message; `changes` is only sent on request.

## Migration Plan

Step 3 runs when the ledger opens and adds empty columns; no row is rewritten. The next refresh compares all recorded
messages. The previous build ignores the columns, but would record a message with a new id as before, and not retry a failed re-read.

## Open Questions

None.
