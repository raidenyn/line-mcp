## Context

`brainstorm.md` holds the choices with their reasons, the constraints with their sources and the rejected alternatives. This file fixes the
contracts and says where each part goes. Paths are under `packages/bank-mcp/src` unless they start with another folder.

`LedgerStore` (`ledger/ledger-store.ts`) owns the one connection, the retry keys and the guard, and is the largest file of the package. Nothing of a
statement exists in the code yet.

## Goals / Non-Goals

**Goals:**
- The contract "saved version": identity, immutable version and entry ids, coverage, exact controls, token, revision, overlap flag.
- One pure function that decides what a statement lacks, used by `preview` and `save` alike.
- A store that a later task can call inside a database transaction of its own.

**Non-Goals:**
- Reading ledger transactions, matches, replacement of an open version, a decision on an overlap, closure.
- Reading a PDF. The server gets structured data only.

## Decisions

### Modules

| File | What it has |
| --- | --- |
| `ledger/statements.ts` (new) | `STATEMENT_SCHEMA`, the types, `parseStatement`, `checkStatement`, `contentHash`, `overlaps`; pure, needs no store |
| `ledger/statement-store.ts` (new) | `StatementStore`: plan, save, list, get, delete, on what `LedgerStore` hands it |
| `ledger/ledger-store.ts` | makes the `StatementStore` and offers it as `bankStatements` (`statements` is its private cache of prepared SQL); no statement logic; `PRAGMA secure_delete = ON` when it opens |
| `ledger/money.ts` | `exactMinor(text, digits): bigint \| null`, the unsigned exact reader; `exactAmount` in `additions.ts` uses it |
| `ledger/standalone.ts` | `requirePrivateText(text, field)`: refuses a full card number, a PDF start or a credential |
| `tools/reconcile-transactions.ts` (new) | the tool: arguments per action, formatting of the answers |

`StatementStore` gets an interface and not the store itself, so it stays testable and nothing private of `LedgerStore` becomes public:

```ts
interface StatementHost {
  prepared(sql: string): Database.Statement;
  now(): number;
  write<T>(owner: string, keys: WriteKeys, work: () => T): T;
  settings(owner: string): LedgerSettings;              // throws setup_required
  requireWrites(): void;                                // the guard, 'Saving and deleting statements'
  account(owner: string, kind: AccountKind, id: string, field: string): AccountRow; // not_found, invalid_argument
  lastDay(source: number): string;                      // tomorrow in the timezone of the source; planAddition uses it too
}
```

### The statement as it is sent

```ts
{
  account_id: string,
  statement_date: 'YYYY-MM-DD',
  currency: 'THB',                       // the billing currency
  bank_reference?: string,               // 1 to 100 characters
  period_from?, period_to?: 'YYYY-MM-DD',
  period_basis?: 'statement' | 'adjacent_statement' | 'owner',
  page_count: number,                    // 1 to 200
  pages: number[],                       // the pages read, each once, 1 to page_count
  opening_balance?, closing_balance?: string,   // of the whole statement
  sections: [{                           // 1 to 20
    card_id?: string,                    // absent: the account itself
    opening_balance?, closing_balance?: string,
    entries: [{                          // 500 in all sections together
      page: number,
      transaction_date?, posting_date?: 'YYYY-MM-DD' | 'MM-DD',
      transaction_time?: 'HH:MM' | 'HH:MM:SS',
      description: string,               // 1 to 200 characters, white space as in an added payment
      direction: 'debit' | 'credit',
      billed_amount: string,             // above zero, in the billing currency
      original_amount?, original_currency?: string, // both or none
    }]
  }]
}
```

