import { describe, expect, it } from 'vitest';
import { parseMilliseconds, parseSwitch, resolveRegexTimeoutMs } from './cli';

describe.each([['resolveRegexTimeoutMs', resolveRegexTimeoutMs], ['parseMilliseconds', parseMilliseconds]])('%s', (_name, parse) => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['   ', undefined],
    ['not-a-number', Number.NaN],
    ['0', 0],
    ['250', 250],
    ['1001', 1001],
  ])('maps %s to %s', (raw, expected) => {
    const actual = parse(raw);
    if (Number.isNaN(expected)) expect(actual).toBeNaN();
    else if (expected === undefined) expect(actual).toBeUndefined();
    else expect(actual).toBe(expected);
  });
});

describe('parseSwitch', () => {
  const parse = (raw: string | undefined): boolean | undefined => parseSwitch('BANK_RECONCILIATION_WRITES', raw);

  it.each([
    [undefined, undefined], ['', undefined], ['  ', undefined],
    ['on', true], ['ON', true], [' on ', true], ['off', false], ['Off', false],
  ])('maps %j to %j', (raw, expected) => expect(parse(raw)).toBe(expected));

  it.each(['of', '0', 'false', 'true'])('refuses %j and names the variable', (raw) => {
    expect(() => parse(raw)).toThrow(/BANK_RECONCILIATION_WRITES.*on or off/);
  });
});
