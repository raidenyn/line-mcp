import { describe, expect, it } from 'vitest';
import { holdsCardNumber } from './standalone';

describe('holdsCardNumber', () => {
  it.each([
    '4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', 'Visa 4111 1111 1111 1111 2028',
    '378282246310005', '4111\u00a01111\u00a01111\u00a01111',
    '4111\u20111111\u20111111\u20111111', '4111\u20131111\u20131111\u20131111', '4111\u22121111\u22121111\u22121111',
    '4111\u200b1111\u200b1111\u200b1111', '\uff14\uff11\uff11\uff11111111111111',
    '\u0e54\u0e51\u0e51\u0e51 \u0e51\u0e51\u0e51\u0e51 \u0e51\u0e51\u0e51\u0e51 \u0e51\u0e51\u0e51\u0e51',
  ])('finds the card number in %j', (text) => expect(holdsCardNumber(text)).toBe(true));

  it.each(['x1111', '4111111111111112', '123-4-56789-0', '4111 1111', '', 'Cash', '12345678901234567890'])(
    'leaves %j alone', (text) => expect(holdsCardNumber(text)).toBe(false));
});
