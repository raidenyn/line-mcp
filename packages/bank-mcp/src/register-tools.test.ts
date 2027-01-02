import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { Message, MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './tools';
import { registerBankResources } from './resources';
import { TemplateStore } from './template-store';
import { PresetStore } from './preset-store';
import { RegexExecutor } from './regex-executor';
import { LedgerRefresher } from './ledger/refresh';
import { LedgerStore } from './ledger/ledger-store';
import { FINISHED_SCHEMA } from './ledger/schema-test-support';
import { confirmWrite } from '../../../tests/support/confirm-write';

// ─── Minimal fakes ─────────────────────────────────────────────────────────
// A fake server that just captures the tool/resource handlers registered
// against it, so we can invoke a tool by name without a real MCP transport.

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text: string }>; // eslint-disable-next-line @typescript-eslint/no-explicit-any
  structuredContent?: any; isError?: boolean;
}>;
type ResourceReader = (uri: URL) => Promise<{
  contents: Array<{ uri: string; mimeType: string; text: string }>;
}>;

class FakeServer {
  readonly tools = new Map<string, ToolHandler>();
  readonly resources = new Map<string, string>();
  readonly readers = new Map<string, ResourceReader>();
  registerTool(name: string, _schema: unknown, handler: ToolHandler): void {
    this.tools.set(name, handler);
  }
  registerResource(id: string, uri: string, _meta: unknown, reader: unknown): void {
    this.resources.set(uri, id);
    this.readers.set(uri, reader as ResourceReader);
  }
}

function textMsg(id: string, text: string, createdTime: string): Message {
  return { id, from: 'c', to: 'c', toType: 1, createdTime, contentType: 0, hasContent: false, text } as Message;
}

// A principal-bound reader that always returns a fixed message list — no LINE
// API, no auth, no network. Isolation between principals is achieved by
// createMessageReader below handing each principal its own list.
function fakeReader(messages: Message[]): MessageReader {
  return {
    getMessages: async () => messages,
    getMessagesInRange: async () => messages,
  };
}

const SHARED_TEMPLATE = {
  name: 't1',
  pattern: 'SPENT (?<original_currency>THB) (?<original_amount>[\\d.,]+) at (?<merchant>\\w+)',
  amount_sign: 'debit' as const,
};

let templatesDir: string;
let presetsDir: string;
let currentPrincipal: Principal;
let readerCreations: string[];
let regex: RegexExecutor;
const ledgers: LedgerStore[] = [];

function makeLedger(): LedgerStore {
  const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA });
  ledgers.push(store);
  return store;
}

function makeContext(): RequestContext<Principal> {
  return {
    get principal(): Principal {
      return currentPrincipal;
    },
    // Bank tools never read `request`; a stub is enough to satisfy the type.
    get request(): RequestContext<Principal>['request'] {
      return {} as RequestContext<Principal>['request'];
    },
  };
}

