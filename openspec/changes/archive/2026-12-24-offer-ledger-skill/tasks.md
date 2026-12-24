## 1. The skill and its offer

- [x] 1.1 Let the host of `mcp-runtime` send optional `instructions` to a client that connects, and none without them (spec Offer to install the skill). (evidence: host.test.ts 9 passed, verify fast passed at 5a2cca0)
  Verify: `pnpm run build && pnpm exec vitest run packages/mcp-runtime/src/host.test.ts`
- [x] 1.2 Serve `line://skills/expense-ledger`, send the instructions from the composed server only, and name the offer in the description of `ledger_status`; hold the skill to its limits beside the Skill check, and prove all of it on the compiled servers (specs Installed skill, Offer to install the skill, Install only after a yes, Index of the skills, Skills only in the composed server; acceptance criteria 1 and 2). (evidence: composition, skills, standalone, register-tools 67 passed, test:smoke 97 passed, broken wiring and a tool name in the skill fail, at b719f9c)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts packages/server/src/skills.test.ts packages/line-mcp/src/standalone.test.ts packages/bank-mcp/src/register-tools.test.ts && pnpm run test:smoke`

## 2. Skill trial

- [x] 2.1 Give the helper the scenario `offer`, and every other scenario the installed skill (spec Isolated agent of a trial). (evidence: lint and process-harness 14 passed at ed5d701)
  Verify: `pnpm run lint && pnpm exec vitest run tests/smoke/process-harness.test.ts && grep -q "offer: { prepare: reportScenario" tests/support/skill-trial.ts`
- [x] 2.2 Run the Skill trials on the texts of this branch and record every run in `trial.md` of this folder: the offer with a yes and a next session that uses the installed file, the offer with a no, the installed skill in a new session, all on Claude Code, and the installed skill once on OpenCode; for each the agent and model, the requests, the tool calls in order, the state of the ledger and what went wrong (acceptance criteria 3 and 4). (evidence: trial.md Result: passed, skills.test.ts passed at b0456ce)
  Verify: `for h in 'Offer, yes' 'Offer, no' 'Installed skill' 'OpenCode' 'State of the ledger' 'What went wrong'; do grep -q "^## $h" openspec/changes/offer-ledger-skill/trial.md || exit 1; done; grep -q '^Result: passed' openspec/changes/offer-ledger-skill/trial.md && pnpm exec vitest run packages/server/src/skills.test.ts`

## 3. Documents and gate

- [x] 3.1 Say in `README.md` how to install the skill by hand for Claude Code and OpenCode, and describe the installed skill, the offer and the changed trial in `docs/ARCHITECTURE.md`. (evidence: tests/release and openspec validate --all --strict passed at 934cb6f)
  Verify: `grep -q 'skills/expense-ledger/SKILL.md' README.md && grep -q 'Installed skill' docs/ARCHITECTURE.md && pnpm exec vitest run tests/release && pnpm exec openspec validate --all --strict`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record the result and the text for the pull request in `handoff.md` (acceptance criterion 5). (evidence: ./verify task-end passed at acaf37a)
  Verify: `test -s openspec/changes/offer-ledger-skill/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
