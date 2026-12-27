## Design Summary

An agent that has read a bank statement can have it checked, saved, found again and deleted by the new tool `reconcile_transactions`.
`preview` checks the structured statement and writes nothing. `save` stores it as an immutable version under a statement (one billing cycle),
as `open` when it is complete and its arithmetic is exact, else as `draft`. `list` and `get` resume it after a restart. `delete` removes it,
in two calls, after a warning. A saved statement never changes a transaction or a total. Comparing it with the ledger is the next task.

Two capabilities change: `expense-ledger` and `agent-skills` (the new skill `save-statement`, and twelve bank tools instead of eleven).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/3 in https://github.com/raidenyn/line-mcp/issues/256, from the RFC accepted by
the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Statement identity, Comparison
and writes, Cross-cutting concerns). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at d12b6ec: the one dependency, #255, merged as #272; there is no other start condition and no assumption in
force. Nothing in scope, criteria, contracts or dependencies has to change. One fact the task does not name: the HTTP host accepts JSON bodies up to 100 KB, which a long
statement exceeds (see Key Decisions, Size).

Assumptions, read in the code at d12b6ec (paths under `packages/bank-mcp/src`):
- An additive schema step gets its copy of `bank.db` by being a step — `ledger/backup.ts`, `upgrade` in `ledger/ledger-store.ts`.
- `LedgerStore.write` runs work in one database transaction with the retry key, and refused writes are not recorded — `write`, `replay`, `record` in `ledger/ledger-store.ts`. The answer of a write is kept as JSON for 24 hours, so it must not hold statement contents, or a deletion would leave them.
- A stateless fingerprint of a write and of the state it was planned on is an established pattern — `confirm_token` of `tools/manage-templates.ts`, `ledger/acknowledge.ts`.
- The base currency is set once and never changes — spec "Base currency set once". Accounts and cards cannot be deleted — `manage_accounts` has no such action.
- `holdsCardNumber` finds full card numbers in any writing — `ledger/standalone.ts`. `exactAmount` reads an exact decimal above zero, so signed and zero balances need a reader of their own — `ledger/additions.ts`.
- `express.json()` of `packages/mcp-runtime/src/host.ts` has the default limit, before authentication, for both servers.

Experiment on 2026-12-27 (scratch script, removed), with the packages of the repository: foreign keys are on in a connection; a unique index over
`COALESCE(bank_reference, '')` refuses a second row without a reference and accepts one with it; `express.json()` answers 413 to a body of
110 KB, and with `limit: '1mb'` accepts 900 KB.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; existing comments and user choices are kept — the task, Conditions.
- Only completed operations are offered: no compare, link, replacement of an open version, investigation or closure — the task, Guard and Out of scope.
- Every new write is behind the guard of m1/1 and is tested there, with reads that go on — the task, Guard.
- Writes check the retry key, the validation token and the revision; an overlap blocks automatic action before review — the task, contract "saved version".
- A copy of the ledger is made before the additive migration — the task, Guard.
- No new dependency, no live data, no change to messenger-only tools — the task.
- Existing tests are not changed or deleted to make them pass. Counts, step numbers and lists of names that the task extends are updated — the task, If it does not fit and criterion 5.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Schema steps are ordered and additive, and none is edited — the same spec, Ledger schema steps. Every `ledger_` table has an `owner` column — `contracts.test.ts`.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Cognitive complexity is at most 15 and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call and name in a skill exists on the server, and each bank tool is called in a skill — `packages/server/src/skills.test.ts`.

## Approach and alternatives

**Chosen: the agent sends the whole structured statement to `preview` and again to `save`, with a token between them.** The server keeps nothing
of a preview, so `preview` is read-only as the RFC says, and a restart in between loses nothing.

- Keeping the previewed statement on the server and saving it by its token: half the text to send, but a preview would store private data, against "`preview` reads only".
- Sending a statement page by page into a draft: smaller calls, but the arithmetic and the identity only exist for the whole, and each partial state would need rules of its own.

**Chosen: a statement with immutable versions, sections and entries in tables of their own.** The RFC fixes this storage. Overlaps are worked out on
each read, not stored: they are then right after every save and deletion. The task that lets the owner review an overlap (m1/7) stores that decision.

## Key Decisions

