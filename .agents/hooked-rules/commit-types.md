---
pointer: "Conventional Commits for commits and PR titles"
skills: ["openspec-apply-change"]
gates: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?git(?:[^\\S\\n]+(?:-[Cc][^\\S\\n]+(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^-\\s\"'=;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s\"'=;&|()`]|\\$\\([^;&|\\n()`]*\\))*(?:=(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s\"';&|()`]|\\$\\([^;&|\\n()`]*\\))*))?)|--(?:git-dir|work-tree|namespace)[^\\S\\n]+(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|--?\\w[\\w-]*(?:=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)?))*[^\\S\\n]+commit\\b", "(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?gh(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+pr(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+(?:create|new|edit)\\b"]
---

Commits and PR titles follow Conventional Commits: `type(optional scope): summary`.

- Allowed types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `build`, `perf`.
- Release effect: `feat` minor, `fix` and `perf` patch, `!` or a `BREAKING CHANGE:` footer major, others none.
- Header, body and footer lines: at most 100 characters. A squash merge turns the PR title into the commit on `main`.
- The `commits` tool checks the message and prints what to change when it does not match.
