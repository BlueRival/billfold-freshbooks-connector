import {
  BillPaymentCreate,
  CreditNoteCreate,
  CreditNoteUpdate,
  PaymentCreate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { billPayments } from '../../src/2023-09-25/bill-payment';
import { creditNotes } from '../../src/2023-09-25/credit-note';
import { payments } from '../../src/2023-09-25/payment';
import {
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
  currency_code: 'USD',
  status: 2,
  vis_state: 0,
  amount: usd('10.00'),
  outstanding: usd('10.00'),
  discount_total: usd('0.00'),
  lines: [
    { lineid: 1, qty: '1', unit_cost: usd('10.00'), amount: usd('10.00') },
  ],
};
const BILL = {
  id: 105,
  vendor: { vendorid: 806 },
  issue_date: '2026-01-05',
  currency_code: 'USD',
  vis_state: 0,
  amount: usd('10.00'),
  tax_amount: usd('0.00'),
  total_amount: usd('10.00'),
  outstanding: usd('10.00'),
  lines: [
    {
      id: 1,
      quantity: '1',
      unit_cost: usd('10.00'),
      amount: usd('10.00'),
      total_amount: usd('10.00'),
    },
  ],
};
const CREDIT = {
  id: 71,
  clientid: 806,
  credit_type: 'goodwill',
  credit_number: 'C-71',
  create_date: '2026-01-05',
  amount: usd('10.00'),
  vis_state: 0,
  lines: [
    {
      taskno: 1,
      qty: '1',
      unit_cost: usd('10.00'),
      amount: usd('10.00'),
      taxName1: null,
      taxName2: null,
    },
  ],
};
const PREPAID = { ...CREDIT, credit_type: 'prepayment' };
const FAILED = [reply({}, 500)];
const MISSING = [reply({}, 404)];

type Books = Parameters<typeof mockBooks>[0];
type Sent = ReturnType<typeof mockBooks>['sent'];

const written = (sent: Sent) =>
  sent
    .filter(({ method }) => method !== 'GET')
    .map(({ body }) => (body?.kind === 'json' ? body.value : undefined));

const refused = (code: string, ...paths: readonly string[]) => ({
  ok: false,
  error: { code, issues: paths.map(path => ({ path })) },
});

/** The answers for a credit, as it is after a write. */
const creditBooks = (credit: object, changes: Books = {}): Books => ({
  'GET 71': [recordOf('credit_note', credit)],
  'PUT 71': [recordOf('credit_note', credit)],
  'POST credit_notes': [recordOf('credit_note', credit)],
  'GET credit_notes': [pageOf('credit_notes', [credit])],
  'GET payments': [pageOf('payments', [])],
  'GET taxes': [TAXES],
  ...changes,
});

const paid = (documentType: string, documentId: string) => ({
  date: '2026-01-20',
  currency: 'USD',
  amount: 1000,
  allocations: [{ documentType, documentId, amount: 1000 }],
});

describe('a payment of an invoice', () => {
  async function pay(changes: object, books: Books = {}) {
    const { http, sent } = mockBooks({
      'GET 31': [recordOf('invoice', INVOICE)],
      'POST payments': FAILED,
      ...books,
    });
    const input = PaymentCreate.parse({
      contactId: 'customer:806',
      ...paid('invoice', '31'),
      ...changes,
    });
    const made = await payments.create?.(callContext(http), input, {});
    return { made, sent: written(sent) };
  }

  it('sends the whole amount that is owed, and gives the error of the write', async () => {
    const { made, sent } = await pay({});
    expect(sent).toEqual([
      {
        payment: {
          invoiceid: '31',
          amount: usd('10.00'),
          date: '2026-01-20',
          type: 'Other',
        },
      },
    ]);
    expect(made).toMatchObject({ error: { code: 'unavailable' } });
  });

  it.each([
    [
      'an invoice of someone else in another currency',
      { contactId: 'customer:807', currency: 'EUR' },
      INVOICE,
      ['contactId', 'currency'],
    ],
    ['a draft', {}, { ...INVOICE, status: 1 }, ['allocations.0.documentId']],
    [
      'more than is owed',
      {},
      { ...INVOICE, outstanding: usd('9.99') },
      ['allocations.0.amount'],
    ],
  ])(
    'is refused for %s, and nothing is sent',
    async (_what, changes, now, paths) => {
      const books = { 'GET 31': [recordOf('invoice', now)] };
      expect(await pay(changes, books)).toMatchObject({
        made: refused('rejected', ...paths),
        sent: [],
      });
    },
  );

  it('is refused when the invoice is not there, and fails when it cannot be read', async () => {
    expect((await pay({}, { 'GET 31': MISSING })).made).toMatchObject(
      refused('rejected', 'allocations.0.documentId'),
    );
    expect((await pay({}, { 'GET 31': FAILED })).made).toMatchObject({
      error: { code: 'unavailable' },
    });
  });
});

describe('a payment for no invoice', () => {
  const input = PaymentCreate.parse({
    contactId: 'customer:806',
    ...paid('invoice', '31'),
    allocations: [],
  });

  it('is a prepayment', async () => {
    const { http } = mockBooks(creditBooks(PREPAID));
    expect(await payments.create?.(callContext(http), input, {})).toMatchObject(
      { value: { id: 'credit:71', unallocated: 1000 } },
    );
  });

  it('is refused for a vendor, and fails when the write does', async () => {
    const { http } = mockBooks(
      creditBooks(PREPAID, { 'POST credit_notes': FAILED }),
    );
    const ctx = callContext(http);
    expect(await payments.create?.(ctx, input, {})).toMatchObject({
      error: { code: 'unavailable' },
    });
    const wrong = PaymentCreate.parse({ ...input, contactId: 'vendor:806' });
    expect(await payments.create?.(ctx, wrong, {})).toMatchObject(
      refused('rejected', 'contactId'),
    );
  });
});

describe('the delete of a credit', () => {
  it.each([
    ['a payment', PREPAID, 'credit:71', true],
    ['no payment when it is a credit note', CREDIT, 'credit:71', false],
    ['a credit note', CREDIT, '71', true],
    ['no credit note when it is money', PREPAID, '71', false],
  ])('deletes %s', async (_what, credit, id, isDeleted) => {
    const { http, sent } = mockBooks(creditBooks(credit));
    const part = id.startsWith('credit:') ? payments : creditNotes;
    const found = await part.delete?.(
      callContext(http),
      RemoteId.parse(id),
      {},
    );
    expect(found?.ok).toBe(isDeleted);
    expect(written(sent)).toEqual(
      isDeleted ? [{ credit_note: { vis_state: 1 } }] : [],
    );
  });
});

it('gives the error of FreshBooks when a delete is refused', async () => {
  const { http } = mockBooks(creditBooks(CREDIT, { 'PUT 71': FAILED }));
  const found = await creditNotes.delete?.(
    callContext(http),
    RemoteId.parse('71'),
    {},
  );
  expect(found).toMatchObject({ error: { code: 'unavailable' } });
});

describe('a payment of a bill', () => {
  const BILL_PAYMENT = {
    id: 59,
    billid: 105,
    amount: usd('10.00'),
    paid_date: '2026-01-20',
    vis_state: 0,
  };

  async function pay(changes: object, books: Books = {}) {
    const { http, sent } = mockBooks({
      'GET 105': [recordOf('bill', BILL)],
      'GET chart_of_accounts': [CHART],
      'GET bills': [pageOf('bills', [BILL])],
      'POST bill_payments': [recordOf('bill_payment', BILL_PAYMENT)],
      ...books,
    });
    const input = BillPaymentCreate.parse({
      contactId: 'vendor:806',
      ...paid('bill', '105'),
      ...changes,
    });
    const made = await billPayments.create?.(callContext(http), input, {});
    return { made, sent: written(sent) };
  }

  it('gives the payment with its vendor', async () => {
    expect((await pay({})).made).toMatchObject({
      value: { id: '59', contactId: 'vendor:806' },
    });
  });

  it('needs a bill, and one that is owed', async () => {
    expect((await pay({ allocations: [] })).made).toMatchObject(
      refused('unsupported', 'allocations'),
    );
    expect(await pay({ contactId: 'vendor:807' })).toMatchObject({
      made: refused('rejected', 'contactId'),
      sent: [],
    });
  });

  it.each(['POST bill_payments', 'GET bills', 'GET chart_of_accounts'])(
    'fails when %s fails',
    async key => {
      expect((await pay({}, { [key]: FAILED })).made).toMatchObject({
        error: { code: 'unavailable' },
      });
    },
  );
});

async function changeNote(changes: object, credit: object, books: Books = {}) {
  const { http, sent } = mockBooks(creditBooks(credit, books));
  const made = await creditNotes.update?.(
    callContext(http),
    RemoteId.parse('71'),
    CreditNoteUpdate.parse(changes),
    {},
  );
  return { made, sent: written(sent) };
}

describe('a write of a credit note', () => {
  const INPUT = {
    contactId: 'customer:806',
    issueDate: '2026-01-05',
    currency: 'USD',
    taxMode: 'none',
    lines: [{ amount: 1000, tracking: [] }],
    post: true,
  };

  async function create(changes: object, books: Books = {}) {
    const { http, sent } = mockBooks(creditBooks(CREDIT, books));
    const input = CreditNoteCreate.parse({ ...INPUT, ...changes });
    const made = await creditNotes.create?.(callContext(http), input, {});
    return { made, sent: written(sent) };
  }

  it('is refused for a vendor, for a wrong amount, and when it fails', async () => {
    const wrong = [
      { amount: 1000, quantity: '2', unitPrice: '6', tracking: [] },
    ];
    expect((await create({ contactId: 'vendor:806' })).made).toMatchObject(
      refused('rejected', 'contactId'),
    );
    expect((await create({ lines: wrong })).made).toMatchObject(
      refused('unsupported', 'lines.0.amount'),
    );
    const failed = await create({}, { 'POST credit_notes': FAILED });
    expect(failed.made).toMatchObject({ error: { code: 'unavailable' } });
  });

  it('changes what it names and leaves the lines', async () => {
    const { made, sent } = await changeNote({ memo: 'Sorry' }, CREDIT);
    expect(made).toMatchObject({ value: { id: '71' } });
    expect(sent).toEqual([
      { credit_note: { currency_code: 'USD', notes: 'Sorry' } },
    ]);
  });

  it('changes no money, and no currency or tax mode without the lines', async () => {
    expect(await changeNote({ memo: 'x' }, PREPAID)).toMatchObject({
      made: { error: { code: 'not_found' } },
      sent: [],
    });
    expect((await changeNote({ currency: 'EUR' }, CREDIT)).made).toMatchObject(
      refused('unsupported', 'currency'),
    );
    const taxed = {
      ...CREDIT,
      lines: CREDIT.lines.map(line => ({ ...line, taxName1: 'GST' })),
    };
    expect((await changeNote({ taxMode: 'none' }, taxed)).made).toMatchObject(
      refused('unsupported', 'taxMode'),
    );
  });

  it('fails when the change does', async () => {
    const { made } = await changeNote({ memo: 'x' }, CREDIT, {
      'PUT 71': FAILED,
    });
    expect(made).toMatchObject({ error: { code: 'unavailable' } });
  });
});
