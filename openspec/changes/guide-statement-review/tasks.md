## 1. The review in the skill

- [x] 1.1 Teach reading a bill in `packages/bank-mcp/docs/skills/save-statement.md`: "Account and cards", "Take the entries", the new "Days without a year", and the fetch in "Compare". Say the same about years in the guide `reconcile_transactions.md` and in the two date descriptions of `packages/bank-mcp/src/ledger/statements.ts`. Tests "agent procedure scenario 1" and "agent procedure scenario 2" in `packages/server/src/skills.test.ts` (spec Years that a bill leaves out, Years that stay open, One question about unknown cards, Reading a bill of several cards, Fetching for a bill, Saving a bank statement). (evidence: ./verify at 9b5cb25)
  Verify: `./verify`
- [x] 1.2 Lead the review to its end in the same skill: the bank message in "Compare" and "Link", "Settle the added payments" with `classify_transactions` and a second `compare`, and "Report what is left". Test "agent procedure scenario 3", and the one more `compare` in the list of `runs the calls of save-statement in their order` (spec Evidence of an amount conflict, Settling payments added from a bill, Report of what is left, Work left for later). (evidence: ./verify at 98d8d51)
  Verify: `./verify`
- [x] 1.3 Tell credits apart in the same skill: "Credits of the bill" with the call of `pair_refund`, and "Unlink, hide or delete". Test "agent procedure scenario 4" with the totals of each month and of both (spec Credits of a bill, Credits and holds that are not clear, Confirming a refund during a review, Unlinking, hiding and deleting). (evidence: ./verify at 03ab577)
  Verify: `./verify`

## 2. The way to it

- [x] 2.1 Name bank statements where an agent looks: the row in `packages/bank-mcp/docs/skills/index.md`, the description in `packages/bank-mcp/docs/skills/expense-ledger.md`, `packages/bank-mcp/src/resources.ts` and `packages/bank-mcp/src/skill-offer.ts`, with a test in `packages/server/src/skills.test.ts`; and describe the review in `README.md` and `docs/ARCHITECTURE.md` (spec Way to the statement skill). (evidence: ./verify at 7345ae5)
  Verify: `./verify && grep -q 'what is left' docs/ARCHITECTURE.md && grep 'save-statement' README.md | grep -q 'what is left'`

## 3. Gate

- [x] 3.1 Bring `handoff.md` of this change up to date, commit, and run the pre-PR gate on the clean checkout. (evidence: ./verify task-end at 9f1c5f5)
  Verify: `grep -q 'task-end' openspec/changes/guide-statement-review/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
