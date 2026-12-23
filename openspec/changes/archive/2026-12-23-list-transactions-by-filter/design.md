## Context

Task [#134](https://github.com/raidenyn/line-mcp/issues/134) adds the first tool that shows stored transactions.
`brainstorm.md` holds the decisions, the evidence and the constraints; this file adds the contracts and the exact rules.

Current state (`32a4157`): `refreshSources` ingests messages into `ledger_transactions`; `ledger_status` reports counts per
source and `manage_accounts` lists sources, both without a bound. Nothing reads transaction rows.

## Goals / Non-Goals

**Goals:** the list tool, the filter set as a shared module, one cursor for every list, one rule for raw text.

**Non-Goals:** a schema step or index; totals; the `incomplete` entry; the change log; accounts; base amounts; anything of M2.

## Decisions

### Module layout

```
packages/bank-mcp/src/
  ledger/filter.ts        TransactionFilter, FILTER_SCHEMA (what tools/list shows), parseFilter()
  ledger/period.ts        PERIOD_PRESETS, presetPeriod()
  ledger/filter-sql.ts    OPEN, NEEDS_REVIEW, COUNTS_IN_TOTALS, filterConditions()
  ledger/cursor.ts        queryHash(), encodeCursor(), decodeCursor()
  ledger/dates.ts         + dayMs, dayAt, dayText, startOfDay
  ledger/money.ts         + formatAmount, amountBound
  ledger/facts.ts         + currencyCode, split out of readFacts
  ledger/request-hash.ts  + canonicalJson, split out of requestHash
  ledger/validation.ts    + isDay, optionalBoolean, optionalChoice, optionalTexts, parseLimit; parseReviewFrom -> parseDay
  ledger/ledger-store.ts  + sourcePage, resolveFilter, requireTransactions, listTransactions
  tools/list-transactions.ts, tools/paging.ts, tools/raw-text.ts
```

M2 and M3 reuse `parseFilter`, `resolveFilter` and `filterConditions`; the re-read, account and re-request tasks extend them.

### Request

`{ filter?, transaction_ids?, order?, limit?, cursor?, include_raw_text? }`, checked in this order: argument rules, then
`setup_required`, then `not_found`, then the refresh. So a wrong request never reaches LINE. The input schema is
`z.looseObject` with `z.unknown()` fields that advertise their type; an unknown argument is `invalid_argument`, with a hint
when it is a filter field.

Filter fields, all optional and combined with AND; entries of one list combine with OR:

| Field | Type | Rule |
|---|---|---|
| `period` | preset | not together with a date |
| `date_from`, `date_to` | real `YYYY-MM-DD` | both included; from not after to |
| `sources` | list of source ids | an unknown one is `not_found` |
| `accounts`, `cards`, `merchants`, `tags` | list of texts | any entry is `not_found` for now |
| `categories` | list of texts | `uncategorised`: no category; any other entry is `not_found` for now |
| `state` | `open`, `auto`, `suggested`, `unidentified`, `checked` | `open`: not `checked` |
| `needs_review` | boolean | open, `date >= review_from` of its source, not a marked duplicate; `false` is the complement |
| `changed_since` | declared only | `invalid_argument` until its task |
| `currency` | text | trimmed; a three-letter code in upper case, other text as it is, as the ledger stores it |
| `direction` | `in`, `out` | |
| `amount_min`, `amount_max` | decimal text or number | up to 14 whole and 4 fraction digits; leading and trailing zeros dropped; included; min not above max |
| `counts_in_totals` | boolean | false for a reversal, a refund or a marked duplicate |

Lists hold 1 to 100 entries of at most 200 characters; repeats are dropped. An empty list is refused, because it could mean
"none" or "all". `details.field` names the argument, inside the filter as `filter.<field>`.

### Period

A preset is resolved to days from the current day in the owner's timezone. The answer carries
`period: { from, to, timezone }`, or `null` without one. A row is inside when:

- it has an instant: `startOfDay(from) <= occurred_at < startOfDay(to + 1 day)`, both in the owner's timezone;
- it has only a day: `from <= date <= to`.

`startOfDay` returns the first instant whose wall clock reaches the day. It tries the zone's offsets a day before and a day
after, so a skipped or repeated midnight is right. Days before 1970 count as 1970: nothing stored is older, and the runtime
misreads the first centuries.

### Amount range

Stored amounts are in minor units, whose size depends on the currency. Each bound is turned into minor units for 0 to 4
digits in JavaScript, exactly and rounded towards the inside of the range. SQL picks the bound with `ledger_minor_digits(currency)`,
a function the store registers from `minorDigits`, so the digits table stays in one place.

### Cursor

`base64url(JSON [list, query, ...position])`.

- `list` is `sources` or `transactions`. `query` is the first 16 hex digits of the SHA-256 of the normalised filter, ids
  and order; empty for sources.
- Position of sources: the ledger's number of the source. Of transactions: `from`, `to`, then `seq` in ingest order, or
  `date`, instant or 0, `seq` in date order.
- Every value is checked. Text that is no such cursor, another list or another query is `invalid_argument`.
- A page reads `limit + 1` rows; `next_cursor` is `null` when there is no further row.

`seq` is given inside the write transaction of a refresh, so a row added later always sorts after every row a page showed.
In date order a row that arrives behind the cursor is missed by that pass, as the contract says.

### Row

`id, provider, source_id, date, occurred_at, first_seen_at, amount, currency, direction, merchant_code,
account_identifier, state, category, needs_review, counts_in_totals`, and `raw_text` only with `include_raw_text`. Times are
epoch milliseconds, like the other ledger answers. `amount` is decimal text with the currency's digits. `category` is
`null`. `sources` lists every source of the query with `last_caught_up_at`, on every page.

`truncateRawText` returns a text of at most 500 code points unchanged and otherwise the first 499 and `…`.

### Source lists

`ledger_status` gets the optional arguments `limit` and `cursor`; `manage_accounts` accepts them for `list_sources` only.
Both use `planSourcePage`. `ledger_status` still refreshes all sources on every call, so its page is up to date whichever it is.

### Proof

- Criteria 1 to 4: `list-transactions.test.ts` over the real tool, refresh, templates and store; source paging in
  `ledger-tools.test.ts`. States and marks no tool can set yet are written by the test.
- Criterion 5: `ledger-isolation.test.ts`, two principals over HTTP.
- The two seeded smoke scenarios call the tool through the compiled server; their pinned LINE route counts rise.

## Risks / Trade-offs

- [Paging a long list fetches from LINE on every page] → one small range per source; a deadline and a single fetch per source come with the next task.
- [`date` of a row can lie one day outside the period, for a source in another timezone] → the guide says why; the rule follows the RFC.
- [An amount range over several currencies compares unlike amounts] → the guide advises adding `currency`.
- [`sources` in the answer is not paged] → one short entry per chat; the RFC asks for every source in the query.
- [An owner with more than 50 sources sees only the first page from a client that ignores `next_cursor`] → the descriptions and guides name it; nothing is released before M4.

## Migration Plan

No schema or data change. Rollback is the previous build.

## Open Questions

None.
