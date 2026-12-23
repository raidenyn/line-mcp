## 1. Guards

- [x] 1.1 Extend `tests/release/agent-policy.test.ts` for eight tools, the two rules and the two stops, then install `conductor-guards` from the published release, enable them in `.agents/harness.json`, regenerate the pointers and add both `check` commands to the CI `check` job. Outcome: the tests pass and `AGENTS.md` stays within 200 lines. (evidence: agent-policy.test.ts and the checks at adfa118)
  - Verify: `pnpm exec vitest run tests/release/agent-policy.test.ts && node .agents/harness/conductor-guards/cli.mjs check && node .agents/harness/superspec-guards/cli.mjs check && node .agents/harness/rule-engine/cli.mjs pointers --check && node .agents/harness/instruction-files/cli.mjs lint`

## 2. Documentation and proof

- [x] 2.1 Update the agent hooks and OpenSpec paragraphs of `docs/ARCHITECTURE.md` for the eight tools, the guards, the schema stamp and the decision policy. Outcome: no text there still says six tools. (evidence: both searches at 01c23bd)
  - Verify: `! grep -n "six agent harness tools" docs/ARCHITECTURE.md && grep -c "conductor-guards" docs/ARCHITECTURE.md`
- [x] 2.2 Show the guards working on the installed copy: a tampered file fails each new `check`; the head review command fails for a pull request with an OpenSpec change and no review line, and passes for one without a change; the finalize predicate names a change with a receipt and no `finalize.md`. Outcome: the results are in `handoff.md` of this change. (evidence: handoff.md, run at 01c23bd)
  - Verify: `node .agents/harness/conductor-guards/cli.mjs head-review --pr 172 && ! node .agents/harness/conductor-guards/cli.mjs head-review --pr 173 && for t in superspec-guards conductor-guards; do d=$(mktemp -d) && git init -q "$d" && cp -r .agents "$d" && echo >> "$d/.agents/harness/$t/plugin.mjs" && ! (cd "$d" && node .agents/harness/$t/cli.mjs check) && rm -rf "$d" || exit 1; done`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