No owner answer was needed. Settled by the task or the RFC: the actions; the parts of the identity; immutable versions with entry ids; the formula
opening + debits − credits = closing per section and combined; drafts for missing pages, totals or wrong arithmetic; the refusal of another
billing currency; the token, retry key and revision; structured data only; deletion with the two warnings; no effect on spending.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Balances:** as printed on a card bill, what the owner owes: a debit raises it, a credit lowers it. For an account that holds money they are given with the opposite sign, so the one formula of the RFC holds. The guide says so.
- **Sections:** one per card of the account, and at most one without a card for the account itself. A card has to be in the ledger already. A section may have no entries.
- **Entry:** `transaction_date`, `transaction_time`, `posting_date`, `description`, `direction` (`debit` or `credit`), `billed_amount`, `original_amount` with `original_currency`, and `page`. There is no kind (fee, refund, payment): the RFC's model has none, and all of them count by their direction.
- **Dates:** a draft may have a date without its year, `MM-DD`, because statements omit it. A complete statement needs a complete period and, for each entry, at least one of the two dates and no date without a year. One date is enough because the RFC falls back to the purchase date when a posting date is missing.
- **Limits of dates:** 2000-01-01 to tomorrow in the timezone of the account's source, as for added payments. This also catches years of the Buddhist era.
- **Period:** `period_from` and `period_to` come with `period_basis`: `statement`, `adjacent_statement` or `owner`. Without both dates the statement is a draft. The server never derives them.
- **Posting outside the period:** a warning, with the day in another year that would fit when there is one. It does not make a draft, and purchase dates are never warned about.
- **Sum of the sections:** their opening and closing balances have to add up to those of the statement, else it is a draft. The RFC asks to check combined balances too, and otherwise a card whose purchases and payments are equal could be left out unnoticed.
- **Pages:** `page_count` and the list `pages` that were read; a missing one makes a draft, and an entry has to name a page that was read.
- **State:** the result of the checks, never an argument: `open` without a problem, else `draft`. `preview` says which one a save gives.
- **Identity:** account, statement date, set of cards and bank reference, compared exactly; no reference is a value of its own. Two extractions that differ in one of these are two statements, and the overlap shows it.
- **Identical submission:** the same content as the current version, whatever the order of sections, pages and entries: the saved version is returned and nothing is written, also with an old token and after the 24 hours of a retry key.
- **Changed submission, draft:** needs `statement_id` and `expected_revision` and becomes the next version; the older ones stay. A draft may get another date, reference or set of cards that way, since its first extraction was incomplete, but not another account or the identity of another statement.
- **Changed submission, open statement:** refused with `conflict`. Staging and switching versions is m1/7. Until then the owner can delete the statement and save it again. Refusing rather than storing an unusable version keeps to "expose only completed operations".
- **Overlap:** two statements of the owner that share a card, or are of one account and at least one has a section for the account itself, and that have the same date or periods with a common day. Both show it, it does not prevent a save, and `automatic_actions` is then `blocked`, as for a draft. It ends when one of them is deleted or corrected. No tool acts automatically yet; the next tasks read this field.
- **Token:** a fingerprint of the owner, the content, the statement it would extend with its revision, and the overlaps. Any change of these makes it stale.
- **Answer of a save:** ids, version, revision, state, codes of problems and ids of overlapping statements, no amounts, texts or references, because the answer is kept with the retry key.
- **Deletion:** a call without `confirm_token` shows what would go and the warnings; the second, with the token, `expected_revision` and a retry key, deletes. The record of retry keys stays, so that a late repeat of an old save does not bring the statement back.
- **Refused texts:** unknown fields at every level, so no file or password field; a full card number, the start of a PDF or something that looks like a credential in a description or a bank reference. The refusal names the field and does not repeat the text.
- **Size:** at most 20 sections, 200 pages and 500 entries. The host gets an option for the size of a JSON body, and the composed server sets 1 MB; the standalone messenger server keeps its limit. The longest allowed statement is below that.
- **Guard:** `BANK_RECONCILIATION_WRITES=off` refuses `save` and both calls of `delete`; `preview`, `list` and `get` go on.
- **Skill:** a new skill `save-statement` for what exists now. m1/8 completes it with the comparison.

## Work decisions

Design: detailed — identity, version, token and overlap are contracts that five later tasks build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — store, tool, tests and inventories build on each other, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data and a deletion.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step and the deletion.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews and head review (conductor instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- A changed submission for an open statement is refused; replacing it comes with m1/7.
- An overlap ends only when one of the statements is deleted or a draft is corrected; reviewing one comes with m1/7.
- The balances of the sections have to add up to those of the statement, else it is a draft.
- One complete date per entry is enough for an open statement.
- A posting date outside the period is a warning and does not make a draft.
- The composed server accepts JSON bodies up to 1 MB, through a new option of the host in `mcp-runtime`.
- The skill is a new one, `save-statement`.
- The credential sign also takes `api_key`, `apikey`, `api-key` and a listed word after an underscore (whole-branch review).
- The changed inventory tests and the added credential cases were accepted for the verify gate by a reviewer that edited nothing.
- Deferred, low: camelCase spellings such as `accessToken=` pass the credential check; an amount refusal of added payments names only the
  digits after the point; `docs/ARCHITECTURE.md` says a later statement makes a token stale, which holds only for an overlapping one.

## Open Questions

None.

## Questions to the owner

None were needed.
