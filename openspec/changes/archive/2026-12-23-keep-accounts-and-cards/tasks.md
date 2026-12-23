## 1. Accounts and cards (`packages/bank-mcp`)

- [x] 1.1 Add schema step 4 and the account and card methods of `LedgerStore` (`ledger/accounts.ts`, `ledger/schema.ts`, `ledger/ledger-store.ts`), with store tests for the upgrade from step 3, the unique identifier across accounts and cards, clearing and moving, revisions, replayed keys and no-ops (design § Schema step 4, Actions of `manage_accounts`; spec Ledger schema steps, Identifier of an account or card, One level of cards, Optimistic revisions). (evidence: ledger-store.test.ts 36 passed at 2fdaa89)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
- [x] 1.2 Add the six actions to `manage_accounts` and the paged account and card lists, with tool tests for creating, changing and listing, a card under a card, another owner's ids, refused arguments, `setup_required` and 52 records over two pages (design § Actions of `manage_accounts`, Lists; spec Accounts and cards, One level of cards, Accounts are private to their owner, Paged account and card lists, Paged source lists; acceptance criteria 1 (paging) and 3 (writes)). (evidence: ledger-tools.test.ts and register-tools.test.ts 43 passed at 3c74695)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts packages/bank-mcp/src/register-tools.test.ts`

## 2. List

- [x] 2.1 Show `account` and `card` on the rows of `list_transactions` and make the filters `accounts` and `cards` work, with tool tests for an account with two cards, an account added after its transactions, a cleared and moved identifier, a card moved to another account, a message that changes its identifier, and ids of another owner or of the other kind (design § Tie and filters; spec One level of cards (Move within the source), Account of a transaction, Account and card filters, Transaction row, Names in a filter; acceptance criteria 1, 2 and 3 (filter)). (evidence: filter.test.ts and tools tests 141 passed at ef99ca5)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/tools`

## 3. Docs and gate

- [x] 3.1 Update the guides of `manage_accounts` and `list_transactions`, both overview guides, the guide description in `resources.ts`, `README.md`, `docs/ARCHITECTURE.md` and the Purpose sentence of `openspec/specs/expense-ledger/spec.md` for accounts, cards, matching and the two filters (design § Documentation). (evidence: lint, build, composition and release tests 231 passed, doc greps at 54b2c48)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && for f in packages/bank-mcp/docs/guide/overview.md packages/server/docs/guide/overview.md packages/bank-mcp/docs/guide/tools/manage_accounts.md README.md; do grep -q add_card "$f" || exit 1; done && grep -q ACCOUNT_JOIN docs/ARCHITECTURE.md && grep -q 'cards under them' openspec/specs/expense-ledger/spec.md && ! grep -qE 'accounts.*none can exist' packages/bank-mcp/docs/guide/tools/list_transactions.md && ! grep -qE '(Account|Card) ids\. None exists yet' packages/bank-mcp/src/ledger/filter.ts`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record its result, the change size and the changed existing assertions in `handoff.md`. (evidence: verify task-end passed at 616c325)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
