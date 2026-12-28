import { describe, expect, it } from 'vitest';
import { LedgerError } from './errors';
import {
  STATEMENT_SCHEMA, cardsOf, checkStatement, contentHash, overlaps, parseStatement, requireDaysUpTo, saidBy, stateOf,
  type Coverage, type Problem,
} from './statements';
import { requirePrivateText } from './standalone';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

const entry = (amount: string, direction: 'debit' | 'credit', more: Raw = {}): Raw => ({
  page: 1, transaction_date: '2026-12-10', posting_date: '2026-12-11', description: 'Shop', direction, billed_amount: amount, ...more,
});

/** The arguments of a complete THB bill of two cards. */
function bill(change?: (statement: Raw) => void): Raw {
  const statement: Raw = {
    account_id: 'a-1', statement_date: '2027-01-05', currency: 'THB',
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement',
    page_count: 2, pages: [1, 2], opening_balance: '500.00', closing_balance: '515.50',
    sections: [
      { card_id: 'c-a', opening_balance: '100.00', closing_balance: '135.50',
        entries: [entry('50.00', 'debit'), entry('5.50', 'debit', { description: 'Fee' }), entry('20.00', 'credit', { description: 'Payment' })] },
      { card_id: 'c-b', opening_balance: '400.00', closing_balance: '380.00',
        entries: [entry('10.00', 'debit', { page: 2 }), entry('25.00', 'credit', { description: 'Refund' }), entry('5.00', 'credit', { description: 'Reversal' })] },
    ],
  };
  change?.(statement);
  return statement;
}

const check = (change?: (statement: Raw) => void): ReturnType<typeof checkStatement> => checkStatement(parseStatement(bill(change)));
const codes = (problems: Problem[]): string[] => problems.map(({ code }) => code);

function refusal(work: () => unknown): LedgerError {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(LedgerError);
    return error as LedgerError;
  }
  throw new Error('expected a refusal');
}

const first = (s: Raw): Raw => s.sections[0].entries[0];

describe('a statement that is complete', () => {
  it('accepts a complete bill', () => {
    const { problems, warnings, checks } = check();
    expect({ problems, warnings, state: stateOf(problems) }).toEqual({ problems: [], warnings: [], state: 'open' });
    expect(checks.map(({ place, difference }) => [place, difference]))
      .toEqual([['sections[0]', '0.00'], ['sections[1]', '0.00'], ['statement', '0.00']]);
    expect(checks[0]).toEqual({
      place: 'sections[0]', card_id: 'c-a', opening_balance: '100.00', debits: '55.50', credits: '20.00',
      expected_closing_balance: '135.50', closing_balance: '135.50', difference: '0.00',
    });
    expect(STATEMENT_SCHEMA).toMatchObject({ type: 'object' });
  });

  it('accepts a card without entries', () => {
    const { problems } = check((s) => {
      s.sections.push({ card_id: 'c-z', opening_balance: '0.00', closing_balance: '0.00', entries: [] });
    });
    expect(problems).toEqual([]);
  });
});

