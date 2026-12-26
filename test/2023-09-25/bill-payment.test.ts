import { RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { billPayments } from '../../src/2023-09-25/bill-payment';
import { callContext, mockHttp, reply } from '../mock';

const PAYMENT = {
  id: 59,
  billid: 105,
  amount: { amount: '40.00', code: 'USD' },
  paid_date: '2026-01-20',
  note: 'Check 7',
  vis_state: 0,
};
const UNIFIED = {
  id: '59',
  status: 'posted',
  contactId: 'vendor:806',
  date: '2026-01-20',
  currency: 'USD',
  amount: 4000,
  memo: 'Check 7',
  allocations: [{ documentType: 'bill', documentId: '105', amount: 4000 }],
  unallocated: 0,
};

const answer = (result: JsonValue) =>
  reply(JSON.stringify({ response: { result } }));
const page = (...payments: readonly JsonValue[]) =>
  answer({ bill_payments: payments, page: 1, pages: 2 });
const billsOf = (...ids: readonly number[]) =>
  answer({ bills: ids.map(id => ({ id, vendor: { vendorid: 806 } })) });

async function read(...replies: Parameters<typeof mockHttp>[0]) {
  const { http, sent } = mockHttp(replies);
  const found = await billPayments.get?.(
    callContext(http),
    RemoteId.parse('59'),
  );
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}
async function list(...replies: Parameters<typeof mockHttp>[0]) {
  const { http, sent } = mockHttp(replies);
  return { sent, found: await billPayments.list?.(callContext(http), {}) };
}

describe('a payment of a bill', () => {
  it('is used in full for its bill, and has the vendor of it', async () => {
    const { value } = await read(
      answer({ bill_payment: PAYMENT }),
      billsOf(105),
    );
    expect(value).toEqual(UNIFIED);
  });

  it.each([
    ['a deleted payment', { vis_state: 1 }, 'not_found'],
    ['a payment of another bill', { billid: 9 }, 'not_found'],
    ['a date that is none', { paid_date: '' }, 'response_invalid'],
  ])('fails for %s', async (_what, changes, code) => {
    const { value } = await read(
      answer({ bill_payment: { ...PAYMENT, ...changes } }),
      billsOf(105),
    );
    expect(value).toBe(code);
  });
});

describe('the list of payments of bills', () => {
  it('asks for the vendors of a page in one call, each bill once', async () => {
    const { found, sent } = await list(
      page(PAYMENT, { ...PAYMENT, id: 60 }, { ...PAYMENT, id: 61, billid: 7 }),
      billsOf(105, 7),
    );
    expect(found?.ok === true && found.value.items).toMatchObject([
      { id: '59' },
      { id: '60' },
      { id: '61' },
    ]);
    expect(found?.ok === true && found.value.nextCursor).toBeDefined();
    expect(sent).toHaveLength(2);
    expect(
      new URL(sent[1]?.url ?? '').searchParams.getAll('search[ids][]'),
    ).toEqual(['105', '7']);
  });

  it('asks for no vendor when the page has no payment', async () => {
    const { found, sent } = await list(page());
    expect(found).toMatchObject({ ok: true, value: { items: [] } });
    expect(sent).toHaveLength(1);
  });

  it('fails when either call fails', async () => {
    expect((await list(reply({}, 500))).found?.ok).toBe(false);
    expect((await list(page(PAYMENT), reply({}, 500))).found?.ok).toBe(false);
  });
});
