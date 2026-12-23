## Context

Categories, merchants and answers exist; the filter field `tags` is declared and matches nothing yet. The decisions,
constraints and rejected alternatives are in `brainstorm.md`; this file adds the contract of the calls and how the parts
work together. All paths are under `packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- One call that tags exactly what the list returns for a filter, whatever its size.
- A call with answers and tags that is stored whole or not at all.
- Tags that leave the classification, the trace and the totals untouched.

**Non-Goals:**
- Automatic tagging, kinds of tags, totals per tag, creating a tag while tagging.
- `acknowledge`, `corrections`, `duplicates` (keys 16, 18, 19).

## Decisions

### Tags in `manage_categories`

| Action | Arguments | Result |
| --- | --- | --- |
| `add_tag` | `name`, write keys | `{ tag }` |
| `list_tags` | `limit`, `cursor` | `{ tags, next_cursor }` |
| `rename_tag` | `name`, `new_name`, write keys | `{ tag }` |
| `delete_tag` | `name`, write keys | `{ deleted }` |

A tag is `{ name, revision, created_at, updated_at }`. Everything else is as for a category: names (`parseText`, `labelKey`),
`expected_revision` (of the settings for `add_tag`, else of the tag), the order of the list, `conflict` with `details.tag`
for a taken name, `not_found` with `details: { field: "name", value }`. `uncategorised` is refused as a new name. A tag
that a transaction carries is `conflict` with `details.uses.transactions` on deletion. No tag is built in.

### Request and result of `classify_transactions`

| Argument | Shape |
| --- | --- |
| `answers` | as today, now optional |
| `tags` | optional, at least one `{ add?, remove?, transaction_ids? or filter? }` |

At least one of the two is given. In an entry of `tags`:

- `add` and `remove` are lists of at least one tag name; one of them or both. Names are compared by `labelKey`: a repeated one counts once, and no tag may be in both lists.
- Exactly one of `transaction_ids`, a list of at least one id, and `filter`, an object as in `list_transactions`. `{}` matches every transaction.
- No list has a count limit of its own, so `parseTagEntries` does not use `optionalTexts`, which allows 100 entries.

The result gets `tags: [{ matched, changed }]`, in the order of the entries, only when the call has `tags`. `matched` is the
number of transactions named or matched, `changed` those of them that got or lost at least one tag by the entry. `checked`,
`changed` and `open` keep their meaning and are about answers.

### Order within a call

1. The arguments are checked, `answers` before `tags`, without the store.
2. The replay of an idempotency key, the setup, `expected_revision`.
3. The answers are planned on the stored state, then the entries of `tags`: names to tag ids, then ids checked or the filter resolved to transaction ids.
4. The answers are written, then the entries of `tags` in their order, within one entry `remove` before `add`.
5. The limit of 20 tags is checked on the result. A refusal rolls everything back.
6. The classification revision rises by 1 when an answer or an entry changed something.

So a filter never sees an answer or another entry of the same call, and a later entry wins over an earlier one. Changes
are counted per entry as it is applied: two entries that cancel each other out both count, and the revision rises.

### Refusals of `tags`

| Refusal | Code | Details |
| --- | --- | --- |
| neither `answers` nor `tags` | `invalid_argument` | `field: "answers"` |
| `tags` is no list or empty | `invalid_argument` | `field: "tags"` |
| an entry that is no object, has nothing to add or remove, or has both or neither of `transaction_ids` and `filter` | `invalid_argument` | `field: "tags[<i>]"` |
| an unknown field; a list that is empty or holds no text | `invalid_argument` | `field: "tags[<i>].<name>"` |
| the same tag in `add` and `remove` | `invalid_argument` | `field: "tags[<i>].remove"` |
| a transaction twice in one entry | `invalid_argument` | `field: "tags[<i>].transaction_ids"` |
| a filter that `list_transactions` refuses | as there | `field: "tags[<i>].filter.<name>"`; an unknown source has no `field`, only `provider` and `source_id`, as there |
| an unknown tag | `not_found` | `field: "tags[<i>].add"` or `.remove`, `value` |
| an unknown transaction | `not_found` | `transaction_id` |
| more than 20 tags on a transaction after the call | `conflict` | `field: "tags"`, `limit`, `transactions` (how many) |

`atField(place, check)` in `ledger/errors.ts` puts the place before the field of a refusal that has one and keeps its
code, action and other details, so `parseFilter` and `resolveFilter` stay as the list uses them.

### Store

- `LedgerStore.classify(owner, { answers, tags }, keys)` takes one request object, to which later arguments are added.
- `planTags` turns an entry into `{ ids, add, remove }`. For a filter it calls `resolveFilter` and `matchingIds`, which selects `t.id` with the conditions of `matching`, as the page and the unvalued remainder do.
- `applyTags` writes with `DELETE … RETURNING` and `INSERT OR IGNORE … RETURNING`; the distinct transactions returned are `changed`. The limit is one query over the owner's tagged transactions.
- `ledger/tags.ts` holds the types, `TAGS_MAX`, `TAGS_SCHEMA` and `parseTagEntries`, as `ledger/answers.ts` does for answers. `TAGS_SCHEMA` holds the `FILTER_SCHEMA` of the list.
- Neither `traceClassification` nor `logChange` is called.

### Schema step 11

- `ledger_tags(id, owner, name, name_key, revision, created_at, updated_at)`, unique per owner and `name_key`; `AUTOINCREMENT`, so an id is never used again.
- `ledger_transaction_tags(owner, transaction_id, tag_id)`, primary key `(transaction_id, tag_id)`, index on `tag_id`.

A rename touches `ledger_tags` only and shows on every row.

### List and filter

`ResolvedFilter` gets `tags: number[] | null`, resolved before the fetch like the merchants. `filterConditions` adds an
`EXISTS` over `ledger_transaction_tags`, so it works in every query over `t`. `comparedFilter` compares tag names by
`labelKey`, so a cursor survives another spelling. A row gets `tags` after `refunded`, a list of names in the order in
which the owner added the tags, by a subquery like that of `possible_duplicates`.

### Tests

- `tools/classify-transactions.test.ts`: the filter against the pages of the list, tags on every state, the order within a call, a bad entry beside answers, the limit, write keys, the tag filter, a tag in use, two owners. Every refusal compares all tables that the call may touch.
- `tools/ledger-tools.test.ts`: the four actions. `ledger/ledger-store.test.ts`: step 11. `contracts.test.ts`: the actions, the list, the tables.
- `packages/server/src/legacy-categories.test.ts` and `tests/smoke/mock-line-smoke.test.ts`: tags on the composed and on the compiled server.

## Risks / Trade-offs

- [The list fetches new messages first and the tagging call does not, so a message that arrived in between is not tagged] → the guide says to list first; the call works on stored data, as the contract says. Repeating the call adds the tag to what is new.
- [`filter: {}` tags everything] → it has to be written; a missing filter is refused, and unknown fields are too. The numbers in the result show the reach.
- [The ids of all matches are held in memory] → 20,000 transactions with 20 tags each took 7 s in the prototype; usual calls have a few tags.
- [A tag change raises the revision, so an agent with an old `expected_revision` gets a `conflict`] → as the contract Classification revision says.
- [`tools/list` grows by a second copy of the filter schema] → accepted, so that a client that loads only this tool can build a filter.

## Migration Plan

Step 11 runs at the first start, in one transaction with its record; a failure leaves the file as it was. A rollback needs
nothing: the released code has no ledger. No release is dispatched before the end of M4.

## Open Questions

None.