const ROWS: Array<[string, (s: Raw) => void, string]> = [
  ['an unknown field of the statement', (s) => { s.file = 'x'; }, 'statement.file'],
  ['an unknown field of a section', (s) => { s.sections[0].password = 'x'; }, 'statement.sections[0].password'],
  ['an unknown field of an entry', (s) => { first(s).raw = 'x'; }, 'statement.sections[0].entries[0].raw'],
  ['a null', (s) => { s.bank_reference = null; }, 'statement.bank_reference'],
  ['a missing field', (s) => { delete s.page_count; }, 'statement.page_count'],
  ['a card twice', (s) => { s.sections[1].card_id = 'c-a'; }, 'statement.sections[1].card_id'],
  ['two sections without a card', (s) => { delete s.sections[0].card_id; delete s.sections[1].card_id; }, 'statement.sections[1].card_id'],
  ['a page that was not read', (s) => { first(s).page = 3; }, 'statement.sections[0].entries[0].page'],
  ['a page twice', (s) => { s.pages = [1, 1]; }, 'statement.pages'],
  ['a page above the count', (s) => { s.pages = [1, 3]; }, 'statement.pages'],
  ['too many sections', (s) => { s.sections = Array.from({ length: 21 }, (_, i) => ({ card_id: `c-${i}`, entries: [] })); }, 'statement.sections'],
  ['too many entries', (s) => { s.sections[0].entries = Array.from({ length: 501 }, () => entry('1.00', 'debit')); }, 'statement.sections'],
  ['too many pages', (s) => { s.page_count = 201; }, 'statement.page_count'],
  ['a period that ends before it starts', (s) => { s.period_from = '2027-02-01'; }, 'statement.period_to'],
  ['a period without its source', (s) => { delete s.period_basis; }, 'statement.period_basis'],
  ['a source without a period', (s) => { delete s.period_from; delete s.period_to; }, 'statement.period_from'],
  ['a time without a date', (s) => { delete first(s).transaction_date; first(s).transaction_time = '10:00'; }, 'statement.sections[0].entries[0].transaction_time'],
  ['a half original amount', (s) => { first(s).original_amount = '1.00'; }, 'statement.sections[0].entries[0].original_currency'],
  ['a half original currency', (s) => { first(s).original_currency = 'USD'; }, 'statement.sections[0].entries[0].original_amount'],
  ['a wrong direction', (s) => { first(s).direction = 'out'; }, 'statement.sections[0].entries[0].direction'],
  ['a blank description', (s) => { first(s).description = '   '; }, 'statement.sections[0].entries[0].description'],
  ['a long description', (s) => { first(s).description = 'a'.repeat(201); }, 'statement.sections[0].entries[0].description'],
  ['a blank reference', (s) => { s.bank_reference = ' '; }, 'statement.bank_reference'],
  ['a long reference', (s) => { s.bank_reference = 'r'.repeat(101); }, 'statement.bank_reference'],
];

const AMOUNTS: unknown[] = ['10.005', '0', '-5.00', 5, '90071992547409.92', '+1.00', '1,000.00'];

describe('a malformed statement is refused', () => {
  it.each(ROWS)('%s', (_name, change, field) => {
    const error = refusal(() => parseStatement(bill(change)));
    expect([error.code, error.details?.field]).toEqual(['invalid_argument', field]);
  });

  it.each(AMOUNTS)('the billed amount %s', (amount) => {
    const error = refusal(() => parseStatement(bill((s) => { first(s).billed_amount = amount; })));
    expect(error.details?.field).toBe('statement.sections[0].entries[0].billed_amount');
    if (typeof amount === 'string' && amount.length > 3) expect(error.message).not.toContain(amount);
  });

  it('a date and a currency that do not exist, without repeating them', () => {
    const date = refusal(() => parseStatement(bill((s) => { first(s).posting_date = '2026-13-45'; })));
    expect(date.details?.field).toBe('statement.sections[0].entries[0].posting_date');
    expect(date.message).not.toContain('2026-13-45');
    const currency = refusal(() => parseStatement(bill((s) => { s.currency = 'XYZ'; })));
    expect(currency.details?.field).toBe('statement.currency');
    expect(currency.message).not.toContain('XYZ');
    expect(refusal(() => parseStatement('x')).details?.field).toBe('statement');
  });
});

describe('the days of a statement', () => {
  it.each(['1999-12-31', '2027-01-12', '2569-12-20'])('refuses %s without repeating it', (day) => {
    for (const change of [
      (s: Raw) => { first(s).posting_date = day; }, (s: Raw) => { first(s).transaction_date = day; },
      (s: Raw) => { s.statement_date = day; },
    ]) {
      const error = refusal(() => requireDaysUpTo(parseStatement(bill(change)), '2027-01-11'));
      expect(error.code).toBe('invalid_argument');
      expect(error.message).not.toContain(day);
    }
  });

  it('leaves a day without a year alone', () => {
    const statement = parseStatement(bill((s) => { first(s).posting_date = '12-31'; }));
    expect(() => requireDaysUpTo(statement, '2027-01-11')).not.toThrow();
  });
});

