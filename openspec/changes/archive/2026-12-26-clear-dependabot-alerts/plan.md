Planning: detailed

# Clear the Dependabot alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution is `direct`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock only patched versions of `cross-spawn`, `hono`, `tar` and `minimatch`.

**Architecture:** Two version-scoped pnpm overrides below the pinned OpenSpec CLI, an in-range lockfile refresh, and an upgrade of the lint tools. A release test guards the overrides.

**Tech Stack:** pnpm 12.18.0, vitest, ESLint, OpenSpec 2.1.1.

**Spec:** `specs/workspace-package-management/spec.md` and `design.md` in this folder.

## Global Constraints

- Let pnpm write `pnpm-lock.yaml`; never edit it by hand.
- Do not add an entry to `allowBuilds`. If an install meets a new build script, stop and review it by `openspec/decision-policy.md`.
- Keep `@fission-ai/openspec` at `2.1.1`, and use `pnpm exec openspec`: the global `openspec` may be another version.
- `AGENTS.md` has 197 lines and may have at most 200.
- Each function has a cognitive complexity of at most 15.
- Run `./verify` before each commit. Tick the task in `tasks.md` with its evidence.

## Review Focus

- An OpenSpec upgrade that leaves the overrides behind: the test of Task 1 must fail and name them.
- An override added without a review: the same test must fail.

## Order

The tasks run in this order, since each one rewrites `pnpm-lock.yaml`. After Task 1, `cross-spawn` 7.0.6 is still locked for the other dependents, and `hono` and `minimatch` are unchanged; this is expected. After Task 2, only `minimatch` 10.2.6 is left. Lint and tests pass in each of these states.

---

### Task 1: Overrides (tasks.md 1.1)

**Files:**
- Modify: `tests/release/package-manager.test.ts`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `AGENTS.md`

**Interfaces:**
- Produces: the `overrides` entries that Tasks 2 and 3 keep in the lockfile.

- [ ] **Step 1: Write the failing test.** Import `parseAllDocuments` beside `parse` from `yaml`. Add a helper `lockedPackages(): Set<string>` that returns the keys of the `packages` maps of all YAML documents in `pnpm-lock.yaml` (the file holds more than one, so `parse` throws). Add after the test for the build allowlist:

```ts
it('ties every dependency override to a locked version of its dependent', () => {
  const selectors = Object.keys((readWorkspaceConfig()?.overrides ?? {}) as Record<string, string>).sort();
  expect(selectors).toEqual([
    '@fission-ai/openspec@2.1.1>cross-spawn',
    '@fission-ai/openspec@2.1.1>skills',
  ]);
  const locked = lockedPackages();
  const stale = selectors.filter((selector) => !locked.has(selector.split('>')[0]));
  expect(stale, 'overrides whose dependent is no longer locked').toEqual([]);
});
```

- [ ] **Step 2: See it fail.** Run `pnpm exec vitest run tests/release/package-manager.test.ts`. Expected: 1 failed, `expected [] to deeply equal [ …(2) ]`.

- [ ] **Step 3: Add the overrides** at the end of `pnpm-workspace.yaml`:

```yaml

# OpenSpec 2.1.1 pins cross-spawn 7.0.6 and skills 1.8.1 (which needs tar 7)
# exactly, and both have open security alerts (#248). Each entry names the
# version it was reviewed for: when you upgrade OpenSpec, remove the entries
# whose fixed versions it brings itself, and review the others again.
overrides:
  '@fission-ai/openspec@2.1.1>cross-spawn': ^7.1.1
  '@fission-ai/openspec@2.1.1>skills': ^1.12.2
```

- [ ] **Step 4: Update the lockfile.** Run `pnpm install`. Expected: `skills@1.12.2` and `tar@8.2.1`, or later in range, and no `tar@7`.

- [ ] **Step 5: Check the stale case.** Replace `openspec@2.1.1` with `openspec@2.4.2` in `pnpm-lock.yaml` for one run of the test. Expected: it fails with `overrides whose dependent is no longer locked`. Take a copy of the file before the edit and put that copy back after the run; `pnpm install --frozen-lockfile` then succeeds.

- [ ] **Step 6: Document it.** In `AGENTS.md`, add two lines after the `allowBuilds` item:

```markdown
- `overrides` lists security overrides, each tied to one exact dependent version;
  `tests/release/package-manager.test.ts` holds the reviewed list.
```

- [ ] **Step 7: Check and commit.** Run the `Verify:` command of 1.1 and `./verify`. Commit `fix(deps): override the vulnerable packages below OpenSpec`.

### Task 2: In-range refresh (tasks.md 2.1)

**Files:**
- Modify: `pnpm-lock.yaml`

**Interfaces:**
- Consumes: the overrides of Task 1.

- [ ] **Step 1: Refresh.** Run `pnpm up -r --depth Infinity --lockfile-only cross-spawn hono`, then `pnpm install --frozen-lockfile`. Expected: `cross-spawn@7.1.2` and `hono@4.13.28`, or later inside `^7` and `^4`, each as the only version. `git diff --name-only` lists no `package.json`.

- [ ] **Step 2: Check and commit.** Run the `Verify:` command of 2.1 and `./verify`. Commit `fix(deps): refresh cross-spawn and hono`.

### Task 3: Lint upgrade (tasks.md 2.2)

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`

- [ ] **Step 1: Upgrade.** Run `pnpm up -w eslint@^10.17.0 typescript-eslint@^8.77.0`. Expected: `package.json` changes only these two ranges, and `minimatch@11.0.23` or later is the only version.

- [ ] **Step 2: Check and commit.** Run the `Verify:` command of 2.2 and `./verify`. The rehearsal needed no source change; if a newer release reports a finding, fix the code and disable no rule. Commit `build(deps): upgrade eslint and typescript-eslint`.

### Task 4: Final check (tasks.md 3.1)

- [ ] **Step 1: Compare the alerts.** Run:

```bash
gh api --paginate 'repos/raidenyn/line-mcp/dependabot/alerts?state=open&per_page=100' \
  -q '.[]|[.number,.dependency.package.name,.security_vulnerability.vulnerable_version_range]|@tsv'
```

Every range must exclude the locked version of its package. An alert that is new since the plan and that an in-range refresh fixes is refreshed here. Any other new alert goes by `openspec/decision-policy.md`.

- [ ] **Step 2: Full check.** Run `pnpm run verify:all` in the foreground with a timeout of 600 s. Expected: exit 0, with both images built and the smoke and pack checks passed.

- [ ] **Step 3: Record.** Commit the ticked `tasks.md`.

After the merge, Dependabot closes the alerts by itself once it has read `main` again. The alerts still read `open` in the pull request, so its description says this and lists no dismissal.
