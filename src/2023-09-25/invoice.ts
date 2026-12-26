// Reads invoices.
// Written from https://www.freshbooks.com/api/invoices (opened 2026-12-25) and from the 20 invoices of a
// real account (2026-12-26). An answer has the lines only when they are asked for.
// - Status: the page lists the numbers 0 to 8. 1 is a draft. Every other one is in the books, and is
//   closed when nothing is outstanding. FreshBooks cannot void an invoice.
// - Lines: the amount is quantity times price without tax, and the page's lines add up to the total of
//   the invoice. A line has a name and a description, either of which may be empty.
// - Tax: a line has up to two taxes by name and percent, never by id or amount, so taxRateId and
//   taxAmount are left out. The tax of the invoice is what its total has beyond its lines.
// - Discount: one for the whole invoice, read as a line of its own with a negative amount. In the
//   page's example it comes off before tax: a discount_total of -5.00 at 5 percent, and a total of 104.50.
// - A surcharge is in the answers and not on the page, so an invoice that has one is refused.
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

const Line = z.object({
  lineid: z.union([z.int(), z.string()]),
  name: Text,
  description: Text,
  qty: z.string(),
  unit_cost: Money,
  amount: Money,
  taxName1: Text,
  taxName2: Text,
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

/** The amounts, or nothing when they do not add up as the page says. */
function totalsOf(
  source: Source,
  lines: readonly { readonly amount: number | undefined }[],
) {
  const minor = minorIn(source.currency_code);
  const total = minor(source.amount) ?? Number.NaN;
  const subtotal = lines.reduce(
    (sum, { amount = Number.NaN }) => sum + amount,
    0,
  );
  const taxTotal = total - subtotal;
  const surcharge = minor(source.surcharge_total ?? { amount: '0' });
  const fits = surcharge === 0 && (taxTotal === 0 || isTaxed(source));
  return fits ? { subtotal, taxTotal, total } : undefined;
}

/** The unified invoice, left out when it is deleted. */
export function invoiceFrom(source: Source): Mapped<Invoice> {
  if (statusOf(source.vis_state) === undefined) {
    return LEFT_OUT;
  }
  const minor = minorIn(source.currency_code);
  const balance = minor(source.outstanding) ?? Number.NaN;
  const lines = linesOf(source, minor);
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
      ...totalsOf(source, lines),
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
