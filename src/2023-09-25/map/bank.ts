// How an expense and an other income are read: money spent and received with no bill or invoice.
// Written from https://www.freshbooks.com/api/expenses and https://www.freshbooks.com/api/other_income (opened
// 2026-12-28), and from the answers of a test company the same day.
// - Each has one amount, which holds its taxes. An expense below zero gives money back, so it is received.
// - An amount can have more digits than its currency. The ledger rounds it half away from zero.
// - `taxAmount1` of an expense and `amount` of a tax of an income are amounts of money. `taxPercent1` only
//   "indicates the maximum tax percentage for this expense", so without an amount there is no tax.
// - Neither names a contact. `vendor` of an expense is a free text, which is the vendor of that name when there is
//   one. Else it is the reference, as `source` of an income is.
// - `updated` of an expense, and `created_at` and `updated_at` of an income, are the time in New York.

import { BankTransaction, CurrencyCode } from '@billfold/server';
import { z } from 'zod';
import { taxRateIdOf } from '../known';
import type { Tax } from '../known';
import { lineAmount } from './amounts';
import { present } from './common';
import type { Mapped } from './common';
import { NewYorkTime } from './times';

const Text = z.string().nullish();
const Amount = z.object({ amount: z.string(), code: CurrencyCode });
type Amount = Readonly<z.infer<typeof Amount>>;
const TaxAmount = z.object({ amount: z.string() }).nullish();

export const Expense = z.object({
  expenseid: z.int(),
  amount: Amount,
  categoryid: z.int(),
  date: z.string(),
  vendor: Text,
  notes: Text,
  taxName1: Text,
  taxPercent1: Text,
  taxAmount1: TaxAmount,
  taxName2: Text,
  taxPercent2: Text,
  taxAmount2: TaxAmount,
  updated: NewYorkTime.nullish(),
  vis_state: z.int(),
});
export type Expense = Readonly<z.infer<typeof Expense>>;

export const Income = z.object({
  incomeid: z.int(),
  amount: Amount,
  category_name: z.string(),
  date: z.string(),
  note: Text,
  payment_type: Text,
  source: Text,
  taxes: z.array(z.object({ name: z.string(), amount: z.string() })).readonly(),
  created_at: NewYorkTime.nullish(),
  updated_at: NewYorkTime.nullish(),
  vis_state: z.int(),
});
export type Income = Readonly<z.infer<typeof Income>>;

export const expenseId = (id: number | string): string =>
  `expense:${String(id)}`;
export const incomeId = (id: number | string): string => `income:${String(id)}`;

/** What a transaction names, by its unified id. */
export interface Names {
  /** The account that the money came into or went out of. */
  readonly accountId: string | undefined;
  /** The account that says what it was for. */
  readonly lineAccountId: string | undefined;
  readonly contactId?: string | undefined;
}

const minorOf = (amount: string, currency: CurrencyCode): number =>
  lineAmount('1', amount, currency);

/** The amounts of a transaction, all of them zero or more. */
interface Sums {
  readonly total: number;
  /** Nothing when there is no tax. */
  readonly tax: number | undefined;
}

function sumsOf(
  { amount, code }: Amount,
  taxes: readonly (string | undefined)[],
): Sums {
  const given = taxes.filter(tax => tax !== undefined);
  return {
    total: Math.abs(minorOf(amount, code)),
    tax:
      given.length === 0
        ? undefined
        : Math.abs(given.reduce((sum, tax) => sum + minorOf(tax, code), 0)),
  };
}

/** What both kinds have in common: one line with the whole amount, and its tax in it. */
const amountsOf = (
  { total, tax }: Sums,
  line: Readonly<Record<string, string | undefined>>,
) => ({
  status: 'posted',
  taxMode: tax === undefined ? 'none' : 'inclusive',
  lines: [
    { ...present({ amount: total, taxAmount: tax, ...line }), tracking: [] },
  ],
  subtotal: total - (tax ?? 0),
  taxTotal: tax ?? 0,
  total,
});

export const isReceived = ({ amount }: Expense): boolean =>
  amount.amount.startsWith('-');

/** The taxes of an expense that have an amount. The others are none. */
const taxesOf = (source: Expense) => {
  const [first, second] = [source.taxAmount1, source.taxAmount2];
  return {
    amounts: [first?.amount, second?.amount],
    names: {
      name1: first?.amount === undefined ? undefined : source.taxName1,
      percent1: source.taxPercent1,
      name2: second?.amount === undefined ? undefined : source.taxName2,
      percent2: source.taxPercent2,
    },
  };
};

export const isTaxed = (source: Expense): boolean =>
  taxesOf(source).amounts.some(amount => amount !== undefined);

/** The unified transaction of an expense, or nothing when a value cannot be mapped. */
export function expenseFrom(
  source: Expense,
  { accountId, lineAccountId, contactId }: Names,
  taxes: readonly Tax[],
): Mapped<BankTransaction> {
  const { amounts, names } = taxesOf(source);
  return BankTransaction.safeParse(
    present({
      id: expenseId(source.expenseid),
      direction: isReceived(source) ? 'received' : 'spent',
      accountId,
      contactId,
      date: source.date,
      currency: source.amount.code,
      reference: contactId === undefined ? source.vendor : undefined,
      memo: source.notes,
      updatedAt: source.updated,
      ...amountsOf(sumsOf(source.amount, amounts), {
        accountId: lineAccountId,
        taxRateId: taxRateIdOf(names, taxes),
      }),
    }),
  ).data;
}

/** The unified transaction of an other income, or nothing when a value cannot be mapped. */
export function incomeFrom(
  source: Income,
  { accountId, lineAccountId }: Names,
  taxes: readonly Tax[],
): Mapped<BankTransaction> {
  const [first, ...others] = source.taxes;
  // A tax of an income has no percent, and no two taxes have the same name.
  const tax =
    others.length > 0
      ? undefined
      : taxes.find(({ name }) => name === first?.name);
  const amounts = source.taxes.map(({ amount }) => amount);
  return BankTransaction.safeParse(
    present({
      id: incomeId(source.incomeid),
      direction: 'received',
      accountId,
      date: source.date,
      currency: source.amount.code,
      reference: source.source,
      memo: source.note,
      createdAt: source.created_at,
      updatedAt: source.updated_at,
      ...amountsOf(sumsOf(source.amount, amounts), {
        accountId: lineAccountId,
        taxRateId: tax === undefined ? undefined : String(tax.id),
      }),
    }),
  ).data;
}
