import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { invoices } from '../../src/2023-09-25/invoice';
import { invoiceFrom } from '../../src/2023-09-25/map/invoice';
import {
  TAXES,
  callContext,
  mockBooks,
  mockHttp,
  pageOf,
  reply,
} from '../mock';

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
  const { http } = mockBooks({
    'GET invoices': [pageOf('invoices', [{ ...INVOICE, ...changes }])],
    'GET taxes': [TAXES],
  });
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

  // Lines of 100.00, a surcharge of 3.00, and the taxes and totals of FreshBooks' own rules.
  it.each([
    ['no tax, in the total', {}, '103.00', 0, 300],
    ['no tax, not in the total', {}, '100.00', 0, undefined],
    [
      'two taxes, in the total',
      { taxName1: 'GST', taxAmount1: '5', taxName2: 'PST', taxAmount2: '7.25' },
      '115.25',
      1225,
      300,
    ],
    [
      'compounded taxes, not in the total',
      {
        taxName1: 'GST',
        taxAmount1: '5',
        taxName2: 'PST',
        taxAmount2: '7.25',
        compounded_tax: true,
      },
      '112.61',
      1261,
      undefined,
    ],
  ])(
    'with a surcharge and %s',
    async (_what, tax, amount, taxTotal, surcharge) => {
      const found = await read({
        surcharge_total: { amount: '3.00' },
        amount: { amount },
        lines: [{ ...LINE, ...tax }],
      });
      // The list of lines must have the same length, so this also finds a line too many.
      const extra = surcharge === undefined ? [] : [{ amount: surcharge }];
      expect(found).toMatchObject({
        taxTotal,
        lines: [{ id: '1' }, ...extra],
      });
    },
  );

  it('with a discount is taxed on what is left', async () => {
    const found = await read({
      discount_total: { amount: '-15.00' },
      amount: { amount: '139.50' },
      surcharge_total: { amount: '3.00' },
      lines: [
        { ...LINE, taxName1: 'GST', taxAmount1: '5' },
        { ...LINE, lineid: 2, amount: { amount: '50.00' } },
      ],
    });
    expect(found).toMatchObject({ subtotal: 13_500, taxTotal: 450 });
  });

  it('without a line that costs something has no tax', async () => {
    const free = { amount: '0.00' };
    expect(
      await read({ amount: free, lines: [{ ...LINE, amount: free }] }),
    ).toMatchObject({ total: 0, taxTotal: 0 });
  });

  it('that is deleted is left out', async () => {
    expect(await read({ vis_state: 1 })).toBeUndefined();
  });

  it.each([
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
