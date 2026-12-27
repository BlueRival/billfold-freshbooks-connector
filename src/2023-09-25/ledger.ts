// Reads the ledger from the general ledger report, in windows of days.
// Written from https://www.freshbooks.com/api/general-ledger-report and from the answers of a test
// company on 2026-12-26.
// - A report may span at most ten years: "Report end date cannot be more than 10 years after start
//   date". It has no pages, so a window is five years, and ten before 2000, when no books are
//   expected. Core reads a balance from 1900 on, in 16 calls, of the 100 a minute that reports have.
// - FreshBooks keeps the books of each currency apart and converts nothing. The report is in the home
//   currency when none is asked for, and holds no line of a document in another currency.
// - A line names its record by the first id of invoiceid, creditid and so on. A payment also names
//   its invoice. A journal entry (`adjustment`) and a tax of a bill name no more than that.
// - A line has no id. One is made from its record, account, date, side and amount, and a count tells
//   equal lines apart. The order of the lines changes between two answers, so they are sorted first.
// - A credit is a credit note, or a payment when it is a prepayment or an overpayment. Only the
//   reference tells which: "Credit Note C-1", "Prepayment Credit C-3".
// - A line names no client or vendor.

import { CurrencyCode, LedgerLine, LocalDate } from '@billfold/server';
import type { LedgerQuery, LedgerSource } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type { LedgerHandler, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { creditId } from './credits';
import { present } from './map/common';
import { Money, minorIn } from './map/money';
import type { Minor } from './map/money';
import { ledgerJson } from './request';

const Id = z.int().nullish();

const Posting = z.object({
  entity_type: z.string(),
  reference: z.string().nullish(),
  description: z.string().nullish(),
  date: z.string(),
  debit: Money,
  credit: Money,
  invoiceid: Id,
  paymentid: Id,
  billid: Id,
  bill_paymentid: Id,
  creditid: Id,
  expenseid: Id,
  incomeid: Id,
});
type Posting = z.infer<typeof Posting>;

const SubAccount = z.object({
  sub_accountid: z.string(),
  transactions: z.array(Posting).readonly(),
});

const Report = z.object({
  response: z.object({
    result: z.object({
      general_ledger: z.object({
        currency_code: CurrencyCode,
        data: z.array(
          z.object({
            sub_accounts: z.array(SubAccount),
          }),
        ),
      }),
    }),
  }),
});

/** What a posting comes from, and the id of that record when it can be read. */
interface Source {
  readonly type: LedgerSource;
  readonly id?: number | string | null | undefined;
}

const SOURCES: Readonly<Record<string, (posting: Posting) => Source>> = {
  invoice: ({ invoiceid: id }) => ({ type: 'invoice', id }),
  payment: ({ paymentid: id }) => ({ type: 'payment', id }),
  bill: ({ billid: id }) => ({ type: 'bill', id }),
  bill_payment: ({ bill_paymentid: id }) => ({ type: 'bill_payment', id }),
  adjustment: () => ({ type: 'journal_entry' }),
  // The text is in English, because the report is asked for in English.
  credit: ({ reference, creditid: id }) =>
    reference?.startsWith('Credit Note ') === true
      ? { type: 'credit_note', id }
      : { type: 'payment', id: typeof id === 'number' ? creditId(id) : id },
};

const sourceOf = (posting: Posting): Source =>
  SOURCES[posting.entity_type]?.(posting) ?? { type: 'other' };

/** What tells one posting of an account from another, apart from its text. */
const keyOf = (posting: Posting, account: string): string =>
  [
    posting.entity_type,
    posting.paymentid ??
      posting.invoiceid ??
      posting.billid ??
      posting.bill_paymentid ??
      posting.creditid ??
      posting.expenseid ??
      posting.incomeid ??
      '',
    account,
    posting.date,
    posting.debit.amount,
    posting.credit.amount,
  ].join(':');

interface Keyed {
  readonly key: string;
  readonly text: string;
  readonly account: string;
  readonly posting: Posting;
}

const order = (one: string, other: string): number => {
  if (one === other) {
    return 0;
  }
  return one < other ? -1 : 1;
};

/** The unified line, or nothing when a value of it cannot be mapped. */
function lineFrom(
  { posting, account, key }: Keyed,
  { minor, currency }: { readonly minor: Minor; readonly currency: string },
) {
  const net =
    (minor(posting.debit) ?? Number.NaN) -
    (minor(posting.credit) ?? Number.NaN);
  const source = sourceOf(posting);
  return LedgerLine.safeParse({
    ...present({
      id: key,
      sourceType: source.type,
      sourceId: source.id?.toString(),
      date: posting.date,
      accountId: account,
      side: net < 0 ? 'credit' : 'debit',
      amount: Math.abs(net),
      currency,
      homeAmount: Math.abs(net),
      description: [posting.description, posting.reference].find(Boolean),
    }),
    tracking: [],
  }).data;
}

/** Each posting with an id that is the same in every answer. */
function numbered(postings: readonly Keyed[]): readonly Keyed[] {
  const seen = new Map<string, number>();
  return postings
    .toSorted((one, other) =>
      order(`${one.key} ${one.text}`, `${other.key} ${other.text}`),
    )
    .map(posting => {
      const count = (seen.get(posting.key) ?? 0) + 1;
      seen.set(posting.key, count);
      return { ...posting, key: `${posting.key}:${String(count)}` };
    });
}

type SubAccount = Readonly<z.infer<typeof SubAccount>>;

/** The postings of an account, each with what tells it apart. */
const postingsOf = ({
  sub_accountid: account,
  transactions,
}: SubAccount): readonly Keyed[] =>
  transactions.map(posting => ({
    key: keyOf(posting, account),
    text: `${posting.reference ?? ''}:${posting.description ?? ''}`,
    account,
    posting,
  }));

/** Every line of a report, or nothing when one cannot be mapped. */
const Lines = Report.transform(
  ({ response: { result } }): readonly LedgerLine[] | undefined => {
    const { currency_code: currency, data } = result.general_ledger;
    const minor = minorIn(currency);
    const postings = data
      .flatMap(({ sub_accounts: accounts }) => accounts)
      .flatMap(postingsOf);
    const lines = numbered(postings).map(one =>
      lineFrom(one, { minor, currency }),
    );
    const mapped = lines.filter(line => line !== undefined);
    return mapped.length === lines.length ? mapped : undefined;
  },
);

const Cursor = z.strictObject({ v: z.literal(1), from: LocalDate });

/** The first day of the window that a page reads. */
function startOf({ cursor, from, to }: LedgerQuery): Result<LocalDate> {
  if (cursor === undefined) {
    return ok(from);
  }
  const at = decodeCursor(cursor, Cursor);
  if (!at.ok) {
    return at;
  }
  return at.value.from < from || at.value.from > to
    ? err(createError('cursor_expired'))
    : ok(at.value.from);
}

const RECENT = '2000-01-01';

const dateOf = (time: number): LocalDate =>
  LocalDate.parse(new Date(time).toISOString().slice(0, 10));

/** The first day after the window that starts on this one. */
function after(from: LocalDate): LocalDate {
  const day = new Date(`${from}T00:00:00Z`);
  const years = from < RECENT ? 10 : 5;
  return dateOf(day.setUTCFullYear(day.getUTCFullYear() + years));
}

const dayBefore = (day: LocalDate): LocalDate => {
  const date = new Date(`${day}T00:00:00Z`);
  return dateOf(date.setUTCDate(date.getUTCDate() - 1));
};

/** The lines of the accounts that were asked for. */
const chosen = (
  lines: readonly LedgerLine[],
  { accountIds }: LedgerQuery,
): readonly LedgerLine[] =>
  lines.filter(({ accountId }) => accountIds?.includes(accountId) ?? true);

export const ledger: LedgerHandler = {
  list: async (ctx, query) => {
    const from = startOf(query);
    if (!from.ok) {
      return from;
    }
    const next = after(from.value);
    const isLast = next > query.to;
    const found = await ledgerJson(ctx, Lines, {
      path: 'reports/general_ledger',
      operation: 'ledger_line.list',
      query: {
        locale: 'en',
        start_date: from.value,
        end_date: isLast ? query.to : dayBefore(next),
      },
    });
    if (!found.ok) {
      return found;
    }
    if (found.value === undefined) {
      return err(createError('response_invalid'));
    }
    const items = chosen(found.value, query);
    return ok(
      isLast
        ? { items }
        : { items, nextCursor: encodeCursor({ v: 1, from: next }) },
    );
  },
};
