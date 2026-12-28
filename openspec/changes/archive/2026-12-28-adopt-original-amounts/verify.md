# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `adopt-original-amounts`
**Checked head**: `e06ac3532076a89498708a4aed6dd19c9f9d1f69`
**Checked tree**: `9479dfd19fcaf54dcc972c7c8026ad51eae70eec`
**Iteration**: `2`
**Verifier**: the implementing session (Claude Code), with `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
items 15, passed 15, failed 0
```

| Item | Type | Issues |
|---|---|---|
| — | — | — |

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

11 of 11, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| expense-ledger | ✗ pending sync | the archive step of finalize syncs it |
| agent-skills | ✗ pending sync | the archive step of finalize syncs it |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Schema step 21 | two nullable columns, checked against a settlement | Ledger schema steps | None |
| When an adoption fits | four reasons in order, amounts not compared | Refused adoptions | None |
| Own and shown values | the reader table | Shown amount and currency, Own amount under an adoption | None |
| Moves in `activate` | only to an entry of the shown amount and currency | Moves that do not fit, Settlement of a moved link | None |
| Undoing | one settlement, given back whole | Adoption taken back as a whole | None |

**Drift warnings** (non-blocking): None

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `9185e65..e06ac35`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` (fast level, lint, OpenSpec, rule checks, affected smoke tests) | `AGENTS.md`, pre-PR gate | passed | run after the record on this tree |
| `pnpm run verify:all` | `AGENTS.md`, only for `Dockerfile`, `docker-compose.yml` or line-client packaging | not required | none of them changed |
| Older build rehearsal | `design.md` § Migration Plan | done | `handoff.md` § Older build |

---

## Overall Decision

- [x] ✅ PASS — no CRITICAL issue, failed `openspec validate`, uncommitted code, changed checked tree, failed or unverified required check, warning or unverified check; ready for the finalize artifact
- [ ] ⚠️ PASS_WITH_WARNINGS
- [ ] ❌ FAIL

**Next step**: finalize.
