# Verification Report

> Written after apply completes, to confirm the implementation matches specs, design and tasks.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `compare-bank-statements`
**Checked head**: `ec8818e7813bbc1b970afeac5ba7cbfbf0578191`
**Checked tree**: `4619a15c5a6fb781df23c26906a34ef7c709d88d`
**Iteration**: `1`
**Verifier**: the apply session (Claude Sonnet 5.6), with `openspec-verify-change`

---

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**:

```text
15 items, none invalid
```

---

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`

8 of 8 boxes are ticked, each with its evidence reference.

---

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `expense-ledger` | ✗ pending sync | Finalize syncs it on archive; only its Purpose is already updated (task 2.2) |
| `agent-skills` | ✗ pending sync | Finalize syncs it on archive |

---

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| Marked duplicate | step 4: left out when the original is a candidate, or is settled with the same money | Prior decisions, scenario "Copy of an alert that another entry has" | None |
| Printed amounts | zeros beyond the currency's decimals say nothing, unless a group of three | Plausible messages without a transaction | None: the spec does not fix number formats |
| Certain pairs | steps 2 and 3, rivals and strong edges | Doubtful transactions are never paired | None |
| Candidates | exact, near amount, other currency | Candidates of an entry, amounts that are not equal or cannot be compared | None |

**Drift warnings** (non-blocking):

- A marked duplicate is not left out when its original is a candidate only through a rejected pairing. Design step 4 says it is.
  The result and the allowed actions are the same; only the reasons and the listed rows differ (apply review, round 2, low).

Requirement and scenario coverage was judged by requirement area: the modules of `packages/bank-mcp/src/ledger`
(`statement-match`, `statement-comparison`, `merchant-words`, `message-evidence`), the action `compare` with its contract
and tool tests, the skill with its test and the smoke test, and the whole-branch review of plan alignment. The 100
scenarios were not each traced to a test by name.

---

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `952632f..ec8818e`

---

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` | `AGENTS.md`, pre-PR gate | passed: fast level, lint, OpenSpec, instructions, rules, tests | run on the clean checkout at `ec8818e`, after the record |
| `pnpm run verify:all` | `AGENTS.md`, only for Docker or line-client packaging changes | not required | neither changed |

---

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — warnings: three deferred low findings of the apply review (comparison time grows with entries ×
  unread messages, about 4 s at 500 entries, 5,000 transactions and 1,000 unread messages; Indian, Swiss and Arabic number
  separators are not read as amounts; the duplicate case under Drift warnings); scenario coverage not traced one by one;
  ready for the finalize artifact
- [ ] ❌ FAIL

**Next step**:

The finalize artifact.
