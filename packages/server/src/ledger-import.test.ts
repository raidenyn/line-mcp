import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as path from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { RequestContext } from '@raidenyn/mcp-runtime';
import type { LinePrincipal } from '@raidenyn/line-mcp';
import { createLineSourcePort, LedgerRefresher, registerBankTools } from '@raidenyn/bank-mcp';
import { parseExportFile, type Message } from '@raidenyn/line-client';
import { buildComposedFixture, type ComposedFixture } from './test-support';

const CHAT = 'c-bank';
const OWNER = 'u-owner';
const PAYMENT = 'PAY 10.00 THB';

interface Row { id: string; occurred_at: number; possible_duplicates: string[] }

/** A chat export imported into the real LINE cache, later served by LINE itself. */
describe('ledger over an imported chat export', () => {
  let fixture: ComposedFixture;
  let server: McpServer;
  let client: Client;
  /** What LINE returns to the next catch-up. */
  let served: Message[];

  beforeEach(async () => {
    fixture = buildComposedFixture(`${__dirname}/../docs/guide`);
    served = [];
    server = new McpServer({ name: 'test', version: '0.0.0' });
    const context = { principal: { subject: OWNER, mid: OWNER, scopes: [] }, request: {} } as unknown as RequestContext<LinePrincipal>;
    registerBankTools(server, context, {
      ...fixture.deps.bank,
      refresher: new LedgerRefresher({ store: fixture.ledger, templates: fixture.templates, regex: fixture.deps.bank.regex, rates: () => Promise.resolve(null), openPort: () => createLineSourcePort({
        ownerMid: OWNER,
        cache: fixture.cache,
        openClient: () => Promise.resolve({
          getMessagesBetween: () => Promise.resolve({
            ok: true, value: { messages: served, coverage: 'complete', oldestReachedMs: null },
          }),
        }),
      }) }),
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientSide);

    fixture.templates.upsert(CHAT, { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)' });
    fixture.ledger.addSource(OWNER, { provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    await fixture.cleanup();
  });

  function importExport(...lines: string[]): void {
    const text = ['Chat history with Bank', 'Saved on: 6/5/2026, 10:00', '', 'Mon, 6/1/2026', ...lines].join('\n');
    fixture.cache.importMessages(OWNER, CHAT, parseExportFile(text, CHAT, 'Asia/Bangkok'));
  }

  const fetched = (id: string, createdAt: string): Message => ({
    id, from: 'bank', to: CHAT, toType: 2, createdTime: String(Date.parse(createdAt)),
    contentType: 0, hasContent: false, text: PAYMENT,
  });

  async function list(): Promise<Row[]> {
    const result = await client.callTool({ name: 'list_transactions', arguments: {} });
    return (result.structuredContent as { transactions: Row[] }).transactions;
  }

  function recordedIds(): string[] {
    const db = new Database(path.join(fixture.dataRoot, 'bank', 'bank.db'), { readonly: true });
    try {
      return db.prepare('SELECT message_id FROM ledger_messages ORDER BY id').pluck().all() as string[];
    } finally {
      db.close();
    }
  }

  it('keeps the transaction id when LINE serves the one imported message', async () => {
    importExport(`09:30\tBank\t${PAYMENT}`);
    const [before] = await list();
    expect(recordedIds()).toEqual([expect.stringMatching(/^export-/)]);

    served = [fetched('4711', '2026-06-01T02:30:12Z')];
    expect(await list()).toEqual([{ ...before, occurred_at: Date.parse('2026-06-01T02:30:12Z'), revision: 2 }]);
    expect(recordedIds()).toEqual(['4711']);
  });

  it('keeps and flags every transaction when one of two identical imported messages is served', async () => {
    importExport(`09:30\tBank\t${PAYMENT}`, `09:30\tBank\t${PAYMENT}`);
    const before = (await list()).map((row) => row.id);
    expect(before).toHaveLength(2);

    served = [fetched('4711', '2026-06-01T02:30:12Z')];
    const after = await list();
    const ids = after.map((row) => row.id);
    expect(ids).toHaveLength(3);
    expect(ids.slice(0, 2)).toEqual(before);
    for (const row of after) expect(row.possible_duplicates).toEqual(ids.filter((id) => id !== row.id));
  });

  describe('of notices that LINE serves as flex messages', () => {
    const notice = (balance = '1,000.00'): string =>
      `รายการเงินออก 100.00 บาท จากบัญชี X-0000 วันที่ 01/06/2026 @09:30 ยอดเงินที่ใช้ได้ ${balance} บาท`;
    const flex = (id: string, merchant: string | null, short = notice()): Message => ({
      id, from: 'bank', to: CHAT, toType: 0, createdTime: String(Date.parse('2026-06-01T02:30:12Z')), contentType: 22, hasContent: false,
      contentMetadata: {
        ALT_TEXT: short,
        FLEX_JSON: merchant === null ? '{' : JSON.stringify({
          type: 'bubble', body: { type: 'box', contents: ['รายการ', merchant].map((text) => ({ type: 'text', text })) },
        }),
      },
    });
    const exported = (short = notice()): string => `09:30\tBank\t[${short}]`;
    const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> =>
      (await client.callTool({ name, arguments: args })).structuredContent as Record<string, unknown>;

    function applyPreset(): void {
      const { templates, currency_aliases: aliases } = fixture.deps.bank.presets.get('scb')!;
      for (const template of templates) fixture.templates.upsert(CHAT, template);
      for (const [alias, currency] of Object.entries(aliases)) fixture.templates.upsertAlias(CHAT, alias, currency);
    }

    it('makes one transaction, imported first', async () => {
      applyPreset();
      importExport(exported());
      const [before] = await list();
      expect(before).toMatchObject({ merchant_code: null });
      served = [flex('4711', 'EXAMPLE SHOP')];
      expect(await list()).toEqual([{ ...before, merchant_code: 'EXAMPLE SHOP', revision: 2 }]);
      expect(recordedIds()).toEqual(['4711']);
    });

    it('makes one transaction, fetched first', async () => {
      applyPreset();
      served = [flex('4711', 'EXAMPLE SHOP')];
      const before = await list();
      expect(before).toMatchObject([{
        amount: '100.00', currency: 'THB', direction: 'out', date: '2026-06-01', account_identifier: 'X-0000', merchant_code: 'EXAMPLE SHOP',
      }]);
      importExport(exported(), '09:31\tBank\thello');
      expect(fixture.cache.getMessages(OWNER, CHAT)).toHaveLength(3);
      expect(await list()).toEqual(before);
    });

    it('settles a data root whose cache holds both copies and whose ledger has the imported one', async () => {
      applyPreset();
      importExport(exported());
      const [before] = await list();
      await call('classify_transactions', { answers: [{ transaction_id: before.id, refunded: true }] });
      // What the release before this change left behind: the flex message is stored and was never read.
      fixture.cache.upsertMessages(OWNER, CHAT, [flex('4711', 'EXAMPLE SHOP')]);
      expect(fixture.cache.getMessages(OWNER, CHAT)).toHaveLength(2);
      const after = await list();
      expect(after).toMatchObject([{
        id: before.id, state: 'checked', refunded: true, merchant_code: null, correction: { new_values: { merchant_code: 'EXAMPLE SHOP' } },
      }]);
      expect(recordedIds()).toEqual(['4711']);
    });

    it('keeps two payments of one amount and minute', async () => {
      applyPreset();
      importExport(exported(), exported(notice('900.00')));
      const ids = (await list()).map(({ id }) => id);
      served = [flex('4711', 'SHOP A'), flex('4712', 'SHOP B', notice('900.00'))];
      const after = await list();
      expect(after.map(({ id }) => id).sort()).toEqual([...ids].sort());
      expect(after.map((row) => row.possible_duplicates)).toEqual([[], []]);
    });

    it('reads a broken card without its merchant', async () => {
      applyPreset();
      served = [flex('4711', null)];
      expect(await list()).toMatchObject([{ amount: '100.00', merchant_code: null }]);
    });

    it('shows the merchant in the effect of a template write', async () => {
      served = [flex('4711', 'EXAMPLE SHOP')];
      expect(await call('manage_templates', { chatMid: CHAT, action: 'apply_preset', preset_name: 'scb' })).toMatchObject({
        status: 'not_saved', effect: { newly_read: { count: 1, examples: [{ values: { merchant_code: 'EXAMPLE SHOP' } }] } },
      });
      expect(await call('sample_messages', { chatMid: CHAT })).toMatchObject({
        messages: [{ raw_text: `[${notice()}]\nรายการ EXAMPLE SHOP` }], preset_suggestions: [{ preset_name: 'scb', matched_count: 1 }],
      });
    });
  });
});
