## 1. The check

- [x] 1.1 Add Biome 2.6.12, `biome.json` with the limit of 15 and the frozen files, and `scripts/complexity.mjs` with `--check` and the score listing. Outcome: the current code passes with no change to production code, a function that scores 16 fails and one that scores 15 passes, a listed file cannot grow, suppressions and nested configs fail, and `pnpm run complexity <path>` prints the scores of that path. (evidence: tests/release/complexity.test.ts and node scripts/complexity.mjs --check at 344f058)
  Verify: `pnpm exec vitest run tests/release/complexity.test.ts && node scripts/complexity.mjs --check`

## 2. The verification levels

- [x] 2.1 Run the check as its own `turn-end` command and in `pnpm run lint`, and guard `biome.json`. Outcome: the turn-end level, `lint` and the CI job `check` all run it, and the release tests hold that. (evidence: verify-entrypoint and agent-policy tests, verify-gate check and lint at 893c7ff)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts tests/release/agent-policy.test.ts && node .agents/harness/verify-gate/cli.mjs check && pnpm run lint`

## 3. Guidance and documentation

- [x] 3.1 State the limit in `AGENTS.md` within 200 lines and add the hooked rule for the planning and apply skills. Outcome: both hosts get the rule text at these skills, and the pointers are current. (evidence: agent-policy tests, instruction-files lint, rule-engine check and pointers --check at 24e86ce)
  Verify: `pnpm exec vitest run tests/release/agent-policy.test.ts && node .agents/harness/instruction-files/cli.mjs lint && node .agents/harness/rule-engine/cli.mjs check && node .agents/harness/rule-engine/cli.mjs pointers --check`
- [x] 3.2 Describe the check in `docs/ARCHITECTURE.md`. Outcome: the verification ladder and the agent hooks paragraphs match the configuration. (evidence: grep and openspec validate --all --strict at 8159024)
  Verify: `grep -c 'scripts/complexity.mjs' docs/ARCHITECTURE.md && pnpm exec openspec validate --all --strict`

## 4. Proof

- [x] 4.1 Prove in a scratch clone that the gate blocks and flags, and record the measured time. Outcome: `handoff.md` holds the outputs for a function above the limit, a grown listed function, a limit raised after a failure, and the time of the command, for the pull request text. (evidence: handoff.md proof runs and ./verify at c1bf830)
  Verify: `./verify`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
