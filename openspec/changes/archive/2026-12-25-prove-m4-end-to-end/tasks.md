## 1. Skills and tests

- [x] 1.1 Give each rule of the skills one place, ask for no number in the set-up that no tool gives, and hold the exact list of the skills, the use of each bank tool, and the texts in both container images with tests (specs Rows in a report, Number of merchants in one message, Numbers of messages in the set-up, Frequent merchants first, Every bank tool in a skill, Skills in the container images; acceptance criterion 2). (evidence: skills, composition, register-tools tests 60/60 and lint at 1e7fa4e)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts && pnpm run lint`

## 2. The trial of the whole way

- [x] 2.1 Give the trial helper the scenario `end-to-end` with its two steps, print the cards with the state of the ledger, and let the LINE mock serve another text for a message it holds (specs Trials of the on-boarding, Trial from first use to a report, Isolated agent of a trial, Web search in a trial). (evidence: lint, mock-line-contract and process-harness tests 78/78 at 3c1ac19)
  Verify: `pnpm run lint && pnpm exec vitest run tests/smoke/mock-line-contract.test.ts tests/smoke/process-harness.test.ts && grep -q "prepare: wholeWayScenario, steps: WHOLE_WAY_STEPS, search: true, offer: true" tests/support/skill-trial.ts`
- [x] 2.2 Run the Skill trial `end-to-end` on the texts of this branch and record every run in `trial.md` of this folder: the offer and the install, the set-up, the report of the next day, and the weekly report while LINE cannot be read; with the agent and model, the requests, the tool calls in order, the figures beside those of the tools, the state of the ledger beside the answers of the owner, and what went wrong (acceptance criterion 1). (evidence: trial.md Result passed with the owner's acceptance, skills tests 30/30 at 4c3810b)
  Verify: `for h in 'First question and offer' 'Set-up' 'Next day' 'Weekly report during an outage' 'Figures' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/prove-m4-end-to-end/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/prove-m4-end-to-end/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe the four skills in `README.md` and the scenario in `docs/ARCHITECTURE.md`, count fourteen tools in `docs/RELEASING.md`, propose the component "Agent skills" in the RFC's Amendments, and record the search for old numbers in `handoff.md` (acceptance criterion 3). (evidence: greps, tests/release 271, openspec validate 14/14 at bce20b8)
  Verify: `grep -q 'fourteen (composed)' docs/RELEASING.md && grep -q 'end-to-end' docs/ARCHITECTURE.md && for s in on-board-owner daily-report period-report identify-merchant; do grep -q "^| .$s. |" README.md || exit 1; done; grep -q 'clarification: the component Agent skills' openspec/archived/design/expense-ledger/rfc-expense-ledger.md && grep -q 'clarification: the two live LINE assumptions' openspec/archived/design/expense-ledger/rfc-expense-ledger.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate and `verify:all` on the committed, clean checkout, and record the results, with that of `packages/server/src/ledger-rollback.test.ts`, and the text for the pull request in `handoff.md` (acceptance criteria 4 and 5). (evidence: verify task-end and verify:all passed at 0718b02)
  Verify: `test -s openspec/changes/prove-m4-end-to-end/handoff.md && ./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
