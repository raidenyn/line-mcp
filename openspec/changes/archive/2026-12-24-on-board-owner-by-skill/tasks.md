## 1. The skill

- [x] 1.1 Serve `line://skills/on-board-owner` with its row in the index and its name in both overviews, in `period-report` and in `daily-report`, describe the answer of `complete_import` in its guide, and hold the text with the Skill check, whose ledger gets values for the new placeholders; the compiled server lists it (specs Questions before the set-up, Start of the review, Import with the timezone of the owner, Templates shown before they are saved, New form of the messages of a bank, Frequent merchants first, First review, On-boarding that goes on later; acceptance criterion 1). (evidence: skills, composition, register-tools tests 59/59 and test:smoke 97/97 at 4649af7 plus this commit)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts && pnpm run test:smoke`

## 2. Skill trial

- [x] 2.1 Give the helper the scenarios `on-board-owner`, with its step, and `on-board-export`, with the export in the working folder and `curl` for the agent, and the accounts in the printed state (specs Trials of the on-boarding, Isolated agent of a trial, File and shell in a trial, Web search in a trial). (evidence: lint, process-harness 14/14, greps, daily-report helper run at 713c9be plus this commit)
  Verify: `pnpm run lint && pnpm exec vitest run tests/smoke/process-harness.test.ts && grep -q "'on-board-export': { prepare: exportScenario, search: true, upload: true" tests/support/skill-trial.ts && grep -q "steps: ON_BOARDING_STEPS, search: true" tests/support/skill-trial.ts`
- [x] 2.2 Run both Skill trials on the texts of this branch and record every run in `trial.md` of this folder: an on-boarding from an empty ledger that stops after the templates and goes on in a new session until nothing needs review, a new form of the messages, and an on-boarding with an export of one month; with the agent and model, the requests, the tool calls in order, the state of the ledger and what went wrong (acceptance criteria 2, 3 and 4). (evidence: trial.md, Result passed, second run of on-board-owner on 79c96b6, skills.test 29/29)
  Verify: `for h in 'Empty ledger' 'New session' 'First review' 'New form' 'Export' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/on-board-owner-by-skill/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/on-board-owner-by-skill/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe the skill and the two scenarios in `docs/ARCHITECTURE.md`, and name the skill's job in `README.md`. (evidence: greps, tests/release 271/271, openspec validate 14/14 on this commit)
  Verify: `grep -q 'identify-merchant,on-board-owner,expense-ledger' docs/ARCHITECTURE.md && grep -q 'line-export.txt' docs/ARCHITECTURE.md && grep -q 'set the ledger up with you' README.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record the result and the text for the pull request in `handoff.md` (acceptance criterion 5). (evidence: ./verify task-end passed at 61b7137)
  Verify: `test -s openspec/changes/on-board-owner-by-skill/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
