## 1. Templates (`packages/bank-mcp`)

- [x] 1.1 Add `timezone` and `active` to a saved template, `templateRevision`, `TemplateStore.setActive` and the on-disk form of a deactivated template to `template-store.ts`; leave deactivated ones out in `filterByTime`; keep the loader of v0.2.0 as `tests/support/template-store-v0.2.0.ts` and prove the rollback with it; write the decision record `openspec/archived/design/expense-ledger/adr-template-storage.md` (design § Template revision, File format, Deactivation, Decision record; spec Template revision, Deactivated template, Template files after a rollback; acceptance criterion 4). (evidence: Verify of 1.1 passed, 52 tests at 5734a53)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/template-store.test.ts packages/bank-mcp/src/template-rollback.test.ts && test -s openspec/archived/design/expense-ledger/adr-template-storage.md`
- [x] 1.2 Add `deactivate` and `reactivate` to `manage_templates`, check and canonicalise `timezone` on save, name the templates that stay deactivated in the answers of `upsert` and `apply_preset`, and tell the agent in the description to add a new template for a new message format (design § Deactivation, Timezone of a template; spec Deactivated template, Timezone of a template, Guidance for a new message format). (evidence: Verify of 1.2 passed at de0f24f)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts`

## 2. Ledger (`packages/bank-mcp`, `packages/server`)

- [x] 2.1 Read a date without an offset in the timezone of its template: `readDate` in `ledger/dates.ts`, `readFacts` in `ledger/facts.ts` and the type of `matchTemplate` (design § Timezone of a template; spec Date of a transaction; acceptance criterion 3). (evidence: Verify of 2.1 passed at dd65ec7)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/dates.test.ts packages/bank-mcp/src/ledger/facts.test.ts packages/bank-mcp/src/transaction-parser.test.ts`
- [x] 2.2 Add schema step 6 and read every recorded message again when the template revision differs from the one last applied: the plan in `ledger/refresh.ts`, the revision, the due marks, the `unreadable` mark and the reused statements in `ledger/ledger-store.ts` (design § Schema step 6, Refresh, Outcome of a re-read, Prepared statements; spec Ledger schema steps, Reading again after a template change, Interrupted reading after a template change, Changed message that no template reads, Ingest record, Bounded retries, Unloadable templates, Timezone of a read; acceptance criteria 1 and 2). (evidence: Verify of 2.2 passed, 608 tests at a5ed6b4; one regex timeout under load on the first run)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools`
- [x] 2.3 Prove with two principals over HTTP that a template write of one owner reaches the transactions of both, with the test "applies a template write of one owner to the transactions of both" in `packages/server/src/ledger-isolation.test.ts` (design § Proof; spec Template change for every owner; acceptance criterion 5). (evidence: Verify of 2.3 passed at 2a1f600, after failing with the re-read line removed)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-isolation.test.ts && grep -q 'applies a template write of one owner' packages/server/src/ledger-isolation.test.ts`

## 3. Docs and gate

- [x] 3.1 Update the guides of `manage_templates`, `ledger_status`, `list_transactions` and `manage_accounts`, the guide overviews of the bank package and of the composed server, `README.md` and `docs/ARCHITECTURE.md` for the rescan, deactivation, the template timezone, the template revision and schema step 6. (evidence: Verify of 3.1 passed at 18d9649)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q 'reactivate' packages/bank-mcp/docs/guide/tools/manage_templates.md && grep -q 'templateRevision' docs/ARCHITECTURE.md && ! git grep -n -i 'only when LINE later serves' -- README.md docs packages`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record its result, the change size and the changed existing assertions in `handoff.md`. (evidence: ./verify task-end passed at 4ae1aff)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
