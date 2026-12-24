## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints, and the task fixes the contracts
Installed skill, Skill resources, Skill check and Skill trial. Texts, tests and helper exist as a prototype that passes against
`origin/main` at 6a37b6b (`prototype/`).

## Goals / Non-Goals

**Goals:**
- An owner who asks about their expenses gets the answer and, once, the offer; after one yes every later session finds the skills by itself.
- An installed copy stays right when the server changes.

**Non-Goals:**
- To install anything without the owner, or to know on the server whether it is installed.
- To update an installed copy: its text has nothing that needs it.

## Decisions

- **`McpHostOptions.instructions?: string`** in `mcp-runtime`, passed to `new McpServer(info, { instructions })` for each request. Without it the answer to `initialize` has no such field, so the standalone server does not change. `serverFactory`, the test seam, gets the options as a second argument.
- **`packages/bank-mcp/src/skill-offer.ts`** has both texts: `LEDGER_INSTRUCTIONS`, exported from the package and passed on by `packages/server/src/server.ts`, and `SKILL_OFFER`, the last sentence of the description of `ledger_status`.
- **What the instructions say**: read `line://skills` before a question about spending is answered or the ledger is set up; do what the owner asked and end the same reply with the offer; after a yes write the text unchanged and say where; after a no, or no answer, do not offer it again in this conversation.
- **They stay under 2048 characters**, held by a test: clients cut long ones.
- **The skill speaks of "the user"**, since that is the word of agent hosts in the descriptions by which they pick a skill. It names the server as "the LINE MCP server", because the name in the client is the owner's choice.
- **Its test looks for the names of all tools of the server** in the text, and allows nothing in backticks but `line://` addresses.
- **A trial allows writing only to the `skills` folder of its configuration**, with a rule for that path.

## Risks / Trade-offs

- [A client shows no instructions] → the description of `ledger_status`, and the overview that names the index; the README has the way by hand.
- [An agent that cannot see its skills, or cannot write files, offers it in each conversation] → it is one sentence at the end of a reply, and the owner says no; the README has the way by hand for a host without files.
- [Claude Code asks for a permission before it writes to `~/.claude`] → that is right: the owner approves it a second time.
- [The model words the offer differently or forgets it] → only a trial shows that; the runs are recorded.
- [The address of the text in the README is on `main`] → it exists once this change is merged.
