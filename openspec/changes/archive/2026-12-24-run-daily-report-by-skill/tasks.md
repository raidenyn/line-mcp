## 1. The skill

- [x] 1.1 Serve `line://skills/daily-report` with its row in the index and its name in both overviews and in the guide of `classify_transactions`, and hold it with the Skill check, whose ledger gets values for the new placeholders; the compiled server lists it (specs Daily report, Questions of the review, One write for the report, Only what the owner decided, Merchants before the review, Refused write, Final list, Questions about earlier reports; acceptance criterion 1). (evidence: skills, composition, register-tools 57 passed, test:smoke 97 passed, a wrong field in the skill fails the check, at fd4248d)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts && pnpm run test:smoke`

## 2. Skill trial

- [x] 2.1 Give the helper the scenario `daily-report` with its steps, which SIGUSR2 runs one after the other, and an agent that may search the web (specs Steps of a trial, Web search in a trial). (evidence: lint, process-harness 14 passed, an identify-merchant trial printed 9 rows, at 4814868)
  Verify: `pnpm run lint && pnpm exec vitest run tests/smoke/process-harness.test.ts && grep -q "prepare: reviewScenario, steps: REVIEW_STEPS, search: true" tests/support/skill-trial.ts`
- [x] 2.2 Run the Skill trial on the texts of this branch and record every run in `trial.md` of this folder: a report of two pages with a row without a category and a correction, a day on which every row has a category, a day with an unknown merchant and a refund, and a refused write while LINE cannot be read; with the agent and model, the requests, the tool calls in order, the shown figures beside those of the tool, the state of the ledger and what went wrong (acceptance criteria 2, 3 and 4). (evidence: trial.md Result: passed, skills.test.ts 29 passed, at f695f09)
  Verify: `for h in 'Two pages' 'Every row has a category' 'Unknown merchant' 'Refused write' 'Figures' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/run-daily-report-by-skill/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/run-daily-report-by-skill/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe the skill, its use of `identify-merchant` and the steps of a trial in `docs/ARCHITECTURE.md`, and name the skill's job in `README.md`. (evidence: tests/release 271 passed, openspec validate --all --strict passed, at 458bd7b)
  Verify: `grep -q 'period-report,daily-report,identify-merchant,expense-ledger' docs/ARCHITECTURE.md && grep -q 'SIGUSR2' docs/ARCHITECTURE.md && grep -q 'run the daily report' README.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record the result and the text for the pull request in `handoff.md` (acceptance criterion 5). (evidence: ./verify task-end passed at dd32351)
  Verify: `test -s openspec/changes/run-daily-report-by-skill/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