describe('normalising', () => {
  it('normalises texts, the sign of zero and the currency', () => {
    const statement = parseStatement(bill((s) => {
      s.currency = 'thb';
      s.bank_reference = '  R  1 ';
      first(s).description = ' A \n  B ';
      s.sections[0].opening_balance = '-0.00';
    }));
    expect([statement.currency, statement.bank_reference, statement.sections[0].entries[0].description, statement.sections[0].opening_balance])
      .toEqual(['THB', 'R 1', 'A B', 0]);
    expect(Object.is(statement.sections[0].opening_balance, -0)).toBe(false);
  });
});

describe('the problems of a draft', () => {
  it('names a missing page', () => {
    const { problems } = check((s) => { s.page_count = 3; s.pages = [1, 3]; s.sections[1].entries[0].page = 3; });
    expect(problems).toEqual([{ code: 'missing_pages', pages: [2] }]);
  });

  it('names a period that is not known and derives none', () => {
    const { problems } = check((s) => { delete s.period_from; delete s.period_to; delete s.period_basis; });
    expect(problems).toEqual([{ code: 'period_unknown' }]);
  });

  it('names a date without a year and an entry without a date', () => {
    const { problems } = check((s) => {
      first(s).posting_date = '12-31';
      delete s.sections[0].entries[1].posting_date;
      delete s.sections[1].entries[0].posting_date;
      delete s.sections[1].entries[0].transaction_date;
    });
    expect(problems).toEqual([
      { code: 'incomplete_date', place: 'sections[0].entries[0]' }, { code: 'incomplete_date', place: 'sections[1].entries[0]' },
    ]);
  });

  it('names a missing balance once for each part', () => {
    const { problems, checks } = check((s) => { delete s.sections[0].closing_balance; delete s.sections[0].opening_balance; });
    expect(problems).toEqual([{ code: 'balance_missing', place: 'sections[0]' }]);
    expect(checks[0]).toMatchObject({ opening_balance: null, expected_closing_balance: null, closing_balance: null, difference: null });
  });
});

describe('the arithmetic', () => {
  it.each([['135.51', '0.01'], ['135.49', '-0.01']])('finds a closing balance of %s', (closing, difference) => {
    const { problems } = check((s) => { s.sections[0].closing_balance = closing; });
    expect(problems[0]).toEqual({ code: 'arithmetic', place: 'sections[0]', expected: '135.50', stated: closing, difference });
    expect(codes(problems)).toContain('sections_total');
  });

  it('finds an error of the whole only', () => {
    const { problems } = check((s) => { s.closing_balance = '515.00'; });
    expect(codes(problems)).toEqual(['arithmetic', 'sections_total']);
    expect(problems[0]).toMatchObject({ place: 'statement', difference: '-0.50' });
  });

  it('finds a card that is left out although its movement is zero', () => {
    const { problems } = check((s) => {
      s.opening_balance = '500.00';
      s.closing_balance = '500.00';
      s.sections = [{ card_id: 'c-a', opening_balance: '100.00', closing_balance: '100.00', entries: [] }];
    });
    expect(problems).toEqual([
      { code: 'sections_total', balance: 'opening', expected: '100.00', stated: '500.00', difference: '400.00' },
      { code: 'sections_total', balance: 'closing', expected: '100.00', stated: '500.00', difference: '400.00' },
    ]);
  });

  it('compares the openings when a closing balance is missing', () => {
    const { problems } = check((s) => { delete s.sections[1].closing_balance; s.opening_balance = '1.00'; });
    expect(codes(problems)).toEqual(['balance_missing', 'arithmetic', 'sections_total']);
    expect(problems.at(-1)).toMatchObject({ balance: 'opening' });
  });

  it('adds up beyond the safe integers', () => {
    const { checks, problems } = check((s) => {
      s.sections = [{ entries: Array.from({ length: 500 }, () => entry('90071992547409.91', 'debit')) }];
    });
    expect(checks[0].debits).toBe('45035996273704955.00');
    expect(codes(problems)).toContain('balance_missing');
  });

  it('reads each currency with its digits', () => {
    const jpy = (amount: string): Raw => bill((s) => {
      s.currency = 'JPY';
      delete s.opening_balance;
      delete s.closing_balance;
      s.sections = [{ entries: [entry(amount, 'debit')] }];
    });
    expect(checkStatement(parseStatement(jpy('1500'))).checks[0].debits).toBe('1500');
    expect(refusal(() => parseStatement(jpy('1500.0'))).code).toBe('invalid_argument');
    const kwd = parseStatement(bill((s) => { s.currency = 'KWD'; first(s).billed_amount = '1.234'; }));
    expect(kwd.sections[0].entries[0].billed_amount).toBe(1234);
  });
});

