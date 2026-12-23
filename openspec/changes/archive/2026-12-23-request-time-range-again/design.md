## Context

Task [#139](https://github.com/raidenyn/line-mcp/issues/139). `brainstorm.md` holds the decisions, the evidence and the
constraints; this file adds the contracts and the exact rules. All paths are in `packages/bank-mcp/src/`.

Current state (`eba5c1c`): `LedgerRefresher.refresh` fetches from the last catch-up, compares, asks for the rates it needs and publishes. A fetch outlives its
call and is shared by owner and source. Fetches of one owner start one after another, five seconds apart at most.

## Goals / Non-Goals

**Goals:** fetch any range again; a result of its own; a mark that makes what was found eligible for review.

**Non-Goals:** a fetch state on disk; a faster walk in `line-client`; any change of what a catch-up stores or shows.

## Decisions

### Source port

```ts
export type RangeResult =
  | { ok: true; messages: SourceMessage[]; reachedStart: boolean }
  | { ok: false; error: SourceError };
fetchRange(source: SourceRef, sinceMs: number, untilMs: number, deadlineMs: number | null, signal?: AbortSignal): Promise<RangeResult>;
```

The LINE adapter shares one private function between `catchUp` and `fetchRange`: client, deadline and stop signal,
`fetchMessageRange` with `rejectTruncated: true`, error mapping. `reachedStart` is `coverage === 'complete'`; for `history_end` it is `false`.

### The re-request

```ts
interface TimeRange { sinceMs: number; untilMs: number }
type RangeRequestResult =
  | { ok: true; messagesFound: number; transactionsAdded: number; reachedStart: boolean }
  | { ok: false; error: SourceError };
LedgerRefresher.requestRange(owner, source, range, waitMs = FETCH_WAIT_MS): Promise<RangeRequestResult | null>  // null: still running
ANSWER_KEEP_MS = 600_000
```

1. A call joins the re-request with the same owner, source and bounds, else starts one.
2. A re-request notes the owner's last transaction number (`afterSeq`), fetches, then compares the source, asks for rates as every refresh does, and publishes with what it found.
   After a failed fetch it still compares, and logs `ledger source <n>: re-request failed (<code>)`.
3. A call that gets the result, or the exception, removes the re-request, so the next same call fetches again. A result that
   nobody took is dropped `ANSWER_KEEP_MS` after the end. That timer does not keep the process alive.
4. An exception reaches the waiting calls (`internal_error`); when none waits it is logged by its kind and thrown to the next same call.

It is part of the refresher's running work, so `close()` ends its fetch and waits for its publish.

### Order of fetches

- **Range against range:** one range of an owner is fetched at a time; the others wait. The ten-minute limit (`FETCH_LIMIT_MS`)
  counts from its first attempt, after any wait for a catch-up that was already there; later waits and attempts count against it.
- **Catch-up running or queued for the source:** the range waits until it has ended.
- **Range running or queued, and a catch-up of the source is wanted:** the catch-up stops it at once and starts after it has ended. The
  range then waits for the catch-up and starts again from the beginning, with what is left of its limit.
- Each attempt takes a place in the owner's fetch queue like a catch-up, for the reason the queue exists: two clients must not
  use an old refresh token. A catch-up of another chat is therefore delayed by at most five seconds.

A stopped attempt with time left is repeated; one stopped by `close()` or out of time is the result `unavailable`.

### Found messages

Schema step 6:

```sql
CREATE TABLE ledger_found_messages (
  owner TEXT NOT NULL,
  source INTEGER NOT NULL REFERENCES ledger_sources(id),
  message_id TEXT NOT NULL,
  after_seq INTEGER NOT NULL,   -- the owner's last transaction when the re-request started
  PRIMARY KEY (source, message_id)
);
```

`publishRefresh(owner, caughtUp, outcomes, errors, rates, sources, found?: { source, ids, afterSeq }): number`. In the refresh's one transaction, after the
outcomes, it inserts every found id with `after_seq = afterSeq` (`INSERT OR IGNORE`: the earliest find of a message stays), and returns how
many found ids have a transaction with `seq > afterSeq` (0 without `found`). A transaction counts as found when its message is in the
table and `t.seq > after_seq`, checked when it is read. Consequences:

- A transaction stored before the re-request never counts, also when its imported message gets LINE's id, now or in a later compare.
- One that an overlapping refresh stored meanwhile counts.
- A transaction made later from a found message counts, also when the message was not recorded at the time.

`NEEDS_REVIEW = (OPEN AND (t.date >= s.review_from OR FOUND) AND t.duplicate_of IS NULL)`, `FOUND` being an `EXISTS` over
`ledger_messages` and `ledger_found_messages` with `t.seq > after_seq`. The list row, the filter and the counts all use this expression already.

### The action

`request_range` takes `provider`, `source_id`, `date_from`, `date_to`, all required, and nothing else. Checks come in this order:
arguments (`invalid_argument`), setup (`setup_required`), source (`not_found`); none of these fetches. `date_to` before `date_from` is
`invalid_argument` with `details.field: date_to`.

Bounds, in the owner's timezone: from the first instant of `date_from` to the last millisecond of `date_to`, neither before 0, and the
end never before the start: LINE's read refuses both, and a range before 1970 would give them (`startOfDay` never goes below 1970).

```json
{ "range": { "provider": "line", "source_id": "…", "date_from": "2026-01-01", "date_to": "2026-01-31", "timezone": "Asia/Bangkok",
  "status": "done", "messages_found": 3, "transactions_added": 2, "reached_start": true } }
```

`failed` has `error: { code, message }` from `fetchError()` instead of the last three fields; `running` has a `message` that tells the agent to
repeat the call. `messages_found` counts text messages, the only ones the ledger knows.

### Proof

Criteria 1 to 3: `tools/ledger-tools.test.ts`, over the real LINE adapter and a fake client. Order, sharing and the overlap:
`ledger/refresher.test.ts` on a controllable clock.

## Risks / Trade-offs

- [Every range walks back from today, so an old range of a busy chat is slow] → it goes on after the call; the limit is ten minutes.
- [Frequent catch-ups keep restarting a long range] → repeating the re-request starts no catch-up, and the timer runs hourly by default. With `BANK_REFRESH_INTERVAL_MS`
  below the time of the walk, the range ends as `unavailable` after ten minutes; a longer interval or an export helps.
- [A catch-up of another chat can start up to five seconds late and miss the 15 seconds of its call] → the existing rule for any two chats;
  one range per owner keeps it at five seconds.
- [A killed server, or an exception in the compare, loses the mark between the cache write and the publish] → a rare window of one compare;
  the transactions are still stored later and state `open` lists them.
- [A walk that LINE cuts short is refused as a whole] → as in the catch-up; the answer says so and stores nothing.

## Migration Plan

Step 6 adds an empty table and reads no row. The previous build ignores it: after a rollback the found transactions are stored and only
their review eligibility is lost, until the newer build runs again.

## Open Questions

None.
