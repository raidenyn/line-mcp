---
pointer: "Cognitive complexity of a function: at most 15; split it, never raise a limit"
skills: ["openspec-new-change", "openspec-continue-change", "openspec-ff-change", "openspec-propose", "openspec-update-change", "openspec-apply-change"]
---

Every function in `packages/`, `scripts/` and `tests/` has a cognitive complexity of at most 15, tests included. Biome
checks it at every turn end and in `pnpm run lint`.

- Plan and write small functions. When one gets too complex, split it; never raise a limit in `biome.json` or add an entry.
- Before you change a function, run `pnpm run complexity <path>`: it prints the scores and limits of that path.
- Files listed in `overrides` of `biome.json` keep the limit given there, which may only go down. When you lower the
  highest score of such a file, lower its limit in the same step, or remove the entry at 15 or less.
- Biome suppression comments and other Biome config files fail the check.