describe('a posting outside the period', () => {
  it('warns about a wrong year with the day that would fit', () => {
    const { warnings, problems } = check((s) => { first(s).posting_date = '2026-01-03'; });
    expect(warnings).toEqual([
      { code: 'posting_outside_period', place: 'sections[0].entries[0]', posting_date: '2026-01-03', fits: '2027-01-03' },
    ]);
    expect(problems).toEqual([]);
  });

  it('says nothing about an older purchase', () => {
    expect(check((s) => { first(s).transaction_date = '2026-10-01'; }).warnings).toEqual([]);
  });

  it('knows the leap day', () => {
    const run = (date: string): unknown => check((s) => {
      s.period_from = '2025-02-01';
      s.period_to = '2025-03-05';
      s.statement_date = '2025-03-05';
      s.sections = [{ entries: [entry('1.00', 'debit', { posting_date: date })] }];
    }).warnings;
    expect(run('2024-02-29')).toEqual([expect.objectContaining({ fits: null })]);
    expect(() => parseStatement(bill((s) => { first(s).posting_date = '02-29'; }))).not.toThrow();
    expect(refusal(() => parseStatement(bill((s) => { first(s).posting_date = '02-30'; }))).code).toBe('invalid_argument');
  });
});

describe('the content of a statement', () => {
  const hash = (change?: (s: Raw) => void): string => contentHash(parseStatement(bill(change)));

  it('hashes the content and not the order', () => {
    expect(hash((s) => {
      s.sections.reverse();
      s.sections[0].entries.reverse();
      s.pages.reverse();
      s.sections[0].closing_balance = '380';
    })).toBe(hash());
    expect(hash((s) => { s.sections[0].entries.pop(); })).not.toBe(hash());
    expect(hash((s) => { s.sections[1].entries[0].page = 1; })).not.toBe(hash());
    expect(hash((s) => { s.sections[1].entries.push(s.sections[0].entries.pop()); })).not.toBe(hash());
  });

  it('counts each of two equal entries', () => {
    const twice = hash((s) => { s.sections[0].entries.push(entry('50.00', 'debit')); });
    expect(twice).not.toBe(hash());
  });

  it('names its cards with the account itself as an empty one', () => {
    expect(cardsOf(parseStatement(bill((s) => { delete s.sections[0].card_id; })))).toEqual(['', 'c-b']);
  });
});

