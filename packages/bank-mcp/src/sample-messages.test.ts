import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Message } from '@raidenyn/line-client';
import { filterSampleMessages, pageSampleMessages, parseSampleDate, parseSampleUntilBound } from './sample-messages';

function message(id: string, iso: string): Message {
  return {
    id,
    from: 'user',
    to: 'chat',
    toType: 1,
    createdTime: String(new Date(iso).getTime()),
    contentType: 0,
    text: id,
    hasContent: false,
  };
}

describe('sample message until bounds', () => {
  const messages = [
    message('midday', '2026-05-31T12:00:00.000Z'),
    message('june', '2026-06-01T00:00:00.000Z'),
    message('may-end', '2026-05-31T23:59:59.999Z'),
  ];

  it('keeps messages later on a date-only until boundary', () => {
    const result = filterSampleMessages(messages, parseSampleUntilBound('2026-05-31'));
    expect(result.map((item) => item.id)).toEqual(['midday', 'may-end']);
  });

  it('expands a month-only until bound through the end of that month', () => {
    const result = filterSampleMessages(messages, parseSampleUntilBound('2026-05'));
    expect(result.map((item) => item.id)).toEqual(['midday', 'may-end']);
  });

  it('does not include March messages for a February until bound', () => {
    const result = filterSampleMessages([
      message('feb-end', '2026-02-28T23:59:59.999Z'),
      message('march', '2026-03-01T00:00:00.000Z'),
    ], parseSampleUntilBound('2026-02'));
    expect(result.map((item) => item.id)).toEqual(['feb-end']);
  });

  it('keeps a complete ISO timestamp as an exact upper bound', () => {
    const result = filterSampleMessages(messages, parseSampleUntilBound('2026-05-31T12:00:00.000Z'));
    expect(result.map((item) => item.id)).toEqual(['midday']);
  });
});

describe('flex messages in a sample', () => {
  const flex: Message = {
    ...message('flex', '2026-05-31T12:00:30.000Z'), contentType: 22, text: undefined, contentMetadata: { ALT_TEXT: 'PAY 1' },
  };

  it('are shown in the form of an export, without the imported copy', () => {
    const copy = { ...message('export-1', '2026-05-31T12:00:00.000Z'), text: '[PAY 1]' };
    expect(filterSampleMessages([copy, flex]).map(({ id, text }) => [id, text])).toEqual([['flex', '[PAY 1]']]);
  });

  it('follow the until bound', () => {
    expect(filterSampleMessages([flex], parseSampleUntilBound('2026-05-30'))).toEqual([]);
  });
});

describe('sample dates', () => {
  it('reads an ISO date as its instant', () => {
    expect(parseSampleDate(undefined, 'since')).toBeUndefined();
    expect(parseSampleDate('2026-05-01', 'since')).toBe(Date.UTC(2026, 4, 1));
    expect(parseSampleDate('2026-05-01T00:00:00Z', 'since')).toBe(Date.UTC(2026, 4, 1));
    for (const until of ['2026-05-31', '2026-05']) {
      expect(parseSampleDate(until, 'until')).toBe(Date.UTC(2026, 4, 31, 23, 59, 59, 999));
    }
  });

  it.each([
    ['since', 'yesterday'], ['since', ''], ['since', 5], ['since', null], ['since', '2026-02-31'], ['since', '2026-2-31'],
    ['since', '2026/02/28'], ['since', 'Feb 28 2026'], ['until', '2026-04-31T00:00:00Z'],
  ] as const)('refuses %s %j', (field, value) => {
    expect(() => parseSampleDate(value, field)).toThrow(
      expect.objectContaining({ code: 'invalid_argument', details: { field } }),
    );
  });
});

describe('sample dates and times', () => {
  let zone: string | undefined;
  beforeEach(() => {
    zone = process.env.TZ;
    process.env.TZ = 'Asia/Bangkok';
  });
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('reads a time without an offset as UTC', () => {
    expect(parseSampleDate('2026-05-01T07:00', 'since')).toBe(Date.UTC(2026, 4, 1, 7));
    expect(parseSampleDate('2026-05-01 07:00', 'since')).toBe(Date.UTC(2026, 4, 1, 7));
    expect(parseSampleDate('2026-05-01T07:00+07:00', 'since')).toBe(Date.UTC(2026, 4, 1));
    expect(parseSampleDate('2026-05-01T07:00:00.500Z', 'since')).toBe(Date.UTC(2026, 4, 1, 7, 0, 0, 500));
  });

  it('keeps a year before 100 in until', () => {
    expect(new Date(parseSampleDate('0050', 'until')!).toISOString()).toBe('0050-12-31T23:59:59.999Z');
    expect(new Date(parseSampleDate('0050-02', 'until')!).toISOString()).toBe('0050-02-28T23:59:59.999Z');
  });

  it('ends a bare year of until with the year', () => {
    expect(parseSampleDate('2026', 'until')).toBe(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
    expect(parseSampleDate('2026', 'since')).toBe(Date.UTC(2026, 0, 1));
  });

  it.each([
    '2026-13', '2026-05-01T25:00Z', '2026-05-01T24:00', '2026-05-01T07:00+99:99', '2026-05-01Tfoo',
    '2026-05-01 07:00 PM', '2026-05-01 (x)',
  ])('refuses %j', (value) => {
    for (const field of ['since', 'until'] as const) {
      expect(() => parseSampleDate(value, field)).toThrow(expect.objectContaining({ code: 'invalid_argument' }));
    }
  });
});

describe('sample pages', () => {
  const same = (ids: string[]) => ids.map((id) => message(id, '2026-05-01T00:00:00.000Z'));
  const at = Date.UTC(2026, 4, 1);

  it('orders messages of one time by id', () => {
    expect(filterSampleMessages(same(['d', 'b', 'a'])).map((item) => item.id)).toEqual(['a', 'b', 'd']);
  });

  it('cuts pages and says where to continue', () => {
    const sorted = filterSampleMessages(same(['e', 'd', 'c', 'b', 'a']));
    const first = pageSampleMessages(sorted, 2);
    expect(first.page.map((item) => item.id)).toEqual(['a', 'b']);
    expect(first.last).toEqual([at, 'b']);
    const second = pageSampleMessages(sorted, 2, first.last!);
    expect(second.page.map((item) => item.id)).toEqual(['c', 'd']);
    const third = pageSampleMessages(sorted, 2, second.last!);
    expect(third.page.map((item) => item.id)).toEqual(['e']);
    expect(third.last).toBeNull();
  });

  it('ends on a full last page and on an empty list', () => {
    expect(pageSampleMessages(same(['a', 'b']), 2).last).toBeNull();
    expect(pageSampleMessages([], 2)).toEqual({ page: [], last: null });
  });
});
