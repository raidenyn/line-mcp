import { afterEach, describe, expect, it } from 'vitest';
import { dayFinder, dayMs, dayText, instantAt, readDate, startOfDay } from './dates';

const BANGKOK = 'Asia/Bangkok';
const MESSAGE = Date.parse('2026-06-01T03:00:00Z');
const FROM_MESSAGE = { date: '2026-06-01', occurred_at: MESSAGE };
const at = (iso: string): number => Date.parse(iso);

const processTimezone = process.env.TZ;
afterEach(() => {
  if (processTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = processTimezone;
});

describe.each(['UTC', 'America/New_York', 'Asia/Tokyo'])('readDate with the process in %s', (tz) => {
  it.each([
    // day only
    ['31/05/2026', 'DD/MM/YYYY', '2026-05-31', null],
    ['31/05/2026 @10:00', 'DD/MM/YYYY', '2026-05-31', null],
    ['31/05. Available', 'DD/MM', '2026-05-31', null],
    ['31 May 2026', undefined, '2026-05-31', null],
    ['31-May-2026', undefined, '2026-05-31', null],
    ['31 May 26', undefined, '2026-05-31', null],
    ['May 31, 26 14:05', undefined, '2026-05-31', '2026-05-31T07:05:00Z'],
    ['31 May 14:05', undefined, '2026-05-31', '2026-05-31T07:05:00Z'],
    ['Sunday, May 31, 2026', undefined, '2026-05-31', null],
    ['2026/05/31', undefined, '2026-05-31', null],
    ['31 May', undefined, '2026-05-31', null],
    // the furthest years that are still believed
    ['2025-06-01', undefined, '2025-06-01', null],
    ['2027-06-01', undefined, '2027-06-01', null],
    // wall clock in the source's timezone
    ['31/05/2026 23:30', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T16:30:00Z'],
    ['31/05/2026 02:30 PM', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T07:30:00Z'],
    ['31 May 2026 23:30', undefined, '2026-05-31', '2026-05-31T16:30:00Z'],
    ['31 May 2026 at 12:05 AM', undefined, '2026-05-31', '2026-05-30T17:05:00Z'],
    ['2026-05-31T14:05:09', 'YYYY-MM-DD', '2026-05-31', '2026-05-31T07:05:09Z'],
    // an offset makes it an instant
    ['2026-05-31T23:30:00.000Z', undefined, '2026-06-01', '2026-05-31T23:30:00Z'],
    ['31 May 2026 14:30 +0700', undefined, '2026-05-31', '2026-05-31T07:30:00Z'],
    ['31 May 2026 14:30 GMT', undefined, '2026-05-31', '2026-05-31T14:30:00Z'],
    ['31 May 2026 20:30 GMT+7', undefined, '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 GMT+7', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 UTC +07:00. Bye', 'DD/MM/YYYY', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 -0330', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-06-01T00:00:00Z'],
    ['31/05/2026 20:30 GMT−3', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-05-31T23:30:00Z'],
    ['31/05/2026 20:30 Available', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 23:30 +00:00', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-05-31T23:30:00Z'],
  ])('reads %s (%s)', (captured, format, date, instant) => {
    process.env.TZ = tz;
    expect(readDate(captured, format, MESSAGE, BANGKOK)).toEqual({
      date, occurred_at: instant === null ? null : at(instant),
    });
  });

  it.each([
    [undefined, undefined],
    ['', undefined],
    ['30 Feb 2026', undefined],
    ['05/11/2026', undefined],
    ['14:05', undefined],
    ['31 May 2026 14:30 EST', undefined],
    ['31 May 2026 25:00', undefined],
    ['31 May 2026 13:05 PM', undefined],
    ['31/05/26', 'DD/MM/YYYY'],
    ['31/05/2026 20:30 GMT - 7', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 GMT+7:3', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 +2026', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 (GMT+8)', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 9:05 p.m.', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30, GMT+8', 'DD/MM/YYYY HH:mm'],
    ['31/02/2026', 'DD/MM/YYYY'],
    // more than a year from the message: a Buddhist-era or a mistaken year
    ['31/05/2569', 'DD/MM/YYYY'],
    ['31 May 2569', undefined],
    ['31 May 69', undefined],
    ['31/05/0026', 'DD/MM/YYYY'],
    ['2025-05-30', undefined],
    ['2027-06-04 14:05', undefined],
  ])('takes the message time for %s (%s)', (captured, format) => {
    process.env.TZ = tz;
    expect(readDate(captured, format, MESSAGE, BANGKOK)).toEqual(FROM_MESSAGE);
  });
});

describe('readDate', () => {
  it('chooses the year nearest to the message', () => {
    expect(readDate('31/12', 'DD/MM', at('2027-01-01T03:00:00Z'), BANGKOK).date).toBe('2026-12-31');
    // 20:00 UTC on 31 December is already 1 January in Bangkok.
    expect(readDate('01/01', 'DD/MM', at('2026-12-31T20:00:00Z'), BANGKOK).date).toBe('2027-01-01');
    expect(readDate('29 Feb', undefined, at('2028-03-01T03:00:00Z'), BANGKOK).date).toBe('2028-02-29');
    expect(readDate('29 Feb', undefined, at('2026-03-01T03:00:00Z'), BANGKOK).date).toBe('2026-03-01');
  });

  it('keeps the day in a clock change', () => {
    const gap = readDate('8 Mar 2026 02:30', undefined, MESSAGE, 'America/New_York');
    expect(gap).toEqual({ date: '2026-03-08', occurred_at: at('2026-03-08T06:30:00Z') });
    const twice = readDate('1 Nov 2026 01:30', undefined, MESSAGE, 'America/New_York');
    expect(twice).toEqual({ date: '2026-11-01', occurred_at: at('2026-11-01T05:30:00Z') });
  });
});

describe('instantAt', () => {
  it('reads a wall-clock time in the timezone', () => {
    const at = Date.parse('2026-05-30T04:05:00Z');
    expect(instantAt('Asia/Tokyo', '2026-05-30', '13:05')).toBe(at);
    expect(instantAt('Asia/Tokyo', '2026-05-30', '13:05:09')).toBe(at + 9000);
  });
});

describe('startOfDay', () => {
  it.each([
    ['Asia/Bangkok', '2026-05-31', '2026-05-30T17:00:00Z'],
    ['UTC', '2026-05-31', '2026-05-31T00:00:00Z'],
    // clock changes at 02:00, on the day itself and on the day before
    ['America/New_York', '2026-03-08', '2026-03-08T05:00:00Z'],
    ['America/New_York', '2026-03-09', '2026-03-09T04:00:00Z'],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00Z'],
    ['America/New_York', '2026-11-02', '2026-11-02T05:00:00Z'],
    // midnight is skipped, comes twice, or the whole day is skipped
    ['America/Sao_Paulo', '2018-11-04', '2018-11-04T03:00:00Z'],
    ['America/Havana', '2026-11-01', '2026-11-01T04:00:00Z'],
    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00:00Z'],
    ['Pacific/Apia', '2011-12-31', '2011-12-30T10:00:00Z'],
    // nothing stored is older
    ['UTC', '0001-01-01', '1970-01-01T00:00:00Z'],
  ])('%s %s', (timezone, day, instant) => {
    expect(new Date(startOfDay(timezone, dayMs(day))).toISOString()).toBe(instant.replace('Z', '.000Z'));
  });
});

describe('dayFinder', () => {
  it.each([
    ['Asia/Bangkok', '2026-05-31'], ['America/New_York', '2026-03-08'], ['America/New_York', '2026-11-01'],
    // midnight is skipped, or comes twice, or a whole day is skipped
    ['America/Sao_Paulo', '2018-11-04'], ['America/Havana', '2026-11-01'], ['Pacific/Apia', '2011-12-30'],
    // at 00:01 the clock goes back to 23:01 of the day before
    ['America/St_Johns', '2010-11-07'],
    // the furthest from UTC on either side
    ['Pacific/Kiritimati', '2026-05-31'], ['Etc/GMT+12', '2026-05-31'],
  ])('puts an instant on the day whose start is the last one before it: %s %s', (timezone, day) => {
    const dayOf = dayFinder();
    const middle = dayMs(day);
    const days = [-3, -2, -1, 0, 1, 2, 3].map((away) => middle + away * 86_400_000);
    const starts = days.map((start) => startOfDay(timezone, start));
    for (let instant = days[1]; instant < days[5]; instant += 15 * 60_000) {
      const expected = days[starts.filter((start) => start <= instant).length - 1];
      expect(dayOf(timezone, instant), new Date(instant).toISOString()).toBe(dayText(expected));
    }
  });
});

describe('readDate with the timezone of a template', () => {
  const read = (captured: string | undefined, format?: string, messageMs = MESSAGE) =>
    readDate(captured, format, messageMs, BANGKOK, 'America/New_York');

  it('reads wall-clock time in it, day included', () => {
    expect(read('31 May 2026 14:30')).toEqual({ date: '2026-05-31', occurred_at: at('2026-05-31T18:30:00Z') });
    expect(read('31/05/2026', 'DD/MM/YYYY')).toEqual({ date: '2026-05-31', occurred_at: null });
  });

  it('keeps the timezone of the source for an instant and for the time of the message', () => {
    expect(read('2026-05-31T23:30:00Z')).toEqual({ date: '2026-06-01', occurred_at: at('2026-05-31T23:30:00Z') });
    expect(read(undefined)).toEqual(FROM_MESSAGE);
    expect(read('no date')).toEqual(FROM_MESSAGE);
  });

  it('counts the distance to the message from the day it is there', () => {
    // 03:00 UTC on 1 January is still 31 December in New York.
    expect(read('1 Jan 2026', undefined, at('2027-01-01T03:00:00Z')).date).toBe('2026-01-01');
    expect(read('30 Dec 2025', undefined, at('2027-01-01T03:00:00Z')).date).toBe('2025-12-30');
  });
});
