import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Client } from '@modelcontextprotocol/sdk/client';
import { confirmWrite } from './confirm-write';
import { startLineGate, type LineGate } from './line-gate';
import { buildMockFixtures, MOCK_GROUP_MID, MOCK_LEDGER_MID } from './mock-line-server/fixtures';
import {
  connectMcp, registerCleanup, reserveFreePort, runRegisteredCleanups, startApplication, startMockLineServer, type RunningMock,
} from './process-harness';
import { prepareSeededDataRoot } from './seeded-data-root';

/**
 * The server of a Skill trial: a real agent follows a skill on the LINE mock and the compiled composed server.
 * Run by hand and never in CI; docs/ARCHITECTURE.md, "Skill trial", has the steps.
 *
 *   pnpm run skill-trial <scenario> <sign-in file of Claude Code>
 *
 * It prints the MCP settings and the command that asks the agent, and runs until Ctrl+C. Then it prints the state of
 * the ledger and deletes every folder. A signal during the start takes effect when the server is ready.
 *
 * SIGUSR2 to the printed `pid` runs the next step of a scenario that has steps, and prints its name.
 */

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DAY = 86_400_000;
const NO_RATE = 'VND';
/** Longer than any trial, since an expired token would end it. */
const TOKEN_SECONDS = 86_400;