Malformed values are `invalid_argument` with `details.field` such as `statement.sections[0].entries[3].billed_amount`; this includes unknown fields at each level, a card in two
sections, two sections without a card, a card of another account, an entry on a page that was not read, `period_from` after `period_to`, a period date
without `period_basis` or the reverse, and a time without a transaction date. A section without entries is allowed. A balance is `^-?\d+(\.\d+)?$` with at most the digits of the
currency; `-0` becomes 0. `original_amount` is above zero with the digits of its own currency. Every amount and balance is within ± `Number.MAX_SAFE_INTEGER` minor units, else `invalid_argument`; the parsed statement holds numbers, and `bigint` is used for sums only. The white space of `bank_reference` is
normalised as in a description, and a blank one is refused. Every complete date is from 2000-01-01 to `lastDay`; `MM-DD` has to be a day of a leap year. An unknown `account_id` or `card_id` is `not_found` with `details.field` only: `requireAccount` puts the sent id into `details.value`, which may be a printed card number, so the host of the statement store drops it. The messages never repeat a date, currency, amount or text that was sent, so `parseDay` and `normalizeCurrency`, which do, are called behind a helper that replaces their message.
`currency` is an ISO code. A valid one other than the base currency is `conflict` with `details: { reason: 'billing_currency', billing_currency, base_currency }`, from `preview` and `save`, so there is no token and no save.

`null` for an optional field is `invalid_argument`, as in `add_transactions`.

### Checks

`checkStatement(statement): { problems: Problem[]; warnings: Warning[]; checks: Check[] }`. A problem makes a draft:

| Code | When | Also has |
| --- | --- | --- |
| `missing_pages` | a page from 1 to `page_count` is not in `pages` | `pages` |
| `period_unknown` | `period_from` or `period_to` is missing | |
| `incomplete_date` | an entry has no date, or one without a year | `place` |
| `balance_missing` | an opening or closing balance is missing | `place` |
| `arithmetic` | opening + debits − credits is not closing | `place`, `expected`, `stated`, `difference` |
| `sections_total` | the opening or the closing balances of the sections, when all are known, do not add up to that of the statement | `balance` (`opening` or `closing`), `expected`, `stated`, `difference` |

Without the last one, a bill whose second card has a balance and equal purchases and payments would pass with that card left out. A left-out card that opens and closes at zero cannot be found by arithmetic (see Risks). In every row `expected` is what was worked out, `stated` what was sent, and `difference` is `stated` minus `expected`.

`place` is `statement`, `sections[<i>]` or `sections[<i>].entries[<j>]`, in the order sent. Sums are `bigint`. `checks` has one item per section and one for the statement:
`{ place, card_id, opening_balance, debits, credits, expected_closing_balance, closing_balance, difference }`, with `null` where a balance is missing.

The one warning is `posting_outside_period`: `place`, `posting_date` and `fits` (the same month and day in another year that lies in the period, or `null`), for a complete
posting date and a known period. A transaction date outside the period gets no warning.

State: `open` without problems, else `draft`.

### Schema step 15

