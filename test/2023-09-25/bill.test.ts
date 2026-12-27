import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { bills } from '../../src/2023-09-25/bill';
import { CHART, TAXES, callContext, mockBooks, recordOf } from '../mock';

const usd = (amount: string) => ({ amount, code: 'USD' });
const LINE = {
  id: 1,
  description: 'Paper',
  quantity: '3',
  unit_cost: usd('33.33'),
  amount: usd('99.99'),
  total_amount: usd('111.99'),
  category: { id: 12, category: 'Office Supplies' },
  tax_name1: 'GST',
  tax_percent1: '5',
  tax_name2: 'PST',
  tax_percent2: '7',
};
const UNTAXED = {
  ...LINE,
  id: 2,
  total_amount: usd('99.99'),
  category: { id: 13, category: 'Travel' },
  tax_name1: null,
  tax_name2: null,
};
const BILL = {
  id: 105,
  vendor: { vendorid: 806 },
  bill_number: 'B-1',
  issue_date: '2026-01-10',
  due_date: '2026-02-09',
  currency_code: 'USD',
  vis_state: 0,
  amount: usd('199.98'),
  tax_amount: usd('12.00'),
  total_amount: usd('211.98'),
  outstanding: usd('171.98'),
  lines: [LINE, UNTAXED],
};

/** Reads a bill by its id, as FreshBooks gives it. */
async function read(changes: object) {
  const { http, sent } = mockBooks({
    'GET 105': [recordOf('bill', { ...BILL, ...changes })],
    'GET chart_of_accounts': [CHART],
    'GET taxes': [TAXES],
  });
  const found = await bills.get?.(callContext(http), RemoteId.parse('105'));
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

describe('a bill', () => {
  it('has its vendor, its lines and the tax of each', async () => {
    const { value, sent } = await read({});
    expect(value).toEqual({
      id: '105',
      number: 'B-1',
      contactId: 'vendor:806',
      status: 'open',
      issueDate: '2026-01-10',
      dueDate: '2026-02-09',
      currency: 'USD',
      taxMode: 'exclusive',
      lines: [
        {
          id: '1',
          description: 'Paper',
          quantity: '3',
          unitPrice: '33.33',
          amount: 9999,
          accountId: 'a1',
          taxAmount: 1200,
          tracking: [],
        },
        {
          id: '2',
          description: 'Paper',
          quantity: '3',
          unitPrice: '33.33',
          amount: 9999,
          tracking: [],
        },
      ],
      subtotal: 19_998,
      taxTotal: 1200,
      total: 21_198,
      balance: 17_198,
    });
    expect(sent[0]?.query).toEqual({ 'include[]': 'vendor' });
  });

  it('is closed when nothing is left to pay, and has no tax mode without tax', async () => {
    const { value } = await read({
      outstanding: usd('0.00'),
      lines: [UNTAXED],
    });
    expect(value).toMatchObject({ status: 'closed', taxMode: 'none' });
  });

  it.each([
    ['a deleted bill', { vis_state: 1 }, 'not_found'],
    ['a bill without its vendor', { vendor: null }, 'response_invalid'],
    [
      'a line amount with too many digits',
      { lines: [{ ...LINE, amount: usd('1.005') }] },
      'response_invalid',
    ],
    [
      'a line total with too many digits',
      { lines: [{ ...LINE, total_amount: usd('1.005') }] },
      'response_invalid',
    ],
  ])('fails for %s', async (_what, changes, code) => {
    expect((await read(changes)).value).toBe(code);
  });
});
