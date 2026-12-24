## 1. CI job

- [x] 1.1 `.github/workflows/ci.yml` has the job `verify-task-end`, which builds the packages and runs `./verify task-end` with full history; contract tests fail when its name, commands, history or triggers change, or when a condition could skip it or hide a failure. (evidence: verify-entrypoint and package-manager tests 20/20 and ./verify at a633480)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts tests/release/package-manager.test.ts`

## 2. Documentation

- [x] 2.1 `AGENTS.md` names the check as the CI form of `./verify task-end` within its 200 lines, and `README.md` and `docs/ARCHITECTURE.md` describe the job. (evidence: release tests 229/229, instruction-files lint and ./verify at 043ebb4)
  Verify: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts && node .agents/harness/instruction-files/cli.mjs lint`

## 3. Proof

- [x] 3.1 The job's own commands, read from `ci.yml`, fail in a scratch clone for a lint break and for a broken spec with a failing smoke test, and pass for a change to a package test only; command and result are in `handoff.md` for the pull request. (evidence: gate-breaks.sh exit 0, three cases as expected, at e8fbb56)
  Verify: `bash openspec/changes/enforce-task-end-in-ci/tools/gate-breaks.sh`
- [x] 3.2 The full gate passes on the committed tree. (evidence: ./verify task-end passed at 463cfdc)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
