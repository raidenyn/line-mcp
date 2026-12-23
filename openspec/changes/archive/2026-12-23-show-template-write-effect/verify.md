# Verification Report

**Change**: `show-template-write-effect`
**Checked head**: `3ff25506dbd2aa5bbf90b6f4d4d230ab098ba85d`
**Checked tree**: `337696d2f7bfdde83d561f281d2e6fdff78c5624`
**Iteration**: `1`
**Verifier**: `claude-sonnet-5-6 (openspec-verify-change)`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
12 items (1 change, 11 specs), 12 passed, 0 failed
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

6 of 6 ticked, each with its evidence reference. No incomplete task.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| expense-ledger | ✗ pending sync | 8 added and 3 modified requirements; archive syncs them |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Two calls, key before state checks | § Flow of a write | Template writes in two calls; Idempotent writes | none |
| Overlaps only between a written and another active template | § Check | Overlaps block a template write | none |
| Five failures stop a template; only a written stopped one blocks | § Check rule 4, § Flow | Template that fails in the check | none |
| Effect from the writer's own record | § Flow, § Token | Basis of the effect | none |

All 11 requirements have an implementation (`ledger/template-check.ts`, `tools/manage-templates.ts`, `ledger/ledger-store.ts`), and the 43 scenarios have code and, by reading, a test (idempotency expiry and replay by the ledger tests that existed).

**Drift warnings** (non-blocking):

- The guide says a missing name is `not_found` on a confirming call; the code and the spec answer `conflict` there (deferred low of the apply review).
- The advertised `template` schema forbids unknown fields that the handler drops (deferred low).
- `preset_name: "constructor"` answers `internal_error`, not `not_found` (deferred low).

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `cf6bfa0..fde771e`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` (lint, build, strict OpenSpec validation, unit, architecture, release, smoke) | AGENTS.md, pre-PR gate | passed | run at fde771e; only `apply.md` and `brainstorm.md`, both outside the checked tree, changed since |
| Commit messages | AGENTS.md | passed | `commits lint --range origin/main..HEAD` after the record |
| `pnpm run verify:all` | AGENTS.md, only for Docker or line-client packaging changes | not required | neither changed |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — the three drift warnings of section 4; ready for the finalize artifact
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
