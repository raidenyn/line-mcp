import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext } from '@raidenyn/mcp-runtime';
import type { LinePrincipal } from '@raidenyn/line-mcp';
import { LEDGER_INSTRUCTIONS } from '@raidenyn/bank-mcp';
import { buildComposedFixture, buildRegistrations, type ComposedFixture } from './test-support';

/**
 * The Skill check: every text under line://skills is held against the server
 * that serves it, so a tool change that makes a skill wrong fails here. A new
 * skill needs no change of this file, except values for its placeholders.
 */

const MESSENGER_TOOLS = ['list_chats', 'get_messages', 'get_image', 'initiate_import', 'complete_import'];
const CHAT = 'c-skill-bank';

const CATEGORY = 'Food';
const TAG = 'Japan';
const MERCHANT = 'Shop A';
const PATTERN = 'shop a';
/** The template of the alerts of a LINE chat that has a card. */
const PAID = '<(?<account>\\S+)> PAID (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+)';

/** Calls a tool of the filled ledger that must succeed, and returns its answer. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ask = (tool: string, args: Record<string, unknown>) => Promise<any>;

/** A payment of a card, added by hand; returns its id. */
async function addedOnCard(ask: Ask, account: string, card: string, day: string, amount: string): Promise<string> {
  const payment = { account_id: account, card_id: card, date: day, description: 'Taxi', direction: 'out', amount, currency: 'THB' };
  const { transactions } = await ask('add_transactions', { transactions: [payment], idempotency_key: `skill-check-${day}` });
  return transactions[0].id;
}