describe('overlapping statements', () => {
  const cover = (more: Partial<Coverage> = {}): Coverage => ({
    account: 'a', cards: ['x'], statement_date: '2027-01-05', period_from: '2026-12-06', period_to: '2027-01-05', ...more,
  });
  const dated = { statement_date: '2027-02-05', period_from: '2027-01-05', period_to: '2027-02-05' };
  it.each<[string, Coverage, Coverage, boolean]>([
    ['a common card', cover(), cover(), true],
    ['other cards', cover(), cover({ cards: ['y'] }), false],
    ['an account section', cover({ cards: [''] }), cover({ cards: ['y'] }), true],
    ['another account', cover({ cards: [''] }), cover({ account: 'b', cards: [''] }), false],
    ['one common day', cover(), cover(dated), true],
    ['neighbouring periods', cover(), cover({ ...dated, period_from: '2027-01-06' }), false],
    ['one date without periods', cover({ period_from: null, period_to: null }), cover({ period_from: null, period_to: null }), true],
    ['two dates without periods', cover({ period_from: null, period_to: null }), cover({ statement_date: '2027-02-05', period_from: null, period_to: null }), false],
  ])('finds %s', (_name, a, b, expected) => {
    expect([overlaps(a, b), overlaps(b, a)]).toEqual([expected, expected]);
  });
});

describe('private texts', () => {
  it.each([
    'Payment 4111 1111 1111 1111', '%PDF-1.7', 'JVBERi0xLjQ', '-----BEGIN RSA PRIVATE KEY-----', 'Bearer abcdefghijklmnop1234',
    'password: hunter2', 'PIN: 1234', 'api key=abc', 'CVV=123',
    'api_key=abcd1234', 'apikey: abcd', 'api-key: x', 'access_token=abc', 'client_secret: abc',
  ])('refuses %s without repeating it', (text) => {
    const error = refusal(() => requirePrivateText(text, 'f'));
    expect([error.code, error.details?.field]).toEqual(['invalid_argument', 'f']);
    expect(error.message).not.toContain(text);
    expect(refusal(() => parseStatement(bill((s) => { first(s).description = text; }))).details?.field)
      .toBe('statement.sections[0].entries[0].description');
    expect(refusal(() => parseStatement(bill((s) => { s.bank_reference = text; }))).details?.field).toBe('statement.bank_reference');
  });

  it.each(['TOKEN COFFEE BANGKOK', 'PIN PIN SHOP', 'x1111', 'Secret Garden'])('accepts %s', (text) => {
    expect(() => requirePrivateText(text, 'f')).not.toThrow();
  });
});

describe('an amount too large to store', () => {
  it('says that it is too large', () => {
    const error = refusal(() => parseStatement(bill((s) => { first(s).billed_amount = '90071992547409.92'; })));
    expect(error.details?.field).toBe('statement.sections[0].entries[0].billed_amount');
    expect(error.message).toContain('not too large');
  });
});

describe('an informational entry', () => {
  const informational = (amount: string, more: Raw = {}): Raw => entry(amount, 'debit', { informational: true, ...more });
  const withLine = (line: Raw): Raw => bill((s) => { s.sections[0].entries.push(line); });

  it('is in no sum, and the bill has no problem', () => {
    const checked = checkStatement(parseStatement(withLine(informational('3485.00'))));
    expect(checked.problems).toEqual([]);
    expect(checked.checks).toEqual(check().checks);
  });

  it('needs no date and gets no posting warning', () => {
    const none = checkStatement(parseStatement(withLine(informational('1.00', { transaction_date: undefined, posting_date: undefined }))));
    expect(codes(none.problems)).toEqual([]);
    const outside = checkStatement(parseStatement(withLine(informational('1.00', { posting_date: '2025-01-01' }))));
    expect(outside.warnings).toEqual([]);
  });

  it('is taken only as a boolean, and false is left out', () => {
    expect(refusal(() => parseStatement(withLine(entry('1.00', 'debit', { informational: 'yes' })))).details?.field)
      .toBe('statement.sections[0].entries[3].informational');
    const [first] = parseStatement(bill((s) => { s.sections[0].entries[0].informational = false; })).sections[0].entries;
    expect(first).not.toHaveProperty('informational');
    expect(contentHash(parseStatement(bill((s) => { s.sections[0].entries[0].informational = false; }))))
      .toBe(contentHash(parseStatement(bill())));
    expect(contentHash(parseStatement(bill((s) => { s.sections[0].entries[0].informational = true; }))))
      .not.toBe(contentHash(parseStatement(bill())));
  });

  it('keeps the hash of a bill without the field', () => {
    const plain = {
      account_id: 'a-1', statement_date: '2027-01-05', currency: 'THB', page_count: 1, pages: [1], period_from: '2026-12-06',
      period_to: '2027-01-05', period_basis: 'statement', opening_balance: '0.00', closing_balance: '50.00',
      sections: [{ opening_balance: '0.00', closing_balance: '50.00', entries: [entry('50.00', 'debit')] }],
    };
    expect(contentHash(parseStatement(plain))).toBe('7747e5ee12c7af1c4ccb66f22bd56baa450cb2e44028fdeff4f3769b89157a55');
  });
});

