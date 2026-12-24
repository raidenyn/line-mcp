## 1. Drift test

- [x] 1.1 A release test fails when a command or suite of the gate or of `verify:all` has no counterpart in the required CI jobs, or when a condition could skip one. (evidence: release tests 231/231; the test fails for each of four mutations, see `handoff.md`)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts`

## 2. Documentation

- [x] 2.1 `AGENTS.md` says, within its 200 lines, that `main` enforces both gates through its required checks, and `docs/ARCHITECTURE.md` describes it. (evidence: release tests 231/231 and instruction-files lint)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts && node .agents/harness/instruction-files/cli.mjs lint`

## 3. Proof

- [x] 3.1 The CI commands fail for a lint break, an invalid spec and a failing smoke test; commands and results are in `handoff.md`. (evidence: scratch clone of 6dcb457)
  Verify: see `handoff.md`
