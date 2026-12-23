## Context

Task [#133](https://github.com/raidenyn/line-mcp/issues/133) lands the source port, the refresh and the core tables of
the ledger. `brainstorm.md` holds the approved decisions, the evidence and the constraints; this file adds the
contracts, the order of work inside a refresh and the exact reading rules.

Current state (`6f93cab`):

- `LedgerStore` (`packages/bank-mcp/src/ledger/ledger-store.ts`) owns one connection to `bank/bank.db` and applies
  `LEDGER_SCHEMA_STEPS`. Step 1 created `ledger_owners`, `ledger_sources` (with `last_caught_up_at`, `last_error`) and
  `ledger_idempotency`.
- `ledger_status` answers from `listSources(owner)` through `runTool`.
- `fetchMessageRange` (`packages/line-client/src/message-range.ts`) fetches a bounded range, writes it to the message
  cache and returns a typed result.
- `parseTransaction` runs a chat's templates through `RegexExecutorPort`, which is asynchronous.

## Goals / Non-Goals

**Goals:**

- One refresh function of the ledger: fetch, compare, publish whole.
- Each text message of a source is recorded once per owner, and at most one transaction comes from it.
- Exact amounts and dates that do not depend on the process timezone.
- `ledger_status` reports the last successful catch-up and the two counts per source.

**Non-Goals:**

- Changed, vanished and re-identified messages; re-reading after a template change; possible duplicates.
- A deadline value, single flight per source, `last_error`, the hourly timer.
- `fetchRange`, accounts and cards, base amounts and rates, `list_transactions`.
- Any change to the results of the five older bank tools, the LINE cache schema or the dependencies.

## Decisions

### Module layout

```
packages/bank-mcp/src/
  ledger/source-port.ts   SourceRef, SourceMessage, CatchUpResult, SourcePort
  ledger/refresh.ts       refreshSources(): the Refresh entry point
  ledger/facts.ts         template captures -> facts of a transaction
  ledger/money.ts         minor-unit digits, exact amount parsing
  ledger/dates.ts         captured date -> { date, occurred_at }
  ledger/schema.ts        + step 2
  ledger/ledger-store.ts  + reads and the one write of a refresh, + counts
  line-source-port.ts     LINE adapter (outside ledger/, may import @raidenyn/line-client)
  transaction-parser.ts   matchTemplate() split out of parseTransaction()
  tools/deps.ts           + createSourcePort(principal)
  tools/ledger-status.ts  refresh, then report
```

`ledger/` may import `../template-store`, `../regex-executor` and `../transaction-parser`; none of them reaches
`@raidenyn/line-client`, and the architecture test keeps checking the whole chain.

### Source port

```ts
interface SourceRef { provider: 'line'; native_id: string; source_id: string }
interface SourceMessage { id: string; createdAtMs: number; text: string; imported: boolean }
type CatchUpResult =
  | { ok: true; messages: SourceMessage[]; caughtUpAt: number }
  | { ok: false; error: { code: 'session_expired' | 'unavailable'; message: string } };
interface SourcePort {
  catchUp(source: SourceRef & { last_caught_up_at: number | null }, deadlineMs: number | null): Promise<CatchUpResult>;
  read(source: SourceRef, range: { sinceMs?: number; untilMs?: number }): SourceMessage[];
}
```

- `deadlineMs` is the longest time the fetch may take, in milliseconds; `null` means no limit. The refresh passes `null`.
- `messages` are the text messages of the fetched range, as the contract says. The refresh does not use them: it
  compares what `read` returns, so imported messages are found too.
- `caughtUpAt` is the end of the fetched range.
- `read` is synchronous, because the cache is.

The error codes are those of the contract; a tool that reports one later maps `session_expired` to `line_session_expired`.

### LINE adapter

`createLineSourcePort({ ownerMid, cache, openClient, now? })`. `openClient(): Promise<client | null>` is called only by
`catchUp`, so `read` needs no credentials.

- `untilMs = now()`, taken first. `sinceMs = max(0, last - 600_000)` when `last_caught_up_at` is set and not later than
  `untilMs`; otherwise `0`. A stored time in the future (the clock was set back) must not make an invalid range.
- It calls `fetchMessageRange(client, cache, ownerMid, source_id, { sinceMs, untilMs, rejectTruncated: true, signal })`,
  with `signal = AbortSignal.timeout(deadlineMs)` only when a deadline is given.
- `openClient` returning `null` gives `session_expired`; `openClient` throwing gives `unavailable` with a fixed message.
  A failed fetch keeps its `kind` as `code` and its `message`. `cause` is never logged or returned.
- An error of the cache propagates: it is a fault of this server, not of LINE, and becomes `internal_error`.
- `read` maps `cache.getMessages(ownerMid, source_id, sinceMs, untilMs)`: it keeps content type 0 with a non-empty text,
  and sets `imported` when the id starts with `export-`.

`BankToolDeps<P>` gains `createSourcePort(principal: P): SourcePort`. The composed server builds it from the shared cache,
`authProvider.resolveCredentials` (null gives a null client) and the request-client factory. The factory of
`@raidenyn/line-mcp`, and its wrapper in `packages/server/src/request-client.ts`, get a narrower return type,
`LineReadRequestClient extends RequestLineClient { api: LineReadClient }`;
at run time it already returns that client, and existing fakes of `RequestLineClient` stay valid.

Alternative: give the ledger tools the `MessageReader` they have today. Rejected: it always fetches from the newest cached
message and hides errors.

### Refresh

`refreshSources({ store, port, templates, regex, now?, log? }, owner, sources)` returns, in the order of `sources`,
`{ provider, source_id, last_caught_up_at, error, failed_reads }`.

```
1 fetch     for each source, one after the other: port.catchUp(source, null)
2 plan      for each source: port.read(source, {}) minus recorded ids  -> never-tried, oldest first
            then up to 5 recorded failures, least recently tried first  -> retries, text from the record
            each: matchTemplate -> facts | none | failed
3 publish   one BEGIN IMMEDIATE transaction for all sources
4 report    results; stderr lines
```

- **Fetch.** A failed source keeps its `last_caught_up_at` and still goes through steps 2 and 3.
- **Templates.** Loaded once per source per refresh; `filterByTime` with the message's creation time picks the candidates.
  When a source's template file cannot be loaded, nothing of that source is read or recorded in this refresh, the other
  sources go on, and stderr gets one line. Recording its messages as unread would lose them.
- **Failed read.** A `RegexExecutionError` counts as failed, except code `closed`: that is the server stopping, and it
  propagates before anything is written. Any other error propagates too. Five failures in a row end the reading of that
  source, never-tried and retries together; messages not reached stay unrecorded and are never-tried next time.
- **Publish.** Outcomes of all sources are sorted by creation time, then the position of the source, then message id, and
  applied in that order:
  - never-tried: skipped when `(source, message_id)` is recorded by now; otherwise the message row is added, with its
    transaction and a `new` change, with `read_failed_at`, or with neither;
  - retry: skipped unless the row still has `read_failed_at` and no transaction; then the transaction and its `new` change
    are added and the marker cleared, or the marker is cleared, or its time is set to now;
  - `seq` is the owner's highest `seq` plus one, computed inside the transaction;
  - `last_caught_up_at` is set for each source whose fetch succeeded. A later stored value is kept, so a slow refresh does
    not undo a faster one, unless it lies in the future (the clock was set back). `revision` and `updated_at` do not change.
- **Isolation.** The store resolves each source by `(owner, provider, source_id)`; the owner is the principal's subject.
- **Log.** One line per failed fetch (code only) and one per source with failed reads (count only), with the ledger's own
  source row id: no chat id, message text, template or `cause`.

Two overlapping refreshes are safe but may fetch twice; the single flight is a later task.

### Reading a message

`matchTemplate(regex, text, templates)` returns the first template, in saved order, whose match has `original_amount` and
`original_currency`, with its captures. `parseTransaction` calls it and keeps its behaviour. The ledger then builds the
facts:

| Fact | Rule |
|---|---|
| Amount | Commas and white space are removed, then an optional sign (`+`, `-`, `−`), then the leading decimal number is read from the string. Integer arithmetic on the digits; digits beyond the minor unit round half up on the magnitude. No leading number, or a result above `Number.MAX_SAFE_INTEGER`: no transaction, the message is recorded as unread |
| Currency | Trimmed, then the chat's alias, then uppercased when that gives three letters `A-Z` |
| Minor-unit digits | Fixed ISO 4217 table: 0 for BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF; 3 for BHD IQD JOD KWD LYD OMR TND; 4 for CLF UYW; 2 for all else |
| Direction | A sign in the captured text (`+` is `in`); else `amount_sign` (`debit` is `out`, `credit` is `in`); else `in` |
| Merchant code, account identifier | Merchant: trimmed, inner white space runs become one space. Account: trimmed. Empty becomes `null` |

Dates give `date` (`YYYY-MM-DD` in the source's effective timezone) and `occurred_at` (epoch milliseconds or `null`):

- `date_format` `DD/MM`, `DD/MM/YYYY` and `DD/MM/YYYY HH:mm` are read field by field from the start of the captured text;
  what follows is ignored. `YYYY` is exactly four digits. For the two formats with a year, a time that follows is read when it is there, with the seconds, `AM`/`PM` and
  offset of the grammar below.
- Without a format, or with another one, the whole text must match a closed grammar, with letter case ignored: a day, and
  optionally a time and an offset. White space, commas and `at` may separate the parts.
  - Day: `YYYY-MM-DD`, `YYYY/MM/DD`, `D Mon [YYYY]`, `D-Mon-YYYY` or `Mon D[, YYYY]`, with an English month name, short or
    full, and an optional English weekday in front. Next to a month name the year may have two digits, `26` for 2026: the
    shipped CardX preset captures `9 Jun 26`.
  - Time: `HH:mm[:ss[.fff]]`, optionally with `AM` or `PM`, after the day and separated by white space, a comma, `at` or `T`.
  - Offset: `Z`, `UTC`, `GMT` or `[UTC|GMT]±H[H][[:]mm]`, directly after the time, with or without white space, up to 14
    hours. With a `date_format`, a time followed by the start of an offset that cannot be read makes the whole date
    unreadable: an offset is never dropped.
  - Anything else cannot be read. That includes a slash date such as `05/11/2026`, whose field order only a `date_format`
    can tell, and a named zone such as `EST`.
- A day more than 366 days from the message's day counts as not read: it is a Buddhist-era year (`2569`) or a mistake.
- The fields must form a real day and time; nothing rolls over (`30 Feb` cannot be read). A date without a year is tried
  in the message's year and the years before and after; of the real days the one nearest to the message's day is taken.
- With an offset, `occurred_at` is that instant and `date` its day in the source's timezone. With a time and no offset,
  the text is wall-clock time in the source's timezone: in a gap of the clock change it moves by the gap, and of two
  equal times always the same one is taken. Without a time, `occurred_at` is `null`.
- No captured date, or one that cannot be read: `occurred_at` is the message's creation time and `date` its day in the
  source's timezone.

The fallback is a good answer: a bank writes its message within moments of the transaction. A wrong date stored without a
sign is worse than the message's own time.

Alternatives: store what `parseTransaction` returns; rejected in `brainstorm.md`, because it puts floats and shifted dates
in a frozen table. Parse free text with `new Date(text)`; rejected after a probe on Node 26: it turns `30 Feb` into 2
March, gives a text without a year the year 2001, reads `05/11/2026` month first and depends on the process timezone.

### Schema step 2

```sql
CREATE TABLE ledger_transactions (
  id TEXT PRIMARY KEY,                       -- random UUID
  owner TEXT NOT NULL,
  source INTEGER NOT NULL REFERENCES ledger_sources(id),
  seq INTEGER NOT NULL,                      -- per owner, review order
  first_seen_at INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  date TEXT NOT NULL,
  occurred_at INTEGER NULL,
  account_identifier TEXT NULL,
  merchant_code TEXT NULL,
  state TEXT NOT NULL CHECK (state IN ('auto', 'suggested', 'unidentified', 'checked')),
  category_id INTEGER NULL,
  reversal INTEGER NOT NULL DEFAULT 0 CHECK (reversal IN (0, 1)),
  refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1)),
  duplicate_of TEXT NULL REFERENCES ledger_transactions(id),
  UNIQUE (owner, seq)
);
CREATE INDEX ledger_transactions_owner_source ON ledger_transactions (owner, source, date);

CREATE TABLE ledger_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  source INTEGER NOT NULL REFERENCES ledger_sources(id),
  message_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  imported INTEGER NOT NULL CHECK (imported IN (0, 1)),
  transaction_id TEXT NULL UNIQUE REFERENCES ledger_transactions(id),
  read_failed_at INTEGER NULL,
  first_seen_at INTEGER NOT NULL,
  UNIQUE (source, message_id),
  CHECK (transaction_id IS NULL OR read_failed_at IS NULL)
);
CREATE INDEX ledger_messages_read_failed ON ledger_messages (source, read_failed_at) WHERE read_failed_at IS NOT NULL;

CREATE TABLE ledger_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  old_values TEXT NULL,
  new_values TEXT NULL
);
CREATE INDEX ledger_changes_transaction ON ledger_changes (transaction_id);
```

- `source` belongs to one owner, so `UNIQUE (source, message_id)` is per owner.
- `category_id` has no foreign key: its table comes with M2, and SQLite refuses writes against a missing parent table.
- `kind` has no `CHECK`: later tasks add kinds, and SQLite cannot change a constraint without rebuilding the table. This
  change writes only `new`, with `new_values` holding the stored facts and the state as JSON.
- Every transaction is stored as `unidentified` with no category and no mark (assumption Initial state).

### `ledger_status`

It reads the owner's sources first, so an owner without setup gets `setup_required` and no fetch. It refreshes all of
them, reads them again and adds to each `transactions: { open, needs_review }`:

- open: `state <> 'checked'`;
- needs review: open, `date >= review_from` of the source, and `duplicate_of IS NULL`.

`last_error` stays `null`: this change neither stores nor reports a failed catch-up.

### Guides

`manage_templates.md` lists the date forms the ledger reads, because template authors need them; the older tools read
dates as before, and the guide says so. `manage_accounts.md` puts saving the templates before the first `ledger_status`,
because a message that no template reads is not read again, and says who sets `last_caught_up_at`. `ledger_status.md` describes the refresh, the counts and what a failed fetch means.

### Proof

- Acceptance criteria 1, 2 and 5 are tests in `packages/bank-mcp`; criterion 1 also is a smoke scenario on a new chat of
  the LINE mock, which reads the ids from `bank.db`, because no tool lists transactions yet.
- Criterion 3 injects the failure with an SQLite trigger that raises in the middle of the write; production code gets no
  test seam.
- Criterion 4 extends the two-principal pattern of `packages/server/src/ledger-isolation.test.ts`.
- The composed smoke scenario pins LINE route counts; they rise, because `ledger_status` now fetches.

## Risks / Trade-offs

- [The first `ledger_status` of a long chat walks the whole history] → same cost as the first call of the existing
  reader; the walk is capped, and a truncated walk is `unavailable` instead of a silent gap.
- [Every refresh reads all cached messages of a source] → one indexed query; the RFC leaves a cheaper compare to a later task.
- [A broken template slows the ingest of its chat to five messages per refresh] → never-tried messages always advance,
  stderr names the count, and a fixed template reads the rest at once.
- [A currency missing from the digits table is stored with two digits] → the table follows ISO 4217; unknown codes are
  rare aliases.
- [The tables are frozen once M1 ships] → no release happens before the end of M4; until then a later step can still correct them.

## Migration Plan

Opening the ledger applies step 2; it only adds tables. An older build ignores them. There is nothing to back-fill: the
first refresh ingests what the cache holds. Rollback is the previous build.

## Open Questions

None.
