// Reads bills.
// Written from https://www.freshbooks.com/api/bills (opened 2026-12-26) and from the answers of a test
// company the same day.
// - Vendor: an answer names it only when the vendor is asked for.
// - Status: "unpaid", "overdue", "partial" or "paid". There is no draft and no void, so a bill is
//   closed when nothing is outstanding and open otherwise.
// - Amounts: `amount` is the total without tax, and `tax_amount` the tax. A line has its amount without
//   tax and its total, and the tax of the line is what lies between them.
// - A line has up to two taxes by name and percent, never by id, so taxRateId is left out.
// - A line names a category of expenses. FreshBooks gives no ledger account for a category
//   (`account_uuid` was null for each of the 59), so accountId is left out.
// - The list ignores `search[updated_min]`, so each bill is read and compared with the moment asked for.

import { Bill, CurrencyCode } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, present, statusOf, vendorId } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import type { Minor } from './map/money';
import { deletedOf } from './deleted';
import { UtcTime } from './map/times';
import { readsOf } from './reads';

const Text = z.string().nullish();

const Line = z.object({
  id: z.int(),
  description: Text,
  quantity: z.string(),
  unit_cost: Money,
  amount: Money,
  total_amount: Money,
  tax_name1: Text,
  tax_name2: Text,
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
type Source = z.infer<typeof Source>;

const isTaxed = ({ tax_name1: first, tax_name2: second }: Line): boolean =>
  Boolean(first) || Boolean(second);

function lineFrom(line: Line, minor: Minor) {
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
    }),
    tracking: [],
  };
}

/** The unified bill, left out when it is deleted. */
export function billFrom(source: Source): Mapped<Bill> {
  if (statusOf(source.vis_state) === undefined) {
    return LEFT_OUT;
  }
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
      lines: source.lines.map(line => lineFrom(line, minor)),
      subtotal: minor(source.amount),
      taxTotal: minor(source.tax_amount),
      total: minor(source.total_amount),
      balance,
      createdAt: source.created_at,
      updatedAt: source.updated_at,
    }),
  ).data;
}

export const bills: HandlerOf<'bill'> = {
  ...readsOf({
    path: 'bills/bills',
    names: ['bills', 'bill'],
    type: 'bill',
    query: { 'include[]': 'vendor' },
    schema: Source,
    map: billFrom,
  }),
  listDeleted: deletedOf([
    { path: 'bills/bills', names: ['bills', 'bill'], type: 'bill' },
  ]),
};
