Planning: detailed

# Read Flex Messages Implementation Plan

**Goal:** A payment that LINE sends as a flex message is one transaction with its merchant, whether or not a chat export has it too.

**Architecture:** `flex-message.ts` derives the text when messages are read and leaves out imported copies. The source port and `sample_messages` use it, and the ledger's compare ignores the merchant line when it matches a fetched notice with an imported one.

**Tech Stack:** TypeScript, vitest, better-sqlite3.

---

## Task 1.1: `packages/bank-mcp/src/flex-message.ts`

- [ ] **Step 1:** Write failing tests: a card with and without the `รายการ` line; that label followed by another label; nested boxes and spans; broken, missing and very deeply nested `FLEX_JSON`; no `ALT_TEXT`; another content type; one import and one card in one minute; two and two; two imports and one card; another minute.
- [ ] **Step 2:** Write `readableMessages` and `exportedText`. Walk the parsed JSON depth first; a node with `type: "text"` gives its `text`, or the joined `text` of its spans. Catch every error of the parse and the walk.
- [ ] **Step 3:** Failing tests for the port (`read`, `catchUp`, `fetchRange`) and `filterSampleMessages`, then use `readableMessages` in both. In the sample, apply `until` afterwards.

## Task 1.2: `packages/bank-mcp/src/ledger/compare.ts`

- [ ] **Step 1:** Failing tests in `refresh.test.ts` with texts like `[PAY 1 THB]` and `[PAY 1 THB]\nรายการ SHOP`: one for one carries over; two equal imported and one or both fetched are kept and flagged. The existing tests stay unchanged.
- [ ] **Step 2:** Key by minute and `exportedText(text)`.

## Task 1.3: `packages/bank-mcp/assets/presets/scb.json`

- [ ] **Step 1:** Failing tests that run the real preset through `matchTemplate` and `readFacts`: debit and credit, with and without balance, with and without merchant line; amount, direction, day, account, balance and merchant code; each text is read by exactly one template.
- [ ] **Step 2:** In `scb-credit-standard` and `scb-debit-standard` make the balance part optional and add the optional merchant line after `\]`.

## Task 2.1: end to end

- [ ] **Step 1:** `packages/server/src/ledger-import.test.ts`: import then fetch, fetch then import, a cache with both copies whose ledger recorded the imported one only, a checked transaction, two payments of one amount and minute, the effect of `apply_preset`.
- [ ] **Step 2:** Let `deliver` of the LINE mock take a flex message; smoke test with the `scb` preset: LINE to `list_transactions` with the merchant, then an import of the same notice that adds nothing.

## Task 2.2: documents

- [ ] **Step 1:** Guides `sample_messages.md`, `manage_templates.md`, `manage_accounts.md`, the description of `sample_messages`, `README.md`, `docs/ARCHITECTURE.md`, `specs/LINE_Chrome_API_Specification.md`.

Project checks: `./verify` after each task, `./verify task-end` before the pull request.
