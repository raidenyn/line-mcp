## 1. The skill

- [x] 1.1 Serve `line://skills/identify-merchant` with its row in the index and its place in both overviews, and hold it with the Skill check, whose ledger gets values for the new placeholders; the compiled server lists it (specs Unknown merchant, Content of a merchant search, Merchant stored after the owner confirmed, Answer for the asked row; acceptance criterion 1). (evidence: skills, composition, register-tools 55 passed, test:smoke 97 passed, a wrong field in the skill fails the check, at c1a5059)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts && pnpm run test:smoke`

## 2. Skill trial

- [x] 2.1 Give the helper the scenario `identify-merchant`, whose agent may search the web, and let the printed state list the rows of the ledger (specs Trial of a skill, Web search in a trial). (evidence: lint, process-harness 14 passed, a period-report trial printed 73 rows, at 7053cbf)
  Verify: `pnpm run lint && pnpm exec vitest run tests/smoke/process-harness.test.ts && grep -q "prepare: merchantScenario, search: true" tests/support/skill-trial.ts`
- [x] 2.2 Run the Skill trial on the texts of this branch and record every run in `trial.md` of this folder: one row with the code of a real merchant and two categories, then a code that no search explains and a row without a code, then a code that two merchants match; with the agent and model, the requests, the tool calls in order, every search, the state of the ledger and what went wrong (acceptance criteria 2 and 3). (evidence: trial.md Result: passed, skills.test.ts 29 passed, at 320befd)
  Verify: `for h in 'Real merchant' 'Unknown code and no code' 'Two merchants' 'Searches' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/identify-unknown-merchant/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/identify-unknown-merchant/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe the skill, who writes the answer, and the web search of the trial in `docs/ARCHITECTURE.md`, and name the skill's job in `README.md`. (evidence: tests/release 271 passed, openspec validate --all --strict passed, at 08f6e80)
  Verify: `grep -q 'period-report,identify-merchant,expense-ledger' docs/ARCHITECTURE.md && grep -q 'WebSearch' docs/ARCHITECTURE.md && grep -q 'web search' README.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record the result and the text for the pull request in `handoff.md` (acceptance criterion 4). (evidence: ./verify task-end passed at 40da876)
  Verify: `test -s openspec/changes/identify-unknown-merchant/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
