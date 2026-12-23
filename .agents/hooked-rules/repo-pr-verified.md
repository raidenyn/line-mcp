---
pointer: "Verify the committed head before creating a PR"
gates: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?gh(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+pr(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+(?:create|new)\\b"]
requires: ["verify-task-end-pass"]
---

Before any pull request, a draft included, and however you open it:

1. Commit, then run `./verify task-end` on the clean checkout, with a shell timeout of at least 320 seconds.
2. If a Dockerfile, `docker-compose.yml`, line-client packaging, vendoring or `assets` changed, also run `pnpm run verify:all`.
3. Push that commit and check that the remote branch holds it and the PR targets `main`.
