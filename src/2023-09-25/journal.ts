// Reads, creates and changes journal entries that someone entered by hand.
// Written from https://www.freshbooks.com/api/journal-entries and from the answers of a test company on
// 2026-12-26.
// - The address needs the header `x-api-version: 2023-09-25`.
// - The page asked for is `page_number`, and its size `page_size`. The manual names neither.
// - An entry has no draft and no void: it is in the books.
// - The currency is that of the amounts. An entry in two currencies cannot be mapped.
// - An entry must have a name of at most 50 characters and a number of at most 11 with a digit in it. Its
//   memo is its description, else its name, unless that is only its number.
// - A change sends the whole entry: one without its name is refused. An entry cannot be deleted.
// - An account that is not there answers 500, so the accounts are read before a write.

import { CurrencyCode, JournalEntry } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  JournalEntryCreate,
  JournalEntryUpdate,
  JournalLineWrite,
} from '@billfold/server';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import { kept, mapped, recordOf } from './reads';
import { chart } from './account';
import { moneyTo } from './map/amounts';
import type { Body } from './map/body';
import { NO_VALUE, notThere, rejected, unsupported } from './map/document-body';
import { ledgerJson, ledgerWrite } from './request';
import type { LedgerWrite } from './request';

const Source = z.object({
  id: z.string(),
  userEnteredDate: z.object({ year: z.int(), month: z.int(), day: z.int() }),
  name: z.string().nullish(),
  journalEntryNumber: z.string().nullish(),
  description: z.string().nullish(),
  details: z
    .array(
      z.object({
        id: z.string(),
        accountId: z.string(),
        amount: Money.extend({ code: CurrencyCode }),
        type: z.enum(['TYPE_DEBIT', 'TYPE_CREDIT']),
      }),
    )
    .min(1)
    .readonly(),
});
type Source = z.infer<typeof Source>;
type Detail = Source['details'][number];

const TYPES = { debit: 'TYPE_DEBIT', credit: 'TYPE_CREDIT' } as const;
const NO_DIGIT = 'The number needs a digit.';
const SIDES = { TYPE_DEBIT: 'debit', TYPE_CREDIT: 'credit' } as const;

const two = (value: number): string => String(value).padStart(2, '0');

const lineFrom = ({ id, accountId, amount, type }: Detail) => ({
  id,
  accountId,
  side: SIDES[type],
  amount: minorIn(amount.code)(amount),
  tracking: [],
});

/** The unified entry. */
export function entryFrom(source: Source): Mapped<JournalEntry> {
  const { year, month, day } = source.userEnteredDate;
  const { name, journalEntryNumber: number } = source;
  const [currency, ...others] = new Set(
    source.details.map(({ amount }) => amount.code),
  );
  return others.length > 0
    ? undefined
    : JournalEntry.safeParse(
        present({
          id: source.id,
          status: 'posted',
          number,
          date: `${String(year)}-${two(month)}-${two(day)}`,
          currency,
          memo: [source.description, name === number ? '' : name].find(Boolean),
          lines: source.details.map(lineFrom),
        }),
      ).data;
}

const Listed = z
  .object({
    manualJournalEntries: z.array(Source),
    page: z.object({ number: z.int(), pages: z.int() }),
  })
  .transform(({ manualJournalEntries: entries, page }) => ({
    more: page.number < page.pages,
    entries: entries.map(entryFrom),
  }));

const One = z
  .object({ manualJournalEntry: Source })
  .transform(({ manualJournalEntry: entry }) => entry);

const Cursor = z.strictObject({ v: z.literal(1), page: z.int().min(1) });
const MOST = 100;
const HEADERS = { 'x-api-version': '2023-09-25' };

/** The page a list goes on with. */
const pageOf = (cursor: string | undefined) =>
  cursor === undefined ? ok({ page: 1 }) : decodeCursor(cursor, Cursor);

const readPage = async (ctx: CallContext, page: number, size: number) =>
  await ledgerJson(ctx, Listed, {
    path: 'journal_entries',
    operation: 'journal_entry.list',
    headers: HEADERS,
    query: {
      page_number: String(page),
      page_size: String(Math.min(size, MOST)),
    },
  });

const unified = (found: Result<Source>): Result<JournalEntry> =>
  recordOf(found.ok ? ok(entryFrom(found.value)) : found);

async function read(ctx: CallContext, id: string): Promise<Result<Source>> {
  // Another text than a UUID answers 500.
  return z.guid().safeParse(id).success
    ? await ledgerJson(ctx, One, {
        path: `journal_entries/${id}`,
        operation: 'journal_entry.get',
        headers: HEADERS,
      })
    : err(createError('not_found'));
}

/** What cannot be written of the number and the currency. `now` is the currency of the lines there. */
const headIssues = (
  { number, currency, lines }: JournalEntryUpdate,
  now?: CurrencyCode,
) => [
  ...(number === undefined || /[0-9]/.test(number)
    ? []
    : [{ path: 'number', message: NO_DIGIT }]),
  ...(lines === undefined && currency !== undefined && currency !== now
    ? [{ path: 'currency', message: NO_VALUE }]
    : []),
];

