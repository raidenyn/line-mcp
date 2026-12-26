# Handoff — manage-standalone-accounts

## Change

- Change id: `manage-standalone-accounts`
- Change folder: `openspec/changes/manage-standalone-accounts/`

## State

- Current task: `3.1 write this handoff`, then the whole-branch review, the receipt, `verify.md` and finalize
- Head commit: `a071f4b` on `feat/254-manage-standalone-accounts-without-fetch`
- Tasks: `4` of `5` complete when this was written

## Verified

The four scenarios of issue #254 are the cases "standalone source 1" to "4" of
`packages/bank-mcp/src/tools/standalone-accounts.test.ts`, on a database file with the real tools.

- `pnpm exec vitest run packages/bank-mcp/src` — passed at `343c0a0` and `cb39c82` (1474 of 1474 at `cb39c82`)
- `pnpm exec vitest run packages/server/src/cli.test.ts packages/server/src/ledger-isolation.test.ts tests/smoke/mock-line-smoke.test.ts` — 48 of 48 at `99e7d35`
- `pnpm exec vitest run packages/server/src/composition.test.ts packages/server/src/skills.test.ts packages/bank-mcp/src/register-tools.test.ts tests/release` — 332 of 332 at `a071f4b`
- `pnpm exec openspec validate --all --strict` — 14 of 14 at `a071f4b`
- `./verify` — passed after each task

No schema step, no new dependency, no live LINE run. The one limit of `biome.json` that moved went down
(`ledger-store.ts`, 27 to 23).

## Remaining

- The whole-branch review, then finalize.
- Issue #255 (transactions for standalone accounts) can build on: `LedgerStore.requireReconciliationWrites()`, which
  each new write for accounts without LINE calls first, with a case in the "standalone source" contract of
  `contracts.test.ts`; `isLineSource` of `ledger/source-port.ts`; stable account and card ids; and `review_from` and
  `timezone` of the source.

## Risks

- An older version takes a standalone source for a chat and reports an error for it. `README.md` says to turn the new
  writes off instead, and to copy the data root before an older version is started on it.
