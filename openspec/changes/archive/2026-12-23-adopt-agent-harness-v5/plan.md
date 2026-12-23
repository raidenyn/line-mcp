# Adopt agent harness v5 (tools) Implementation Plan

**Goal:** Carry out the PR 1 rows of the table in `proposal.md`.

**Architecture:** Copied tools under `.agents/harness/`, settings in `.agents/harness.json`, repository rules in
`.agents/hooked-rules/`, git hooks in `.githooks/`. Tests in `tests/release/` pin the wiring.

**Execution:** inline, in the host worktree. Most steps change the same few files, so tasks do not run in parallel.

---

- [x] **Task 1 (1.1, 1.2):** run each tool's `update`; replace `command`, `editFiles` with `gates`; change the pinned
  tests first; delete the edit run.
- [x] **Task 2 (2.1 to 2.3):** point the commit tests at the new checker and add one seed per rule; install; move the
  hooks; switch CI; drop the packages with `pnpm remove`.
- [x] **Task 3 (3.1 to 3.3):** install the engine before its plug-in; write `commit-types`, `repo-pr-verified`,
  `repo-protected-paths`, `repo-no-publish` and `repo-docs-in-same-pr`; generate the pointers; trim `AGENTS.md`.
- [x] **Task 4 (4.1, 4.2):** docs; the live and fresh-clone proofs.
