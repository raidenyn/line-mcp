---
pointer: "A structural change updates docs/ARCHITECTURE.md in the same PR"
commands: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?git(?:[^\\S\\n]+(?:-[Cc][^\\S\\n]+(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^-\\s\"'=;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s\"'=;&|()`]|\\$\\([^;&|\\n()`]*\\))*(?:=(?:\"(?:[^\"\\n;&|()`]|\\$\\([^;&|\\n()`]*\\))*\"|'[^'\\n;&|()`]*'|(?:[^\\s\"';&|()`]|\\$\\([^;&|\\n()`]*\\))*))?)|--(?:git-dir|work-tree|namespace)[^\\S\\n]+(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|--?\\w[\\w-]*(?:=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)?))*[^\\S\\n]+commit\\b"]
---

If this branch changes packages, persistence, auth, Docker, CI or the test layout, update `docs/ARCHITECTURE.md` in the
same pull request. Keep a change's `handoff.md` current before the session ends.
