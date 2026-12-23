## Context

Task [#135](https://github.com/raidenyn/line-mcp/issues/135). `brainstorm.md` holds the decisions, the evidence and the
constraints; this file adds the contracts and the exact rules.

Current state (`7f74d8f`): `refreshSources(deps, owner, sources)` fetches the sources one after another without a limit,
compares, and publishes in one transaction. It is stateless, so two calls fetch the same source twice.

## Goals / Non-Goals

**Goals:** a bounded wait, one fetch per source, a stored and shown failure, an hourly refresh, a safe stop.

**Non-Goals:** a schema step; the re-request of a range; a faster compare; any change in `line-client` or `line-mcp`.

## Decisions

### The refresher

`ledger/refresh.ts` exports one class, created once per server:

```ts
class LedgerRefresher {
  constructor(options: { store; openPort(owner: string): SourcePort; templates; regex; log? })
  refresh(owner, sources, waitMs: number | null = FETCH_WAIT_MS): Promise<SourceRefresh[]>  // SourceRefresh as today
  start(intervalMs: number): void   // the timer
  close(): Promise<void>            // ends timer and fetches, waits for everything running; safe to repeat
}
FETCH_WAIT_MS = 15_000; FETCH_LIMIT_MS = 600_000; normalizeRefreshIntervalMs(value?: number): number
```

`BankToolDeps.createSourcePort` goes and `refresher` comes; `ledger_status` and `list_transactions` call
`deps.refresher.refresh(owner, sources)`. The server builds the port from the owner alone, because the timer has no request.

### A fetch

- Running fetches are kept by owner and source. A refresh that needs a source joins the running fetch, else starts one.
- A fetch of an owner starts when that owner's fetch before it has ended or has run for `FETCH_STAGGER_MS` (5 s), so a slow chat
  does not make the others look failed. A token refresh, the first thing a fetch may do, is over or still shared by then.
  Fetches of different owners are independent.
- A late result is read with the source as it is when the fetch ends, not when it started.
- Each fetch has the limit `FETCH_LIMIT_MS`, counted from its own start, and the refresher's stop signal:
  `SourcePort.catchUp(source, deadlineMs, signal?)`. The LINE adapter combines both into one abort signal.
- A fetch counts the refreshes that still wait for it. When it ends and the count is zero, it runs compare and publish for
  its source itself. The deadline timer lowers the count in the same step in which it fires, so no result is lost between the two.
- A port that throws (the cache cannot be written) rejects every waiting refresh (`internal_error`, as now). When none waits, the failure is logged by its kind and stored as `unavailable`, "The fetched messages could not be stored". The next fetch starts normally.

### A refresh

1. Join or start the fetches; wait for all of them or `waitMs`, whichever is first. The deadline covers all sources together.
2. A source whose fetch has not ended counts as failed: `unavailable`, "LINE did not answer in time; ask again later".
3. Read what the cache holds and publish, as today, for every source, failed or not.

### Last error

`publishRefresh(owner, caughtUp, outcomes, errors = [])`, `errors` holding `{ source, error }` with `null` to clear. In the
refresh's one transaction each gets `last_error = NULL` or `{ code, message, at }` with the store's clock. `revision` and `updated_at` stay.

News of a source can be published out of order: the compares of one owner run one after the other, so an older fetch's result can queue behind newer news. Each fetch gets a rising number, its deadline an even and its end
the next odd one. The refresher keeps the number last published per source and drops older entries of `errors`.
`caughtUp` always holds every success: the store never sets the time back. A restart loses the numbers, but also every running fetch.

`fetchError()` in `ledger/errors.ts` is the one mapping: `session_expired` → `line_session_expired`, `unavailable` stays.

### Answers

`list_transactions` adds, only when at least one source of the query failed in this refresh:

```json
"incomplete": [{ "provider": "line", "source_id": "…", "last_caught_up_at": 1780643160000,
  "error": { "code": "unavailable", "message": "…" }, "message": "The transaction list may not be full: …" }]
```

The message has a second wording for a source that was never caught up, whose `last_caught_up_at` is `null`.

`ledger_status` needs no new field: its sources already carry `last_error`.

### Timer

`setInterval`; a run refreshes every owner in `store.owners()` with `waitMs = null`, and an interval that passes during a
run starts none. A failing owner is logged by the error's class name and does not stop the others. `cli.ts` is the only
reader of `BANK_REFRESH_INTERVAL_MS`; `createServer` takes `bankRefreshIntervalMs` and `normalizeRefreshIntervalMs` holds it in bounds.

### Stop

`server.stop()`: refresher, sync loop, HTTP, regex executor, stores. `close()` aborts the fetches, so a waiting tool call
answers at once, and waits for all running work. A result of an ended fetch is not stored. A tool call that arrives
between `close()` and the end of HTTP starts no fetch and still answers from the ledger; HTTP waits for it.

### Proof

- Criterion 1: `tests/smoke/mock-line-smoke.test.ts`, with a TCP gate that resets connections while LINE is down.
- Criterion 2: the same scenario imports an export during the outage.
- Criterion 3: `ledger/refresher.test.ts` with fake timers.
- Criterion 4: `packages/server/src/startup.test.ts`: a refresh after the interval, and the order of closing.

## Risks / Trade-offs

- [The first call for a long chat answers with an empty list after 15 seconds] → the entry says that the source was never read to the end and to ask again; the next call has the rows.
- [LINE hangs for an owner with many sources] → their fetches start five seconds apart and each ends after 10 minutes; every call
  still answers at its deadline.
- [The hourly fetch and the daily sync can meet at one account] → as tool calls and the sync can today; the token refresh is shared while it runs.
- [Hourly fetches could displace or annoy the LINE session] → an accepted assumption of the RFC, checked by the owner in the closing task.
- [A stop abandons a LINE token refresh that a fetch has just started, so a rotated token may not be saved and the owner may have to sign in again] → accepted: the window is the seconds of that one request, and `line-client` is out of scope. Whether LINE rejects the old token is not known.

## Migration Plan

No schema or data change. Rollback is the previous build; it ignores a stored `last_error` except for showing it.

## Open Questions

None.
