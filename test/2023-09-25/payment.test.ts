import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { payments } from '../../src/2023-09-25/payment';
import { callContext, mockHttp, reply } from '../mock';

const PAYMENT = {
  id: 41,
  invoiceid: 32,
  clientid: 806,
  date: '2026-01-20',
  amount: { amount: '60.00', code: 'USD' },
  from_credit: false,
  note: 'Check 1042',
  vis_state: 0,
};

/** Reads a payment by its id, as FreshBooks gives it. */
async function read(changes: object) {
  const { http, sent } = mockHttp([
    reply(
      JSON.stringify({
        response: { result: { payment: { ...PAYMENT, ...changes } } },
      }),
    ),
  ]);
  const found = await payments.get?.(callContext(http), RemoteId.parse('41'));
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

describe('a payment', () => {
  it('is used in full for its invoice', async () => {
    const { value, sent } = await read({});
    expect(value).toEqual({
      id: '41',
      status: 'posted',
      contactId: 'customer:806',
      date: '2026-01-20',
      currency: 'USD',
      amount: 6000,
      memo: 'Check 1042',
      allocations: [
        { documentType: 'invoice', documentId: '32', amount: 6000 },
      ],
      unallocated: 0,
    });
    expect(sent[0]?.query).toEqual({});
  });

  it('is in the currency of its amount', async () => {
    const { value } = await read({ amount: { amount: '6000', code: 'JPY' } });
    expect(value).toMatchObject({ currency: 'JPY', amount: 6000 });
  });

  it.each([
    ['a payment made from a credit', { from_credit: true }, 'not_found'],
    ['money that is on no invoice', { invoiceid: null }, 'not_found'],
    ['a deleted payment', { vis_state: 1 }, 'not_found'],
    [
      'an amount with too many digits',
      { amount: { amount: '6.005', code: 'USD' } },
      'response_invalid',
    ],
    ['a date that is none', { date: '' }, 'response_invalid'],
  ])('fails for %s', async (_what, changes, code) => {
    expect((await read(changes)).value).toBe(code);
  });

  it('is listed only when it is on an invoice', async () => {
    const { http, sent } = mockHttp([reply({}, 404)]);
    await payments.list?.(callContext(http), {});
    expect(sent[0]?.query).toMatchObject({
      'search[payment_or_credit]': 'invoice',
      page: '1',
    });
  });
});
