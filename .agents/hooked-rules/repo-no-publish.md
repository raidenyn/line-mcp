---
pointer: "Never publish an npm package"
gates: ["(?:^|[;&|\\n(`])[^\\S\\n]*(?:(?:[A-Za-z_]\\w*=(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|env|command|sudo|time|nohup|exec|nice(?:[^\\S\\n]+-n[^\\S\\n]*(?:[^-\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))*|[^\\S\\n]+-\\d+)?|if|elif|while|until|then|do|else|\\{|!|timeout[^\\S\\n]+(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\))+)[^\\S\\n]+)*(?:(?:(?:[^\\s;&|()`]|\\$\\([^;&|\\n()`]*\\)))*/)?(?:(?:np[x]|corepack)(?:[^\\S\\n]+--?\\w[^\\s;&|]*)*[^\\S\\n]+)?(?:p?npm|yarn)(?:@[^\\s;&|]+)?(?:[^\\S\\n]+(?:(?:--filter|-F|--workspace|-w|--prefix|--dir|-C|--tag|--registry|--otp|--access)[^\\S\\n]+[^\\s;&|]+|--?\\w[^\\s;&|]*))*[^\\S\\n]+publish(?![\\w:.-])"]
---

Never run `npm publish` or `pnpm publish` for any package here: public npm distribution is not approved. Do not retry.
Container images are published only by the `Publish Docker` workflow.
