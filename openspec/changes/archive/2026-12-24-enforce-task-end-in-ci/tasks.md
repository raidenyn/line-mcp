## 1. Drift test

- [x] 1.1 A release test fails when a command or suite of the gate or of `verify:all` has no counterpart in the required CI jobs, or when a condition could skip one. (evidence: release tests 231/231; the test fails for each of four mutations, see `handoff.md`)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts`

## 2. Rule and documentation

- [x] 2.1 A hooked rule says, when a pull request is created, readied or merged, that `main` enforces both gates through its required checks; `AGENTS.md` points to it within its 200 lines and `docs/ARCHITECTURE.md` describes it. (evidence: release tests, instruction-files lint and rule pointers)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts && node .agents/harness/instruction-files/cli.mjs lint && node .agents/harness/rule-engine/cli.mjs pointers --check`

## 3. Proof

- [x] 3.1 The CI commands fail for a lint break, an invalid spec and a failing smoke test; commands and results are in `handoff.md`. (evidence: scratch clone of 6dcb457)
  Verify: see `handoff.md`
