# Handoff — prove-m4-end-to-end

## Change

- Change id: `prove-m4-end-to-end`
- Change folder: `openspec/changes/prove-m4-end-to-end/`

## State

- Current task: `3.2 the gate`
- Head commit: see `git log` of `fix/237-prove-m4-with-a-fresh-agent-from-first-u`
- Tasks: `4` of `5` complete

## Verified

- `pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts` — 60 passed
- `pnpm exec vitest run tests/smoke/mock-line-contract.test.ts tests/smoke/process-harness.test.ts` — 78 passed
- Skill trial `end-to-end` — passed, `trial.md`

## Search for old numbers and names

Acceptance criterion 3, over `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `packages`, `.github`,
`Dockerfile`, `docker-compose.yml`, `openspec/specs` and `tests`:

```bash
git grep -nEiw '(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|[0-9]+) ((bank|messenger|composed|tool|bank/ledger|MCP) )*(tools|guides|resources|skills)|(ten|fourteen|five) \((composed|standalone)' -- <paths>
git grep -nE 'get_transactions|summarize_transactions' -- README.md AGENTS.md docs/ARCHITECTURE.md docs/RELEASING.md 'packages/*/docs' .github
```

Result: every count is right (fourteen tools composed, five messenger, nine bank, fourteen guides and one overview, four skills in
the index and `expense-ledger` beside them). The one wrong count, "ten (composed)" in `docs/RELEASING.md`, is fourteen now. The
removed tools are named only as removed, in `README.md` and `docs/ARCHITECTURE.md`.

## Remaining

- Task 3.2, the whole-branch review, the receipt, verify and finalize.

## Risks

- The entry "the component Agent skills" in the RFC's Amendments waits for the owner's approving review of the pull request.
