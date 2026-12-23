Planning: detailed

# Superspec and Conductor Guards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Install the last two harness guard tools, turn their rules on, and check both copies in CI.

**Architecture:** `conductor-guards` is a plug-in of the installed rule engine. Its own installer copies it from the
published release; `.agents/harness.json` names the rules and stops. `superspec-guards` is already copied and enabled by
the migration commit `a7d5c85`, so only its CI check, test and documentation are missing.

**Tech Stack:** Node, Vitest, GitHub Actions.

**Spec:** `proposal.md`, `design.md` and `specs/` in this folder.

## Global Constraints

- Install from the published release v5.0.0: the `harness-setup` skill's `assets/conductor-guards/cli.mjs`. If only a checkout is at hand, use the content of the tag `dist-v5.0.0` of `raidenyn/agentic-development-skills`.
- Never edit files under `.agents/harness/`.
- `AGENTS.md` has 199 lines and may have 200; two pointer lines come in.
- Commit messages follow Conventional Commits, lines of at most 100 characters.

## Review Focus

- A session outside a conductor run must never be held: no run mark, no stop. Pinned by the engine's own release tests; shown in Task 3.
- `gh pr ready --undo` must stay possible without a review line: it is in the rule's `exempt` list. Test in Task 1.
- `gh pr view` must not be gated. Test in Task 1.

## Task 1: Install and enable (tasks.md 1.1)

**Files:** modify `tests/release/agent-policy.test.ts`, `.agents/harness.json`, `.github/workflows/ci.yml`, `AGENTS.md`;
create `.agents/harness/conductor-guards/` by the installer.

- [ ] **Step 1: failing tests.** In `describe('agent harness')` add `'superspec-guards'` and `'conductor-guards'` to `TOOLS`. Add two cases:

```ts
it('turns on the guards of Superspec changes and conductor runs', () => {
  const { rules, stops } = JSON.parse(readFileSync('.agents/harness.json', 'utf8'))['rule-engine'];
  expect(rules).toEqual(expect.arrayContaining(['conductor-run', 'head-review-ready']));
  expect([...stops].sort()).toEqual(['conductor-phase-open', 'superspec-finalize-pending']);
  expect(readFileSync('.agents/hooked-rules/superspec-reminder.md', 'utf8')).toContain('stops: ["superspec-finalize-pending"]');
});
```

and `it('gates ready and merge, but not undoing or viewing')`: read `.agents/harness/conductor-guards/rules/head-review-ready.md`
with `parseRule`. `gh pr ready 5` and `gh pr merge 5 --auto` match a gate and no `exempt` pattern;
`gh pr ready 5 --undo` matches an `exempt` pattern; `gh pr view 5` matches no gate.

- [ ] **Step 2:** `pnpm exec vitest run tests/release/agent-policy.test.ts`. Expected: these cases and the tool list case fail.
- [ ] **Step 3: install.** `node <harness-setup>/assets/conductor-guards/cli.mjs install --repo .`; expected `conductor-guards 0.1.0 installed.`
- [ ] **Step 4: enable.** In `rule-engine` of `.agents/harness.json` add `conductor-run` and `head-review-ready` to `rules`, `conductor-phase-open` to `stops`. Run `node .agents/harness/rule-engine/cli.mjs pointers`.
- [ ] **Step 5: CI.** In the step "Check the agent harness copies and settings" add `node .agents/harness/superspec-guards/cli.mjs check` and `node .agents/harness/conductor-guards/cli.mjs check`.
- [ ] **Step 6: cap.** Rewrap prose in `AGENTS.md` until `node .agents/harness/instruction-files/cli.mjs lint` passes. Drop no statement.
- [ ] **Step 7:** run the task's `Verify:` command. Expected: all pass. Commit `chore(agents): add the Superspec and conductor guards`.

## Task 2: Documentation (tasks.md 2.1)

**Files:** modify `docs/ARCHITECTURE.md`: the "Agent hooks" bullet and the OpenSpec bullets.

- [ ] **Step 1:** "six" becomes "eight" with both names. Add: the turn-end holds for an unfinished Superspec change and an open conductor phase, the head review gate on ready and merge, the denial of a second writing subagent, and the denial of background subagents in a conductor run.
- [ ] **Step 2:** In the OpenSpec bullets name the schema's source (`raidenyn/superspec` v6, stamp `.superspec-source.yaml`, updated with `superspec-setup`), `openspec/decision-policy.md` and `openspec/superspec-updates/`.
- [ ] **Step 3:** run the task's `Verify:` command and commit `docs: describe the new guards and the Superspec source`.

## Task 3: Proof (tasks.md 2.2)

**Files:** create `handoff.md` in this folder from `openspec/templates/handoff.md`, with the results.

- [ ] **Step 1:** run the loop of the task's `Verify:` line: in a copy of `.agents` outside the repository, `check` of each tampered tool fails and names the file.
- [ ] **Step 2:** `head-review --pr 172` exits 0 with a notice: that pull request has no OpenSpec change. `head-review --pr 173` exits 1: it has a change and no review line.
- [ ] **Step 3:** the finalize stop's predicate, on a scratch folder that is a git repository with `openspec/changes/demo/apply.md` (`**Iteration**: 1`): `FINALIZE_CALL` below names `demo`; after adding `finalize.md` it names nothing. The hold itself needs a session that applied a change; it is shown live by this change after `apply.md` is written and recorded in `verify.md` or the pull request, not in this task.
- [ ] **Step 4:** `node .agents/harness/hook-runtime/cli.mjs check` exits 0, and the turn ends of this session, whose checkout has no run mark, are not held by the conductor stop.

`FINALIZE_CALL`, run from the repository root with the scratch folder in `$d`:

```bash
node --input-type=module -e 'const { finalizePending } = await import(process.cwd() + "/.agents/harness/superspec-guards/lib/finalize.mjs"); console.log(finalizePending([process.argv[1]], ["demo"]));' "$d"
```
