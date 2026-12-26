## 1. Overrides

- [x] 1.1 Override `cross-spawn` and `skills` for `@fission-ai/openspec@2.1.1`, with the guard test and the `AGENTS.md` note; the lockfile holds no `tar` below 8.0.2 (evidence: package-manager.test.ts 9/9, openspec validate 14/14 at 854c946)
  - Verify: `pnpm exec vitest run tests/release/package-manager.test.ts && pnpm exec openspec validate --all --strict && ! grep -nE '^  tar@[1-7]\.' pnpm-lock.yaml`

## 2. Lockfile refresh and lint upgrade

- [x] 2.1 Refresh `cross-spawn` and `hono` in range; the lockfile holds only `cross-spawn` 7.1.1 or later and `hono` 4.13.26 or later (evidence: verify:tests 2549/2549 at 7c58525)
  - Verify: `pnpm install --frozen-lockfile && ! grep -nE '^  (cross-spawn@7\.(0\.|1\.0:)|hono@4\.13\.(1?[0-9]|2[0-5]):)' pnpm-lock.yaml && pnpm run verify:tests`
- [x] 2.2 Upgrade `eslint` and `typescript-eslint`; the lockfile holds no `minimatch` below 11.0.8, and lint and the peer check pass (evidence: check-peers OK, lint pass at c92f64a)
  - Verify: `! grep -nE '^  minimatch@([0-9]\.|10\.|11\.0\.[0-7]:)' pnpm-lock.yaml && node scripts/check-peers.mjs && pnpm run lint`

## 3. Final check

- [x] 3.1 Compare the open alerts with the lockfile (command in `plan.md`, Task 4; record the result as evidence when ticking), and pass the full check with both container images and the packed artifact (evidence: verify:all pass; all 24 open alert ranges exclude cross-spawn 7.1.2, hono 4.13.28, tar 8.2.1, minimatch 11.0.23 at 57908c5)
  - Verify: `pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
