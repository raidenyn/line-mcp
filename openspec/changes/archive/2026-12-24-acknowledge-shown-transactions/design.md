## Context

Merchants give open transactions a category (`auto`), and answers check them one by one. The decisions, constraints and
rejected alternatives are in `brainstorm.md`; this file adds the contract of the token and the call. All paths are under
`packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- One call that checks exactly the `auto` rows the owner was shown, with the answers for other rows, stored whole or not at all.
- A changed page is always noticed, and the agent learns which page to read again.

**Non-Goals:**
- Storing tokens, a review position or a report.
- Acknowledging without a token, or a list in date order.
- `corrections` and `duplicates` (keys 18 and 19).

## Decisions

### The token

`ack_token` is the base64url text of the JSON list `[filter, from, to, first, last, fingerprint, check]`:

| Part | Content |
| --- | --- |
| `filter` | the filter as `parseFilter` returns it |
| `from`, `to` | the resolved days of the page, `null` without a bound |
| `first`, `last` | `seq` of the first and last row of the page |
| `fingerprint` | `queryHash` over the `auto` rows, in their order |
| `check` | `queryHash` over the owner and the parts before it |

Per `auto` row the fingerprint holds: id, amount, currency, direction, date, instant, account identifier, merchant code,
base amount, rate, names of merchant and category, and the reversal and refunded marks. Tags, the message text, account
names and possible duplicates are not frozen by an acknowledgement and are not in it. A changed tag makes a page stale only when
the filter of the page names tags and an `auto` row no longer matches it, or another one does now.

A page has the field when it has at least one row, the filter has `needs_review: true` or `state: "open"`, the order is
`ingest` and no `transaction_ids` are given. Otherwise the answer has no `ack_token`.

The token is made from the very rows that the answer shows, with no `await` between reading and encoding them.

### Reading a token

`parseAcknowledge(value, owner)` decodes each text, checks the shape, passes the filter through `parseFilter` and encodes
the result again: only a text equal to its own encoding for this owner is a token. This one comparison finds a damaged
text, another spelling, a filter that no review list has and the token of another owner. The check is no signature: a
caller can compute a valid token, but it selects only rows of the caller, who can check each of them by an answer too.

### Order within a call

1. The arguments are checked without the ledger: `answers`, `tags`, `acknowledge`.
2. The replay of an idempotency key, the setup, `expected_revision`.
3. The answers are planned on the stored state, then the entries of `tags`, then the pages are selected again and compared.
4. The answers are written. Then each `auto` row of the pages that is still open becomes `checked`: an answered one is not
   open any more, so the answer wins. Then the tags are applied.
5. The classification revision rises by 1 when an answer, an acknowledged row or a tag changed something.

A page is selected again by `resolveFilter` with the days of the token and `listTransactions` with `after: [first - 1]` and
the new bound `until: last`. `limit` is `last - first + 1`, so no row of the range is cut off. A row stored later has a
higher `seq` than every row shown before it, so it is on no page read earlier.

### Result

`{ checked, changed, open, open_on_pages?, tags?, classification_revision }`. `checked` counts answered and acknowledged
transactions. `open_on_pages` is there only with `acknowledge`: the distinct rows of the acknowledged pages, as selected in
step 3, that are open after the call and no marked duplicate. Each acknowledged row gets one trace entry set by `owner`.

### Refusals

| Refusal | Code | Details |
| --- | --- | --- |
| none of `answers`, `acknowledge` and `tags` | `invalid_argument` | `field: "answers"` |
| `acknowledge` is no list or empty | `invalid_argument` | `field: "acknowledge"` |
| damaged, of another owner, no token at all | `invalid_argument` | `field: "acknowledge[<i>]"` |
| a token that an entry before it repeats | `invalid_argument` | `field: "acknowledge[<i>]"` of the later one |
| the `auto` rows are not the ones shown, or a name in the filter is gone | `conflict` | `field: "acknowledge"`, `stale_tokens: [{ field: "acknowledge[<i>]", ack_token }]`, every stale one; with an `action` |

The first three are found before the setup is checked, like other argument errors.

### Store and tools

- `ledger/acknowledge.ts`: `ShownPage`, `Acknowledged`, `ACKNOWLEDGE_SCHEMA`, `isReviewList`, `fingerprint`, `encodeAckToken`, `parseAcknowledge`. It imports the types of the store only.
- `LedgerStore.listTransactions` gets `until` in its query and returns `range`, the first and last `seq` of the page.
- `LedgerStore.classify` gets `acknowledge` in its request; `planAcknowledge` and `shownAgain` are private.
- The descriptions of both tools say what a token is for, and that merchants come first.

### Tests

- New `tools/acknowledge.test.ts`: every acceptance criterion through the tools, with a clock, a rate and messages that the test changes, and two owners. Every refusal compares all tables that a call may touch.
- New `ledger/acknowledge.test.ts`: each frozen field changes the fingerprint, and nothing else does.
- `tests/smoke/mock-line-smoke.test.ts`: a token of the compiled server is refused after its merchant was deleted.

## Risks / Trade-offs

- [An agent alters a long token] → the check part finds it, and the refusal names the entry. A token of a usual list has about 110 characters.
- [An agent sends tokens of pages it did not show] → the descriptions and the guide forbid it; the server cannot know.
- [A rate that arrives or a renamed category makes pages stale although nothing important changed] → required for the rate by the task; the agent reads only the named pages again.
- [Reading pages again runs the full list query] → 20,000 rows in 1.2 s in the prototype.

## Migration Plan

No schema step and no stored data. A rollback needs nothing. No release is dispatched before the end of M4.

## Open Questions

None.
