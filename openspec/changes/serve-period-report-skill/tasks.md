## 1. Skills of the server

- [x] 1.1 Serve `line://skills` and `line://skills/period-report` from `packages/bank-mcp/docs/skills/`, name the index in both overviews, and bring the lists of resources in `composition.test.ts` and `register-tools.test.ts` to the new rule (specs Index of the skills, Text of a skill, Period questions, Rows behind a reported figure, Report wording; Removed bank tools). (evidence: composition.test.ts and register-tools.test.ts, 23 passed at f4024e0)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts && test "$(grep -l 'line://skills' packages/*/docs/guide/overview.md | wc -l)" = 2`
- [x] 1.2 Add the Skill check, `packages/server/src/skills.test.ts`: it passes with the texts as delivered and fails, naming the skill and the word, for one broken text per kind (spec Skills in sync with the tools; acceptance criterion 2). (evidence: skills.test.ts 24 passed, three broken texts fail, eslint clean at 31812cf)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts && pnpm exec eslint packages/server/src/skills.test.ts`
- [x] 1.3 Prove both resources on the compiled composed server and in its image, and their absence on the standalone server, in the smoke test and the Docker smoke (spec Skills only in the composed server; acceptance criterion 1). (evidence: test:smoke 97 passed, docker-smoke 8 passed on images built from this checkout at 35bf309)
  Verify: `grep -q 'line://skills' tests/docker/docker-smoke.test.ts && pnpm run test:smoke && docker build -q --target server -t line-mcp-server:test . && docker build -q --target line-mcp -t line-mcp-standalone:test . && pnpm exec vitest run tests/docker/docker-smoke.test.ts`

## 2. Skill trial

- [x] 2.1 Add the helper `pnpm run skill-trial <scenario> <sign-in file>` with the scenarios `empty` and `period-report`. Stopped, it prints the state of the ledger; stopped at any moment, it leaves no folder and no process (spec Trial of a skill). (evidence: lint and 97 smoke tests passed, trial-smoke.sh ok at 80b617b)
  Verify: `pnpm run lint && pnpm run test:smoke && bash openspec/changes/serve-period-report-skill/prototype/trial-smoke.sh`
- [x] 2.2 Run the Skill trial of `period-report` with a fresh agent on the texts of this branch and record every run in `trial.md` of this folder: agent and model, requests, tool calls in order, each figure found in an answer, each point of Report wording, the state of the ledger, what went wrong (acceptance criterion 3). (evidence: trial.md Result: passed, four requests; skills.test.ts 24 passed at 03acda5)
  Verify: `for h in Requests 'Tool calls' 'Report wording' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/serve-period-report-skill/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/serve-period-report-skill/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe the skills, the Skill check and the Skill trial in `docs/ARCHITECTURE.md`, and name the skills in `README.md`. (evidence: tests/release passed, openspec validate --all --strict passed at 862ae5d)
  Verify: `grep -q 'Skill trial' docs/ARCHITECTURE.md && grep -q 'line://skills' README.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate and `verify:all` on the committed, clean checkout, and record the results and the text for the pull request in `handoff.md` (acceptance criterion 4). (evidence: ./verify task-end and verify:all passed at 3e81fed)
  Verify: `test -s openspec/changes/serve-period-report-skill/handoff.md && ./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
