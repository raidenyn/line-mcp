## 1. Harness tools

- [x] 1.1 Update `hook-runtime` and `verify-gate`, set the two levels, add `./verify`
  - Verify: `./verify`
- [x] 1.2 Remove the edit run: `scripts/lint-file.mjs`, its tests and `editRun`
  - Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts`

## 2. Commit checks

- [x] 2.1 Install `commits` with this repository's settings and test every rule with a seeded message
  - Verify: `pnpm exec vitest run tests/release/commit-policy.test.ts`
- [x] 2.2 Move both git hooks to `.githooks/`, switched on by `prepare`
  - Verify: `pnpm exec vitest run tests/release/git-hooks.test.ts`
- [x] 2.3 Switch the `commit-policy` job and remove husky and commitlint
  - Verify: `pnpm exec vitest run tests/release/ci-commit-policy.test.ts`

## 3. Rules and instruction files

- [x] 3.1 Install `rule-engine` and `hooked-rules`, write the repository's rules
  - Verify: `node .agents/harness/rule-engine/cli.mjs check`
- [x] 3.2 Install `instruction-files`; replace the prose in `AGENTS.md`
  - Verify: `node .agents/harness/instruction-files/cli.mjs lint`
- [x] 3.3 Run every check in the CI `check` job and test it
  - Verify: `pnpm exec vitest run tests/release/agent-policy.test.ts`

## 4. Documentation and proof

- [x] 4.1 Update `docs/ARCHITECTURE.md` and `docs/RELEASING.md`
  - Verify: `git grep -niE "husky|commitlint" -- . ":!openspec/changes" ":!docs/superpowers"`
- [x] 4.2 Prove hooks in a fresh clone, tampering, and the gates; full level on a clean checkout
  - Verify: `./verify task-end`