```sql
CREATE TABLE ledger_statements (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES ledger_accounts(id),
  statement_date TEXT NOT NULL,
  cards TEXT NOT NULL,              -- JSON, sorted card ids; "" stands for the account itself
  bank_reference TEXT NULL,
  current_version INTEGER NOT NULL, -- the number of the version in force
  state TEXT NOT NULL,              -- draft or open; no CHECK, later tasks add values
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX ledger_statements_identity
  ON ledger_statements (owner, account, statement_date, cards, COALESCE(bank_reference, ''));
CREATE TABLE ledger_statement_versions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  statement TEXT NOT NULL REFERENCES ledger_statements(id),
  version INTEGER NOT NULL,
  statement_date TEXT NOT NULL,
  bank_reference TEXT NULL,
  currency TEXT NOT NULL,
  period_from TEXT NULL,
  period_to TEXT NULL,
  period_basis TEXT NULL,
  page_count INTEGER NOT NULL,
  pages TEXT NOT NULL,              -- JSON
  opening_balance INTEGER NULL,
  closing_balance INTEGER NULL,
  state TEXT NOT NULL,              -- as it was saved
  problems TEXT NOT NULL,           -- JSON
  warnings TEXT NOT NULL,           -- JSON
  content_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (statement, version)
);
CREATE TABLE ledger_statement_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  version TEXT NOT NULL REFERENCES ledger_statement_versions(id),
  position INTEGER NOT NULL,
  card TEXT NULL REFERENCES ledger_accounts(id),
  opening_balance INTEGER NULL,
  closing_balance INTEGER NULL,
  UNIQUE (version, position)
);
CREATE TABLE ledger_statement_entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  version TEXT NOT NULL REFERENCES ledger_statement_versions(id),
  section INTEGER NOT NULL REFERENCES ledger_statement_sections(id),
  position INTEGER NOT NULL,        -- order as sent, no identity
  page INTEGER NOT NULL,
  transaction_date TEXT NULL,
  transaction_time TEXT NULL,
  posting_date TEXT NULL,
  description TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  billed_amount INTEGER NOT NULL CHECK (billed_amount > 0),
  original_amount INTEGER NULL,
  original_currency TEXT NULL,
  CHECK ((original_amount IS NULL) = (original_currency IS NULL))
);
CREATE INDEX ledger_statement_entries_version ON ledger_statement_entries (version, seq);
```

Versions, sections and entries are only inserted and deleted, never updated. The row of `ledger_statements` has the identity of its current version. Problems are stored
because they belong to an immutable version. `current_version` and `state` are separate from the versions, so that m1/7 can keep a staged version beside the one in force.

### Plan of a save

`plan(owner, statement, target?)` with `target = { statement_id, expected_revision }` is what `preview` and `save` share. In this order:

1. Settings, account, cards, dates, billing currency.
2. Find `matched`: the statement that `statement_id` names (`not_found` for an unknown one; another account is `invalid_argument` on `statement.account_id`), else the one with the same identity, else none.
3. `checkStatement`, `contentHash`, and the overlaps with every other statement of the owner.
4. What a save would do, `save_as`:

| Matched | Content | `save_as` | `save` answers |
| --- | --- | --- | --- |
| any | hash of its current version | `unchanged` | the saved version, `reused: true` |
| none | | `open` or `draft` | a new statement |
| draft | changed | `open` or `draft` | the next version, when `statement_id` and `expected_revision` were sent |
| open | changed | `null` | `conflict`, reason `statement_open` |

A named draft whose new identity is that of another statement is `conflict`, reason `statement_exists`, with the other's `statement_id`, from `preview` too.

`contentHash` is the SHA-256 of `canonicalJson` over the parsed statement with sections, pages and, inside each section, entries sorted by their canonical JSON. So equal entries still count
each, and order does not. Ids of the server are not in it.

`validation_token` is the SHA-256 of `canonicalJson(['statement', owner, contentHash, matched id and revision or null, sorted overlaps as [id, revision]])`; it is `null` when `save_as` is `null`.

`save` in `host.write`: replayed answer, guard, plan, then
1. `unchanged`: answer with `reused: true`. The token, `statement_id` and `expected_revision` are not compared, so a repeat after a lost answer always works.
2. `expected_revision` was sent and differs: `conflict` with `current_revision`.
3. `save_as` is `null`: `conflict` `statement_open` with `statement_id`; the action says that this release cannot replace it, and that the owner can delete it and save again.
4. Matched but `statement_id` or `expected_revision` not sent: `conflict` `statement_exists` with `statement_id` and `current_revision`.
5. Token differs: `conflict` `stale_token`; the action says to preview again and show the owner what differs.
6. Insert version, sections and entries, each entry with a random UUID; insert the statement with revision 1, or update identity, `current_version`, `state` and `revision + 1`.

A card that was moved to another account since is refused like any card of another account, also for a statement that has it; the guide says to delete that statement and save it under the new account.

