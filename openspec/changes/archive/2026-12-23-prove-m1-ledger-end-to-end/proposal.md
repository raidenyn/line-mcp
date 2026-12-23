## Why

The thirteen earlier tasks of M1 each proved their own part. Nothing proves the whole: that one owner can go from an empty ledger to a repaired
template on the compiled server, that a rollback to v0.2.0 finds its data after the ledger has run, and that the four contracts M2 to M4
build on are complete. Four assumptions the RFC assigned to M1 are also still open. M2 waits for this task.

## What Changes

- **A smoke scenario of the whole M1 flow**: register a source, import an export, catch up from LINE, list, lose LINE and see `incomplete`,
  request a time range again, repair a template with the two-call write, and see the open transaction revised.
- **A rollback test**: after M1 use of a data root, both databases have the definitions of v0.2.0 beside the ledger's tables, the legacy
  `categories` rows are the same, and the template loader of v0.2.0 returns the saved templates and aliases.
- **Contract tests** of the Source port, the Tool envelope, the Filter set and the Ledger data model in their complete M1 shape.
- **The four assumptions of M1**: Compare cost is measured and FX coverage reported. Session error and Hourly fetch are deferred to before
  the M4 release, as the owner approved on 2026-12-23. The RFC records all four as a clarification under `## Amendments`.
- **Documentation**: `docs/ARCHITECTURE.md` describes the new tests and the compare cost. The guide overviews name the ledger, and the one
  of the composed server gives the present place of the message cache, which it has wrong today.

No product code changes. Not in this change: a faster compare, behaviour of M2, the two live checks.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds a requirement that both databases keep the definitions of v0.2.0, which the server already does and no requirement says.

## Impact

- **New tests**: `packages/bank-mcp/src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`.
- **Changed test file**: `tests/smoke/mock-line-smoke.test.ts` gets one scenario and its route counts. No existing test changes.
- **Documents**: `docs/ARCHITECTURE.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/overview.md`, and
  `openspec/archived/design/expense-ledger/rfc-expense-ledger.md` (only `## Amendments`).
- **Unchanged**: product code, dependencies, the LINE mock, the standalone server.
- **Facts filled in for the task**: `npm run` is `pnpm run`; the table `fx_rates` is `ledger_fx_rates`; `request_range` takes no write keys.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/144
- **Decisions this task implements:** Single release, Cache-untouched, No-migration, Transaction-level consistency, Repeatable reads ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Source port](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#source-port), [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model), [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope), [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set): consumed, none changed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - Run `npm run verify:all`.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
