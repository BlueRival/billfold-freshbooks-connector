// How a bill is read.
// Written from https://www.freshbooks.com/api/bills (opened 2026-12-26) and from the answers of a test
// company the same day.
// - Vendor: an answer names it only when the vendor is asked for.
// - Status: "unpaid", "overdue", "partial" or "paid". There is no draft and no void, so a bill is
//   closed when nothing is outstanding and open otherwise.
// - Amounts: `amount` is the total without tax, and `tax_amount` the tax. A line has its amount without
//   tax and its total, and the tax of the line is what lies between them.
// - A line has up to two taxes by name and percent, and a category of expenses. known.ts finds the tax
//   rate and the account of them.
// - The list ignores `search[updated_min]`, so each bill is read and compared with the moment asked for.

import { Bill, CurrencyCode } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import { z } from 'zod';
import { notDeleted, present, vendorId } from './common';
import type { Mapped } from './common';
import { Money, minorIn } from './money';
import type { Minor } from './money';
import { UtcTime } from './times';
import { readExpenseAccounts, readTaxes, taxRateIdOf } from '../known';
import type { ExpenseAccounts, Tax } from '../known';
import type { Completed } from '../reads';

const Text = z.string().nullish();

const Line = z.object({
  id: z.int(),
  description: Text,
  quantity: z.string(),
  unit_cost: Money,
  amount: Money,
  total_amount: Money,
  category: z.object({ id: z.int(), category: z.string() }).nullish(),
  tax_name1: Text,
  tax_percent1: Text,
  tax_name2: Text,
  tax_percent2: Text,
});
type Line = z.infer<typeof Line>;

const Source = z.object({
  id: z.int(),
  vendor: z.object({ vendorid: z.int() }),
  bill_number: Text,
  issue_date: z.string(),
  due_date: Text,
  currency_code: CurrencyCode,
  vis_state: z.int(),
  created_at: UtcTime.nullish(),
  updated_at: UtcTime.nullish(),
  amount: Money,
  tax_amount: Money,
  total_amount: Money,
  outstanding: Money,
  lines: z.array(Line).readonly(),
});
export type Source = Readonly<z.infer<typeof Source>>;

export const isTaxed = ({
  tax_name1: first,
  tax_name2: second,
}: Line): boolean => Boolean(first) || Boolean(second);

/** What the lines of a bill name. */
interface Known {
  readonly taxes: readonly Tax[];
  readonly accounts: ExpenseAccounts;
}

function lineFrom(line: Line, minor: Minor, { taxes, accounts }: Known) {
  const amount = minor(line.amount) ?? Number.NaN;
  const total = minor(line.total_amount) ?? Number.NaN;
  return {
    ...present({
      id: String(line.id),
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unit_cost.amount,
      amount,
      taxAmount: isTaxed(line) ? total - amount : undefined,
      accountId: accounts.get(line.category?.category ?? ''),
      taxRateId: taxRateIdOf(
        {
          name1: line.tax_name1,
          percent1: line.tax_percent1,
          name2: line.tax_name2,
          percent2: line.tax_percent2,
        },
        taxes,
      ),
    }),
    tracking: [],
  };
}

/** The unified bill, left out when it is deleted. */
export function billFrom(source: Source, known: Known): Mapped<Bill> {
  const minor = minorIn(source.currency_code);
  const balance = minor(source.outstanding);
  return Bill.safeParse(
    present({
      id: String(source.id),
      number: source.bill_number,
      contactId: vendorId(source.vendor.vendorid),
      status: balance === 0 ? 'closed' : 'open',
      issueDate: source.issue_date,
      dueDate: source.due_date,
      currency: source.currency_code,
      taxMode: source.lines.some(isTaxed) ? 'exclusive' : 'none',
      lines: source.lines.map(line => lineFrom(line, minor, known)),
      subtotal: minor(source.amount),
      taxTotal: minor(source.tax_amount),
      total: minor(source.total_amount),
      balance,
      createdAt: source.created_at,
      updatedAt: source.updated_at,
    }),
  ).data;
}

/** The bills of the account, with the accounts of their lines, and their taxes when they have any. */
export const BILLS: Completed<Source, Bill> = {
  endpoint: {
    path: 'bills/bills',
    names: ['bills', 'bill'],
    type: 'bill',
    query: { 'include[]': 'vendor' },
    schema: Source,
    map: notDeleted,
  },
  complete: async (ctx, sources) => {
    if (sources.length === 0) {
      return ok([]);
    }
    const accounts = await readExpenseAccounts(ctx);
    if (!accounts.ok) {
      return accounts;
    }
    const taxes = sources.some(({ lines }) => lines.some(isTaxed))
      ? await readTaxes(ctx)
      : ok([]);
    const known = { accounts: accounts.value };
    return taxes.ok
      ? ok(sources.map(one => billFrom(one, { ...known, taxes: taxes.value })))
      : taxes;
  },
};