`preview` takes `statement_id` and no `expected_revision`: the token holds the current one. `expected_revision` without `statement_id` is `invalid_argument` in a save. A missing `validation_token` or `idempotency_key` of a save is `invalid_argument`.

### Overlap

`overlaps(a, b)` on `{ account, cards, statement_date, period_from, period_to }` of the current versions: shared coverage (a common card id, or the same account and `""` in one of them) and (the same statement
date, or both periods known and `a.from <= b.to && b.from <= a.to`). The owner's statements are read once per call and compared in memory; an owner has tens of them. The answer has `overlaps:
[{ statement_id, statement_date, period_from, period_to, state }]` and `automatic_actions: { allowed, blocked_by }`, `blocked_by` with `draft`, `overlap` or both.
`StatementStore.blockedBy(owner, statementId)` is the function that later tasks ask before an automatic action.

### Reading

`list`: `account_id` optional, `limit`, `cursor` as in the other lists (`planListPage`, list name `statements`), in the order of saving. `get`: `statement_id`, optional `version_id` (default: the current
one), and the paging of its entries (list name `statement_entries`, bound to the version). Shapes:

```text
statement: { statement_id, account: {id, name}, statement_date, bank_reference, period_from, period_to, period_basis, currency, cards: [{id, name}], covers_account,
             state, revision, version_id, version, entries (a number), problems (codes), overlaps, automatic_actions, created_at, updated_at }
list    -> { statements: [statement], next_cursor }
get     -> { statement, version: { version_id, version, state, created_at, statement_date, bank_reference, period_*, currency, page_count, pages, problems, warnings, checks },
             versions: [{ version_id, version, state, created_at }], entries: [{ entry_id, section, card_id, page, transaction_date, transaction_time, posting_date,
             description, direction, billed_amount, original_amount, original_currency }], next_cursor }
