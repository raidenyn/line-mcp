## MODIFIED Requirements

### Requirement: Copied harness tools
The repository SHALL hold the agent harness tools `hook-runtime`, `verify-gate`, `rule-engine`, `hooked-rules`,
`commits`, `instruction-files`, `superspec-guards` and `conductor-guards` under `.agents/harness/`, installed from the
published skills release, with one entry per tool in `.agents/harness/lock.json` and their settings in
`.agents/harness.json`. The copied files MUST NOT be edited in the repository; a newer version comes in only through the
tool's `update`.

#### Scenario: Lock matches the copy
- **WHEN** each tool's `check` runs on the repository
- **THEN** every one exits 0
