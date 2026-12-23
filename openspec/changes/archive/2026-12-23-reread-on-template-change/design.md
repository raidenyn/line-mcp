## Context

Task [#140](https://github.com/raidenyn/line-mcp/issues/140) adds the third row of the RFC's compare table: another template
revision. `brainstorm.md` holds the decisions, the evidence and the constraints; this file adds the contracts and the exact rules.

Current state (`eba5c1c`): `readSource` in `ledger/refresh.ts` loads the chat's templates, plans the new and changed messages
with `compareMessages`, adds at most five failed ones, and reads them. `publishRefresh` writes the outcomes in one transaction.
A template write is not noticed. Templates live in `<dataRoot>/templates/<chatMid>.json`, shared by all owners.

## Goals / Non-Goals

**Goals:** the template revision, the rescan it triggers, `timezone` and deactivation of a template, a file that v0.2.0 still reads.

**Non-Goals:** the effect shown before a write, `expected_revision` on template writes, proposals for checked transactions, templates in SQLite, a time limit for a rescan.

## Decisions

### Template revision

```ts
// template-store.ts
type NamedTemplate = z.infer<typeof NamedTemplateSchema> & { active?: false };
interface TemplateSet { templates: NamedTemplate[]; currency_aliases: Record<string, string> }
function templateRevision(set: TemplateSet): string; // SHA-256, hex, of canonicalJson([templates, currency_aliases])
```

It is computed from what `load` returned, so the templates used and their revision always belong together, and it also notices a file
edited by hand or by the old release. The order of templates counts, the order of object keys does not. The empty set, and a missing file, have a revision like any other.

Contract for later tasks: equal revisions mean equal reading; every write that changes the set changes the revision. The task says "changes on every
saved write"; saving the same content again, or undoing a change, is the one difference, and there the compare step has nothing to read again.

### File format

The file stays `{ templates, currency_aliases }`. New fields of a template: `timezone`, `active`, `active_valid_until`.

| Template | In memory and in `list` | In the file |
|---|---|---|
| active | no `active` field | the same |
| deactivated | `active: false`, its own `valid_until` or none | `active: false`, `valid_until: "1970-01-01T00:00:00Z"`, and its own end, if any, as `active_valid_until` |

v0.2.0 ignores unknown fields, skips a template after its `valid_until`, and writes back unknown fields of templates it does not replace. So a
rollback finds the active templates and does not use the deactivated ones. A template that the old release itself saves again loses its timezone and its
deactivation, because that release does not know them; the revision changes with it, so the rescan after the next upgrade shows the effect in the log. It reads dates without the timezone, as it always did.
The old loader is kept as `tests/support/template-store-v0.2.0.ts`, and a test runs it on a file written by this change.

### Deactivation

- `TemplateStore.setActive(chatMid, name, active): boolean`, `false` for an unknown name. The template keeps its place in the order.
- `filterByTime` leaves deactivated templates out, which covers the ledger and the two old tools.
- `upsert` replaces a template but keeps whether it is active. `apply_preset` goes through `upsert`.
- `manage_templates`: `deactivate` and `reactivate` need `name`. When a save or a preset touches a deactivated template, the answer names it and `reactivate`.

### Timezone of a template

`timezone` is an IANA name, checked and made canonical by `normalizeTimezone` on `upsert`.
`readDate(captured, format, messageMs, timezone, writtenIn = timezone)`: `writtenIn` is the template's.

| The message gives | Instant | Date |
|---|---|---|
| a day and a time without an offset | that wall clock in `writtenIn` | the day as written |
| a day only | none | the day as written |
| a time with an offset | that instant | its day in the source's timezone |
| no date, or one that cannot be read | the message's time | its day in the source's timezone |

A day without a year, and the limit of 366 days, are worked out from the message's day in `writtenIn`.

### Schema step 6

- `ledger_sources.template_revision TEXT NULL`: the revision last applied, `NULL` before the first.
- `ledger_messages.reread_due` (0 or 1): a template change has not reached this message yet.
- `ledger_messages.unreadable` (0 or 1): the last read of a message with a transaction found no template. Step 6 sets it where the
  latest entry of kind `new`, `revised` or `unreadable` is `unreadable`, so the first rescan logs nothing twice. A message
  that became readable again with the same facts logged nothing, so it is marked wrongly; it can miss one entry. Only ledgers of unreleased builds are affected.

### Refresh

`readSource` returns `{ outcomes, revision }`, or `null` when the templates cannot be loaded or an own `timezone` of one is not valid. Its plan, each record at most once:

1. what `compareMessages` gives (new and changed messages, as today);
2. recorded messages from the ledger's own copy, oldest first: all of them when the source's `template_revision` differs from the current one, else those that are due;
3. at most five failed ones, as today.

Five failures in a row end the reading of the source, counted over the whole plan.

`publishRefresh` gets the revision per source. In its transaction, before the outcomes: when the stored revision differs, store the new one
and mark every recorded message of the source as due. Each outcome then takes its message's mark off, also a failed one, which has its own retry mark.
So the revision and the marks change together with the facts or not at all, and what the limit left over stays due for the next refresh.

Overlapping refreshes of one owner already run one after the other (`oneAtATime`), and a template write between load and publish is seen as another revision by the next refresh.

### Outcome of a re-read

Unchanged from the changed-message rules, but `unreadable` needs a transition:

| Read | Record without a transaction | Record with a transaction |
|---|---|---|
| Facts | new transaction, log `new` | facts differ and not checked: replace, log `revised`; `unreadable` off |
| No template reads it | nothing | facts stay; when `unreadable` was off: log `unreadable`, turn it on |
| A template failed | `read_failed_at` | facts stay, `reread_failed_at`; `unreadable` stays |

### Prepared statements

The statements that run once per outcome are prepared once per store (`LedgerStore.prepared(sql)`), only for fixed SQL texts; `close()` forgets them.

### Decision record

`adr-template-storage.md` next to the RFC records: JSON file kept, additive fields, the on-disk form of a deactivated template, the content hash,
what a later format change must keep (v0.2.0 reads the file until the M1–M4 release is out; then the fixture moves to the release to roll back to).

### Proof

- Criteria 1 and 2: `refresh.test.ts`, `describe('refresh: changed templates')`. Criterion 3: `dates.test.ts`, and one refresh test through a template.
- Criterion 4: `packages/bank-mcp/src/template-rollback.test.ts` with the fixture. Criterion 5: `packages/server/src/ledger-isolation.test.ts`, two principals over HTTP.

## Risks / Trade-offs

- [A tool call after a template change waits for the whole rescan, about 1 ms per message, beyond the 15 seconds for LINE] → once per change; five years of ten messages a day are about 20 seconds. The mark per message lets a later change add a time limit.
- [A template that times out on many messages, but not on five in a row, adds 100 ms for each] → the same as in a first ingest; the messages are recorded as failed, so it happens once per change.
- [The write of a large rescan blocks the event loop] → prepared statements, about 0.05 to 0.15 ms per message.
- [A wrong template changes many open transactions at once] → the log keeps the old values, a repair brings them back; #141 shows the effect before the save.
- [A rescan uses the source's timezone of today] → the rule for changed messages; the log shows the difference.
- [A template that always fails uses up its history five messages per refresh] → the limit that exists for new messages; the repair of the template makes everything due again.

## Migration Plan

Step 6 runs when the ledger opens. No stored revision matches, so the first refresh of each source reads its recorded messages again once. Template files are
not rewritten until the next write. Rollback: v0.2.0 reads the files as described and ignores the ledger tables.

## Open Questions

None.
