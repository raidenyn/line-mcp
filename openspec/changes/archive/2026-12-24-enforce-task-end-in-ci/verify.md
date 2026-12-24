# Verification Report

> Describes the first version of this change, a CI job `verify-task-end`, which the owner replaced in the review of #219. The current design is in `brainstorm.md` and `design.md`.

**Change**: `enforce-task-end-in-ci`
**Checked head**: `4af92954851ec62b39050033968c7f030beb8279`
**Checked tree**: `37a1a0bec351d1738c347b3064572e617eca5a6a`
**Iteration**: `1`
**Verifier**: the apply session (claude-sonnet-5-6), by `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**: 14 items, 14 passed, 0 failed.

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| agent-verify-hooks | ✗ pending sync | The ADDED requirement "CI runs the full level"; synced at archive. |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Decision 1 | checkout with history, install, build, then `./verify task-end` | "with the history of `origin/main` in the checkout and the packages built" | None |
| Decision 2 | no `name`, `if`, `needs` or `continue-on-error` | "MUST NOT be skipped by a condition" | None |

**Drift warnings** (non-blocking): None. All three scenarios of the delta are covered by `.github/workflows/ci.yml`, the contract tests and `gate-breaks.sh`; the "Push to main" scenario is proved only by the CI run after the merge.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `136374c..d57498f`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` | `AGENTS.md`, Pre-PR gate | passed in 83 s | run after the record, on the checked tree |

`pnpm run verify:all` is not required: no Dockerfile, `docker-compose.yml`, line-client packaging or `assets` changed.

---

## Overall Decision

- [x] ✅ PASS — ready for the finalize artifact

**Next step**: finalize.
