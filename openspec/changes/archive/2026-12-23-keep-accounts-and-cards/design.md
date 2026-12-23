## Context

Task [#138](https://github.com/raidenyn/line-mcp/issues/138). `brainstorm.md` holds the decisions, the evidence and the
constraints; this file adds the contracts and the exact rules.

Current state (`7e8c902`): a transaction stores the captured `account_identifier`. `list_transactions` declares the
filters `accounts` and `cards` and answers every name in them with `not_found`. `manage_accounts` has six actions for
sources and settings.

## Goals / Non-Goals

**Goals:** keep accounts and cards, tie transactions to them, filter by them, page their lists.

**Non-Goals:** deleting records, tags, totals, a logged change for the tie, a narrower refresh for an account filter.

## Decisions

### Modules

```
packages/bank-mcp/src/
  ledger/accounts.ts        new: LedgerAccount, LedgerCard, the row select and its mapping
  ledger/schema.ts          + step 4
  ledger/ledger-store.ts    addAccount, addCard, updateAccount, updateCard, accountPage, cardPage;
                            resolveFilter checks the ids; listTransactions reads account and card
  ledger/filter-sql.ts      ACCOUNT_JOIN and the two conditions
  ledger/filter.ts          descriptions of the two fields
  ledger/validation.ts      parseText is exported
  tools/manage-accounts.ts  six actions
  tools/paging.ts           planAccountPage
  tools/list-transactions.ts  account and card on the row
```

### Schema step 4

Table `ledger_accounts`: `seq` (autoincrement, list order), `id` (random UUID, unique), `owner`, `source` (references
`ledger_sources`), `parent` (references `ledger_accounts.id`; `NULL` for an account, the account's id for a card),
`name`, `identifier` (nullable), `revision`, `created_at`, `updated_at`, and `UNIQUE (source, identifier)`.

A source row belongs to one owner, so the unique key is per owner too, and its index serves the join. SQLite cannot check
the depth or that parent and card share a source; the store does, inside the write's transaction.

### Actions of `manage_accounts`

| Action | Required | Optional | Result |
|---|---|---|---|
| `add_account` | `provider`, `source_id`, `name` | `identifier`, write keys | `{ account }` |
| `list_accounts` | — | `provider` with `source_id`, `limit`, `cursor` | `{ accounts, next_cursor }` |
| `update_account` | `account_id`, one of `name`, `identifier` | write keys | `{ account }` |
| `add_card` | `account_id`, `name`, `identifier` | write keys | `{ card }` |
| `list_cards` | — | `account_id`, `limit`, `cursor` | `{ cards, next_cursor }` |
| `update_card` | `card_id`, one of `name`, `identifier`, `account_id` | write keys | `{ card }` |

- `account`: `{ id, provider, source_id, name, identifier, revision, created_at, updated_at }`. `card`: the same and `account_id`.
- `provider` and `source_id` are checked as in the source actions; one without the other is `invalid_argument` for
  `list_accounts` too. `name`, `identifier`, `account_id` and `card_id` are texts of 1 to 200 characters after outer white space is removed, as for the
  captured identifier. `identifier: null` is allowed on an update only.
- Before the first source every one of these actions answers `setup_required`.
- Write keys work as for sources. `expected_revision` is compared with the record's revision on an update and with the
  settings' revision on an add. An update that changes nothing leaves the revision.
- Order of checks inside an add: stored answer of the key, `setup_required`, `expected_revision` against the settings, the
  source or account (`not_found`, then its kind), the identifier (`conflict`).
- Order inside an update: stored answer of the key, `setup_required`, the record (`not_found`, then its kind),
  `expected_revision`, for a card the target account (`not_found`, its kind, its source), the identifier (`conflict`).

Refusals:

| Case | Answer |
|---|---|
| An id or source this owner does not have | `not_found`, the same for another owner's and nobody's |
| `account_id` names an own card (add, list or move under it) | `invalid_argument`, `details.field: account_id` |
| `card_id` names an own account | `invalid_argument`, `details.field: card_id` |
| A card moved to an account of another source | `invalid_argument`, `details.field: account_id` |
| The identifier belongs to another record of the source | `conflict`, the holder in `details.account` or `details.card` |

### Lists

Both lists come in the order the records were added, by `seq`, with `limit` and `cursor` as in the source lists. The
cursor's list name is `accounts` or `cards`, its query fingerprint the `source_id` or `account_id` given, so a cursor
of another list or another narrowing is `invalid_argument`.

### Tie and filters

`ACCOUNT_JOIN` ties a transaction `t` to the record `a` with `a.source = t.source AND a.identifier = t.account_identifier`
(SQLite's binary comparison, so exact), and to `p`, the parent of `a`. The unique key makes it at most one row, so the
join never repeats a transaction.

- Row: `account` is `{ id, name }` of `p`, else of `a`; `card` is `{ id, name }` of `a` when `a` has a parent. Each is
  `null` otherwise. `account_identifier` stays on the row.
- Filter `accounts`: `COALESCE(a.parent, a.id)` is in the list. Filter `cards`: `a` has a parent and `a.id` is in the list.
  Both given: both must match, as for every field.
- `resolveFilter` checks every id before any fetch: `not_found` with `details.field` and `details.value`, or
  `invalid_argument` for an own id of the other kind.
- Neither filter narrows the sources that are refreshed and reported; only `sources` does.
- Later users of `filterConditions` (tagging, figures) add the same join; its comment says so.

### Documentation

Both overview guides change: the composed server serves the one of `packages/server`. The guides say where to find an identifier (`account_identifier` in `list_transactions`), how matching works, how to move
an identifier, and that records cannot be deleted.

## Risks / Trade-offs

- [An owner's change of an identifier or a card's account moves old rows to another account without a log entry] → it is
  the owner's own change, which the RFC's Repeatable reads allows; the guide says it.
- [A row can leave an account filter between two pages when the owner changes an identifier meanwhile] → the same holds
  for every filter; in ingest order no row is repeated.
- [A chat whose templates capture no `account` can tie nothing] → the guide says so; templates are unchanged here.
- [A record added by mistake stays] → it can be renamed and its identifier cleared; deletion can be added later.

## Migration Plan

Step 4 only adds a table, applied when the ledger opens. The previous version ignores the table, so going back needs nothing.

## Open Questions

None.
