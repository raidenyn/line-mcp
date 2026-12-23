# commit-policy-checks Specification

## Purpose

The one commit message policy, and where it is enforced: the local git hooks, the CI jobs and the pull request title.

## Requirements

### Requirement: Commit messages follow one policy
The copied `commits` tool SHALL check every commit message with the settings in `.agents/harness.json`: the types
`feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `build` and `perf`; any scope; headers, body lines and footer
lines of at most 100 characters; the conventional rules as errors, except the two leading-blank rules, which are
warnings. Messages starting with `Merge branch`, `Merge pull request` or `Merge remote-tracking branch` MUST pass.

#### Scenario: Valid message
- **WHEN** `lint --file` runs on `fix(oauth): reject stale state`
- **THEN** it exits 0

#### Scenario: Type outside the policy
- **WHEN** `lint --file` runs on `style: reformat files`
- **THEN** it exits non-zero and names the allowed types

#### Scenario: Merge commit
- **WHEN** `lint --file` runs on `Merge pull request #1 from a/b`
- **THEN** it exits 0

### Requirement: Local git hooks need only an install
`pnpm install` in a git checkout SHALL set `core.hooksPath` to `.githooks`. The `commit-msg` hook MUST reject a message
the policy rejects. The `pre-commit` hook MUST scan staged changes with gitleaks when it is installed, and otherwise
warn and pass. Outside a git checkout the install MUST still succeed.

#### Scenario: Bad header in a fresh clone
- **WHEN** a contributor clones the repository, runs `pnpm install` and commits with the header `update stuff`
- **THEN** the commit is rejected

#### Scenario: Install without git metadata
- **WHEN** `pnpm install` runs where there is no git repository or no `git`, as in the Docker builder
- **THEN** it succeeds

### Requirement: CI enforces the policy
The required `commit-policy` job SHALL check the pull request's commit range, its title, a push range, and the single
commit of an initial push. A title MUST follow the policy without the merge exemption, and MUST reach the shell only
through an environment variable.

#### Scenario: Merge commit with a custom message
- **WHEN** a pull request contains a merge commit with the message `update stuff`
- **THEN** the job fails

#### Scenario: Bad title
- **WHEN** a pull request is titled `update stuff`
- **THEN** the job fails

#### Scenario: Initial push
- **WHEN** a push has an all-zero `before`
- **THEN** the job checks the pushed commit's message
