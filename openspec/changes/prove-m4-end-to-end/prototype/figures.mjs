// Every number that the agent told the owner, held against the answers of the ledger.
// node figures.mjs <raw session> ...   in the order of the trial; the files of one scenario belong together.
// Prints each number of a reply that stands in no answer of a tool of the server so far. Numbers of a guide, a skill,
// a web page or a request of the owner are not known, so a line is a question and not always a mistake.
import { readFileSync } from 'node:fs';
import console from 'node:console';
import process from 'node:process';

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
/** Digits that are no figure: ids, tokens and hashes, times, and epoch milliseconds. */
const NO_FIGURE = [/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, /[\w+/=-]{40,}/g, /T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?/g, /\b\d{13}\b/g];
const plain = (number) => number.replaceAll(',', '').replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
const numbersOf = (text) => (text.match(NUMBER) ?? []).map(plain);
const seen = new Set();
const asked = new Set();

const learn = (content) => numbersOf(NO_FIGURE.reduce((text, pattern) => text.replace(pattern, ' '), JSON.stringify(content))).forEach((number) => seen.add(number));

function check(file, text) {
  for (const row of text.split('\n')) {
    const unknown = numbersOf(row).filter((number) => !seen.has(number));
    if (unknown.length > 0) console.log(`${file}: ${unknown.join(' ')} | ${row}`);
  }
}

function read(file, line) {
  if (!line) return;
  const { type, message } = JSON.parse(line);
  for (const part of Array.isArray(message?.content) ? message.content : []) {
    if (part.type === 'tool_use' && part.name.startsWith('mcp__line__')) asked.add(part.id);
    if (part.type === 'tool_result' && asked.has(part.tool_use_id)) learn(part.content);
    if (type === 'assistant' && part.type === 'text') check(file, part.text);
  }
}

for (const file of process.argv.slice(2)) {
  for (const line of readFileSync(file, 'utf8').split('\n')) read(file, line);
}
