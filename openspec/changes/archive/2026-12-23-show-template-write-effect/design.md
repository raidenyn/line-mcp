## Context

Task [#141](https://github.com/raidenyn/line-mcp/issues/141). `brainstorm.md` holds the decisions, the evidence and the constraints; this file adds the contracts and the exact rules.

Current state (`dc75d31`): `tools/manage-templates.ts` saves on the first call and answers in plain text. `LedgerRefresher` (`ledger/refresh.ts`) reads the
recorded messages again when `templateRevision` changed; `LedgerStore.applyReread` compares and writes the values. `TemplateStore` has one method per kind of write, each writing the file.

## Goals / Non-Goals

**Goals:** the two calls, the effect, the refusals, the envelope for the whole tool, the guidance.

**Non-Goals:** proposals for checked transactions, a schema step, another file format, a time limit for a check, checking that a pattern has the required capture groups.

## Decisions

### Files

| File | Holds |
|---|---|
| `src/template-store.ts` | pure changes of a `TemplateSet`; `TemplateStore.save(chatMid, set)` writes a whole set |
| `src/ledger/template-check.ts` (new) | `snapshotWrite` (what a write is checked against, and its token) and `checkWrite` (the effect) |
| `src/ledger/ledger-store.ts` | `findOwnSource`, `checkedRecords`, `rereadValues`, `replayed`, public `write`, `tool` in `WriteKeys` |
| `src/ledger/refresh.ts` | `LedgerRefresher.templateEffect(owner, snapshot, options)`: runs the check so that `close()` waits for it, and keeps the last effect per owner |
| `src/tools/logged-values.ts` (new) | `toLoggedValues`, moved from `list-transactions.ts` |
| `src/tools/manage-templates.ts` | arguments, plan of each action, answers |

### Interfaces

```ts
// template-store.ts: each returns a new set; the existing file functions use them
currentPattern(pattern): string                          // the renaming of old group names, moved out of loadTemplates
withTemplate(set, template): TemplateSet                 // replaces by name, keeps place and deactivation; stores currentPattern
withTemplateActive(set, name, active): TemplateSet | null // null: no such template
withoutTemplate(set, name): TemplateSet | null
withAlias(set, alias, canonical): TemplateSet
withoutAlias(set, alias): TemplateSet | null
TemplateStore.save(chatMid, set): void                    // one atomic replacement of the file

// ledger-store.ts
interface CheckedRecord extends SourceMessage {
  transaction: { id: string; seq: number; values: LoggedValues } | null;
  unreadable: boolean;
}
findOwnSource(owner, sourceId): LedgerSource | undefined  // no setup_required, no not_found
checkedRecords(owner, source): CheckedRecord[]            // oldest first
rereadValues(owner, before: LoggedValues, read: MessageRead, base): LoggedValues | null
                                                          // null: checked, or nothing differs; applyReread uses it, after its
                                                          // own early return for a checked transaction, which stores no balance
newValues(owner, read, base): LoggedValues                // what insertTransaction stores and logs
replayed<T>(owner, keys): T | undefined
write<T>(owner, keys, work: () => T): T                   // now public
interface WriteKeys { tool?: string; ... }                // default 'manage_accounts'

// ledger/template-check.ts
interface TemplateWrite {
  action: string;
  before: TemplateSet;
  after: TemplateSet;
  written: readonly string[];  // templates this write saves or turns on, and that are active in `after`
}
interface WriteSnapshot { token: string; write: TemplateWrite; source: LedgerSource | null; base: string | null; records: CheckedRecord[] }
snapshotWrite(store, owner, chatMid, write): WriteSnapshot // synchronous
checkWrite(store, regex, owner, snapshot): Promise<TemplateEffect>
interface TemplateEffect {
  notChecked: number;
  overlaps: { messages: number; pairs: Array<{ template: string; other: string; messages: number; example: SourceMessage }> };
  failing: Array<{ template: string; messages: number; stopped: boolean }>;
  newlyRead: { count: number; examples: Array<{ template: string; message: SourceMessage; values: LoggedValues }> };
  changed: Array<{ seq: number; id: string; before: LoggedValues; after: LoggedValues }>; // all, by seq
  noLongerRead: number;
}
```

A written template is checked, hashed and saved in the form in which it is read back. `loadTemplates` renames the groups `amount` and `currency` to `original_amount` and `original_currency` where
those are missing, and only the new names give facts; without `currentPattern` in `withTemplate` the effect of such a pattern would be empty although it reads messages once saved.
The rule: after `save(chat, set)` of a set that came from these functions, `templateRevision(load(chat))` equals `templateRevision(set)`.

### Token

`token` = SHA-256, hex, of the canonical JSON of owner, `chatMid`, action, `written`, `templateRevision(before)`, `templateRevision(after)` and a hash of the record:
the source's timezone, the base currency, and each record with its message id, time, text, `unreadable`, transaction id and values.
Without a source the last part is `null`. So it changes when the arguments, the templates, the messages, the stored values or a timezone change, and does not when nothing did.
It is no secret: a confirming call works out the refusals itself.

### Check

Templates of `after` that are active and valid at the message's time (`filterByTime`) are its candidates, in saved order. A template **reads** a message when `matchTemplate` with it alone gives a match.

1. With an empty `written`, the candidates run until the first reads. Else all of them run.
2. The new reading is that of the first candidate that reads, through `readFacts`. When a candidate before it fails, the reading is unknown.
3. An overlap is a pair of a written template and any other candidate that both read the message. A pair of two written ones counts once.
4. A `RegexExecutionError` is a failure of that template, except `closed`, `busy` and `worker_failure`: those say nothing about the template and end the call as an error, with nothing kept. After `FAILURE_LIMIT` (5) failures in this check it is **stopped**: it does not run any more and counts as failing on
   every message where it is a candidate. A template whose own timezone is not valid (a file edited by hand) is stopped from the start.
5. `notChecked` counts the messages on which at least one candidate that had to run failed or was stopped.

| New reading | Record without a transaction | Record with an open transaction |
|---|---|---|
| facts | newly read, with `newValues` | changed when `rereadValues` is not `null` |
| no facts | nothing | counts as no longer read, unless `unreadable` already |
| unknown | nothing | nothing |

A checked transaction counts nowhere; M2 adds its proposals. Base amounts use the stored rates only: the check asks no provider, and a missing rate shows as `base_amount: null`.
Examples of newly read messages: the newest three of each template that reads them, templates in saved order, 15 in all.

### Flow of a write

1. Check the arguments, for `upsert` and `apply_preset` also each `currentPattern` with `regex.validate` and each timezone. `invalid`, `timeout` and `pattern_too_large` are `invalid_argument`; other executor errors are internal.
2. **Without `confirm_token`.** `idempotency_key` and `expected_revision` are `invalid_argument`.
   Load the set and plan the write, so an unknown name is `not_found` before any fetch. Without a `cursor`, and when the chat is a source of the owner, `refresher.refresh(owner, [source])`; then load and plan again.
   Take the snapshot, get the effect, answer. Without a `cursor`, a kept effect with `failing` templates is not used but worked out again: a timeout can come from a busy machine, and asking again must be able to clear it.
3. **With `confirm_token`.** `cursor` is `invalid_argument`. `limit` is allowed, has no effect and is left out of the request hash, so the arguments of the first call can be repeated as they are.
   1. `replayed(owner, keys)`: a stored answer is returned, also when the name no longer exists.
   2. Load, plan, compare `expected_revision` with the revision, take the snapshot, compare the token. Each mismatch is a `conflict`. A template or alias that is gone is one too, with reason `effect_outdated`, here and in step 4: it was there when the effect was made. An unknown preset stays `not_found`.
   3. Get the effect. An overlap, or a written template that was stopped, is a `conflict`.
   4. In `write(owner, keys, …)`, with no `await`: load, plan, compare revision and token again, `templates.save`, return the answer, which `write` records.

`write` looks for the key again, so two confirmations with one key that overlap save once. The file is replaced inside the open SQLite transaction, so a failed replacement records nothing.

`templateEffect(owner, snapshot, { retryFailed })` keeps one `{ token, effect }` per owner. A call with the same token gets it without a check, unless `retryFailed` is set and the kept effect has `failing` templates; a later effect replaces it.
The first call without a `cursor` sets `retryFailed`; pages and the confirming call do not.

### Arguments

The fields stay `chatMid`, `action`, `template`, `name`, `alias`, `canonical`, `preset_name`; new are `confirm_token`, `idempotency_key`, `expected_revision`, `limit`, `cursor`.
The input schema is permissive like that of `manage_accounts` and advertises the types; `template` advertises the JSON schema of `NamedTemplateSchema`, which the handler applies. Its unknown fields, `active` too, are dropped as today.

| Action | Needs | `written` |
|---|---|---|
| `upsert` | `chatMid`, `template` | the template, unless it stays deactivated |
| `reactivate` | `chatMid`, `name` | the template |
| `deactivate`, `delete` | `chatMid`, `name` | none |
| `upsert_alias` | `chatMid`, `alias`, `canonical` | none |
| `delete_alias` | `chatMid`, `alias` | none |
| `apply_preset` | `chatMid`, `preset_name` | its templates that do not stay deactivated |
| `list`, `list_aliases` | `chatMid` | — |
| `list_presets` | nothing; `chatMid` is accepted and ignored | — |

Every action of a write also takes the confirm, key and paging fields as the flow says; the list actions take `limit` and `cursor`. Any other declared field is `invalid_argument`.

### Answers

First call:

```json
{ "status": "not_saved", "action": "upsert", "chatMid": "c1", "revision": "<of the saved set>",
  "effect": {
    "source_registered": true, "messages_checked": 120, "messages_not_checked": 0, "last_caught_up_at": 1780282800000, "last_error": null, "base_currency": "THB",
    "overlaps": { "messages": 2, "pairs": 1, "items": [{ "template": "new", "other_template": "old", "messages": 2, "example": { "created_at": 1, "raw_text": "…" } }] },
    "failing_templates": [],
    "newly_read": { "count": 3, "examples": [{ "template": "new", "created_at": 1, "raw_text": "…", "values": {} }] },
    "changed_transactions": { "count": 2, "items": [{ "id": "…", "old_values": {}, "new_values": {} }], "next_cursor": null },
    "no_longer_read": 0 },
  "still_deactivated": [], "blocked_by": ["overlap"], "confirm_token": "<hex>", "next": "…" }
```

- `values`, `old_values` and `new_values` have the form of the change log of `list_transactions` (`toLoggedValues`).
- `overlaps` is left out of an alias write. `items` has at most 20 pairs, most messages first; `failing_templates` at most 20 names. `blocked_by` holds `overlap` and `failing_template`.
- Without a source: `source_registered: false`, the counts 0, `last_caught_up_at`, `last_error` and, without settings, `base_currency` `null`.
- `next` says in words what to do: confirm; deactivate the other template first; or fix the pattern. For an `upsert` it also carries the guidance: a new format needs a new template
  with `valid_from`, an edit is for a mistake. For an unregistered chat it names `manage_accounts` `add_source`.
- A call with `cursor` answers `{ status, action, chatMid, revision, effect: { changed_transactions } }`, without a token. The cursor is `encodeCursor('template_changes', queryHash(arguments without limit and cursor), [seq])`.

Confirming call: `{ "status": "saved", "action", "chatMid", "revision": "<new>", "still_deactivated": [], "next": "…" }`.

Conflicts: `details.current_revision`; `details.reason` `effect_outdated`, `overlap` (with the pairs, without text) or `failing_template` (with the names). Each has an `action`.
A name, alias or preset that does not exist is `not_found` on the first call; for a preset `details.available` lists the names.

Lists, each with `next_cursor`: `list` → `{ chatMid, revision, templates }` in saved order, the cursor being the place in it; `list_aliases` → `{ chatMid, revision, aliases: [{ alias, canonical }] }` sorted by alias;
`list_presets` → `{ presets: [{ name, description, template_count, currency_alias_count }] }` sorted by name. The last two continue after the last text returned.

### Proof

- Criteria 1 to 5: `packages/bank-mcp/src/tools/manage-templates.test.ts`, through a real MCP client, `LedgerStore`, `TemplateStore` and `RegexExecutor`. The two-principal case is there and, over HTTP, in `packages/server/src/ledger-isolation.test.ts`.
- The rules of the check table: `packages/bank-mcp/src/ledger/template-check.test.ts`.

## Risks / Trade-offs

- [Both calls can take long for a long history, about 0.7 ms per message with eight templates, and the first one also waits up to 15 seconds for LINE] → the effect is kept for the confirming call and for pages; the work runs in the regex workers, not on the event loop.
- [New messages between the two calls make the confirmation fail, on a busy chat more often] → the RFC wants the check against every recorded message; the answer says to ask for the effect again.
- [An overlap in another owner's history is not seen] → agreed in the RFC; the first template in saved order reads the message there.
- [Existing overlaps block an edit of one of the two templates] → the rule of the RFC; the way out is to deactivate one of them.
- [A crash after the file was replaced and before the answer was recorded] → the retry is a `conflict`, not a second write.
- [Agents that send unused fields get an error] → the envelope requirement; the message names the field.

## Migration Plan

None. No stored data changes. A rollback restores the one-call tool on the same files.

## Open Questions

None.
