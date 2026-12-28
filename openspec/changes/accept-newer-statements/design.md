## Context

`activate` puts the staged version of an open statement in force (M1). Its review pairs the entries of both versions that say exactly the same, the billed amount included, and asks the owner about every link whose entry has no partner. A settlement (`m2/5`) with its adopted original (`m2/6`) lies over a transaction and is written by `overrides.ts`. This change adds an automatic way through the same switch. `brainstorm.md` has the decisions, assumptions and constraints; the task (issue #283) has the contract. This file adds the internal contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

Words: the **active** version is the one in force, the **next** one is the staged one. An entry is **foreign** when it is posted (not informational) and prints an original amount in a currency other than that of the statement, which is always the base currency. A **changed** entry is an entry of the active version whose partner is billed at another amount.

## Goals / Non-Goals

**Goals:** the server alone decides whether a version can be put in force without the owner; one write; every reason is named; every settlement it writes can be taken back and has its history; the owner's review, its token, decisions, refusals and answer stay as they are.

**Non-Goals:** any other difference without the owner; undoing a switch as a whole; bills of other cycles; closure and investigation (M3); a history of statements.

## Decisions

### Schema step 22

```sql
ALTER TABLE ledger_statement_versions ADD COLUMN discarded INTEGER NOT NULL DEFAULT 0 CHECK (discarded IN (0, 1));
ALTER TABLE ledger_adjustments ADD COLUMN order_basis TEXT NULL;
```

`discarded` is 1 for a version that was staged and taken away, by `discard` or because another one was staged in its place. `setStaged` of `statement-store.ts` sets it for the version that `staged_version` names before it writes the new value; `putInForce` does not go through it. `order_basis` has no `CHECK`, for the reason that step 14 gives for `operation` and `actor`.

**Was in force before** = `version < current_version AND discarded = 0`. The number of the version in force only rises, so a version above it never was. A version that was discarded before the upgrade, or by an older build, has 0 and counts as having been in force once the version in force is above it: its past is unknown. Until then its number proves that it was not, and a new submission of it is no replay.

### Comparing two versions (`ledger/statement-newer.ts`, new, pure)

```ts
export type NewerDifference = 'statement_changed' | 'entries_changed' | 'totals_changed' | 'entries_alike';
export interface Newer {
  /** In the order of the type, each once. */
  differences: NewerDifference[];
  /** The partner of each entry that has one, billed amounts aside; `alike` is empty. */
  correspondence: Correspondence;
  /** Entries of the active version that are billed at another amount, also those that cannot be told apart. */
  changed: ReadonlySet<string>;
}
export function compareVersions(active: Compared, next: Compared): Newer; // Compared = Pick<VersionContent, 'statement' | 'entries'>
```

- **`statement_changed`**: `statement_date`, `bank_reference`, `currency`, `period_from`, `period_to`, `period_basis` or the sorted cards (`cardsOf`) differ. `page_count` and `pages` are not compared.
- **`totals_changed`**: for the whole, or for a section of a card that both versions have, the opening balances differ, or the closing balance of next minus that of active is not the signed sum of its posted entries in next minus that in active (debit plus, credit minus; exact, with `BigInt`). A balance that only one version has is a difference; one that neither has is none. Entries that were added or changed otherwise do not by themselves give this code.
- **Pairing.** The loose key of a foreign entry is its `entryKey` without the billed amount; that of any other entry is its `entryKey`, billed amount included. Both are tagged, so that they never meet. `entryKey` has card, dates, time, description, direction, original and `informational`, and neither page nor place. Entries are grouped by loose key:

| Old and new entries of a group | Result |
|---|---|
| another number, 0 included | `entries_changed`; none has a partner |
| the same billed amounts, each as often | partners by billed amount, then by order; none changed |
| all new ones billed at one amount | partners by order; changed where the amount differs |
| else | `entries_alike`; none has a partner, all old ones are changed |

So a group of one is always decided. USD 5.00 three times at 170, 170, 175 and then at 170, 175, 175 is `entries_alike`: one of them rose, and nothing says which. `correspondence.removed` and `added` hold what has no partner. Without a difference every entry has a partner.

The review keeps `correspond` of `statement-versions.ts`. One pairing for both was rejected: the review would keep links of entries that changed.

### Stale replay

`statements.ts` gets `saidBy(statement): string` beside `contentHash`: canonical JSON of the date, reference, currency, period, all balances, and for each section its card and entries, with sections and entries sorted. It names each field, since a statement that is read back carries the columns of its row. `page_count`, `pages`, `page` of an entry and `period_basis` are left out; `informational` is `true` or `false`.

`StagedContent` gets `replay: boolean`: `saidBy` of the next version is that of a version that was in force before. It is worked out from the stored entries when it is asked, not from a stored hash, so it holds for versions of before the upgrade. The version in force itself is not asked, so other page numbers alone are no replay. Sent a third time with yet other pages, such a bill equals version 1, which was in force before, and goes to the owner. That follows the rule of the task to the letter and is safe.

### Gaps of linked entries (`ledger/statement-comparison.ts`)

A comparison has the action `settle`, and with it the blocks, only while the row is not at the billed amount. The check needs them for a settled row too:

```ts
export interface SettlingBlocks {
  /** `refresh_failed`, `not_caught_up`. */
  source: BlockCode[];
  /** For each linked entry that was asked for: its codes, and whether a settlement fits. */
  entries: Map<string, { codes: BlockCode[]; fits: boolean }>;
}
settlingBlocks(owner: string, statementId: string, entryIds: ReadonlySet<string>): SettlingBlocks;
```

It reads the active version by `gather`, as `compare` does. `entryBlockers` is split so that the part that works out the codes takes an `Offer`; `settlingBlocks` calls it with `settleOffer(read, entry, row, null)`, whatever the row shows. The codes of an entry are those of `APPLIES.settle` that hold, so `unparsed_message` is none. `fits` is `settlementFit(facts, row, base).fits` with the shown amount and currency of the row, so an adopted row fits by its adopted original, and a baht row against a foreign entry does not. `statementBlockers` gets a part for the two codes of the source; `draft` and `overlap` of the active version are not used, since the next one has its own. The answer and the token of `compare` do not change.

### The judgement (`ledger/statement-automatic.ts`, new, pure)

```ts
export const AUTOMATIC_BLOCKS = [
  'draft', 'overlap', 'statement_changed', 'entries_changed', 'totals_changed', 'entries_alike', 'stale_replay',
  'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read', 'near_cutoff', 'evidence_changed',
  'correction_pending', 'hidden', 'marked_duplicate', 'settlement_reversed', 'original_differs',
] as const;
export type AutomaticBlock = typeof AUTOMATIC_BLOCKS[number];
export interface Automatic { allowed: boolean; blocked_by: AutomaticBlock[] }
export function automaticOf(staged: StagedContent, newer: Newer, rows: readonly MatchRow[], blocks: SettlingBlocks): Automatic;
```

| Code | Holds when |
|---|---|
| `draft` | the next version is a draft |
| `overlap` | an overlap of the next version is not reviewed |
| the four differences | `newer.differences` |
| `stale_replay` | `staged.replay` |
| `refresh_failed`, `not_caught_up` | `blocks.source` |
| `evidence_changed` | for any active link |
| `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff`, `correction_pending`, `settlement_reversed` | for a changed linked entry |
| `hidden`, `marked_duplicate` | for the row of a changed linked entry |
| `original_differs` | a changed linked entry whose settlement does not fit |

"Linked" is an active link; a reference gives no code and settles nothing. All codes that hold are named together, in this order. An entry without a partner because of `entries_changed` gives no code of its own but `evidence_changed`: it is not known to be changed only in its amount.

`Review.head` gets `automatic`, on every page. The `confirm_token` covers what it covers today: messages are not in it, and the reasons are worked out again inside the write.

### The switch

`StatementReplacement` gets

```ts
export type OrderBasis = 'printed' | 'owner';
activateAutomatically(owner: string, statementId: string, confirmation: {
  token: string; expectedRevision: number; reason: string; orderBasis: OrderBasis;
}, keys: WriteKeys): AutomaticallyActivated;
```

Inside one `host.write`, refused by the first that holds: `writes_disabled`; another revision, `nothing_staged`, `blocked`, `statement_exists` (`requireActivatable`); `stale_token` (`current`); then `conflict` with `details: { reason: "not_automatic", blocked_by }`. The action text says to show the owner the review and go on with their decisions.

Then `Switch` runs with the correspondence of `Newer`, every match with its partner and without reasons, and no decisions. Without decisions its steps end every old match, make the new ones (link ids are new; `replaced`, times and `settlement_reversed` stay), carry the rejected pairings over to the partners, and put the version in force. `keep` returns the new link id of each old one. A new step after `keep` settles each changed link, in the order of the entries of the active version:

- `writeOverride` with the override that the row has and `settlement: { amount: billed amount of the partner, entry: partner, adopted: the adopted original of the row or null }`. Date, account and evidence stay as they are, so later changes of the message are still found.
- one history entry by `host.adjusted`: `operation: "set_settlement"`, `actor: "agent"`, the reason of the call, `evidence: "Statement entry <new entry id>"`, `order_basis`, and `moneyOf` before and after.

It is done also when the row shows the new amount already by its own value: the payment then rests on the bill. A row that was added from the bill keeps its first value under the settlement, so `unset_settlement` and `unlink` show that one. A link that did not change, and a changed entry without a link, give no history, no revision and no settlement.

Rejected: writing the settlements by `StatementSettlements`. It compares the statement as it was before the call for its checks, and its answer is that of `adjust_transactions`; sharing `writeOverride`, `moneyOf` and `settledValues` is enough.

### Answer

`AutomaticallyActivated` is `ActivatedStatement` (`moved`, `dropped` and `overlaps_confirmed` are empty, `kept` counts all links and references) with

```ts
order_basis: OrderBasis;
settled: Array<{
  old_link_id: string; link_id: string; link_revision: number; entry_id: string; transaction_id: string; revision: number;
  /** The value that the payment counted with before. */
  old_base_amount: string | null;
} & SettledValues>;
```

`SettledValues` are `base_amount`, `rate`, `converted`, `settlement`, and `amount` and `currency` with an adoption. The answer of the owner's `activate` has neither key.

### `order_basis` in the history

`StatementHost.adjusted` takes an optional `order_basis`, which `LedgerStore` stores in the new column. `AdjustmentRecord` gets `order_basis?: string`, present only when the column is not null, so every other history entry stays as it is. An older build does not show it.

Rejected: in `new_values`, which say what the row shows; in the text of `evidence`, which a client cannot rely on. A switch that settles nothing has it in its answer only.

### Arguments (`tools/reconcile-transactions.ts`)

`activate` allows `automatic` and `order_basis`. Checked before any fetch, `invalid_argument` with the place in `details.field`, after the rules of today:

1. In the review call (none of the four arguments of a confirmation): `automatic` or `order_basis` given. It is named as `decisions` is today.
2. `automatic` given and not `true`: `automatic`.
3. With `automatic: true`: `decisions`, then `overlap_ids` given; `order_basis` absent or neither `printed` nor `owner`.
4. `order_basis` without `automatic`: `order_basis`.

The confirming call answers a stored key first, then checks the guard, fetches, and writes, as today.

The texts of the tool change with it: `DESCRIPTION` says what `automatic` is, that this call needs no decision of the owner, and that with the writes off only the confirming call of `activate` is refused; `reason` is, for an automatic call, why the agent accepts the bill; `automatic` and `order_basis` get descriptions of their own.

### Guard

`reviewPage` no longer calls `requireReconciliationWrites`. With the guard off the review answers as with it on, `automatic` included, and stores what a `compare` stores. The confirming call, automatic or not, is `writes_disabled` before it fetches. The guard is no code of `blocked_by`: that list is about the bill.

### Later bills

No code changes. An informational entry of another statement is a reference, which never settles; an adjustment that a later bill posts matches no row that another entry has. Tests pin both for a settled purchase.

### The skill

`save-statement`, "Replace a saved bill", gets a part "Accept a newer bill" after the review. When `automatic.allowed`:

1. Which bill is newer? `printed` when the bill shows it, such as "revised", a version number or a print date apart from the statement date, without a question. Else one question to the owner; `owner` after their answer. When the staged one is the older, discard it.
2. Read the total of the period (`analyze_transactions`), activate, read the total again.
3. Report each item of `settled` with the old and new amount, and both totals. Ask nothing about links.

Another statement date or reference is a difference, so such a bill goes to the owner; the agent never sends the old date or reference to make a bill pass. When it is not allowed the owner's way follows, with the reasons in plain words. `refresh_failed`, `not_caught_up`, `unread_messages` and `deferred_read` may pass by themselves: the agent may review again later instead of asking about every link. For `not_automatic` in the answer: review again.

The test that sends every call of the skill in one conversation leaves the calls of this part out, since its bill has no purchase abroad; a test of its own runs them on a fitting bill.

### The ledger of M1 in the smoke test

`tests/support/ledger-m1.sql` is a dump of the `bank.db` that the server built from 74fe468, the last commit of M1 (19 steps), wrote against the LINE mock, in the form of `ledger-v1.1.0.sql`. A dump of the real build proves more than a new ledger with steps taken out. `tests/smoke/statement-reconciliation.test.ts` gets a second sequence for M2 beside that of M1, on a data root of its own, with the same helpers.

## Risks / Trade-offs

- [Two payments alike are settled at each other's amount] → such a group is refused unless all its new amounts are equal, when it makes no difference.
- [The agent claims `printed` without grounds] → the server cannot check it; the claim is in the history, a formerly accepted bill is refused as a replay, every settlement can be undone, and the skill says when it may be said.
- [An older bill that was never saved is staged and accepted as newer] → only the order claim guards this, as the RFC accepted; the report of old and new amounts shows it.
- [The review costs a second comparison of the active version] → the same work as one `compare`; `activate` is rare.
- [Reading all former versions for a replay] → statements have few versions of at most some hundred entries.
- [The refactoring of `entryBlockers` changes a comparison] → the existing tests of comparisons and settlements stay unedited.
- [An older build changes which versions are marked] → it leaves 0, which counts as in force: the owner is asked once more than needed.

## Migration Plan

Step 22 runs when the ledger opens, after the copy `bank.db.before-step-22`. No stored value changes. A version that is staged at the upgrade is judged like any other. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older version; it ignores both columns and shows the settlements that a switch wrote. After going forward again all of it is there. The round trip is in `packages/server/src/ledger-rollback.test.ts`. The implementing session also runs a real older build, that of the merge base, on copies of a ledger that an automatic switch wrote (list; stage and discard with the writes on; `unset_settlement`) and reports it in the pull request.

## Open Questions

None.