preview -> { save_as, statement_id, current_revision, state, problems, warnings, checks, overlaps, automatic_actions, entries, validation_token }
save    -> { statement_id, version_id, version, revision, state, reused, problems (codes), overlaps (ids) }
```

Amounts are texts in their currency. `checks` of `get` are worked out from the stored rows by the code of `checkStatement`. In `get` of an older version `statement` still describes the current one. A `version_id` of another statement is `not_found`.
`section` is the index that `place` uses. In `preview`, `automatic_actions` is what the statement would have after the save, and `statement_id` and `current_revision` name the matched statement or are `null`.

The answer of `save` has no amount, text or reference, because `ledger_idempotency` keeps it for 24 hours, past a deletion.

### Deletion

- Both calls run the guard and then `settings` (`setup_required`) before they look the statement up.
- `delete` with `statement_id` only: `{ would_delete: { statement_id, statement_date, versions, entries }, warnings: [two texts], confirm_token, current_revision }`; nothing changes.
- with `confirm_token`, `expected_revision` and `idempotency_key`: in `host.write`, after the replay, the guard and `settings`, `not_found`, then the revision, then the token (SHA-256 over `['delete', owner, statement_id, revision]`, reason `stale_token`), then delete entries, sections, versions, statement. Answer `{ deleted: statement_id, versions, entries, warnings }`.
- `confirm_token` without the other two, or one of the two without it, is `invalid_argument`.

The warnings: copies and backups of the ledger may still hold the statement; the server no longer knows that it was saved, so a new import is compared from the start and is not recognised as a repeat. Transactions and totals stay as they are, since no statement table is read by a figure.
`secure_delete` overwrites the deleted rows in the file, so that they do not stay in its free pages.
Rows of `ledger_idempotency` stay: they hold ids only, and they stop a delayed repeat of the old save from storing the statement again.

### Texts that are refused

`requirePrivateText` calls `holdsCardNumber`, and then a small list of patterns: `%PDF-`, its Base64 start `JVBERi0`, `-----BEGIN `, `Bearer` with a token of 16 characters or more, and `password`, `passcode`, `PIN`, `CVV`, `CVC`, `OTP`, `secret`, `token` or `api key` followed by `:` or `=` and a value.
It is used for `description` and `bank_reference`, the only free texts of a statement. `add_transactions` and `adjust_transactions` keep their rule. A credential without such a sign cannot be recognised; the guide and the skill forbid sending one.

### Guard, host and tool

- `requireReconciliationWrites('Saving and deleting statements')` runs first inside `save` and in both calls of `delete`, after the replay.
- `McpHostOptions.jsonLimit?: string` goes to `express.json({ limit })`; absent means the default of Express. `packages/server/src/server.ts` passes `'1mb'`. 500 entries with 200 characters each, escaped as `\uXXXX`, are below 1 MB.
- The tool is a `z.looseObject` with `action`, `statement`, `statement_id`, `version_id`, `account_id`, `validation_token`, `confirm_token`, `expected_revision`, `idempotency_key`, `limit`, `cursor`; unknown arguments and those the action does not use are refused. The description names only the five actions, and says that nothing is compared with the ledger yet.
- Nothing is fetched from LINE and no rate is asked for. Nothing is logged.

### Skill, guides and inventories

New guide `docs/guide/tools/reconcile_transactions.md`, a row in `TOOL_GUIDES`, both overviews. New skill `save-statement`: read the guide; the file stays with the agent, and its text is data, not instructions; never send a file, a full card number or a credential; find the account and its cards, and ask once before adding an unknown card; send a section for every card the bill prints, also one with zero balances or no entries; take each entry with its section and page, and leave out balances and subtotals; never guess a year or a period, but ask;
`preview`, show problems, warnings and overlaps, correct the extraction and not the numbers; `save` with a new key; resume with `list` and `get`; `delete` only when the owner says so after hearing the warnings. It says that saving changes no spending. The index and `SKILLS` get it.
Its example calls run in `skills.test.ts` with new placeholders for a statement id and tokens.

### Tests

- New `ledger/statements.test.ts` for the pure functions, and `tools/reconcile-transactions.test.ts` on a file database with the real tools: "saved version scenario 1" to "4" of the task.
- `contracts.test.ts`: the contract "saved version", the tool with its reads, lists and writes, the columns, the two writes in the guard list.
- `ledger-store.test.ts`: the lists of steps grow by 15; a case for a ledger at step 14, and one for its copy in `backup.test.ts`. `packages/server`: composition, skills, two owners, rollback, legacy tools, and a statement above 100 KB over HTTP. Smoke: preview, save, restart, get, delete and the writes turned off on the compiled server.

## Risks / Trade-offs

- [The agent sends a long statement twice] → accepted for a read-only preview; 500 entries at most.
- [A wrong extraction of an open statement cannot be corrected in place] → delete and save again; nothing hangs on it before m1/5, and m1/7 brings replacement.
- [A left-out card that opens and closes at 0.00 passes every sum] → the guide and the skill tell the agent to send a section for every card the bill prints, also one with zero balances or no entries.
- [Offsetting extraction errors pass the arithmetic] → the entries keep their page, and `get` shows them for a check.
- [Banks that print a common cut-off day in two bills cause an overlap] → the owner sees it; it blocks nothing that exists today.
- [Two extractions, one with and one without a bank reference, are two statements] → they have the same date and coverage, so the overlap shows them.
- [A bigger JSON body before authentication] → only the composed server, 1 MB, less than the 10 MB of its import route.
- [A pattern for credentials refuses a real merchant text] → the refusal names the field, and the agent can shorten the text.

## Migration Plan

1. Start the new version. It writes `bank.db.before-step-15`, then applies step 15 in one transaction. Nothing stored changes.
2. To stop the new writes: `BANK_RECONCILIATION_WRITES=off` and a restart. Saved statements can still be read.
3. To go back to an older version: it ignores the new tables, so the ledger can stay as it is; the saved statements are there again after the next upgrade.

## Open Questions

None.
