---
pointer: "Auto-merge: required checks of `main` enforce `./verify task-end` and `verify:all`"
commands: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?gh(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+pr(?:[^\\S\\n]+(?:-R|--repo)(?:=|[^\\S\\n]+)[^\\s;&|]+)?[^\\S\\n]+(?:create|new|ready|merge)\\b"]
---

When you decide whether auto-merge can be armed, count both documented gates as enforced by `main`:

- `./verify task-end` is the required checks `check` and `smoke`.
- `pnpm run verify:all` is those two with `docker` and `pack-line-client`.

A release test keeps these jobs equal to the gates. That no check is named `./verify task-end` is no reason to leave
auto-merge off. All other conditions stay: the ready gate, the `Head review:` line and the owner's instructions.