function makeDeps(messagesByPrincipal: Record<string, Message[]> = {
  'user-a': [textMsg('a1', 'SPENT THB 100.00 at StoreA', '1000')],
  'user-b': [textMsg('b1', 'SPENT THB 200.00 at StoreB', '2000')],
}): BankToolDeps<Principal> {
  const templates = new TemplateStore(templatesDir);
  const ledger = makeLedger();
  return {
    createMessageReader: async (p: Principal) => {
      readerCreations.push(p.subject);
      return fakeReader(messagesByPrincipal[p.subject] ?? []);
    },
    refresher: new LedgerRefresher({
      store: ledger,
      openPort: () => ({
        catchUp: () => Promise.resolve({ ok: true, messages: [], caughtUpAt: 0 }),
        read: () => [],
      }),
      templates,
      regex,
      rates: () => Promise.resolve(null),
    }),
    // Real stores, pointed at throwaway temp locations — deliberately ONE
    // instance each, shared by every principal (trusted-tenant model).
    templates,
    presets: new PresetStore(presetsDir), // empty dir → no built-in presets
    regex,
    ledger,
  };
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(() => {
  templatesDir = mkdtempSync(join(tmpdir(), 'bank-tmpl-'));
  presetsDir = mkdtempSync(join(tmpdir(), 'bank-presets-'));
  readerCreations = [];
  currentPrincipal = { subject: 'user-a', scopes: [] };
});
afterEach(async () => {
  for (const ledger of ledgers.splice(0)) ledger.close();
  rmSync(templatesDir, { recursive: true, force: true });
  rmSync(presetsDir, { recursive: true, force: true });
});

describe('registerBankTools', () => {
  it('registers exactly the thirteen bank tools', () => {
    const server = new FakeServer();
    registerBankTools(server as unknown as McpServer, makeContext(), makeDeps());
    expect([...server.tools.keys()].sort()).toEqual(
      [
        'manage_templates', 'sample_messages', 'ledger_status', 'ledger_health', 'manage_accounts', 'manage_categories', 'list_transactions',
        'manage_merchants', 'analyze_transactions', 'classify_transactions', 'add_transactions', 'adjust_transactions',
        'reconcile_transactions',
      ].sort(),
    );
  });

  it('gives two principals isolated readers but shares one template store (trusted-tenant)', async () => {
    const server = new FakeServer();
    const deps = makeDeps();
    registerBankTools(server as unknown as McpServer, makeContext(), deps);

    // Principal A saves a template into the SHARED store.
    currentPrincipal = { subject: 'user-a', scopes: [] };
    const upsert = await confirmWrite(server.tools.get('manage_templates')!, {
      chatMid: 'chatX', action: 'upsert', template: SHARED_TEMPLATE,
    });
    expect(upsert.isError).toBeFalsy();

    // Principal B sees A's template, and samples messages through B's OWN reader.
    currentPrincipal = { subject: 'user-b', scopes: [] };
    const listB = await server.tools.get('manage_templates')!({ chatMid: 'chatX', action: 'list' });
    expect(listB.content[0].text).toContain(SHARED_TEMPLATE.name);
    const resB = await server.tools.get('sample_messages')!({ chatMid: 'chatX', count: 20 });
    expect(resB.content[0].text).toContain('StoreB');
    expect(resB.content[0].text).not.toContain('StoreA');

    // Principal A, the reverse.
    currentPrincipal = { subject: 'user-a', scopes: [] };
    const resA = await server.tools.get('sample_messages')!({ chatMid: 'chatX', count: 20 });
    expect(resA.content[0].text).toContain('StoreA');
    expect(resA.content[0].text).not.toContain('StoreB');

    // A fresh reader was created per principal invocation — the per-owner seam.
    expect(readerCreations).toEqual(['user-b', 'user-a']);
  });

  describe('manage_templates: deactivation and timezone', () => {
    let deps: BankToolDeps<Principal>;
    let list: ToolHandler;
    let manage: (args: Record<string, unknown>) => ReturnType<ToolHandler>;
    beforeEach(() => {
      const server = new FakeServer();
      deps = makeDeps();
      registerBankTools(server as unknown as McpServer, makeContext(), deps);
      list = server.tools.get('manage_templates')!;
      manage = (args) => confirmWrite(server.tools.get('manage_templates')!, { chatMid: 'chatX', ...args });
    });

    it('deactivates and reactivates a template, and a save does neither', async () => {
      await manage({ action: 'upsert', template: SHARED_TEMPLATE });
      expect((await manage({ action: 'deactivate', name: 't1' })).structuredContent.status).toBe('saved');
      const listed = await list({ chatMid: 'chatX', action: 'list' });
      expect(listed.structuredContent.templates).toEqual([{ ...SHARED_TEMPLATE, active: false }]);

      const saved = await manage({ action: 'upsert', template: SHARED_TEMPLATE });
      expect(saved.structuredContent.still_deactivated).toEqual(['t1']);
      writeFileSync(join(presetsDir, 'bank.json'), JSON.stringify({ templates: [SHARED_TEMPLATE, { ...SHARED_TEMPLATE, name: 't2' }] }));
      const applied = await manage({ action: 'apply_preset', preset_name: 'bank' });
      expect(applied.structuredContent.still_deactivated).toEqual(['t1']);

      expect((await manage({ action: 'reactivate', name: 't1' })).isError).toBeFalsy();
      expect(deps.templates.list('chatX').map((t) => t.active)).toEqual([undefined, undefined]);
    });

    it.each(['deactivate', 'reactivate'])('refuses %s without a name or with an unknown one', async (action) => {
      expect(await manage({ action })).toMatchObject({ isError: true });
      expect(await manage({ action, name: 'nope' })).toMatchObject({ isError: true });
    });

    it('stores the canonical timezone and refuses one that is not an IANA name', async () => {
      await manage({ action: 'upsert', template: { ...SHARED_TEMPLATE, timezone: 'asia/tokyo' } });
      expect(deps.templates.list('chatX')).toEqual([{ ...SHARED_TEMPLATE, timezone: 'Asia/Tokyo' }]);
      const refused = await manage({ action: 'upsert', template: { ...SHARED_TEMPLATE, timezone: '+09:00' } });
      expect(refused).toMatchObject({ isError: true });
      expect(refused.structuredContent.error.details.field).toBe('template.timezone');
      expect(deps.templates.list('chatX')).toEqual([{ ...SHARED_TEMPLATE, timezone: 'Asia/Tokyo' }]);
    });
  });

  describe('persistence validation', () => {
    it('rejects an invalid template before persistence', async () => {
      const server = new FakeServer();
      const deps = makeDeps();
      registerBankTools(server as unknown as McpServer, makeContext(), deps);
      const result = await server.tools.get('manage_templates')!({
        chatMid: 'chatX', action: 'upsert',
        template: { name: 'bad', pattern: '([invalid', amount_sign: 'debit' },
      });
      expect(result.isError).toBe(true);
      expect(deps.templates.list('chatX')).toEqual([]);
    });

    it('applies no preset writes when any preset template is invalid (all-or-nothing)', async () => {
      const server = new FakeServer();
      const deps = makeDeps();
      registerBankTools(server as unknown as McpServer, makeContext(), deps);

      // A preset with a valid template first, then an invalid one. Validation
      // must complete before the first write, so neither templates nor
      // aliases reach the store.
      writeFileSync(
        join(presetsDir, 'mixed.json'),
        JSON.stringify({
          description: 'mixed',
          templates: [
            { name: 'good', pattern: 'SPENT (?<original_currency>THB) (?<original_amount>[\\d.,]+)', amount_sign: 'debit' },
            { name: 'bad', pattern: '([invalid', amount_sign: 'debit' },
          ],
          currency_aliases: { บาท: 'THB' },
        }),
      );

      const result = await server.tools.get('manage_templates')!({
        chatMid: 'chatX', action: 'apply_preset', preset_name: 'mixed',
      });
      expect(result.isError).toBe(true);
      expect(deps.templates.list('chatX')).toEqual([]);
      expect(deps.templates.listAliases('chatX')).toEqual({});
    });
  });

  describe('full-call regex timeout containment', () => {
    // A message that triggers catastrophic backtracking against (a|aa)+$.
    const EVIL_MSG = `prefix ${'a'.repeat(40)}!`;

    function makeTimeoutDeps(
      executor: RegexExecutor,
      messagesByPrincipal: Record<string, Message[]>,
    ): BankToolDeps<Principal> {
      return {
        createMessageReader: async (p: Principal) => {
          readerCreations.push(p.subject);
          return fakeReader(messagesByPrincipal[p.subject] ?? []);
        },
        templates: new TemplateStore(templatesDir),
        presets: new PresetStore(presetsDir),
        regex: executor,
        ledger: makeLedger(),
      };
    }

    it('contains a saved-template timeout during sample_messages preset detection', async () => {
      const executor = new RegexExecutor({ timeoutMs: 10 });
      try {
        const server = new FakeServer();
        const deps = makeTimeoutDeps(executor, { 'user-a': [textMsg('m1', EVIL_MSG, '1000')] });
        registerBankTools(server as unknown as McpServer, makeContext(), deps);
        // Save an evil template via a non-timeout server; detectPresets will
        // test it against the message and time out.
        const saveServer = new FakeServer();
        const saveDeps = makeDeps({ 'user-a': [textMsg('m1', EVIL_MSG, '1000')] });
        registerBankTools(saveServer as unknown as McpServer, makeContext(), saveDeps);
        await confirmWrite(saveServer.tools.get('manage_templates')!, {
          chatMid: 'chatX', action: 'upsert',
          template: { name: 'evil', pattern: '(a|aa)+$', amount_sign: 'debit' },
        });
        // Write any preset so detectPresets has a preset to consider; the
        // saved-template test runs first and times out.
        writeFileSync(
          join(presetsDir, 'p.json'),
          JSON.stringify({
            description: 'p',
            templates: [{ name: 'p1', pattern: 'SPENT THB (?<original_amount>\\d+)', amount_sign: 'debit' }],
            currency_aliases: {},
          }),
        );
        const result = await server.tools.get('sample_messages')!({ chatMid: 'chatX', count: 20 });
        expect(result.isError).toBe(true);
        expect(result.structuredContent.error).toMatchObject({
          code: 'internal_error', message: expect.stringContaining('timeout'), details: { reason: 'template_check_failed' },
        });
        expect(result.structuredContent).not.toHaveProperty('messages');
      } finally {
        await executor.close();
      }
    });

    it('contains a built-in-preset timeout during sample_messages preset detection', async () => {
      const executor = new RegexExecutor({ timeoutMs: 10 });
      try {
        const server = new FakeServer();
        const deps = makeTimeoutDeps(executor, { 'user-a': [textMsg('m1', EVIL_MSG, '1000')] });
        registerBankTools(server as unknown as McpServer, makeContext(), deps);
        // No saved templates → detectPresets skips the saved-template loop and
        // goes straight to testing the preset's own (evil) template pattern.
        writeFileSync(
          join(presetsDir, 'evil.json'),
          JSON.stringify({
            description: 'evil preset',
            templates: [{ name: 'evil1', pattern: '(a|aa)+$', amount_sign: 'debit' }],
            currency_aliases: {},
          }),
        );
        const result = await server.tools.get('sample_messages')!({ chatMid: 'chatX', count: 20 });
        expect(result.isError).toBe(true);
        expect(result.structuredContent.error).toMatchObject({
          code: 'internal_error', message: expect.stringContaining('timeout'), details: { reason: 'template_check_failed' },
        });
        expect(result.structuredContent).not.toHaveProperty('messages');
      } finally {
        await executor.close();
      }
    });
  });
});

describe('registerBankResources', () => {
  const besideSkills = (server: FakeServer): string[] => [...server.resources.keys()].filter((uri) => !uri.startsWith('line://skills'));

  it('registers the shared overview plus thirteen tool guides by default, and the skills with their index', () => {
    const server = new FakeServer();
    registerBankResources(server as unknown as McpServer);
    expect(besideSkills(server)).toHaveLength(14);
    expect(besideSkills(server)).toContain('line://guide/tools/reconcile_transactions');
    expect([...server.resources.keys()]).toEqual(expect.arrayContaining(['line://guide', 'line://skills', 'line://skills/period-report', 'line://skills/daily-report', 'line://skills/identify-merchant', 'line://skills/on-board-owner', 'line://skills/expense-ledger']));
  });

  it('omits the shared overview URI when includeOverview is false', () => {
    const server = new FakeServer();
    registerBankResources(server as unknown as McpServer, { includeOverview: false });
    const uris = besideSkills(server);
    expect(uris).toHaveLength(13);
    expect(uris).not.toContain('line://guide');
  });

  it('reads the ledger guides without a missing-file placeholder', async () => {
    const server = new FakeServer();
    registerBankResources(server as unknown as McpServer);
    for (const uri of ['ledger_status', 'ledger_health', 'manage_accounts', 'manage_categories', 'manage_merchants', 'list_transactions', 'analyze_transactions', 'reconcile_transactions'].map((name) => `line://guide/tools/${name}`)) {
      const reader = server.readers.get(uri);
      expect(reader, uri).toBeDefined();
      const read = await reader!(new URL(uri));
      expect(read.contents[0].mimeType).toBe('text/markdown');
      expect(read.contents[0].text).not.toContain('Guide file not found');
      expect(read.contents[0].text.length).toBeGreaterThan(100);
    }
  });
});

describe('the guides of settlements', () => {
  const guide = (name: string): string => readFileSync(join(__dirname, '..', 'docs', 'guide', 'tools', `${name}.md`), 'utf8');

  it('say that revert takes a settlement too and changes the value back', () => {
    const adjust = guide('adjust_transactions');
    expect(adjust).toMatch(/\| `revert` \|[^\n]*settlement/);
    expect(adjust).not.toContain('The `base_amount` and `rate` never change');
    expect(guide('list_transactions')).toMatch(/\| `has_override` \|[^\n]*settlement/);
  });
});
