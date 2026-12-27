// Reads journal entries that someone entered by hand.
// Written from https://www.freshbooks.com/api/journal-entries and from the answers of a test company on
// 2026-12-26.
// - The address needs the header `x-api-version: 2023-09-25`.
// - The page asked for is `page_number`, and its size `page_size`. The manual names neither.
// - An entry has no draft and no void: it is in the books.
// - The currency is that of the amounts. An entry in two currencies cannot be mapped.
// - An entry must have a name and a number. Its memo is its description, else its name.

import { CurrencyCode, JournalEntry } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type { CallContext, HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import { kept, recordOf } from './reads';
import { ledgerJson } from './request';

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
  const [currency, ...others] = new Set(
    source.details.map(({ amount }) => amount.code),
  );
  return others.length > 0
    ? undefined
    : JournalEntry.safeParse(
        present({
          id: source.id,
          status: 'posted',
          number: source.journalEntryNumber,
          date: `${String(year)}-${two(month)}-${two(day)}`,
          currency,
          memo: [source.description, source.name].find(Boolean),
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
  .transform(({ manualJournalEntry: entry }) => entryFrom(entry));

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
  get: async (ctx, id) => {
    // Another text than a UUID answers 500.
    if (!z.guid().safeParse(id).success) {
      return err(createError('not_found'));
    }
    const found = await ledgerJson(ctx, One, {
      path: `journal_entries/${id}`,
      operation: 'journal_entry.get',
      headers: HEADERS,
    });
    return found.ok ? recordOf(found.value) : found;
  },
};
