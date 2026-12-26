import {
  BillCreate,
  BillUpdate,
  InvoiceCreate,
  InvoiceUpdate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { bills } from '../../src/2023-09-25/bill';
import { invoices } from '../../src/2023-09-25/invoice';
import {
  CATEGORIES,
  CHART,
  TAXES,
  callContext,
  mockBooks,
  pageOf,
  recordOf,
  reply,
} from '../mock';

const usd = (amount: string) => ({ amount, code: 'USD' });
const INVOICE = {
  id: 31,
  customerid: 806,
  create_date: '2026-01-05',
  due_date: '2026-02-04',
  currency_code: 'USD',
  status: 2,
  vis_state: 0,
  amount: usd('10.00'),
  outstanding: usd('10.00'),
  discount_total: usd('0.00'),
  lines: [
    {
      lineid: 1,
      name: '',
      description: 'Paper',
      qty: '1',
      unit_cost: usd('10.00'),
      amount: usd('10.00'),
    },
  ],
};
const BILL = {
  id: 105,
  vendor: { vendorid: 806 },
  bill_number: 'B-1',
  issue_date: '2026-01-05',
  due_date: '2026-02-04',
  currency_code: 'USD',
  vis_state: 0,
  amount: usd('10.00'),
  tax_amount: usd('0.50'),
  total_amount: usd('10.50'),
  outstanding: usd('10.50'),
  lines: [
    {
      id: 1,
      description: 'Paper',
      quantity: '1',
      unit_cost: usd('10.00'),
      amount: usd('10.00'),
      total_amount: usd('10.50'),
      category: { id: 12, category: 'Office Supplies' },
      tax_name1: 'GST',
      tax_percent1: '5',
    },
  ],
};
const LINE = { amount: 1000, tracking: [] };
const HEAD = { issueDate: '2026-01-05', currency: 'USD', post: true };
const SALE = {
  ...HEAD,
  contactId: 'customer:806',
  taxMode: 'none',
  lines: [LINE],
};
const PURCHASE = {
  ...HEAD,
  contactId: 'vendor:806',
  taxMode: 'none',
  lines: [{ ...LINE, accountId: 'a1' }],
};

type Books = Parameters<typeof mockBooks>[0];
type Sent = ReturnType<typeof mockBooks>['sent'];

const LISTS: Books = {
  'GET taxes': [TAXES],
  'GET chart_of_accounts': [CHART],
  'GET categories': [CATEGORIES],
};
const FAILED = [reply({}, 500)];

/** What the one write among the requests sent. */
const written = (sent: Sent) =>
  sent
    .filter(({ method }) => method !== 'GET')
    .map(({ body }) => (body?.kind === 'json' ? body.value : undefined));

async function invoice(changes: object, books: Books = {}) {
  const answer = [recordOf('invoice', INVOICE)];
  const { http, sent } = mockBooks({
    ...LISTS,
    'POST invoices': answer,
    ...books,
  });
  const input = InvoiceCreate.parse({ ...SALE, ...changes });
  const made = await invoices.create?.(callContext(http), input, {});
  return { made, sent: written(sent) };
}

async function changeInvoice(changes: object, now: object = {}) {
  const { http, sent } = mockBooks({
    ...LISTS,
    'GET 31': [recordOf('invoice', { ...INVOICE, ...now })],
    'PUT 31': [recordOf('invoice', INVOICE)],
  });
  const made = await invoices.update?.(
    callContext(http),
    RemoteId.parse('31'),
    InvoiceUpdate.parse(changes),
    {},
  );
  return { made, sent: written(sent) };
}

async function bill(changes: object, books: Books = {}) {
  const answer = [recordOf('bill', BILL)];
  const { http, sent } = mockBooks({
    ...LISTS,
    'POST bills': answer,
    ...books,
  });
  const input = BillCreate.parse({ ...PURCHASE, ...changes });
  const made = await bills.create?.(callContext(http), input, {});
  return { made, sent: written(sent) };
}

async function changeBill(changes: object, books: Books = {}) {
  const { http, sent } = mockBooks({
    ...LISTS,
    'GET 105': [recordOf('bill', BILL)],
    'PUT 105': [recordOf('bill', BILL)],
    ...books,
  });
  const made = await bills.update?.(
    callContext(http),
    RemoteId.parse('105'),
    BillUpdate.parse(changes),
    {},
  );
  return { made, sent: written(sent) };
}

const refused = (code: string, ...paths: readonly string[]) => ({
  ok: false,
  error: { code, issues: paths.map(path => ({ path })) },
});

describe('a new invoice', () => {
  it('without a price is one of its amount, and stays a draft when it is one', async () => {
    const { sent } = await invoice({ post: false });
    expect(sent).toEqual([
      {
        invoice: {
          customerid: '806',
          create_date: '2026-01-05',
          currency_code: 'USD',
          status: 1,
          lines: [
            {
              type: 0,
              name: '',
              description: '',
              qty: '1',
              unit_cost: usd('10.00'),
              taxName1: null,
              taxAmount1: null,
            },
          ],
          discount_value: 0,
        },
      },
    ]);
  });

  // FreshBooks rounds half away from zero.
  it.each([
    ['1', '1.005', 101],
    ['1', '-1.005', -101],
    ['3', '33.333', 10_000],
    ['0.5', '0.01', 1],
  ])(
    'has the amount of %s times %s: %i',
    async (quantity, unitPrice, amount) => {
      const lines = [{ ...LINE, quantity, unitPrice, amount }];
      expect((await invoice({ lines })).sent).toHaveLength(1);
      const wrong = [{ ...LINE, quantity, unitPrice, amount: amount + 1 }];
      expect(await invoice({ lines: wrong })).toMatchObject({
        made: refused('unsupported', 'lines.0.amount'),
        sent: [],
      });
    },
  );

  it.each([
    ['a vendor', { contactId: 'vendor:806' }, 'rejected', 'contactId'],
    ['no contact', { contactId: 'customer:x' }, 'rejected', 'contactId'],
    [
      'a due day before its own',
      { dueDate: '2026-01-04' },
      'unsupported',
      'dueDate',
    ],
    [
      'a tax that is not there',
      { taxMode: 'exclusive', lines: [{ ...LINE, taxRateId: '99' }] },
      'rejected',
      'lines.0.taxRateId',
    ],
    [
      'a tax on an untaxed invoice',
      { lines: [{ ...LINE, taxRateId: '21' }] },
      'unsupported',
      'lines.0.taxRateId',
    ],
  ])(
    'is refused with %s, and nothing is sent',
    async (_what, changes, code, path) => {
      expect(await invoice(changes)).toMatchObject({
        made: refused(code, path),
        sent: [],
      });
    },
  );

  it('fails when the taxes or the write fail', async () => {
    const lines = [{ ...LINE, taxRateId: '21' }];
    const taxed = { taxMode: 'exclusive', lines };
    for (const { made } of [
      await invoice(taxed, { 'GET taxes': FAILED }),
      await invoice({}, { 'POST invoices': FAILED }),
    ]) {
      expect(made).toMatchObject({ error: { code: 'unavailable' } });
    }
  });
});

// A change names the currency, which its lines need.
const USD = { currency_code: 'USD' };

describe('a change of an invoice', () => {
  it('sends what it names and leaves the lines', async () => {
    expect((await changeInvoice({ memo: '' })).sent).toEqual([
      { invoice: { ...USD, notes: null } },
    ]);
  });

  it('keeps the due day when only its own day changes, and the other way round', async () => {
    const moved = await changeInvoice({ issueDate: '2026-01-10' });
    expect(moved.sent).toEqual([
      {
        invoice: {
          ...USD,
          create_date: '2026-01-10',
          due_offset_days: 25,
        },
      },
    ]);
    const due = await changeInvoice({ dueDate: '2026-01-08' });
    expect(due.sent).toEqual([{ invoice: { ...USD, due_offset_days: 3 } }]);
    const open = await changeInvoice(
      { issueDate: '2026-01-10' },
      { due_date: null },
    );
    expect(open.sent).toEqual([
      { invoice: { ...USD, create_date: '2026-01-10' } },
    ]);
  });

  it('puts a draft in the books, and takes none out of them', async () => {
    const draft = await changeInvoice({ post: true }, { status: 1 });
    expect(draft.sent).toEqual([{ invoice: { ...USD, status: 2 } }]);
    expect((await changeInvoice({ post: true })).sent).toEqual([
      { invoice: USD },
    ]);
    expect(await changeInvoice({ post: false })).toMatchObject({
      made: refused('unsupported', 'post'),
      sent: [],
    });
    const same = await changeInvoice({ post: false }, { status: 1 });
    expect(same.sent).toEqual([{ invoice: USD }]);
  });

  it('needs the lines for another currency or tax mode, and not for the same', async () => {
    const other = { currency: 'EUR', taxMode: 'exclusive' };
    expect(await changeInvoice(other)).toMatchObject({
      made: refused('unsupported', 'currency', 'taxMode'),
      sent: [],
    });
    const same = await changeInvoice({ currency: 'USD', taxMode: 'none' });
    expect(same.sent).toHaveLength(1);
  });

  it('is not found for an invoice that is deleted', async () => {
    const gone = await changeInvoice({ memo: 'x' }, { vis_state: 1 });
    expect(gone).toMatchObject({
      made: { error: { code: 'not_found' } },
      sent: [],
    });
  });
});

describe('a new bill', () => {
  it('is due on its own day when no other is given', async () => {
    const { sent } = await bill({});
    expect(sent).toMatchObject([
      { bill: { language: 'en', due_offset_days: 0, vendorid: '806' } },
    ]);
  });

  it.each([
    ['a customer', { contactId: 'customer:806' }, 'contactId'],
    [
      'an account without a category',
      { lines: [{ ...LINE, accountId: 'a4' }] },
      'lines.0.accountId',
    ],
    [
      'an account whose name another has too',
      { lines: [{ ...LINE, accountId: 'a2' }] },
      'lines.0.accountId',
    ],
    ['no account', { lines: [LINE] }, 'lines.0.accountId'],
  ])(
    'is refused with %s, and nothing is sent',
    async (_what, changes, path) => {
      expect(await bill(changes)).toMatchObject({
        made: refused('rejected', path),
        sent: [],
      });
    },
  );

  it('is refused with a due day before its own', async () => {
    expect((await bill({ dueDate: '2026-01-04' })).made).toMatchObject(
      refused('unsupported', 'dueDate'),
    );
  });

  it.each(['GET chart_of_accounts', 'GET categories', 'POST bills'])(
    'fails when %s fails',
    async key => {
      const { made } = await bill({}, { [key]: FAILED });
      expect(made).toMatchObject({ error: { code: 'unavailable' } });
    },
  );
});

describe('a change of a bill', () => {
  it('sends the lines that are there again, which FreshBooks needs', async () => {
    expect((await changeBill({ number: 'B-2' })).sent).toEqual([
      {
        bill: {
          bill_number: 'B-2',
          currency_code: 'USD',
          lines: [
            {
              description: 'Paper',
              quantity: '1',
              unit_cost: usd('10.00'),
              categoryid: 12,
              tax_name1: 'GST',
              tax_percent1: '5',
              tax_name2: null,
              tax_percent2: null,
            },
          ],
        },
      },
    ]);
  });

  it('needs the lines to tax a bill that has no tax', async () => {
    const lines = BILL.lines.map(line => ({ ...line, tax_name1: null }));
    const untaxed = { 'GET 105': [recordOf('bill', { ...BILL, lines })] };
    const { made } = await changeBill({ taxMode: 'exclusive' }, untaxed);
    expect(made).toMatchObject(refused('unsupported', 'taxMode'));
  });

  it('fails when the bill or what its lines name cannot be read', async () => {
    const number = { number: 'B-2' };
    for (const key of [
      'GET 105',
      'PUT 105',
      'GET chart_of_accounts',
      'GET taxes',
    ]) {
      const { made } = await changeBill(number, { [key]: FAILED });
      expect(made).toMatchObject({ error: { code: 'unavailable' } });
    }
  });
});

describe('the list of documents', () => {
  it.each([
    ['invoices', invoices, INVOICE],
    ['bills', bills, BILL],
  ] as const)(
    'of %s fails when the taxes cannot be read',
    async (name, part, one) => {
      const lines = one.lines.map(line => ({ ...line, taxName1: 'GST' }));
      const { http } = mockBooks({
        ...LISTS,
        [`GET ${name}`]: [pageOf(name, [{ ...one, lines }])],
        'GET taxes': FAILED,
      });
      expect(await part.list?.(callContext(http), {})).toMatchObject({
        error: { code: 'unavailable' },
      });
    },
  );

  it('of bills reads no accounts when there is none', async () => {
    const { http, sent } = mockBooks({ 'GET bills': [pageOf('bills', [])] });
    expect(await bills.list?.(callContext(http), {})).toEqual({
      ok: true,
      value: { items: [] },
    });
    expect(sent).toHaveLength(1);
  });
});
