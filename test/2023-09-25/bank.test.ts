import { BankTransactionCreate, RemoteId } from '@billfold/server';
import type { BankTransactionUpdate } from '@billfold/server';
import type { HttpRequest, HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { bankTransactions } from '../../src/2023-09-25/bank';
import {
  CATEGORIES,
  TAXES,
  callContext,
  mockBooks,
  pageOf,
  recordOf,
  reply,
} from '../mock';

const usd = (amount: string) => ({ amount, code: 'USD' });
const EXPENSE = {
  expenseid: 7,
  amount: usd('10.50'),
  categoryid: 12,
  date: '2026-01-10',
  vendor: null,
  notes: '',
  updated: '2026-01-10 09:30:00',
  vis_state: 0,
};
const TAXED = {
  ...EXPENSE,
  taxName1: 'GST',
  taxPercent1: '5',
  taxAmount1: usd('0.50'),
};
const INCOME = {
  incomeid: 8,
  amount: usd('21.00'),
  category_name: 'rentals',
  date: '2026-01-11',
  note: '',
  payment_type: 'Cash',
  source: '',
  taxes: [{ name: 'GST', amount: '1.00' }],
  created_at: '2026-01-11 09:30:00',
  updated_at: '2026-01-11 09:45:00',
  vis_state: 0,
};

const account = (id: string, name: string, type: string) => ({
  account_uuid: id,
  account_name: name,
  account_number: id,
  account_type: type,
  account_sub_type: type === 'asset' ? 'Cash & Bank' : 'Income',
  system_account_name: name,
  state: 'active',
  sub_accounts: [],
});
const CHART = reply(
  JSON.stringify({
    response: {
      result: {
        journal_entry_accounts: [
          account('cash', 'Petty Cash', 'asset'),
          account('sales', 'Sales', 'income'),
          account('a1', 'Office Supplies', 'expense'),
        ],
      },
    },
  }),
);

const posting = (id: string, type: string, entry: object) => ({
  sub_accounts: [
    {
      sub_accountid: id,
      account_type: type,
      transactions: [{ expenseid: null, incomeid: null, ...entry }],
    },
  ],
});
const SPENT = { entity_type: 'expense', expenseid: 7 };
const RECEIVED = { entity_type: 'other_income', incomeid: 8 };
const LEDGER = reply(
  JSON.stringify({
    response: {
      result: {
        general_ledger: {
          data: [
            posting('bank-1', 'asset', SPENT),
            posting('a1', 'expense', SPENT),
            posting('tax-paid', 'expense', SPENT),
            posting('bank-2', 'asset', RECEIVED),
            posting('sales', 'income', RECEIVED),
            posting('tax-due', 'liability', RECEIVED),
            posting('other', 'asset', { entity_type: 'invoice' }),
          ],
        },
      },
    },
  }),
);
const ME = reply(
  JSON.stringify({
    response: {
      roles: [
        { accountid: 'OTHER', userid: 3 },
        { accountid: 'ACCT1', userid: 4 },
      ],
    },
  }),
);

/** The mock of the company, with an expense 7 and an income 8 in it. */
const books = (changes: Readonly<Record<string, readonly HttpResponse[]>>) =>
  mockBooks({
    'GET 7': [recordOf('expense', EXPENSE)],
    'GET 8': [recordOf('other_income', INCOME)],
    'GET general_ledger': [LEDGER],
    'GET chart_of_accounts': [CHART],
    'GET categories': [CATEGORIES],
    'GET taxes': [TAXES],
    'GET bill_vendors': [
      pageOf('bill_vendors', [
        { vendorid: 806, vendor_name: 'Paper Mill', vis_state: 0 },
      ]),
    ],
    'GET 806': [
      recordOf('bill_vendor', {
        vendorid: 806,
        vendor_name: 'Paper Mill',
        vis_state: 0,
      }),
    ],
    'GET me': [ME],
    'POST expenses': [recordOf('expense', EXPENSE)],
    'POST other_incomes': [recordOf('other_income', INCOME)],
    'PUT 7': [recordOf('expense', EXPENSE)],
    'PUT 8': [recordOf('other_income', INCOME)],
    ...changes,
  });

const expenseIs = (changes: object) => ({
  'GET 7': [recordOf('expense', { ...EXPENSE, ...changes })],
});

async function read(
  id: string,
  changes: Readonly<Record<string, readonly HttpResponse[]>> = {},
) {
  const { http, sent } = books(changes);
  const found = await bankTransactions.get?.(
    callContext(http),
    RemoteId.parse(id),
  );
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

const dated = (date: string, code: string) => ({
  ...EXPENSE,
  date,
  amount: { amount: '1.00', code },
});

describe('reading a bank transaction', () => {
  it('gives an expense with the accounts of the ledger and its category', async () => {
    const { value, sent } = await read('expense:7', expenseIs(TAXED));
    expect(value).toEqual({
      id: 'expense:7',
      direction: 'spent',
      status: 'posted',
      accountId: 'bank-1',
      date: '2026-01-10',
      currency: 'USD',
      taxMode: 'inclusive',
      lines: [
        {
          accountId: 'a1',
          amount: 1050,
          taxAmount: 50,
          taxRateId: '21',
          tracking: [],
        },
      ],
      subtotal: 1000,
      taxTotal: 50,
      total: 1050,
      updatedAt: '2026-01-10T14:30:00.000Z',
    });
    expect(sent[1]?.query).toEqual({
      locale: 'en',
      start_date: '2026-01-10',
      end_date: '2026-01-10',
      currency_code: 'USD',
    });
  });

  it('gives an other income with both accounts of the ledger', async () => {
    const { value } = await read('income:8');
    expect(value).toMatchObject({
      id: 'income:8',
      direction: 'received',
      accountId: 'bank-2',
      taxMode: 'inclusive',
      lines: [
        { accountId: 'sales', amount: 2100, taxAmount: 100, taxRateId: '21' },
      ],
      subtotal: 2000,
      createdAt: '2026-01-11T14:30:00.000Z',
      updatedAt: '2026-01-11T14:45:00.000Z',
    });
  });

  it.each([
    [
      'money that is given back',
      { amount: usd('-10.50') },
      { direction: 'received', taxMode: 'none', total: 1050 },
    ],
    [
      'an amount with too many digits',
      { amount: usd('1.005') },
      { total: 101 },
    ],
    [
      'the vendor of that name',
      { vendor: 'Paper Mill' },
      { contactId: 'vendor:806' },
    ],
    [
      'the text of no vendor',
      { vendor: 'Corner shop' },
      { reference: 'Corner shop' },
    ],
    [
      'the sum of two taxes and neither rate',
      { ...TAXED, taxName2: 'PST', taxPercent2: '7', taxAmount2: usd('0.70') },
      {
        taxTotal: 120,
        lines: [
          { accountId: 'a1', amount: 1050, taxAmount: 120, tracking: [] },
        ],
      },
    ],
    [
      'no tax for a rate without an amount',
      { taxName1: 'GST', taxPercent1: '5' },
      { taxMode: 'none', taxTotal: 0 },
    ],
  ])('gives an expense with %s', async (_what, changes, wanted) => {
    const { value } = await read('expense:7', expenseIs(changes));
    expect(value).toMatchObject(wanted);
  });

  it.each([
    ['an id of no kind', '7', {}, 'not_found'],
    ['a deleted one', 'expense:7', expenseIs({ vis_state: 1 }), 'not_found'],
    [
      'one that the ledger does not have',
      'expense:7',
      expenseIs({ expenseid: 9 }),
      'response_invalid',
    ],
    [
      'a ledger that cannot be read',
      'income:8',
      { 'GET general_ledger': [reply({}, 503)] },
      'unavailable',
    ],
  ])('fails for %s', async (_what, id, changes, code) => {
    expect((await read(id, changes)).value).toBe(code);
  });

  it('asks the ledger once for each currency and decade of a page', async () => {
    const { http, sent } = books({
      'GET expenses': [
        pageOf('expenses', [
          dated('2026-03-01', 'USD'),
          dated('2021-05-01', 'USD'),
          dated('2024-01-01', 'USD'),
          dated('2019-12-31', 'USD'),
          dated('2026-01-01', 'EUR'),
        ]),
      ],
    });
    const listed = await bankTransactions.list?.(callContext(http), {
      pageSize: 100,
    });
    expect(listed?.ok).toBe(true);
    const spans = sent
      .filter(({ url }) => url.endsWith('general_ledger'))
      .map(({ query }) => [
        query?.['currency_code'],
        query?.['start_date'],
        query?.['end_date'],
      ]);
    expect(spans).toEqual([
      ['USD', '2021-05-01', '2026-03-01'],
      ['USD', '2019-12-31', '2019-12-31'],
      ['EUR', '2026-01-01', '2026-01-01'],
    ]);
  });
});

const LINE = { accountId: 'a1', amount: 1050, tracking: [] };
const NEW = {
  direction: 'spent',
  accountId: 'cash',
  date: '2026-01-10',
  currency: 'USD',
  taxMode: 'inclusive',
  lines: [LINE],
};

/** The body of the write among the requests. */
function written(sent: readonly HttpRequest[], method: string) {
  const write = sent.find(request => request.method === method);
  return write?.body?.kind === 'json' ? write.body.value : undefined;
}

/** Makes a transaction, and gives the body that was sent for it, or the paths and the reason of the refusal. */
async function make(
  changes: object,
  answers: Readonly<Record<string, readonly HttpResponse[]>> = {},
) {
  const { http, sent } = books(answers);
  const made = await bankTransactions.create?.(
    callContext(http),
    BankTransactionCreate.parse({ ...NEW, ...changes }),
  );
  if (made?.ok !== true) {
    const { code, reason, issues = [] } = made?.error ?? {};
    return { code, reason, paths: issues.map(({ path }) => path) };
  }
  return written(sent, 'POST');
}

describe('making a bank transaction', () => {
  it('sends an expense with the staff member, the category and the tax in the amount', async () => {
    const lines = [{ ...LINE, amount: 1006, taxRateId: '21' }];
    const contactId = 'vendor:806';
    expect(await make({ lines, contactId })).toMatchObject({
      expense: {
        staffid: 4,
        categoryid: 12,
        vendor: 'Paper Mill',
        amount: usd('10.06'),
        taxName1: 'GST',
        taxPercent1: '5',
        taxAmount1: usd('0.48'),
      },
    });
  });

  it('sends an other income with an empty source when it has no reference', async () => {
    const lines = [{ ...LINE, accountId: 'sales' }];
    expect(await make({ direction: 'received', lines })).toEqual({
      other_income: {
        category_name: 'other',
        source: '',
        date: '2026-01-10',
        amount: usd('10.50'),
        taxes: [],
      },
    });
  });

  it.each([
    ['another account of the money', { accountId: 'a1' }, 'accountId'],
    [
      'an account with no category',
      { lines: [{ ...LINE, accountId: 'sales' }] },
      'lines.0.accountId',
    ],
    [
      'an income on another account than the sales',
      { direction: 'received' },
      'lines.0.accountId',
    ],
  ])('refuses %s', async (_what, changes, path) => {
    expect(await make(changes)).toEqual({
      code: 'rejected',
      reason: 'account_not_allowed',
      paths: [path],
    });
  });

  it.each([
    [
      'an amount below zero',
      { lines: [{ ...LINE, amount: -1 }] },
      'unsupported',
      ['lines.0.amount'],
    ],
    [
      'a tax rate without a tax mode',
      { taxMode: 'none', lines: [{ ...LINE, taxRateId: '21' }] },
      'unsupported',
      ['lines.0.taxRateId'],
    ],
    [
      'a tax rate that is not there',
      { lines: [{ ...LINE, taxRateId: '99' }] },
      'rejected',
      ['lines.0.taxRateId'],
    ],
  ])('refuses %s', async (_what, changes, code, paths) => {
    expect(await make(changes)).toMatchObject({ code, paths });
  });

  it('refuses a vendor that is not there', async () => {
    const answers = { 'GET 806': [reply({}, 404)] };
    expect(await make({ contactId: 'vendor:806' }, answers)).toMatchObject({
      code: 'rejected',
      paths: ['contactId'],
    });
  });

  it('fails for a user who is not one of the staff', async () => {
    const answers = {
      'GET me': [reply(JSON.stringify({ response: { roles: [] } }))],
    };
    expect(await make({}, answers)).toMatchObject({
      code: 'permission_denied',
    });
  });
});

async function change(
  id: string,
  changes: BankTransactionUpdate,
  answers: Readonly<Record<string, readonly HttpResponse[]>> = {},
) {
  const { http, sent } = books(answers);
  const made = await bankTransactions.update?.(
    callContext(http),
    RemoteId.parse(id),
    changes,
    {},
  );
  if (made?.ok !== true) {
    const { code, issues = [] } = made?.error ?? {};
    return { code, paths: issues.map(({ path }) => path) };
  }
  return written(sent, 'PUT');
}

const lineOf = (accountId: string, amount: number) => ({
  accountId: RemoteId.parse(accountId),
  amount,
  tracking: [],
});

describe('changing a bank transaction', () => {
  it('sends only what changes of an expense', async () => {
    expect(await change('expense:7', { memo: 'Paper' })).toEqual({
      expense: { notes: 'Paper' },
    });
  });

  it('keeps an expense that gives money back below zero', async () => {
    const answers = expenseIs({ amount: usd('-10.50') });
    const changes = { lines: [lineOf('a1', 2000)] };
    expect(await change('expense:7', changes, answers)).toMatchObject({
      expense: { amount: usd('-20.00'), taxAmount1: null },
    });
  });

  it('sends every field of an other income', async () => {
    expect(await change('income:8', { memo: 'Desk' })).toEqual({
      other_income: {
        amount: usd('21.00'),
        category_name: 'rentals',
        date: '2026-01-11',
        note: 'Desk',
        payment_type: 'Cash',
        source: '',
        taxes: [{ name: 'GST', amount: '1.00' }],
      },
    });
  });

  it.each([
    ['expense:7', { reference: 'R-1' }, 'unsupported', ['reference']],
    [
      'income:8',
      { contactId: RemoteId.parse('vendor:806'), memo: 'x'.repeat(256) },
      'unsupported',
      ['contactId', 'memo'],
    ],
    [
      'income:8',
      { lines: [lineOf('a1', 100)] },
      'rejected',
      ['lines.0.accountId'],
    ],
    [
      'expense:7',
      { lines: [lineOf('a1', -100)] },
      'unsupported',
      ['lines.0.amount'],
    ],
  ])('refuses for %s %j', async (id, changes, code, paths) => {
    expect(await change(id, changes)).toEqual({ code, paths });
  });
});
