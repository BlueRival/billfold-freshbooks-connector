import { RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { creditNotes } from '../../src/2023-09-25/credit-note';
import { payments } from '../../src/2023-09-25/payment';
import { TAXES, callContext, mockHttp, reply } from '../mock';

const money = (amount: string, code = 'USD') => ({ amount, code });
const LINE = {
  taskno: 1,
  name: 'Goodwill',
  description: '',
  qty: '1',
  unit_cost: money('20.00'),
  amount: money('20.00'),
  taxName1: 'GST',
  taxAmount1: '5',
  taxName2: null,
};
const CREDIT = {
  id: 1,
  clientid: 806,
  credit_type: 'goodwill',
  credit_number: 'C-1',
  create_date: '2026-01-12',
  notes: 'Thanks',
  amount: money('21.00'),
  vis_state: 0,
  lines: [LINE],
};
const USE = {
  id: 41,
  clientid: 806,
  invoiceid: 31,
  date: '2026-01-20',
  amount: money('5.00'),
};

const page = (name: string, records: readonly JsonValue[], pages = 1) =>
  reply(JSON.stringify({ response: { result: { [name]: records, pages } } }));
const credits = (...records: readonly JsonValue[]) =>
  page('credit_notes', records);
const uses = (...records: readonly JsonValue[]) => page('payments', records);
const single = (record: JsonValue) =>
  reply(JSON.stringify({ response: { result: { credit_note: record } } }));

// The credits are followed by what they were used for, the times and the taxes.
const REST = [
  page('payments', [{ creditid: 1, updated: '2026-01-12 09:30:00' }]),
  TAXES,
];

type Replies = Parameters<typeof mockHttp>[0];

async function notes(...replies: Replies) {
  const { http, sent } = mockHttp([...replies, ...REST]);
  const found = await creditNotes.list?.(callContext(http), {});
  return {
    sent,
    value: found?.ok === true ? found.value.items : found?.error.code,
  };
}

async function get(id: string, ...replies: Replies) {
  const { http, sent } = mockHttp([...replies, ...REST]);
  const ctx = callContext(http);
  const remote = RemoteId.parse(id);
  const found = await (id.startsWith('credit:')
    ? payments.get?.(ctx, remote)
    : creditNotes.get?.(ctx, remote));
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

describe('a credit note', () => {
  it('has its lines, what it was used for and what is left', async () => {
    const { value } = await notes(credits(CREDIT), uses(USE));
    expect(value).toEqual([
      {
        id: '1',
        number: 'C-1',
        contactId: 'customer:806',
        status: 'open',
        issueDate: '2026-01-12',
        currency: 'USD',
        taxMode: 'exclusive',
        memo: 'Thanks',
        lines: [
          {
            id: '1',
            description: 'Goodwill',
            quantity: '1',
            unitPrice: '20.00',
            amount: 2000,
            taxRateId: '21',
            tracking: [],
          },
        ],
        subtotal: 2000,
        taxTotal: 100,
        total: 2100,
        balance: 1600,
        updatedAt: '2026-01-12T14:30:00.000Z',
        allocations: [{ documentId: '31', amount: 500, date: '2026-01-20' }],
      },
    ]);
  });

  it('is used before a younger one, and a use can take from both', async () => {
    const { value } = await notes(
      credits(
        { ...CREDIT, id: 3, create_date: '2026-01-13' },
        { ...CREDIT, id: 2 },
        CREDIT,
      ),
      uses(
        { ...USE, id: 42, invoiceid: 32, amount: money('30.00') },
        { ...USE, amount: money('10.00') },
      ),
    );
    expect(value).toMatchObject([
      {
        id: '1',
        status: 'closed',
        balance: 0,
        allocations: [
          { documentId: '31', amount: 1000 },
          { documentId: '32', amount: 1100 },
        ],
      },
      { id: '2', balance: 200, allocations: [{ amount: 1900 }] },
      { id: '3', balance: 2100, allocations: [] },
    ]);
  });

  it('is not used for another client or in another currency', async () => {
    const { value } = await notes(
      credits(CREDIT),
      uses({ ...USE, clientid: 807 }, { ...USE, amount: money('5.00', 'EUR') }),
    );
    expect(value).toMatchObject([{ balance: 2100, allocations: [] }]);
  });

  it('is read from every page, and without a credit no use is asked for', async () => {
    const two = await notes(
      page('credit_notes', [CREDIT], 2),
      page('credit_notes', [{ ...CREDIT, id: 2 }], 2),
      uses(),
    );
    expect(two.value).toMatchObject([{ id: '1' }, { id: '2' }]);
    expect((await notes(credits())).sent).toHaveLength(1);
  });

  it('has no tax mode without a tax, and leaves out money and deleted credits', async () => {
    const { value } = await notes(
      credits(
        { ...CREDIT, lines: [{ ...LINE, taxName1: null }] },
        { ...CREDIT, id: 2, credit_type: 'prepayment' },
        { ...CREDIT, id: 3, vis_state: 1 },
      ),
      uses(),
    );
    expect(value).toMatchObject([{ id: '1', taxMode: 'none' }]);
  });

  it.each([
    ['the credits', [reply({}, 500)], 'unavailable'],
    ['the uses', [credits(CREDIT), reply({}, 500)], 'unavailable'],
    ['the times', [credits(CREDIT), uses(), reply({}, 500)], 'unavailable'],
    [
      'the taxes',
      [credits(CREDIT), uses(), page('payments', []), reply({}, 500)],
      'unavailable',
    ],
    [
      'the amount of a credit',
      [credits({ ...CREDIT, amount: money('1.005') })],
      'response_invalid',
    ],
    [
      'the amount of a use',
      [credits(CREDIT), uses({ ...USE, amount: money('1.005') })],
      'response_invalid',
    ],
  ])('fails when %s cannot be read', async (_what, replies, code) => {
    expect((await notes(...replies)).value).toBe(code);
  });
});

describe('one credit', () => {
  it('is read with the others of its client', async () => {
    const { value, sent } = await get(
      '1',
      single(CREDIT),
      credits(CREDIT, { ...CREDIT, id: 2 }),
      uses(USE),
    );
    expect(value).toMatchObject({ id: '1', balance: 1600 });
    expect(sent.slice(1).map(({ query }) => query)).toMatchObject([
      { 'search[clientid]': '806' },
      { 'search[clientid]': '806', 'search[from_credit]': 'true' },
      { 'search[clientid]': '806', 'search[payment_or_credit]': 'credit' },
      {},
    ]);
  });

  it('that is money is a payment and no credit note', async () => {
    const paid = { ...CREDIT, credit_type: 'overpayment' };
    const replies = [single(paid), credits(paid), uses(USE)];
    expect((await get('1', ...replies)).value).toBe('not_found');
    expect((await get('credit:1', ...replies)).value).toEqual({
      id: 'credit:1',
      status: 'posted',
      contactId: 'customer:806',
      date: '2026-01-12',
      currency: 'USD',
      amount: 2100,
      reference: 'C-1',
      memo: 'Thanks',
      allocations: [
        {
          documentType: 'invoice',
          documentId: '31',
          amount: 500,
          date: '2026-01-20',
        },
      ],
      unallocated: 1600,
      updatedAt: '2026-01-12T14:30:00.000Z',
    });
  });

  it.each([
    [
      'is a credit note',
      [single(CREDIT), credits(CREDIT), uses()],
      'not_found',
    ],
    ['is deleted', [single({ ...CREDIT, vis_state: 1 })], 'not_found'],
    [
      'cannot be read with the others',
      [single(CREDIT), reply({}, 500)],
      'unavailable',
    ],
    [
      'has an amount that does not fit',
      [
        single(CREDIT),
        credits({ ...CREDIT, credit_type: 'prepayment', create_date: 'x' }),
        uses(),
      ],
      'response_invalid',
    ],
  ])('is no payment when it %s', async (_what, replies, code) => {
    expect((await get('credit:1', ...replies)).value).toBe(code);
  });
});
