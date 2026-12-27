import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as previous from '../../../tests/support/template-store-v0.2.0';
import { RegexExecutor } from './regex-executor';
import { TemplateStore, templateRevision } from './template-store';
import { matchTemplate } from './transaction-parser';

const CHAT = 'c-1';
const AT = Date.parse('2026-06-01T03:00:00Z');
const PAY = {
  name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) on (?<date>\\S+)',
  amount_sign: 'debit' as const, date_format: 'DD/MM/YYYY', timezone: 'Asia/Tokyo',
};
const OLD_PAY = { ...PAY, name: 'old-pay', amount_sign: 'credit' as const };

let dir: string;
let store: TemplateStore;
let regex: RegexExecutor;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'template-rollback-'));
  store = new TemplateStore(dir);
  regex = new RegexExecutor({ timeoutMs: 1000 });
});
afterEach(async () => {
  await regex.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('template files after a rollback to v0.2.0', () => {
  it('gives the old loader the templates and aliases, without the deactivated ones', async () => {
    store.upsert(CHAT, OLD_PAY);
    store.upsert(CHAT, PAY);
    store.upsertAlias(CHAT, 'บาท', 'THB');
    store.setActive(CHAT, 'old-pay', false);

    const { templates, currency_aliases } = previous.loadTemplates(CHAT, dir);
    expect(templates.map(({ name }) => name)).toEqual(['old-pay', 'pay']);
    const active = previous.filterByTime(templates, AT);
    expect(active).toEqual([PAY]);
    expect(currency_aliases).toEqual({ 'บาท': 'THB' });
    expect(await matchTemplate(regex, 'PAY 12.50 บาท on 31/05/2026', active)).toMatchObject({
      template: { name: 'pay' }, captures: { original_amount: '12.50', original_currency: 'บาท', date: '31/05/2026' },
    });
  });

  it('gives the old loader a template with a reversal hint, which it reads as before', async () => {
    const hinted = { ...PAY, reversal: true };
    store.upsert(CHAT, hinted);
    const { templates } = previous.loadTemplates(CHAT, dir);
    const active = previous.filterByTime(templates, AT);
    expect(active).toEqual([hinted]);
    expect(await matchTemplate(regex, 'PAY 12.50 THB on 31/05/2026', active)).toMatchObject({
      template: { name: 'pay' }, captures: { original_amount: '12.50', original_currency: 'THB', date: '31/05/2026' },
    });

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'x' }, dir);
    expect(store.load(CHAT).templates).toEqual([hinted, { name: 'other', pattern: 'x' }]);
  });

  it('keeps timezone, deactivation and own end when the old release writes the file', () => {
    store.upsert(CHAT, { ...PAY, valid_until: '2030-01-01T00:00:00Z' });
    store.setActive(CHAT, 'pay', false);
    const before = store.load(CHAT);
    expect(before.templates).toEqual([{ ...PAY, valid_until: '2030-01-01T00:00:00Z', active: false }]);

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'x' }, dir);
    const after = store.load(CHAT);
    expect(after.templates).toEqual([...before.templates, { name: 'other', pattern: 'x' }]);
    expect(templateRevision(after)).not.toBe(templateRevision(before));
  });
});
