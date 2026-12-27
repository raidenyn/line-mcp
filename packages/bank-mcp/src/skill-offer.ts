/**
 * The offer to install the skill `expense-ledger`, which finds the other skills in later sessions. Only the agent can
 * see whether it is installed, so the server says this to every client and stores nothing about it.
 */

/** For the clients that do not show the instructions of a server: one sentence of the description of `ledger_status`. */
export const SKILL_OFFER =
  'If you have no skill named expense-ledger, offer the owner once to install it from line://skills/expense-ledger, and write it only after a yes.';

/** What the composed server says when a client connects. Clients cut long instructions, so they stay short. */
export const LEDGER_INSTRUCTIONS = [
  'This server keeps the expense ledger of its owner, and skills that say how to work with it. ' +
    'Before you answer a question about spending, work on a bank statement or set the ledger up, read the resource line://skills and follow the skill that fits.',
  'If you have no skill named expense-ledger, offer the owner to install it the first time you use the ledger in a conversation: ' +
    'do what they asked, and end the same reply with the offer. ' +
    'Say that it is a small text file that lets you find these skills by yourself in later sessions.',
  'Install it only after a yes: write the text of line://skills/expense-ledger, unchanged, to expense-ledger/SKILL.md in the folder of your personal skills, and say where it is. ' +
    'After a no, or no answer, go on and do not offer it again in this conversation.',
].join('\n\n');
