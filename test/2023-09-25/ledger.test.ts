import { LedgerQuery } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { ledger } from '../../src/2023-09-25/ledger';
import { callContext, mockHttp, reply } from '../mock';

const usd = (amount: string) => ({ amount, code: 'USD' });
const POSTING = {
  entity_type: 'bill',
  reference: 'Bill',
  description: 'Paper',
  date: '2026-01-10',
  debit: usd('10.00'),
  credit: usd('0.00'),
  billid: 105,
};
const answer = (...transactions: readonly object[]) =>
  reply(
    JSON.stringify({
      response: {
        result: {
          general_ledger: {
            currency_code: 'USD',
            data: [{ sub_accounts: [{ sub_accountid: 'a1', transactions }] }],
          },
        },
      },
    }),
  );
const YEAR = { from: '2026-01-01', to: '2026-12-31' };

async function list(
  replies: Parameters<typeof mockHttp>[0],
  asked: object = YEAR,
) {
  const { http, sent } = mockHttp(replies);
  const found = await ledger.list(callContext(http), LedgerQuery.parse(asked));
  return { found, sent, value: found.ok ? found.value : found.error.code };
}

const linesOf = async (accountIds: readonly string[]) =>
  await list([answer(POSTING)], { ...YEAR, accountIds });

describe('a ledger line', () => {
  it('has its account, its record and its amount in the home currency', async () => {
    const { value } = await list([answer(POSTING)]);
    expect(value).toEqual({
      items: [
        {
          id: 'bill:105:a1:2026-01-10:10.00:0.00:1',
          sourceType: 'bill',
          sourceId: '105',
          date: '2026-01-10',
          accountId: 'a1',
          side: 'debit',
          amount: 1000,
          currency: 'USD',
          homeAmount: 1000,
          description: 'Paper',
          tracking: [],
        },
      ],
    });
  });

  it.each([
    [{ entity_type: 'invoice', invoiceid: 1 }, 'invoice', '1'],
    [{ entity_type: 'payment', invoiceid: 1, paymentid: 2 }, 'payment', '2'],
    [{ entity_type: 'bill_payment', bill_paymentid: 3 }, 'bill_payment', '3'],
    [{ entity_type: 'adjustment' }, 'journal_entry', undefined],
    [
      { entity_type: 'credit', creditid: 4, reference: 'Credit Note C-1' },
      'credit_note',
      '4',
    ],
    [
      {
        entity_type: 'credit',
        creditid: 4,
        reference: 'Prepayment Credit C-2',
      },
      'payment',
      'credit:4',
    ],
    [{ entity_type: 'credit' }, 'payment', undefined],
    [{ entity_type: 'other_income' }, 'other', undefined],
    [{ entity_type: 'expense', expenseid: 5 }, 'other', undefined],
    [{ entity_type: 'income', incomeid: 6 }, 'other', undefined],
  ])('names the record of %j', async (changes, sourceType, sourceId) => {
    const { value } = await list([
      answer({ ...POSTING, billid: null, ...changes }),
    ]);
    const [line] = typeof value === 'string' ? [] : value.items;
    expect(line?.sourceType).toBe(sourceType);
    expect(line?.sourceId).toBe(sourceId);
  });

  it('is a credit when that side has the amount, and is described by its reference', async () => {
    const { value } = await list([
      answer({
        ...POSTING,
        description: '',
        debit: usd('0.00'),
        credit: usd('7.50'),
      }),
    ]);
    expect(value).toMatchObject({
      items: [{ side: 'credit', amount: 750, description: 'Bill' }],
    });
  });

  it('keeps its id when FreshBooks changes the order of equal lines', async () => {
    const ink = { ...POSTING, description: 'Ink' };
    const bare = { ...POSTING, description: null, reference: null };
    const one = await list([answer(POSTING, ink, bare, ink)]);
    const other = await list([answer(ink, bare, ink, POSTING)]);
    expect(one.value).toEqual(other.value);
    const ids = one.found.ok ? one.found.value.items.map(({ id }) => id) : [];
    expect(new Set(ids).size).toBe(4);
  });

  it.each(['debit', 'credit'])(
    'fails for a %s with too many digits',
    async side => {
      const { value } = await list([
        answer({ ...POSTING, [side]: usd('1.005') }),
      ]);
      expect(value).toBe('response_invalid');
    },
  );
});

describe('the list of ledger lines', () => {
  it('asks for five years at a time, and for ten before 2000', async () => {
    const query = { from: '1995-03-01', to: '2006-02-10' };
    const first = await list([answer()], query);
    expect(first.sent[0]?.query).toEqual({
      locale: 'en',
      start_date: '1995-03-01',
      end_date: '2005-02-28',
    });
    const cursor = first.found.ok ? first.found.value.nextCursor : undefined;
    const last = await list([answer()], { ...query, cursor });
    expect(last.sent[0]?.query).toEqual({
      locale: 'en',
      start_date: '2005-03-01',
      end_date: '2006-02-10',
    });
    expect(last.value).toEqual({ items: [] });
    const recent = await list([answer()], {
      from: '2001-01-01',
      to: '2026-01-01',
    });
    expect(recent.sent[0]?.query).toMatchObject({ end_date: '2005-12-31' });
    for (const range of [
      { from: '2006-01-01', to: '2006-02-01' },
      { from: '2000-01-01', to: '2001-01-01' },
    ]) {
      expect((await list([], { ...range, cursor })).value).toBe(
        'cursor_expired',
      );
    }
  });

  it('gives the lines of the accounts that are asked for', async () => {
    expect((await linesOf(['a1'])).value).toMatchObject({
      items: [{ accountId: 'a1' }],
    });
    expect((await linesOf(['a2'])).value).toEqual({ items: [] });
  });

  it('fails for a cursor that is none, and when the call fails', async () => {
    expect((await list([], { ...YEAR, cursor: 'x' })).found.ok).toBe(false);
    expect((await list([reply({}, 500)])).value).toBe('unavailable');
  });
});
