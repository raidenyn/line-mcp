## Why

The owner misses bank alerts, mostly for small purchases and supplementary cards, so monthly spending is understated. The accepted statement reconciliation RFC will find the missing payments by comparing bank statements with the ledger. That needs a statement the server can trust: every page read, the arithmetic exact, each entry with an id that stays. Today nothing of a statement can be stored, so an interrupted review starts over and a wrong extraction goes unnoticed.

## What Changes

- New tool `reconcile_transactions` with the actions `preview`, `save`, `list`, `get` and `delete`.
- `preview` checks a structured statement and writes nothing: pages, period, dates, opening + debits − credits = closing for each card section and for the whole, and that the sections add up to the whole. An entry without a complete date makes a draft. A posting date outside the period is only a warning, and an older purchase date is not flagged. It answers with the problems, the warnings, the overlaps and a validation token.
- `save` stores the previewed statement as an immutable version with its own entry ids. It is `open` without a problem and `draft` otherwise. It needs the token and a retry key, and to extend a draft its id and revision. An identical submission returns the saved version. An open statement is never replaced.
- A statement in another currency than the base currency is refused, naming both.
- Statements with overlapping coverage are flagged, and automatic actions are blocked for them and for drafts.
- `list` and `get` return what was saved, also after a restart.
- `delete` removes a statement with everything saved of it, in two calls, after it warned about backups and lost replay protection.
- No action changes a transaction or a total.
- New skill `save-statement` with calls of all five actions.

**Upgrade of a ledger**
- From: fourteen schema steps.
- To: step 15 adds the tables of statements, versions, sections and entries, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored row changes.

**Rollback guard**
- From: `BANK_RECONCILIATION_WRITES=off` refuses writes to standalone accounts, additions and adjustments.
- To: it also refuses `save` and `delete` of statements. Reads and `preview` go on.
- Impact: non-breaking; the default stays `on`.

**Size of a request**
- From: both servers refuse a JSON body above 100 KB.
- To: the composed server accepts 1 MB, enough for the longest allowed statement. The standalone messenger server is unchanged.

Not in this change: comparing with the ledger, links, additions from a statement, replacing an open version, reviewing an overlap, settlements, closure. Such actions are refused and not advertised.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: checking, saving, resuming and deleting bank statements; their identity, versions, problems, warnings and overlaps; schema step 15; retry keys, revisions and the guard for the new writes; twelve bank tools and seventeen tools in the composed server; the size of a request.
- `agent-skills`: the skill `save-statement`, six skills in the image, and a trial that allows twelve bank tools.

## Impact

- `packages/bank-mcp`: `ledger/` (schema step, new modules for the statement and its store), `tools/` (one new tool), resources, guides, skills, tests.
- `packages/mcp-runtime`: an optional size limit for JSON bodies. `packages/server`: sets it; composition, overview, skill, isolation and rollback tests.
- `tests/`: smoke, Docker smoke and trial helpers.
- Docs: `README.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `AGENTS.md`: tool counts, statements, the guard; the counts in `Dockerfile`, `docker-compose.yml` and `.github/workflows/ci.yml`, so that `pnpm run verify:all` is required.
- API: additive. No new dependency.
- Privacy: statement entries are stored in `bank/bank.db` until the owner deletes them. There is no field for a file or a credential; a text with a full card number, the start of a PDF or a recognisable credential is refused, and the guide and the skill forbid sending any.
- Operation: an older version ignores the new tables.

## Design constraints

Copied from the task [statement-reconciliation/m1/3](https://github.com/raidenyn/line-mcp/issues/256).

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/3](https://github.com/raidenyn/line-mcp/issues/256)
- **Decisions this task implements:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (each provisional through M1). Produces "saved version": owner, account, date, cards and bank reference identify a cycle; immutable version and entry ids, coverage and exact controls; preview supplies the current validation token; writes check retry key, token and revision; the overlap flag blocks automatic action before review. Consumes "standalone source" (m1/1) and "added transaction" (m1/2).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