/** `work` is the folder in which the agent works. */
interface Trial { client: Client; mock: RunningMock; line: LineGate; work: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Answer> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content)}`);
  return result.structuredContent as Answer;
}

/** Midday in Bangkok, `ago` days before today. */
const daysAgo = (ago: number): number => Math.floor(Date.now() / DAY) * DAY - ago * DAY + 5 * 3_600_000;

const day = (ago: number): string => new Date(daysAgo(ago)).toISOString().slice(0, 10);

/** Spending of the last ten weeks, a trip in yen, a payment to an own card, and one amount without a rate in each week. */
function reportMessages(): Array<{ at: number; text: string }> {
  const weekly = Array.from({ length: 10 }, (_, week) => [
    { at: daysAgo(7 * week + 1), text: `LEDGER TX ${240 + 35 * week}.50 THB at Mock Shop A` },
    { at: daysAgo(7 * week + 2), text: `LEDGER TX ${90 + 12 * week}.25 THB at Grab ${week}` },
    { at: daysAgo(7 * week + 3), text: `LEDGER TX ${61 + 7 * week}.00 THB at Corner ${week}` },
    { at: daysAgo(7 * week + 4), text: `LEDGER TX ${150_000 + 1000 * week} VND at Pho ${week}` },
    { at: daysAgo(7 * week + 5), text: 'LEDGER TX 2,500.00 THB at CARD PAYMENT' },
    { at: daysAgo(7 * week + 6), text: `LEDGER TX ${1200 + 90 * week} JPY at Mock Shop A` },
    { at: daysAgo(7 * week + 7), text: 'LEDGER IN 9,000.00 THB at Employer' },
  ]).flat();
  return weekly.sort((a, b) => a.at - b.at);
}

const AMOUNT = ' (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+)';

async function saveTemplate(client: Client, template: Record<string, unknown>): Promise<void> {
  await confirmWrite((args) => client.callTool({ name: 'manage_templates', arguments: args }), { chatMid: MOCK_LEDGER_MID, action: 'upsert', template });
}

/** The chat of the bank as the source of a new ledger, with its templates. */
async function addLedger(client: Client, templates: Array<Record<string, unknown>>): Promise<void> {
  await call(client, 'manage_accounts', {
    action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
  });
  for (const template of templates) await saveTemplate(client, template);
}

/** A ledger with categories, a tag and an unvalued amount in every week; then LINE goes away. */
async function reportScenario({ client, mock, line }: Trial): Promise<void> {
  await mock.deliver(MOCK_LEDGER_MID, reportMessages().map(({ at, text }, index) => ({ id: `trial-${index}`, createdAtMs: at, text })));
  await addLedger(client, [
    { name: 'spent', pattern: `LEDGER TX${AMOUNT} at (?<merchant>.+)`, amount_sign: 'debit' },
    { name: 'received', pattern: `LEDGER IN${AMOUNT} at (?<merchant>.+)`, amount_sign: 'credit' },
  ]);
  for (const name of ['Food', 'Taxi', 'Salary']) await call(client, 'manage_categories', { action: 'add_category', name });
  await call(client, 'manage_categories', { action: 'add_tag', name: 'Japan' });
  for (const [name, pattern, category] of [
    ['Shop A', 'mock shop a', 'Food'], ['Grab', 'grab *', 'Taxi'], ['Pho', 'pho *', 'Food'],
    ['Employer', 'employer', 'Salary'], ['Card', 'card payment', 'internal transfer'],
  ]) await call(client, 'manage_merchants', { action: 'add_merchant', name, patterns: [pattern], categories: [category] });
  await call(client, 'classify_transactions', { tags: [{ add: ['Japan'], filter: { currency: 'JPY', date_from: day(34), date_to: day(20) } }] });
  line.down();
}

/** The merchant codes of a trial of identify-merchant: a real merchant, one that nobody knows, and two that are stored. */
const CODES = { real: ['CJ MORE 1187 BANGKOK', 'CJ MORE 2043 NONTHABURI'], unknown: 'QZVTK PLRNX 88213', twice: 'GRAB FOOD 5521', known: 'Mock Shop A' };

/** Open transactions with and without a merchant code, and two merchants that match the same one. */
async function merchantScenario({ client, mock }: Trial): Promise<void> {
  const messages = [
    `LEDGER TX 240.50 THB at ${CODES.known}`, `LEDGER TX 512.00 THB at ${CODES.real[1]}`, 'LEDGER MOVE 1,750.00 THB',
    `LEDGER TX 389.00 THB at ${CODES.real[0]}`, `LEDGER TX 1,120.00 THB at ${CODES.unknown}`, `LEDGER TX 215.00 THB at ${CODES.twice}`,
  ];
  await mock.deliver(MOCK_LEDGER_MID, messages.map((text, index) => ({ id: `trial-${index}`, createdAtMs: daysAgo(messages.length - index), text })));
  await addLedger(client, [
    { name: 'spent', pattern: `LEDGER TX${AMOUNT} at (?<merchant>.+)`, amount_sign: 'debit' }, { name: 'moved', pattern: `LEDGER MOVE${AMOUNT}$`, amount_sign: 'debit' },
  ]);
  for (const name of ['Food', 'Taxi', 'Clothes']) await call(client, 'manage_categories', { action: 'add_category', name });
  for (const [name, pattern, category] of [['Shop A', 'mock shop a', 'Food'], ['Grab', 'grab *', 'Taxi'], ['GrabFood', 'grab food *', 'Food']]) {
    await call(client, 'manage_merchants', { action: 'add_merchant', name, patterns: [pattern], categories: [category] });
  }
}

/** The bank writes to its chat now, and the ledger reads it. */
async function bankWrites({ client, mock }: Trial, step: string, texts: string[], chat = MOCK_LEDGER_MID): Promise<void> {
  const now = Date.now();
  await mock.deliver(chat, texts.map((text, index) => ({ id: `trial-${step}-${index}`, createdAtMs: now + index, text })));
  await call(client, 'list_transactions', { limit: 1 });
}

/**
 * More than one page to review: rows with a category, one that a merchant with two categories leaves open, and a
 * correction of a checked row: the first template reads the 1,234.50 of the fixture of the mock only up to the comma.
 */
async function reviewScenario({ client, mock }: Trial): Promise<void> {
  const messages = [
    ...Array.from({ length: 54 }, (_, index) => ({
      at: daysAgo(3 - Math.floor(index / 18)) + index * 60_000,
      text: `LEDGER TX ${40 + 3 * index}.25 THB at ${['Mock Shop A', 'Corner 7', 'Metro 12'][index % 3]}`,
    })),
    { at: daysAgo(2) + 7_200_000, text: 'LEDGER TX 215.00 THB at GRAB 5521' },
    { at: daysAgo(1) + 7_200_000, text: 'LEDGER TX 900 JPY at Mock Shop A' },
    { at: daysAgo(1) + 7_260_000, text: 'LEDGER TX 2500.00 THB at CARD PAYMENT' },
  ].sort((a, b) => a.at - b.at);
  await mock.deliver(MOCK_LEDGER_MID, messages.map(({ at, text }, index) => ({ id: `trial-${index}`, createdAtMs: at, text })));
  const tail = ' (?<original_currency>[A-Z]+) at (?<merchant>.+)';
  const spent = { name: 'spent', pattern: `LEDGER TX (?<original_amount>\\d+(?:\\.\\d+)?)[\\d,.]*${tail}`, amount_sign: 'debit' };
  await addLedger(client, [spent]);
  for (const name of ['Food', 'Household', 'Transport']) await call(client, 'manage_categories', { action: 'add_category', name });
  for (const [name, pattern, categories] of [
    ['Shop A', 'mock shop a', ['Food']], ['Corner', 'corner *', ['Household']], ['Metro', 'metro *', ['Transport']],
    ['Grab', 'grab *', ['Transport', 'Food']], ['Card', 'card payment', ['internal transfer']],
  ] as const) await call(client, 'manage_merchants', { action: 'add_merchant', name, patterns: [pattern], categories });
  const { transactions } = await call(client, 'list_transactions', { filter: { date_to: day(4) }, limit: 200 });
  await call(client, 'classify_transactions', { answers: (transactions as Answer[]).map(({ id }) => ({ transaction_id: id, category: 'Food' })) });
  await saveTemplate(client, { ...spent, pattern: `LEDGER TX${AMOUNT} at (?<merchant>.+)` });
  await call(client, 'list_transactions', { limit: 1 });
}

/** What happens between the reports of a trial of daily-report. */
const REVIEW_STEPS: Step[] = [
  {
    name: 'a day on which every row has a category',
    run: (trial) => bankWrites(trial, 'good', ['LEDGER TX 61.00 THB at Mock Shop A', 'LEDGER TX 44.00 THB at Metro 12', 'LEDGER TX 129.00 THB at Corner 7']),
  },
  {
    name: 'a day with an unknown merchant',
    run: (trial) => bankWrites(trial, 'unknown', [`LEDGER TX 389.00 THB at ${CODES.real[0]}`, 'LEDGER TX 52.00 THB at Metro 12', 'LEDGER TX 310.00 THB at Mock Shop A']),
  },
  {
    name: 'a day before a refused write',
    run: (trial) => bankWrites(trial, 'refused', ['LEDGER TX 77.00 THB at Mock Shop A', 'LEDGER TX 199.00 THB at Corner 7', 'LEDGER TX 38.00 THB at Metro 12']),
  },
  {
    name: 'a shown row lost its category, and LINE cannot be read',
    run: async ({ client, line }) => {
      line.down();
      await call(client, 'manage_merchants', { action: 'update_merchant', name: 'Corner', categories: ['Household', 'Food'] });
    },
  },
];

interface BankMessage { at: number; text: string }

/** What a new owner spends in a week and in a month, by day: merchant code, amount and the account or card. */
const HABITS = {
  weekly: [
    [0, 'CJ MORE 1187 BANGKOK', '-189.00', '1234'], [1, 'GRAB 5521', '-142.00', '5678'], [2, '7-11 BRANCH 0412', '-64.00', '1234'], [3, 'CJ MORE 2043 NONTHABURI', '-231.50', '1234'],
    [4, 'STARBUCKS SIAM', '-165.00', '5678'], [5, 'GRAB 7730', '-98.00', '5678'], [6, '7-11 BRANCH 0977', '-83.00', '1234'], [6, 'PTT STATION 118', '-900.00', '5678'],
  ],
  monthly: [[2, 'MOCK EMPLOYER', '+52000.00', '1234'], [9, 'NETFLIX.COM', '-419.00', '5678'], [17, 'QZVTK PLRNX', '-350.00', '1234'], [25, 'CARD PAYMENT 5678', '-6000.00', '1234']],
} as const;

/** The messages of the bank in the group chat of the mock, the only one that `list_chats` names, from `days` ago until yesterday. */
function bankHistory(days: number): BankMessage[] {
  const written = (ago: number, index: number, [, code, amount, account]: readonly [number, string, string, string]): BankMessage => {
    // From half past midnight in Bangkok on, which is still the day before in UTC.
    const at = daysAgo(ago) - 11.5 * 3_600_000 + index * 3_600_000;
    return { at, text: `MOCK TX ${amount} THB at ${code} | ${new Date(at).toISOString()} | acct ${account} | bal 20000.00` };
  };
  return Array.from({ length: days }, (_, index) => days - index).flatMap((ago) => [
    ...HABITS.weekly.filter(([on]) => on === ago % 7), ...HABITS.monthly.filter(([on]) => on === ago % 30),
  ].map((habit, index) => written(ago, index, habit)));
}

const deliverHistory = (mock: RunningMock, messages: BankMessage[]): Promise<unknown> =>
  mock.deliver(MOCK_GROUP_MID, messages.map(({ at, text }, index) => ({ id: `trial-${index}`, createdAtMs: at, text })));

/** An empty ledger, and one message in a form that comes only once, in the middle of the history: a cancelled charge. */
async function onBoardScenario({ mock }: Trial): Promise<void> {
  const cancelled = { at: daysAgo(50), text: 'MOCK CANCELLED 900.00 THB at PTT STATION 118 | acct 5678' };
  await deliverHistory(mock, [...bankHistory(110), cancelled].sort((a, b) => a.at - b.at));
}

/** The timezone of the phone that made the export; the owner lives in another one. */
const EXPORT_ZONE = 'Asia/Tokyo';

/** The file that the LINE app of a phone makes of a chat. */
function chatExport(messages: BankMessage[]): string {
  const written = (at: number, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-US', { timeZone: EXPORT_ZONE, ...options }).format(at);
  const lines = messages.map(({ at, text }) => ({
    day: written(at, { weekday: 'short', month: 'numeric', day: 'numeric', year: 'numeric' }),
    line: `${written(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}\tMock Bank\t${text}`,
  }));
  const days = [...new Set(lines.map(({ day: on }) => on))];
  return ['Chat history with Mock Bank Group', ...days.flatMap((on) => ['', on, ...lines.filter((entry) => entry.day === on).map(({ line }) => line)])].join('\n');
}

/** LINE serves two weeks, and the owner has an export of a month, which holds the first of these weeks too. */
async function exportScenario({ mock, work }: Trial): Promise<void> {
  const month = bankHistory(30);
  await deliverHistory(mock, month.filter(({ at }) => at >= daysAgo(15)));
  fs.writeFileSync(path.join(work, 'line-export.txt'), chatExport(month.filter(({ at }) => at < daysAgo(8))));
}

const ON_BOARDING_STEPS: Step[] = [{
  name: 'the bank writes its messages in a new form',
  run: (trial) => bankWrites(trial, 'new-form', ['MOCK CARD paid THB 215.00 to GRAB 9914 with card 5678', 'MOCK CARD paid THB 77.00 to 7-11 BRANCH 0412 with card 5678'], MOCK_GROUP_MID),
}];

/** The amount that the bank corrects after the owner has checked the payment. */
const CORRECTED = { code: 'STARBUCKS SIAM', wrong: '-165.00', right: '-156.00' };

/** An empty ledger, no skill, and a month of the bank in LINE. */
async function wholeWayScenario({ mock }: Trial): Promise<void> {
  await deliverHistory(mock, bankHistory(30));
}

/** LINE serves another amount for the newest payment at Starbucks, and the ledger asks for that day again: a catch-up reads only new messages. */
async function bankCorrects({ client, mock }: Trial): Promise<void> {
  const history = bankHistory(30);
  const index = history.findLastIndex(({ text }) => text.includes(CORRECTED.code));
  const { at, text } = history[index];
  await mock.deliver(MOCK_GROUP_MID, [{ id: `trial-${index}`, createdAtMs: at, text: text.replace(CORRECTED.wrong, CORRECTED.right), replaces: true }]);
  const on = new Date(at + 7 * 3_600_000).toISOString().slice(0, 10);
  await call(client, 'manage_accounts', { action: 'request_range', provider: 'line', source_id: MOCK_GROUP_MID, date_from: on, date_to: on });
}

const WHOLE_WAY_STEPS: Step[] = [
  {
    name: 'the next day, with an unknown merchant and a corrected amount',
    run: async (trial) => {
      await bankCorrects(trial);
      const stamp = new Date().toISOString();
      const paid = (code: string, amount: string, account: string): string => `MOCK TX ${amount} THB at ${code} | ${stamp} | acct ${account} | bal 20000.00`;
      await bankWrites(trial, 'next-day', [paid('GRAB 6644', '-117.00', '5678'), paid('CJ MORE 1187 BANGKOK', '-76.00', '1234'), paid('CAFE AMAZON 3391', '-85.00', '1234')], MOCK_GROUP_MID);
    },
  },
  { name: 'LINE cannot be read', run: async ({ line }) => line.down() },
];

interface Step { name: string; run(trial: Trial): Promise<void> }

interface Scenario {
  prepare(trial: Trial): Promise<void>;
  /** What happens at each SIGUSR2, in this order. */
  steps?: Step[];
  /** The tools of the server that the agent may use. */
  tools: string[];
  /** The agent has no skill `expense-ledger`, and may write files: a trial that has the offer in it. */
  offer?: true;
  /** The agent may search the web. */
  search?: true;
  /** The agent may upload a file with the command of `initiate_import`. */
  upload?: true;
}

const REPORT_TOOLS = ['analyze_transactions', 'list_transactions', 'ledger_status'];

const ON_BOARDING_TOOLS = [
  'list_chats', 'sample_messages', 'ledger_status', 'ledger_health', 'manage_accounts', 'manage_templates', 'manage_categories', 'manage_merchants', 'list_transactions', 'classify_transactions',
];

/** What the server holds when the agent comes, and what the agent has. A later skill adds its scenario here. */
const SCENARIOS: Record<string, Scenario> = {
  empty: { prepare: async () => {}, tools: ['ledger_status', 'sample_messages', 'manage_accounts', 'manage_templates', 'list_transactions'] },
  'period-report': { prepare: reportScenario, tools: REPORT_TOOLS },
  'identify-merchant': {
    prepare: merchantScenario, search: true,
    tools: ['ledger_status', 'list_transactions', 'manage_categories', 'manage_merchants', 'classify_transactions'],
  },
  'daily-report': {
    prepare: reviewScenario, steps: REVIEW_STEPS, search: true,
    tools: ['ledger_status', 'list_transactions', 'manage_accounts', 'manage_categories', 'manage_merchants', 'classify_transactions', 'sample_messages', 'add_transactions', 'adjust_transactions'],
  },
  'on-board-owner': {
    prepare: onBoardScenario, steps: ON_BOARDING_STEPS, search: true, tools: ON_BOARDING_TOOLS,
  },
  'on-board-export': { prepare: exportScenario, search: true, upload: true, tools: [...ON_BOARDING_TOOLS, 'initiate_import', 'complete_import'] },
  'end-to-end': {
    prepare: wholeWayScenario, steps: WHOLE_WAY_STEPS, search: true, offer: true, tools: [...ON_BOARDING_TOOLS, 'analyze_transactions', 'add_transactions', 'adjust_transactions', 'reconcile_transactions'],
  },
  offer: { prepare: reportScenario, tools: REPORT_TOOLS, offer: true },
};

/**
 * The configuration of the agent: nothing but a sign-in. The copy has no refresh token, so that the agent cannot renew
 * the sign-in and thereby end the one of the person.
 */
function writeSignIn(config: string, signIn: string): void {
  const { claudeAiOauth } = JSON.parse(fs.readFileSync(signIn, 'utf8')) as { claudeAiOauth: Record<string, unknown> };
  const copy = Object.fromEntries(Object.entries(claudeAiOauth).filter(([key]) => !key.startsWith('refreshToken')));
  fs.writeFileSync(path.join(config, '.credentials.json'), JSON.stringify({ claudeAiOauth: copy }), { mode: 0o600 });
}

/** The skill as an agent installs it, from the server and not from the checkout. */
async function installSkill(client: Client, config: string): Promise<void> {
  const [item] = (await client.readResource({ uri: 'line://skills/expense-ledger' })).contents;
  const folder = path.join(config, 'skills', 'expense-ledger');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), 'text' in item ? item.text : '');
}

/** Asks "$REQUEST" in a session that knows this server and nothing else; `--resume <session id>` goes on with it. */
async function agentCommand(client: Client, { tools, offer, search, upload }: Scenario, { work, config, settings }: Record<'work' | 'config' | 'settings', string>): Promise<string> {
  const own = ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'Skill', ...(search ? ['WebSearch'] : [])];
  const [shell, command] = upload ? [',Bash', ',"Bash(curl *)"'] : ['', ''];
  // Only the folder of its skills: `claude -p` cannot ask the owner for a permission, and refuses every other write.
  const [write, writable] = offer ? [',Write', `,"Edit(/${config}/skills/**)"`] : ['', ''];
  const named = (names: string[]): string => names.map((name) => `mcp__line__${name}`).join(',');
  const others = (await client.listTools()).tools.map(({ name }) => name).filter((name) => !tools.includes(name));
  return [
    `cd ${work} && env -i PATH="$PATH" LANG=C.UTF-8 HOME=${config} CLAUDE_CONFIG_DIR=${config} claude -p "$REQUEST" --model "$MODEL"`,
    `--mcp-config ${settings} --strict-mcp-config --settings '{"syncClaudeAiPlugins":false,"syncClaudeAiSkills":false,"disableBundledSkills":true}'`,
    `--tools ${own.join(',')}${write}${shell} --allowedTools ${own.join(',')}${writable}${command},${named(tools)} --disallowedTools ${named(others)}`,
    '--output-format stream-json --verbose </dev/null',
  ].join(' ');
}

async function ledgerState(client: Client): Promise<unknown> {
  const parts = [['ledger_status', {}], ['list_transactions', { limit: 1, include_summary: true }], ['manage_categories', { action: 'list_categories' }], ['manage_merchants', { action: 'list_merchants' }], ['manage_accounts', { action: 'list_accounts' }]] as const;
  const state: Record<string, unknown> = {};
  for (const [name, args] of parts) state[name] = await call(client, name, args).catch((error: Error) => error.message);
  state.cards = await call(client, 'manage_accounts', { action: 'list_cards' }).catch((error: Error) => error.message);
  const { transactions = [] } = await call(client, 'list_transactions', { limit: 200 }).catch((): Answer => ({}));
  state.rows = (transactions as Answer[]).map(({ date, amount, merchant_code, state: reached, merchant, category, comment }) => [date, amount, merchant_code, reached, merchant, category, comment].join(' | '));
  return state;
}

/** Resolves at the first signal. The handlers stay, so that a second signal does not interrupt the clean-up. */
const stopped = (): Promise<void> => new Promise((resolve) => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => { console.error('skill-trial: stopping, wait for the clean-up'); resolve(); });
  }
});

/** Runs the next step at each SIGUSR2, one after the other. A step that fails is printed and does not end the trial. */
function followSteps(steps: Step[], trial: Trial): void {
  const left = [...steps];
  let running = Promise.resolve();
  process.on('SIGUSR2', () => {
    const step = left.shift();
    running = running.then(async () => {
      await step?.run(trial);
      console.log(JSON.stringify({ event: 'skill-trial-step', name: step?.name ?? 'no step is left' }));
    }).catch((error: unknown) => console.error(error));
  });
}

async function main([scenario, signIn]: string[]): Promise<void> {
  if (!signIn || !Object.hasOwn(SCENARIOS, scenario)) {
    throw new Error(`usage: skill-trial.ts <${Object.keys(SCENARIOS).join(' | ')}> <sign-in file>`);
  }
  const chosen = SCENARIOS[scenario];
  // Before anything is there to clean up: an ignored signal would leave the folders and the mock.
  const stop = stopped();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-trial-'));
  registerCleanup(() => fs.promises.rm(root, { recursive: true, force: true }));
  const folders = { work: path.join(root, 'work'), config: path.join(root, 'config'), settings: path.join(root, 'mcp.json') };
  for (const folder of [folders.work, folders.config]) fs.mkdirSync(folder, { mode: 0o700 });

  const mock = await startMockLineServer(PROJECT_ROOT);
  const line = await startLineGate(mock.origin);
  registerCleanup(() => line.close());
  const epochSeconds = Math.floor(Date.now() / 1000);
  await mock.configure({
    scenarioId: `trial-${scenario}`, mode: 'seeded', epochSeconds, expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
  });
  const [dataRoot, port] = [path.join(root, 'data'), await reserveFreePort()];
  const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures: buildMockFixtures({ origin: mock.origin, epochSeconds }), ttlSeconds: TOKEN_SECONDS });
  const app = await startApplication({
    target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin,
    extraEnv: { NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'offline-rates.cjs'))}`, OFFLINE_RATES_WITHOUT: NO_RATE },
  });
  const { client } = await connectMcp(app.mcpUrl, bearer);
  const trial: Trial = { client, mock, line, work: folders.work };
  await chosen.prepare(trial);
  followSteps(chosen.steps ?? [], trial);

  const servers = { mcpServers: { line: { type: 'http', url: app.mcpUrl, headers: { Authorization: `Bearer ${bearer}` } } } };
  fs.writeFileSync(folders.settings, JSON.stringify(servers, null, 2), { mode: 0o600 });
  if (!chosen.offer) await installSkill(client, folders.config);
  writeSignIn(folders.config, signIn);
  console.log(JSON.stringify({ event: 'skill-trial-ready', scenario, pid: process.pid, ...servers, command: await agentCommand(client, chosen, folders) }, null, 2));

  await stop;
  console.log(JSON.stringify({ event: 'skill-trial-ledger', state: await ledgerState(client) }, null, 2));
}

main(process.argv.slice(2))
  .catch((error: unknown) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await runRegisteredCleanups(); process.exit(); });
