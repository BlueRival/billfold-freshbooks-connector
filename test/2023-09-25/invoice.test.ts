import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { invoiceFrom, invoices } from '../../src/2023-09-25/invoice';
import { callContext, mockHttp, reply } from '../mock';

type Source = Parameters<typeof invoiceFrom>[0];
type Line = Source['lines'][number];

const LINE: Line = {
  lineid: 1,
  name: 'Oak shelf',
  description: 'A shelf of solid oak.',
  qty: '2',
  unit_cost: { amount: '50.00' },
  amount: { amount: '100.00' },
  taxName1: '',
  taxName2: '',
};
const INVOICE = {
  id: 31,
  invoice_number: '00031',
  customerid: 806,
  create_date: '2026-01-05',
  due_date: '2026-02-04',
  currency_code: 'USD',
  status: 2,
  vis_state: 0,
  po_number: 'PO-7',
  notes: 'Thank you.',
  amount: { amount: '100.00' },
  outstanding: { amount: '100.00' },
  discount_total: { amount: '0.00' },
  discount_description: null,
  surcharge_total: { amount: '0.00' },
  lines: [LINE],
};

/** Reads an invoice through the handler, as FreshBooks gives it. */
async function read(changes: object) {
  const { http } = mockHttp([
    reply(
      JSON.stringify({
        response: {
          result: { invoices: [{ ...INVOICE, ...changes }], page: 1, pages: 1 },
        },
      }),
    ),
  ]);
  const found = await invoices.list?.(callContext(http), {});
  return found?.ok === true ? found.value.items[0] : found?.error.code;
}

describe('an invoice', () => {
  it('has the customer, the dates, the texts and the lines', async () => {
    expect(await read({})).toEqual({
      id: '31',
      number: '00031',
      contactId: 'customer:806',
      status: 'open',
      issueDate: '2026-01-05',
      dueDate: '2026-02-04',
      currency: 'USD',
      taxMode: 'none',
      reference: 'PO-7',
      memo: 'Thank you.',
      lines: [
        {
          id: '1',
          description: 'Oak shelf\nA shelf of solid oak.',
          quantity: '2',
          unitPrice: '50.00',
          amount: 10_000,
          tracking: [],
        },
      ],
      subtotal: 10_000,
      taxTotal: 0,
      total: 10_000,
      balance: 10_000,
    });
  });

  it('asks for the lines, in a list and by id', async () => {
    const { http, sent } = mockHttp([reply({}, 404), reply({}, 404)]);
    const ctx = callContext(http);
    await invoices.list?.(ctx, {});
    await invoices.get?.(ctx, RemoteId.parse('31'));
    expect(sent.map(({ query }) => query?.['include[]'])).toEqual([
      'lines',
      'lines',
    ]);
  });

  it.each([
    [0, '100.00', 'open'],
    [1, '100.00', 'draft'],
    [1, '0.00', 'draft'],
    [8, '40.00', 'open'],
    [4, '0.00', 'closed'],
    [2, '0.00', 'closed'],
  ])(
    'of status %i with %s outstanding is %s',
    async (status, amount, unified) => {
      expect(await read({ status, outstanding: { amount } })).toMatchObject({
        status: unified,
      });
    },
  );

  it('takes a discount off before tax, as a line of its own', async () => {
    const discounted = await read({
      amount: { amount: '104.50' },
      discount_total: { amount: '-5.00' },
      discount_description: 'Loyal customer',
      lines: [{ ...LINE, taxName1: 'State tax' }],
    });
    expect(discounted).toMatchObject({
      taxMode: 'exclusive',
      lines: [
        { amount: 10_000 },
        { description: 'Loyal customer', amount: -500 },
      ],
      subtotal: 9500,
      taxTotal: 950,
      total: 10_450,
    });
  });

  it('is taxed when a line has only its second tax', async () => {
    const taxed = await read({
      amount: { amount: '105.00' },
      lines: [{ ...LINE, taxName2: 'City tax' }],
    });
    expect(taxed).toMatchObject({ taxMode: 'exclusive', taxTotal: 500 });
  });

  it('reads one that says nothing about a discount or a surcharge', async () => {
    const plain = await read({ discount_total: null, surcharge_total: null });
    expect(plain).toMatchObject({ total: 10_000, lines: [{ id: '1' }] });
  });

  it('that is deleted is left out', async () => {
    expect(await read({ vis_state: 1 })).toBeUndefined();
  });

  it.each([
    ['a surcharge', { surcharge_total: { amount: '3.00' } }],
    [
      'a total that its untaxed lines do not add up to',
      { amount: { amount: '101.00' } },
    ],
    ['a total that is no amount', { amount: { amount: '' } }],
    ['an open amount that is none', { outstanding: { amount: 'x' } }],
    [
      'a line with too many digits',
      { lines: [{ ...LINE, amount: { amount: '1.005' } }] },
    ],
    ['a status that the page does not have', { status: 9 }],
  ])('with %s is refused', async (_what, changes) => {
    expect(await read(changes)).toBe('response_invalid');
  });
});
