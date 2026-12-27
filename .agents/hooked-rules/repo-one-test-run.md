---
pointer: "Tests: one `./verify` per step; no unit test waits for real time or takes over 500 ms"
skills: ["openspec-new-change", "openspec-continue-change", "openspec-ff-change", "openspec-propose", "openspec-update-change", "openspec-apply-change"]
---

One run per step:

- A task's `Verify:` is `./verify`. It tests what changed since its last pass, so run no lint, build or suite beside it.
- If a script runs the check of a task, such as `task-done` of Superpowers, give it `./verify` and do not run it before.
- For red and green, run the one test file, or one test of it with `-t`.

Fast tests:

- A unit test never waits for real time and asserts no duration. Use fake timers, or hold and release the work by hand.
- Keep a unit test under 500 ms: split it. A test that starts a server process belongs in `tests/smoke`.
- Tests of one worker share the loaded modules in `./verify`, so undo every spy, global and environment change after the test.
- Build a ledger with `steps: FINISHED_SCHEMA`, and share what only reads: start `RegexExecutor` in `beforeAll`.
- `./verify` stays under its 60 s limit. Over it, make the affected tests cheaper; never raise the limit.
- A test that reads files instead of importing them needs a line in `READERS` of `scripts/verify-changed.mjs`.
