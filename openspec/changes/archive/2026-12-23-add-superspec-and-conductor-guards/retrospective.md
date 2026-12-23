# Retrospective

- Three of four high review findings were specs that described the guards from their documentation, not from their code.
  Read the predicate before writing its requirement.
- A planning fix script stopped halfway and its commit went through. Chain such steps with `set -e`.
- Task 1.1's `Verify:` line ran one test file, so a second test that the migration broke surfaced only in review.
