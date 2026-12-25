import { describe, expect, it } from 'vitest';
import { exportedText, readableMessages, type LineMessage } from './flex-message';

const MINUTE = Date.parse('2026-12-01T03:00:00Z');
const text = (value: string): unknown => ({ type: 'text', text: value });
const row = (label: string, value: string): unknown => ({ type: 'box', layout: 'horizontal', contents: [text(label), text(value)] });
const card = (...contents: unknown[]): string => JSON.stringify({
  type: 'bubble',
  header: { type: 'box', layout: 'vertical', contents: [text('Money out'), text('-100.00')] },
  body: { type: 'box', layout: 'vertical', contents },
});

function flex(id: string, json: string | undefined, alt: string | undefined = 'PAY 1', at = MINUTE + 12_000): LineMessage {
  return { id, createdTime: String(at), contentType: 22, contentMetadata: { ...(alt !== undefined && { ALT_TEXT: alt }), ...(json !== undefined && { FLEX_JSON: json }) } };
}
const imported = (id: string, value = '[PAY 1]', at = MINUTE): LineMessage =>
  ({ id: `export-${id}`, createdTime: String(at), contentType: 0, text: value });
const textOf = (message: LineMessage): string | undefined => readableMessages([message])[0]?.text;
const ids = (...messages: LineMessage[]): string[] => readableMessages(messages).map(({ id }) => id);

describe('text of a flex message', () => {
  it('is the short text as an export writes it, then the merchant line of the card', () => {
    const json = card(row('จากบัญชี', 'X-0000'), row('รายการ', ' EXAMPLE \n SHOP '), row('วันที่/เวลา', '01/12/2026 10:00'));
    expect(textOf(flex('f1', json))).toBe('[PAY 1]\nรายการ EXAMPLE SHOP');
  });

  it('reads a value written in spans', () => {
    const spans = { type: 'text', contents: [{ type: 'span', text: 'EXAMPLE ' }, { type: 'span', text: 'SHOP' }] };
    expect(textOf(flex('f1', card(text('รายการ'), spans)))).toBe('[PAY 1]\nรายการ EXAMPLE SHOP');
  });

  it('reads the text of a node whose list of spans is empty', () => {
    const json = card(...['รายการ', 'SHOP'].map((value) => ({ type: 'text', text: value, contents: [] })));
    expect(textOf(flex('f1', json))).toBe('[PAY 1]\nรายการ SHOP');
  });

  it.each([
    ['the card has no such line', card(row('จากบัญชี', 'X-0000'))],
    ['another label follows', card(text('รายการ'), row('วันที่/เวลา', '01/12/2026 10:00'))],
    ['nothing follows', card(text('รายการ'))],
    ['only a button names it', card({ type: 'button', action: { type: 'message', text: 'รายการ' } }, text('x'))],
    ['there is no card', undefined],
    ['the card is no JSON', '{"type":'],
    ['the card is null', 'null'],
    ['the card is nested too deep', `${'['.repeat(200_000)}${']'.repeat(200_000)}`],
  ])('has no merchant line when %s', (_name, json) => {
    expect(textOf(flex('f1', json))).toBe('[PAY 1]');
  });

  it('writes the line breaks of the short text as the export parser does', () => {
    expect(textOf(flex('f1', undefined, 'PAY\r\n1'))).toBe('[PAY\n1]');
  });

  it('leaves out other content types and messages without a text', () => {
    const image = { id: 'i', createdTime: '1', contentType: 1, contentMetadata: { ALT_TEXT: 'PAY 1' } };
    const bare = { id: 'b', createdTime: '1', contentType: 22 };
    const empty = { id: 't', createdTime: '1', contentType: 0, text: '' };
    expect(readableMessages([image, bare, empty, flex('f1', card(), ' ')])).toEqual([]);
  });
});

describe('imported copy of a flex message', () => {
  const shop = card(row('รายการ', 'SHOP'));

  it('is left out, wherever it stands', () => {
    expect(ids(imported('a'), flex('f1', shop))).toEqual(['f1']);
    expect(ids(flex('f1', shop), imported('a'))).toEqual(['f1']);
  });

  it('is left out once for each card', () => {
    expect(ids(imported('a'), imported('b'), flex('f1', shop))).toEqual(['export-b', 'f1']);
    expect(ids(imported('a'), imported('b'), flex('f1', shop), flex('f2', shop))).toEqual(['f1', 'f2']);
  });

  it('stays when its text or minute is another one, or when LINE served plain text', () => {
    expect(ids(imported('a', '[PAY 2]'), flex('f1', shop))).toHaveLength(2);
    expect(ids(imported('a', '[PAY 1]', MINUTE - 1), flex('f1', shop))).toHaveLength(2);
    expect(ids(imported('a'), { ...imported('x'), id: 'm1' })).toHaveLength(2);
  });
});

describe('exportedText', () => {
  it.each([
    ['[PAY 1]\nรายการ SHOP', '[PAY 1]'],
    ['[PAY\n1]\nรายการ SHOP', '[PAY\n1]'],
    ['[PAY 1]', '[PAY 1]'],
    ['PAY 1\nรายการ SHOP', 'PAY 1\nรายการ SHOP'],
    ['[PAY 1]\nanother line', '[PAY 1]\nanother line'],
  ])('of %j is %j', (value, expected) => {
    expect(exportedText(value)).toBe(expected);
  });
});
