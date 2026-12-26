import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../src/2023-09-25/journal';
import { callContext, mockHttp, reply } from '../mock';

const ID = '97d4cd44-ae7c-4418-a8a1-57c7462d528c';
const DEBIT = {
  id: 'd1',
  accountId: 'a1',
  amount: { amount: '12.500', code: 'USD' },
  type: 'TYPE_DEBIT',
};
const CREDIT = { ...DEBIT, id: 'd2', accountId: 'a2', type: 'TYPE_CREDIT' };
const ENTRY = {
  id: ID,
  userEnteredDate: { year: 2026, month: 1, day: 5 },
  name: 'Accrual',
  journalEntryNumber: 'J-1',
  description: 'Sample entry',
  details: [DEBIT, CREDIT],
};

async function read(changes: object, id: string = ID) {
  const { http, sent } = mockHttp([
    reply(JSON.stringify({ manualJournalEntry: { ...ENTRY, ...changes } })),
  ]);
  const found = await journalEntries.get?.(
    callContext(http),
    RemoteId.parse(id),
  );
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

async function list(body: object, query: object = {}, status = 200) {
  const { http, sent } = mockHttp([reply(JSON.stringify(body), status)]);
  const found = await journalEntries.list?.(callContext(http), query);
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}

describe('a journal entry', () => {
  it('has its date, its number and its lines', async () => {
    const { value, sent } = await read({});
    expect(value).toEqual({
      id: ID,
      status: 'posted',
      number: 'J-1',
      date: '2026-01-05',
      currency: 'USD',
      memo: 'Sample entry',
      lines: [
        {
          id: 'd1',
          accountId: 'a1',
          side: 'debit',
          amount: 1250,
          tracking: [],
        },
        {
          id: 'd2',
          accountId: 'a2',
          side: 'credit',
          amount: 1250,
          tracking: [],
        },
      ],
    });
    expect(sent[0]?.headers).toMatchObject({ 'x-api-version': '2023-09-25' });
  });

  it('has no memo when its name is only its number', async () => {
    const { value } = await read({ description: '', name: 'J-1' });
    expect(value).not.toHaveProperty('memo');
  });

  it('is described by its name when it has no description', async () => {
    expect((await read({ description: '' })).value).toMatchObject({
      memo: 'Accrual',
    });
  });

  it.each([
    [
      'two currencies',
      {
        details: [
          DEBIT,
          { ...CREDIT, amount: { amount: '12.50', code: 'EUR' } },
        ],
      },
    ],
    ['no line', { details: [] }],
    [
      'too many digits',
      {
        details: [
          { ...DEBIT, amount: { amount: '1.005', code: 'USD' } },
          CREDIT,
        ],
      },
    ],
  ])('fails for %s', async (_what, changes) => {
    expect((await read(changes)).value).toBe('response_invalid');
  });

  it('is not found when FreshBooks does not know the id', async () => {
    const { http } = mockHttp([
      reply({ code: 2, message: 'Could not find ManualJournalEntry' }, 500),
    ]);
    const found = await journalEntries.get?.(
      callContext(http),
      RemoteId.parse(ID),
    );
    expect(found).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('is not found, without a call, for an id that is none', async () => {
    const { value, sent } = await read({}, 'nope');
    expect(value).toBe('not_found');
    expect(sent).toHaveLength(0);
  });
});

describe('the list of journal entries', () => {
  it('goes on page by page', async () => {
    const body = {
      manualJournalEntries: [ENTRY],
      page: { number: 1, pages: 2 },
    };
    const first = await list(body, { pageSize: 5 });
    expect(first.sent[0]?.query).toEqual({ page_number: '1', page_size: '5' });
    const cursor =
      typeof first.value === 'object' ? first.value.nextCursor : '';
    const last = await list(
      { ...body, page: { number: 2, pages: 2 } },
      { cursor },
    );
    expect(last.sent[0]?.query).toEqual({ page_number: '2', page_size: '100' });
    expect(last.value).toMatchObject({ items: [{ id: ID }] });
    expect(last.value).not.toHaveProperty('nextCursor');
  });

  it('fails for a cursor that is none, a failed call and an entry that does not fit', async () => {
    expect((await list({}, { cursor: 'x' })).sent).toHaveLength(0);
    expect((await list({}, {}, 500)).value).toBe('unavailable');
    const wrong = {
      ...ENTRY,
      userEnteredDate: { year: 2026, month: 13, day: 1 },
    };
    expect(
      (
        await list({
          manualJournalEntries: [wrong],
          page: { number: 1, pages: 1 },
        })
      ).value,
    ).toBe('response_invalid');
  });
});
