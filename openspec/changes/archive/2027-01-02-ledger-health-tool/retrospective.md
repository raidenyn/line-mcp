# Retrospective

- **Wins:** the smoke test with a sign-in close to its expiry proves "no refresh" on the compiled server, where any ordinary LINE call would renew.
- **Misses:** the plan did not name `legacy-categories.test.ts`, which asserts that every bank tool is called; only `./verify task-end` found it. Task 1 was ticked on a pass that the gate had flagged; corrected.
- **Plan deviations:** the wiring of the check moved from `server.ts` to `line-auth-check.ts`, so that its limit and the missing sign-in have tests.
- **Surprises:** the fast level reaches its 60 s limit when `line-client` changes.
- **Promote candidates:** a checklist of the places that name or count the tools.
