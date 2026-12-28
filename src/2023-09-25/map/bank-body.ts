// The bodies of the writes of an expense and an other income.
// Settled in a test company, 2026-12-28:
// - A change of an expense takes only the fields that change. One of an other income needs all of them: without
//   `date` it is refused, and without others it fails with errno 500.
// - The tax is an amount of money, in the amount. More than the percent gives is refused (errno 4003).
// - An other income must have a `source`, which can be empty, and one of five categories. All five are posted to the
//   same account, so a new one is `other`.

import type { CurrencyCode, DocumentLineWrite } from '@billfold/server';
import type { Tax } from '../known';
import { moneyTo } from './amounts';
import type { Income } from './bank';
import type { Body } from './body';

/** One line of a write, with the tax rate that it names. */
export interface Lined {
  readonly line: DocumentLineWrite;
  readonly currency: CurrencyCode;
  readonly tax: Tax | undefined;
}

/** The part of an amount that is its tax, rounded half up. A percent has at most 4 decimals. */
export function taxIn(amount: number, percent: string): number {
  const rate = BigInt(Math.round(Number(percent) * 10_000));
  const all = 1_000_000n + rate;
  return Number((BigInt(amount) * rate * 2n + all) / (all * 2n));
}

const taxOf = ({ line, tax }: Lined): number =>
  tax === undefined ? 0 : (line.taxAmount ?? taxIn(line.amount, tax.amount));

const NO_TAX = { taxName2: null, taxPercent2: null, taxAmount2: null };

/** The amount, the category and the tax of an expense. Money that is given back is below zero. */
export function expenseLine(
  lined: Lined,
  {
    categoryId,
    isReceived,
  }: { readonly categoryId: number; readonly isReceived: boolean },
): Body {
  const { line, currency, tax } = lined;
  const sign = isReceived ? -1 : 1;
  return {
    amount: moneyTo(sign * line.amount, currency),
    categoryid: categoryId,
    taxName1: tax?.name ?? null,
    taxPercent1: tax?.amount ?? null,
    taxAmount1:
      tax === undefined ? null : moneyTo(sign * taxOf(lined), currency),
    ...NO_TAX,
  };
}

/** The amount and the taxes of an other income. */
export const incomeLine = (lined: Lined): Body => ({
  amount: moneyTo(lined.line.amount, lined.currency),
  taxes:
    lined.tax === undefined
      ? []
      : [
          {
            name: lined.tax.name,
            amount: moneyTo(taxOf(lined), lined.currency).amount,
          },
        ],
});

/** Every field of an other income, as a change needs them. */
export const incomeAsIs = (source: Income): Body => ({
  amount: { ...source.amount },
  category_name: source.category_name,
  date: source.date,
  note: source.note ?? '',
  payment_type: source.payment_type ?? '',
  source: source.source ?? '',
  taxes: source.taxes.map(tax => ({ ...tax })),
});

interface IncomeHead {
  readonly date?: string;
  readonly memo?: string;
  readonly reference?: string;
}

/** The fields of an other income besides its line, as far as they are written. */
export const incomeHead = ({ date, memo, reference }: IncomeHead): Body => ({
  ...(date === undefined ? {} : { date }),
  ...(memo === undefined ? {} : { note: memo }),
  ...(reference === undefined ? {} : { source: reference }),
});