describe('what a bill says', () => {
  const said = (change?: (statement: Raw) => void): string => saidBy(parseStatement(bill(change)));
  const base = said();

  const SAME: Array<[string, (s: Raw) => void]> = [
    ['another page count and pages', (s) => { s.page_count = 3; s.pages = [1, 2, 3]; }],
    ['another page of an entry', (s) => { first(s).page = 2; }],
    ['another basis of the period', (s) => { s.period_basis = 'owner'; }],
    ['entries in another order', (s) => { s.sections[0].entries.reverse(); }],
    ['sections in another order', (s) => { s.sections.reverse(); }],
    ['informational said as false', (s) => { first(s).informational = false; }],
  ];

  it.each(SAME)('is the same with %s', (_name, change) => {
    expect(said(change)).toBe(base);
  });

  const DIFFERENT: Array<[string, (s: Raw) => void]> = [
    ['the statement date', (s) => { s.statement_date = '2027-01-06'; }],
    ['the reference', (s) => { s.bank_reference = 'R-2'; }],
    ['the currency', (s) => { s.currency = 'USD'; }],
    ['the start of the period', (s) => { s.period_from = '2026-12-07'; }],
    ['the end of the period', (s) => { s.period_to = '2027-01-04'; }],
    ['the opening balance', (s) => { s.opening_balance = '501.00'; }],
    ['the closing balance', (s) => { s.closing_balance = '516.50'; }],
    ['a card of a section', (s) => { s.sections[0].card_id = 'c-z'; }],
    ['the opening of a section', (s) => { s.sections[0].opening_balance = '101.00'; }],
    ['the closing of a section', (s) => { s.sections[0].closing_balance = '136.50'; }],
    ['the day of an entry', (s) => { first(s).transaction_date = '2026-12-09'; }],
    ['the time of an entry', (s) => { first(s).transaction_time = '10:00'; }],
    ['the posting day', (s) => { first(s).posting_date = '2026-12-12'; }],
    ['the description', (s) => { first(s).description = 'Other'; }],
    ['the direction', (s) => { first(s).direction = 'credit'; }],
    ['the billed amount', (s) => { first(s).billed_amount = '51.00'; }],
    ['the original', (s) => { first(s).original_amount = '2.00'; first(s).original_currency = 'USD'; }],
    ['the informational kind', (s) => { first(s).informational = true; }],
    ['an entry less', (s) => { s.sections[0].entries.pop(); }],
  ];

  it.each(DIFFERENT)('differs with %s', (_name, change) => {
    expect(said(change)).not.toBe(base);
  });

  it('is the same for a statement that carries the columns of its row', () => {
    const statement = parseStatement(bill());
    const row = { ...statement, id: 'x', page: 9, sections: statement.sections.map((section) => ({ ...section, id: 3 })) };
    expect(saidBy(row)).toBe(saidBy(statement));
  });
});
