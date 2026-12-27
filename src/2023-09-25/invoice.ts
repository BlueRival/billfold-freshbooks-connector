// Reads invoices.
// Written from https://www.freshbooks.com/api/invoices (opened 2026-12-25) and from the 20 invoices of a
// real account (2026-12-26). An answer has the lines only when they are asked for.
// - Status: the page lists the numbers 0 to 8. 1 is a draft. Every other one is in the books, and is
//   closed when nothing is outstanding. FreshBooks cannot void an invoice.
// - Lines: the amount is quantity times price without tax, and the page's lines add up to the total of
//   the invoice. A line has a name and a description, either of which may be empty.
// - Tax: a line has up to two taxes by name and percent, never by id or amount, so taxRateId and
//   taxAmount are left out. The tax of the invoice is what its total has beyond its lines.
// - Discount: one for the whole invoice, read as a line of its own with a negative amount. It comes off
//   before tax (test company, 2026-12-26: 10 percent off 100.00 with a tax of 5 percent and 50.00
//   without one gave 139.50).
// - Surcharge: in the answers, not on the page, and an app cannot write it. Whether the total holds it
//   is not known, so the percents of the taxes decide it. When it does, it is a line of its own.
// - A payment on an invoice changes its `updated` too.

import { CurrencyCode, Invoice } from '@billfold/server';
import type { DocumentStatus } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, customerId, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import type { Minor } from './map/money';
import { deletedOf } from './deleted';
import { NewYorkTime } from './map/times';
import { readsOf } from './reads';

const Text = z.string().nullish();

/** A percent, as text. */
const Percent = z.coerce.number().nullish();

const Line = z.object({
  lineid: z.union([z.int(), z.string()]),
  name: Text,
  description: Text,
  qty: z.string(),
  unit_cost: Money,
  amount: Money,
  taxName1: Text,
  taxAmount1: Percent,
  taxName2: Text,
  taxAmount2: Percent,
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
type Source = z.infer<typeof Source>;

const DRAFT = 1;

const lineFrom = (line: Line, minor: Minor) => ({
  id: String(line.lineid),
  description: [line.name, line.description].filter(Boolean).join('\n'),
  quantity: line.qty,
  unitPrice: line.unit_cost.amount,
  amount: minor(line.amount),
});

/** The lines, with the discount of the whole invoice as the last one. */
function linesOf(source: Source, minor: Minor) {
  const discount = minor(source.discount_total ?? { amount: '0' });
  return [
    ...source.lines.map(line => lineFrom(line, minor)),
    ...(discount === 0
      ? []
      : [{ description: source.discount_description, amount: discount }]),
  ];
}

const isTaxed = ({ lines }: Source): boolean =>
  lines.some(
    ({ taxName1, taxName2 }) => Boolean(taxName1) || Boolean(taxName2),
  );

function stateOf({ status }: Source, balance: number): DocumentStatus {
  if (status === DRAFT) {
    return 'draft';
  }
  return balance === 0 ? 'closed' : 'open';
}

interface Amount {
  readonly amount: number | undefined;
}
const sumOf = (lines: readonly Amount[]): number =>
  lines.reduce((sum, { amount = Number.NaN }) => sum + amount, 0);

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
function surchargeOf(
  source: Source,
  lines: readonly Amount[],
  minor: Minor,
): readonly Amount[] {
  const amount = minor(source.surcharge_total ?? { amount: '0' });
  const total = minor(source.amount) ?? Number.NaN;
  const subtotal = sumOf(lines);
  const rest = total - subtotal - expectedTax(source, subtotal, minor);
  return Math.abs(rest - Number(amount)) < Math.abs(rest) ? [{ amount }] : [];
}

/** The amounts, or nothing when they do not add up as the page says. */
function totalsOf(source: Source, lines: readonly Amount[], minor: Minor) {
  const total = minor(source.amount) ?? Number.NaN;
  const subtotal = sumOf(lines);
  const taxTotal = total - subtotal;
  return taxTotal === 0 || isTaxed(source)
    ? { subtotal, taxTotal, total }
    : undefined;
}

/** The unified invoice, left out when it is deleted. */
export function invoiceFrom(source: Source): Mapped<Invoice> {
  if (statusOf(source.vis_state) === undefined) {
    return LEFT_OUT;
  }
  const minor = minorIn(source.currency_code);
  const balance = minor(source.outstanding) ?? Number.NaN;
  const own = linesOf(source, minor);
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
      taxMode: isTaxed(source) ? 'exclusive' : 'none',
      reference: source.po_number,
      memo: source.notes,
      lines: lines.map(line => ({ ...present(line), tracking: [] })),
      ...totalsOf(source, lines, minor),
      balance,
      createdAt: source.created_at,
      updatedAt: source.updated,
    }),
  ).data;
}

export const invoices: HandlerOf<'invoice'> = {
  ...readsOf({
    path: 'invoices/invoices',
    names: ['invoices', 'invoice'],
    type: 'invoice',
    searches: true,
    query: { 'include[]': 'lines' },
    schema: Source,
    map: invoiceFrom,
  }),
  listDeleted: deletedOf([
    {
      path: 'invoices/invoices',
      names: ['invoices', 'invoice'],
      type: 'invoice',
      searches: true,
    },
  ]),
};