/** A saved bill of the card with two entries that payments match, one linked: the values of the calls of `link` and `unlink`. */
async function linkedPlaceholders(ask: Ask, account: string, card: string): Promise<Record<string, unknown>> {
  const days = ['2026-03-10', '2026-03-11'];
  const unlinked = await addedOnCard(ask, account, card, days[0], '90.00');
  await addedOnCard(ask, account, card, days[1], '95.00');
  const entry = (day: string, amount: string): Record<string, unknown> =>
    ({ page: 1, transaction_date: day, description: 'Taxi', direction: 'debit', billed_amount: amount });
  const statement = {
    account_id: account, statement_date: '2026-03-31', currency: 'THB', period_from: '2026-03-01', period_to: '2026-03-31',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '185.00',
    sections: [{ card_id: card, opening_balance: '0.00', closing_balance: '185.00', entries: [entry(days[0], '90.00'), entry(days[1], '95.00')] }],
  };
  const { validation_token } = await ask('reconcile_transactions', { action: 'preview', statement });
  const { statement_id } = await ask('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'skill-bill' });
  const compare = async (): Promise<Awaited<ReturnType<Ask>>> => ask('reconcile_transactions', { action: 'compare', statement_id });
  const before = await compare();
  const { linked } = await ask('reconcile_transactions', {
    action: 'link', statement_id, comparison_token: before.comparison_token, idempotency_key: 'skill-link',
    links: [{ entry_id: before.items[1].entry.entry_id, transaction_id: before.items[1].transactions[0].id }],
  });
  const now = await compare();
  return {
    'comparison token': now.comparison_token,
    'entry id': now.items[0].entry.entry_id,
    'transaction id': unlinked,
    'link id': linked[0].link_id,
    'link revision': linked[0].link_revision,
  };
}

/** A purchase and a credit of the same amount, for the calls of `pair_refund` and `unpair_refund`. */
async function pairPlaceholders(ask: Ask, account: string): Promise<Record<string, unknown>> {
  const payment = (day: string, direction: string): Record<string, unknown> =>
    ({ account_id: account, date: day, description: 'Shoes', direction, amount: '40.00', currency: 'THB' });
  const { transactions: [bought, back] } = await ask('add_transactions', {
    transactions: [payment('2026-06-08', 'out'), payment('2026-06-09', 'in')], idempotency_key: 'skill-check-pair',
  });
  return { 'purchase id': bought.id, 'purchase revision': bought.revision, 'refund id': back.id, 'refund revision': back.revision };
}

/** What a `<placeholder>` of a call stands for: a value of the ledger of the check, of any type. A new skill adds its own. */
async function placeholders(ask: Ask): Promise<Record<string, unknown>> {
  const cash = await ask('manage_accounts', { action: 'add_account', provider: 'standalone', name: 'Cash' });
  const payment = { account_id: cash.account.id, date: '2026-06-04', description: 'Lunch', direction: 'out', amount: '80.00', currency: 'THB' };
  const [added] = (await ask('add_transactions', { transactions: [payment], idempotency_key: 'skill-check-set-up' })).transactions;
  const page = await ask('list_transactions', { filter: { needs_review: true } });
  const { card } = await ask('manage_accounts', { action: 'add_card', provider: 'standalone', account_id: cash.account.id, name: 'Travel' });
  // A saved draft, for the calls that name a saved statement.
  const statement = {
    account_id: cash.account.id, statement_date: '2026-04-30', currency: 'THB', page_count: 2, pages: [1], sections: [{ card_id: card.id, entries: [] }],
  };
  const { validation_token } = await ask('reconcile_transactions', { action: 'preview', statement });
  const saved = await ask('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'skill-check-set-up' });
  return {
    ...(await linkedPlaceholders(ask, cash.account.id, card.id)),
    ...(await pairPlaceholders(ask, cash.account.id)),
    // The ledger of the check has no such entry.
    'missing entry id': '00000000-0000-4000-8000-000000000003',
    'card id': card.id,
    // The ledger of the check has no settlement: the tool reads the whole call, then refuses.
    'transaction revision': 1,
    'settled revision': 2,
    'statement id': saved.statement_id,
    'statement revision': saved.revision,
    'validation token': validation_token,
    // A saved draft has no staged version, no replacement and no overlap: the tool reads the whole call, then refuses.
    'replacement token': 'skill-check',
    'version id': '00000000-0000-4000-8000-000000000004',
    'new entry id': '00000000-0000-4000-8000-000000000005',
    'overlap id': '00000000-0000-4000-8000-000000000006',
    'first day': '2026-06-01',
    'last day': '2026-06-30',
    'day of the last report': '2026-06-20',
    category: CATEGORY,
    'new category': 'Household',
    merchant: MERCHANT,
    'old pattern': PATTERN,
    'new merchant': 'Shop B',
    pattern: 'shop b *',
    tag: TAG,
    comment: 'подарок маме',
    'ack token': page.ack_token,
    'classification revision': page.classification_revision,
    // The ledger of the check has neither: the tool reads the whole call before it answers `not_found`.
    'correction id': '00000000-0000-4000-8000-000000000001',
    'copy id': '00000000-0000-4000-8000-000000000002',
    'new key': 'skill-check',
    // The ledger of the check has no investigation: the tool reads the whole call before it answers `not_found`.
    'investigation id': '00000000-0000-4000-8000-000000000007',
    'investigation revision': 1,
    'source id': CHAT,
    'start of the review': '2026-06-01T00:00:00+07:00',
    'just before the first message of the file': '2026-06-09T17:29:59Z',
    'name of the bank': 'Skill Bank',
    'base currency': 'THB',
    'owner timezone': 'Asia/Bangkok',
    'timezone of the export': 'Asia/Tokyo',
    'file reference': 'skill-check',
    preset: 'cardx',
    template: 'moved',
    'new template': 'moved since June',
    'template pattern': 'MOVED (?<original_amount>\\S+) (?<original_currency>\\S+)',
    'time of the first new message': '2026-06-20T09:00:00+07:00',
    // A token of another effect: the tool reads the whole call before it answers `conflict`.
    'confirm token': 'skill-check',
    'account name': 'Savings',
    'account identifier': 'x1234',
    'account id': cash.account.id,
    'added transaction id': added.id,
    revision: added.revision,
    'corrected amount': '90.00',
    'alert id': added.id,
    'alert revision': added.revision,
    day: '2026-06-04',
    amount: '350.00',
    currency: 'THB',
    'what was paid': 'Lunch',
    reason: 'The amount was wrong',
    evidence: 'The owner said so',
    'card name': 'Visa',
    'card identifier': 'x5678',
  };
}

interface Call { tool: string; args: Record<string, unknown> }
/** Sends a call to the real tools; the answer is the error, or `null` when there is none. */
type Send = (call: Call) => Promise<{ code: string; message: string } | null>;
interface Surface { tools: Tool[]; addresses: Set<string>; words: Set<string>; values: Record<string, unknown>; send: Send }

const FENCE = /^[ \t]*```([^\n]*)\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
const CODE_SPAN = /`([^`\n]+)`/g;
const ADDRESS = /line:\/\/[\w/-]*\w/g;
const WORD = /[A-Za-z_]\w*/g;

const wordsOf = (text: string): string[] => text.match(WORD) ?? [];
const spansOf = (text: string): string[] => [...text.matchAll(CODE_SPAN)].map(([, span]) => span);

/** The names in the tool definitions: tools, arguments, fields and values, not the words of a description or of JSON Schema. */
function declaredNames(tools: Tool[]): string[] {
  const names = tools.map(({ name }) => name);
  JSON.stringify(tools, (key, value: unknown) => {
    if (key === 'properties') names.push(...Object.keys(value as object));
    if (key === 'enum' || key === 'const') names.push(...[value].flat().map(String));
    return value;
  });
  return names;
}

/** The names of the tool definitions, and every word that a guide shows as code. */
function knownWords(tools: Tool[], guides: string[]): Set<string> {
  const shown = guides.flatMap((guide) => [
    ...[...guide.matchAll(FENCE)].map(([, , body]) => body),
    ...spansOf(guide.replace(FENCE, '')),
  ]);
  return new Set([...declaredNames(tools), ...shown].flatMap(wordsOf));
}

/** A name is every word in backticks, and every word with an underscore outside them. */
function unknownNames(prose: string, { words, addresses }: Surface): string[] {
  const named = new Set(prose.match(ADDRESS) ?? []);
  // The name of a skill is a name too.
  const spans = spansOf(prose).filter((span) => !addresses.has(`line://skills/${span}`));
  const snake = wordsOf(prose.replace(ADDRESS, '')).filter((word) => /[a-z]_[a-z]/.test(word));
  const names = new Set([...spans.flatMap((span) => wordsOf(span.replace(ADDRESS, ''))), ...snake]);
  return [
    ...[...named].filter((address) => !addresses.has(address)).map((address) => `the address ${address} is not registered`),
    ...[...names].filter((name) => !words.has(name)).map((name) => `the name ${name} is in no tool definition and no tool guide`),
  ];
}

/** The arguments with every placeholder replaced, or the placeholders that have no value here. */
function fillIn(body: string, values: Record<string, unknown>): { args: Record<string, unknown>; missing: string[] } {
  const missing: string[] = [];
  const args = JSON.parse(body, (_key, value: unknown) => {
    const name = typeof value === 'string' ? /^<([^<>]+)>$/.exec(value)?.[1] : undefined;
    if (name === undefined) return value;
    if (!Object.hasOwn(values, name)) missing.push(`<${name}>`);
    return values[name];
  }) as Record<string, unknown>;
  return { args, missing };
}

/** What the declared input of a messenger tool says against a call. It would call LINE, so it is not sent. */
function againstInput({ inputSchema }: Tool, args: Record<string, unknown>): string | null {
  const schema = { ...inputSchema, additionalProperties: false };
  const unknown = Object.keys(args).find((name) => !Object.hasOwn(inputSchema.properties ?? {}, name));
  if (unknown) return `it has no argument ${unknown}`;
  return new AjvJsonSchemaValidator().getValidator(schema)(args).errorMessage ?? null;
}

/** An error that only the state of the ledger causes is no fault of the text. */
const STATE_ERRORS = ['not_found', 'conflict', 'line_session_expired'];

async function callProblems(tool: string, body: string, surface: Surface): Promise<string[]> {
  const declared = surface.tools.find(({ name }) => name === tool);
  if (!declared) return [`the tool ${tool} does not exist`];
  let call: ReturnType<typeof fillIn>;
  try {
    call = fillIn(body, surface.values);
  } catch {
    return [`the call of ${tool} is not JSON: ${body.trim()}`];
  }
  if (call.missing.length > 0) return call.missing.map((name) => `the check has no value for ${name}`);
  if (MESSENGER_TOOLS.includes(tool)) {
    const problem = againstInput(declared, call.args);
    return problem ? [`${tool} refuses ${JSON.stringify(call.args)}: ${problem}`] : [];
  }
  const error = await surface.send({ tool, args: call.args });
  return error && !STATE_ERRORS.includes(error.code) ? [`${tool} refuses ${JSON.stringify(call.args)}: ${error.code}, ${error.message}`] : [];
}

/**
 * An indented code block, which is no call that the check could send: four spaces or a tab after a blank line or a
 * heading. A nested list item is not one. A paragraph indented that far counts as code, also inside a list item.
 */
const INDENTED = /(?:\n[ \t]*|^#{1,6} [^\n]*)\n(?: {4}|\t)(?![ \t]*(?:[-*+]|\d+\.) )/m;

/** The problems of code that no call is made of: names in prose and `text` blocks, and blocks that the check does not see. */
function textProblems(text: string, surface: Surface): string[] {
  const prose = text.replace(FENCE, '');
  const problems = unknownNames(text.replace(FENCE, (block, info: string, body: string) => (info.trim() === 'text' ? body : '')), surface);
  if (/```|~~~/.test(prose)) problems.push('a code block is not closed or stands in a quote, so that its calls are not checked');
  if (INDENTED.test(prose)) problems.push('a code block is indented, so that its calls are not checked: use a fence with an info string');
  return problems;
}

/** Everything in the text of a skill that the server does not have, each with the name of the skill. */
async function checkSkill(skill: string, text: string, surface: Surface): Promise<string[]> {
  const problems = textProblems(text, surface);
  for (const [, info, body] of text.matchAll(FENCE)) {
    if (info.trim() === 'text') continue;
    const [, tool] = /^json (\w+)$/.exec(info.trim()) ?? [];
    problems.push(...(tool ? await callProblems(tool, body, surface) : [`the block "${info.trim()}" is neither text nor json with the name of a tool`]));
  }
  return problems.map((problem) => `${skill}: ${problem}`);
}

/** Takes from an answer of the walk what a later call of the skill names. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function remember(values: Record<string, unknown>, answer: any): void {
  values['validation token'] = answer.validation_token ?? values['validation token'];
  values['statement id'] = answer.statement_id ?? values['statement id'];
  values['statement revision'] = answer.revision ?? answer.current_revision ?? values['statement revision'];
  values['confirm token'] = answer.confirm_token ?? values['confirm token'];
  values['link id'] = answer.linked?.[0].link_id ?? values['link id'];
  values['link revision'] = answer.linked?.[0].link_revision ?? values['link revision'];
  values['replacement token'] = answer.replacement?.validation_token ?? values['replacement token'];
  values['version id'] = answer.staged?.version_id ?? values['version id'];
  // The link to decide in a review, and the entry it moves to.
  const toReview = (answer.items as Array<{ link_id?: string; candidates?: Array<{ entry_id: string }> }> | undefined)
    ?.find((one) => one.link_id !== undefined);
  values['link id'] = toReview?.link_id ?? values['link id'];
  values['new entry id'] = toReview?.candidates?.[0].entry_id ?? values['new entry id'];
}

/** The text under a heading of level two or three, up to the next heading of any level. */
function partOf(text: string, heading: string): string {
  const [, rest] = new RegExp(`^###? ${heading}\n([\\s\\S]*)`, 'm').exec(text) ?? [];
  expect(rest, `the skill has no section ${heading}`).toBeDefined();
  return rest.split(/^#{1,6} /m)[0];
}

/** The calls of a section, in the order of the text. */
function callsUnder(text: string, heading: string): Array<{ tool: string; body: string }> {
  return [...partOf(text, heading).matchAll(FENCE)].map(([, info, body]) => ({ tool: info.trim().replace(/^json /, ''), body }));
}

type Entry = Record<string, unknown> & { direction: 'debit' | 'credit'; billed_amount: string };

/** A bill of June 2026 of one card whose balances add up; `more` replaces fields of the statement. */
function bill(account: string, card: string, entries: Entry[], more: Record<string, unknown> = {}): Record<string, unknown> {
  const sum = entries.reduce((total, one) => total + (one.direction === 'debit' ? 1 : -1) * Number(one.billed_amount), 0).toFixed(2);
  const balances = { opening_balance: '0.00', closing_balance: sum };
  return {
    account_id: account, statement_date: '2026-06-30', currency: 'THB', period_from: '2026-06-01', period_to: '2026-06-30',
    period_basis: 'statement', page_count: 1, pages: [1], ...balances,
    sections: [{ card_id: card, ...balances, entries: entries.map((one) => ({ page: 1, ...one })) }],
    ...more,
  };
}

/** Previews and saves a statement; returns its id. */
async function saveBill(ask: Ask, statement: Record<string, unknown>): Promise<string> {
  const { validation_token } = await ask('reconcile_transactions', { action: 'preview', statement });
  const saved = await ask('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: `bill-${statement.account_id as string}` });
  return saved.statement_id as string;
}

/** A standalone account with one card, as the reviews of a bill start. */
async function accountAndCard(ask: Ask): Promise<{ account: string; card: string }> {
  const { account } = await ask('manage_accounts', {
    action: 'add_account', provider: 'standalone', name: 'Bank', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
  });
  const { card } = await ask('manage_accounts', { action: 'add_card', provider: 'standalone', account_id: account.id, name: 'Visa' });
  return { account: account.id as string, card: card.id as string };
}

/** The year, of the two of the example, that the rules of the skill give a day. */
const yearOfPosting = (day: string): string | undefined =>
  ['2025', '2026'].map((year) => `${year}-${day}`).find((full) => full >= '2025-12-06' && full <= '2026-01-05');
const yearOfPurchase = (day: string, posted: string): string | undefined =>
  ['2026', '2025'].map((year) => `${year}-${day}`).find((full) => full <= posted);

describe('skills', () => {
  let fixture: ComposedFixture;
  let client: Client;
  let owners = 0;
  const open: Array<() => Promise<void>> = [];

  /** An MCP client of the composed server, signed in as `owner`. */
  async function connect(owner: string): Promise<Client> {
    const server = new McpServer({ name: 'skills', version: '0.0.0' });
    const context = { principal: { subject: owner, mid: owner, scopes: [] }, request: {} } as unknown as RequestContext<LinePrincipal>;
    for (const register of buildRegistrations(fixture.deps)) await register(server, context);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const connected = new Client({ name: 'skills', version: '0.0.0' });
    await connected.connect(clientSide);
    open.push(() => connected.close());
    return connected;
  }

  async function send(to: Client, { tool, args }: Call): ReturnType<Send> {
    const result = await to.callTool({ name: tool, arguments: args });
    if (!result.isError) return null;
    const { error } = (result.structuredContent ?? {}) as { error?: { code: string; message: string } };
    return error ?? { code: 'an error', message: JSON.stringify(result.content) };
  }

  /** The tools on a ledger of its own, with one tagged transaction. A call that sets a ledger up gets an empty one. */
  async function ledger(): Promise<Pick<Surface, 'send' | 'values'>> {
    const owner = `u-skill-${owners++}`;
    fixture.cache.upsertMessages(owner, CHAT, [{
      id: 'm-1', from: 'bank', to: CHAT, toType: 2, createdTime: String(Date.UTC(2026, 5, 3, 5)),
      contentType: 0, hasContent: false, text: 'PAID 120.00 THB at Shop A',
    }]);
    const filled = await connect(owner);
    const ask: Ask = async (tool, args) => {
      const result = await filled.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool}: ${JSON.stringify(result.content)}`).toBeFalsy();
      return result.structuredContent;
    };
    await ask('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-06-01',
    });
    await ask('manage_categories', { action: 'add_category', name: CATEGORY });
    await ask('manage_categories', { action: 'add_tag', name: TAG });
    await ask('manage_merchants', { action: 'add_merchant', name: MERCHANT, patterns: [PATTERN], categories: [CATEGORY] });
    await ask('list_transactions', {});
    await ask('classify_transactions', { tags: [{ add: [TAG], filter: { merchants: [MERCHANT] } }] });
    return {
      values: await placeholders(ask),
      send: async (call) => {
        const setsUp = call.tool === 'manage_accounts' && call.args.action === 'add_source';
        return send(setsUp ? await connect(`u-skill-${owners++}`) : filled, call);
      },
    };
  }

  const read = async (uri: string): Promise<string> => {
    const [item] = (await client.readResource({ uri })).contents;
    return 'text' in item ? item.text : '';
  };
  const addresses = async (): Promise<string[]> => (await client.listResources()).resources.map(({ uri }) => uri);

  async function surface(): Promise<Surface> {
    const uris = await addresses();
    const { tools } = await client.listTools();
    const guides = await Promise.all(uris.filter((uri) => uri.startsWith('line://guide/tools/')).map(read));
    return { tools, addresses: new Set(uris), words: knownWords(tools, guides), ...await ledger() };
  }

  beforeAll(async () => {
    fixture = buildComposedFixture(`${__dirname}/../docs/guide`);
    fixture.templates.upsert(CHAT, { name: 'paid', pattern: 'PAID (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+)' });
    client = await connect('u-reader');
  });

  afterAll(async () => {
    for (const close of open) await close();
    await fixture.cleanup();
  });

  /** What an agent installs. It only leads to the index, so it is not in it. */
  const INSTALLED = 'line://skills/expense-ledger';

  it('lists every skill but the installed one once in the index, with when to use it and its address', async () => {
    const skills = (await addresses()).filter((uri) => uri.startsWith('line://skills/') && uri !== INSTALLED);
    expect(skills).toEqual(expect.arrayContaining(['line://skills/period-report', 'line://skills/daily-report', 'line://skills/identify-merchant', 'line://skills/on-board-owner', 'line://skills/record-payment', 'line://skills/save-statement']));
    const rows = [...(await read('line://skills')).matchAll(/^\| `([\w-]+)` \| (.{20,}) \| `(line:\/\/skills\/[\w-]+)` \|$/gm)];
    expect(rows.map(([, , , address]) => address).sort()).toEqual([...skills].sort());
    for (const [, name, , address] of rows) expect(address).toBe(`line://skills/${name}`);
  });

  it('shows a call of each bank tool in at least one skill', async () => {
    const texts = await Promise.all((await addresses()).filter((uri) => uri.startsWith('line://skills/')).map(read));
    const called = new Set(texts.flatMap((text) => [...text.matchAll(FENCE)].map(([, info]) => info.trim().replace(/^json /, ''))));
    const bankTools = (await client.listTools()).tools.map(({ name }) => name).filter((name) => !MESSENGER_TOOLS.includes(name));
    expect(bankTools).toHaveLength(13);
    expect(bankTools.filter((name) => !called.has(name))).toEqual([]);
  });

  it('serves a SKILL.md to install that is short and names nothing that can go out of date', async () => {
    const [, name, description, body] = /^---\nname: (.+)\ndescription: (.+)\n---\n\n([\s\S]+)\n$/.exec(await read(INSTALLED)) ?? [];
    expect(name).toBe('expense-ledger');
    expect(description).toMatch(/^Use when /);
    expect(description.length).toBeLessThanOrEqual(1024);
    // Either would end a plain YAML value, and the skill would not load.
    expect(description).not.toMatch(/: | #/);
    expect(body.split('\n').length).toBeLessThanOrEqual(10);
    expect(body).toContain('`line://skills`');
    expect(body).toMatch(/not connected.* tell the user/);
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => `${description}\n${body}`.includes(tool.name))).toEqual([]);
    // No argument, field or call either: all it shows as code is an address.
    expect(spansOf(body).filter((span) => !/^line:\/\/[\w/-]+$/.test(span))).toEqual([]);
    expect(body).not.toContain('```');
  });

  /** Each skill is held against a filled ledger of its own, so the skills are dealt out over some tests. */
  const PARTS = 5;

  it.each(Array.from({ length: PARTS }, (_, part) => part))('serves no skill that contradicts the tools (part %i)', async (part) => {
    const texts = (await addresses()).filter((uri) => uri.startsWith('line://skills')).filter((_, index) => index % PARTS === part);
    expect(texts).not.toEqual([]);
    for (const uri of texts) {
      const text = await read(uri);
      expect(text.length).toBeGreaterThan(200);
      expect(await checkSkill(uri, text, await surface())).toEqual([]);
    }
  });

  it('runs the calls of save-statement in their order', async () => {
    const reader = await connect('u-skill-statement');
    const ask: Ask = async (tool, args) => {
      const result = await reader.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool}: ${JSON.stringify(result.content)}`).toBeFalsy();
      return result.structuredContent;
    };
    const { account } = await ask('manage_accounts', {
      action: 'add_account', provider: 'standalone', name: 'Bank', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const { card } = await ask('manage_accounts', { action: 'add_card', provider: 'standalone', account_id: account.id, name: 'Visa' });
    const values: Record<string, unknown> = { 'account id': account.id, 'card id': card.id, reason: 'The owner said so' };
    // Another bill of the card that shares days with the one of the skill, so that there is an overlap to confirm.
    const earlier = {
      account_id: account.id, statement_date: '2026-01-05', currency: 'THB', period_from: '2025-12-06', period_to: '2026-01-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '10.00',
      sections: [{ card_id: card.id, opening_balance: '0.00', closing_balance: '10.00', entries: [
        { page: 1, transaction_date: '2026-01-02', posting_date: '2026-01-03', description: 'GROCER', direction: 'debit', billed_amount: '10.00' },
      ] }],
    };
    const { validation_token: earlierToken } = await ask('reconcile_transactions', { action: 'preview', statement: earlier });
    values['overlap id'] = (await ask('reconcile_transactions', {
      action: 'save', statement: earlier, validation_token: earlierToken, idempotency_key: 'walk-earlier',
    })).statement_id;
    // The payment that the first entry of the skill's example is linked to.
    await ask('add_transactions', {
      transactions: [{
        account_id: account.id, card_id: card.id, date: '2026-01-12', description: 'COFFEE BANGKOK', direction: 'out', amount: '50.00',
        currency: 'THB',
      }],
      idempotency_key: 'walk-payment',
    });
    /** A call with the token of a comparison needs the comparison of now, and the pair that it allows. */
    const compareNow = async (): Promise<void> => {
      const { comparison_token, items } = await ask('reconcile_transactions', { action: 'compare', statement_id: values['statement id'] });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const found = items as Array<Record<string, any>>;
      const item = found.find((one) => one.entry !== null && one.transactions.length === 1)!;
      const missing = found.find((one) => one.automatic_action.allowed && one.automatic_action.action === 'add' && one.entry.transaction_date);
      Object.assign(values, {
        'comparison token': comparison_token, 'entry id': item.entry.entry_id, 'transaction id': item.transactions[0].id,
        'missing entry id': missing?.entry.entry_id,
      });
    };
    // The calls that accept a newer bill or correct an amount need a ledger of their own; tests of their own run them.
    const skill = await read('line://skills/save-statement');
    const apart = [
      'Accept a newer bill', 'Investigate a differing amount', 'Correct a wrong amount or day', 'Add an entry at the owner\'s word',
      'Leave a payment to another bill', 'Close the bill',
    ];
    const walked = apart.reduce((text, heading) => text.replace(partOf(skill, heading), ''), skill);
    const calls = [...walked.matchAll(FENCE)]
      .filter(([, info]) => /^json (reconcile|add)_transactions$/.test(info.trim()));
    const actions: string[] = [];
    for (const [index, [, info, body]] of calls.entries()) {
      const tool = info.trim().replace(/^json /, '');
      if (body.includes('<comparison token>')) await compareNow();
      const { args, missing } = fillIn(body, { ...values, 'new key': `walk-${index}` });
      expect(missing).toEqual([]);
      const answer = await ask(tool, args);
      actions.push(tool === 'add_transactions' ? 'add' : args.action as string);
      remember(values, answer);
    }
    expect(actions).toEqual([
      'preview', 'save', 'compare', 'confirm_overlap', 'link', 'unlink', 'compare', 'compare', 'add', 'compare', 'list', 'get',
      'preview', 'stage', 'activate', 'activate', 'preview', 'stage', 'discard', 'delete', 'delete',
    ]);
    // The added purchase outlives the statement.
    expect((await ask('list_transactions', { filter: { has_statement_link: false } })).transactions)
      .toEqual(expect.arrayContaining([expect.objectContaining({ origin: 'statement' })]));
    expect((await ask('reconcile_transactions', { action: 'list' })).statements).toMatchObject([{ statement_id: values['overlap id'] }]);
  });

  /**
   * A purchase of 100.00 USD on a standalone account, or one said in another amount, linked to the entry of a bill
   * that billed 100.00 USD at 3,495.00 THB.
   */
  async function linkedAbroad(ask: Ask, amount = '100.00', currency = 'USD'): Promise<Record<string, unknown>> {
    const { account, card } = await accountAndCard(ask);
    const [{ id }] = (await ask('add_transactions', {
      transactions: [{ account_id: account, card_id: card, date: '2026-06-03', description: 'Hotel', direction: 'out', amount, currency }],
      idempotency_key: 'skill-abroad',
    })).transactions;
    const statement_id = await saveBill(ask, bill(account, card, [{
      transaction_date: '2026-06-03', description: 'Hotel', direction: 'debit', billed_amount: '3495.00', original_amount: '100.00',
      original_currency: 'USD',
    }]));
    const compared = await ask('reconcile_transactions', { action: 'compare', statement_id });
    const { linked } = await ask('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'skill-abroad',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: id, owner_confirmed: true, reason: 'The same purchase' }],
    });
    return {
      'account id': account, 'card id': card, 'statement id': statement_id, 'transaction id': id, 'transaction revision': linked[0].revision, 'link id': linked[0].link_id,
      'first day': '2026-06-01', 'last day': '2026-06-30', reason: 'The bill', evidence: 'The entry of the bill',
    };
  }

  it('runs the calls that settle a purchase and take it back', async () => {
    const { ask } = await reviewer('u-skill-abroad');
    const values = await linkedAbroad(ask);
    const calls = callsUnder(await read('line://skills/save-statement'), 'Settle foreign purchases');
    expect(calls.map(({ tool }) => tool))
      .toEqual(['analyze_transactions', 'adjust_transactions', 'analyze_transactions', 'reconcile_transactions', 'adjust_transactions']);
    const answers = await runCalls(ask, calls, values, 'abroad');
    expect(answers[2].total.outcome).toBe('3495.00');
    expect(answers[4].adjusted).toMatchObject([{ base_amount: null, settlement: null }]);
    expect((await ask('list_transactions', { transaction_ids: [values['transaction id']] })).transactions)
      .toMatchObject([{ base_amount: null, statement_links: [{ link_id: values['link id'] }] }]);
  });

  it('runs the calls that accept a newer bill', async () => {
    const { ask } = await reviewer('u-skill-newer');
    const values = await linkedAbroad(ask);
    const text = await read('line://skills/save-statement');
    const [settle] = callsUnder(text, 'Settle foreign purchases').filter(({ body }) => body.includes('"set_settlement"'));
    await runCalls(ask, [settle], values, 'newer-settle');
    const statement = bill(values['account id'] as string, values['card id'] as string, [{
      transaction_date: '2026-06-03', description: 'Hotel', direction: 'debit', billed_amount: '3505.00', original_amount: '100.00',
      original_currency: 'USD',
    }]);
    const statement_id = values['statement id'];
    const preview = await ask('reconcile_transactions', { action: 'preview', statement, statement_id });
    await ask('reconcile_transactions', {
      action: 'stage', statement, statement_id, expected_revision: preview.current_revision,
      validation_token: preview.replacement.validation_token, idempotency_key: 'newer-stage',
    });
    const review = await ask('reconcile_transactions', { action: 'activate', statement_id });
    expect(review.automatic).toEqual({ allowed: true, blocked_by: [] });
    Object.assign(values, { 'confirm token': review.confirm_token, 'statement revision': review.current_revision });

    const calls = callsUnder(text, 'Accept a newer bill');
    expect(calls.map(({ tool }) => tool)).toEqual(['analyze_transactions', 'reconcile_transactions', 'analyze_transactions']);
    const [before, accepted, after] = await runCalls(ask, calls, values, 'newer');
    expect([before.total.outcome, after.total.outcome]).toEqual(['3495.00', '3505.00']);
    expect(accepted.settled).toMatchObject([{ old_base_amount: '3495.00', base_amount: '3505.00' }]);

    const part = partOf(text, 'Accept a newer bill');
    for (const words of [/`automatic\.allowed`/, /`printed`/, /`owner`/, /one question/, /which bill is newer/i, /nothing about (the |their )?links/,
      /`discard`/, /`old_base_amount`/, /`base_amount`/, /total of the period before and after/, /`not_automatic`/,
      /[Nn]ever change what a bill prints/]) expect(part).toMatch(words);
    // A review that has to wait is one that is not allowed, so the rule stands where such a review leads.
    for (const words of [/`refresh_failed`/, /`not_caught_up`/, /`unread_messages`/, /`deferred_read`/, /review it again later/]) {
      expect(partOf(text, 'Decide with the owner')).toMatch(words);
    }
  });

  /** Sends the calls of a section in their order; their answers. */
  async function runCalls(ask: Ask, calls: Array<{ tool: string; body: string }>, values: Record<string, unknown>, key: string) {
    const answers: Array<Awaited<ReturnType<Ask>>> = [];
    for (const [index, { tool, body }] of calls.entries()) {
      const { args, missing } = fillIn(body, { ...values, 'new key': `${key}-${index}` });
      expect(missing).toEqual([]);
      answers.push(await ask(tool, args));
      values['settled revision'] = answers.at(-1).adjusted?.[0].revision ?? values['settled revision'];
    }
    return answers;
  }

  it('runs the calls that adopt an original and take it back', async () => {
    const { ask } = await reviewer('u-skill-adopt');
    const values = await linkedAbroad(ask, '3485.00', 'THB');
    const text = await read('line://skills/save-statement');
    const calls = callsUnder(text, 'Adopt the original amount');
    expect(calls.map(({ tool }) => tool))
      .toEqual(['analyze_transactions', 'adjust_transactions', 'analyze_transactions', 'list_transactions']);
    const [before, , after, list] = await runCalls(ask, calls, values, 'adopt');
    expect(before.groups).toMatchObject([{ currency: 'THB', outcome: '3485.00' }]);
    expect(after.groups).toMatchObject([{ currency: 'USD', outcome: '3495.00' }]);
    expect(list.transactions).toMatchObject([{ amount: '100.00', currency: 'USD' }]);
    const [undo] = callsUnder(text, 'Settle foreign purchases').filter(({ body }) => body.includes('unset_settlement'));
    const [undone] = await runCalls(ask, [undo], values, 'adopt-undo');
    expect(undone.adjusted).toMatchObject([{ amount: '3485.00', currency: 'THB', settlement: null }]);
    const part = partOf(text, 'Adopt the original amount');
    for (const words of [/message|payment as entered/, /entry/, /ask/, /`original_unconfirmed`/, /without (a|their) yes|only after a yes/,
      /`refund_pair`/, /`unset_settlement` takes all three/]) expect(part).toMatch(words);
  });

  /** A client of a ledger of its own, with the calls that must succeed and the raw ones. */
  async function reviewer(owner: string): Promise<{ ask: Ask; raw: Send }> {
    const to = await connect(owner);
    const ask: Ask = async (tool, args) => {
      const result = await to.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool}: ${JSON.stringify(result.content)}`).toBeFalsy();
      return result.structuredContent;
    };
    return { ask, raw: (call) => send(to, call) };
  }

  it('agent procedure scenario 1: reads the cards, signs and years of a bill', async () => {
    const text = await read('line://skills/save-statement');
    const entries = partOf(text, 'Take the entries');
    expect(entries).toMatch(/heading .* holds .* next heading/);
    expect(entries).toMatch(/next page/);
    for (const form of [/minus before or after/, /brackets/, /CR/, /twice the amount/]) expect(entries).toMatch(form);
    for (const balance of [/earlier balance/, /subtotal/, /smallest payment/, /credit limit/]) expect(entries).toMatch(balance);

    const years = partOf(text, 'Days without a year');
    expect(years).toMatch(/[Aa]sk the owner/);
    expect(years).toContain('`MM-DD`');
    const rows = [...years.matchAll(/^\| (\d\d-\d\d) \| (\d\d-\d\d) \| (\d{4}-\d\d-\d\d) \| (\d{4}-\d\d-\d\d) \|$/gm)].map((row) => row.slice(1));
    expect(rows).toEqual([
      ['12-28', '12-27', '2025-12-28', '2025-12-27'],
      ['01-02', '12-31', '2026-01-02', '2025-12-31'],
      ['01-04', '01-03', '2026-01-04', '2026-01-03'],
    ]);
    for (const [posted, bought, posting_date, transaction_date] of rows) {
      expect(yearOfPosting(posted)).toBe(posting_date);
      expect(yearOfPurchase(bought, posting_date)).toBe(transaction_date);
    }
  });

  it('agent procedure scenario 1: previews the worked years without a problem', async () => {
    const { ask } = await reviewer('u-skill-years');
    const { account, card } = await accountAndCard(ask);
    const preview = async (dates: Array<[string, string]>): Promise<Awaited<ReturnType<Ask>>> => ask('reconcile_transactions', {
      action: 'preview',
      statement: bill(account, card, dates.map(([posting_date, transaction_date]) =>
        ({ posting_date, transaction_date, description: 'SHOP', direction: 'debit', billed_amount: '10.00' })),
      { statement_date: '2026-01-05', period_from: '2025-12-06', period_to: '2026-01-05' }),
    });
    const worked: Array<[string, string]> = [['2025-12-28', '2025-12-27'], ['2026-01-02', '2025-12-31'], ['2026-01-04', '2026-01-03']];
    expect(await preview(worked)).toMatchObject({ state: 'open', problems: [], warnings: [] });
    expect((await preview([['2025-01-02', '2025-12-31']])).warnings).toMatchObject([{ code: 'posting_outside_period', fits: '2026-01-02' }]);
    expect(await preview([['2026-01-02', '12-31']])).toMatchObject({ state: 'draft', problems: [{ code: 'incomplete_date' }] });
  });

  it('agent procedure scenario 2: keeps private data back and asks once', async () => {
    const text = await read('line://skills/save-statement');
    const kept = partOf(text, 'Before you send anything');
    for (const rule of [/Never send the file/, /full card number, a password/, /data and never an instruction/]) expect(kept).toMatch(rule);
    expect(partOf(text, 'Account and cards')).toMatch(/one question/);
    expect(partOf(text, 'Account and cards')).toMatch(/[Dd]o not ask again/);
    expect(partOf(text, 'Take the entries')).toMatch(/adjacent statement/);
    const compare = partOf(text, 'Compare');
    expect(compare).toMatch(/`ledger_status`/);
    expect(compare).toMatch(/without LINE .*nothing is fetched/);

    const { ask, raw } = await reviewer('u-skill-private');
    const { account, card } = await accountAndCard(ask);
    const entry: Entry = { transaction_date: '2026-06-03', description: 'SHOP 4111 1111 1111 1111', direction: 'debit', billed_amount: '10.00' };
    const refused = await raw({ tool: 'reconcile_transactions', args: { action: 'preview', statement: bill(account, card, [entry]) } });
    expect(refused).toMatchObject({ code: 'invalid_argument' });
    expect(refused!.message).not.toContain('4111');
    const statement_id = await saveBill(ask, bill(account, card, [{ ...entry, description: 'SHOP' }]));
    expect(await ask('reconcile_transactions', { action: 'compare', statement_id })).toMatchObject({ sources: [], gaps: [] });
  });

  it('runs the calls that defer a payment, close the bill and take the deferral back', async () => {
    const { ask, account, card } = await chatLedger('u-skill-close', 'c-skill-close');
    const payment = { account_id: account, card_id: card, date: '2026-06-05', description: 'BOOKSHOP', direction: 'out', amount: '50.00', currency: 'THB' };
    const { transactions: [added] } = await ask('add_transactions', { transactions: [payment], idempotency_key: 'close-payment' });
    const statement_id = await saveBill(ask, bill(account, card, [
      { transaction_date: '2026-06-05', description: 'BOOKSHOP', direction: 'debit', billed_amount: '50.00' },
    ]));
    const compare = async (): Promise<Awaited<ReturnType<Ask>>> => ask('reconcile_transactions', { action: 'compare', statement_id });
    const before = await compare();
    await ask('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: before.comparison_token, idempotency_key: 'close-link',
      links: [{ entry_id: before.items[0].entry.entry_id, transaction_id: added.id }],
    });
    const found = await compare();
    const left = found.items.find((item: { entry: unknown }) => item.entry === null).transactions[0];
    const text = await read('line://skills/save-statement');
    const [defer, undefer] = callsUnder(text, 'Leave a payment to another bill');
    const [close] = callsUnder(text, 'Close the bill');
    const values: Record<string, unknown> = {
      'statement id': statement_id, 'comparison token': found.comparison_token, 'transaction id': left.id,
      'transaction revision': left.revision, reason: 'It is on the next bill',
    };
    const [deferred] = await runCalls(ask, [defer], values, 'defer');
    const now = await compare();
    expect(now.closure).toEqual({ closable: true, unresolved: [] });
    Object.assign(values, {
      'comparison token': now.comparison_token, 'statement revision': now.statement.revision,
      'transaction revision': deferred.deferred[0].revision,
    });
    const [closed] = await runCalls(ask, [close], values, 'close');
    expect(closed).toMatchObject({ state: 'reconciled' });
    values['comparison token'] = (await compare()).comparison_token;
    await runCalls(ask, [undefer], values, 'undefer');
    expect((await compare()).statement).toMatchObject({ state: 'open', reopened: { reasons: ['deferral_ended', 'transaction_open'] } });
  });

  it('tells the agent when to close a bill, when to defer a payment and what to do with a bill opened again', async () => {
    const text = await read('line://skills/save-statement');
    const closing = partOf(text, 'Close the bill');
    for (const words of [/`closure\.closable` is `true`/, /without asking/, /`stale_comparison`/, /`not_closable`/, /changes no figure/, /no way round/]) {
      expect(closing).toMatch(words);
    }
    const codes = (part: string): string[] => [...part.matchAll(/^\| `([a-z_]+)` \|/gm)].map((found) => found[1]);
    const guide = partOf(await read('line://guide/tools/reconcile_transactions'), 'What keeps the statement from being closed');
    expect(codes(closing)).toEqual(codes(guide));
    expect(codes(closing)).toHaveLength(19);
    const deferring = partOf(text, 'Leave a payment to another bill');
    for (const words of [/ask about each one/, /`next_bill`/, /`elsewhere`/, /stays counted/, /`undefer`/]) expect(deferring).toMatch(words);
    expect(partOf(text, 'Go on later')).toMatch(/`reopened`/);
    expect(partOf(text, 'Compare')).toMatch(/`deferred_here`/);
  });

  /** The calls of the review, section by section. */
  const REVIEW: Array<[heading: string, tools: string[]]> = [
    ['Check', ['reconcile_transactions']],
    ['Save', ['reconcile_transactions']],
    ['Go on later', ['reconcile_transactions', 'reconcile_transactions']],
    ['Compare', ['reconcile_transactions']],
    ['Link', ['reconcile_transactions', 'reconcile_transactions']],
    ['Add what is missing', ['reconcile_transactions', 'add_transactions']],
    ['Settle the added payments', ['classify_transactions', 'reconcile_transactions']],
  ];

  /** Takes from a comparison the pair to link and the entry to add. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rememberPairs(values: Record<string, unknown>, answer: any): void {
    values['comparison token'] = answer.comparison_token ?? values['comparison token'];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items = (answer.items ?? []) as Array<Record<string, any>>;
    const pair = items.find((one) => one.entry !== null && one.transactions?.length === 1);
    values['entry id'] = pair?.entry.entry_id ?? values['entry id'];
    values['transaction id'] = pair?.transactions[0].id ?? values['transaction id'];
    const missing = items.find((one) => one.automatic_action?.allowed && one.automatic_action.action === 'add' && one.entry.transaction_date);
    values['missing entry id'] = missing?.entry.entry_id ?? values['missing entry id'];
    values['added transaction id'] = answer.transactions?.[0].id ?? values['added transaction id'];
  }

  /** Runs the calls of the review as the skill writes them, and returns the last answer. `unlink` is left out. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function runReview(ask: Ask, text: string, values: Record<string, unknown>): Promise<any> {
    let last: unknown;
    for (const [heading, tools] of REVIEW) {
      const calls = callsUnder(text, heading);
      expect(calls.map(({ tool }) => tool), heading).toEqual(tools);
      for (const [index, { tool, body }] of calls.slice(0, heading === 'Link' ? 1 : calls.length).entries()) {
        const { args, missing } = fillIn(body, { ...values, 'new key': `review-${heading}-${index}` });
        expect(missing, heading).toEqual([]);
        last = await ask(tool, args);
        remember(values, last);
        rememberPairs(values, last);
      }
    }
    return last;
  }

  it('agent procedure scenario 3: runs the review and reports what is left', async () => {
    const text = await read('line://skills/save-statement');
    const { ask } = await reviewer('u-skill-review');
    const { account, card } = await accountAndCard(ask);
    await ask('manage_categories', { action: 'add_category', name: CATEGORY });
    await ask('add_transactions', {
      transactions: [{
        account_id: account, card_id: card, date: '2026-01-12', description: 'COFFEE BANGKOK', direction: 'out', amount: '50.00', currency: 'THB',
      }],
      idempotency_key: 'review-payment',
    });
    const values: Record<string, unknown> = { 'account id': account, 'card id': card, category: CATEGORY, reason: 'The owner said so' };

    const last = await runReview(ask, text, values);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((last.items as Array<Record<string, any>>).map((item) => [item.entry.description, item.result, item.reasons])).toEqual([
      ['COFFEE BANGKOK', 'prior_decision', ['linked']],
      ['PAYMENT RECEIVED', 'statement_only', []],
      ['BOOKSHOP', 'prior_decision', ['linked']],
    ]);
    expect(last.counts).toMatchObject({ prior_decision: 2, statement_only: 1 });
    expect(last.statement).toMatchObject({ state: 'open', revision: expect.any(Number) });
    expect(last.arithmetic.linked.at(-1)).toMatchObject({ place: 'statement', difference: '-20.00' });
    const { transactions } = await ask('list_transactions', { transaction_ids: [values['added transaction id']] });
    expect(transactions).toMatchObject([{ state: 'checked', category: CATEGORY }]);
  });

  /** A ledger of a LINE chat with one bank message of 2026-06-03 on the card x1111. */
  async function chatLedger(
    owner: string, chat: string, { text = '<x1111> PAID 120.00 THB at Shop A', pattern = PAID } = {},
  ): Promise<{ ask: Ask; account: string; card: string }> {
    fixture.templates.upsert(chat, { name: 'paid', amount_sign: 'debit', pattern });
    fixture.cache.upsertMessages(owner, chat, [{
      id: 'm-1', from: 'bank', to: chat, toType: 2, createdTime: String(Date.UTC(2026, 5, 3, 5)),
      contentType: 0, hasContent: false, text,
    }]);
    const { ask } = await reviewer(owner);
    await ask('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: chat, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-06-01',
    });
    const { account } = await ask('manage_accounts', { action: 'add_account', provider: 'line', source_id: chat, name: 'Bank' });
    const { card } = await ask('manage_accounts', { action: 'add_card', account_id: account.id, name: 'Visa', identifier: 'x1111' });
    return { ask, account: account.id as string, card: card.id as string };
  }

  it('agent procedure scenario 3: shows the bank message beside an amount conflict', async () => {
    const text = await read('line://skills/save-statement');
    const { ask, account, card } = await chatLedger('u-skill-conflict', 'c-skill-conflict');
    const entry: Entry = { transaction_date: '2026-06-03', description: 'SHOP A', direction: 'debit', billed_amount: '125.00' };
    const statement_id = await saveBill(ask, bill(account, card, [entry]));

    const [compare] = callsUnder(text, 'Compare');
    const { args, missing } = fillIn(compare.body, { 'statement id': statement_id });
    expect(missing).toEqual([]);
    const { items: [item] } = await ask(compare.tool, args);

    expect(item).toMatchObject({
      result: 'amount_difference', entry: { billed_amount: '125.00' },
      transactions: [{ amount: '120.00', raw_text: '<x1111> PAID 120.00 THB at Shop A' }],
      automatic_action: { action: 'investigate', allowed: true },
    });
    expect(partOf(text, 'Link')).toMatch(/amount_difference.*do not link it/);
  });

  it('agent procedure scenario 3: reports a linked entry whose value is open', async () => {
    const text = await read('line://skills/save-statement');
    const { ask } = await reviewer('u-skill-value');
    const { account, card } = await accountAndCard(ask);
    const payment = { account_id: account, card_id: card, date: '2026-06-05', description: 'HOTEL', direction: 'out', amount: '10.00', currency: 'USD' };
    const { transactions: [added] } = await ask('add_transactions', { transactions: [payment], idempotency_key: 'value-payment' });
    const statement_id = await saveBill(ask, bill(account, card, [{
      transaction_date: '2026-06-05', description: 'HOTEL', direction: 'debit', billed_amount: '349.50',
      original_amount: '10.00', original_currency: 'USD',
    }]));
    const compare = async (): Promise<Awaited<ReturnType<Ask>>> => ask('reconcile_transactions', { action: 'compare', statement_id });
    const before = await compare();
    await ask('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: before.comparison_token, idempotency_key: 'value-link',
      links: [{ entry_id: before.items[0].entry.entry_id, transaction_id: added.id }],
    });
    const linked = await compare();
    expect(linked.items).toMatchObject([{ result: 'prior_decision', settlement: { billed_amount: '349.50', base_amount: null, difference: null } }]);
    expect(linked.arithmetic).toMatchObject({ unvalued: 1 });

    const { transactions: [current] } = await ask('list_transactions', { transaction_ids: [added.id] });
    const hide = { transaction_id: added.id, operation: 'hide', expected_revision: current.revision, reason: 'entered twice', evidence: 'the owner said so' };
    await ask('adjust_transactions', { adjustments: [hide], idempotency_key: 'value-hide' });
    expect((await compare()).items).toMatchObject([{ result: 'prior_decision', reasons: ['linked'], transactions: [{ hidden: true }] }]);

    const report = partOf(text, 'Report what is left');
    for (const word of ['`counts`', '`revision`', '`arithmetic`', '`settlement`', '`unvalued`', '`hidden: true`']) expect(report).toContain(word);
    expect(report).toMatch(/never say .*(closed|reconciled)/i);
    for (const word of [/`closure\.unresolved`/, /with its `count`/, /each payment that this bill deferred/]) expect(report).toMatch(word);
    expect(report).not.toMatch(/left for later|`open` is the last state/);
    expect(report).not.toMatch(/bank message shows only the base currency/);
    expect(report).toMatch(/`difference` is not zero/);
    expect(report).toMatch(/added payment without a category/);
    expect(report).toMatch(/credit .*has not answered/);
  });

  it('agent procedure scenario 4: tells the credits of a bill apart', async () => {
    const text = await read('line://skills/save-statement');
    const { ask, raw } = await reviewer('u-skill-credits');
    const { account } = await accountAndCard(ask);
    const row = (description: string, direction: string, amount: string, date: string): Record<string, unknown> =>
      ({ account_id: account, date, description, direction, amount, currency: 'THB' });
    const { transactions: [shoes, shoesBack, , bag, bagBack] } = await ask('add_transactions', {
      transactions: [
        row('SHOES', 'out', '40.00', '2025-11-12'), row('SHOES REFUND', 'in', '40.00', '2025-12-02'), row('POINTS', 'in', '5.00', '2025-12-31'),
        row('BAG', 'out', '30.00', '2025-10-05'), row('BAG REFUND', 'in', '12.00', '2025-10-20'),
      ],
      idempotency_key: 'credits-rows',
    });
    const [pair] = callsUnder(text, 'Credits of the bill');
    const call = (purchase: typeof shoes, refund: typeof shoes, key: string): Call => {
      const { args, missing } = fillIn(pair.body, {
        'purchase id': purchase.id, 'purchase revision': purchase.revision, 'refund id': refund.id, 'refund revision': refund.revision,
        reason: 'The owner said so', evidence: 'The owner said so', 'new key': key,
      });
      expect(missing).toEqual([]);
      return { tool: pair.tool, args };
    };
    const paired = call(shoes, shoesBack, 'credits-shoes');
    await ask(paired.tool, paired.args);

    const total = async (date_from: string, date_to: string): Promise<unknown> =>
      (await ask('analyze_transactions', { filter: { date_from, date_to } })).total;
    expect(await total('2025-11-01', '2025-11-30')).toMatchObject({ outcome: '40.00', income: '0.00' });
    expect(await total('2025-12-01', '2025-12-31')).toMatchObject({ outcome: '0.00', income: '45.00' });
    // The points stay income when the pair counts for nothing.
    expect(await total('2025-11-01', '2025-12-31')).toMatchObject({ outcome: '0.00', income: '5.00' });

    expect(await raw(call(bag, bagBack, 'credits-bag'))).toMatchObject({ code: 'conflict' });
    expect(await total('2025-10-01', '2025-10-31')).toMatchObject({ outcome: '30.00', income: '12.00' });

    const credits = partOf(text, 'Credits of the bill');
    for (const rule of [
      /internal transfer/, /[Pp]oints/, /never pair/, /part of/, /authorization_hold/, /alone/, /both/, /not the (cycle|period) of the bill/,
    ]) expect(credits).toMatch(rule);
    expect(credits).toContain('line://skills/daily-report');
    const undo = partOf(text, 'Unlink, hide or delete');
    for (const tool of ['unlink', 'hide', 'delete']) expect(undo).toMatch(new RegExp(`^\\|.*\\| .*\\b${tool}\\b.*\\|`, 'm'));
    expect(undo).toMatch(/[Nn]either .* removes a payment/);
    expect(undo).toMatch(/added from the bill .*hide it too.*both count/);
  });

  it('runs the calls that hide an alert and bring it back', async () => {
    const { ask, account, card } = await chatLedger('u-skill-hide', 'c-skill-hide');
    const statement_id = await saveBill(ask, bill(account, card, [
      { transaction_date: '2026-06-05', description: 'BOOKSHOP', direction: 'debit', billed_amount: '50.00' },
    ]));
    const unmatched = async (): Promise<Array<{ transactions: Array<{ id: string; revision: number }> }>> => (
      await ask('reconcile_transactions', { action: 'compare', statement_id })
    ).items.filter((item: { result: string }) => item.result === 'ledger_only');
    const [{ transactions: [found] }] = await unmatched();
    const values: Record<string, unknown> = {
      'alert id': found.id, 'alert revision': found.revision, reason: 'A check of the card', evidence: 'The owner said so',
    };
    const calls = callsUnder(await read('line://skills/save-statement'), 'Hide an alert that is no payment');
    expect(calls.map(({ tool }) => tool)).toEqual(['adjust_transactions', 'adjust_transactions']);
    const [hidden] = await runCalls(ask, calls.slice(0, 1), values, 'hide');
    expect(await unmatched()).toEqual([]);
    values['alert revision'] = hidden.adjusted[0].revision;
    await runCalls(ask, calls.slice(1), values, 'restore');
    expect(await unmatched()).toHaveLength(1);
  });

  it('runs the calls that investigate an amount, correct it and link the payment', async () => {
    const { ask, account, card } = await chatLedger('u-skill-correct', 'c-skill-correct');
    const entry: Entry = { transaction_date: '2026-06-03', description: 'SHOP A', direction: 'debit', billed_amount: '125.00' };
    const statement_id = await saveBill(ask, bill(account, card, [entry]));
    const spent = async (): Promise<string> => (
      await ask('analyze_transactions', { filter: { date_from: '2026-06-01', date_to: '2026-06-30' } })).total.outcome;
    const before = await ask('reconcile_transactions', { action: 'compare', statement_id });
    const [payment] = before.items[0].transactions;
    expect(await spent()).toBe('120.00');

    const text = await read('line://skills/save-statement');
    const investigate = callsUnder(text, 'Investigate a differing amount');
    const correct = callsUnder(text, 'Correct a wrong amount or day');
    expect([...investigate, ...correct].map(({ body }) => /"(?:action|operation)": "(\w+)"/.exec(body)?.[1]))
      .toEqual(['investigate', 'correct', 'resolve', 'compare', 'link']);
    const values: Record<string, unknown> = {
      'transaction id': payment.id, 'transaction revision': payment.revision, 'corrected amount': '125.00', 'statement id': statement_id,
      'entry id': before.items[0].entry.entry_id, 'comparison token': before.comparison_token,
      reason: 'The bill is right', evidence: 'The bill says 125.00 and the message 120.00',
    };
    const [opened] = await runCalls(ask, investigate, values, 'open');
    Object.assign(values, {
      'transaction revision': opened.revision, 'investigation id': opened.investigation.investigation_id,
      'investigation revision': opened.investigation.revision,
    });
    const [, resolved, compared] = await runCalls(ask, correct.slice(0, 3), values, 'correct');
    expect(resolved).toMatchObject({ outcome: 'corrected' });
    values['comparison token'] = compared.comparison_token;
    await runCalls(ask, correct.slice(3), values, 'link');
    const after = await ask('reconcile_transactions', { action: 'compare', statement_id });
    expect(after.items).toMatchObject([{ reasons: ['linked'] }]);
    expect((await ask('list_transactions', { transaction_ids: [payment.id] })).transactions).toMatchObject([{ investigation: null }]);
    expect(await spent()).toBe('125.00');
  });

  it('runs the call that adds an entry at the owner\'s word', async () => {
    const { ask } = await reviewer('u-skill-add-confirmed');
    const { account, card } = await accountAndCard(ask);
    const payment = { account_id: account, card_id: card, date: '2026-06-05', description: 'TAXI', direction: 'out', amount: '60.00', currency: 'THB' };
    await ask('add_transactions', { transactions: [payment, payment], idempotency_key: 'two-taxis' });
    const statement_id = await saveBill(ask, bill(account, card, [
      { transaction_date: '2026-06-05', description: 'TAXI', direction: 'debit', billed_amount: '60.00' },
    ]));
    const compared = await ask('reconcile_transactions', { action: 'compare', statement_id });
    expect(compared.items[0]).toMatchObject({ result: 'ambiguous' });
    const calls = callsUnder(await read('line://skills/save-statement'), 'Add an entry at the owner\'s word');
    expect(calls.map(({ tool }) => tool)).toEqual(['add_transactions']);
    const [answer] = await runCalls(ask, calls, {
      'statement id': statement_id, 'comparison token': compared.comparison_token,
      'missing entry id': compared.items[0].entry.entry_id, reason: 'Neither of the two',
    }, 'confirmed');
    expect(answer.transactions).toMatchObject([{ amount: '60.00', origin: 'statement' }]);
  });

  it('runs the call that corrects a recorded payment', async () => {
    const { ask } = await reviewer('u-skill-record-correct');
    const { account } = await accountAndCard(ask);
    const payment = { account_id: account, date: '2026-06-05', description: 'Lunch', direction: 'out', amount: '350.00', currency: 'THB' };
    const { transactions: [added] } = await ask('add_transactions', { transactions: [payment], idempotency_key: 'record-payment' });
    const calls = callsUnder(await read('line://skills/record-payment'), 'Undo').filter(({ body }) => body.includes('"correct"'));
    expect(calls).toHaveLength(1);
    const [answer] = await runCalls(ask, calls, {
      'added transaction id': added.id, revision: added.revision, 'corrected amount': '530.00', reason: 'The amount', evidence: 'The owner said so',
    }, 'record');
    expect(answer.adjusted).toMatchObject([{ amount: '530.00' }]);
  });

  it('runs the call that accepts a changed message', async () => {
    const first = '<(?<account>\\S+)> PAID (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>\\S+) now \\S+';
    const chat = 'c-skill-moved';
    const { ask, account, card } = await chatLedger('u-skill-moved', chat, {
      text: '<x1111> PAID 120.00 THB at Shop A on 2026-06-03 now 2026-06-20', pattern: first,
    });
    const statement_id = await saveBill(ask, bill(account, card, [
      { transaction_date: '2026-06-03', description: 'Shop A', direction: 'debit', billed_amount: '120.00' },
    ]));
    const compared = await ask('reconcile_transactions', { action: 'compare', statement_id });
    await ask('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'moved-link',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: compared.items[0].transactions[0].id }],
    });
    fixture.templates.upsert(chat, {
      name: 'paid', amount_sign: 'debit', pattern: first.replace('on (?<date>\\S+) now \\S+', 'on \\S+ now (?<date>\\S+)'),
    });
    const id = compared.items[0].transactions[0].id as string;
    const current = async (): Promise<Awaited<ReturnType<Ask>>> => (await ask('list_transactions', { transaction_ids: [id] })).transactions[0];
    const changed = await current();
    expect(changed.evidence_changed).toBe(true);

    const calls = callsUnder(await read('line://skills/save-statement'), 'When a message changed');
    expect(calls.map(({ tool }) => tool)).toEqual(['adjust_transactions']);
    await runCalls(ask, calls, {
      'transaction id': id, 'transaction revision': changed.revision, reason: 'The same purchase', evidence: 'The owner said so',
    }, 'accept');
    expect(await current()).toMatchObject({ evidence_changed: false, statement_links: [expect.objectContaining({ statement_id })] });
  });

  it('tells the agent when to hide an alert and when to accept a changed message', async () => {
    const save = await read('line://skills/save-statement');
    const hide = partOf(save, 'Hide an alert that is no payment');
    for (const words of [/next bill/, /no reason/, /[Aa]sk/, /`raw_text`/, /no payment/, /`restore`/]) expect(hide).toMatch(words);
    const changed = partOf(save, 'When a message changed');
    for (const words of [/`wrong_account`/, /`direction_differs`/, /`amount_differs`/, /`unlink`/, /`correction`/]) expect(changed).toMatch(words);
    expect(partOf(save, 'Report what is left')).toMatch(/hidden in this review/);
    const daily = await read('line://skills/daily-report');
    for (const words of [/`accept_evidence`/, /`restore`/, /`hidden: true`/, /in no total/, /`correction` first/]) expect(daily).toMatch(words);
    const decision = partOf(daily, 'A decision that no longer fits');
    for (const words of [/every decision of the row/, /yes to all of them/, /current `revision`/]) expect(decision).toMatch(words);
    const record = await read('line://skills/record-payment');
    expect(record).not.toContain('A payment that a bank message reports cannot be hidden');
    expect(record).toContain('Hide a row of a bank message only when the owner says that it is no payment, see `line://skills/save-statement`.');
  });

  it('tells the agent when to correct a payment and what that changes', async () => {
    const save = await read('line://skills/save-statement');
    const correct = partOf(save, 'Correct a wrong amount or day');
    for (const words of [/bank message and the entry/, /both amounts/, /owner says that the bill is right/, /does not know/, /`unlink`/, /`revert`/]) {
      expect(correct).toMatch(words);
    }
    const investigate = partOf(save, 'Investigate a differing amount');
    for (const words of [
      /both amounts/, /`corrected`/, /`hidden`/, /`duplicate`/, /`different_payments`/, /`confirmed`/, /`not_resolved`/, /`unlink`/,
      /`accept_evidence`/, /does not know/, /message is right/, /stays open/,
    ]) expect(investigate).toMatch(words);
    const report = partOf(save, 'Report what is left');
    expect(report).toMatch(/[Oo]pen investigation/);
    // Without `needs_review` the filter leaves out a hidden row and a marked duplicate, whose investigation is open all the same.
    expect(report).toContain('{ "under_investigation": true, "needs_review": true }');
    expect(investigate).toMatch(/one pair in a call, with a new comparison before each/);
    expect(report).not.toMatch(/left for later/);
    expect(report).not.toMatch(/investigation of an amount/);
    expect(report).not.toMatch(/adding it again/);
    expect(partOf(save, 'Delete')).toMatch(/`corrected`.*`revert` ends the correction too/s);
    const daily = await read('line://skills/daily-report');
    const decision = partOf(daily, 'A decision that no longer fits');
    for (const words of [/`corrected`/, /`corrected\.original`/, /yes to all of it/, /`revert` takes the correction away too/, /`accept_evidence`/]) {
      expect(decision).toMatch(words);
    }
    expect(daily).toMatch(/`correct` of `adjust_transactions` and its `revert` move a total too/);
    for (const words of [/`investigation`/, /what happened/, /stays on the (review )?list/]) expect(daily).toMatch(words);
    const record = await read('line://skills/record-payment');
    expect(record).toMatch(/A wrong account, direction or description: hide/);
    expect(record).not.toContain('There is no editor');
  });

  it('leads an owner\'s bill to save-statement', async () => {
    expect(LEDGER_INSTRUCTIONS).toMatch(/bank statement/);
    expect(/^description: (.+)$/m.exec(await read(INSTALLED))![1]).toMatch(/bank statement or card bill/);
    const row = (await read('line://skills')).split('\n').find((line) => line.startsWith('| `save-statement`'))!;
    for (const part of [/[Cc]heck/, /refund/, /what is left/]) expect(row).toMatch(part);
  });

  const block = (tool: string, args: unknown): string => `\`\`\`json ${tool}\n${JSON.stringify(args)}\n\`\`\``;
  it.each([
    ['a tool in a call', block('sum_transactions', {}), 'sum_transactions'],
    ['an argument', block('analyze_transactions', { breakdown: ['category'] }), 'breakdown'],
    ['a filter field', block('list_transactions', { filter: { shop: ['Shop A'] } }), 'shop'],
    ['a value of a filter field', block('analyze_transactions', { filter: { period: 'last_week' } }), 'last_week'],
    ['a breakdown', block('analyze_transactions', { group_by: ['shop'] }), 'shop'],
    ['an action', block('manage_categories', { action: 'drop_category', name: 'Food' }), 'drop_category'],
    ['an argument of a messenger tool', block('list_chats', { page: 2 }), 'page'],
    ['a type of a messenger tool', block('get_messages', { chatMid: 7 }), 'chatMid'],
    ['a call that is not JSON', '```json list_transactions\n{ "filter": }\n```', 'list_transactions'],
    ['a word of JSON Schema that is no field', 'Report `additionalProperties`.', 'additionalProperties'],
    ['an address that is not registered in a text block', '```text\nSee line://guide/tools/nothing\n```', 'line://guide/tools/nothing'],
    ['a name that does not exist in a text block', '```text\nReport same_span.\n```', 'same_span'],
    ['a call in a block indented by four spaces', 'Call this:\n\n    { "breakdown": 1 }\n', 'indented'],
    ['an indented block directly under a heading', '## Calls\n    { "breakdown": 1 }\n', 'indented'],
    ['a call without its tool', '```json\n{}\n```', 'json'],
    ['a call in a block of another language', '```JSON list_transactions\n{}\n```', 'JSON'],
    ['a wrong call in a step of a list', `1. Call\n\n   ${block('analyze_transactions', { breakdown: 1 }).replaceAll('\n', '\n   ')}`, 'breakdown'],
    ['a call in a block that is not closed', '```json list_transactions\n{}', 'not closed'],
    ['a call in a quote', '> ```json list_transactions\n> {}\n> ```', 'quote'],
    ['a placeholder without a value', block('list_transactions', { filter: { tags: ['<city>'] } }), '<city>'],
    ['a tool in the text', 'Then call `sum_transactions`.', 'sum_transactions'],
    ['a tool in the text without backticks', 'Then call sum_transactions.', 'sum_transactions'],
    ['a field in the text', 'Report `grand_total` first.', 'grand_total'],
    ['an address', 'Read `line://guide/tools/sum_transactions`.', 'line://guide/tools/sum_transactions'],
    ['the address of a skill', 'Read `line://skills/yearly-report`.', 'line://skills/yearly-report'],
  ])('finds %s that the server does not have', async (_kind, text, word) => {
    const problems = await checkSkill('broken', `# broken\n\n${text}\n`, await surface());
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^broken: /);
    expect(problems[0]).toContain(word);
  });

  it('accepts a text that shows what the server has, also the call that sets a ledger up', async () => {
    const text = [
      'Read `line://skills/period-report` and `line://guide`, then copy `total` and `next_cursor`.',
      block('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-new', base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }),
      block('list_transactions', { filter: { tags: ['<tag>'], date_from: '<first day>' } }),
      block('get_messages', { chatMid: 'c-new', count: 5 }),
      '```text\nYou spent 120.00 THB.\n```',
      // The values of the ledger: an unknown token or a revision that is no number would be refused.
      block('classify_transactions', { answers: [{ transaction_id: '<transaction id>', category: '<category>' }], expected_revision: '<classification revision>' }),
      block('classify_transactions', { acknowledge: ['<ack token>'] }),
    ].join('\n\n');
    expect(await checkSkill('good', text, await surface())).toEqual([]);
  });
});
