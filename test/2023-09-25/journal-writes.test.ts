import {
  JournalEntryCreate,
  JournalEntryUpdate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../src/2023-09-25/journal';
import { CHART, callContext, mockBooks, reply } from '../mock';

const ID = '97d4cd44-ae7c-4418-a8a1-57c7462d528c';
const detail = (accountId: string, type: string) => ({
  id: accountId,
  accountId,
  amount: { amount: '12.500', code: 'USD' },
  type,
});
const ENTRY = {
  id: ID,
  userEnteredDate: { year: 2026, month: 1, day: 5 },
  name: 'Accrual',
  journalEntryNumber: 'J-1',
  description: 'Sample entry',
  details: [detail('a1', 'TYPE_DEBIT'), detail('a4', 'TYPE_CREDIT')],
};
const LINES = [
  { accountId: 'a1', side: 'debit', amount: 1250, tracking: [] },
  { accountId: 'a4', side: 'credit', amount: 1250, tracking: [] },
];
const INPUT = {
  number: 'J-1',
  date: '2026-01-05',
  currency: 'USD',
  lines: LINES,
  post: true,
};
const FAILED = [reply({}, 503)];

type Books = Parameters<typeof mockBooks>[0];
type Sent = ReturnType<typeof mockBooks>['sent'];

const answer = (entry: object) => [
  reply(JSON.stringify({ manualJournalEntry: entry })),
];

/** The entry that was sent, when one was. */
const written = (sent: Sent) => {
  const write = sent.find(({ method }) => method !== 'GET');
  return write?.body?.kind === 'json' ? write.body.value : undefined;
};

async function create(changes: object, books: Books = {}) {
  const { http, sent } = mockBooks({
    'GET chart_of_accounts': [CHART],
    'POST journal_entries': answer(ENTRY),
    ...books,
  });
  const input = JournalEntryCreate.parse({ ...INPUT, ...changes });
  const made = await journalEntries.create?.(callContext(http), input, {});
  return { made, sent: written(sent) };
}

async function update(changes: object, now: object = {}, books: Books = {}) {
  const { http, sent } = mockBooks({
    'GET chart_of_accounts': [CHART],
    [`GET ${ID}`]: answer({ ...ENTRY, ...now }),
    [`PUT ${ID}`]: answer(ENTRY),
    ...books,
  });
  const made = await journalEntries.update?.(
    callContext(http),
    RemoteId.parse(ID),
    JournalEntryUpdate.parse(changes),
    {},
  );
  return { made, sent: written(sent) };
}

const refused = (code: string, path: string) => ({
  ok: false,
  error: { code, issues: [{ path }] },
});

describe('a new journal entry', () => {
  it('is named by its number without a memo, and by the start of a long one', async () => {
    expect((await create({})).sent).toMatchObject({
      manualJournalEntry: { name: 'J-1', description: '' },
    });
    const memo = 'A'.repeat(60);
    expect((await create({ memo })).sent).toMatchObject({
      manualJournalEntry: { name: memo.slice(0, 50), description: memo },
    });
  });

  it('is refused with a number without a digit, or an account that is not there', async () => {
    expect(await create({ number: 'J' })).toMatchObject({
      made: refused('unsupported', 'number'),
      sent: undefined,
    });
    const lines = [LINES[0], { ...LINES[1], accountId: 'a9' }];
    expect(await create({ lines })).toMatchObject({
      made: refused('rejected', 'lines.1.accountId'),
      sent: undefined,
    });
  });

  it.each(['GET chart_of_accounts', 'POST journal_entries'])(
    'fails when %s fails',
    async key => {
      expect((await create({}, { [key]: FAILED })).made).toMatchObject({
        error: { code: 'unavailable' },
      });
    },
  );

  it('says so when its number is taken', async () => {
    const taken = [reply({ code: 6, message: 'Taken' }, 409)];
    const { made } = await create({}, { 'POST journal_entries': taken });
    expect(made).toMatchObject({ error: { code: 'rejected' } });
  });
});

describe('a change of a journal entry', () => {
  it('sends the whole entry, with what changes', async () => {
    const { sent } = await update({ date: '2026-01-06' });
    expect(sent).toEqual({
      manualJournalEntry: {
        name: 'Accrual',
        journalEntryNumber: 'J-1',
        description: 'Sample entry',
        userEnteredDate: { year: 2026, month: 1, day: 6 },
        details: ENTRY.details.map(({ id: _id, ...rest }) => rest),
      },
    });
  });

  it('is named again when its memo changes, or it has no name', async () => {
    expect((await update({ memo: '' })).sent).toMatchObject({
      manualJournalEntry: { name: 'J-1', description: '' },
    });
    const bare = { name: null, description: null, journalEntryNumber: null };
    expect((await update({ number: 'J-2' }, bare)).sent).toMatchObject({
      manualJournalEntry: { name: 'J-2', description: '' },
    });
    expect((await update({ memo: 'Rent' }, bare)).sent).toMatchObject({
      manualJournalEntry: { journalEntryNumber: '', name: 'Rent' },
    });
  });

  it('needs the lines for another currency, and takes them', async () => {
    expect((await update({ currency: 'EUR' })).made).toMatchObject(
      refused('unsupported', 'currency'),
    );
    const { sent } = await update({ currency: 'EUR', lines: LINES });
    expect(sent).toMatchObject({
      manualJournalEntry: { details: [{ amount: { code: 'EUR' } }, {}] },
    });
    expect((await update({ currency: 'USD' })).sent).toBeDefined();
  });

  it('fails when the entry, the accounts or the change fail', async () => {
    for (const key of [`GET ${ID}`, 'GET chart_of_accounts', `PUT ${ID}`]) {
      const { made } = await update({ lines: LINES }, {}, { [key]: FAILED });
      expect(made).toMatchObject({ error: { code: 'unavailable' } });
    }
  });
});
