// Reads invoices.
// Written from https://www.freshbooks.com/api/invoices (opened 2026-12-25) and from the 20 invoices of a
// real account (2026-12-26). An answer has the lines only when they are asked for.
// - Status: the page lists the numbers 0 to 8. 1 is a draft. Every other one is in the books, and is
//   closed when nothing is outstanding. FreshBooks cannot void an invoice.
// - Lines: the amount is quantity times price without tax, and the page's lines add up to the total of
//   the invoice. A line has a name and a description, either of which may be empty.
// - Tax: a line has up to two taxes by name and percent, never by id (known.ts) or amount, so taxAmount
//   is left out. The tax of the invoice is what its total has beyond its lines.
// - Discount: one for the whole invoice, read as a line of its own with a negative amount. It comes off
//   before tax (test company, 2026-12-26: 10 percent off 100.00 with a tax of 5 percent and 50.00
//   without one gave 139.50).
// - Surcharge: in the answers, not on the page, and an app cannot write it. Whether the total holds it
//   is not known, so the percents of the taxes decide it. When it does, it is a line of its own.
// - A payment on an invoice changes its `updated` too.

import { CurrencyCode, Invoice } from '@billfold/server';
import type { DocumentStatus } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import { z } from 'zod';
import { customerId, notDeleted, present } from './common';
import type { Mapped } from './common';
import { Line as CommonLine, areTaxed, lineFrom, sumOf, taxOf } from './lines';
import { Money, minorIn } from './money';
import type { Minor } from './money';
import { NewYorkTime } from './times';
import { readTaxes } from '../known';
import type { Tax } from '../known';
import type { Completed } from '../reads';

const Text = z.string().nullish();

const Line = CommonLine.extend({
  lineid: z.union([z.int(), z.string()]),
  compounded_tax: z.boolean().nullish(),
});
type Line = z.infer<typeof Line>;

const Source = z.object({
  id: z.int(),
  invoice_number: Text,
  customerid: z.int(),
  create_date: z.string(),
  due_date: Text,
  currency_code: CurrencyCode,
  status: z.int().min(0).max(8),
  vis_state: z.int(),
  created_at: NewYorkTime.nullish(),
  updated: NewYorkTime.nullish(),
  po_number: Text,
  notes: Text,
  amount: Money,
  outstanding: Money,
  discount_total: Money.nullish(),
  discount_description: Text,
  surcharge_total: Money.nullish(),
  lines: z.array(Line).readonly(),
});
export type Source = Readonly<z.infer<typeof Source>>;

export const DRAFT = 1;

/** The lines, with the discount of the whole invoice as the last one. */
function linesOf(source: Source, minor: Minor, taxes: readonly Tax[]) {
  const discount = minor(source.discount_total ?? { amount: '0' });
  return [
    ...source.lines.map(line => ({
      ...lineFrom(line.lineid, line, minor),
      taxRateId: taxOf(line, taxes),
    })),
    ...(discount === 0
      ? []
      : [{ description: source.discount_description, amount: discount }]),
  ];
}

function stateOf({ status }: Source, balance: number): DocumentStatus {
  if (status === DRAFT) {
    return 'draft';
  }
  return balance === 0 ? 'closed' : 'open';
}

type Amounts = Parameters<typeof sumOf>[0];

/** What a line is taxed, as a part of its amount. A compounded tax is also on the first one. */
function rateOf(line: Line): number {
  const first = (line.taxAmount1 ?? 0) / 100;
  const second = (line.taxAmount2 ?? 0) / 100;
  return first + second + (line.compounded_tax === true ? first * second : 0);
}

/** The tax by the percents of the lines, not rounded, after the discount that all of them share. */
function expectedTax(source: Source, subtotal: number, minor: Minor): number {
  const amounts = source.lines.map(line => ({
    amount: minor(line.amount) ?? Number.NaN,
    rate: rateOf(line),
  }));
  const full = sumOf(amounts);
  const share = full === 0 ? 0 : subtotal / full;
  return amounts.reduce(
    (sum, { amount, rate }) => sum + amount * share * rate,
    0,
  );
}

/** The surcharge as a line, when the total holds it. */
function surchargeOf(source: Source, lines: Amounts, minor: Minor): Amounts {
  const amount = minor(source.surcharge_total ?? { amount: '0' });
  const total = minor(source.amount) ?? Number.NaN;
  const subtotal = sumOf(lines);
  const rest = total - subtotal - expectedTax(source, subtotal, minor);
  return Math.abs(rest - Number(amount)) < Math.abs(rest) ? [{ amount }] : [];
}

/** The amounts, or nothing when they do not add up as the page says. */
function totalsOf(source: Source, lines: Amounts, minor: Minor) {
  const total = minor(source.amount) ?? Number.NaN;
  const subtotal = sumOf(lines);
  const taxTotal = total - subtotal;
  return taxTotal === 0 || areTaxed(source.lines)
    ? { subtotal, taxTotal, total }
    : undefined;
}

const timesOf = ({ created_at: createdAt, updated: updatedAt }: Source) => ({
  createdAt,
  updatedAt,
});

/** The unified invoice. */
export function invoiceFrom(
  source: Source,
  taxes: readonly Tax[],
): Mapped<Invoice> {
  const minor = minorIn(source.currency_code);
  const balance = minor(source.outstanding) ?? Number.NaN;

  const own = linesOf(source, minor, taxes);
  const lines = [...own, ...surchargeOf(source, own, minor)];
  return Invoice.safeParse(
    present({
      id: String(source.id),
      number: source.invoice_number,
      contactId: customerId(source.customerid),
      status: stateOf(source, balance),
      issueDate: source.create_date,
      dueDate: source.due_date,
      currency: source.currency_code,
      taxMode: areTaxed(source.lines) ? 'exclusive' : 'none',
      reference: source.po_number,
      memo: source.notes,
      lines: lines.map(line => ({ ...present(line), tracking: [] })),
      ...totalsOf(source, lines, minor),
      balance,
      ...timesOf(source),
    }),
  ).data;
}

/** The invoices of the account. Their taxes are read only when one of them has a tax. */
export const INVOICES: Completed<Source, Invoice> = {
  endpoint: {
    path: 'invoices/invoices',
    names: ['invoices', 'invoice'],
    type: 'invoice',
    searches: true,
    query: { 'include[]': 'lines' },
    schema: Source,
    map: notDeleted,
  },
  complete: async (ctx, sources) => {
    const taxes = sources.some(({ lines }) => areTaxed(lines))
      ? await readTaxes(ctx)
      : ok([]);
    return taxes.ok
      ? ok(sources.map(source => invoiceFrom(source, taxes.value)))
      : taxes;
  },
};
