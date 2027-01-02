## 1. Split the client

- [x] 1.1 Move the types to `types.ts` and the errors with their rules to `errors.ts`, and split `classifyLineReadError`. Outcome: `index.ts` and the other files of the package take these names from the new files, every function of `errors.ts` scores 15 or less, and the cases of `classifyLineReadError` pass unchanged in `errors.test.ts`. (evidence: errors.test.ts and client.test.ts 202/202 and ./verify at 117b084)
  Verify: `./verify`
- [x] 1.2 Move the rest to `transport.ts`, `session.ts`, `login.ts`, `contacts.ts`, `history.ts` and `media.ts`, and split `request` and `walkHistory`. Outcome: `client.ts` holds only the class that passes calls on, its entry in `biome.json` is gone, and the cases of `client.test.ts` pass with only their access to private members changed. (evidence: client.test.ts 168/168 with errors.test.ts 34, complexity check and ./verify at 6a812c9)
  Verify: `./verify` and `! grep -q 'line-client/src/client.ts' biome.json`
- [x] 1.3 Divide `client.test.ts` by part and bring its helpers to 15 or less. Outcome: 202 cases with the same names as on `origin/main`, and no entry for `client.test.ts` in `biome.json`. (evidence: 202 names equal, complexity check and ./verify at f75e497)
  Verify: `./verify` and `! grep -q 'line-client/src/client' biome.json`

## 2. Documents and proof

- [x] 2.1 Describe the new files in `docs/ARCHITECTURE.md`. Outcome: its section on `line-client` names the nine files, and no text places the renewal state in `client.ts`. (evidence: grep for the old names and ./verify at 28b5043)
  Verify: `./verify` and `! grep -q 'LineClient\.\(refreshLocks\|lastRenewals\)' docs/ARCHITECTURE.md`
- [x] 2.2 Record the evidence for the pull request in `handoff.md`. Outcome: it holds the comparison of the case names, of `dist/index.d.ts` and the class, the scores, the result of the packed package, and the list of changed files with none of a package that uses the client. (evidence: handoff.md, the packed-package test and ./verify at e74158a)
  Verify: `./verify` and `test -z "$(git diff --name-only origin/main...HEAD -- packages/line-client-sqlite packages/line-mcp packages/bank-mcp packages/server tests/smoke packages/line-client/src/signer.ts)"`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
