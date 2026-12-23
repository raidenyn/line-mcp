# Verification Report

**Change**: `add-superspec-and-conductor-guards`
**Checked head**: `970abd0eda8f901c666c446033c98c17742e609d`
**Checked tree**: `9f441e4c7f69c4c042937c1ab10d2bc51f6f86be`
**Iteration**: `1`
**Verifier**: the implementing session (Claude Code)

## 1. Structural Validation (`openspec validate --all --json`)

- [x] All items `"valid": true`

**Result**: 12 items, 12 passed (1 change, 11 specs).

## 2. Task Completion (`tasks.md`)

- [x] All `- [ ]` have been changed to `- [x]`, each with its evidence

## 3. Delta Spec Sync State

| Capability | Sync status | Notes |
|---|---|---|
| `agent-verify-hooks` | ✗ pending sync | synced at archive |
| `agent-rule-delivery` | ✗ pending sync | synced at archive |

## 4. Design / Specs Coherence Spot Check

| Sample item | design description | specs counterpart | Gap |
|---|---|---|---|
| D1 | rules and stops enabled by name | the requirements for finalize, head review and conductor runs | none |
| D2 | one test pins lock, CI, rules and stops | Copied harness tools | none |
| D3 | `AGENTS.md` keeps every statement within 200 lines | — | none: 200 lines, lint passes |

**Requirements against evidence**

| Requirement | Evidence |
|---|---|
| Copied harness tools | all eight `check` commands: ok; a tampered copy of each new tool fails |
| An applied change is finalized | live in fresh sessions on a fixture change: Claude Code (`claude -p`) and OpenCode (`opencode serve`) both held the turn with the reminder |
| Unreviewed heads are not marked ready or merged | `head-review` fails for #173 and passes for #172; pattern tests with `--undo` and `--disable-auto` |
| The Superspec reminder arrives at its steps | live in both hosts at `openspec-apply-change`; the one-time denial was run through the engine in review |
| One writer at a time | live: this session's untracked child agents (`&`) were denied; a second writer is not shown live |
| A conductor run hands off its phase | ordinary sessions are not held; an open phase is not shown live, because no conductor run exists yet |

**Drift warnings** (non-blocking):

- `docs/ARCHITECTURE.md` leaves out that a compaction resets the reminder. To be fixed with the head review.
- One-shot `opencode run --standalone` exits before a held turn can go on. The release documents this; the T3 Code and TUI sessions use a long-lived server.

## 5. Implementation Signal

- [x] No unstaged files in the worktree (this change's `apply.md`, `verify.md`, `tasks.md` and `brainstorm.md` are exempt)
- [x] Checked tree computed again after the checks equals the recorded one

**Commit range**: `7693a6a..970abd0`

## 6. Project Checks

| Check | Required by | Result | Source |
|---|---|---|---|
| `./verify task-end` | `AGENTS.md`, pre-PR gate | passed in 59 s | run after the record |
| `commits lint --range origin/main..HEAD` | `AGENTS.md`, CI | passed | run after the record |
| independent review | `AGENTS.md` | 3 rounds, no critical or high finding left | `brainstorm.md` |

## Overall Decision

- [ ] ✅ PASS
- [x] ⚠️ PASS_WITH_WARNINGS — not shown live: a second writer and an open conductor phase; the two drift warnings above
- [ ] ❌ FAIL

**Next step**: finalize. The conductor phase is shown live by the board's proving task.
