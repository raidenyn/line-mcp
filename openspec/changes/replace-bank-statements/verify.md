# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `replace-bank-statements`
**Checked head**: `66ab0665656778a0e2977198ef7bf825d8bd2ca4`
**Checked tree**: `cabf61a862c0354532fd8b05e72b508a3273c6c2`
**Iteration**: `1`
**Verifier**: the apply session (claude-sonnet-5-6), by `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
15 items, 15 passed, 0 failed
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

10 of 10, each with an evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| expense-ledger | ✗ pending sync | The Purpose is updated already; the requirements sync at archive |
| agent-skills | ✗ pending sync | Syncs at archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Match states | `active`, `rejected`, `reference`, `superseded` | Reference of an informational entry; Moved and kept links; Dropped links | none |
| Limits | 500 decisions, 100 overlap ids, 10 candidates | Invalid decisions about links; Review of a staged version | none |
| `discard` of another version | `nothing_staged` | Staged version of a statement; Records of another owner | none (scenario made precise during apply, listed in `brainstorm.md`) |

**Drift warnings** (non-blocking):

- None

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `6d53ce4..66ab066`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` | `AGENTS.md`, pre-PR gate | passed (295 s) | run after the record, same tree |
| `pnpm run verify:all` | `AGENTS.md`, only for Docker or line-client packaging changes | not required | the diff touches neither |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — none of the FAIL causes. Warning: scenario coverage was not mapped scenario by scenario (130 scenarios); it rests on the tests of each task and on the two whole-branch review rounds
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