/** The lines in the names of FreshBooks, once each of their accounts is found. */
async function detailsOf(
  ctx: CallContext,
  lines: readonly JournalLineWrite[],
  currency: CurrencyCode,
): Promise<Result<readonly Body[]>> {
  const accounts = await chart(ctx, 'journal_entry.accounts');
  if (!accounts.ok) {
    return accounts;
  }
  const ids = new Set(accounts.value.map(({ account_uuid: id }) => id));
  const missing = lines.flatMap(({ accountId }, index) =>
    ids.has(accountId) ? [] : [notThere(`lines.${String(index)}.accountId`)],
  );
  return missing.length > 0
    ? rejected(missing)
    : ok(
        lines.map(({ accountId, amount, side }) => ({
          accountId,
          amount: moneyTo(amount, currency),
          type: TYPES[side],
        })),
      );
}

function dateTo(date: string) {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  return { year, month, day };
}

const LONGEST_NAME = 50;

/** The name an entry must have: the start of its memo, else its number. */
const nameTo = (memo: string, number: string): string =>
  memo === '' ? number : memo.slice(0, LONGEST_NAME);

interface Head {
  readonly journalEntryNumber: string;
  readonly description: string;
  readonly name: string;
  readonly userEnteredDate: Readonly<Source['userEnteredDate']>;
}

/** The texts and the day of a new entry. */
const newHead = ({
  number = '',
  memo = '',
  date,
}: JournalEntryCreate): Head => ({
  journalEntryNumber: number,
  description: memo,
  name: nameTo(memo, number),
  userEnteredDate: dateTo(date),
});

/** Those of the entry that is there, with what changes. */
function changedHead(changes: JournalEntryUpdate, source: Source): Head {
  const { date } = changes;
  const number = changes.number ?? source.journalEntryNumber ?? '';
  const memo = changes.memo ?? source.description ?? '';
  return {
    journalEntryNumber: number,
    description: memo,
    name:
      changes.memo === undefined && typeof source.name === 'string'
        ? source.name
        : nameTo(memo, number),
    userEnteredDate: date === undefined ? source.userEnteredDate : dateTo(date),
  };
}

/** The lines of the entry that is there, as they are sent again. */
const sameDetails = ({ details }: Source): readonly Body[] =>
  details.map(({ accountId, amount, type }) => ({ accountId, amount, type }));

const send = async (
  ctx: CallContext,
  write: Pick<LedgerWrite, 'method' | 'path' | 'operation'>,
  entry: Body,
): Promise<Result<JournalEntry>> =>
  unified(
    await ledgerWrite(ctx, One, {
      ...write,
      headers: HEADERS,
      body: { manualJournalEntry: entry },
    }),
  );

/** Every entry of the books. FreshBooks has no filter for their days. */
export async function allEntries(
  ctx: CallContext,
): Promise<Result<readonly JournalEntry[]>> {
  const entries: Mapped<JournalEntry>[] = [];
  let more = true;
  for (let page = 1; more; page += 1) {
    const found = await readPage(ctx, page, MOST);
    if (!found.ok) {
      return found;
    }
    entries.push(...found.value.entries);
    ({ more } = found.value);
  }
  return mapped(entries);
}

export const journalEntries: HandlerOf<'journal_entry'> = {
  list: async (ctx, query) => {
    const at = pageOf(query.cursor);
    if (!at.ok) {
      return at;
    }
    const { page } = at.value;
    const found = await readPage(ctx, page, query.pageSize ?? MOST);
    if (!found.ok) {
      return found;
    }
    const items = kept(found.value.entries, query);
    if (!items.ok) {
      return items;
    }
    return ok({
      items: items.value,
      ...(found.value.more
        ? { nextCursor: encodeCursor({ v: 1, page: page + 1 }) }
        : {}),
    });
  },
  get: async (ctx, id) => unified(await read(ctx, id)),
  create: async (ctx, input) => {
    const issues = headIssues(input);
    if (issues.length > 0) {
      return unsupported(issues);
    }
    const details = await detailsOf(ctx, input.lines, input.currency);
    return details.ok
      ? await send(
          ctx,
          {
            method: 'POST',
            path: 'journal_entries',
            operation: 'journal_entry.create',
          },
          { ...newHead(input), details: details.value },
        )
      : details;
  },
  update: async (ctx, id, changes) => {
    const source = await read(ctx, id);
    if (!source.ok) {
      return source;
    }
    const now = source.value.details.map(({ amount }) => amount.code).at(0);
    const issues = headIssues(changes, now);
    if (issues.length > 0) {
      return unsupported(issues);
    }
    const { lines, currency = now } = changes;
    const details =
      lines === undefined || currency === undefined
        ? ok(sameDetails(source.value))
        : await detailsOf(ctx, lines, currency);
    return details.ok
      ? await send(
          ctx,
          {
            method: 'PUT',
            path: `journal_entries/${id}`,
            operation: 'journal_entry.update',
          },
          { ...changedHead(changes, source.value), details: details.value },
        )
      : details;
  },
};
